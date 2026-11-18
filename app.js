// ====== 設定 ======
// 天氣改用 Open-Meteo：用經緯度查詢，免註冊、不需要 API Key

// Supabase 專案設定 (用來儲存穿搭照片與紀錄，步驟見 README)
// 這兩個值本來就會出現在前端，安全性由 supabase_setup.sql 裡的權限規則負責。
const SUPABASE_URL = 'https://hxuuvxzaiwcfljkfkemz.supabase.co'.replace(/\/+$/, '');
const SUPABASE_ANON_KEY = 'sb_publishable_G3bAvhnbj959x1c0biTZ5g_3-NznIOm';
const BUCKET = 'outfits';

const defaultLocation = {
  lat: 25.09528,
  lon: 121.54556,
  label: '東吳大學（士林校區）'
};

const ui = {
  statusBadge: document.getElementById('statusBadge'),
  location: document.getElementById('location'),
  temp: document.getElementById('temp'),
  feelsLike: document.getElementById('feelsLike'),
  humidity: document.getElementById('humidity'),
  description: document.getElementById('description'),
  updatedAt: document.getElementById('updatedAt'),
  icon: document.getElementById('icon'),
  message: document.getElementById('message'),
  refreshBtn: document.getElementById('refreshBtn'),
  notifyBtn: document.getElementById('notifyBtn'),
  testNotifyBtn: document.getElementById('testNotifyBtn'),
  // 穿搭
  uploadForm: document.getElementById('uploadForm'),
  photo: document.getElementById('photo'),
  preview: document.getElementById('preview'),
  dropText: document.getElementById('dropText'),
  outfitNote: document.getElementById('outfitNote'),
  submitBtn: document.getElementById('submitBtn'),
  uploadMsg: document.getElementById('uploadMsg'),
  gallery: document.getElementById('gallery'),
  recHint: document.getElementById('recHint'),
  reloadOutfitsBtn: document.getElementById('reloadOutfitsBtn'),
};

let lastWeather = null;
let lastLocationLabel = '';

// Supabase 尚未設定時，天氣功能照常運作，只有穿搭區顯示提示
const supabaseReady =
  typeof window.supabase !== 'undefined' &&
  SUPABASE_URL.startsWith('https://') &&
  SUPABASE_ANON_KEY !== 'YOUR_SUPABASE_ANON_KEY';
const sb = supabaseReady
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY)
  : null;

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

/* ---------------- 天氣 (Open-Meteo，用經緯度查詢) ---------------- */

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

// 把 Open-Meteo 的回應整理成跟原本相同的格式，其他程式不用改
function toWeatherData(om, lat, lon) {
  const c = om.current || {};
  const [main, description, icon] = WMO[c.weather_code] || ['Unknown', '未知', '03'];
  return {
    coord: { lat, lon },
    main: {
      temp: c.temperature_2m,
      feels_like: c.apparent_temperature,
      humidity: c.relative_humidity_2m,
    },
    weather: [{ main, description, icon: `${icon}${c.is_day ? 'd' : 'n'}` }],
  };
}

async function fetchWeather({ lat, lon, label }) {
  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', lat);
  url.searchParams.set('longitude', lon);
  url.searchParams.set('current', 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,is_day');
  url.searchParams.set('timezone', 'auto');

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
    setStatus('已更新');
    loadRecommendations(); // 天氣更新後，同步更新推薦穿搭
  } catch (err) {
    console.error(err);
    setStatus('更新失敗');
    setMessage(err.message || '取得天氣失敗，請稍後再試。', 'error');
  } finally {
    ui.refreshBtn.disabled = false;
  }
}

function renderWeather(data, labelFallback) {
  const { name, main, weather } = data;
  const weatherItem = weather && weather[0] ? weather[0] : {};

  const locationLabel = name || labelFallback || '未知地區';
  ui.location.textContent = name && labelFallback ? `${name} · ${labelFallback}` : locationLabel;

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
    ui.icon.src = `https://openweathermap.org/img/wn/${iconCode}@2x.png`;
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

function attemptGeolocation() {
  if (!('geolocation' in navigator)) {
    setStatus('裝置不支援定位，改用預設城市');
    setMessage('此瀏覽器不支援定位，改為顯示東吳大學（士林校區）天氣。');
    fetchWeather(defaultLocation);
    return;
  }

  setStatus('正在要求定位權限…');
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      const { latitude, longitude } = pos.coords;
      setStatus('已取得定位');
      fetchWeather({ lat: latitude, lon: longitude, label: '目前位置' });
    },
    (err) => {
      console.warn('Geolocation error', err);
      setStatus('定位失敗，改用預設城市');
      setMessage('無法取得定位，改為顯示東吳大學（士林校區）天氣。');
      fetchWeather(defaultLocation);
    },
    {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 0
    }
  );
}

/* ---------------- 通知 (沿用原本邏輯) ---------------- */

function updateNotificationButtonState() {
  if (typeof Notification === 'undefined') {
    ui.notifyBtn.disabled = true;
    ui.testNotifyBtn.disabled = true;
    return;
  }
  const permission = Notification.permission;
  ui.testNotifyBtn.disabled = permission !== 'granted' || !lastWeather;
  ui.notifyBtn.textContent = permission === 'granted' ? '通知已開啟' : '開啟天氣通知';
}

async function requestNotificationPermission() {
  if (!('Notification' in window)) {
    setMessage('此瀏覽器不支援通知功能。', 'warn');
    return;
  }
  const permission = await Notification.requestPermission();
  if (permission === 'granted') {
    setMessage('已開啟通知，可以發送測試通知。');
  } else if (permission === 'denied') {
    setMessage('通知權限被拒絕，如需使用請在瀏覽器設定中開啟。', 'warn');
  }
  updateNotificationButtonState();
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

  const { main, weather } = lastWeather;
  const weatherItem = weather && weather[0] ? weather[0] : {};
  const temp = main && Number.isFinite(main.temp) ? `${Math.round(main.temp)}°C` : '';
  const body = [temp, weatherItem.description].filter(Boolean).join(' · ');
  const iconCode = weatherItem.icon;

  new Notification('即時天氣通知', {
    body: body || '天氣更新',
    icon: iconCode ? `https://openweathermap.org/img/wn/${iconCode}@2x.png` : undefined,
  });
}

/* ---------------- 穿搭分享 (新增) ---------------- */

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
    ui.recHint.textContent = '尚未設定 Supabase，穿搭功能暫時無法使用（設定方式見 README）。';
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
    });
    if (insErr) throw insErr;

    setUploadMsg(`已上傳，並記錄當下 ${Math.round(w.main.temp)}°C・${weatherItem.description || ''}。`);
    resetUploadForm();
    loadRecommendations();
  } catch (err) {
    console.error(err);
    setUploadMsg(err.message || '上傳失敗，請稍後再試。', 'error');
  } finally {
    ui.submitBtn.disabled = false;
  }
}

/* ---------------- 事件與初始化 ---------------- */

function bindEvents() {
  ui.refreshBtn.addEventListener('click', () => {
    if (lastWeather && lastWeather.coord) {
      fetchWeather({
        lat: lastWeather.coord.lat,
        lon: lastWeather.coord.lon,
        label: lastLocationLabel,
      });
    } else {
      attemptGeolocation();
    }
  });

  ui.notifyBtn.addEventListener('click', requestNotificationPermission);
  ui.testNotifyBtn.addEventListener('click', sendTestNotification);

  ui.photo.addEventListener('change', onPhotoChange);
  ui.uploadForm.addEventListener('submit', submitOutfit);
  ui.reloadOutfitsBtn.addEventListener('click', loadRecommendations);
}

function init() {
  bindEvents();
  updateNotificationButtonState();

  if (!sb) {
    ui.submitBtn.disabled = true;
    ui.reloadOutfitsBtn.disabled = true;
    setUploadMsg('尚未設定 Supabase，穿搭功能暫時無法使用。', 'warn');
    ui.recHint.textContent = '尚未設定 Supabase，穿搭功能暫時無法使用（設定方式見 README）。';
  }

  attemptGeolocation();
}

document.addEventListener('DOMContentLoaded', init);