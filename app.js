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
  // 穿搭保暖判斷
  identifyBtn: $('identifyBtn'),
  identifyMsg: $('identifyMsg'),
  clothesBox: $('clothesBox'),
  activity: $('activity'),
  judgeBtn: $('judgeBtn'),
  judgeResult: $('judgeResult'),
  pmvDot: $('pmvDot'),
  judgeVerdict: $('judgeVerdict'),
  judgeDetail: $('judgeDetail'),
  calibNote: $('calibNote'),
  uploadMsg: $('uploadMsg'),
  gallery: $('gallery'),
  popular: $('popular'),
  popularGrid: $('popularGrid'),
  popularSub: $('popularSub'),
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
    // 參考大家的穿搭：送最多 30 筆候選資料，由後端依相似度挑出最接近的幾筆
    outfits: lastOutfitRows
      .filter((o) => o.note || o.feeling)
      .slice(0, 30)
      .map((o) => ({
        temp: round(Number(o.temp)),
        humidity: round(Number(o.humidity)),
        main: o.weather_main || '',
        desc: o.weather_desc || '',
        feeling: FEELING_TEXT[o.feeling] || '',
        note: (o.note || '').slice(0, 100),
        clothes: o.clothes || '',
        clo: o.clo === null || o.clo === undefined ? null : Number(o.clo),
        daysAgo: Math.max(0, Math.round((Date.now() - new Date(o.created_at).getTime()) / 86400000)),
      })),
    // 使用者自己的條件（用來挑相似的同學資料）與保暖判斷結果
    me: {
      main: item.main || '',
      clo: lastJudge ? Math.round(lastJudge.clo * 100) / 100 : null,
      clothes: lastJudge ? lastJudge.clothes.map((id) => CLOTH_MAP[id].name).join('、') : '',
      verdict: lastJudge ? lastJudge.verdict || '' : '',
      neededClo: lastJudge && lastJudge.neededClo ? Math.round(lastJudge.neededClo * 100) / 100 : null,
    },
    laundry: `${l.level}：${l.reason}`,
  };
}

// 呼叫 AI 後端：最多等 45 秒，避免畫面一直轉圈
async function callAI(body) {
  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('AI 回應太久，請稍後再試')), 45000));
  const { data, error } = await Promise.race([
    sb.functions.invoke(AI_FUNCTION, { body }),
    timeout,
  ]);
  if (error) {
    // 把後端真正的錯誤原因顯示出來（含 HTTP 狀態碼），方便除錯
    let msg = error.message;
    const res = error.context;
    try {
      const status = res && res.status ? `HTTP ${res.status}` : '';
      const text = res && typeof res.text === 'function' ? await res.text() : '';
      let detail = text;
      try {
        const j = JSON.parse(text);
        detail = j.error || j.message || j.msg || text;
      } catch { /* 不是 JSON 就用原始文字 */ }
      if (status === 'HTTP 401') detail = `${detail}（被 JWT 驗證擋住，請關閉 Verify JWT）`;
      msg = [status, detail].filter(Boolean).join('：') || msg;
    } catch { /* 讀不到就用原本的訊息 */ }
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

/* ---------------- 按讚 ---------------- */

const REACTIONS = [
  { kind: 'fit', emoji: '👍🏼', label: '最符合', col: 'like_fit' },
  { kind: 'pretty', emoji: '🩵', label: '最好看', col: 'like_pretty' },
  { kind: 'fun', emoji: '🫪', label: '最有趣', col: 'like_fun' },
];

// 沒有登入，用瀏覽器裡的隨機代號辨識「同一台裝置」，避免重複按讚
function deviceId() {
  let id = store.get('deviceId');
  if (!id) {
    id = (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
    store.set('deviceId', id);
  }
  return id;
}

function myReactions() {
  try { return JSON.parse(store.get('myReactions') || '{}'); } catch { return {}; }
}

function hasReacted(outfitId, kind) {
  return (myReactions()[outfitId] || []).includes(kind);
}

function setReacted(outfitId, kind, on) {
  const all = myReactions();
  const list = new Set(all[outfitId] || []);
  if (on) list.add(kind); else list.delete(kind);
  all[outfitId] = [...list];
  store.set('myReactions', JSON.stringify(all));
}

function reactionBar(o) {
  const bar = document.createElement('div');
  bar.className = 'reacts';
  for (const r of REACTIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'react';
    btn.dataset.outfit = o.id;
    btn.dataset.kind = r.kind;
    btn.title = r.label;
    btn.setAttribute('aria-label', `${r.label}，目前 ${o[r.col] || 0} 票`);
    btn.setAttribute('aria-pressed', String(hasReacted(o.id, r.kind)));
    btn.innerHTML = `<span>${r.emoji}</span><span class="react__n">${o[r.col] || 0}</span>`;
    bar.appendChild(btn);
  }
  return bar;
}

async function toggleReaction(btn) {
  if (!sb) return;
  const id = Number(btn.dataset.outfit);
  const kind = btn.dataset.kind;
  document.querySelectorAll(`.react[data-outfit="${id}"][data-kind="${kind}"]`).forEach((b) => { b.disabled = true; });
  try {
    const { data, error } = await sb.rpc('toggle_reaction', { p_outfit: id, p_device: deviceId(), p_kind: kind });
    if (error) throw error;
    setReacted(id, kind, data.added);
    // 更新畫面上所有同一張照片的按鈕（人氣區和下方列表可能同時出現）
    for (const rows of [lastOutfitRows, lastPopularRows]) {
      const row = rows.find((x) => x.id === id);
      if (row) { row.like_fit = data.fit; row.like_pretty = data.pretty; row.like_fun = data.fun; }
    }
    document.querySelectorAll(`.react[data-outfit="${id}"]`).forEach((b) => {
      const r = REACTIONS.find((x) => x.kind === b.dataset.kind);
      b.querySelector('.react__n').textContent = data[r.kind];
      b.setAttribute('aria-pressed', String(hasReacted(id, r.kind)));
      b.setAttribute('aria-label', `${r.label}，目前 ${data[r.kind]} 票`);
    });
  } catch (err) {
    console.error(err);
    alert('按讚失敗，請稍後再試。（如果一直失敗，可能是資料庫還沒執行第 6 段 SQL）');
  } finally {
    document.querySelectorAll(`.react[data-outfit="${id}"][data-kind="${kind}"]`).forEach((b) => { b.disabled = false; });
  }
}

function outfitCard(o, badge) {
  const temp = Number(o.temp);

  const fig = document.createElement('figure');
  fig.className = 'shot';

  const img = document.createElement('img');
  img.src = o.photo_url;
  img.alt = `${Math.round(temp)}°C 的穿搭`;
  img.loading = 'lazy';

  const cap = document.createElement('figcaption');

  if (badge) {
    const b = document.createElement('div');
    b.className = 'popular__badge';
    b.textContent = badge;
    cap.append(b);
  }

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

  if (Number.isFinite(Number(o.clo)) && o.clo !== null) {
    const c = document.createElement('span');
    c.className = 'shot__clo';
    c.textContent = `保暖值 ${Number(o.clo).toFixed(2)}`;
    cap.append(' ', c);
  }

  if (o.note) {
    const note = document.createElement('p');
    note.className = 'shot__note';
    note.textContent = o.note;
    cap.appendChild(note);
  }

  if (o.id !== undefined) cap.appendChild(reactionBar(o));

  fig.append(img, cap);
  return fig;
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

  for (const o of list) ui.gallery.appendChild(outfitCard(o));
}

/* ---------------- 人氣穿搭：三種讚各選一張冠軍 ---------------- */

let lastPopularRows = [];

async function loadPopular(t) {
  try {
    // 只看氣溫相近（±5°C，不夠再放寬到 ±8°C）而且有人按過讚的照片
    let rows = [];
    let usedRange = 5;
    for (const range of [5, 8]) {
      const { data, error } = await sb
        .from('outfits')
        .select('*')
        .gte('temp', t - range)
        .lte('temp', t + range)
        .or('like_fit.gt.0,like_pretty.gt.0,like_fun.gt.0')
        .limit(200);
      if (error) throw error;
      rows = data.filter((o) => isTrustedPhotoUrl(o.photo_url));
      usedRange = range;
      if (rows.length >= 3) break;
    }
    lastPopularRows = rows;

    // 👍🏼 最符合、🩵 最好看、🫪 最有趣各取票數最高的一張（同一張不重複上榜）
    // 票數一樣時：氣溫越接近今天越前面，再來是越新越前面
    const used = new Set();
    const picks = [];
    for (const r of REACTIONS) {
      const best = rows
        .filter((o) => (o[r.col] || 0) > 0 && !used.has(o.id))
        .sort((a, b) =>
          (b[r.col] - a[r.col]) ||
          (Math.abs(a.temp - t) - Math.abs(b.temp - t)) ||
          (new Date(b.created_at) - new Date(a.created_at))
        )[0];
      if (best) { used.add(best.id); picks.push({ o: best, badge: `${r.emoji} ${r.label}・${best[r.col]} 票` }); }
    }

    ui.popular.hidden = false;
    ui.popularGrid.replaceChildren();
    ui.popularSub.textContent = `今天 ${Math.round(t)}°C 上下 ${usedRange}°C 的穿搭`;
    if (!picks.length) {
      const p = document.createElement('p');
      p.className = 'popular__empty';
      p.textContent = '還沒有人按讚，幫下面喜歡的穿搭按 👍🏼 🩵 🫪，就會出現在這裡！';
      ui.popularGrid.appendChild(p);
      return;
    }
    for (const { o, badge } of picks) ui.popularGrid.appendChild(outfitCard(o, badge));
  } catch (err) {
    // 還沒執行第 6 段 SQL（沒有讚數欄位）時，就先不顯示人氣區
    console.warn('人氣穿搭載入失敗：', err);
    ui.popular.hidden = true;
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
    loadPopular(t);
  } catch (err) {
    console.error(err);
    if (myId !== recRequestId) return;
    ui.recHint.textContent = '載入穿搭失敗，請稍後再試。';
    renderGallery([]);
  }
}

function resetUploadForm() {
  ui.uploadForm.reset();
  document.getElementById('moreOptions').open = false;
  setClothes([]);
  lastJudge = null;
  ui.judgeResult.hidden = true;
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
  if (!(await askConsent('📷 照片將公開顯示', PHOTO_NOTICE, '同意公開並上傳'))) return;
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
    const rand = crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2, 12);
    const path = `${Date.now()}-${rand}.jpg`;
    const { error: upErr } = await sb.storage
      .from(BUCKET)
      .upload(path, blob, { contentType: 'image/jpeg', cacheControl: '31536000' });
    if (upErr) throw upErr;

    const { data: pub } = sb.storage.from(BUCKET).getPublicUrl(path);

    const row = {
      note: ui.outfitNote.value.trim() || null,
      photo_url: pub.publicUrl,
      temp: w.main.temp,
      feels_like: w.main.feels_like,
      humidity: w.main.humidity,
      weather_main: weatherItem.main || null,
      weather_desc: weatherItem.description || null,
      city: lastLocationLabel || null,
      feeling,
    };
    if (lastJudge) {
      row.clothes = lastJudge.clothes.map((id) => CLOTH_MAP[id].name).join('、');
      row.clo = Math.round(lastJudge.clo * 100) / 100;
    }
    let { error: insErr } = await sb.from('outfits').insert(row);
    if (insErr && /clo|clothes/.test(insErr.message || '')) {
      // 資料庫還沒有衣物欄位時，先不存衣物資訊，照樣能上傳
      delete row.clothes;
      delete row.clo;
      ({ error: insErr } = await sb.from('outfits').insert(row));
    }
    if (insErr) throw insErr;
    if (feeling && lastJudge && !lastJudge.feedback) updateCalib(feeling);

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

/* ---------------- 使用同意（跳出視窗） ---------------- */

const AI_NOTICE = `<ul>
  <li>AI 回答由 Google Gemini 產生，<strong>可能不正確</strong>，僅供參考，請依實際天氣自行判斷。</li>
  <li>使用「AI 辨識」時，照片會傳給 Google Gemini 辨識衣物；本網站不會儲存（除非你另外按「上傳穿搭」）。</li>
  <li>Google 免費方案可能會用送出的內容改善服務，請不要傳送臉部清楚或含個人資料的照片、訊息。</li>
</ul>`;

const PHOTO_NOTICE = `<ul>
  <li>這張照片與備註會<strong>公開顯示</strong>在本網站，任何開啟網站的人都看得到。</li>
  <li>請勿上傳他人照片或露出個人資料（學號、車牌、住址等），建議只拍衣服、不露臉。</li>
  <li>之後想刪除照片，請寄信到 <strong>joycehuang960426@gmail.com</strong>。</li>
</ul>`;

// 跳出視窗，回傳 true（同意）或 false（取消）
function askConsent(title, html, okText) {
  const dlg = $('consentModal');
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = html;
  $('modalOk').textContent = okText;
  dlg.returnValue = '';
  return new Promise((resolve) => {
    dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true });
    dlg.showModal();
  });
}

// AI：同意一次後記在瀏覽器，之後不再跳出
async function ensureAiConsent() {
  if (store.get('aiConsent') === 'yes') return true;
  const ok = await askConsent('⚠️ 使用 AI 前請先閱讀', AI_NOTICE, '我了解，同意使用');
  if (ok) store.set('aiConsent', 'yes');
  return ok;
}

/* ================= 穿搭保暖判斷：AI 辨識 → PMV 國際標準 → 個人化校正 ================= */

// 衣物清單與保暖值（clo），數值參考 ISO 9920 / ASHRAE 55 的單件衣物保暖值
const CLOTHES = [
  { group: '上衣', items: [
    ['tank', '背心／無袖', 0.06], ['tshirt', '短袖 T 恤', 0.09], ['longsleeve', '長袖上衣', 0.20],
    ['shirt', '襯衫', 0.25], ['thermal', '發熱衣', 0.15], ['hoodie', '帽T／大學T', 0.34], ['sweater', '毛衣／針織衫', 0.30],
  ] },
  { group: '外套', items: [
    ['thin_jacket', '薄外套／風衣', 0.30], ['jacket', '夾克／牛仔外套', 0.35], ['coat', '厚外套／大衣', 0.55], ['down', '羽絨外套', 0.70],
  ] },
  { group: '下身', items: [
    ['shorts', '短褲', 0.06], ['skirt_short', '短裙', 0.10], ['skirt_long', '長裙', 0.20],
    ['pants', '長褲／牛仔褲', 0.24], ['thick_pants', '刷毛褲／厚長褲', 0.35],
  ] },
  { group: '鞋襪配件', items: [
    ['sandals', '拖鞋／涼鞋', 0.02], ['sneakers', '運動鞋／休閒鞋', 0.04], ['boots', '靴子', 0.08],
    ['socks', '襪子', 0.02], ['scarf', '圍巾', 0.05],
  ] },
];
const CLOTH_MAP = Object.fromEntries(CLOTHES.flatMap((g) => g.items.map(([id, name, clo]) => [id, { name, clo }])));
const BASE_CLO = 0.04; // 貼身內衣褲

// 活動量（met）：走路約 2.0、坐著約 1.2；騎車代謝不高但迎面風大
const ACTIVITIES = {
  walk: { name: '走路通勤', met: 2.0, extraWind: 0 },
  sit: { name: '坐著上課', met: 1.2, extraWind: 0, indoor: true },
  scooter: { name: '騎車', met: 1.6, extraWind: 1.0 },
};

const selectedClothes = new Set();
let lastJudge = null; // 最近一次的判斷結果（上傳時一起存、也給 AI 參考）

function renderClothes() {
  ui.clothesBox.replaceChildren();
  for (const g of CLOTHES) {
    const row = document.createElement('div');
    row.className = 'clothes__group';
    const label = document.createElement('span');
    label.className = 'clothes__label';
    label.textContent = g.group;
    row.appendChild(label);
    for (const [id, name] of g.items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'cloth';
      b.dataset.id = id;
      b.textContent = name;
      b.setAttribute('aria-pressed', selectedClothes.has(id) ? 'true' : 'false');
      row.appendChild(b);
    }
    ui.clothesBox.appendChild(row);
  }
}

function setClothes(ids) {
  selectedClothes.clear();
  ids.filter((id) => CLOTH_MAP[id]).forEach((id) => selectedClothes.add(id));
  renderClothes();
}

function totalClo(ids = [...selectedClothes]) {
  return BASE_CLO + ids.reduce((sum, id) => sum + (CLOTH_MAP[id]?.clo || 0), 0);
}

// ----- PMV / PPD：ISO 7730 熱舒適模型 -----
// ta 氣溫、tr 平均輻射溫度（°C）、vel 相對風速（m/s）、rh 相對濕度（%）、met 代謝率、clo 衣物保暖值
function pmvPpd({ ta, tr, vel, rh, met, clo }) {
  const pa = rh * 10 * Math.exp(16.6536 - 4030.183 / (ta + 235)); // 水蒸氣分壓（Pa）
  const icl = 0.155 * clo;                                        // 衣物熱阻（m²K/W）
  const m = met * 58.15;                                          // 代謝率（W/m²）
  const fcl = icl <= 0.078 ? 1 + 1.29 * icl : 1.05 + 0.645 * icl; // 衣物面積係數
  const hcf = 12.1 * Math.sqrt(vel);                              // 強制對流係數
  const taa = ta + 273, tra = tr + 273;
  const tcla = taa + (35.5 - ta) / (3.5 * icl + 0.1);
  const p1 = icl * fcl, p2 = p1 * 3.96, p3 = p1 * 100, p4 = p1 * taa;
  const p5 = 308.7 - 0.028 * m + p2 * Math.pow(tra / 100, 4);
  // 反覆迭代，算出衣服表面溫度（收斂到誤差 < 0.00015 為止）
  let xn = tcla / 100, xf = tcla / 50, hc = hcf, n = 0;
  while (Math.abs(xn - xf) > 0.00015 && n < 150) {
    xf = (xf + xn) / 2;
    const hcn = 2.38 * Math.pow(Math.abs(100 * xf - taa), 0.25); // 自然對流係數
    hc = Math.max(hcf, hcn);
    xn = (p5 + p4 * hc - p2 * Math.pow(xf, 4)) / (100 + p3 * hc);
    n++;
  }
  const tcl = 100 * xn - 273;
  // 六種散熱途徑：皮膚水分擴散、出汗、呼吸潛熱、呼吸顯熱、輻射、對流
  const hl1 = 3.05e-3 * (5733 - 6.99 * m - pa);
  const hl2 = m > 58.15 ? 0.42 * (m - 58.15) : 0;
  const hl3 = 1.7e-5 * m * (5867 - pa);
  const hl4 = 0.0014 * m * (34 - ta);
  const hl5 = 3.96 * fcl * (Math.pow(xn, 4) - Math.pow(tra / 100, 4));
  const hl6 = fcl * hc * (tcl - ta);
  const ts = 0.303 * Math.exp(-0.036 * m) + 0.028; // 熱感覺轉換係數
  const pmv = ts * (m - hl1 - hl2 - hl3 - hl4 - hl5 - hl6);
  const ppd = 100 - 95 * Math.exp(-0.03353 * pmv ** 4 - 0.2179 * pmv ** 2); // 預計不滿意比例（%）
  return { pmv, ppd };
}

// 把戶外天氣轉成 PMV 需要的輸入
function pmvInputs(clo, activityKey) {
  const act = ACTIVITIES[activityKey] || ACTIVITIES.walk;
  const rh = Number.isFinite(lastWeather.main.humidity) ? lastWeather.main.humidity : 70;
  if (act.indoor) {
    // 室內：沒有風，教室溫度大約比戶外高 2°C（台灣教室多半沒有暖氣）
    const ta = lastWeather.main.temp + 2;
    return { ta, tr: ta, vel: 0.1, rh, met: act.met, clo };
  }
  const ta = lastWeather.main.temp;
  const windMs = Number.isFinite(lastWeather.wind) ? lastWeather.wind / 3.6 : 1; // km/h → m/s
  // 人身高度的風比 10 公尺高處小（約 ×0.4）；走動時再加上相對風速 0.3 × (met − 1)
  const vel = Math.min(1, Math.max(0.1, windMs * 0.4 + 0.3 * (act.met - 1) + act.extraWind));
  const sunny = ['Clear', 'Clouds'].includes(lastWeather.weather?.[0]?.main) && lastWeather.weather?.[0]?.icon?.endsWith('d');
  const tr = ta + (sunny ? 2 : 0); // 白天有太陽時，輻射溫度略高於氣溫
  return { ta, tr, vel, rh, met: act.met, clo };
}

// ----- 個人化校正：依「實際感覺」與「模型預測」的落差，學出你的怕冷／怕熱程度 -----
const FEEL_SCORE = { cold: -1.5, ok: 0, hot: 1.5 };
function getCalib() {
  try { return JSON.parse(store.get('warmthCalib')) || { offset: 0, n: 0 }; } catch { return { offset: 0, n: 0 }; }
}
function updateCalib(feel) {
  if (!lastJudge || !(feel in FEEL_SCORE)) return;
  const c = getCalib();
  const predicted = lastJudge.pmv + c.offset;
  const error = FEEL_SCORE[feel] - predicted;
  const rate = c.n < 3 ? 0.5 : 0.3; // 前幾次學快一點，之後穩定下來
  c.offset = Math.max(-2, Math.min(2, c.offset + rate * error));
  c.n += 1;
  store.set('warmthCalib', JSON.stringify(c));
  lastJudge.feedback = feel;
  renderJudge(); // 用新的校正值重算顯示
}
function calibText(c = getCalib()) {
  if (!c.n) return '回報幾次「實際穿起來」的感覺後，系統會學會你比較怕冷還是怕熱。';
  const o = c.offset;
  const who = o <= -0.5 ? '比一般人怕冷' : o >= 0.5 ? '比一般人怕熱' : '跟一般人差不多';
  return `已依你 ${c.n} 次回報校正：你${who}（校正值 ${o > 0 ? '+' : ''}${o.toFixed(2)}）。`;
}

function verdictOf(p) {
  if (p < -2) return ['太冷了', '🥶'];
  if (p < -1) return ['有點冷', '🥶'];
  if (p < -0.5) return ['稍微涼', '🙂'];
  if (p <= 0.5) return ['剛剛好', '😊'];
  if (p <= 1) return ['稍微暖', '🙂'];
  if (p <= 2) return ['有點熱', '🥵'];
  return ['太熱了', '🥵'];
}

// 找出「對你來說剛好（個人化 PMV = 0）」需要的保暖值：PMV 隨 clo 遞增，用二分搜尋
function neededClo(activityKey, offset) {
  let lo = 0, hi = 3;
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    const p = pmvPpd(pmvInputs(mid, activityKey)).pmv + offset;
    if (p < 0) lo = mid; else hi = mid;
  }
  return (lo + hi) / 2;
}

function adviceText(clo, need, today) {
  const d = need - clo;
  const tips = [];
  if (d > 0.6) tips.push('差滿多的，建議加一件厚外套或羽絨外套');
  else if (d > 0.3) tips.push('建議再加一件帽T或薄外套');
  else if (d > 0.12) tips.push('可以帶件薄外套備用');
  else if (d < -0.4) tips.push('穿太多了，可以少一件或換短袖');
  else if (d < -0.15) tips.push('稍微偏厚，外套可以先脫著帶');
  else tips.push('這樣穿剛好，保持就好');
  if (today && Number.isFinite(today.rain) && today.rain >= 50) tips.push(`降雨機率 ${today.rain}%，記得帶傘`);
  if (today && Number.isFinite(today.max - today.min) && today.max - today.min >= 7) tips.push(`今天早晚溫差 ${Math.round(today.max - today.min)} 度，建議洋蔥式穿法`);
  return tips.join('；') + '。';
}

function renderJudge() {
  if (!lastJudge) return;
  const c = getCalib();
  const personal = lastJudge.pmv + c.offset;
  const [label, emoji] = verdictOf(personal);
  const need = neededClo(lastJudge.activity, c.offset);
  const today = lastWeather.daily?.[0];
  lastJudge.personalPmv = personal;
  lastJudge.verdict = label;
  lastJudge.neededClo = need;

  ui.judgeResult.hidden = false;
  ui.pmvDot.style.left = `${((Math.max(-3, Math.min(3, personal)) + 3) / 6) * 100}%`;
  ui.judgeVerdict.textContent = `${emoji} 對你來說${label}`;
  ui.judgeDetail.textContent = [
    `你的保暖值 ${lastJudge.clo.toFixed(2)} clo｜建議 ${need.toFixed(2)} clo`,
    `PMV ${lastJudge.pmv > 0 ? '+' : ''}${lastJudge.pmv.toFixed(2)}（一般人）→ 個人化 ${personal > 0 ? '+' : ''}${personal.toFixed(2)}`,
    `依 ISO 7730，穿這樣約有 ${Math.round(lastJudge.ppd)}% 的人會覺得不舒服`,
    `💡 ${adviceText(lastJudge.clo, need, today)}`,
  ].join('\n');
  ui.calibNote.textContent = calibText(c);
}

function runJudge() {
  if (!lastWeather || !lastWeather.main) { ui.identifyMsg.textContent = '還沒取得天氣資料，請稍等一下。'; return; }
  if (!selectedClothes.size) { ui.identifyMsg.textContent = '請先勾選今天穿的衣服，或按「AI 辨識」幫你勾。'; return; }
  const activity = ui.activity.value;
  const clo = totalClo();
  const { pmv, ppd } = pmvPpd(pmvInputs(clo, activity));
  lastJudge = { clothes: [...selectedClothes], clo, activity, pmv, ppd };
  ui.identifyMsg.textContent = '';
  renderJudge();
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('照片讀取失敗'));
    reader.readAsDataURL(blob);
  });
}

// AI 只負責「看照片辨識衣物」，冷熱判斷交給 PMV 公式
async function identifyClothes() {
  if (!sb) { ui.identifyMsg.textContent = '尚未設定 Supabase，無法使用 AI。'; return; }
  if (!(await ensureAiConsent())) return;
  const file = ui.photo.files[0];
  if (!file) { ui.identifyMsg.textContent = '請先在左邊選一張穿搭照片。'; return; }
  ui.identifyBtn.disabled = true;
  ui.identifyMsg.textContent = 'AI 正在看你穿了什麼…';
  try {
    const blob = await compressImage(file, 768, 0.75);
    const image = await blobToBase64(blob);
    const options = Object.fromEntries(Object.entries(CLOTH_MAP).map(([id, v]) => [id, v.name]));
    const { items, comment } = await callAI({ mode: 'identify', image, options });
    const ids = (Array.isArray(items) ? items : []).filter((id) => CLOTH_MAP[id]);
    if (!ids.length) {
      ui.identifyMsg.textContent = comment || 'AI 看不太出來，請自己勾選看看。';
      return;
    }
    setClothes(ids);
    runJudge();
    ui.identifyMsg.textContent = `AI 幫你勾好了${comment ? `：${comment}` : ''}。不對的地方可以自己點選修改。`;
  } catch (err) {
    console.error(err);
    ui.identifyMsg.textContent = `AI 辨識失敗（${err.message || '請稍後再試'}），可以改用手動勾選。`;
  } finally {
    ui.identifyBtn.disabled = false;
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
  if (!(await ensureAiConsent())) return;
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
  ui.identifyBtn.addEventListener('click', identifyClothes);
  ui.judgeBtn.addEventListener('click', runJudge);
  ui.activity.addEventListener('change', () => { if (lastJudge) runJudge(); });
  ui.clothesBox.addEventListener('click', (e) => {
    const b = e.target.closest('.cloth');
    if (!b) return;
    const id = b.dataset.id;
    if (selectedClothes.has(id)) selectedClothes.delete(id); else selectedClothes.add(id);
    b.setAttribute('aria-pressed', selectedClothes.has(id) ? 'true' : 'false');
    if (lastJudge) runJudge();
  });
  ui.judgeResult.addEventListener('click', (e) => {
    const b = e.target.closest('[data-feel]');
    if (!b) return;
    updateCalib(b.dataset.feel);
    const radio = ui.uploadForm.querySelector(`input[name="feeling"][value="${b.dataset.feel}"]`);
    if (radio) radio.checked = true; // 同步到上傳表單的體感
  });
  ui.reloadOutfitsBtn.addEventListener('click', loadRecommendations);
  // 按讚（人氣區和列表都是動態產生，用事件委派）
  document.addEventListener('click', (e) => {
    const btn = e.target.closest('.react');
    if (btn && !btn.disabled) toggleReaction(btn);
  });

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
    ui.identifyBtn.disabled = true;
    ui.reloadOutfitsBtn.disabled = true;
    setUploadMsg('尚未設定 Supabase，穿搭功能暫時無法使用。', 'warn');
    ui.recHint.textContent = '尚未設定 Supabase，穿搭功能暫時無法使用。';
    setChatBusy(true);
  }

  renderClothes();
  loadSchoolWeather();
  startDailyWatcher();
}

document.addEventListener('DOMContentLoaded', init);
