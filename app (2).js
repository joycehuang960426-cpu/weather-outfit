// ====== 設定 ======
// 天氣使用 Open-Meteo：固定查東吳大學（士林校區）的經緯度，免註冊、不需要 API Key

// Supabase 專案設定 (用來儲存穿搭照片、紀錄，以及呼叫 AI 後端)
// 這兩個值本來就會出現在前端，安全性由 supabase_setup.sql 裡的權限規則負責。
const SUPABASE_URL = 'https://hxuuvxzaiwcfljkfkemz.supabase.co'.replace(/\/+$/, '');
const SUPABASE_ANON_KEY = 'sb_publishable_G3bAvhnbj959x1c0biTZ5g_3-NznIOm';
const BUCKET = 'outfits';
const AI_FUNCTION = 'outfit-chat';

const defaultLocation = {
  lat: 25.09528,
  lon: 121.54556,
  label: '東吳大學（士林校區）'
};

// 每日通知：早上幾點之後，網頁開著時自動推一次今日提醒
const DAILY_NOTIFY_HOUR = 7;

const $ = (id) => document.getElementById(id);
const ui = {
  statusBadge: $('statusBadge'),
  location: $('location'),
  temp: $('temp'),
  feelsLike: $('feelsLike'),
  humidity: $('humidity'),
  description: $('description'),
  updatedAt: $('updatedAt'),
  icon: $('icon'),
  message: $('message'),
  refreshBtn: $('refreshBtn'),
  notifyBtn: $('notifyBtn'),
  testNotifyBtn: $('testNotifyBtn'),
  // 今日提醒、曬衣、預報
  tipText: $('tipText'),
  laundry: $('laundry'),
  laundryLevel: $('laundryLevel'),
  laundryReason: $('laundryReason'),
  forecast: $('forecast'),
  // 穿搭
  uploadForm: $('uploadForm'),
  photo: $('photo'),
  preview: $('preview'),
  dropText: $('dropText'),
  outfitNote: $('outfitNote'),
  submitBtn: $('submitBtn'),
  uploadMsg: $('uploadMsg'),
  gallery: $('gallery'),
  recHint: $('recHint'),
  reloadOutfitsBtn: $('reloadOutfitsBtn'),
  // AI 聊天
  chatLog: $('chatLog'),
  chatChips: $('chatChips'),
  chatForm: $('chatForm'),
  chatInput: $('chatInput'),
  chatSendBtn: $('chatSendBtn'),
};

let lastWeather = null;
let lastLocationLabel = defaultLocation.label;
let lastOutfitRows = [];   // 最近一次載入、溫度相近的穿搭（給 AI 參考）
let lastTip = '';          // 今日出門提醒（給通知用）

// Supabase 尚未設定時，天氣功能照常運作，只有穿搭區顯示提示
const supabaseReady =
  typeof window.supabase !== 'undefined' &&
  SUPABASE_URL.startsWith('https://') &&
  SUPABASE_ANON_KEY !== 'YOUR_SUPABASE_ANON_KEY';
const sb = supabaseReady
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

/* ---------------- 小工具 ---------------- */

function setStatus(text) {
  ui.statusBadge.textContent = text;
}

function setMessage(text, tone = 'info') {
  ui.message.textContent = text;
  ui.message.dataset.tone = tone;
}

function formatTime(date = new Date()) {
  return new Intl.DateTimeFormat('zh-Hant-TW', {
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit'
  }).format(date);
}

// 台灣日期字串，例如 2026-11-18（給「一天只做一次」的判斷用）
function todayKey() {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Taipei' }).format(new Date());
}

// localStorage 在部分瀏覽器（無痕、內嵌預覽）會失敗，包起來避免整個網頁壞掉
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* 忽略 */ } },
};

const round = (n) => (Number.isFinite(n) ? Math.round(n) : null);

/* ---------------- 天氣 (Open-Meteo) ---------------- */

// Open-Meteo 天氣代碼 → 天氣類型、中文描述、圖示代碼
const WMO = {
  0: ['Clear', '晴朗', '01'],
  1: ['Clouds', '大致晴朗', '02'],
  2: ['Clouds', '局部多雲', '03'],
  3: ['Clouds', '陰天', '04'],
  45: ['Fog', '霧', '50'], 48: ['Fog', '霧凇', '50'],
  51: ['Drizzle', '輕微毛毛雨', '09'], 53: ['Drizzle', '毛毛雨', '09'], 55: ['Drizzle', '濃密毛毛雨', '09'],
  56: ['Drizzle', '凍毛毛雨', '09'], 57: ['Drizzle', '凍毛毛雨', '09'],
  61: ['Rain', '小雨', '10'], 63: ['Rain', '中雨', '10'], 65: ['Rain', '大雨', '10'],
  66: ['Rain', '凍雨', '13'], 67: ['Rain', '凍雨', '13'],
  71: ['Snow', '小雪', '13'], 73: ['Snow', '中雪', '13'], 75: ['Snow', '大雪', '13'], 77: ['Snow', '雪粒', '13'],
  80: ['Rain', '短暫陣雨', '09'], 81: ['Rain', '陣雨', '09'], 82: ['Rain', '強烈陣雨', '09'],
  85: ['Snow', '陣雪', '13'], 86: ['Snow', '強烈陣雪', '13'],
  95: ['Thunderstorm', '雷雨', '11'], 96: ['Thunderstorm', '雷雨伴隨冰雹', '11'], 99: ['Thunderstorm', '強烈雷雨伴隨冰雹', '11'],
};

const wmo = (code) => WMO[code] || ['Unknown', '未知', '03'];
const iconUrl = (code) => `https://openweathermap.org/img/wn/${code}@2x.png`;

// 把 Open-Meteo 的回應整理成網頁使用的格式
function toWeatherData(om, lat, lon) {
  const c = om.current || {};
  const [main, description, icon] = wmo(c.weather_code);
  const d = om.daily || {};
  const days = (d.time || []).map((date, i) => {
    const [dMain, dDesc, dIcon] = wmo(d.weather_code?.[i]);
    return {
      date,
      main: dMain,
      desc: dDesc,
      icon: `${dIcon}d`,
      max: d.temperature_2m_max?.[i],
      min: d.temperature_2m_min?.[i],
      rain: d.precipitation_probability_max?.[i],
      uv: d.uv_index_max?.[i],
    };
  });
  return {
    coord: { lat, lon },
    main: {
      temp: c.temperature_2m,
      feels_like: c.apparent_temperature,
      humidity: c.relative_humidity_2m,
    },
    wind: c.wind_speed_10m,
    weather: [{ main, description, icon: `${icon}${c.is_day ? 'd' : 'n'}` }],
    daily: days,
  };
}

async function fetchWeather({ lat, lon, label }) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', lat);
  url.searchParams.set('longitude', lon);
  url.searchParams.set('current', 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day,wind_speed_10m');
  url.searchParams.set('daily', 'weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,uv_index_max');
  url.searchParams.set('forecast_days', '7');
  url.searchParams.set('timezone', 'Asia/Taipei');

  setStatus('正在取得天氣資料…');
  setMessage('');
  ui.refreshBtn.disabled = true;

  try {
    const res = await fetch(url.toString());
    if (!res.ok) {
      throw new Error(`無法取得天氣資料 (HTTP ${res.status})`);
    }
    const data = toWeatherData(await res.json(), lat, lon);
    lastWeather = data;
    lastLocationLabel = label || '';
    renderWeather(data, label);
    renderForecast(data.daily);
    renderLaundry(data);
    setStatus('已更新');

    // 先載入相近穿搭，AI 的今日提醒才能參考大家的經驗
    await loadRecommendations();
    loadDailyTip();
  } catch (err) {
    console.error(err);
    setStatus('更新失敗');
    setMessage(err.message || '取得天氣失敗，請稍後再試。', 'error');
  } finally {
    ui.refreshBtn.disabled = false;
  }
}

function renderWeather(data, labelFallback) {
  const { main, weather } = data;
  const weatherItem = weather && weather[0] ? weather[0] : {};

  ui.location.textContent = labelFallback || '未知地區';

  ui.temp.textContent = main && Number.isFinite(main.temp)
    ? `${Math.round(main.temp)}°C`
    : '--°C';

  ui.feelsLike.textContent = main && Number.isFinite(main.feels_like)
    ? `${Math.round(main.feels_like)}°C`
    : '—';

  ui.humidity.textContent = main && Number.isFinite(main.humidity)
    ? `${Math.round(main.humidity)}%`
    : '—';

  ui.description.textContent = weatherItem.description || '—';

  const iconCode = weatherItem.icon;
  if (iconCode) {
    ui.icon.src = iconUrl(iconCode);
    ui.icon.alt = weatherItem.description || '天氣圖示';
    ui.icon.hidden = false;
  } else {
    ui.icon.removeAttribute('src');
    ui.icon.alt = '';
    ui.icon.hidden = true;
  }

  ui.updatedAt.textContent = formatTime();
  updateNotificationButtonState();
}

function loadSchoolWeather() {
  return fetchWeather(defaultLocation);
}

/* ---------------- 未來 7 天預報 ---------------- */

function dayLabel(dateStr, i) {
  if (i === 0) return '今天';
  if (i === 1) return '明天';
  const d = new Date(`${dateStr}T00:00:00+08:00`);
  return new Intl.DateTimeFormat('zh-Hant-TW', { weekday: 'short', timeZone: 'Asia/Taipei' }).format(d);
}

function renderForecast(days) {
  ui.forecast.replaceChildren();
  for (const [i, d] of days.entries()) {
    const item = document.createElement('div');
    item.className = 'day';

    const name = document.createElement('p');
    name.className = 'day__name';
    name.textContent = dayLabel(d.date, i);

    const date = document.createElement('p');
    date.className = 'day__date';
    date.textContent = d.date.slice(5).replace('-', '/');

    const img = document.createElement('img');
    img.className = 'day__icon';
    img.src = iconUrl(d.icon);
    img.alt = d.desc;

    const t = document.createElement('p');
    t.className = 'day__temp';
    t.textContent = `${round(d.max) ?? '--'}° / ${round(d.min) ?? '--'}°`;

    const rain = document.createElement('p');
    rain.className = 'day__rain';
    rain.textContent = Number.isFinite(d.rain) ? `☔ ${d.rain}%` : '☔ —';

    item.append(name, date, img, t, rain);
    ui.forecast.appendChild(item);
  }
}

/* ---------------- 洗衣、曬衣建議 (依天氣規則計算，不用 AI) ---------------- */

function laundryAdvice(data) {
  const today = data.daily[0] || {};
  const rain = Number.isFinite(today.rain) ? today.rain : 50;
  const hum = Number.isFinite(data.main.humidity) ? data.main.humidity : 70;
  const wind = Number.isFinite(data.wind) ? data.wind : 0;

  // 找接下來最適合曬衣服的一天（降雨機率最低）
  const best = data.daily.slice(1).reduce(
    (a, d, i) => (Number.isFinite(d.rain) && (a === null || d.rain < a.rain) ? { ...d, idx: i + 1 } : a),
    null
  );
  const bestText = best ? `，${dayLabel(best.date, best.idx)}降雨機率 ${best.rain}% 比較適合` : '';

  if (rain >= 60) {
    return { level: '不適合', tone: 'bad', reason: `今天降雨機率 ${rain}%，衣服晾外面容易淋濕，建議室內晾或用烘衣機${bestText}。` };
  }
  if (rain >= 30 || hum >= 80) {
    return { level: '普通', tone: 'mid', reason: `降雨機率 ${rain}%、濕度 ${Math.round(hum)}%，可以晾但乾得慢，建議晾室內通風處或開除濕機。` };
  }
  const windText = wind >= 10 ? '，有風乾得更快' : '';
  return { level: '適合', tone: 'good', reason: `降雨機率 ${rain}%、濕度 ${Math.round(hum)}%，很適合拿出去曬${windText}。` };
}

function renderLaundry(data) {
  const a = laundryAdvice(data);
  ui.laundry.hidden = false;
  ui.laundry.dataset.tone = a.tone;
  ui.laundryLevel.textContent = a.level;
  ui.laundryReason.textContent = a.reason;
}

/* ---------------- 給 AI 的資料 ---------------- */

const FEELING_TEXT = { cold: '會冷', ok: '剛好', hot: '會熱' };

function aiContext() {
  if (!lastWeather || !lastWeather.main) return { weather: {}, forecast: [], outfits: [], laundry: '' };
  const item = lastWeather.weather && lastWeather.weather[0] ? lastWeather.weather[0] : {};
  const l = laundryAdvice(lastWeather);
  return {
    weather: {
      temp: lastWeather.main.temp,
      feels_like: lastWeather.main.feels_like,
      humidity: lastWeather.main.humidity,
      desc: item.description || '',
    },
    forecast: lastWeather.daily.map((d, i) => ({
      day: `${dayLabel(d.date, i)} ${d.date.slice(5).replace('-', '/')}`,
      max: round(d.max),
      min: round(d.min),
      rain: d.rain,
      uv: round(d.uv),
      desc: d.desc,
    })),
    // 參考大家的穿搭：送最多 20 筆有備註或體感回饋的，由後端篩掉無用資訊
    outfits: lastOutfitRows
      .filter((o) => o.note || o.feeling)
      .slice(0, 20)
      .map((o) => ({
        temp: round(Number(o.temp)),
        desc: o.weather_desc || '',
        feeling: FEELING_TEXT[o.feeling] || '',
        note: (o.note || '').slice(0, 100),
      })),
    laundry: `${l.level}：${l.reason}`,
  };
}

async function callAI(body) {
  const { data, error } = await sb.functions.invoke(AI_FUNCTION, { body });
  if (error) {
    let msg = error.message;
    try {
      const j = await error.context.json();
      if (j && j.error) msg = j.error;
    } catch { /* 沒有 JSON 就用原本的訊息 */ }
    throw new Error(msg);
  }
  return data || {};
}

/* ---------------- 今日出門提醒 (AI) ---------------- */

async function loadDailyTip() {
  if (!sb) {
    ui.tipText.textContent = '尚未設定 Supabase，無法產生今日提醒。';
    return;
  }

  // 同一小時內重新整理就沿用上次的提醒，節省 AI 免費額度
  const cacheKey = `tip:${todayKey()}:${new Date().getHours()}`;
  const cached = store.get(cacheKey);
  if (cached) {
    showTip(cached);
    return;
  }

  ui.tipText.textContent = 'AI 正在整理今天的出門提醒…';
  try {
    const { reply } = await callAI({ mode: 'tip', ...aiContext() });
    const tip = (reply || '').trim();
    if (!tip) throw new Error('沒有收到內容');
    store.set(cacheKey, tip);
    showTip(tip);
  } catch (err) {
    console.error(err);
    ui.tipText.textContent = `今日提醒暫時無法產生（${err.message}）。`;
  }
}

function showTip(tip) {
  lastTip = tip;
  ui.tipText.textContent = tip;
  updateNotificationButtonState();
  maybeSendDailyNotification();
}

/* ---------------- 通知 ---------------- */

function updateNotificationButtonState() {
  if (typeof Notification === 'undefined') {
    ui.notifyBtn.disabled = true;
    ui.testNotifyBtn.disabled = true;
    return;
  }
  const permission = Notification.permission;
  ui.testNotifyBtn.disabled = permission !== 'granted' || !lastWeather;
  ui.notifyBtn.textContent = permission === 'granted' ? '每日通知已開啟' : '開啟每日通知';
}

async function requestNotificationPermission() {
  if (!('Notification' in window)) {
    setMessage('此瀏覽器不支援通知功能。', 'warn');
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission === 'granted') {
    setMessage(`已開啟每日通知：每天 ${DAILY_NOTIFY_HOUR} 點後第一次打開網頁（或網頁開著）時，會推送今日出門提醒。`);
    maybeSendDailyNotification();
  } else if (permission === 'denied') {
    setMessage('通知權限被拒絕，如需使用請在瀏覽器設定中開啟。', 'warn');
  }
  updateNotificationButtonState();
}

function notificationBody() {
  if (lastTip) return lastTip;
  if (!lastWeather) return '天氣更新';
  const item = lastWeather.weather && lastWeather.weather[0] ? lastWeather.weather[0] : {};
  return [round(lastWeather.main.temp) !== null ? `${round(lastWeather.main.temp)}°C` : '', item.description]
    .filter(Boolean).join(' · ');
}

function showNotification(title) {
  const item = lastWeather && lastWeather.weather && lastWeather.weather[0] ? lastWeather.weather[0] : {};
  new Notification(title, {
    body: notificationBody(),
    icon: item.icon ? iconUrl(item.icon) : undefined,
  });
}

function sendTestNotification() {
  if (!lastWeather) {
    setMessage('尚未取得天氣資料，請先點擊「重新取得天氣」。', 'warn');
    return;
  }
  if (!('Notification' in window) || Notification.permission !== 'granted') {
    setMessage('通知尚未啟用。', 'warn');
    return;
  }
  showNotification('東吳今日出門提醒（測試）');
}

// 每天只推一次：已開啟通知、已過早上 7 點、今天還沒推過
function maybeSendDailyNotification() {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  if (!lastTip) return;
  if (new Date().getHours() < DAILY_NOTIFY_HOUR) return;
  if (store.get('notified') === todayKey()) return;
  store.set('notified', todayKey());
  showNotification('東吳今日出門提醒');
}

// 網頁一直開著的話，每 30 分鐘檢查一次：跨日或到了早上 7 點就重新抓天氣並推播
function startDailyWatcher() {
  setInterval(() => {
    if (new Date().getHours() >= DAILY_NOTIFY_HOUR && store.get('notified') !== todayKey()) {
      loadSchoolWeather();
    }
  }, 30 * 60 * 1000);
}

/* ---------------- 穿搭分享 ---------------- */

// 氣溫 → 色相：10°C 以下偏藍 (210)、35°C 以上偏橘紅 (20)
function hueForTemp(t) {
  const clamped = Math.max(10, Math.min(35, t));
  return Math.round(210 - ((clamped - 10) / 25) * 190);
}

function setUploadMsg(text, tone = 'info') {
  ui.uploadMsg.textContent = text;
  ui.uploadMsg.dataset.tone = tone;
}

// 只接受自己 Supabase bucket 裡的圖片網址，避免資料表被塞入外部連結
function isTrustedPhotoUrl(url) {
  return typeof url === 'string' &&
    url.startsWith(`${SUPABASE_URL}/storage/v1/object/public/${BUCKET}/`);
}

// 上傳前縮圖並轉成 JPEG：手機原圖常常 3–8MB，縮到長邊 1080px 約 150–300KB
async function compressImage(file, maxSide = 1080, quality = 0.82) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      throw new Error('無法讀取這張照片，請改用 JPG 或 PNG。');
    }
  }

  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.round(bitmap.width * scale);
  const h = Math.round(bitmap.height * scale);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; // 透明 PNG 轉 JPEG 時避免變黑底
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(bitmap, 0, 0, w, h);
  if (bitmap.close) bitmap.close();

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('照片處理失敗，請換一張再試。');
  return blob;
}

function renderGallery(outfits) {
  ui.gallery.replaceChildren();
  const list = outfits.filter((o) => isTrustedPhotoUrl(o.photo_url));

  if (!list.length) {
    const p = document.createElement('p');
    p.className = 'empty';
    p.textContent = '還沒有和今天氣溫相近的穿搭，來上傳第一張吧。';
    ui.gallery.appendChild(p);
    return;
  }

  for (const o of list) {
    const temp = Number(o.temp);

    const fig = document.createElement('figure');
    fig.className = 'shot';

    const img = document.createElement('img');
    img.src = o.photo_url;
    img.alt = `${Math.round(temp)}°C 的穿搭`;
    img.loading = 'lazy';

    const cap = document.createElement('figcaption');

    const tag = document.createElement('span');
    tag.className = 'shot__temp';
    tag.style.setProperty('--h', hueForTemp(temp));
    tag.textContent = `${Math.round(temp)}°C ${o.weather_desc || ''}`.trim();
    cap.append(tag);

    if (FEELING_TEXT[o.feeling]) {
      const f = document.createElement('span');
      f.className = 'shot__feeling';
      f.dataset.feeling = o.feeling;
      f.textContent = `穿起來${FEELING_TEXT[o.feeling]}`;
      cap.append(' ', f);
    }

    if (o.note) {
      const note = document.createElement('p');
      note.className = 'shot__note';
      note.textContent = o.note;
      cap.appendChild(note);
    }

    fig.append(img, cap);
    ui.gallery.appendChild(fig);
  }
}

let recRequestId = 0;

async function loadRecommendations() {
  if (!sb) {
    ui.recHint.textContent = '尚未設定 Supabase，穿搭功能暫時無法使用。';
    return;
  }
  if (!lastWeather || !lastWeather.main) return;

  const myId = ++recRequestId;
  const t = lastWeather.main.temp;
  const weatherMain = lastWeather.weather && lastWeather.weather[0] ? lastWeather.weather[0].main : '';

  ui.recHint.textContent = '載入中…';
  try {
    // 先找溫差 ±3°C，不夠 6 張再放寬到 ±5、±8
    let rows = [];
    for (const range of [3, 5, 8]) {
      const { data, error } = await sb
        .from('outfits')
        .select('*')
        .gte('temp', t - range)
        .lte('temp', t + range)
        .order('created_at', { ascending: false })
        .limit(60);
      if (error) throw error;
      rows = data;
      if (rows.length >= 6) break;
    }
    if (myId !== recRequestId) return; // 有更新的請求，丟掉這次結果

    // 天氣類型相同優先 → 溫差小優先 → 較新優先
    rows.sort((a, b) =>
      (Number(b.weather_main === weatherMain) - Number(a.weather_main === weatherMain)) ||
      (Math.abs(a.temp - t) - Math.abs(b.temp - t)) ||
      (new Date(b.created_at) - new Date(a.created_at))
    );

    lastOutfitRows = rows;
    ui.recHint.textContent =
      `今天 ${Math.round(t)}°C，以下是氣溫相近的穿搭（天氣相同的排在前面）。`;
    renderGallery(rows.slice(0, 12));
  } catch (err) {
    console.error(err);
    if (myId !== recRequestId) return;
    ui.recHint.textContent = '載入穿搭失敗，請稍後再試。';
    renderGallery([]);
  }
}

function resetUploadForm() {
  ui.uploadForm.reset();
  if (ui.preview.src.startsWith('blob:')) URL.revokeObjectURL(ui.preview.src);
  ui.preview.hidden = true;
  ui.preview.removeAttribute('src');
  ui.dropText.hidden = false;
}

function onPhotoChange() {
  const file = ui.photo.files[0];
  if (ui.preview.src.startsWith('blob:')) URL.revokeObjectURL(ui.preview.src);
  if (!file) {
    ui.preview.hidden = true;
    ui.dropText.hidden = false;
    return;
  }
  ui.preview.src = URL.createObjectURL(file);
  ui.preview.hidden = false;
  ui.dropText.hidden = true;
}

async function submitOutfit(e) {
  e.preventDefault();

  if (!sb) return setUploadMsg('尚未設定 Supabase，無法上傳。', 'error');
  if (!lastWeather || !lastWeather.main) {
    return setUploadMsg('還沒取得天氣資料，請等天氣顯示後再上傳。', 'warn');
  }
  const file = ui.photo.files[0];
  if (!file) return setUploadMsg('請先選擇一張照片。', 'error');
  if (file.size > 20 * 1024 * 1024) return setUploadMsg('照片太大了，請選 20MB 以內的照片。', 'error');

  const feelingInput = ui.uploadForm.querySelector('input[name="feeling"]:checked');
  const feeling = feelingInput ? feelingInput.value : null;

  // 氣溫在「按下上傳的當下」鎖定，避免之後重新整理天氣造成不一致
  const w = lastWeather;
  const weatherItem = w.weather && w.weather[0] ? w.weather[0] : {};

  ui.submitBtn.disabled = true;
  setUploadMsg('處理照片中…');
  try {
    const blob = await compressImage(file);

    setUploadMsg('上傳中…');
    const path = `${Date.now()}-${crypto.randomUUID()}.jpg`;
    const { error: upErr } = await sb.storage
      .from(BUCKET)
      .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
    if (upErr) throw upErr;

    const { data: pub } = sb.storage.from(BUCKET).getPublicUrl(path);

    const { error: insErr } = await sb.from('outfits').insert({
      note: ui.outfitNote.value.trim() || null,
      photo_url: pub.publicUrl,
      temp: w.main.temp,
      feels_like: w.main.feels_like,
      humidity: w.main.humidity,
      weather_main: weatherItem.main || null,
      weather_desc: weatherItem.description || null,
      city: lastLocationLabel || null,
      feeling,
    });
    if (insErr) throw insErr;

    setUploadMsg(`已上傳，並記錄當下 ${Math.round(w.main.temp)}°C・${weatherItem.description || ''}。`);
    resetUploadForm();
    loadRecommendations();
  } catch (err) {
    console.error(err);
    const msg = /feeling/.test(err.message || '')
      ? '資料庫還沒有「體感」欄位，請先在 Supabase 執行新版 supabase_setup.sql。'
      : (err.message || '上傳失敗，請稍後再試。');
    setUploadMsg(msg, 'error');
  } finally {
    ui.submitBtn.disabled = false;
  }
}

/* ---------------- AI 穿搭小幫手 (聊天) ---------------- */

const chatHistory = []; // { role: 'user' | 'model', text }
let chatBusy = false;

function addBubble(text, kind) {
  const div = document.createElement('div');
  div.className = `bubble bubble--${kind}`;
  div.textContent = text;
  ui.chatLog.appendChild(div);
  ui.chatLog.scrollTop = ui.chatLog.scrollHeight;
  return div;
}

function setChatBusy(busy) {
  chatBusy = busy;
  ui.chatSendBtn.disabled = busy;
  ui.chatInput.disabled = busy;
  ui.chatChips.querySelectorAll('button').forEach((b) => { b.disabled = busy; });
}

async function sendChat(text) {
  text = (text || '').trim();
  if (!text || chatBusy) return;
  if (!sb) {
    addBubble('尚未設定 Supabase，聊天功能無法使用。', 'bot bubble--error');
    return;
  }

  addBubble(text, 'user');
  chatHistory.push({ role: 'user', text });
  ui.chatInput.value = '';
  setChatBusy(true);
  const typing = addBubble('思考中…', 'bot bubble--typing');

  try {
    const data = await callAI({ mode: 'chat', messages: chatHistory.slice(-10), ...aiContext() });
    const reply = data.reply || '沒有收到回覆，請再試一次。';
    typing.remove();
    addBubble(reply, 'bot');
    chatHistory.push({ role: 'model', text: reply });
  } catch (err) {
    console.error(err);
    typing.remove();
    chatHistory.pop(); // 失敗的問題不留在對話紀錄裡
    addBubble(`出錯了：${err.message || '請稍後再試'}`, 'bot bubble--error');
  } finally {
    setChatBusy(false);
    ui.chatInput.focus();
  }
}

/* ---------------- 事件與初始化 ---------------- */

function bindEvents() {
  ui.refreshBtn.addEventListener('click', loadSchoolWeather);

  ui.notifyBtn.addEventListener('click', requestNotificationPermission);
  ui.testNotifyBtn.addEventListener('click', sendTestNotification);

  ui.photo.addEventListener('change', onPhotoChange);
  ui.uploadForm.addEventListener('submit', submitOutfit);
  ui.reloadOutfitsBtn.addEventListener('click', loadRecommendations);

  ui.chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    sendChat(ui.chatInput.value);
  });
  ui.chatChips.addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn) sendChat(btn.textContent);
  });
}

function init() {
  bindEvents();
  updateNotificationButtonState();

  if (!sb) {
    ui.submitBtn.disabled = true;
    ui.reloadOutfitsBtn.disabled = true;
    setUploadMsg('尚未設定 Supabase，穿搭功能暫時無法使用。', 'warn');
    ui.recHint.textContent = '尚未設定 Supabase，穿搭功能暫時無法使用。';
    setChatBusy(true);
  }

  loadSchoolWeather();
  startDailyWatcher();
}

document.addEventListener('DOMContentLoaded', init);
