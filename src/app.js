import { invoke, listen, listenHere, isDemo, isElectron, tauriFile, bridgeInfo } from "./tauri-shim.js";
import { uiIcon } from "./ui-icons.js";
import { applyLanguage, t } from "./i18n.js";
import { askLanguage, runTour } from "./tour.js";
// Язык — до первой отрисовки: из прошлого запуска (настройки придут позже)
let uiLang = "en";
try { uiLang = localStorage.getItem("sd-lang") === "ru" ? "ru" : "en"; } catch {}
applyLanguage(uiLang);

if (isElectron) document.documentElement.classList.add("electron");

// все немые падения — сразу тостом на экран
window.addEventListener("error", (e) => {
  try { toast("JS-ошибка: " + (e.message || e.error), true); } catch {}
});
window.addEventListener("unhandledrejection", (e) => {
  try { toast("Ошибка: " + (e.reason?.message || e.reason), true); } catch {}
});

const $ = (s) => document.querySelector(s);
let settings = null, profile = { nickname: "", avatar: "" };
let peers = [], selectedIp = null, chats = {}, unread = {};
let groups = [], selGroup = null, myIp = "", myIps = [];
const TOUR_IP = "tour"; // «адрес» тестового контакта из обучения
let tourPeer = null;
const seenIds = new Set(); // защита от дублей сообщений
let pendingFile = null;
let uiHidden = document.hidden, uiReady = false;
const pendingUi = new Set();
let peerUiTimer = null;
function deferUi(render) {
  if (uiHidden || document.hidden) { pendingUi.add(render); return true; }
  pendingUi.delete(render);
  return false;
}
function flushUi() {
  if (!uiReady || uiHidden || document.hidden) return;
  clearTimeout(peerUiTimer); peerUiTimer = null;
  if (pendingUi.has(renderChat)) pendingUi.delete(renderPeerChat);
  if (pendingUi.has(renderChat) || pendingUi.has(renderPeerChat)) pendingUi.delete(renderPinned);
  const renders = [...pendingUi]; pendingUi.clear();
  for (const render of renders) render();
}
function schedulePeerUi() {
  for (const render of [renderContacts, renderGroups, renderConv, renderPeerCard, renderPeerChat, renderPeerCallStage]) pendingUi.add(render);
  if (!uiHidden && !document.hidden && !peerUiTimer) peerUiTimer = setTimeout(flushUi, 120);
}
// hidden — окно не видно (свёрнуто, в трее): отрисовку откладываем.
// paused — ещё и игра во весь экран, а SafeDrop не в фокусе: окно может быть
// на втором мониторе, поэтому сообщения показываем, а видеофон и анимации
// (нагрузка на видеокарту) ставим на паузу.
let uiPaused = false;
function setUiHidden(hidden, paused = hidden) {
  const changed = uiHidden !== hidden;
  uiHidden = hidden;
  uiPaused = hidden || paused;
  document.body.classList.toggle("sd-paused", uiPaused);
  if (changed && !hidden) flushUi();
}
// Сравниваем исходный HTML, а не сериализацию DOM (браузер меняет её).
function setUiHtml(el, html) {
  if (el._sdHtml === html) return;
  el.innerHTML = html; el._sdHtml = html;
}
function setUiAvatar(el, html) {
  if (el._sdAvatar === html) return;
  const template = document.createElement("template"); template.innerHTML = html;
  const next = template.content.firstElementChild;
  next._sdAvatar = html; el.replaceWith(next);
}

// ---------- helpers ----------
// Ошибки ядра (сеть, файлы) — человеческим языком: что случилось и что сделать.
// Сырой текст остаётся в подсказке при наведении и в консоли.
const HUMAN_ERRORS = [
  [/тайм-аут подключения|timed out|os error 10060|deadline has elapsed/i, "Друг не отвечает. Проверь, что у него запущен SafeDrop (и Radmin VPN, если вы через него)."],
  [/os error 10061|connection refused|actively refused|отверг/i, "Друг не принимает соединение: у него закрыт SafeDrop или порт закрыт брандмауэром."],
  [/os error 1006[45]|os error 10051|network is unreachable|host is unreachable|no route/i, "Нет пути до друга по сети. Проверь Radmin VPN или локальную сеть."],
  [/os error 1005[34]|connection reset|broken pipe|connection aborted|unexpected eof/i, "Связь оборвалась. Попробуй ещё раз."],
  [/контакт сейчас не подключён к серверу/i, "Друг сейчас не подключён к серверу. Сообщение уйдёт, когда он появится."],
  [/прямой адрес контакта неизвестен/i, "Сервер SafeDrop недоступен, а прямого адреса этого друга ещё нет. Включите оба Radmin VPN или подождите сервер."],
  [/нет связи с сервером/i, "Нет связи с сервером SafeDrop — пока работаем напрямую (LAN, Radmin)."],
  [/ключ собеседника не совпал|чужой ключ|key mismatch|ключ.*не совпал/i, "Ключ друга сменился. Проверь код безопасности в его карточке, прежде чем продолжать."],
  [/os error 5\b|access is denied|отказано в доступе \(os/i, "Нет доступа к файлу или папке. Закрой программу, которая его держит, или выбери другую папку."],
  [/os error [23]\b|cannot find the (file|path)|не удается найти|no such file/i, "Файл не найден — его переместили или удалили."],
  [/os error 112\b|not enough space|недостаточно места/i, "На диске не хватает места."],
];
// сервер указан, но сейчас недоступен (srv объявлен ниже по модулю)
function srvDown() { try { return srv.mode === "server" && srv.state !== "online"; } catch { return false; } }
function humanError(text) {
  const raw = String(text ?? "");
  for (const [re, human] of HUMAN_ERRORS) if (re.test(raw)) return human;
  return "";
}
function toast(msg, err = false) {
  // Toasts are plain text. Drop legacy inline icon markup instead of showing
  // raw SVG/HTML or interpreting untrusted message content as HTML.
  let text = String(msg ?? "")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<\/?[a-z][^>]*>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  let raw = "";
  if (err) {
    const human = humanError(text);
    if (human) {
      raw = text;
      // «Не отправлено: <ошибка>» — приставку с контекстом оставляем
      const ctx = /^([^:]{2,40}):\s/.exec(text);
      text = ctx && !humanError(ctx[1]) ? `${ctx[1]}: ${human}` : human;
      console.warn("SafeDrop:", raw);
    }
  }
  const host = $("#toast");
  if (!host) return;
  // то же сообщение уже на экране — продлеваем его, а не складываем стопкой
  // (повторные звонки без микрофона давали десятки одинаковых ошибок)
  const same = [...host.children].find((x) => x.textContent === text && x.classList.contains("err") === !!err);
  const d = same || document.createElement("div");
  if (!same) {
    d.className = "toast" + (err ? " err" : "");
    d.textContent = text;
    if (raw) d.title = raw;
    host.appendChild(d);
  }
  clearTimeout(d._t);
  d._t = setTimeout(() => d.remove(), err ? 7000 : 4500);
}
function esc(s) { return String(s ?? "").replace(/[&<>"]/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c])); }
function fmtSpeed(bps) { if (!bps) return "—"; const u=["Б/с","КБ/с","МБ/с","ГБ/с"]; let i=0,v=bps; while(v>1024&&i<3){v/=1024;i++;} return `${v.toFixed(1)} ${u[i]}`; }
function fmtSize(b) { const u=["Б","КБ","МБ","ГБ","ТБ"]; let i=0,v=b||0; while(v>1024&&i<4){v/=1024;i++;} return `${v.toFixed(1)} ${u[i]}`; }
function fileName(p) { return String(p || "").split(/[\\/]/).pop(); }
// имя, которое задал я; пусто — не задавал. До 0.3.51 сюда же попадало имя
// компьютера: пока друг не подключится, узнаём его по виду «DESKTOP-…»
function myAlias(p) {
  const n = (p.name || "").trim();
  return !n || n === p.ip || (!p.device && p.nickname && /^(DESKTOP|LAPTOP|WIN)-[A-Z0-9]+$/i.test(n)) ? "" : n;
}
// моё имя для контакта, иначе его ник, иначе имя компьютера
function dispName(p) { return myAlias(p) || p.nickname || p.device || showAddr(p.ip); }
// автор сообщения: контакта — под тем именем, под которым он у меня
function msgAuthor(m) {
  if (m.from_me) return makeMyNick();
  const nick = m.from_nick || "?", key = m.peer || "";
  let p = key === TOUR_IP ? tourPeer : peers.find((x) => (m.from_ip && peerAddrs(x).includes(m.from_ip)) || x.ip === key);
  if (!p && !m.from_ip && key.startsWith("g:")) {
    // только старые сообщения без адреса: ник может взять кто угодно
    const g = groups.find((x) => `g:${x.id}` === key);
    const same = peers.filter((x) => x.nickname === m.from_nick && g?.members.some((a) => peerAddrs(x).includes(a)));
    if (same.length === 1) p = same[0];
  }
  return p ? myAlias(p) || p.nickname || nick : nick;
}
// адрес для показа: контакт через сервер — коротко, а не 64 знака ключа
function showAddr(ip) { const s = String(ip ?? ""); return s.startsWith("sd-") ? `сервер · ${s.slice(3, 11)}` : s; }
// у одного компьютера бывает несколько адресов (LAN, Radmin, через сервер) —
// это один контакт; показываем тот, через который он доступен в этом режиме
function peerAddrs(p) { return [...new Set([p?.ip, ...(p?.ips || [])].filter(Boolean))]; }
function liveAddr(p) {
  let viaSrv = false;
  try { viaSrv = srv.mode === "server" && srv.state === "online"; } catch {} // srv объявлен ниже по модулю
  return peerAddrs(p).find((a) => a.startsWith("sd-") === viaSrv) || p.ip;
}
// закреплённые сообщения бывших отдельных контактов-адресов — в чат контакта
function migratePinned() {
  const all = pinnedMap();
  let changed = false;
  for (const p of peers || []) {
    for (const a of peerAddrs(p)) {
      if (a === p.ip || !Array.isArray(all[a])) continue;
      const rows = [...(all[p.ip] || [])];
      for (const r of all[a]) if (!rows.some((x) => x.id === r.id)) rows.push(r);
      all[p.ip] = rows.slice(-5);
      delete all[a];
      changed = true;
    }
  }
  if (changed) try { localStorage.setItem(PIN_STORE, JSON.stringify(all)); } catch {}
}
function dispAva(p) { return p.custom_avatar || p.avatar || ""; }
// Avatars and chat images come from peers: accept only a base64 image data URL
// (or a local file URL we built ourselves), always escaped.
function safeImg(src) {
  const s = String(src || "");
  return /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(s) || /^(https?:\/\/asset\.localhost\/|asset:\/\/)/.test(s) ? s : "";
}
function avaInner(a, letter) { const s = safeImg(a); return s ? `<img src="${esc(s)}" />` : esc(letter); }
function avaHTML(p, cls) {
  const letter = (dispName(p) || "?")[0].toUpperCase();
  return `<span class="ava ${cls}${p.online === false ? " off" : ""}"><span>${avaInner(dispAva(p), letter)}</span></span>`;
}
function showHelp(title, html, actionLabel, actionFn) {
  $("#help-title").textContent = title;
  $("#help-body").innerHTML = html;
  const b = $("#help-ok");
  const nb = b.cloneNode(true); b.replaceWith(nb);
  nb.textContent = "Понятно";
  nb.onclick = () => $("#help-modal").classList.add("hidden");
  let ab = $("#help-act");
  if (ab) ab.remove();
  if (actionLabel) {
    ab = document.createElement("button");
    ab.id = "help-act"; ab.className = "danger big"; ab.innerHTML = actionLabel; // подпись из нашего кода, с иконкой
    ab.onclick = actionFn;
    nb.after(ab);
  }
  $("#help-modal").classList.remove("hidden");
}
$("#help-ok").onclick = () => $("#help-modal").classList.add("hidden");

// ---------- theme engine ----------
// Совпадает с ThemeConfig::default(); старые значения не заменяем при загрузке.
const THEME_DEFAULT = {
  bg_mode: "gradient", bg_color: "#141824", bg_gradient: "linear-gradient(135deg,#1a2138,#0d1020)", bg_image: "",
  blur: 14, opacity: 0.92, gap_opacity: 0, panel_color: "", panel_border_color: "rgba(255,255,255,.09)",
  accent: "#5b8cff", accent_secondary: "#9b59ff", radius: 14, font: "Segoe UI", custom_css: "",
  text_color: "#eef1f8", muted_color: "#9aa3b8", btn_color: "rgba(255,255,255,.1)", btn_text: "#eef1f8",
  active_btn_text: "#ffffff", button_mode: "legacy", link_color: "#7aa2ff",
  button_gradient_from: "#5b8cff", button_gradient_to: "#9b59ff", button_gradient_angle: 135,
  message_own_color: "transparent", message_peer_color: "transparent", input_color: "",
};
function normalizeTheme(theme = {}) {
  const t = { ...THEME_DEFAULT, ...theme };
  // Отделяем панели до первого изменения фона, в том числе у старых тем.
  t.panel_color = t.panel_color || t.bg_color || THEME_DEFAULT.bg_color;
  return t;
}
function rgbaToHex(s) {
  const m = String(s || "").match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (m) return "#" + [1, 2, 3].map((i) => Number(m[i]).toString(16).padStart(2, "0")).join("");
  if (/^#[0-9a-fA-F]{6}$/.test(String(s || "").trim())) return s.trim();
  if (/^#[0-9a-fA-F]{3}$/.test(String(s || "").trim())) return "#" + s.trim().slice(1).split("").map((c) => c + c).join("");
  return null;
}
function colorAlpha(s) {
  if (s === "transparent") return 0;
  const m = String(s || "").match(/^rgba\([^,]+,[^,]+,[^,]+,\s*([\d.]+)\s*\)$/i);
  return m ? Math.min(1, Math.max(0, Number(m[1]))) : 1;
}
// Цвет и его плотность редактируются раздельно, хранятся одной CSS-строкой.
// Не трогаем исходную строку, пока соответствующие поля не изменились.
function themeColor(id, old, fallback = old) {
  const hex = $("#" + id).value;
  const alpha = Number($("#" + id + "-opacity").value) / 100;
  const previous = old || fallback;
  if (hex.toLowerCase() === (rgbaToHex(previous) || "#000000").toLowerCase() && Math.round(colorAlpha(previous) * 100) === Math.round(alpha * 100)) return old;
  return hexA(hex, alpha);
}
function syncThemeColor(id, color) {
  $("#" + id).value = rgbaToHex(color) || "#000000";
  $("#" + id + "-opacity").value = Math.round(colorAlpha(color) * 100);
}
function backgroundGradientParts(value) {
  const m = String(value).match(/^linear-gradient\(\s*([\d.]+)deg\s*,\s*(#[\da-f]{6})\s*,\s*(#[\da-f]{6})\s*\)$/i);
  return m ? { angle: Number(m[1]), from: m[2], to: m[3] } : { angle: 135, from: "#1a2138", to: "#0d1020" };
}
function syncBackgroundGradient() {
  const g = backgroundGradientParts(settings.theme.bg_gradient);
  $("#th-bg-gradient-from").value = g.from;
  $("#th-bg-gradient-to").value = g.to;
  $("#th-bg-gradient-angle").value = g.angle;
  $("#th-bg-gradient-css").value = settings.theme.bg_gradient;
}
function syncThemeControls() {
  const t = settings.theme;
  const values = {
    "th-color": t.bg_color, "th-panel": t.panel_color, "th-button-mode": t.button_mode,
    "th-button-gradient-from": t.button_gradient_from, "th-button-gradient-to": t.button_gradient_to,
    "th-button-gradient-angle": t.button_gradient_angle, "th-blur": t.blur, "th-opacity": Math.round(t.opacity * 100),
    "th-gap": Math.round((1 - t.gap_opacity) * 100), "th-accent": t.accent, "th-accent2": t.accent_secondary,
    "th-radius": t.radius, "th-font": t.font, "th-css": t.custom_css, "th-text": t.text_color,
    "th-muted": t.muted_color, "th-btntext": t.btn_text, "th-active-btntext": t.active_btn_text, "th-link": t.link_color,
  };
  for (const [id, value] of Object.entries(values)) document.getElementById(id).value = value;
  syncThemeColor("th-btn", t.btn_color);
  syncThemeColor("th-panel-border", t.panel_border_color);
  syncThemeColor("th-message-own", t.message_own_color);
  syncThemeColor("th-message-peer", t.message_peer_color);
  syncThemeColor("th-input", t.input_color || "rgba(0,0,0,.35)");
  syncBackgroundGradient();
}
function hexA(hex, a) {
  let h = String(hex || "#141824").replace("#", "");
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return `rgba(20,24,40,${a})`;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}
// ---------- видео на фоне окна ----------
// Без звука, по кругу. Видео стоит на паузе (не декодируется и не грузит
// процессор/видеокарту), пока окно свёрнуто, спрятано в трей или открыто на
// основном экране без дела: не в фокусе и мышка не над ним. На втором экране
// играет и без фокуса.
const BG_VIDEO_EXT = /\.(mp4|m4v|webm|mov|mkv)$/i;
function isBgVideo(path) { return BG_VIDEO_EXT.test(path || ""); }
let bgVideoSync = 0;
// Окно спрятано дольше BG_FREE_MS — отдаём видеопамять фона и кэши WebView2;
// показали — возвращаем с того же места. Видно, но без дела — только кэши.
const BG_FREE_MS = 20000;
let bgHiddenAt = 0, bgIdleAt = 0, uiMemoryLow = false;
let bgPaused = false, bgHover = false;
document.documentElement.addEventListener("pointerenter", () => { bgHover = true; syncBgVideo(); });
document.documentElement.addEventListener("pointerleave", () => { bgHover = false; syncBgVideo(); });
// Окно на основном (или единственном) экране. Не узнали — считаем, что нет:
// лучше лишний раз играть, чем замереть на виду.
async function bgOnMainScreen() {
  const api = window.__TAURI__?.window;
  try {
    const [cur, main] = await Promise.all([api.currentMonitor(), api.primaryMonitor()]);
    return !!cur && !!main && cur.position.x === main.position.x && cur.position.y === main.position.y;
  } catch { return false; }
}
function bgVideoLoad(v, src) {
  const at = v.dataset.src ? v.currentTime : 0; // тот же ролик, но лёгкая копия — продолжаем с места
  v.dataset.src = src;
  if (v.dataset.freed) return; // окно спрятано: загрузится при показе
  v.src = tauriFile(src);
  if (at > 0) v.currentTime = at;
  if (!bgPaused) v.play().catch(() => {}); // новый src сам не продолжает
}
function bgVideoFree(v) {
  if (!v || v.dataset.freed) return;
  v.dataset.freed = "1"; v.dataset.at = v.currentTime;
  v.pause(); v.removeAttribute("src"); v.load();
}
function bgVideoBack(v) {
  if (!v || !v.dataset.freed) return;
  delete v.dataset.freed;
  if (!v.dataset.src) return;
  v.src = tauriFile(v.dataset.src);
  v.currentTime = Number(v.dataset.at) || 0;
  if (!bgPaused) v.play().catch(() => {});
}
function syncMemory(gone, idle) {
  if (!gone) bgHiddenAt = 0;
  else if (!bgHiddenAt) bgHiddenAt = Date.now();
  if (!gone && !idle) bgIdleAt = 0;
  else if (!bgIdleAt) bgIdleAt = Date.now();
  const free = gone && Date.now() - bgHiddenAt >= BG_FREE_MS;
  const v = $("#bg-video");
  if (free) bgVideoFree(v); else bgVideoBack(v);
  const low = bgIdleAt > 0 && Date.now() - bgIdleAt >= BG_FREE_MS && !inVoice(); // во время звонка страницу не ужимаем
  if (low === uiMemoryLow) return;
  uiMemoryLow = low;
  invoke("ui_memory", { low }).catch(() => {});
}
// Ролик больше или чаще, чем выбрано в «Оформлении», ядро один раз пережимает в
// лёгкую копию. Готовую берём сразу; если её ещё делают — пока играет то, что
// играло (сменили качество), или оригинал.
let bgVideoAsk = 0;
const BG_VIDEO_NOTE = "Чем меньше качество и кадров, тем меньше памяти занимает фон. Сам файл не меняется.";
function bgVideoLimit() { return { height: settings.bg_video_height ?? 720, fps: settings.bg_video_fps ?? 30 }; }
async function bgVideoPick(v, path) {
  const ask = ++bgVideoAsk;
  const light = invoke("light_bg_video", { path, ...bgVideoLimit() }).catch(() => path);
  const mine = (p) => p && ask === bgVideoAsk && v.isConnected && v.dataset.path === path && v.dataset.src !== p;
  const first = await Promise.race([light, new Promise((r) => setTimeout(r, 700, null))]);
  const now = first || v.dataset.src || path;
  if (mine(now)) { bgVideoLoad(v, now); syncBgVideo(); }
  if (!first && ask === bgVideoAsk) $("#bg-video-note").textContent = "Готовлю видео, это займёт несколько секунд…";
  const best = await light;
  if (mine(best)) { bgVideoLoad(v, best); syncBgVideo(); }
  if (ask === bgVideoAsk) $("#bg-video-note").textContent = BG_VIDEO_NOTE;
}
// Списки «Качество видео» и «Кадров в секунду»: показать выбор, включить для видео.
function bgVideoControls(isVideo) {
  const { height, fps } = bgVideoLimit();
  for (const [id, value] of [["#bg-video-height", height], ["#bg-video-fps", fps]]) { $(id).value = String(value); $(id).disabled = !isVideo; }
}
function setBgVideo(path) {
  let v = $("#bg-video");
  if (!path) {
    bgVideoAsk++; // копию, которую ещё делают, уже не ждём
    $("#bg-video-note").textContent = BG_VIDEO_NOTE;
    if (v) { v.pause(); v.removeAttribute("src"); v.load(); v.remove(); } // отпустить декодер и буферы
    return;
  }
  if (!v) {
    v = document.createElement("video");
    v.id = "bg-video";
    v.muted = true; v.loop = true; v.playsInline = true; v.disablePictureInPicture = true;
    v.setAttribute("aria-hidden", "true");
    v.onerror = () => {
      // лёгкая копия испорчена или удалена — играем сам ролик
      if (v.dataset.src && v.dataset.src !== v.dataset.path) return bgVideoLoad(v, v.dataset.path);
      toast("Видео для фона не открывается: " + fileName(v.dataset.path || ""), true);
    };
    $("#bg").appendChild(v);
  }
  if (v.dataset.path !== path) { v.dataset.path = path; delete v.dataset.src; v.dataset.at = 0; void bgVideoPick(v, path); }
  syncBgVideo();
}
async function bgWindowHidden() {
  if (document.hidden) return true;
  const w = window.__TAURI__?.window?.getCurrentWindow?.();
  if (!w) return false;
  try { return (await w.isMinimized()) || !(await w.isVisible()); } catch { return false; }
}
async function syncBgVideo() {
  const gen = ++bgVideoSync;
  if (document.hidden) setUiHidden(true);
  const w = window.__TAURI__?.window?.getCurrentWindow?.();
  const [hidden, fullscreen, focused] = await Promise.all([
    bgWindowHidden(),
    invoke("fullscreen_app_running").catch(() => false),
    w?.isFocused ? w.isFocused().catch(() => document.hasFocus()) : document.hasFocus(),
  ]);
  const gone = document.hidden || hidden;
  const idle = !gone && !focused && !bgHover && await bgOnMainScreen();
  if (gen !== bgVideoSync) return;
  setUiHidden(gone, gone || (!!fullscreen && !focused));
  bgPaused = uiPaused || idle;
  syncMemory(gone, idle);
  const v = $("#bg-video");
  if (!v || !v.getAttribute("src")) return;
  if (bgPaused) { if (!v.paused) v.pause(); }
  else if (v.paused) v.play().catch(() => {});
}
document.addEventListener("visibilitychange", syncBgVideo);
window.addEventListener("focus", syncBgVideo);
window.addEventListener("blur", syncBgVideo);
for (const ev of ["tauri://resize", "tauri://focus", "tauri://blur"]) listen(ev, syncBgVideo).catch?.(() => {});
// Опрос нужен и при статическом фоне: сворачивание/трей не всегда меняют document.hidden.
setInterval(syncBgVideo, 2000);

function applyTheme() {
  const t = normalizeTheme(settings.theme);
  const base = t.bg_color || "#141824";
  const panel = t.panel_color;
  const alpha = t.opacity;
  const bg = $("#bg");
  const bgVideo = t.bg_mode === "image" && isBgVideo(t.bg_image) ? t.bg_image : "";
  if (t.bg_mode === "color") bg.style.background = base;
  else if (bgVideo) bg.style.background = base; // подложка, пока видео грузится
  else if (t.bg_mode === "image" && t.bg_image) bg.style.background = `url("${tauriFile(t.bg_image)}") center/cover`;
  else bg.style.background = t.bg_gradient || base;
  setBgVideo(bgVideo);
  document.body.style.background = base;
  const r = document.documentElement.style;
  // Эти переменные раньше задавались только CSS. Сохраняем приоритет
  // пользовательского CSS; setProperty не позволяет строке выйти из правила.
  const tokens = $("#theme-tokens").sheet.cssRules[0].style;
  r.setProperty("--bg", base);
  r.setProperty("--gradient", t.bg_gradient || base);
  r.setProperty("--accent", t.accent || "#5b8cff");
  // текст на кнопках цвета акцента: на светлом акценте белый не прочитать
  const [ar, ag, ab] = hexA(t.accent || "#5b8cff", 1).match(/\d+/g).map(Number);
  r.setProperty("--on-accent", ar * .299 + ag * .587 + ab * .114 > 170 ? "#111318" : "#fff");
  tokens.setProperty("--accent2", t.accent_secondary || "#9b59ff");
  r.setProperty("--button-gradient-from", t.button_gradient_from || "#5b8cff");
  r.setProperty("--button-gradient-to", t.button_gradient_to || "#9b59ff");
  r.setProperty("--button-gradient-angle", `${t.button_gradient_angle ?? 135}deg`);
  const buttonGradient = "linear-gradient(var(--button-gradient-angle),var(--button-gradient-from),var(--button-gradient-to))";
  const activeButton = t.button_mode === "color" ? "var(--btn)" : buttonGradient;
  if (t.button_mode === "legacy") {
    r.removeProperty("--active-btn"); r.removeProperty("--send-btn");
    r.removeProperty("--composer-btn"); r.removeProperty("--composer-btn-text");
  } else {
    r.setProperty("--active-btn", activeButton); r.setProperty("--send-btn", activeButton);
    r.setProperty("--composer-btn", "var(--btn)"); r.setProperty("--composer-btn-text", "var(--btn-text)");
  }
  r.setProperty("--active-btn-text", t.active_btn_text);
  r.setProperty("--radius", `${t.radius}px`);
  r.setProperty("--blur", `${t.blur ?? 14}px`);
  r.setProperty("--font", t.font || "Segoe UI");
  r.setProperty("--text", t.text_color || "#eef1f8");
  r.setProperty("--muted", t.muted_color || "#9aa3b8");
  r.setProperty("--btn", t.btn_color || "rgba(255,255,255,.1)");
  r.setProperty("--btn-text", t.btn_text || "#eef1f8");
  r.setProperty("--link", t.link_color || "#7aa2ff");
  r.setProperty("--panel", hexA(panel, alpha));
  // меню, подсказки и окна поверх — читаемыми даже при плотности 0
  r.setProperty("--panel2", hexA(panel, Math.min(1, Math.max(0.55, alpha + 0.08))));
  // промежутки между панелями и края окна: заливка цветом панелей (0 — сквозь
  // них виден фон, как раньше). Заливка лежит и под панелями, поэтому их
  // собственная плотность пересчитана: вместе выходит ровно «Плотность»
  const gapA = Math.min(1, Math.max(0, Number(t.gap_opacity) || 0));
  const inA = gapA >= alpha ? 0 : 1 - (1 - alpha) / (1 - gapA);
  r.setProperty("--gap-tint", hexA(panel, gapA));
  r.setProperty("--panel-in", hexA(panel, inA));
  tokens.setProperty("--line", t.panel_border_color);
  r.setProperty("--message-own", t.message_own_color);
  r.setProperty("--message-peer", t.message_peer_color);
  const gv = $("#th-gap-v"); if (gv) gv.textContent = `${Math.round((1 - gapA) * 100)}%`;
  r.setProperty("--card", "rgba(255,255,255,.055)");
  // Старый --input используется также под вкладками и значками: эти классы
  // не перекрашиваем настройкой полей ввода.
  r.setProperty("--input", "rgba(0,0,0,.35)");
  if (t.input_color) r.setProperty("--field-input", t.input_color);
  else r.removeProperty("--field-input");
  r.setProperty("--hover", "rgba(255,255,255,.08)");
  $("#custom-css").textContent = t.custom_css || "";
  const bv = $("#th-blur-v"); if (bv) bv.textContent = `${t.blur ?? 14}px`;
  const ov = $("#th-opacity-v"); if (ov) ov.textContent = `${Math.round(alpha * 100)}%`;
  const rv = $("#th-radius-v"); if (rv) rv.textContent = `${t.radius}px`;
  for (const id of ["th-btn", "th-panel-border", "th-message-own", "th-message-peer", "th-input"]) {
    $("#" + id + "-opacity-v").textContent = `${$("#" + id + "-opacity").value}%`;
  }
  $("#th-button-gradient-angle-v").textContent = `${t.button_gradient_angle}°`;
  $("#button-gradient-preview").style.background = activeButton;
  $("#th-bg-gradient-angle-v").textContent = `${$("#th-bg-gradient-angle").value}°`;
  $("#bg-gradient-preview").style.background = t.bg_gradient;
  $("#th-bg-image-name").textContent = t.bg_image ? (isBgVideo(t.bg_image) ? "Видео: " : "") + fileName(t.bg_image) : "Картинка или видео не выбраны";
  bgVideoControls(t.bg_mode === "image" && isBgVideo(t.bg_image));
  // Не скрываем поля режима: поиск по настройкам должен находить их всегда.
  document.querySelectorAll("[data-theme-bg]").forEach((el) => { el.disabled = el.dataset.themeBg !== t.bg_mode; });
  document.querySelectorAll("[data-theme-button-gradient]").forEach((el) => { el.disabled = t.button_mode === "color"; });
  document.querySelectorAll(".seg-theme .seg-btn").forEach((b) => b.classList.toggle("active", b.dataset.bg === (t.bg_mode || "gradient")));
}

// ---------- call screen appearance ----------
const CALL_UI_DEFAULT = {
  tile_size: 120,
  avatar_size: 120,
  show_names: true,
  ring_color: "#23a559",
  ring_width: 4,
  people_pos: "bottom",
  show_controls: true,
  bg_mode: "gradient",
  bg_color: "#1b1230",
  bg_from: "#1b1230",
  bg_to: "#120d20",
  accent_color: "#7c3aed",
  text_color: "#f2f3f5",
  show_logo: true,
};
function callUiSettings() {
  return { ...CALL_UI_DEFAULT, ...(settings?.call_ui || {}) };
}
function applyCallUi() {
  const u = callUiSettings();
  const cs = $("#call-screen");
  if (cs) {
    cs.style.setProperty("--cs-tile", `${u.tile_size}px`);
    cs.style.setProperty("--cs-avatar", `${u.avatar_size}px`);
    cs.style.setProperty("--cs-ring", u.ring_color);
    cs.style.setProperty("--cs-ring-w", `${u.ring_width}px`);
    cs.style.setProperty("--cs-bg", u.bg_color);
    cs.style.setProperty("--cs-bg-from", u.bg_from);
    cs.style.setProperty("--cs-bg-to", u.bg_to);
    cs.style.setProperty("--cs-accent", u.accent_color);
    cs.style.setProperty("--cs-text", u.text_color);
    cs.classList.toggle("cs-solid", u.bg_mode === "solid");
    cs.classList.toggle("cs-hide-logo", !u.show_logo);
    cs.classList.toggle("cs-hide-names", !u.show_names);
    cs.classList.toggle("cs-people-center", u.people_pos === "center");
    cs.classList.toggle("cs-hide-controls", !u.show_controls);
  }
  const dlg = $("#dialog");
  if (dlg) {
    dlg.style.setProperty("--vtile-w", `${Math.round(Number(u.tile_size) * 1.08)}px`);
    dlg.style.setProperty("--vava", `${Math.round(Number(u.avatar_size) * 0.73)}px`);
    dlg.style.setProperty("--vring", u.ring_color);
    dlg.style.setProperty("--vring-w", `${u.ring_width}px`);
    dlg.classList.toggle("call-hide-names", !u.show_names);
  }
}
function syncCallUiControls() {
  const u = callUiSettings();
  const setVal = (id, v) => { const el = document.getElementById(id); if (el && document.activeElement !== el) el.value = v; };
  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setVal("call-tile-size", u.tile_size); setText("call-tile-size-v", `${u.tile_size}px`);
  setVal("call-avatar-size", u.avatar_size); setText("call-avatar-size-v", `${u.avatar_size}px`);
  const names = $("#call-show-names"); if (names) names.checked = !!u.show_names;
  setVal("call-ring-color", u.ring_color);
  setVal("call-ring-width", u.ring_width); setText("call-ring-width-v", `${u.ring_width}px`);
  setVal("call-people-pos", u.people_pos);
  const ctl = $("#call-show-controls"); if (ctl) ctl.checked = !!u.show_controls;
  setVal("call-bg-mode", u.bg_mode);
  setVal("call-bg-color", u.bg_color);
  setVal("call-bg-from", u.bg_from);
  setVal("call-bg-to", u.bg_to);
  setVal("call-accent-color", u.accent_color);
  setVal("call-text-color", u.text_color);
  const logo = $("#call-show-logo"); if (logo) logo.checked = !!u.show_logo;
}
let callUiSaveTimer = null;
function readCallUiControls() {
  if (!settings) return;
  settings.call_ui = {
    tile_size: Number($("#call-tile-size")?.value) || CALL_UI_DEFAULT.tile_size,
    avatar_size: Number($("#call-avatar-size")?.value) || CALL_UI_DEFAULT.avatar_size,
    show_names: !!$("#call-show-names")?.checked,
    ring_color: $("#call-ring-color")?.value || CALL_UI_DEFAULT.ring_color,
    ring_width: Number($("#call-ring-width")?.value) || 0,
    people_pos: $("#call-people-pos")?.value === "center" ? "center" : "bottom",
    show_controls: !!$("#call-show-controls")?.checked,
    bg_mode: $("#call-bg-mode")?.value === "solid" ? "solid" : "gradient",
    bg_color: $("#call-bg-color")?.value || CALL_UI_DEFAULT.bg_color,
    bg_from: $("#call-bg-from")?.value || CALL_UI_DEFAULT.bg_from,
    bg_to: $("#call-bg-to")?.value || CALL_UI_DEFAULT.bg_to,
    accent_color: $("#call-accent-color")?.value || CALL_UI_DEFAULT.accent_color,
    text_color: $("#call-text-color")?.value || CALL_UI_DEFAULT.text_color,
    show_logo: !!$("#call-show-logo")?.checked,
  };
  applyCallUi();
  syncCallUiControls();
  clearTimeout(callUiSaveTimer);
  callUiSaveTimer = setTimeout(() => invoke("save_settings", { settings }).catch((e) => toast("" + e, true)), 250);
}
function bindCallUiControls() {
  ["call-tile-size", "call-avatar-size", "call-show-names", "call-ring-color", "call-ring-width", "call-people-pos", "call-show-controls", "call-bg-mode", "call-bg-color", "call-bg-from", "call-bg-to", "call-accent-color", "call-text-color", "call-show-logo"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("input", readCallUiControls);
    el.addEventListener("change", readCallUiControls);
  });
  const reset = $("#btn-call-ui-reset");
  if (reset) reset.onclick = () => {
    if (!settings) return;
    settings.call_ui = { ...CALL_UI_DEFAULT };
    applyCallUi(); syncCallUiControls();
    invoke("save_settings", { settings }).then(() => toast("Вид звонка сброшен")).catch((e) => toast("" + e, true));
  };
}
bindCallUiControls();

// ---------- load ----------
const bootBuild = await invoke("get_build_info").catch(() => null);
let hostOs = bootBuild?.os || "windows";
const webkitLinux = () => hostOs === "linux" && !isElectron;
function hideExplorerOptions() {
  $("#set-ctxmenu")?.closest("label")?.style.setProperty("display", "none");
  $("#btn-ctx-refresh")?.style.setProperty("display", "none");
}
if (hostOs !== "windows") hideExplorerOptions();
async function loadAll() {
  settings = await invoke("get_settings");
  try { profile = await invoke("get_profile"); } catch { profile = { nickname: "", avatar: "" }; }
  peers = await invoke("get_peers");
  try { migratePinned(); } catch {} // склейка контактов при запуске (ident.rs)
  settings.theme = normalizeTheme(settings.theme);
  syncThemeControls();
  $("#set-device").value = settings.device_name;
  $("#set-port").value = settings.tcp_port;
  $("#set-udp").checked = !!settings.udp_enabled;
  $("#set-udpport").value = settings.udp_port || 47833;
  $("#set-udpport").disabled = !settings.udp_enabled;
  $("#set-stun").checked = !!settings.stun_enabled;
  $("#set-ptt").checked = !!settings.push_to_talk;
  $("#set-ptt-key").textContent = pttKeyLabel(settings.push_to_talk_key || "Space");
  loadCallRows();
  $("#set-autotrust").checked = settings.auto_accept_trusted;
  $("#set-limit").value = settings.auto_accept_limit_mb;
  $("#set-autostart").checked = settings.autostart;
  $("#set-tray").checked = settings.minimize_to_tray;
  $("#set-ctxmenu").checked = !!settings.ctx_menu;
  if ($("#set-auto-update")) $("#set-auto-update").checked = settings.auto_update !== false;
  ghAutoSync();
  if (hostOs === "windows") refreshWin11Menu();
  const st = $("#set-show-typing");
  if (st) st.checked = settings.show_typing !== false;
  const rr = $("#set-read-receipts");
  if (rr) rr.checked = settings.read_receipts !== false;
  const sg = $("#set-share-game");
  if (sg) sg.checked = settings.share_game !== false;
  refreshGameList();
  $("#set-audio-player-style").value = audioPlayerStyle();
  document.querySelectorAll(".audio-player").forEach((el) => el.setAudioStyle());
  const dk = $("#set-duck"), dl = $("#set-duck-level");
  if (dk) dk.checked = settings.duck_media !== false;
  if (dl) { dl.value = String(settings.duck_level ?? 30); $("#set-duck-level-v").textContent = (settings.duck_level ?? 30) + "%"; }
  renderAccordionState();
  renderScanUI();
  renderMyAdapters();
  $("#set-nick").value = profile.nickname || "";
  const ringMelody = settings.ringback_melody || "default";
  document.querySelectorAll("[data-ringback]").forEach((b) => b.classList.toggle("active", b.dataset.ringback === ringMelody));
  const ringbackName = $("#ringback-name");
  if (ringbackName) {
    const selectedMelody = document.querySelector(`[data-ringback="${CSS.escape(ringMelody)}"]`);
    ringbackName.textContent = ringMelody === "custom"
      ? (settings.ringback_file ? fileName(settings.ringback_file) : "Своя мелодия")
      : (selectedMelody?.textContent || "Стандартный гудок");
  }
  const incomingMelody = settings.incoming_ringtone_melody || "default";
  document.querySelectorAll("[data-incoming-ring]").forEach((b) => b.classList.toggle("active", b.dataset.incomingRing === incomingMelody));
  const incomingName = $("#incoming-ring-name");
  if (incomingName) incomingName.textContent = settings.ringtone ? fileName(settings.ringtone) : (document.querySelector(`[data-incoming-ring="${CSS.escape(incomingMelody)}"]`)?.textContent || "Стандартный");
  const joinMelody = settings.call_join_melody || "classic";
  document.querySelectorAll("[data-call-join]").forEach((b) => b.classList.toggle("active", !settings.call_join_sound && b.dataset.callJoin === joinMelody));
  const joinName = $("#call-join-sound-name");
  if (joinName) joinName.textContent = settings.call_join_sound
    ? fileName(settings.call_join_sound)
    : (document.querySelector(`[data-call-join="${CSS.escape(joinMelody)}"]`)?.textContent || "Классика");
  const endMelody = settings.call_end_melody || "soft";
  document.querySelectorAll("[data-call-end]").forEach((b) => b.classList.toggle("active", b.dataset.callEnd === endMelody));
  const leaveMelody = settings.call_leave_melody || "default";
  document.querySelectorAll("[data-call-leave]").forEach((b) => b.classList.toggle("active", !settings.call_leave_sound && b.dataset.callLeave === leaveMelody));
  const leaveName = $("#call-leave-sound-name");
  if (leaveName) leaveName.textContent = settings.call_leave_sound
    ? fileName(settings.call_leave_sound)
    : (document.querySelector(`[data-call-leave="${CSS.escape(leaveMelody)}"]`)?.textContent || "Стандартный");
  const savedLang = settings.language === "ru" ? "ru" : "en";
  if ($("#set-language")) $("#set-language").value = savedLang;
  if (savedLang !== uiLang) {
    try { localStorage.setItem("sd-lang", savedLang); } catch {}
    if (!isDemo) { location.reload(); return; }
  }
  $("#msg-name").textContent = settings.message_sound ? fileName(settings.message_sound) : "Стандартный «динь-дон»";
  $("#snd-file-name").textContent = settings.file_sound ? fileName(settings.file_sound) : "Стандартный перелив";
  $("#snd-notify-name").textContent = settings.notify_sound ? fileName(settings.notify_sound) : "Стандартный колокольчик";
  $("#gate-vol").value = settings.noise_gate ?? 12;
  $("#gate-vol-v").textContent = `${settings.noise_gate ?? 12}`;
  $("#noise-engine").value = ["rnnoise", "webrtc", "off"].includes(settings.noise_filter) ? settings.noise_filter : "rnnoise";
  $("#noise-strength").value = settings.noise_strength ?? 100;
  $("#noise-strength-v").textContent = `${settings.noise_strength ?? 100}%`;
  $("#echo-cancel").checked = settings.echo_cancellation !== false;
  $("#auto-gain").checked = settings.auto_gain_control !== false;
  $("#noise-smooth").value = settings.noise_smooth ?? 50;
  $("#noise-smooth-v").textContent = `${settings.noise_smooth ?? 50}%`;
  $("#share-q").value = settings.share_quality || "medium";
  $("#share-q").onchange = (e) => { settings.share_quality = e.target.value; invoke("save_settings", { settings }).then(() => toast(`Качество: ${shareQ().label} — применится к следующей демонстрации`)).catch((err) => toast("" + err, true)); };
  $("#mic-vol").value = settings.mic_volume ?? 100;
  $("#mic-vol-v").textContent = `${settings.mic_volume ?? 100}%`;
  syncCallUiControls(); applyCallUi();
  renderMyAvatar();
  applyTheme(); renderAll();
  await refreshMyIp();
  try { groups = await invoke("get_groups"); normalizeGroups(); } catch { groups = []; }
  renderGroups();
  $("#me-nick").textContent = profile.nickname || settings.device_name;
  try {
    const ld = await invoke("get_loaddrop");
    $("#loaddrop-path").textContent = ld;
    $("#set-loaddrop-view").textContent = ld;
  } catch (e) { toast("LoadDrop: " + e, true); }
  await initDevices();
  try {
    const b = await invoke("get_build_info");
    const dt = b.build_time && b.build_time !== "?" ? new Date(Number(b.build_time) * 1000).toLocaleString("ru-RU") : "?";
    $("#build-info").textContent = `Сборка v${b.version} от ${dt}`;
    console.log("[SafeDrop] running:", b.exe);
    // меню Проводника, Firewall и страницы «Параметров» есть только в Windows
    hostOs = b.os || "windows";
    if (b.os && b.os !== "windows") {
      for (const sel of ["#btn-firewall", "#btn-notif-win", "#btn-mic-win"]) $(sel)?.style.setProperty("display", "none");
      hideExplorerOptions();
    }
    if (b.os === "linux") {
      $("#updates-pane").classList.add("hidden");
      linuxInstalledVersion = b.version;
      checkLinuxPeerVersions();
      document.documentElement.classList.add("os-linux");
      refreshLinuxAudio();
    }
  } catch {}
}
function renderMyAvatar() {
  const letter = ((profile.nickname || settings?.device_name || "?"))[0].toUpperCase();
  const inner = avaInner(profile.avatar, letter);
  $("#me-ava").outerHTML = `<span id="me-ava" class="ava sm"><span>${inner}</span></span>`;
  $("#set-my-avatar").outerHTML = `<span id="set-my-avatar" class="ava lg"><span>${inner}</span></span>`;
  document.getElementById("set-my-avatar").onclick = pickMyAvatar;
}

// ---------- contacts ----------
// Удалённый контакт остаётся в peers с пометкой hidden (имена в группах, ключ),
// но в списках его нет.
function shownPeers() { return peers.filter((p) => !p.hidden); }
function filteredPeers() {
  const q = ($("#peer-search").value || "").toLowerCase();
  // События приходят из HashMap без порядка, таймер — с другим порядком.
  // Сортируем копию, чтобы выделение и сам массив peers не менялись.
  const list = shownPeers().filter((p) => !q || [dispName(p), p.nickname, p.ip].some((s) => (s || "").toLowerCase().includes(q)))
    .sort((a, b) => Number(!!b.online) - Number(!!a.online) || Number(!!b.trusted) - Number(!!a.trusted)
      || dispName(a).localeCompare(dispName(b), "ru", { sensitivity: "base" }) || a.ip.localeCompare(b.ip));
  return tourPeer ? [tourPeer, ...list] : list;
}
function renderAll() { renderContacts(); renderGroups(); renderConv(); renderPeerCard(); }
let contactsSignature = "", convSignature = "", peerCardSignature = "", groupsSignature = "";
function peerDisplay(p) {
  return p ? [p.ip, dispName(p), p.nickname, dispAva(p), p.online, p.ping_ms, p.trusted, liveAddr(p), peerAddrs(p), p.state, p.detail, p.activity, playTime(p.activity)] : null;
}
function selectedDisplay() {
  const g = curGroup();
  return g ? ["group", g.id, g.name, g.avatar, g.members.map((ip) => peerDisplay(peers.find((p) => p.ip === ip)) || ip)] : ["peer", selectedIp, peerDisplay(sel())];
}
// строка под именем: иконка и название игры, как в Discord
const PAD_ICON = '<svg class="ic act-ic" viewBox="0 0 24 24"><path d="M17,6H7A5,5,0,0,0,2.1,10L1,15.8A3.5,3.5,0,0,0,7.3,18l1.2-2h7l1.2,2A3.5,3.5,0,0,0,23,15.800L21.9,10A5,5,0,0,0,17,6ZM10,12H8.5v1.5H7V12H5.500V10.5H7V9H8.5v1.5H10Zm5.5,1.5a1.2,1.2,0,1,1,1.2-1.2A1.2,1.2,0,0,1,15.5,13.5ZM18,11.2A1.2,1.2,0,1,1,19.2,10,1.2,1.2,0,0,1,18,11.2Z"/></svg>';
function activityOf(p) {
  const a = p?.online ? p.activity : null;
  return a?.name && a.kind === "game" ? a : null;
}
// сколько идёт игра: «12 мин», «1 ч 20 мин»
function playTime(a) {
  if (!(a?.started > 0)) return "";
  const min = Math.max(1, Math.floor((Date.now() - a.started) / 60000)), h = Math.floor(min / 60);
  return [h ? `${h} ${t("ч")}` : "", min % 60 || !h ? `${min % 60} ${t("мин")}` : ""].filter(Boolean).join(" ");
}
function activityHTML(a) {
  const time = playTime(a);
  const icon = safeImg(a.icon);
  return `${icon ? `<img class="act-ic" src="${esc(icon)}" alt="" />` : PAD_ICON}<span class="act-name" data-no-i18n>${esc(a.name)}</span>${time ? `<span class="act-time" data-no-i18n>· ${esc(time)}</span>` : ""}`;
}
function activityLineHTML(a) {
  return `<span class="act-line"><span class="act-time">Играет в</span>${activityHTML(a)}</span>`;
}
function contactStatusHTML(p) {
  if (!p.online) return `<small><span style="color:#666">●</span> <span>не в сети</span></small>`;
  const a = activityOf(p), busy = p.state && p.state !== "idle";
  const what = a ? activityHTML(a)
    : busy && p.detail ? `<span data-no-i18n>${esc(p.detail)}</span>`
    : "<span>в сети</span>";
  const title = [a?.name, playTime(a), busy ? p.detail : ""].filter(Boolean).join(" · ");
  const dot = `<span style="color:#3ddc84">●</span>${busy ? stateBadge(p.state) : ""}`;
  return `<small title="${esc(title)}">${a ? `<span class="act-line">${dot}${what}</span>` : `${dot} ${what}`}</small>`;
}
function renderContacts() {
  if (deferUi(renderContacts)) return;
  const box = $("#contact-list");
  const list = filteredPeers();
  const all = shownPeers(), on = all.filter((p) => p.online).length;
  const labels = new Map(list.map((p) => [p.ip, typingLabel(p.ip)]));
  const signature = JSON.stringify([all.length, on, selectedIp, list.map((p) => [peerDisplay(p), unread[p.ip], labels.get(p.ip)])]);
  if (signature === contactsSignature) return;
  contactsSignature = signature;
  $("#cnt-online").textContent = all.length ? `${on} в сети` : "";
  if (!list.length) {
    box.innerHTML = all.length ? `<div class="empty-hint">Ничего не найдено.</div>`
      : `<div class="empty-hint"><b>Пока пусто.</b><br>1. Нажми ${uiIcon("scan")} — автоскан сети Radmin добавит всех.<br>2. Или ${uiIcon("user-add")} и введи IP вручную (26.x.x.x).<br>Контакты сохраняются автоматически.</div>`;
    return;
  }
  box.querySelector(".empty-hint")?.remove();
  const have = new Map([...box.children].map((row) => [row.dataset.ip, row]));
  const ids = new Set(list.map((p) => p.ip));
  for (const [ip, row] of have) if (!ids.has(ip)) row.remove();
  let cursor = box.firstElementChild;
  for (const p of list) {
    const d = have.get(p.ip) || document.createElement("div");
    if (!have.has(p.ip)) {
      d.dataset.ip = p.ip;
      d.innerHTML = `<span class="ava"></span><div class="meta"></div><span class="unread hidden"></span><button class="c-edit" title="Переименовать" aria-label="Переименовать">${uiIcon("pen")}</button>`;
      d.onclick = () => selectPeer(p.ip);
      d.querySelector(".c-edit").onclick = (e) => { e.stopPropagation(); renamePeer(p.ip); };
      if (!isMobileUi() && p.ip !== TOUR_IP) d.oncontextmenu = (e) => { e.preventDefault(); openPeerMenu(e, p.ip); };
    }
    d.className = "contact" + (p.ip === selectedIp ? " active" : "");
    const typingLabelText = labels.get(p.ip);
    setUiAvatar(d.querySelector(".ava"), avaHTML(p, "sm"));
    setUiHtml(d.querySelector(".meta"), `<b><span class="nm">${esc(dispName(p))}</span>${typingLabelText ? `<span class="typing-badge" style="margin-left:6px;font-size:11px;color:#3ddc84;">${esc(typingLabelText)}</span>` : ""}${p.trusted ? '<svg class="ic" viewBox="0 0 24 24" style="color:#f5c518"><path d="M12,2l3.09,6.26L22,9.27l-5,4.87,1.18,6.88L12,17.77l-6.18,3.25L7,14.14,2,9.27l6.91-1.01Z"/></svg>' : ""}</b>${contactStatusHTML(p)}`);
    const badge = d.querySelector(".unread");
    const count = String(unread[p.ip] || "");
    if (badge.textContent !== count) badge.textContent = count;
    badge.classList.toggle("hidden", !unread[p.ip]);
    if (d !== cursor) box.insertBefore(d, cursor);
    cursor = d.nextElementSibling;
  }
}
function sel() { return tourPeer && selectedIp === TOUR_IP ? tourPeer : peers.find((p) => p.ip === selectedIp) || null; }
async function selectPeer(ip) {
  leaveFiles();
  if (curKey() !== ip) resetChatWindow();
  selectedIp = ip; selGroup = null; unread[ip] = 0;
  setReply(null);
  hideChatSearch();
  renderTypingBadge(curKey());
  renderContacts(); renderGroups(); renderConv(); renderPeerCard();
  if (ip !== TOUR_IP) { try { chats[ip] = await invoke("get_chat", { peerIp: ip }); chats[ip].forEach((m) => seenIds.add(m.id)); } catch { chats[ip] = []; } }
  renderChat();
  markDirectChatRead();
}
function renderConv() {
  if (deferUi(renderConv)) return;
  renderLiveGroupStage();
  syncChatCalls();
  const liveNow = curGroup() && !groupCall ? liveGroupCall(curGroup().id) : null;
  const signature = JSON.stringify([selectedDisplay(), !!currentCall, !!groupCall, liveNow?.members.length || 0]);
  if (signature === convSignature) return;
  convSignature = signature;
  const g = curGroup();
  $("#btn-group-edit").classList.toggle("hidden", !g);
  $("#conv-head").classList.toggle("is-group", !!g);
  if (g) {
    const on = g.members.filter((m) => peers.find((p) => p.ip === m)?.online);
    $("#conv-name").textContent = g.name;
    $("#conv-sub").innerHTML = `<svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px;margin-right:2px"><g transform="translate(1.5 1.5)" stroke-width="1.35"><g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(1 2)"> <path d="m7.5.5c1.65685425 0 3 1.34314575 3 3v2c0 1.65685425-1.34314575 3-3 3s-3-1.34314575-3-3v-2c0-1.65685425 1.34314575-3 3-3zm7 14v-.7281753c0-3.1864098-3.6862915-5.2718247-7-5.2718247s-7 2.0854149-7 5.2718247v.7281753c0 .5522847.44771525 1 1 1h12c.5522847 0 1-.4477153 1-1z"/> <path d="m11.5199327.67783074c1.1547685.41741154 1.9800673 1.52341097 1.9800673 2.82216926v1c0 1.29707884-.8475766 2.5813505-2 3 .6742649-.91876977 1.0109204-2.0857069 1.0099664-3.50081137s-.3309652-2.52222377-.9900337-3.32135789zm4.9800673 14.82216926h1c.5522847 0 1-.4477153 1-1 0-.2427251 0-.4854502 0-.7281753 0-2.1698712-1.7094418-3.82917861-3.8465775-4.66705336 0 0 2.8465775 2.39522866 1.8465775 6.39522866z" fill="currentColor"/> </g></g></svg> ${g.members.length} · <span style="color:#3ddc84">●</span> ${on.length} в сети${liveNow ? ` · <span style="color:#3ddc84">${PHONE_IC} <span>идёт звонок</span>: ${liveNow.members.length}</span>` : ""}`;
    setUiAvatar($("#conv-ava"), groupAva(g, "md").replace('class="ava md', 'id="conv-ava" class="ava md'));
    $("#btn-call").innerHTML = `<svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px;margin-right:4px"><path d="M21,15v3.93a2,2,0,0,1-2.29,2A18,18,0,0,1,3.14,5.29,2,2,0,0,1,5.13,3H9a1,1,0,0,1,1,.89,10.74,10.74,0,0,0,1,3.78,1,1,0,0,1-.42,1.26l-.86.49a1,1,0,0,0-.33,1.46,14.08,14.08,0,0,0,3.69,3.69,1,1,0,0,0,1.46-.33l.49-.86A1,1,0,0,1,16.33,13a10.74,10.74,0,0,0,3.78,1A1,1,0,0,1,21,15Z"/></svg> ${liveNow ? "Войти в звонок" : "Группе"}`;
    $("#btn-call").classList.toggle("live-call", !!liveNow);
    return;
  }
  $("#btn-call").innerHTML = '<svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px;margin-right:4px"><path d="M21,15v3.93a2,2,0,0,1-2.29,2A18,18,0,0,1,3.14,5.29,2,2,0,0,1,5.13,3H9a1,1,0,0,1,1,.89,10.74,10.74,0,0,0,1,3.78,1,1,0,0,1-.42,1.26l-.86.49a1,1,0,0,0-.33,1.46,14.08,14.08,0,0,0,3.69,3.69,1,1,0,0,0,1.46-.33l.49-.86A1,1,0,0,1,16.33,13a10.74,10.74,0,0,0,3.78,1A1,1,0,0,1,21,15Z"/></svg> Звонок';
  $("#btn-call").classList.remove("live-call");
  const p = sel();
  if (!p) {
    $("#conv-name").textContent = "Выбери контакт";
    $("#conv-sub").textContent = "слева, чтобы начать общение";
    setUiAvatar($("#conv-ava"), `<span id="conv-ava" class="ava md"><span>?</span></span>`);
    return;
  }
  $("#conv-name").textContent = dispName(p);
  $("#conv-sub").textContent = p === tourPeer ? "в сети" : `${showAddr(liveAddr(p))} · ${p.online ? `в сети · ${p.ping_ms ?? "?"} мс` : "не в сети"}`;
  setUiAvatar($("#conv-ava"), avaHTML(p, "md").replace('class="ava md', 'id="conv-ava" class="ava md'));
}
function renderPeerCard() {
  if (deferUi(renderPeerCard)) return;
  renderKeyInfo(curGroup() ? null : sel());
  const signature = JSON.stringify(selectedDisplay());
  if (signature === peerCardSignature) return;
  peerCardSignature = signature;
  const g = curGroup();
  if (g) {
    const on = g.members.filter((m) => peers.find((p) => p.ip === m)?.online);
    $("#rc-nick").textContent = g.name;
    $("#rc-sub").textContent = g.members.map((m) => { const p = peers.find((x) => x.ip === m); return p ? dispName(p) : m; }).join(", ") || "пустая группа";
    $("#rc-ping").innerHTML = `<svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px;margin-right:2px"><g transform="translate(1.5 1.5)" stroke-width="1.35"><g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(1 2)"> <path d="m7.5.5c1.65685425 0 3 1.34314575 3 3v2c0 1.65685425-1.34314575 3-3 3s-3-1.34314575-3-3v-2c0-1.65685425 1.34314575-3 3-3zm7 14v-.7281753c0-3.1864098-3.6862915-5.2718247-7-5.2718247s-7 2.0854149-7 5.2718247v.7281753c0 .5522847.44771525 1 1 1h12c.5522847 0 1-.4477153 1-1z"/> <path d="m11.5199327.67783074c1.1547685.41741154 1.9800673 1.52341097 1.9800673 2.82216926v1c0 1.29707884-.8475766 2.5813505-2 3 .6742649-.91876977 1.0109204-2.0857069 1.0099664-3.50081137s-.3309652-2.52222377-.9900337-3.32135789zm4.9800673 14.82216926h1c.5522847 0 1-.4477153 1-1 0-.2427251 0-.4854502 0-.7281753 0-2.1698712-1.7094418-3.82917861-3.8465775-4.66705336 0 0 2.8465775 2.39522866 1.8465775 6.39522866z" fill="currentColor"/> </g></g></svg> ${g.members.length} · <span style="color:#3ddc84">●</span> ${on.length}`;
    setUiAvatar($("#rc-avatar"), groupAva(g, "lg").replace('class="ava lg', 'id="rc-avatar" class="ava lg'));
    $("#rc-rename").onclick = renameSel;
    $("#rc-rename").title = "Изменить группу";
    $("#rc-del").onclick = delSel;
    $("#rc-del").title = "Удалить группу";
    $("#rc-avatar-btn").style.display = "none";
    $("#rc-trust").style.display = "none";
    return;
  }
  $("#rc-avatar-btn").style.display = "";
  $("#rc-trust").style.display = "";
  $("#rc-rename").onclick = renameSel;
  $("#rc-rename").title = "Локальное имя";
  $("#rc-del").onclick = delSel;
  $("#rc-del").title = "Удалить";
  $("#rc-avatar-btn").onclick = pickPeerAvatar;
  $("#rc-trust").title = "Доверенный";
  $("#rc-trust").onclick = toggleTrustSel;
  const p = sel();
  if (!p) { $("#rc-nick").textContent = "—"; $("#rc-sub").textContent = "Выбери контакт слева"; $("#rc-ping").textContent = "—"; $("#rc-activity").classList.add("hidden"); setUiAvatar($("#rc-avatar"), '<span id="rc-avatar" class="ava lg"><span>?</span></span>'); return; } // сброс аватарки/счётчика от прежней группы
  $("#rc-nick").textContent = dispName(p);
  // все адреса этого компьютера: LAN, Radmin, через сервер
  const addrs = peerAddrs(p).map(showAddr).join(", ");
  $("#rc-sub").textContent = p.nickname && p.nickname !== dispName(p) ? `ник: ${p.nickname} · ${addrs}` : addrs;
  $("#rc-sub").title = peerAddrs(p).length > 1 ? "Один компьютер с несколькими адресами: SafeDrop узнаёт его по ключу устройства" : "";
  $("#rc-ping").innerHTML = p.online
    ? `<span style="color:#3ddc84">●</span> в сети · ${liveAddr(p).startsWith("sd-") ? "через сервер" : "напрямую"} · ${p.ping_ms ?? "?"} мс`
    : `<span style="color:#666">●</span> не в сети${p.last_seen ? ` · был в ${esc(String(p.last_seen).slice(0, 5))}` : ""}`;
  const act = activityOf(p);
  $("#rc-activity").classList.toggle("hidden", !act);
  setUiHtml($("#rc-activity"), act ? activityLineHTML(act) : "");
  $("#rc-ping").title = p.online ? "" : (srvDown()
    ? "Сервер сейчас недоступен — друг не отвечает и напрямую (LAN, Radmin)"
    : "Друг не отвечает ни по одному адресу: SafeDrop у него закрыт или нет сети");
  setUiAvatar($("#rc-avatar"), avaHTML(p, "lg").replace('class="ava lg', 'id="rc-avatar" class="ava lg'));
  $("#rc-trust").innerHTML = p.trusted ? '<svg class="ic" viewBox="0 0 24 24" style="color:#f5c518"><path d="M12,2l3.09,6.26L22,9.27l-5,4.87,1.18,6.88L12,17.77l-6.18,3.25L7,14.14,2,9.27l6.91-1.01Z"/></svg>' : '<svg class="ic" viewBox="0 0 24 24"><path d="M12,2l3.09,6.26L22,9.27l-5,4.87,1.18,6.88L12,17.77l-6.18,3.25L7,14.14,2,9.27l6.91-1.01Z" fill="none" stroke="currentColor" stroke-width="1.5"/></svg>';
}

// ---------- ключ контакта ----------
// Отпечаток ключа запоминается при первом защищённом соединении; код из 12 цифр
// одинаков у обоих собеседников — его сверяют голосом, чтобы исключить подмену.
let keyInfoGen = 0;
async function renderKeyInfo(p) {
  const box = $("#rc-key"); if (!box) return;
  const gen = ++keyInfoGen;
  if (!p || isDemo) { setUiHtml(box, ""); return; }
  let k = null;
  try { k = await invoke("get_key_info", { ip: p.ip }); } catch {}
  if (gen !== keyInfoGen) return;
  if (uiHidden || document.hidden) { pendingUi.add(renderPeerCard); return; }
  if (!k?.fp) {
    setUiHtml(box, `${LOCK_ICON}Ключ ещё не получен: он запомнится при первом защищённом соединении.`);
    return;
  }
  setUiHtml(box, `${LOCK_ICON}Код безопасности: <b class="key-code">${esc(k.code)}</b><br>Сверьте его с другом голосом — у него должен быть такой же.`
    + (k.pending ? `<br><span class="key-warn">Пришёл другой ключ, его код: <b class="key-code">${esc(k.pending_code)}</b>. Соединения отклоняются, пока вы не решите.</span> <button id="rc-key-trust">Доверять новому</button>` : ""));
  const b = $("#rc-key-trust");
  if (b) b.onclick = () => trustNewKey(p.ip, k.pending, k.pending_code);
}
const LOCK_ICON = "<svg class='ic' viewBox='0 0 24 24' style='vertical-align:-3px;margin-right:4px'><path d='M18,8H17V7A5,5,0,0,0,7,7V8H6a2,2,0,0,0-2,2V20a2,2,0,0,0,2,2H18a2,2,0,0,0,2-2V10A2,2,0,0,0,18,8Zm-5,8.79V17a1,1,0,0,1-2,0v-.21a2.5,2.5,0,1,1,2,0ZM15,8H9V7a3,3,0,0,1,6,0Z'/></svg>";
// fp — именно тот ключ, код которого видел пользователь: если за это время
// пришёл ещё какой-то, Rust откажет и спросит заново
async function trustNewKey(ip, fp, code) {
  const p = peers.find((x) => x.ip === ip || (x.ips || []).includes(ip));
  if (!await askConfirm("Доверять новому ключу?", `Сделайте это, только если ${p ? dispName(p) : ip} переустановил SafeDrop или сменил ПК. Созвонитесь: у друга должен быть код ${code || "—"}.`, "Доверять")) return;
  try { await invoke("trust_new_key", { ip, fp }); toast("Новый ключ принят"); }
  catch (e) { toast("Ключ: " + e, true); }
  $("#help-modal").classList.add("hidden");
  renderPeerCard();
}
async function onKeyChanged({ ip }) {
  const p = peers.find((x) => x.ip === ip || (x.ips || []).includes(ip));
  const who = esc(p ? dispName(p) : ip);
  let k = null;
  try { k = await invoke("get_key_info", { ip }); } catch {}
  if (!k?.pending) return;
  showHelp("Ключ контакта изменился", `<p><b>${who}</b> (${esc(ip)}) подключился с другим ключом. Соединения с ним отклоняются.</p>
<p>Код нового ключа: <b class="key-code">${esc(k.pending_code)}</b></p>
<ul><li>Если друг переустановил SafeDrop, нажал «Сбросить всё» с удалением ключа или сменил ПК — это нормально: созвонитесь, сверьте код безопасности и примите новый ключ.</li>
<li>Если ничего такого не было — кто-то может выдавать себя за него. Не принимайте ключ.</li></ul>`, `${LOCK_ICON}Доверять новому ключу`, () => trustNewKey(ip, k.pending, k.pending_code));
  if (p && p.ip === selectedIp) renderPeerCard();
}

// ---------- groups ----------
function curKey() { return selGroup ? `g:${selGroup}` : selectedIp; }
function curGroup() { return groups.find((g) => g.id === selGroup) || null; }
// чистим состав групп: без дублей (иначе двоятся участники звонка)
function normalizeGroups() {
  for (const g of groups) {
    if (Array.isArray(g.members)) g.members = [...new Set(g.members)];
    else g.members = [];
  }
}
function groupAva(g, cls) {
  const letter = ((g?.name || "?"))[0].toUpperCase();
  return `<span class="ava ${cls}"><span>${avaInner(g?.avatar || "", letter)}</span></span>`;
}
let groupAvatarEdit = "";
function renderGroupAvatarPreview() {
  const preview = $("#group-avatar-preview");
  if (!preview) return;
  const letter = ($("#group-name")?.value.trim() || "")[0]?.toUpperCase() || "";
  preview.innerHTML = avaInner(groupAvatarEdit, letter) || uiIcon("users", "");
  $("#group-avatar-clear").classList.toggle("hidden", !groupAvatarEdit);
}
function renderGroups() {
  if (deferUi(renderGroups)) return;
  const box = $("#group-list"); if (!box) return;
  const q = ($("#peer-search").value || "").toLowerCase();
  const list = groups.filter((g) => !q || g.name.toLowerCase().includes(q));
  const signature = JSON.stringify([selGroup, list.map((g) => [g, liveGroupCall(g.id)?.members.length || 0, unread[`g:${g.id}`], typingLabel(`g:${g.id}`), g.members.map((ip) => { const p = peers.find((x) => x.ip === ip); return [p?.online, p?.state]; })])]);
  if (signature === groupsSignature) return;
  groupsSignature = signature;
  box.innerHTML = "";
  if (!list.length) { box.innerHTML = `<div class="empty-hint">Групп нет. Создай кнопкой ${uiIcon("users")}</div>`; return; }
  for (const g of list) {
    const on = g.members.filter((m) => peers.find((p) => p.ip === m)?.online).length;
    const live = groupCall?.id === g.id ? null : liveGroupCall(g.id);
    const busy = !live && g.members.some((m) => { const st = peers.find((p) => p.ip === m)?.state || ""; return st && st !== "idle"; });
    const d = document.createElement("div");
    d.className = "contact" + (selGroup === g.id ? " active" : "");
    d.dataset.gid = g.id;
    const groupTypingKey = `g:${g.id}`;
    const groupTypingText = typingPeers.has(groupTypingKey) && typingPeers.get(groupTypingKey)?.size ? typingLabel(groupTypingKey) : "";
    d.innerHTML = `${groupAva(g, "sm")}<div class="meta"><b><span class="nm">${esc(g.name)}</span>${groupTypingText ? `<span class="typing-badge" style="margin-left:6px;font-size:11px;color:#3ddc84;">${esc(groupTypingText)}</span>` : ""}</b><small><svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px;margin-right:2px"><g transform="translate(1.5 1.5)" stroke-width="1.35"><g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(1 2)"> <path d="m7.5.5c1.65685425 0 3 1.34314575 3 3v2c0 1.65685425-1.34314575 3-3 3s-3-1.34314575-3-3v-2c0-1.65685425 1.34314575-3 3-3zm7 14v-.7281753c0-3.1864098-3.6862915-5.2718247-7-5.2718247s-7 2.0854149-7 5.2718247v.7281753c0 .5522847.44771525 1 1 1h12c.5522847 0 1-.4477153 1-1z"/> <path d="m11.5199327.67783074c1.1547685.41741154 1.9800673 1.52341097 1.9800673 2.82216926v1c0 1.29707884-.8475766 2.5813505-2 3 .6742649-.91876977 1.0109204-2.0857069 1.0099664-3.50081137s-.3309652-2.52222377-.9900337-3.32135789zm4.9800673 14.82216926h1c.5522847 0 1-.4477153 1-1 0-.2427251 0-.4854502 0-.7281753 0-2.1698712-1.7094418-3.82917861-3.8465775-4.66705336 0 0 2.8465775 2.39522866 1.8465775 6.39522866z" fill="currentColor"/> </g></g></svg> ${g.members.length} · <span style="color:#3ddc84">●</span> ${on}${live ? ` · <span style="color:#3ddc84">${PHONE_IC} <span>звонок</span>: ${live.members.length}</span>` : ""}${busy ? ' · <svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px"><path d="M21,15v3.93a2,2,0,0,1-2.29,2A18,18,0,0,1,3.14,5.29,2,2,0,0,1,5.13,3H9a1,1,0,0,1,1,.89,10.74,10.74,0,0,0,1,3.78,1,1,0,0,1-.42,1.26l-.86.49a1,1,0,0,0-.33,1.46,14.08,14.08,0,0,0,3.69,3.69,1,1,0,0,0,1.46-.33l.49-.86A1,1,0,0,1,16.33,13a10.74,10.74,0,0,0,3.78,1A1,1,0,0,1,21,15Z"/></svg>' : ""}${unread[`g:${g.id}`] ? ` · <svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px"><path d="M20,2H4A2,2,0,0,0,2,4V22l4-4H20a2,2,0,0,0,2-2V4A2,2,0,0,0,20,2Z"/></svg>${unread[`g:${g.id}`]}` : ""}</small></div>`;
    d.onclick = () => selectGroup(g.id);
    if (!isMobileUi()) d.oncontextmenu = (e) => { e.preventDefault(); openGroupModal(g); };
    box.appendChild(d);
  }
}
async function selectGroup(id) {
  leaveFiles();
  if (curKey() !== `g:${id}`) resetChatWindow();
  selGroup = id; selectedIp = null; unread[`g:${id}`] = 0;
  setReply(null);
  hideChatSearch();
  renderTypingBadge(curKey());
  renderContacts(); renderGroups(); renderConv(); renderPeerCard();
  try { chats[`g:${id}`] = await invoke("get_chat", { peerIp: `g:${id}` }); chats[`g:${id}`].forEach((m) => seenIds.add(m.id)); } catch { chats[`g:${id}`] = []; }
  renderChat();
}
// Android (mobile.js): «назад» из чата в список закрывает чат — новые сообщения
// в нём снова считаются непрочитанными; список чатов спрашивает, что открыто.
export function closeChat() {
  if (!selectedIp && !selGroup) return;
  resetChatWindow();
  selectedIp = null; selGroup = null;
  setReply(null);
  hideChatSearch();
  renderAll(); renderChat();
}
export const mobileApi = {
  closeChat,
  // звонок, который сейчас звонит (ждёт «Принять» / «Отклонить»)
  pendingIp: () => pendingOffer?.ip || "",
  ringIfPending: () => { if (pendingOffer && !incomingRingAudio && !incomingRingTimer) incomingRingtoneStart(); },
  openKey: () => curKey() || "",
  isGroupOpen: () => !!selGroup,
  unreadOf: (key) => unread[key] || 0,
  isOnline: (ip) => !!peers.find((p) => p.ip === ip)?.online,
  toast: (text, bad = false) => toast(esc(text), bad),
  // голосовые как в Telegram (держать — запись, отпустить — отправить)
  voiceStart: () => $("#btn-record-audio")?.onclick?.(),
  voiceStop: (discard) => stopVoiceRecording(discard),
  voiceRecording: () => voiceRecorder?.state === "recording",
  voiceStarting: () => voiceStarting,
  // демонстрация экрана с телефона: источник потока и остановка
  setScreenSource: (fn) => { phoneScreenSource = fn; },
  stopScreenShares: async () => {
    for (const [id, s] of Object.entries(myShares)) if (s.kind !== "camera") await stopShare(id);
    updateScreenBtn();
  },
  // перевернуть камеру: в звонке — сразу, иначе — следующее включение
  flipCamera: async () => {
    camFacing = camFacing === "environment" ? "user" : "environment";
    if (Object.values(myShares).some((s) => s.kind === "camera")) await switchCamera("");
    return camFacing;
  },
};
let editingGroup = null;
let groupRows = []; // строки окна: { ip, ips, name, addr, ava, was — уже в группе, on — отмечен }
function openGroupModal(g) {
  editingGroup = g?.id || null;
  $("#group-title").textContent = g ? "Изменить группу" : "Новая группа";
  $("#group-name").value = g?.name || "";
  $("#group-search").value = "";
  groupAvatarEdit = g?.avatar || "";
  renderGroupAvatarPreview();
  $("#group-manage").classList.toggle("hidden", !g);
  // у контакта бывает несколько адресов: в группе он может быть под любым из них
  const members = new Set((g?.members || []).filter((m) => m !== myIp && !myIps.includes(m)));
  groupRows = peers.map((p) => {
    const had = peerAddrs(p).filter((a) => members.has(a));
    had.forEach((a) => members.delete(a));
    return { ip: p.ip, ips: had, name: dispName(p), addr: showAddr(liveAddr(p)), online: !!p.online, ava: avaHTML(p, "sm"), was: !!had.length, on: !!had.length, hidden: !!p.hidden };
  }).filter((r) => !r.hidden || r.was);
  for (const ip of members) { // участники, которых нет в контактах
    groupRows.push({ ip, ips: [ip], name: showAddr(ip), addr: ip, unknown: true, ava: '<span class="ava sm off"><span>?</span></span>', was: true, on: true });
  }
  groupRows.sort((a, b) => Number(b.was) - Number(a.was) || Number(!!b.online) - Number(!!a.online) || a.name.localeCompare(b.name, "ru", { sensitivity: "base" }));
  $("#group-search").classList.toggle("hidden", groupRows.length < 7);
  renderGroupRows();
  $("#group-modal").classList.remove("hidden");
  (g ? $("#group-cancel") : $("#group-name")).focus({ focusVisible: false });
}
function renderGroupRows() {
  const box = $("#group-members"), q = $("#group-search").value.trim().toLowerCase();
  box.innerHTML = "";
  const list = groupRows.filter((r) => !q || r.name.toLowerCase().includes(q) || r.addr.toLowerCase().includes(q));
  const part = (title, rows) => {
    if (!rows.length) return;
    const h = document.createElement("h3"); h.textContent = title;
    const ul = document.createElement("div"); ul.className = "gm-list";
    for (const r of rows) {
      const b = document.createElement("button");
      b.type = "button"; b.className = "gm-row"; b.title = r.addr; b.setAttribute("role", "checkbox");
      b.setAttribute("aria-checked", String(r.on));
      b.innerHTML = `${r.ava}<span class="gm-who"><b data-no-i18n>${esc(r.name)}</b><small>${r.unknown ? "нет в контактах" : r.online ? "в сети" : "не в сети"}</small></span><i class="gm-check"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></i>`;
      b.onclick = () => { r.on = !r.on; b.setAttribute("aria-checked", String(r.on)); };
      ul.appendChild(b);
    }
    box.append(h, ul);
  };
  part("В группе", list.filter((r) => r.was));
  part(editingGroup ? "Добавить в группу" : "Кого добавить", list.filter((r) => !r.was));
  if (!list.length) box.innerHTML = `<div class="empty-hint">${q ? "Ничего не найдено." : "Нет контактов — сначала добавь."}</div>`;
  syncGroupSave();
}
function syncGroupSave() {
  $("#group-save").textContent = editingGroup ? "Сохранить" : "Создать группу";
  $("#group-save").disabled = !$("#group-name").value.trim();
}
$("#group-search").oninput = renderGroupRows;
$("#group-cancel").onclick = () => $("#group-modal").classList.add("hidden");
$("#group-modal").onkeydown = (e) => {
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); $("#group-cancel").click(); }
  if (e.key === "Enter" && e.target.id === "group-name" && !e.isComposing) { e.preventDefault(); $("#group-save").click(); }
};
$("#btn-group-add").onclick = () => openGroupModal(null);
$("#btn-group-edit").onclick = () => { const g = curGroup(); if (g) openGroupModal(g); };
$("#conv-head").addEventListener("click", (e) => {
  const g = isMobileUi() ? null : curGroup(); // на телефоне у шапки своё меню
  if (g && e.target.closest("#conv-ava, .conv-meta")) openGroupModal(g);
});
$("#group-name").addEventListener("input", () => { renderGroupAvatarPreview(); syncGroupSave(); });
$("#group-avatar-pick").onclick = async () => {
  try {
    const path = await invoke("pick_image");
    if (!path) return;
    const raw = await invoke("read_image_dataurl", { path });
    groupAvatarEdit = await shrinkChatImage(raw, 256);
    renderGroupAvatarPreview();
  } catch (e) { toast("" + e, true); }
};
$("#group-avatar-clear").onclick = () => { groupAvatarEdit = ""; renderGroupAvatarPreview(); };
$("#group-save").onclick = async () => {
  const name = $("#group-name").value.trim(), save = $("#group-save");
  if (!name || save.disabled) return;
  save.disabled = true;
  const id = editingGroup, rows = groupRows, avatar = groupAvatarEdit;
  try {
    if (id) {
      const cur = groups.find((g) => g.id === id);
      const renamed = cur?.name !== name, newAvatar = (cur?.avatar || "") !== avatar;
      if (renamed) await invoke("rename_group", { id, name });
      // меняем только тех, кого переключили: себя и незнакомых участников не трогаем
      for (const r of rows.filter((x) => x.on && !x.was)) await invoke("group_add_member", { id, ip: r.ip });
      for (const r of rows.filter((x) => !x.on && x.was)) for (const ip of r.ips) await invoke("group_remove_member", { id, ip });
      if (newAvatar) await invoke("set_group_avatar", { id, avatar });
    } else {
      // аватарка — сразу в приглашении: участники получают группу целиком
      await invoke("create_group", { name, members: rows.filter((r) => r.on).map((r) => r.ip), avatar });
    }
    groups = await invoke("get_groups"); normalizeGroups(); renderGroups(); renderConv(); renderPeerCard();
    $("#group-modal").classList.add("hidden"); toast("Группа сохранена");
  } catch (e) { toast("" + e, true); }
  finally { syncGroupSave(); }
};
$("#group-del").onclick = async () => {
  if (!editingGroup) return;
  if (!await askConfirm("Удалить группу?", "Переписка группы тоже удалится.", "Удалить")) return;
  try {
    await invoke("delete_group", { id: editingGroup });
    if (selGroup === editingGroup) { selGroup = null; }
    groups = await invoke("get_groups"); renderGroups(); renderConv(); renderPeerCard(); renderChat();
    $("#group-modal").classList.add("hidden");
  } catch (e) { toast("" + e, true); }
};
$("#group-leave").onclick = async () => {
  if (!editingGroup) return;
  const group = groups.find((g) => g.id === editingGroup);
  if (!await askConfirm(`Выйти из группы «${group?.name || "Группа"}»?`, "Группа останется у остальных участников, а у тебя больше не будет появляться от новых сообщений.", "Выйти")) return;
  try {
    await invoke("leave_group", { id: editingGroup });
    if (selGroup === editingGroup) selGroup = null;
    groups = await invoke("get_groups"); normalizeGroups(); renderAll(); renderChat();
    $("#group-modal").classList.add("hidden"); toast("Ты вышел из группы");
  } catch (e) { toast("" + e, true); }
};

// ---------- chat (строки как в Discord: ава + ник + время) ----------
// ссылки кликабельны, ютуб и видео — плеером прямо в чате
function linkHTML(url) {
  const safe = esc(url);
  const yt = url.match(/(?:youtube\.com\/(?:watch\?[^ ]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
  if (yt) {
    return `<div class="yt" data-yt="${yt[1]}"><img src="https://i.ytimg.com/vi/${yt[1]}/hqdefault.jpg" loading="lazy" alt="" /><button><svg class="ic" viewBox="0 0 24 24" style="width:22px;height:22px"><path d="M8,5v14l11-7z"/></svg></button></div><div><a class="chat-link" data-url="${safe}" href="#">${safe}</a></div>`;
  }
  if (/\.(mp4|webm|ogg)(\?[^ ]*)?$/i.test(url)) {
    // видео с чужого сайта — только по клику: загрузка показывает сайту наш IP
    const player = playingVid.has(url) ? vidLinkHTML(url)
      : `<div class="vid-ask" data-vid="${safe}"><button><svg class="ic" viewBox="0 0 24 24" style="width:18px;height:18px"><path d="M8,5v14l11-7z"/></svg> ${esc(t("Загрузить видео"))}</button><small>${esc(t("Сайт увидит твой IP-адрес"))}</small></div>`;
    return `${player}<div><a class="chat-link" data-url="${safe}" href="#">${safe}</a></div>`;
  }
  return `<a class="chat-link" data-url="${safe}" href="#">${safe}</a>`;
}
function renderMsgText(raw) {
  const parts = String(raw || "").split(/(https?:\/\/[^\s<>"']+)/g);
  return parts.map((p, i) => (i % 2 === 0 ? esc(p) : linkHTML(p))).join("");
}
document.addEventListener("click", (e) => {
  const a = e.target.closest(".chat-link");
  if (a) {
    e.preventDefault();
    invoke("open_url", { url: a.dataset.url }).catch((err) => toast("" + err, true));
    return;
  }
  const vid = e.target.closest(".vid-ask");
  if (vid && vid.dataset.vid) {
    playingVid.add(vid.dataset.vid);
    vid.outerHTML = vidLinkHTML(vid.dataset.vid, true);
    return;
  }
  const t = e.target.closest(".yt");
  if (t && t.dataset.yt) {
    playingYt.add(t.dataset.yt);
    t.outerHTML = ytFrameHTML(t.dataset.yt, true);
  }
});
const playingYt = new Set(); // ютубы, которые уже смотрим — не сбрасывать
const playingVid = new Set(); // видео по ссылкам, которые разрешили загрузить
function vidLinkHTML(url, autoplay) {
  return `<video class="chat-vid" controls preload="metadata"${autoplay ? " autoplay" : ""} src="${esc(url)}"></video>`;
}
function ytFrameHTML(id, autoplay) {
  return `<iframe class="yt-frame" src="https://www.youtube-nocookie.com/embed/${id}?autoplay=${autoplay ? 1 : 0}&rel=0" allow="autoplay; encrypted-media; fullscreen" allowfullscreen></iframe>`;
}
function pushMsg(m) {
  if (!m || seenIds.has(m.id)) return false; // дубль — игнор
  seenIds.add(m.id);
  (chats[m.peer] = chats[m.peer] || []).push(m);
  chats[m.peer].sort((a, b) => (Number(a.sent_at) || 0) - (Number(b.sent_at) || 0) || String(a.id).localeCompare(String(b.id)));
  return true;
}
let renderedKey = null;
let lastChatAtBottom = true;
const CHAT_PAGE_SIZE = 300;
let chatWindowFirstId = null, chatWindowStart = 0, chatWindowExpanded = false;
let chatRenderVersion = 0, chatLayout = null;
let pendingChatJump = null;
function resetChatWindow() {
  chatWindowFirstId = null; chatWindowStart = 0; chatWindowExpanded = false;
  chatRenderVersion++; chatLayout = null; pendingChatJump = null;
}
function pauseMediaIn(root) {
  try {
    root.querySelectorAll(".audio-player").forEach((el) => el.disposeAudioPlayer());
    root.querySelectorAll("video,audio").forEach((v) => { try { v.pause(); } catch {} });
  } catch {}
}

// ---------- chat audio (one media element for every style) ----------
let activeAudioPlayer = null;
const audioWaveCache = new Map(); // only 48 peaks + duration, never decoded buffers
const audioWaveJobs = new Map();
let audioWaveQueue = Promise.resolve();
const AUDIO_WAVE_BYTES = 2 * 1024 * 1024;
const AUDIO_WAVE_SECONDS = 120;
const audioWaveObserver = typeof IntersectionObserver === "function" ? new IntersectionObserver((entries) => {
  for (const entry of entries) {
    entry.target.audioWaveVisible = entry.isIntersecting;
    if (entry.isIntersecting) entry.target.loadAudioWave();
  }
}) : null;
function audioPlayerStyle() {
  return ["compact", "system"].includes(settings?.audio_player_style) ? settings.audio_player_style : "wave";
}
function audioTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return "—:——";
  const s = Math.floor(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
async function readAudioWave(src, path) {
  // Size is checked before reading, and again while streaming (no unbounded arrayBuffer).
  if (!isDemo && !src.startsWith("blob:")) {
    const size = await invoke("chat_audio_size", { path });
    if (!(size > 0 && size <= AUDIO_WAVE_BYTES)) return null;
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  let reader;
  try {
    const response = await fetch(src, { signal: controller.signal });
    if (!response.ok || Number(response.headers.get("Content-Length")) > AUDIO_WAVE_BYTES || !response.body) return null;
    reader = response.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > AUDIO_WAVE_BYTES) return null;
      chunks.push(value);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    // Offline decoding at 8 kHz avoids opening another live audio device and keeps PCM small.
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!OfflineCtx) return null;
    const ctx = new OfflineCtx(1, 1, 8000);
    const buffer = await ctx.decodeAudioData(bytes.buffer);
    if (!(buffer.duration > 0 && buffer.duration <= AUDIO_WAVE_SECONDS + 0.5)) return null;
    const peaks = new Array(48).fill(0);
    for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
      const samples = buffer.getChannelData(channel);
      for (let i = 0; i < peaks.length; i++) {
        const end = Math.floor((i + 1) * samples.length / peaks.length);
        for (let j = Math.floor(i * samples.length / peaks.length); j < end; j++) peaks[i] = Math.max(peaks[i], Math.abs(samples[j]));
      }
    }
    return { peaks, duration: buffer.duration };
  } finally {
    clearTimeout(timeout);
    if (reader) { try { await reader.cancel(); } catch {} }
    controller.abort();
  }
}
function requestAudioWave(src, path, wanted) {
  if (!wanted()) return Promise.resolve(null);
  if (audioWaveCache.has(path)) {
    const value = audioWaveCache.get(path);
    audioWaveCache.delete(path); audioWaveCache.set(path, value);
    return Promise.resolve(value);
  }
  if (audioWaveJobs.has(path)) return audioWaveJobs.get(path);
  if (audioWaveJobs.size >= 8) return Promise.race(audioWaveJobs.values()).then(() => requestAudioWave(src, path, wanted));
  // At most one decoder and eight pending/active jobs, even in a long chat history.
  const job = audioWaveQueue.then(async () => {
    if (!wanted()) return null;
    let wave = null;
    try { wave = await readAudioWave(src, path); } catch {}
    if (wave) {
      audioWaveCache.set(path, wave);
      while (audioWaveCache.size > 32) audioWaveCache.delete(audioWaveCache.keys().next().value);
    }
    return wave;
  }).finally(() => audioWaveJobs.delete(path));
  audioWaveJobs.set(path, job);
  audioWaveQueue = job.catch(() => {});
  return job;
}
// Видео в чате идёт тем же путём, что и аудио: поле `audio` сообщения — его медиафайл.
// webm — видео, если это не голосовое (голосовые называются safedrop-voice-*).
function isChatVideo(path) {
  return /\.(mp4|m4v|webm|mov|mkv)$/i.test(path || "") && !/^safedrop-voice-/i.test(fileName(path));
}
function mediaLabel(path) { return isChatVideo(path) ? "Видео" : "Аудио"; }
function createVideoPlayer(path) {
  const root = document.createElement("div");
  root.className = "chat-video";
  root.innerHTML = `<video controls preload="metadata" playsinline></video><div class="chat-video-error hidden" role="status"><span>Видео ещё не загрузилось или этот формат не поддерживается.</span><button type="button">Повторить</button></div><div class="audio-name"></div>`;
  const video = root.querySelector("video"), error = root.querySelector(".chat-video-error");
  root.querySelector(".audio-name").textContent = fileName(path);
  video.setAttribute("aria-label", "Видео " + fileName(path));
  // файл приходит отдельной передачей и может появиться позже сообщения
  video.onerror = () => { error.classList.remove("hidden"); video.classList.add("hidden"); };
  video.onloadedmetadata = () => { error.classList.add("hidden"); video.classList.remove("hidden"); };
  error.querySelector("button").onclick = () => { video.load(); };
  video.src = tauriFile(path);
  return root;
}
function createAudioPlayer(path, { src = tauriFile(path), voice = /^safedrop-voice-/i.test(fileName(path)), preview = false } = {}) {
  const root = document.createElement("div");
  root.className = "audio-player";
  root.innerHTML = `<audio preload="metadata"></audio><div class="audio-custom"><button type="button" class="audio-play" aria-label="Воспроизвести"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg></button><div class="audio-main"><div class="audio-track"><div class="audio-wave" aria-hidden="true"></div><input class="audio-seek" type="range" min="0" max="1000" step="1" value="0" aria-label="Перемотка" disabled /></div><div class="audio-info"><span class="audio-time">0:00 / —:——</span><button type="button" class="audio-speed" aria-label="Скорость воспроизведения: 1×">1×</button></div></div></div><div class="audio-error hidden" role="status"><span></span><button type="button" class="audio-retry">Повторить</button></div><div class="audio-name"></div>`;
  const audio = root.querySelector("audio");
  const play = root.querySelector(".audio-play"), seek = root.querySelector(".audio-seek");
  const speed = root.querySelector(".audio-speed"), time = root.querySelector(".audio-time");
  const waveHost = root.querySelector(".audio-wave"), error = root.querySelector(".audio-error");
  const label = preview ? "Предпрослушивание голосового" : voice ? "Голосовое сообщение" : fileName(path);
  root.querySelector(".audio-name").textContent = label;
  audio.setAttribute("aria-label", label);
  let decodedDuration = 0, waveAttempted = false, disposed = false, probingEnd = false;
  function duration() {
    // расшифрованный звук — точная длительность; заголовок WebM из MediaRecorder
    // её не содержит, и Android тогда угадывает с запасом (полоса ползла, потом прыгала)
    if (decodedDuration) return decodedDuration;
    if (Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
    // Some MediaRecorder WebMs have no duration in their header; use the seekable end.
    const end = audio.seekable.length ? audio.seekable.end(audio.seekable.length - 1) : 0;
    return Number.isFinite(end) && end > 0 ? end : 0;
  }
  function update() {
    const total = duration(), current = probingEnd ? 0 : (audio.currentTime || 0);
    const progress = total ? Math.min(1, current / total) : 0;
    seek.disabled = !total || !!audio.error;
    seek.value = String(Math.round(progress * 1000));
    seek.setAttribute("aria-valuetext", `${audioTime(current)} из ${audioTime(total || NaN)}`);
    root.style.setProperty("--audio-progress", `${progress * 100}%`);
    time.textContent = `${audioTime(current)} / ${audioTime(total || NaN)}`;
    const playing = !audio.paused && !audio.ended;
    play.setAttribute("aria-label", playing ? "Пауза" : "Воспроизвести");
    play.title = playing ? "Пауза" : "Воспроизвести";
    play.querySelector("path").setAttribute("d", playing ? "M6 5h4v14H6zM14 5h4v14h-4z" : "M8 5v14l11-7z");
  }
  function unavailable() {
    if (disposed) return;
    audio.pause();
    root.classList.add("is-error");
    error.classList.remove("hidden");
    error.querySelector("span").textContent = preview ? "Не удалось открыть запись" : "аудиофайл не получен или формат не поддерживается";
    update();
  }
  play.onclick = () => {
    if (audio.paused) audio.play().catch((e) => {
      if (e.name === "NotAllowedError") toast("Нажмите воспроизведение ещё раз", true);
      else if (e.name !== "AbortError") unavailable();
    });
    else audio.pause();
  };
  seek.oninput = () => { if (duration()) { audio.currentTime = Number(seek.value) / 1000 * duration(); update(); } };
  speed.onclick = () => { audio.playbackRate = audio.playbackRate === 1 ? 1.5 : audio.playbackRate === 1.5 ? 2 : 1; };
  audio.addEventListener("ratechange", () => {
    speed.textContent = `${audio.playbackRate}×`;
    speed.setAttribute("aria-label", `Скорость воспроизведения: ${audio.playbackRate}×`);
  });
  audio.addEventListener("play", () => {
    if (disposed) { audio.pause(); return; }
    if (activeAudioPlayer && activeAudioPlayer !== audio) activeAudioPlayer.pause();
    activeAudioPlayer = audio;
    update();
  });
  audio.addEventListener("pause", () => { if (activeAudioPlayer === audio) activeAudioPlayer = null; update(); });
  ["timeupdate", "durationchange", "loadedmetadata", "progress", "ended"].forEach((event) => audio.addEventListener(event, update));
  audio.addEventListener("loadedmetadata", () => root.loadAudioWave());
  // Голосовые из MediaRecorder (WebM) без длительности в заголовке: Chromium
  // узнаёт её, только дойдя до конца файла, а до этого показывает сколько
  // загружено. Перематываем в конец и сразу обратно — длительность настоящая.
  audio.addEventListener("loadedmetadata", () => {
    if (audio.duration === Infinity && audio.paused && !probingEnd) { probingEnd = true; audio.currentTime = 1e7; }
  });
  audio.addEventListener("durationchange", () => {
    if (probingEnd && Number.isFinite(audio.duration)) { probingEnd = false; audio.currentTime = 0; update(); }
  });
  // длительность так и не нашлась — всё равно вернуться в начало
  audio.addEventListener("seeked", () => {
    if (probingEnd) { probingEnd = false; audio.currentTime = 0; update(); }
  });
  audio.addEventListener("error", unavailable);
  root.querySelector(".audio-retry").onclick = () => {
    root.classList.remove("is-error"); error.classList.add("hidden");
    waveAttempted = false; audio.load(); root.loadAudioWave();
  };
  root.loadAudioWave = async () => {
    if (disposed || waveAttempted || !root.isConnected || !voice || root.dataset.style !== "wave" || audio.error || audio.readyState < 1) return;
    if (audioWaveObserver && !root.audioWaveVisible) return;
    if (Number.isFinite(audio.duration) && audio.duration > AUDIO_WAVE_SECONDS + 0.5) return;
    waveAttempted = true;
    const wave = await requestAudioWave(src, path, () => !disposed && root.isConnected && root.dataset.style === "wave" && (!audioWaveObserver || root.audioWaveVisible));
    if (!wave || disposed) { waveAttempted = false; return; }
    decodedDuration = wave.duration;
    const max = Math.max(0.01, ...wave.peaks);
    const bars = wave.peaks.map((peak, i) => {
      const h = Math.max(3, peak / max * 30);
      return `<rect x="${i * 5}" y="${(32 - h) / 2}" width="3" height="${h}" rx="1.5"/>`;
    }).join("");
    const svg = `<svg viewBox="0 0 240 32" preserveAspectRatio="none">${bars}</svg>`;
    waveHost.innerHTML = svg + svg;
    root.classList.add("has-wave"); update();
    audioWaveObserver?.unobserve(root);
  };
  root.setAudioStyle = () => {
    root.dataset.style = audioPlayerStyle();
    audio.controls = root.dataset.style === "system";
    if (voice && !waveAttempted && root.dataset.style === "wave") {
      if (audioWaveObserver) audioWaveObserver.observe(root);
      else root.loadAudioWave();
    } else { audioWaveObserver?.unobserve(root); root.audioWaveVisible = false; }
  };
  // No observer or media reference survives removal, cancellation or a chat change.
  root.disposeAudioPlayer = () => {
    disposed = true; audioWaveObserver?.unobserve(root); audio.pause();
    if (activeAudioPlayer === audio) activeAudioPlayer = null;
    audio.removeAttribute("src"); audio.load();
  };
  audio.src = src;
  root.setAudioStyle();
  return root;
}
function rowAvatar(m, p, g, myLetter) {
  const me = !!m.from_me;
  if (me) return { av: profile.avatar, letter: myLetter };
  if (g) {
    const cand = g.members
      .map((ip) => peers.find((x) => x.ip === ip))
      .find((x) => x && (x.nickname === m.from_nick || x.name === m.from_nick));
    if (cand) return { av: dispAva(cand), letter: (dispName(cand) || "?")[0].toUpperCase() };
    return { av: "", letter: (m.from_nick || "?")[0].toUpperCase() };
  }
  if (p) return { av: dispAva(p), letter: (dispName(p) || "?")[0].toUpperCase() };
  return { av: "", letter: "?" };
}
function msgStatusHTML(m) {
  if (m.read) return `<span class="mstatus read" title="Прочитано">✓✓</span>`;
  if (m.status === "delivered") return `<span class="mstatus ok" title="Доставлено">✓✓</span>`;
  if (m.status === "sent") return `<span class="mstatus" title="Отправлено, ждёт получателя">✓</span>`;
  return "";
}
// Message time is rendered from the receiver's own clock (sent_at, UTC ms).
// The legacy "ts" string (sender's local HH:MM) is only used when sent_at is absent.
function msgTime(m) {
  const at = Number(m?.sent_at) || 0;
  if (at > 0) {
    const d = new Date(at);
    if (!Number.isNaN(d.getTime())) {
      try { return d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" }); }
      catch { return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; }
    }
  }
  return String(m?.ts || "");
}
function msgImages(m) {
  const arr = Array.isArray(m?.images) ? m.images.filter(Boolean) : [];
  if (arr.length) return arr;
  return m?.image ? [m.image] : [];
}
// содержимое ответа-цитаты: автор и начало текста/тип вложения
function quoteOf(m, byId) {
  if (!m?.reply_to) return null;
  const list = chats[m.peer] || [];
  const src = byId ? byId.get(m.reply_to) : list.find((x) => x.id === m.reply_to);
  if (!src) return { removed: true, author: "", text: "Сообщение удалено" };
  const author = msgAuthor(src);
  let text;
  if (src.text && src.text.trim()) text = src.text.trim().split("\n")[0].slice(0, 80);
  else if (msgImages(src).length) text = "Фото";
  else if (src.audio) text = mediaLabel(src.audio);
  else if (src.text && src.text.trim() === "") text = "Файл";
  else text = src.text || "Файл";
  return { removed: false, author, text, id: src.id };
}
function quoteHTML(q) {
  if (!q) return "";
  return `<div class="mquote${q.removed ? " removed" : ""}" data-quote="${esc(q.id || "")}"><b>${esc(q.author || "")}</b><span>${esc(q.text)}</span></div>`;
}
function reactionsHTML(m, myNick) {
  const rs = m.reactions || [];
  if (!rs.length) return "";
  const items = rs.map((r) => {
    const mine = r.by.includes(myNick);
    return `<button class="react${mine ? " mine" : ""}" data-emoji="${esc(r.emoji)}" title="${esc(r.by.join(", "))}">${esc(r.emoji)} ${r.by.length}</button>`;
  }).join("");
  return `<div class="mreacts">${items}</div>`;
}

const PIN_STORE = "safedrop-pinned-messages";
function pinnedMap() { try { return JSON.parse(localStorage.getItem(PIN_STORE) || "{}"); } catch { return {}; } }
function pinnedFor(key = curKey()) { return (pinnedMap()[key] || []).slice(-5); }
// закреплённые сообщения — только у себя (localStorage), до 5 на чат
function togglePinned(key, msg) {
  const all = pinnedMap(), rows = all[key] || [];
  const i = rows.findIndex((x) => x.id === msg.id);
  if (i >= 0) rows.splice(i, 1);
  else rows.push({ id: msg.id, text: msgPreview(msg), author: msg.from_me ? makeMyNick() : msg.from_nick });
  all[key] = rows.slice(-5);
  try { localStorage.setItem(PIN_STORE, JSON.stringify(all)); } catch {}
  renderPinned(); renderChat();
}
let pinnedSignature = "";
function renderPinned() {
  if (deferUi(renderPinned)) return;
  const host = $("#pinned-strip"); if (!host) return;
  const key = curKey();
  const list = chats[key];
  let rows = pinnedFor(key);
  if (Array.isArray(list)) {
    // текст — из чата (после правки он новый); удалённые сообщения откреплены
    const live = rows.map((pin) => [pin, list.find((x) => x.id === pin.id)]);
    if (live.some(([, msg]) => !msg)) {
      const all = pinnedMap();
      all[key] = live.filter(([, msg]) => msg).map(([pin]) => pin);
      try { localStorage.setItem(PIN_STORE, JSON.stringify(all)); } catch {}
    }
    rows = live.filter(([, msg]) => msg).map(([pin, msg]) => ({ ...pin, author: msgAuthor(msg), text: msgPreview(msg) }));
  }
  const signature = JSON.stringify([key, rows]);
  if (signature === pinnedSignature) return;
  pinnedSignature = signature;
  host.innerHTML = "";
  host.classList.toggle("hidden", !rows.length);
  for (const pin of rows) {
    const item = document.createElement("button");
    item.className = "pinned-item";
    item.textContent = "📌 " + pin.author + ": " + pin.text;
    item.onclick = () => scrollToMsg(pin.id);
    const unpin = document.createElement("button");
    unpin.className = "pinned-remove"; unpin.textContent = "×"; unpin.title = "Открепить";
    unpin.onclick = () => togglePinned(curKey(), { id: pin.id, text: pin.text, from_nick: pin.author });
    host.append(item, unpin);
  }
}

// Картинки чата далеко от видимой части не загружаем: сотня распакованных
// занимает больше 70 МБ. На их месте — пустая картинка тех же размеров, поэтому
// прокрутка не прыгает; за три экрана до показа ставится настоящая.
// Размер картинки [ширина, высота] из начала файла; не разобрали — null.
function dataImageSize(src) {
  try {
    const bin = atob(src.slice(src.indexOf(",") + 1, src.indexOf(",") + 1 + 65536).replace(/=+$/, "").replace(/^((?:.{4})*).{1,3}$/, "$1"));
    const c = (i) => bin.charCodeAt(i), be = (i) => (c(i) << 8) | c(i + 1), le = (i) => c(i) | (c(i + 1) << 8);
    let size = null;
    if (bin.startsWith("\x89PNG")) size = [be(16) * 65536 + be(18), be(20) * 65536 + be(22)];
    else if (bin.startsWith("GIF8")) size = [le(6), le(8)];
    else if (bin.startsWith("RIFF") && bin.slice(8, 15) === "WEBPVP8") {
      const kind = bin[15];
      if (kind === "X") size = [1 + le(24) + c(26) * 65536, 1 + le(27) + c(29) * 65536];
      else if (kind === "L") size = [1 + (le(21) & 0x3fff), 1 + ((le(22) >> 6) | ((c(24) & 15) << 10))];
      else size = [le(26) & 0x3fff, le(28) & 0x3fff];
    } else if (c(0) === 0xff && c(1) === 0xd8) {
      for (let i = 2; i + 9 < bin.length && c(i) === 0xff;) {
        const kind = c(i + 1);
        if (kind === 0xff) { i++; continue; }
        if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) { size = [be(i + 7), be(i + 5)]; break; }
        i += 2 + be(i + 2);
      }
    }
    return size && size.every((v) => v > 0 && v <= 65535) ? size : null;
  } catch { return null; }
}
// Прозрачный GIF: размеры любые, а весит 43 байта.
function blankImage([w, h]) {
  return "data:image/gif;base64," + btoa(String.fromCharCode(71, 73, 70, 56, 57, 97, w & 255, w >> 8, h & 255, h >> 8, 128, 0, 0, 0, 0, 0, 255, 255, 255, 33, 249, 4, 1, 0, 0, 0, 0, 44, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 68, 1, 0, 59));
}
const chatImgObserver = new IntersectionObserver((entries) => {
  for (const { target: img, isIntersecting } of entries) {
    if (!img.isConnected) chatImgObserver.unobserve(img);
    else if (isIntersecting && img._sdOff) { img._sdOff = false; img.src = img._sdSrc; }
    else if (!isIntersecting && !img._sdOff && img._sdSize && img.offsetWidth) { img._sdOff = true; img.src = blankImage(img._sdSize); }
  }
}, { root: $("#messages"), rootMargin: "300% 0px" });
function watchChatImg(img, src) {
  img._sdSrc = src;
  img._sdSize = dataImageSize(src);
  img._sdOff = !!img._sdSize;
  img.src = img._sdOff ? blankImage(img._sdSize) : src;
  img.addEventListener("load", () => {
    if (img._sdOff) return;
    const [w, h] = img._sdSize || [];
    if (w === img.naturalWidth && h === img.naturalHeight) return;
    img._sdSize = img.naturalWidth <= 65535 && img.naturalHeight <= 65535 ? [img.naturalWidth, img.naturalHeight] : null; // повёрнутое фото: стороны поменялись
    chatLayout?.();
  });
  chatImgObserver.observe(img);
}

function buildRow(m, p, g, myLetter, myNick, quote = quoteOf(m), avatar = rowAvatar(m, p, g, myLetter)) {
  const me = !!m.from_me;
  const { av, letter } = avatar;
  const images = msgImages(m);
  const imgsHTML = images.length ? `<div class="chat-imgs">${images.map((_, i) => `<img class="chat-img" data-i="${i}" />`).join("")}</div>` : "";
  const editMark = m.edited_at ? `<span class="medit">изм.</span>` : "";
  const d = document.createElement("div");
  d.className = "msgrow" + (me ? " me" : "");
  d.dataset.mid = m.id;
  d.innerHTML = `<span class="ava sm"><span>${avaInner(av, letter)}</span></span><div class="mbody"><div class="mhead"><b>${esc(msgAuthor(m))}</b><time>${esc(msgTime(m))}</time>${editMark}${msgStatusHTML(m)}</div>${m.forwarded_from ? `<div class="forwarded-mark">Переслано от ${esc(m.forwarded_from)}</div>` : ""}${quoteHTML(quote)}${imgsHTML}<p data-raw="${esc(m.text || "")}">${renderMsgText(m.text)}</p>${reactionsHTML(m, myNick)}</div><button class="mdel" title="Удалить"><svg class="ic" viewBox="0 0 24 24"><path d="M13.41,12l4.29-4.29a1,1,0,0,0-1.41-1.41L12,10.59,7.71,6.29A1,1,0,0,0,6.29,7.71L10.59,12,6.29,16.29a1,1,0,0,0,1.41,1.41L12,13.41l4.29,4.29a1,1,0,0,0,1.41-1.41Z"/></svg></button>`;
  d.querySelector(".ava.sm > span")._sdHtml = avaInner(av, letter);
  d._sdQuoteHtml = quoteHTML(quote);
  d._sdReactionsHtml = reactionsHTML(m, myNick);
  d.querySelectorAll(".chat-img").forEach((img) => {
    const src = images[Number(img.dataset.i)];
    img.onclick = () => openImg(src);
    watchChatImg(img, safeImg(src));
  });
  if (m.audio) d.querySelector(".mbody").insertBefore(isChatVideo(m.audio) ? createVideoPlayer(m.audio) : createAudioPlayer(m.audio), d.querySelector(".mbody > p"));
  d.querySelector(".mdel").onclick = () => openDel({ mode: "msg", id: m.id, mine: me });
  d.oncontextmenu = (e) => { e.preventDefault(); openMsgMenu(e, m); };
  const q = d.querySelector(".mquote");
  if (q) q.onclick = () => scrollToMsg(q.dataset.quote);
  d.querySelectorAll(".react").forEach((b) => {
    b.onclick = () => {
      const emoji = b.dataset.emoji;
      const mine = b.classList.contains("mine");
      invoke("chat_react", { peerIp: curKey(), id: m.id, emoji, remove: mine })
        .catch((e) => toast("" + e, true));
    };
  });
  return d;
}
function refreshRow(row, m, p, g, myLetter, myNick, quote = quoteOf(m), avatar = rowAvatar(m, p, g, myLetter)) {
  // обновить шапку без трогания медиа (ник/ава могли смениться)
  const me = !!m.from_me;
  try {
    row.oncontextmenu = (e) => { e.preventDefault(); openMsgMenu(e, m); };
    const { av, letter } = avatar;
    row.querySelector(".mhead b").textContent = msgAuthor(m);
    row.querySelector(".mhead time").textContent = msgTime(m);
    setUiHtml(row.querySelector(".ava.sm > span"), avaInner(av, letter));
    // текст мог измениться (правка сообщения) — перерисовываем только если реально другой
    const pEl = row.querySelector("p");
    if (pEl && pEl.dataset.raw !== (m.text || "")) {
      pEl.dataset.raw = m.text || "";
      pEl.innerHTML = renderMsgText(m.text);
    }
    // метка «изменено»
    const head = row.querySelector(".mhead");
    let ed = head?.querySelector(".medit");
    if (m.edited_at) {
      if (!ed && head) { ed = document.createElement("span"); ed.className = "medit"; ed.textContent = "изм."; head.insertBefore(ed, head.querySelector(".mstatus")); }
    } else if (ed) ed.remove();
    let st = row.querySelector(".mstatus");
    if (me && (m.read || m.status === "delivered" || m.status === "sent")) {
      if (!st) { st = document.createElement("span"); st.className = "mstatus"; row.querySelector(".mhead").appendChild(st); }
      const two = m.read || m.status === "delivered";
      st.textContent = two ? "✓✓" : "✓";
      st.title = m.read ? "Прочитано" : m.status === "delivered" ? "Доставлено" : "Отправлено, ждёт получателя";
      st.classList.toggle("ok", m.status === "delivered" && !m.read);
      st.classList.toggle("read", !!m.read);
    } else if (st) st.remove();
    // реакции: перерисовать только контейнер, медиа не трогаем
    const html = reactionsHTML(m, myNick);
    if (row._sdReactionsHtml !== html) {
      row._sdReactionsHtml = html;
      row.querySelector(".mreacts")?.remove();
      if (html) {
        const body = row.querySelector(".mbody");
        body.insertAdjacentHTML("beforeend", html);
        row.querySelectorAll(".react").forEach((b) => {
          b.onclick = () => {
            const emoji = b.dataset.emoji;
            const mine = b.classList.contains("mine");
            invoke("chat_react", { peerIp: curKey(), id: m.id, emoji, remove: mine })
              .catch((e) => toast("" + e, true));
          };
        });
      }
    }
    const quoteHtml = quoteHTML(quote);
    if (row._sdQuoteHtml !== quoteHtml) {
      row._sdQuoteHtml = quoteHtml;
      row.querySelector(".mquote")?.remove();
      if (quoteHtml) {
        (row.querySelector(".forwarded-mark") || head).insertAdjacentHTML("afterend", quoteHtml);
        const q = row.querySelector(".mquote");
        q.onclick = () => scrollToMsg(q.dataset.quote);
      }
    }
  } catch (e) {
    console.error("refreshRow", e);
  }
}
function renderChat({ preserveScroll = false } = {}) {
  if (deferUi(renderChat)) return;
  const key = curKey();
  renderPinned();
  const box = $("#messages"); const list = chats[key] || [];
  const keyChanged = key !== renderedKey;
  const wasAtBottom = keyChanged || (box.clientHeight > 0
    ? box.scrollHeight - box.scrollTop - box.clientHeight < 64
    : lastChatAtBottom);
  if (keyChanged) lastChatAtBottom = true;
  const p = sel(), g = curGroup();
  if (keyChanged) {
    // смена чата: глушим старое медиа (иначе ghost audio) и строим заново
    pauseMediaIn(box);
    box.innerHTML = "";
    renderedKey = key;
    chatWindowFirstId = null; chatWindowStart = 0; chatWindowExpanded = false;
  }
  const version = ++chatRenderVersion;
  chatLayout = null;
  const title = g ? g.name : (p ? dispName(p) : "");
  const calls = callRowsHere(key);
  chatCallsSignature = chatCallsSig(key);
  let hint = box.querySelector(".empty-hint");
  if (!list.length && !calls.length) {
    chatWindowFirstId = null; chatWindowStart = 0;
    if (!hint) pauseMediaIn(box);
    if (!hint) box.innerHTML = !title ? '<div class="empty-hint">Выбери контакт слева, и здесь появится переписка.</div>' : `<div class="empty-hint">Это начало переписки с <b>${esc(title)}</b>. Сообщения идут напрямую или через твой сервер.</div>`;
    updateChatBottomButton();
    return;
  }
  if (hint) hint.remove();
  const myLetter = ((profile.nickname || settings?.device_name || "?"))[0].toUpperCase();
  const myNick = profile.nickname || settings?.device_name || "Я";
  // Поиск цитат — один индекс на всю историю, без find для каждого ответа.
  const byId = new Map(list.map((m) => [m.id, m]));
  if (!chatWindowFirstId || (!chatWindowExpanded && wasAtBottom && !preserveScroll)) {
    chatWindowStart = Math.max(0, list.length - CHAT_PAGE_SIZE);
  } else {
    const first = list.findIndex((m) => m.id === chatWindowFirstId);
    chatWindowStart = first >= 0 ? first : Math.min(chatWindowStart, Math.max(0, list.length - CHAT_PAGE_SIZE));
  }
  chatWindowFirstId = list[chatWindowStart]?.id;
  const visible = list.slice(chatWindowStart);
  // Якорь берём до вставки: высота старых строк (включая медиа) может меняться.
  const boxTop = box.getBoundingClientRect().top;
  const anchor = (!wasAtBottom || preserveScroll) ? [...box.querySelectorAll(".msgrow[data-mid]")]
    .find((row) => row.getBoundingClientRect().bottom > boxTop) : null;
  const anchorTop = anchor?.getBoundingClientRect().top;
  let preserveAnchor = !!anchor;
  let expectedTop = box.scrollTop;
  const ids = new Set(visible.map((m) => m.id));
  // удалить строки удалённых (медиа внутри сначала глушим)
  box.querySelectorAll(".msgrow[data-mid]").forEach((row) => {
    if (!ids.has(row.dataset.mid)) { pauseMediaIn(row); row.remove(); }
  });
  // Первичная сборка — фрагментом; затем один проход курсором по порядку.
  const have = new Map();
  box.querySelectorAll(".msgrow[data-mid]").forEach((row) => have.set(row.dataset.mid, row));
  const ordered = [], newImages = [];
  const callIds = new Set(calls.map((r) => r.id)), haveCalls = new Map();
  box.querySelectorAll(".callrow").forEach((row) => {
    if (callIds.has(row.dataset.cid)) haveCalls.set(row.dataset.cid, row); else row.remove();
  });
  // звонки встают между сообщениями по времени; старше показанных — не нужны
  const callsFrom = chatWindowStart > 0 ? Number(visible.find((m) => m.sent_at)?.sent_at) || 0 : 0;
  const callQueue = calls.filter((r) => {
    if (r.startedAt >= callsFrom) return true;
    haveCalls.get(r.id)?.remove(); return false;
  });
  const putCallsBefore = (at) => {
    while (callQueue.length && callQueue[0].startedAt < at) { const r = callQueue.shift(); ordered.push(buildCallRow(r, haveCalls.get(r.id))); }
  };
  let earlier = box.querySelector(".chat-earlier");
  if (chatWindowStart > 0) {
    if (!earlier) {
      earlier = document.createElement("button"); earlier.className = "chat-earlier";
      earlier.onclick = () => {
        const all = chats[curKey()] || [];
        chatWindowExpanded = true;
        chatWindowFirstId = all[Math.max(0, chatWindowStart - CHAT_PAGE_SIZE)]?.id;
        renderChat({ preserveScroll: true });
      };
    }
    const label = `Показать раньше (${Math.min(CHAT_PAGE_SIZE, chatWindowStart)})`;
    if (earlier.textContent !== label) earlier.textContent = label;
    ordered.push(earlier);
  } else earlier?.remove();
  const peerByIp = new Map(peers.map((peer) => [peer.ip, peer]));
  const authors = new Map();
  if (g) for (const ip of g.members) {
    const peer = peerByIp.get(ip); if (!peer) continue;
    for (const name of [peer.nickname, peer.name]) if (!authors.has(name)) authors.set(name, peer);
  }
  for (const m of visible) {
    if (m.sent_at) putCallsBefore(m.sent_at);
    const author = g && !m.from_me ? authors.get(m.from_nick) : null;
    const avatar = author ? { av: dispAva(author), letter: (dispName(author) || "?")[0].toUpperCase() }
      : g && !m.from_me ? { av: "", letter: (m.from_nick || "?")[0].toUpperCase() } : rowAvatar(m, p, null, myLetter);
    const quote = quoteOf(m, byId), images = msgImages(m);
    // Не сериализуем base64-картинки/аватары при каждом обновлении.
    const signature = JSON.stringify([m.from_me, msgAuthor(m), m.text, m.ts, m.sent_at, m.edited_at, m.status, m.read, m.reactions, quote, myNick, avatar.letter]);
    let row = have.get(m.id), old = row?._sdRow;
    const mediaChanged = old && (old.audio !== m.audio || old.forwarded !== m.forwarded_from || old.mine !== m.from_me
      || old.images.length !== images.length || images.some((src, i) => src !== old.images[i]));
    if (mediaChanged) { pauseMediaIn(row); row.remove(); row = null; }
    if (!row) {
      row = buildRow(m, p, g, myLetter, myNick, quote, avatar);
      newImages.push(...row.querySelectorAll("img.chat-img"));
    } else if (!old || old.signature !== signature || old.avatar !== avatar.av) {
      refreshRow(row, m, p, g, myLetter, myNick, quote, avatar);
    }
    row._sdRow = { signature, avatar: avatar.av, audio: m.audio, images: images.slice(), forwarded: m.forwarded_from, mine: m.from_me };
    ordered.push(row);
  }
  putCallsBefore(Infinity);
  if (!box.firstChild) {
    const fragment = document.createDocumentFragment();
    for (const row of ordered) fragment.appendChild(row);
    box.appendChild(fragment);
  } else {
    let cursor = box.firstChild;
    for (const row of ordered) {
      if (row !== cursor) box.insertBefore(row, cursor);
      cursor = row.nextSibling;
    }
  }
  // Capture the user's position before adding rows: checking after appending
  // could mistake a previously-bottom reader for someone browsing history.
  const keepAtBottom = () => {
    if (uiHidden || document.hidden || version !== chatRenderVersion || key !== curKey()) return;
    if (wasAtBottom && !preserveScroll && lastChatAtBottom) box.scrollTop = box.scrollHeight;
    else if (preserveAnchor && anchor.isConnected) {
      if (Math.abs(box.scrollTop - expectedTop) < 2) box.scrollTop += anchor.getBoundingClientRect().top - anchorTop;
      else preserveAnchor = false; // пользователь уже прокрутил сам — старый якорь больше не удерживаем
    }
    expectedTop = box.scrollTop;
    updateChatBottomButton();
  };
  if (wasAtBottom && !preserveScroll) lastChatAtBottom = true;
  chatLayout = keepAtBottom;
  keepAtBottom();
  requestAnimationFrame(keepAtBottom);
  newImages.forEach((img) => {
    if (!img.complete) img.addEventListener("load", () => chatLayout?.(), { once: true });
  });
  if (pendingChatJump?.key === key) {
    const id = pendingChatJump.id; pendingChatJump = null; scrollToMsg(id);
  }
}
function updateChatBottomButton() {
  if (deferUi(updateChatBottomButton)) return;
  const box = $("#messages"), button = $("#chat-scroll-bottom");
  if (!box || !button) return;
  if (box.clientHeight <= 0) return;
  const distance = box.scrollHeight - box.scrollTop - box.clientHeight;
  const wasAtBottom = lastChatAtBottom;
  lastChatAtBottom = distance <= 48;
  // сам вернулся вниз после чтения старых — снова держим 300 последних
  if (!wasAtBottom && lastChatAtBottom && chatWindowExpanded) chatWindowExpanded = false;
  button.classList.toggle("hidden", box.scrollHeight <= box.clientHeight + 16 || distance <= 48);
}
$("#messages").addEventListener("scroll", updateChatBottomButton, { passive: true });
$("#chat-scroll-bottom").onclick = () => {
  const box = $("#messages");
  box.scrollTo({ top: box.scrollHeight, behavior: "smooth" });
  setTimeout(updateChatBottomButton, 250);
};
window.addEventListener("resize", updateChatBottomButton);

// ---------- поиск по чату и глобальный поиск ----------
function flashRow(row) {
  if (!row) return;
  row.classList.add("flash");
  setTimeout(() => row.classList.remove("flash"), 1600);
}
function scrollToMsg(id) {
  if (!id) return;
  if (uiHidden || document.hidden) { pendingChatJump = { key: curKey(), id }; pendingUi.add(renderChat); return; }
  const box = $("#messages");
  let row = box.querySelector(`.msgrow[data-mid="${CSS.escape(id)}"]`);
  if (!row) {
    const list = chats[curKey()] || [];
    const index = list.findIndex((m) => m.id === id);
    if (index < 0) return;
    chatWindowExpanded = true;
    chatWindowFirstId = list[Math.max(0, index - 20)]?.id;
    renderChat({ preserveScroll: true });
    row = box.querySelector(`.msgrow[data-mid="${CSS.escape(id)}"]`);
  }
  // Отложенный keepAtBottom не должен отменять переход к найденному сообщению.
  chatRenderVersion++; chatLayout = null; lastChatAtBottom = false;
  if (row) { row.scrollIntoView({ behavior: "smooth", block: "center" }); flashRow(row); setTimeout(updateChatBottomButton, 350); }
}
function hideChatSearch() {
  const bar = $("#chat-searchbar");
  if (bar) { bar.classList.add("hidden"); const r = $("#chat-search-results"); if (r) r.classList.add("hidden"); const i = $("#chat-search-input"); if (i) i.value = ""; }
}
$("#btn-msg-search").onclick = () => {
  const bar = $("#chat-searchbar");
  if (!bar) return;
  bar.classList.toggle("hidden");
  if (!bar.classList.contains("hidden")) { $("#chat-search-input")?.focus(); runChatSearch(); }
  else $("#chat-search-results")?.classList.add("hidden");
};
$("#btn-chat-search-close").onclick = hideChatSearch;

function runChatSearch() {
  const results = $("#chat-search-results");
  if (!results) return;
  const q = ($("#chat-search-input")?.value || "").trim().toLowerCase();
  const key = curKey();
  if (!q) { results.classList.add("hidden"); results.innerHTML = ""; return; }
  const rows = chats[key] || [];
  const hits = rows.filter((m) => (m.text || "").toLowerCase().includes(q));
  if (!hits.length) {
    results.innerHTML = `<div class="csr-empty">Ничего не найдено</div>`;
    results.classList.remove("hidden");
    return;
  }
  results.innerHTML = hits.reverse().slice(0, 50).map((m) => {
    const src = msgAuthor(m);
    const text = m.text.trim().slice(0, 90);
    return `<div class="csr-item" data-mid="${esc(m.id)}"><b>${esc(src)}</b><span>${esc(text)}</span><time>${esc(msgTime(m))}</time></div>`;
  }).join("");
  results.classList.remove("hidden");
  results.querySelectorAll(".csr-item").forEach((it) => {
    it.onclick = () => scrollToMsg(it.dataset.mid);
  });
}
$("#chat-search-input").addEventListener("input", runChatSearch);

// ---------- глобальный поиск во всех чатах ----------
let allChatsCache = null; // { key: rows }
let allChatsLoading = null; // общий промис загрузки — параллельные вызовы ждут его, а не грузят заново
function loadAllChats(force = false) {
  if (allChatsCache && !force) return Promise.resolve(allChatsCache);
  if (allChatsLoading && !force) return allChatsLoading;
  const job = (async () => {
    const out = {};
    for (const p of peers) {
      try { out[p.ip] = await invoke("get_chat", { peerIp: p.ip }); } catch { out[p.ip] = []; }
    }
    for (const g of groups) {
      const key = `g:${g.id}`;
      try { out[key] = await invoke("get_chat", { peerIp: key }); } catch { out[key] = []; }
    }
    if (allChatsLoading === job) { allChatsCache = out; allChatsLoading = null; } // кэш сбросили во время загрузки — не пишем устаревшее
    return out;
  })();
  allChatsLoading = job;
  return job;
}
function chatTitle(key) {
  if (key.startsWith("g:")) {
    const g = groups.find((x) => `g:${x.id}` === key);
    return g ? g.name : key;
  }
  const p = peers.find((x) => x.ip === key);
  return p ? dispName(p) : key;
}
$("#btn-search-global").onclick = () => {
  const modal = $("#search-modal");
  if (!modal) return;
  modal.classList.remove("hidden");
  $("#search-all-input").value = "";
  $("#search-all-results").innerHTML = "";
  $("#search-all-input")?.focus();
  allChatsCache = null; allChatsLoading = null; // при открытии — свежие данные, без устаревшего кэша
};
function closeSearchModal() {
  $("#search-modal")?.classList.add("hidden");
}
$("#search-all-close").onclick = closeSearchModal;
$("#search-modal").addEventListener("click", (e) => { if (e.target.id === "search-modal") closeSearchModal(); });
$("#search-all-input").addEventListener("input", () => { runGlobalSearch(); });
$("#search-all-input").addEventListener("keydown", (e) => { if (e.key === "Escape") closeSearchModal(); });

async function runGlobalSearch() {
  const host = $("#search-all-results");
  if (!host) return;
  const q = ($("#search-all-input").value || "").trim().toLowerCase();
  if (!q) { host.innerHTML = ""; return; }
  host.innerHTML = `<div class="csr-empty">Ищу…</div>`;
  const data = await loadAllChats();
  if ((($("#search-all-input").value || "").trim().toLowerCase()) !== q) return; // пока грузили, запрос сменился — рисует новый вызов
  const hits = [];
  for (const [key, rows] of Object.entries(data)) {
    for (const m of rows) {
      if ((m.text || "").toLowerCase().includes(q)) hits.push({ key, m });
    }
  }
  hits.sort((a, b) => (Number(b.m.sent_at) || 0) - (Number(a.m.sent_at) || 0)); // новые сверху; ts "ЧЧ:ММ" ломается между днями
  if (!hits.length) { host.innerHTML = `<div class="csr-empty">Ничего не найдено</div>`; return; }
  host.innerHTML = hits.slice(0, 60).map(({ key, m }) => {
    const src = msgAuthor(m);
    const text = (m.text || "").trim().slice(0, 100);
    return `<div class="csr-item" data-key="${esc(key)}" data-mid="${esc(m.id)}"><b>${esc(chatTitle(key))}</b><em>${esc(src)}</em><span>${esc(text)}</span><time>${esc(msgTime(m))}</time></div>`;
  }).join("");
  host.querySelectorAll(".csr-item").forEach((it) => {
    it.onclick = async () => {
      const key = it.dataset.key;
      closeSearchModal();
      if (key.startsWith("g:")) { const gid = key.slice(2); if (selGroup !== gid) await selectGroup(gid); }
      else { if (selectedIp !== key) await selectPeer(key); }
      setTimeout(() => scrollToMsg(it.dataset.mid), 120);
    };
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  const modal = $("#search-modal");
  if (modal && !modal.classList.contains("hidden")) { closeSearchModal(); return; }
  const bar = $("#chat-searchbar");
  if (bar && !bar.classList.contains("hidden")) { hideChatSearch(); return; }
});
async function sendChat() {
  const inp = $("#chat-input"); const text = inp.value.trim();
  const images = pendingImages.slice();
  if (!text && !images.length && !pendingAudio) return;
  if (selectedIp === TOUR_IP) return;
  if (!selectedIp && !selGroup) return toast("Сначала выбери контакт или группу", true);
  // голосовое забираем сразу: второй Enter не отправит его ещё раз,
  // а «Отменить» не удалит файл, пока он уходит
  const voice = pendingAudio;
  pendingAudio = null;
  renderPendingAudio();
  inp.value = "";
  pendingImages = [];
  renderPendingAttachments();
  try {
    let m;
    if (voice) {
      m = await sendAudioToChat(voice.path, { caption: text, images, replyTo: replyToId });
      if (!m) throw new Error("голосовое не доставлено");
      if (voice.url) URL.revokeObjectURL(voice.url);
    } else {
      const payload = { text, image: images[0] || "", images, audio: "" };
      if (replyToId) payload.replyTo = replyToId;
      m = selGroup
        ? await invoke("send_group_chat", { groupId: selGroup, ...payload })
        : await invoke("send_chat", { peerIp: selectedIp, ...payload });
      if (pushMsg(m)) renderChat(); // событие из Rust дубль отсечёт по id
    }
    setReply(null);
    stopTypingLocal(); // своё сообщение = сразу снять «печатает»
  } catch (e) {
    if (!inp.value.trim()) inp.value = text;
    if (!pendingImages.length) { pendingImages = images; renderPendingAttachments(); }
    if (voice && !pendingAudio) { pendingAudio = voice; renderPendingAudio(); }
    toast("Не отправлено: " + e, true);
  }
}

// ---------- ответ / правка / реакции ----------
let replyToId = null; // id сообщения, на которое отвечаем
let editingId = null; // id своего сообщения, которое правим
let openMenuId = null; // для какого сообщения открыто контекстное меню

function makeMyNick() { return profile.nickname || settings?.device_name || "Я"; }

let lastReadSent = "";
function markDirectChatRead() {
  if (!selectedIp || selectedIp === TOUR_IP || selGroup || document.hidden || !document.hasFocus() || settings?.read_receipts === false) return;
  const latest = [...(chats[selectedIp] || [])].reverse().find((message) => !message.from_me);
  if (!latest || lastReadSent === `${selectedIp}:${latest.id}`) return;
  const marker = `${selectedIp}:${latest.id}`;
  lastReadSent = marker;
  invoke("send_chat_read", { peerIp: selectedIp, id: latest.id }).catch(() => {
    if (lastReadSent === marker) lastReadSent = "";
  });
}
window.addEventListener("focus", markDirectChatRead);
document.addEventListener("visibilitychange", markDirectChatRead);

function openForwardPicker(message) {
  const entries = [
    ...shownPeers().map((peer) => ({ key: peer.ip, label: dispName(peer), group: false })),
    ...groups.map((group) => ({ key: group.id, label: group.name, group: true })),
  ];
  if (!entries.length) return toast("Нет контактов и групп для пересылки", true);
  const overlay = document.createElement("div");
  overlay.className = "overlay";
  overlay.innerHTML = `<div class="modal text"><h2>Переслать сообщение</h2><div class="forward-targets"></div><button type="button" class="forward-cancel">Отмена</button></div>`;
  const list = overlay.querySelector(".forward-targets");
  for (const target of entries) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `${target.group ? "Группа: " : ""}${target.label}`;
    button.onclick = async () => {
      try {
        let bytes = msgImages(message).reduce((sum, image) => {
          return sum + Math.max(0, (image.length - image.indexOf(",") - 1) * 0.75);
        }, 0);
        if (message.audio) bytes += await invoke("chat_audio_size", { path: message.audio });
        if (bytes > 5 * 1024 * 1024) {
          const confirmed = await askConfirm(
            "Большое вложение",
            `Переслать около ${(bytes / 1024 / 1024).toFixed(1)} МБ?`,
            "Переслать",
          );
          if (!confirmed) return;
        }
        const forwardedFrom = message.from_me ? makeMyNick() : (message.from_nick || "?");
        const images = msgImages(message);
        const payload = {
          text: message.text || "",
          image: images[0] || "",
          images,
          audio: message.audio || "",
          forwardedFrom,
        };
        if (payload.audio) {
          // само аудио едет отдельным файлом (как при обычной отправке аудио),
          // под уникальным именем: у получателя может быть другой файл с тем же
          try { payload.audio = await invoke("stage_chat_audio", { path: payload.audio }); } catch {}
          const g = target.group ? groups.find((x) => x.id === target.key) : null;
          const to = g ? g.members.filter((ip) => ip !== myIp && peers.find((p) => p.ip === ip)?.online) : [target.key];
          let delivered = 0;
          for (const ip of to) {
            try { await invoke("send_file", { peerIp: ip, filePath: payload.audio }); delivered++; } catch {}
          }
          if (!delivered) throw new Error("аудио некому доставить (получатели не в сети)");
        }
        const sent = target.group
          ? await invoke("send_group_chat", { groupId: target.key, ...payload })
          : await invoke("send_chat", { peerIp: target.key, ...payload });
        if (sent.peer === curKey() && pushMsg(sent)) renderChat();
        overlay.remove();
        toast("Сообщение переслано");
      } catch (error) {
        toast("Не удалось переслать: " + error, true);
      }
    };
    list.appendChild(button);
  }
  overlay.querySelector(".forward-cancel").onclick = () => overlay.remove();
  overlay.addEventListener("click", (event) => { if (event.target === overlay) overlay.remove(); });
  document.body.appendChild(overlay);
}

function replyToggleUI() {
  // подкрашиваем строку-оригинал в чате
  const box = $("#messages");
  if (!box) return;
  const act = editingId || replyToId;
  box.querySelectorAll(".msgrow.replying").forEach((r) => r.classList.remove("replying"));
  if (act) box.querySelector(`.msgrow[data-mid="${CSS.escape(act)}"]`)?.classList.add("replying");
}

function setReply(entry) {
  // entry: { id, author, text } | null
  const bar = $("#reply-bar"), info = $("#reply-info"), inp = $("#chat-input");
  if (!bar) return;
  const wasEditing = !!editingId; // выход из режима правки — чистим поле
  replyToId = null; editingId = null;
  if (!entry) {
    bar.classList.add("hidden");
    info.textContent = "";
  } else {
    replyToId = entry.id;
    info.innerHTML = `<b>Ответ ${esc(entry.author)}</b><span>${esc(entry.text)}</span>`;
    bar.classList.remove("hidden");
  }
  if (wasEditing && inp) inp.value = "";
  replyToggleUI();
  inp?.focus();
}

function setEdit(entry) {
  // entry: { id, text } — правка своего сообщения
  const bar = $("#reply-bar"), info = $("#reply-info"), inp = $("#chat-input");
  if (!bar || !inp) return;
  replyToId = null; editingId = entry.id;
  info.innerHTML = `<b>Изменение</b><span>${esc(entry.text)}</span>`;
  bar.classList.remove("hidden");
  replyToggleUI();
  inp.value = entry.text;
  inp.focus();
}

async function saveEdit() {
  const inp = $("#chat-input");
  const text = inp.value.trim();
  if (!editingId) return;
  const key = curKey();
  const rows = chats[key] || [];
  const src = rows.find((m) => m.id === editingId);
  if (!src) { setReply(null); return; }
  if (!text || text === src.text) { setReply(null); inp.value = ""; return; }
  if (text.length > 2000) return toast("Максимум 2000 символов", true);
  inp.value = "";
  try {
    await invoke("chat_edit", { peerIp: key, id: editingId, text });
    src.text = text; src.edited_at = Date.now();
    renderChat(); // фронт обновится и сам, но без ожидания
    setReply(null); // успех: выходим из режима правки
  } catch (e) {
    toast("Не изменено: " + e, true);
    inp.value = text; // не теряем введённое — можно повторить
  }
}

function msgPreview(m) {
  if (m.text && m.text.trim()) return m.text.trim().split("\n")[0].slice(0, 80);
  if (msgImages(m).length) return "Фото";
  if (m.audio) return mediaLabel(m.audio);
  return "Файл";
}

// ---------- контекстное меню сообщения ----------
function closeMsgMenu() {
  $("#msg-menu")?.classList.add("hidden");
  openMenuId = null;
}
// показать меню у курсора, не вылезая за края окна
function placeMenu(menu, e) {
  menu.classList.remove("hidden");
  const mw = menu.offsetWidth || 180, mh = menu.offsetHeight || 200;
  let x = e.clientX + 4, y = e.clientY + 4;
  if (x + mw > innerWidth - 8) x = e.clientX - mw - 4;
  if (y + mh > innerHeight - 8) y = innerHeight - mh - 8;
  if (y < 8) y = 8;
  menu.style.left = x + "px"; menu.style.top = y + "px";
}
// правая кнопка на контакте
function openPeerMenu(e, ip) {
  const menu = $("#msg-menu"), p = peers.find((x) => x.ip === ip);
  if (!menu || !p) return;
  openMenuId = null;
  menu.innerHTML = `<button data-act="trust" title="От доверенных файлы принимаются без вопроса (если автоприём включён), и только они видят, во что ты играешь">${p.trusted ? "Убрать из доверенных" : "Сделать доверенным"}</button>` +
    `<button data-act="rename">Переименовать</button><button data-act="remove" class="danger">Удалить контакт</button>`;
  placeMenu(menu, e);
  menu.onclick = (ev) => {
    const act = ev.target.closest("button[data-act]")?.dataset.act;
    if (!act) return;
    menu.classList.add("hidden");
    if (act === "trust") toggleTrust(ip); else if (act === "remove") removePeer(ip); else renamePeer(ip);
  };
}
function openMsgMenu(e, m) {
  const menu = $("#msg-menu");
  if (!menu) return;
  openMenuId = m.id;
  const mine = !!m.from_me;
  const emojis = ["👍", "❤️", "😂", "😮", "😢", "🙏"];
  const reactRow = emojis.map((em) => `<button data-act="react" data-emoji="${em}" title="Реакция «${em}»">${em}</button>`).join("");
  const isPinned = pinnedFor().some((x) => x.id === m.id);
  // выделенный кусок именно этого сообщения копируется вместо всего текста
  const sel = window.getSelection?.();
  const row = e.target?.closest?.(".msgrow");
  const picked = sel && !sel.isCollapsed && row?.contains(sel.anchorNode) ? String(sel).trim() : "";
  // картинка под курсором, а если нажали рядом — первая в сообщении
  const imageAt = msgImages(m)[Number(e.target?.closest?.(".chat-img")?.dataset.i) || 0] || "";
  const actions = [
    `<button data-act="forward">Переслать</button>`,
    `<button data-act="pin">${isPinned ? "Открепить" : "Закрепить"}</button>`,
    `<button data-act="reply">Ответить</button>`,
    mine ? `<button data-act="edit">Изменить</button>` : "",
    imageAt ? `<button data-act="img-copy">Копировать картинку</button><button data-act="img-save">Сохранить картинку…</button>` : "",
    picked || m.text ? `<button data-act="copy">${picked ? "Копировать выделенное" : "Копировать текст"}</button>` : "",
    `<button data-act="del" class="danger">Удалить</button>`,
  ].filter(Boolean).join("");
  menu.innerHTML = `<div class="mm-reacts">${reactRow}</div>${actions}`;
  placeMenu(menu, e);
  menu.onclick = (ev) => {
    const b = ev.target.closest("button[data-act]");
    if (!b) return;
    const rows = chats[curKey()] || [];
    const src = rows.find((x) => x.id === openMenuId);
    closeMsgMenu();
    if (!src) return;
    const act = b.dataset.act;
    if (act === "img-copy") { copyImage(imageAt);
    } else if (act === "img-save") { saveImage(imageAt);
    } else if (act === "pin") { togglePinned(curKey(), src);
    } else if (act === "react") {
      const emoji = b.dataset.emoji;
      const exists = (src.reactions || []).find((r) => r.emoji === emoji);
      const remove = exists ? exists.by.includes(makeMyNick()) : false;
      invoke("chat_react", { peerIp: curKey(), id: src.id, emoji, remove })
        .catch((err) => toast("" + err, true));
    } else if (act === "reply") {
      setReply({ id: src.id, author: msgAuthor(src), text: msgPreview(src) });
    } else if (act === "forward") {
      openForwardPicker(src);
    } else if (act === "edit") {
      if (Date.now() > 12 * 3600 * 1000) {} // правка доступна всегда в этой версии
      setEdit({ id: src.id, text: src.text || "" });
    } else if (act === "copy") {
      navigator.clipboard.writeText(picked || src.text || "").then(() => toast("Скопировано")).catch((err) => toast("Не скопировалось: " + err, true));
    } else if (act === "del") {
      openDel({ mode: "msg", id: src.id, mine });
    }
  };
}
document.addEventListener("click", (e) => {
  const menu = $("#msg-menu");
  if (!menu || menu.classList.contains("hidden")) return;
  if (e.target.closest("#msg-menu")) return;
  closeMsgMenu();
}, true);

// ---------- картинки в чате ----------
async function shrinkChatImage(dataUrl, maxDim = 1024) {
  const img = await dataUrlToImg(dataUrl);
  const k = Math.min(1, maxDim / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL("image/jpeg", 0.82);
}
let pendingImages = [];
let pendingAudio = null;
let voiceRecorder = null; // идущая запись (MediaRecorder) или null
let voiceStarting = false; // ждём микрофон: второй клик ничего не начинает
let voiceCancelStart = false; // окно закрыли, пока ждали микрофон — не начинать
let voiceSaveSeq = 0, voicePublishedSeq = 0; // порядок записей: старая не заменит новую

function renderPendingAudio() {
  const host = $("#pending-audio");
  if (!host) return;
  pauseMediaIn(host);
  host.innerHTML = "";
  host.classList.toggle("hidden", !pendingAudio);
  if (!pendingAudio) return;
  const row = document.createElement("div");
  row.className = "pending-audio-row";
  const cancel = document.createElement("button");
  cancel.type = "button"; cancel.className = "pending-audio-cancel"; cancel.textContent = "Отменить";
  cancel.onclick = async () => {
    const path = pendingAudio?.path;
    if (pendingAudio?.url) URL.revokeObjectURL(pendingAudio.url);
    pendingAudio = null;
    renderPendingAudio();
    if (path) await invoke("discard_voice_record", { path }).catch(() => {});
  };
  row.append(createAudioPlayer(pendingAudio.path || pendingAudio.url, { src: pendingAudio.url || tauriFile(pendingAudio.path), voice: true, preview: true }), cancel);
  host.appendChild(row);
}

// WebM из MediaRecorder без длительности в заголовке (Segment → Info → Duration):
// плееры её угадывают. Вписываем настоящую — так её видят и ПК, и телефон.
function webmWithDuration(buf, ms) {
  const b = new Uint8Array(buf);
  const vint = (p, keepMarker) => {
    const first = b[p]; if (first === undefined) return null;
    let len = 1, mask = 0x80;
    while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
    if (len > 8) return null;
    let value = keepMarker ? first : first & (mask - 1), unknown = (first & (mask - 1)) === mask - 1;
    for (let i = 1; i < len; i++) { value = value * 256 + b[p + i]; if (b[p + i] !== 0xff) unknown = false; }
    return { len, value, unknown };
  };
  const elem = (p) => {
    const id = vint(p, true); if (!id) return null;
    const size = vint(p + id.len, false); if (!size) return null;
    return { id: id.value, start: p, data: p + id.len + size.len, size: size.value, unknown: size.unknown };
  };
  try {
    const head = elem(0); if (!head || head.id !== 0x1A45DFA3) return buf;
    const seg = elem(head.data + head.size); if (!seg || seg.id !== 0x18538067) return buf;
    for (let p = seg.data; p < b.length;) {
      const e = elem(p); if (!e || e.unknown || e.id === 0x1F43B675) return buf; // кластер — дальше Info не будет
      if (e.id === 0x1549A966) {
        let scale = 1e6, hasDuration = false;
        for (let q = e.data; q < e.data + e.size;) {
          const c = elem(q); if (!c) return buf;
          if (c.id === 0x2AD7B1) { scale = 0; for (let i = 0; i < c.size; i++) scale = scale * 256 + b[c.data + i]; }
          if (c.id === 0x4489) hasDuration = true;
          q = c.data + c.size;
        }
        if (hasDuration || !scale) return buf;
        const dur = new Uint8Array(11); dur.set([0x44, 0x89, 0x88]);
        new DataView(dur.buffer).setFloat64(3, ms * 1e6 / scale);
        const size = e.size + dur.length;
        const sizeVint = new Uint8Array(8); sizeVint[0] = 0x01;
        for (let i = 7, v = size; i > 0; i--, v = Math.floor(v / 256)) sizeVint[i] = v % 256;
        const idLen = vint(e.start, true).len;
        return new Blob([b.subarray(0, e.start), b.subarray(e.start, e.start + idLen), sizeVint,
          b.subarray(e.data, e.data + e.size), dur, b.subarray(e.data + e.size)]);
      }
      p = e.data + e.size;
    }
  } catch {}
  return buf;
}
const VOICE_ICON_MIC = "<svg class='ic' viewBox='0 0 24 24'><path d='M12,2a3,3,0,0,0-3,3v6a3,3,0,0,0,6,0V5A3,3,0,0,0,12,2Z'/><path d='M19,10v1a7,7,0,0,1-14,0V10H3v1a9,9,0,0,0,8,8.94V22h2V19.94A9,9,0,0,0,21,11V10Z'/></svg>";
const VOICE_ICON_STOP = "<svg class='ic' viewBox='0 0 24 24'><rect x='6' y='6' width='12' height='12' rx='2'/></svg>";
// Остановить запись: при закрытии окна — сохранить как неотправленную,
// при выходе — выбросить.
function stopVoiceRecording(discard = false) {
  if (voiceStarting) voiceCancelStart = true;
  if (voiceRecorder?.state !== "recording") return;
  voiceRecorder.discard = discard;
  voiceRecorder.stop();
}
function initVoiceRecorder() {
  const button = $("#btn-record-audio");
  if (
    !button ||
    !window.MediaRecorder ||
    typeof MediaRecorder.isTypeSupported !== "function" ||
    !navigator.mediaDevices?.getUserMedia
  ) return;
  const mime = ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"]
    .find((type) => MediaRecorder.isTypeSupported(type));
  if (!mime) return;
  button.classList.remove("hidden");
  button.onclick = async () => {
    if (voiceRecorder?.state === "recording") { voiceRecorder.stop(); return; }
    if (voiceStarting) return;
    voiceStarting = true;
    voiceCancelStart = false;
    let stream = null;
    try {
      // выбранный в настройках микрофон; устаревший id (WebKit) — любой
      // Android: шумо- и эхоподавление движка рвут речь в голосовых — записываем
      // чисто, громкость выравнивает только автоусиление
      const phone = document.documentElement.classList.contains("mobile");
      const clean = phone ? { echoCancellation: false, noiseSuppression: false, autoGainControl: true, channelCount: 1 } : {};
      stream = await gumFallback([
        ...(settings?.mic_id ? [{ audio: { ...clean, deviceId: { exact: settings.mic_id } } }] : []),
        ...(phone ? [{ audio: clean }] : []),
        { audio: true },
      ]);
      if (voiceCancelStart) { stream.getTracks().forEach((track) => track.stop()); return; }
      // поток, куски и таймер — у каждой записи свои: старая запись не мешает новой
      const rec = new MediaRecorder(stream, { mimeType: mime, ...(phone ? { audioBitsPerSecond: 64000 } : {}) });
      let startedAt = 0;
      rec.onstart = () => { startedAt = performance.now(); };
      const seq = ++voiceSaveSeq;
      const chunks = [];
      const own = stream;
      let limit = null;
      rec.ondataavailable = (event) => { if (event.data?.size) chunks.push(event.data); };
      rec.onstop = async () => {
        clearTimeout(limit);
        own.getTracks().forEach((track) => track.stop());
        if (voiceRecorder === rec) voiceRecorder = null;
        button.innerHTML = VOICE_ICON_MIC; button.classList.remove("rec");
        let blob = new Blob(chunks, { type: mime });
        if (rec.discard || !blob.size) return;
        if (mime.includes("webm") && startedAt) {
          const fixed = webmWithDuration(await blob.arrayBuffer(), performance.now() - startedAt);
          if (fixed instanceof Blob) blob = new Blob([fixed], { type: mime });
        }
        const url = URL.createObjectURL(blob);
        try {
          const data = await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(",")[1] || "");
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
          });
          const extension = mime.includes("ogg") ? "ogg" : "webm";
          const path = await invoke("save_voice_record", { data, extension });
          if (seq < voicePublishedSeq) {
            // пока эта сохранялась, уже появилась более новая — эту выбросить
            URL.revokeObjectURL(url);
            invoke("discard_voice_record", { path }).catch(() => {});
            return;
          }
          voicePublishedSeq = seq;
          // новая запись заменяет неотправленную старую
          const old = pendingAudio;
          if (old?.url) URL.revokeObjectURL(old.url);
          if (old?.path) invoke("discard_voice_record", { path: old.path }).catch(() => {});
          pendingAudio = { path, url };
          renderPendingAudio();
        } catch (error) {
          URL.revokeObjectURL(url);
          toast("Запись не сохранена: " + error, true);
        }
      };
      rec.start();
      voiceRecorder = rec;
      button.innerHTML = VOICE_ICON_STOP; button.classList.add("rec");
      limit = setTimeout(() => rec.state === "recording" && rec.stop(), 120000);
    } catch (error) {
      stream?.getTracks().forEach((track) => track.stop());
      toast("Не удалось включить микрофон: " + (error?.message || error), true);
    } finally {
      voiceStarting = false;
    }
  };
}
initVoiceRecorder();

function renderPendingAttachments() {
  const host = $("#pending-attachments"); if (!host) return;
  host.innerHTML = "";
  host.classList.toggle("hidden", pendingImages.length === 0);
  pendingImages.forEach((src, i) => {
    const chip = document.createElement("div");
    chip.className = "att-chip";
    chip.innerHTML = `<img src="${esc(safeImg(src))}" alt="" /><button title="Убрать">×</button>`;
    chip.querySelector("img").onclick = () => openImg(src);
    chip.querySelector("button").onclick = () => { pendingImages.splice(i, 1); renderPendingAttachments(); };
    host.appendChild(chip);
  });
}
async function sendImageDataUrl(raw) {
  if (!selectedIp && !selGroup) return toast("Сначала выбери контакт или группу", true);
  try {
    const small = await shrinkChatImage(raw);
    if (pendingImages.length >= 10) return toast("Можно прикрепить до 10 картинок", true);
    pendingImages.push(small);
    renderPendingAttachments();
    $("#chat-input")?.focus();
  } catch (e) { toast("Картинка не добавлена: " + e, true); }
}
async function pickAndSendImage() {
  if (!selectedIp && !selGroup) return toast("Сначала выбери контакт или группу", true);
  try {
    const path = await invoke("pick_image");
    if (!path) return;
    const raw = await invoke("read_image_dataurl", { path });
    await sendImageDataUrl(raw);
  } catch (e) { toast("" + e, true); }
}
function openImg(dataUrl) {
  $("#img-full").src = dataUrl;
  $("#img-modal").classList.remove("hidden");
}
function closeImg() { $("#img-modal").classList.add("hidden"); $("#img-full").src = ""; }
$("#img-close").onclick = closeImg;
$("#img-full").onclick = closeImg;
$("#img-modal").addEventListener("click", (e) => { if (e.target.id === "img-modal") closeImg(); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (!$("#img-modal").classList.contains("hidden")) { closeImg(); return; }
  if (!$("#call-panel").classList.contains("hidden")) { $("#call-panel").classList.add("hidden"); return; }
  const wm = $("#watch-modal");
  if (!wm.classList.contains("hidden")) {
    if (wm.classList.contains("watch-fullscreen")) wm.classList.remove("watch-fullscreen");
    else minimizeWatch();
  }
});
// буфер обмена принимает картинки только в PNG, а в чате они обычно JPEG
async function copyImage(src) {
  if (!safeImg(src)) return;
  try {
    const png = dataUrlToImg(src).then((img) => {
      const c = document.createElement("canvas");
      c.width = img.naturalWidth || img.width; c.height = img.naturalHeight || img.height;
      c.getContext("2d").drawImage(img, 0, 0);
      return new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error("PNG"))), "image/png"));
    });
    await navigator.clipboard.write([new ClipboardItem({ "image/png": png })]);
    toast("Картинка скопирована <svg class='ic' viewBox='0 0 24 24'><path d='M16,1H4A2,2,0,0,0,2,3V17H4V3H16Z'/><path d='M19,5H8A2,2,0,0,0,6,7V21a2,2,0,0,0,2,2H19a2,2,0,0,0,2-2V7A2,2,0,0,0,19,5ZM19,21H8V7H19Z'/></svg>");
  } catch (e) { toast("Не скопировалось: " + e, true); }
}
async function saveImage(src) {
  if (!safeImg(src)) return;
  try {
    const path = await invoke("save_chat_image", { dataUrl: src });
    if (path) toast(`${t("Картинка сохранена")}: ${fileName(path)}`);
  } catch (e) { toast("Не удалось сохранить: " + e, true); }
}
$("#btn-img-copy").onclick = () => copyImage($("#img-full").src);
$("#btn-img-save").onclick = () => saveImage($("#img-full").src);

// ---------- files ----------
async function sendPaths(peerIp, paths) {
  if (!paths?.length) return;
  // группа: разослать всем онлайн-участникам
  const targets = peerIp === null && selGroup
    ? (curGroup()?.members || []).filter((ip) => peers.find((p) => p.ip === ip)?.online)
    : [peerIp];
  if (!targets.length || (targets.length === 1 && !targets[0])) return toast("Нет получателей в сети", true);
  for (const t of targets) {
    if (!t) continue;
    for (const fp of paths) {
      try { toast(`Отправка ${fileName(fp)} <svg class='ic' viewBox='0 0 24 24'><path d='M21.66,12a2,2,0,0,1-1.14,1.81L5.87,20.75A2.08,2.08,0,0,1,5,21a2,2,0,0,1-1.82-2.82L5.46,13H11a1,1,0,0,0,0-2H5.46L3.18,5.87A2,2,0,0,1,5.86,3.25h0l14.65,6.94A2,2,0,0,1,21.66,12Z'/></svg> ${t}…`); await invoke("send_file", { peerIp: t, filePath: fp }); }
      catch (e) {
        if (String(e).includes("cancelled")) toast("Отправка отменена");
        else toast("Ошибка отправки: " + e, true);
      }
    }
  }
  refreshTransfers();
}
function trStatus(s) { return { active: "идёт", done: "готово", cancelled: "отменено", error: "ошибка" }[s] || s; }
const incomingFileOffers = [];
let activeIncomingFileOffer = null;
function showNextIncomingFileOffer() {
  if (activeIncomingFileOffer || !incomingFileOffers.length) return;
  activeIncomingFileOffer = incomingFileOffers.shift();
  $("#incoming-file-sender").textContent = activeIncomingFileOffer.sender || activeIncomingFileOffer.peer || "Неизвестный контакт";
  $("#incoming-file-name").textContent = activeIncomingFileOffer.filename || "Файл";
  $("#incoming-file-size").textContent = fmtSize(activeIncomingFileOffer.size || 0);
  $("#incoming-file-modal").classList.remove("hidden");
}
async function answerIncomingFileOffer(accepted) {
  const offer = activeIncomingFileOffer;
  if (!offer) return;
  activeIncomingFileOffer = null;
  $("#incoming-file-modal").classList.add("hidden");
  try { await invoke("respond_file_offer", { offerId: offer.id, accepted }); }
  catch (e) { toast(`Не удалось ответить отправителю: ${e}`, true); }
  showNextIncomingFileOffer();
}
// отправитель не дождался ответа: убрать это предложение из окна и очереди
function expireIncomingFileOffer(id) {
  const i = incomingFileOffers.findIndex((o) => o.id === id);
  if (i >= 0) incomingFileOffers.splice(i, 1);
  if (activeIncomingFileOffer?.id === id) {
    activeIncomingFileOffer = null;
    $("#incoming-file-modal").classList.add("hidden");
    showNextIncomingFileOffer();
  }
}
$("#incoming-file-accept").onclick = () => answerIncomingFileOffer(true);
$("#incoming-file-reject").onclick = () => answerIncomingFileOffer(false);
$("#incoming-file-modal").addEventListener("click", (e) => { if (e.target.id === "incoming-file-modal") answerIncomingFileOffer(false); });
let transfersSignature = "", transfersFetch = null;
async function refreshTransfers() {
  if (deferUi(refreshTransfers)) return;
  let list = [];
  try { list = await (transfersFetch ||= invoke("get_transfers")); } catch { return; }
  finally { transfersFetch = null; }
  if (deferUi(refreshTransfers)) return;
  updateUpdateProgress(list);
  const signature = JSON.stringify(list.map((t) => [t.id, t.direction, t.filename, t.peer, t.done, t.size, t.speed_bps, t.status, t.error, t.progress]));
  if (signature === transfersSignature) return;
  transfersSignature = signature;
  const box = $("#transfers");
  box.innerHTML = list.length ? "" : `<div class="empty-hint">Передач пока нет. Файлы выбранному контакту — кнопкой выше или перетаскиванием на окно.</div>`;
  [...list].reverse().slice(0, 60).forEach((t) => {
    const d = document.createElement("div");
    d.className = "tcard";
    // Android открывает полученный файл по нажатию на карточку (mobile.js)
    d.dataset.dir = t.direction; d.dataset.status = t.status; d.dataset.file = t.filename;
    d.innerHTML = `<b>${t.direction === "up" ? '<svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px"><path d="M21.66,12a2,2,0,0,1-1.14,1.81L5.87,20.75A2.08,2.08,0,0,1,5,21a2,2,0,0,1-1.82-2.82L5.46,13H11a1,1,0,0,0,0-2H5.46L3.18,5.87A2,2,0,0,1,5.86,3.25h0l14.65,6.94A2,2,0,0,1,21.66,12Z"/></svg>' : '<svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px"><path d="M20,11H7.83l5.59-5.59L12,4l-8,8,8,8,1.41-1.41L7.83,13H20Z"/></svg>'} ${esc(t.filename)}</b><div class="muted">${esc(t.peer)} · ${fmtSize(t.done)} / ${fmtSize(t.size)} · ${fmtSpeed(t.speed_bps)} · ${esc(trStatus(t.status))}${t.status === "error" && t.error ? ` · <svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px"><path d="M13.41,12l4.29-4.29a1,1,0,0,0-1.41-1.41L12,10.59,7.71,6.29A1,1,0,0,0,6.29,7.71L10.59,12,6.29,16.29a1,1,0,0,0,1.41,1.41L12,13.41l4.29,4.29a1,1,0,0,0,1.41-1.41Z"/></svg> ${esc(t.error)}` : ""}</div><div class="bar"><div style="width:${Math.round(t.progress * 100)}%"></div></div>${t.status === "active" ? `<div class="row"><button data-cancel="${esc(t.id)}"><svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px"><path d="M6,6H18V18H6Z"/></svg> Отменить</button></div>` : ""}`;
    box.appendChild(d);
  });
  box.querySelectorAll("[data-cancel]").forEach((b) => b.onclick = async () => {
    try { await invoke("cancel_transfer", { transferId: b.dataset.cancel }); toast("Отмена…"); }
    catch (e) { toast("" + e, true); }
  });
  const act = list.filter((t) => t.status === "active");
  $("#files-badge").textContent = act.length ? `• ${act.length}` : "";
  const strip = $("#transfer-strip");
  if (act.length) {
    const t = act[act.length - 1];
    strip.classList.remove("hidden");
    strip.innerHTML = `${t.direction === "up" ? '<svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px"><path d="M21.66,12a2,2,0,0,1-1.14,1.81L5.87,20.75A2.08,2.08,0,0,1,5,21a2,2,0,0,1-1.82-2.82L5.46,13H11a1,1,0,0,0,0-2H5.46L3.18,5.87A2,2,0,0,1,5.86,3.25h0l14.65,6.94A2,2,0,0,1,21.66,12Z"/></svg> Отправка' : '<svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px"><path d="M20,11H7.83l5.59-5.59L12,4l-8,8,8,8,1.41-1.41L7.83,13H20Z"/></svg> Приём'}: <b>${esc(t.filename)}</b> — ${Math.round(t.progress * 100)}% · ${fmtSpeed(t.speed_bps)} <button data-cancel="${esc(t.id)}"><svg class="ic" viewBox="0 0 24 24"><path d="M6,6H18V18H6Z"/></svg></button><div class="bar"><div style="width:${Math.round(t.progress * 100)}%"></div></div>`;
    strip.querySelector("[data-cancel]").onclick = async () => {
      try { await invoke("cancel_transfer", { transferId: t.id }); toast("Отмена…"); }
      catch (e) { toast("" + e, true); }
    };
  } else strip.classList.add("hidden");
}
function updateUpdateProgress(list) {
  const rows = [...document.querySelectorAll("#upd-log [data-update-peer]")];
  for (const row of rows) {
    const peer = row.dataset.updatePeer;
    const name = row.dataset.updateFile;
    const transfer = [...list].reverse().find((t) => t.direction === "up" && t.peer === peer && t.filename === name);
    if (!transfer) continue;
    const details = row.querySelector(".update-details");
    const bar = row.querySelector(".bar > div");
    if (details) {
      const pct = Math.round((Number(transfer.progress) || 0) * 100);
      const text = transfer.status === "active"
        ? `${fmtSize(transfer.done)} / ${fmtSize(transfer.size)} · ${pct}% · ${fmtSpeed(transfer.speed_bps)}`
        : transfer.status === "done" ? "Передача завершена"
        : transfer.status === "error" ? `Ошибка: ${transfer.error || "передача прервана"}`
        : transfer.status === "cancelled" ? "Передача отменена" : trStatus(transfer.status);
      if (details.textContent !== text) details.textContent = text;
      const width = `${Math.max(0, Math.min(100, pct))}%`;
      if (bar && bar.style.width !== width) bar.style.width = width;
    }
  }
}

// ---------- avatars / images ----------
function dataUrlToImg(dataUrl) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = dataUrl; });
}
async function shrinkAvatar(dataUrl) {
  const img = await dataUrlToImg(dataUrl);
  const c = document.createElement("canvas"); c.width = c.height = 128;
  const ctx = c.getContext("2d");
  const s = Math.min(img.width, img.height);
  ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, 128, 128);
  return c.toDataURL("image/jpeg", 0.85);
}
// выбрать картинку с диска и уменьшить до аватарки; "" — передумали
async function chooseAvatar() {
  const path = await invoke("pick_image");
  return path ? shrinkAvatar(await invoke("read_image_dataurl", { path })) : "";
}
async function pickMyAvatar() {
  try {
    const small = await chooseAvatar();
    if (!small) return;
    profile = await invoke("save_profile", { nickname: $("#set-nick").value.trim(), avatar: small });
    toast("Профиль разослан всем в сети <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>"); renderMyAvatar(); renderAll();
    $("#me-nick").textContent = profile.nickname || settings.device_name;
  } catch (e) { toast(String(e), true); }
}
async function pickPeerAvatar() {
  if (!selectedIp) return;
  try {
    const small = await chooseAvatar();
    if (!small) return;
    await invoke("set_peer_avatar", { ip: selectedIp, avatar: small });
    toast("Аватарка назначена"); peers = await invoke("get_peers"); renderAll();
  } catch (e) { toast(String(e), true); }
}


function bindPushToTalk() {
  const enabled = $("#set-ptt"), keyButton = $("#set-ptt-key");
  if (enabled) enabled.onchange = async () => {
    settings.push_to_talk = enabled.checked; pttKeyDown = false;
    if (enabled.checked) micMuted = false; // в режиме PTT мут — это отпущенная клавиша
    syncMicTrack(); syncVbMic(); renderCallStage();
    try { await invoke("save_settings", { settings }); } catch (e) { toast("Не сохранилось: " + e, true); }
  };
  if (keyButton) keyButton.onclick = () => { keyButton.textContent = "Нажмите клавишу…"; keyButton.dataset.capture = "1"; };
}
function isPttKey(e) { return (settings?.push_to_talk_key || "Space") === (e.code || e.key); }
document.addEventListener("keydown", (e) => {
  const b = $("#set-ptt-key");
  if (b?.dataset.capture) { e.preventDefault(); settings.push_to_talk_key = e.code || e.key; delete b.dataset.capture; b.textContent = pttKeyLabel(settings.push_to_talk_key); invoke("save_settings", { settings }).catch((x) => toast("" + x, true)); return; }
  if (!settings?.push_to_talk || !(currentCall || groupCall) || !isPttKey(e) || e.repeat) return;
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName || "") || document.activeElement?.isContentEditable) return;
  e.preventDefault(); pttKeyDown = true; syncMicTrack(); syncVbMic(); renderCallStage();
});
document.addEventListener("keyup", (e) => { if (settings?.push_to_talk && isPttKey(e)) { pttKeyDown = false; syncMicTrack(); syncVbMic(); renderCallStage(); } });
window.addEventListener("blur", () => { if (pttKeyDown) { pttKeyDown = false; syncMicTrack(); syncVbMic(); renderCallStage(); } });
bindPushToTalk();

// ---------- devices + mic permission ----------
let localStream = null, micMuted = false, pttKeyDown = false;
function micIsMuted() { return micMuted || (!!settings?.push_to_talk && !pttKeyDown); }
function syncMicTrack() { localStream?.getAudioTracks().forEach((t) => (t.enabled = !micIsMuted())); }
function pttKeyLabel(key) { return key === "Space" ? "Пробел" : key; }
function setMicState(st) {
  const el = $("#mic-state");
  el.className = "mic-state" + (st === "ok" ? " ok" : st === "no" ? " no" : "");
  el.textContent = st === "ok" ? "микрофон OK" : st === "no" ? "заблокирован" : "проверка…";
}
function micHelpLinux() { return `<ol>
<li>Проверь, что микрофон не выключен в настройках звука системы (PipeWire / PulseAudio, например pavucontrol).</li>
${webkitLinux() ? '<li>Если звуком управляет PipeWire, нужен плагин GStreamer для него (Arch: <code>gst-plugin-pipewire</code>, Ubuntu: <code>gstreamer1.0-pipewire</code>) — см. «Звук» в «Звонки и звук».</li>' : ""}
<li>Закрой программы, которые могут держать микрофон (Discord, OBS).</li>
<li>Выбери микрофон заново в «Звонки и звук» и нажми «Запросить доступ».</li>
</ol>`; }
// Звук на Linux: WebKitGTK ищет микрофоны через GStreamer. Если звуком управляет
// PipeWire, а плагина GStreamer для него нет, список микрофонов пуст и getUserMedia
// падает с «Invalid constraint» (или «заблокирован», хотя запрета нет).
let linuxAudio = null;
const LINUX_AUDIO_SERVER = { pipewire: "PipeWire", pulseaudio: "PulseAudio", none: "не найдена" };
async function refreshLinuxAudio() {
  const box = $("#linux-audio");
  try { linuxAudio = await invoke("linux_audio_status"); }
  catch { linuxAudio = null; box?.classList.add("hidden"); return null; }
  if (!box) return linuxAudio;
  const a = linuxAudio;
  const via = !webkitLinux() ? "" : a.via === "pipewire" ? "микрофон через PipeWire" : a.via === "pulse" ? "микрофон через PulseAudio" + (a.server === "pipewire" ? " (pipewire-pulse)" : "") : "";
  let html = `<div class="muted">Звуковая система: <b>${esc(LINUX_AUDIO_SERVER[a.server] || a.server)}</b>${via ? " · " + esc(via) : ""}</div>`;
  if (webkitLinux() && a.missing?.length)
    html += `<div class="linux-audio-warn">${a.gst_base === false ? "Для звука нужны основные плагины GStreamer, пакет" : a.via ? "Для звука через PipeWire нужен пакет" : "SafeDrop не видит микрофон: нужен пакет"} <code>${esc(a.missing.join(" "))}</code>.</div>`;
  if (webkitLinux() && a.call_missing?.length)
    html += `<div class="linux-audio-warn">Для звонков и демонстрации экрана (WebRTC) нужен пакет <code>${esc(a.call_missing.join(" "))}</code>.</div>`;
  if (webkitLinux() && (a.missing?.length || a.call_missing?.length)) {
    html += (a.install ? `<div class="muted">Команда: <code>${esc(a.install)}</code></div>` : "")
      + `<div class="row">${a.can_install ? `<button id="btn-linux-audio-install">Установить</button>` : ""}`
      + (a.install ? `<button id="btn-linux-audio-copy">Скопировать команду</button>` : "") + `</div>`;
  }
  box.innerHTML = html;
  box.classList.remove("hidden");
  const ib = $("#btn-linux-audio-install");
  if (ib) ib.onclick = installLinuxAudio;
  const cb = $("#btn-linux-audio-copy");
  if (cb) cb.onclick = () => navigator.clipboard.writeText(a.install).then(() => toast("Команда скопирована")).catch(() => toast(a.install));
  return a;
}
async function installLinuxAudio() {
  if (!webkitLinux()) return;
  const need = (a) => [...(a?.missing || []), ...(a?.call_missing || [])];
  toast("Ставлю " + need(linuxAudio).join(" ") + " — система спросит пароль…");
  try {
    const a = await invoke("linux_audio_install");
    await refreshLinuxAudio();
    $("#help-modal")?.classList.add("hidden");
    if (need(a).length) return toast("Пакет так и не нашёлся: " + need(a).join(" "), true);
    showHelp("Плагины установлены", "<p>Закрой SafeDrop полностью (значок в трее → «Выйти») и запусти снова — после этого заработают микрофон и звонки.</p>");
  } catch (e) { toast("" + e, true); }
}
// Ошибка микрофона: запрет — окно с подсказкой, всё остальное (нет устройства,
// устройство пропало, занято) — короткое сообщение с причиной, а не «заблокирован».
async function micFailed(e) {
  const name = e?.name || "";
  if (webkitLinux()) {
    const a = await refreshLinuxAudio();
    if (a?.missing?.length) {
      const why = a.gst_base === false
        ? "В системе нет основных плагинов GStreamer: без них SafeDrop не может ни записывать, ни воспроизводить звук в звонках."
        : a.server === "pipewire"
        ? "Звуком в системе управляет PipeWire, а плагина GStreamer для него нет, поэтому SafeDrop не видит ни одного микрофона."
        : "В системе нет плагина GStreamer для PulseAudio, поэтому SafeDrop не видит ни одного микрофона.";
      return showHelp("SafeDrop не видит микрофон",
        `<p>${why}</p><p>Нужен пакет <code>${esc(a.missing.join(" "))}</code>.${a.install ? ` В терминале: <code>${esc(a.install)}</code>` : ""}</p><p>После установки перезапусти SafeDrop.</p>`,
        a.can_install ? "Установить" : null, a.can_install ? installLinuxAudio : null);
    }
  }
  // WebKit отвечает «Invalid constraint», когда система не отдала ни одного микрофона
  if (name === "NotFoundError" || (name === "OverconstrainedError" && !e?.constraint)) return toast("Микрофон не найден: проверь, что он подключён и включён в настройках звука системы", true);
  if (name !== "NotAllowedError" && name !== "SecurityError") return toast("Микрофон: " + (e?.message || e), true);
  if (hostOs !== "windows") return showHelp("Микрофон заблокирован", micHelpLinux());
  showHelp("Микрофон заблокирован", await micBlockedHelp(e), "<svg class='ic' viewBox='0 0 24 24'><path d='M20,11A8,8,0,0,0,5.64,6.64L4,8.29V4H8.29l1.59,1.59A10,10,0,0,1,22,13Z'/><path d='M4,13A8,8,0,0,0,18.36,17.36L20,15.71V20H15.71l-1.59-1.59A10,10,0,0,1,2,11Z'/></svg> Сбросить запрет (перезапуск)", async () => { toast("Перезапускаю для сброса…"); await invoke("fix_mic_blocked").catch((x) => toast("" + x, true)); });
}
// getUserMedia с запасными вариантами: сохранённый deviceId может устареть (в WebKit
// идентификаторы устройств меняются между запусками), а жёсткие пределы камеры —
// не совпасть с её режимами. Тогда WebKit отвечает OverconstrainedError
// «Invalid constraint», и без запасного варианта камера/микрофон не включались вовсе.
async function gumFallback(variants) {
  let err;
  for (const c of variants) {
    try { return await navigator.mediaDevices.getUserMedia(c); }
    catch (e) {
      err = e;
      if (e?.name === "NotAllowedError" || e?.name === "SecurityError") throw e; // запрет не обойти
    }
  }
  throw err;
}
const MIC_HELP = `<ol>
<li>Микрофон в SafeDrop <b>разрешён автоматически</b> — отдельного окна может вообще не быть, это нормально.</li>
<li>Нажми «Запросить доступ»: если всё хорошо — статус станет «микрофон OK».</li>
<li>Если пишет «заблокирован»: открой кнопкой «Настройки Windows» страницу микрофона и включи доступ + доступ классическим приложениям. Закрой программы, занявшие микрофон (Discord, Zoom, OBS).</li>
<li>Если раньше нажимал «Запретить» и запрет запомнился — жми красную кнопку ниже: приложение перезапустится и забудет старый запрет (контакты и настройки сохранятся).</li>
</ol>`;
// SafeDrop сам микрофон своему окну не запрещает: отказ пришёл от Windows или
// антивируса. Смотрим настройки Windows и называем выключенный переключатель.
const MIC_BLOCK_WHY = {
  policy: "Микрофон запретил администратор этого компьютера (групповая политика). Так бывает на рабочих и учебных ПК: снять запрет может только администратор.",
  device: "В Windows выключен «Доступ к микрофону» для всего компьютера. Параметры → Конфиденциальность и защита → Микрофон → включи верхний переключатель.",
  user: "В Windows выключено «Разрешить приложениям доступ к микрофону». Параметры → Конфиденциальность и защита → Микрофон → включи этот переключатель.",
  desktop: "В Windows выключено «Разрешить классическим приложениям доступ к микрофону». SafeDrop — классическое приложение, поэтому без этого переключателя микрофона не будет. Он внизу той же страницы.",
  app: "Windows запомнила запрет именно для SafeDrop. На странице микрофона внизу, в списке классических приложений, включи SafeDrop или Microsoft Edge WebView2.",
};
async function micBlockedHelp(e) {
  let found = null;
  try { found = await invoke("mic_privacy"); } catch {}
  const why = Array.isArray(found) ? found.map((k) => MIC_BLOCK_WHY[k]).filter(Boolean) : [];
  const parts = why.length
    ? why.map((s) => `<p>${esc(t(s))}</p>`)
    : Array.isArray(found)
      ? [`<p>${esc(t("Настройки Windows микрофон не запрещают. Скорее всего, его закрывает антивирус (защита микрофона и веб-камеры в Kaspersky, ESET, Avast и других): разреши там SafeDrop. Ещё проверь, не выключен ли микрофон кнопкой на гарнитуре или ноутбуке."))}</p>`,
         `<p>${esc(t("Если раньше в SafeDrop нажимали «Запретить», красная кнопка ниже сбросит этот запрет."))}</p>`]
      : [MIC_HELP];
  parts.push(`<p><button id="mic-open-win" type="button">${esc(t("Открыть настройки микрофона Windows"))}</button></p>`);
  if (e?.message) parts.push(`<p class="muted">${esc(t("Ответ системы:"))} ${esc(e.message)}</p>`);
  setTimeout(() => { const b = $("#mic-open-win"); if (b) b.onclick = () => invoke("open_mic_settings").catch((x) => toast("" + x, true)); });
  return parts.join("");
}
async function initDevices() {
  setMicState("…");
  try { const tmp = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => null); tmp?.getTracks().forEach((t) => t.stop()); } catch {}
  let devs = [];
  try { devs = await navigator.mediaDevices.enumerateDevices(); } catch { return; }
  const ms = $("#mic-select"), ss = $("#spk-select");
  ms.innerHTML = ""; ss.innerHTML = "";
  devs.filter((d) => d.kind === "audioinput").forEach((d, i) => { const o = document.createElement("option"); o.value = d.deviceId; o.textContent = d.label || `Микрофон ${i + 1}`; ms.appendChild(o); });
  devs.filter((d) => d.kind === "audiooutput").forEach((d, i) => { const o = document.createElement("option"); o.value = d.deviceId; o.textContent = d.label || `Динамики ${i + 1}`; ss.appendChild(o); });
  if (settings.mic_id) ms.value = settings.mic_id;
  if (settings.speaker_id) ss.value = settings.speaker_id;
  ms.onchange = async () => { settings.mic_id = ms.value; try { await invoke("save_settings", { settings }); } catch (e) { return toast("Не сохранилось: " + e, true); } toast("Микрофон сохранён"); if (localStream) await startMic().catch(() => {}); };
  ss.onchange = async () => {
    settings.speaker_id = ss.value; try { await invoke("save_settings", { settings }); } catch (e) { return toast("Не сохранилось: " + e, true); } toast("Динамики сохранены");
    try { await $("#remote-audio").setSinkId(ss.value); } catch {}
    try { if (ampCtx && typeof ampCtx.setSinkId === "function") await ampCtx.setSinkId(ss.value); } catch {}
  };
  try { if (settings.speaker_id) await $("#remote-audio").setSinkId(settings.speaker_id); } catch {}
  fillCameraSelect(devs);
  setMicState(ms.options.length ? "ok" : "no");
}
function fillCameraSelect(devs) {
  const cs = $("#cam-select"); if (!cs) return;
  const cams = devs.filter((d) => d.kind === "videoinput");
  const prev = settings?.camera_id || cs.value;
  cs.innerHTML = "";
  cams.forEach((d, i) => {
    const o = document.createElement("option");
    o.value = d.deviceId;
    o.textContent = d.label || `Камера ${i + 1}`;
    cs.appendChild(o);
  });
  if (!cams.length) {
    const o = document.createElement("option");
    o.value = ""; o.textContent = "Камера не найдена";
    cs.appendChild(o);
    cs.disabled = true;
  } else {
    cs.disabled = false;
    if (prev && cams.some((d) => d.deviceId === prev)) cs.value = prev;
    else settings.camera_id = cs.value;
  }
  cs.onchange = async () => {
    camFacing = ""; // выбрана конкретная камера — сторона (телефон) больше не главная
    settings.camera_id = cs.value;
    await invoke("save_settings", { settings }).catch(() => {});
    await switchCamera(cs.value);
    if (document.body.classList.contains("details-open")) previewCamera();
  };
}
async function refreshCameraList() {
  try {
    const devs = await navigator.mediaDevices.enumerateDevices();
    fillCameraSelect(devs);
  } catch {}
}
let camPreviewStream = null;
let camPreviewOwned = false;
let camPreviewGen = 0; // bumps on every start/stop; a late stream from an older start is dropped
function stopCameraPreview() {
  camPreviewGen++;
  if (camPreviewOwned) { try { camPreviewStream?.getTracks().forEach((t) => t.stop()); } catch {} }
  camPreviewStream = null;
  camPreviewOwned = false;
  const v = $("#cam-preview");
  if (v) v.srcObject = null;
}
// Телефон: какая камера — фронтальная (user) или основная (environment).
// Её выбирают по стороне, а не по id: так надёжнее на Android (mobile.js).
let camFacing = "";
async function cameraStream(width = 1280, height = 720, fps = 30, deviceId = "") {
  const base = { width: { max: width }, height: { max: height }, frameRate: { max: fps } };
  const soft = { width: { ideal: width }, height: { ideal: height }, frameRate: { ideal: fps } };
  if (camFacing && !deviceId) {
    return gumFallback([
      { video: { ...soft, facingMode: { exact: camFacing } }, audio: false },
      { video: { facingMode: camFacing }, audio: false },
    ]);
  }
  const id = deviceId || settings?.camera_id;
  return gumFallback([
    ...(id ? [{ video: { ...base, deviceId: { exact: id } }, audio: false }, { video: { ...soft, deviceId: { ideal: id } }, audio: false }] : []),
    { video: base, audio: false },
    { video: soft, audio: false },
    { video: true, audio: false },
  ]);
}
// камера включается только там, где видно её картинку: в разделе «Звонки»
function syncCameraPreview() {
  const want = document.body.classList.contains("details-open") && (isMobileUi() || setSection === "sec-call");
  if (!want) stopCameraPreview(); else if (!camPreviewStream) previewCamera();
}
async function previewCamera() {
  const v = $("#cam-preview"); if (!v) return;
  stopCameraPreview();
  const active = Object.values(myShares).find((s) => s.kind === "camera");
  if (active?.stream) {
    camPreviewStream = active.stream;
    camPreviewOwned = false;
    v.srcObject = camPreviewStream;
    v.play().catch(() => {});
    return;
  }
  const gen = camPreviewGen;
  try {
    const s = await cameraStream(640, 360, 30);
    if (gen !== camPreviewGen) { s.getTracks().forEach((t) => t.stop()); return; }
    camPreviewStream = s;
    camPreviewOwned = true;
    v.srcObject = camPreviewStream;
    v.play().catch(() => {});
    refreshCameraList();
  } catch (e) {
    v.srcObject = null;
    toast("Камера недоступна: " + (e?.message || e), true);
  }
}
async function switchCamera(deviceId) {
  const entry = Object.entries(myShares).find(([, s]) => s.kind === "camera");
  if (!entry) return;
  const [shareId, share] = entry;
  const old = share.stream.getVideoTracks()[0];
  // Телефон не открывает две камеры сразу: новая не открывалась, и запасной
  // вариант молча брал камеру по умолчанию (фронтальную). Сначала отпускаем
  // текущую (stop() не шлёт «ended», показ не закрывается)
  const phone = document.documentElement.classList.contains("mobile");
  if (phone && old) old.stop();
  let next;
  try { next = await cameraStream(1280, 720, 30, deviceId); }
  catch (e) {
    toast("Не удалось переключить камеру: " + (e?.message || e), true);
    if (!phone || !old) return;
    // вернуть ту, что была, чтобы звонок не остался без видео
    camFacing = camFacing === "environment" ? "user" : camFacing === "user" ? "environment" : "";
    try { next = await cameraStream(1280, 720, 30, deviceId); } catch { return; }
  }
  const track = next.getVideoTracks()[0];
  if (!track) { next.getTracks().forEach((t) => t.stop()); return; }
  for (const pc of Object.values(share.pcs)) {
    for (const sender of pc.getSenders()) {
      if (sender.track?.kind === "video") {
        try { await sender.replaceTrack(track); } catch {}
      }
    }
  }
  try { if (old) share.stream.removeTrack(old); } catch {}
  try { share.stream.addTrack(track); } catch {}
  if (old) { try { old.stop(); } catch {} }
  track.addEventListener("ended", () => stopShare(shareId));
  renderStages(); renderCallStage(); renderShareList();
  toast("Камера переключена");
}
// One start at a time: two overlapping starts each grabbed a microphone and the
// first one was never released.
let micChain = Promise.resolve();
function startMic() {
  const run = micChain.then(startMicNow, startMicNow);
  micChain = run.catch(() => {});
  return run;
}
// Ends the microphone capture when no call needs it any more.
function stopMic() {
  if (inVoice()) return;
  try { localStream?.getTracks().forEach((t) => t.stop()); } catch {}
  try { micDest?.stream?.getTracks().forEach((t) => t.stop()); } catch {}
  try { if (micCtx) micCtx.close(); } catch {}
  localStream = null;
  micCtx = micGain = micDest = gateNode = rnnoiseNode = rnnoiseWetGain = rnnoiseDryGain = micCompressor = null;
  micMonitorNode = null;
  gateGen++;
  stopMicMeter();
}
async function startMicNow() {
  const oldIds = new Set(micTracks().map((t) => t.id));
  try {
    if (localStream) localStream.getTracks().forEach((t) => t.stop());
    micMonitorNode = null;
    try { if (micCtx) micCtx.close(); } catch {}
    micCtx = micGain = micDest = gateNode = rnnoiseNode = rnnoiseWetGain = rnnoiseDryGain = micCompressor = null;
    const noiseEngine = settings.noise_filter || "rnnoise";
    const proc = {
      echoCancellation: { ideal: settings.echo_cancellation !== false },
      noiseSuppression: { ideal: noiseEngine === "webrtc" || (webkitLinux() && noiseEngine !== "off") }, // в WebKitGTK RNNoise в звонок не попадает (см. micTracks)
      autoGainControl: { ideal: settings.auto_gain_control !== false },
    };
    const id = settings.mic_id;
    localStream = await gumFallback([
      ...(id ? [{ audio: { ...proc, deviceId: { exact: id } } }, { audio: { ...proc, deviceId: { ideal: id } } }] : []),
      { audio: proc },
      { audio: true },
    ]);
    setMicState("ok");
    syncMicTrack();
    // Local audio chain: RNNoise (optional), level, and a soft expander gate.
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      try { micCtx = new AudioCtx({ sampleRate: 48000 }); } catch { micCtx = new AudioCtx(); }
      if (micCtx.state === "suspended") micCtx.resume().catch(() => {});
      const src = micCtx.createMediaStreamSource(localStream);
      micGain = micCtx.createGain();
      const hp = micCtx.createBiquadFilter();
      hp.type = "highpass";
      hp.frequency.value = 100;
      const lp = micCtx.createBiquadFilter();
      lp.type = "lowpass";
      lp.frequency.value = 7000;
      if (noiseEngine === "rnnoise") {
        try {
          if (micCtx.sampleRate !== 48000) throw new Error(`RNNoise requires 48 kHz (current ${micCtx.sampleRate})`);
          const { RNNoiseNode, rnnoise_loadAssets } = await import("./vendor/rnnoise/rnnoise.mjs");
          const workletUrl = new URL("./vendor/rnnoise/rnnoise.worklet.js", import.meta.url);
          const wasmUrl = new URL("./vendor/rnnoise/rnnoise.wasm", import.meta.url);
          const wasmResponse = await fetch(wasmUrl);
          if (!wasmResponse.ok) throw new Error(`RNNoise WASM: ${wasmResponse.status}`);
          const assets = await rnnoise_loadAssets({ scriptSrc: workletUrl, moduleSrc: await wasmResponse.arrayBuffer() });
          await RNNoiseNode.register(micCtx, assets);
          rnnoiseNode = new RNNoiseNode(micCtx);
          rnnoiseWetGain = micCtx.createGain();
          rnnoiseDryGain = micCtx.createGain();
          const strength = Math.min(100, Math.max(0, Number(settings.noise_strength ?? 100))) / 100;
          rnnoiseWetGain.gain.value = strength;
          rnnoiseDryGain.gain.value = 1 - strength;
          src.connect(rnnoiseNode); rnnoiseNode.connect(rnnoiseWetGain); rnnoiseWetGain.connect(hp);
          src.connect(rnnoiseDryGain); rnnoiseDryGain.connect(hp);
        } catch (e) {
          console.warn("RNNoise недоступен, переключаюсь на встроенный WebRTC", e);
          try { rnnoiseNode?.disconnect(); rnnoiseWetGain?.disconnect(); rnnoiseDryGain?.disconnect(); } catch {}
          rnnoiseNode = rnnoiseWetGain = rnnoiseDryGain = null;
          try { await Promise.all(localStream.getAudioTracks().map((track) => track.applyConstraints({ noiseSuppression: true }))); } catch {}
          toast("RNNoise не загрузился — включён встроенный шумодав WebRTC", true);
          src.connect(hp);
        }
      } else src.connect(hp);
      await micCtx.audioWorklet.addModule(new URL("./noise-gate-processor.js", import.meta.url));
      gateNode = new AudioWorkletNode(micCtx, "safedrop-noise-gate", {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
        processorOptions: { threshold: (settings.noise_gate ?? 12) / 3000, smooth: settings.noise_smooth ?? 50 },
      });
      micDest = micCtx.createMediaStreamDestination();
      micCompressor = micCtx.createDynamicsCompressor();
      micCompressor.threshold.value = -2;
      micCompressor.knee.value = 0;
      micCompressor.ratio.value = 12;
      micCompressor.attack.value = 0.003;
      micCompressor.release.value = 0.12;
      hp.connect(lp); lp.connect(gateNode); gateNode.connect(micGain);
      micGain.connect(micCompressor); micCompressor.connect(micDest);
    } catch (e) { console.warn("AudioWorklet шумодав недоступен, передаю исходный микрофон", e); micDest = null; gateNode = null; }
    applyMicVolume();
    gateMeter();
    const tracks = micTracks();
    // A live call already has a sender for the old mic: swap the track in place.
    // addTrack would need renegotiation, which never happens, so the other side
    // heard silence after changing the microphone mid-call.
    const swap = async (conn) => {
      const sender = conn.getSenders().find((s) => s.track && oldIds.has(s.track.id));
      if (sender && tracks[0]) { await sender.replaceTrack(tracks[0]); return; }
      tracks.forEach((t) => conn.addTrack(t, localStream));
    };
    if (pc) { try { await swap(pc); } catch {} }
    for (const ip of Object.keys(gpc)) { try { await swap(gpc[ip].pc); } catch {} }
    micMeter(micTrackStream());
    monWatch("me", (micDest?.stream) || localStream);
  } catch (e) {
    setMicState("no");
    throw e;
  }
}
let micCtx = null, micGain = null, micDest = null, gateNode = null, rnnoiseNode = null, rnnoiseWetGain = null, rnnoiseDryGain = null, micCompressor = null;
function micTracks() {
  // WebKitGTK (GStreamer) не умеет отправлять в WebRTC трек из WebAudio
  // (MediaStreamAudioDestinationNode): уходит пара пакетов, дальше тишина, и
  // собеседник не слышит. В WebKitGTK шлём сам микрофон — эхо- и шумоподавление
  // WebRTC (webrtcdsp) работают и на нём.
  if (webkitLinux() && localStream) return localStream.getAudioTracks();
  try {
    const live = micDest?.stream?.getAudioTracks().filter((t) => t.readyState === "live");
    if (live?.length) return live;
  } catch {}
  return localStream ? localStream.getAudioTracks() : [];
}
function micTrackStream() {
  if (webkitLinux() && localStream) return localStream; // в звонок идёт сам микрофон (см. micTracks)
  const processed = micDest?.stream;
  return processed?.getAudioTracks().some((t) => t.readyState === "live") ? processed : localStream;
}
function applyMicVolume() {
  const v = Math.min(300, Math.max(0, Number(settings.mic_volume ?? 100)));
  if (micGain) {
    try { micGain.gain.setTargetAtTime(v / 100, micCtx.currentTime, 0.03); } catch {}
  }
  const el = $("#mic-vol-v"); if (el) el.textContent = `${v}%`;
  const cp = $("#cp-micvol"); if (cp && document.activeElement !== cp) cp.value = v;
}
function peerVol(ip) {
  const m = settings.peer_volumes || {};
  return m[ip] != null ? m[ip] : 100;
}
function voiceElId(ip) { return "voice-" + String(ip).replace(/[^0-9a-z]/gi, ""); }
// усилитель 0..200%: гоняем элемент через GainNode (element.volume упирается в 100%)
let ampCtx = null;
const ampGains = {};
function ampEnsure() {
  if (!ampCtx) { try { ampCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
  if (ampCtx?.state === "suspended") ampCtx.resume().catch(() => {});
  if (ampCtx && settings?.speaker_id && typeof ampCtx.setSinkId === "function") {
    ampCtx.setSinkId(settings.speaker_id).catch(() => {});
  }
  return ampCtx;
}
function ampFor(key, stream, el) {
  try {
    const ctx = ampEnsure(); if (!ctx) return null;
    let rec = ampGains[key];
    if (!rec || rec.stream !== stream) {
      try { rec?.source?.disconnect(); } catch {}
      try { rec?.gain?.disconnect(); } catch {}
      const source = ctx.createMediaStreamSource(stream);
      const gain = ctx.createGain();
      source.connect(gain); gain.connect(ctx.destination);
      rec = ampGains[key] = { source, gain, stream, el };
    }
    rec.el = el;
    if (el) { el.muted = true; el.volume = 1; }
    return rec.gain;
  } catch { return null; }
}
function ampSet(key, pct) {
  const rec = ampGains[key];
  const value = Number.isFinite(Number(pct)) ? Math.max(0, Math.min(200, Number(pct))) : 0;
  const el = rec?.el || (key.startsWith("v:") ? document.getElementById(voiceElId(key.slice(2))) : null);
  if (!rec) {
    if (el) {
      try { el.muted = value === 0; el.volume = Math.min(1, value / 100); } catch {}
    }
    return;
  }
  if (el) { try { el.muted = true; el.volume = 1; } catch {} }
  try {
    const ctx = ampEnsure();
    const t = ctx?.currentTime || 0;
    rec.gain.gain.cancelScheduledValues(t);
    rec.gain.gain.setTargetAtTime(value / 100, t, 0.015);
    if (ctx?.state === "suspended") ctx.resume().catch(() => {});
  } catch {}
}
function ampDrop(key) {
  const rec = ampGains[key];
  if (rec) {
    try { rec.source.disconnect(); } catch {}
    try { rec.gain.disconnect(); } catch {}
    delete ampGains[key];
  }
}
function attachRemoteVoice(peerIp, stream) {
  if (!stream) stream = new MediaStream();
  let a = document.getElementById(voiceElId(peerIp));
  if (!a) {
    a = document.createElement("audio"); a.id = voiceElId(peerIp);
    a.autoplay = true; a.playsInline = true; a.muted = true;
    a.style.display = "none"; document.body.appendChild(a);
  }
  a.srcObject = stream;
  ampFor("v:" + peerIp, stream, a);
  ampSet("v:" + peerIp, deafened ? 0 : peerVol(peerIp));
  const resumePlayback = () => {
    const ctx = ampEnsure();
    if (ctx?.state === "suspended") ctx.resume().catch(() => {});
    a.play().catch((e) => console.warn("Не удалось запустить воспроизведение голоса", e));
  };
  a.onloadedmetadata = resumePlayback;
  resumePlayback();
  voiceEls[peerIp] = a;
  monWatch(peerIp, stream);
  return a;
}
function dropRemoteVoice(peerIp) {
  document.getElementById(voiceElId(peerIp))?.remove();
  delete voiceEls[peerIp];
  ampDrop("v:" + peerIp);
  monDrop(peerIp);
}
async function setPeerVol(ip, v) {
  v = Math.max(0, Math.min(200, v));
  settings.peer_volumes = settings.peer_volumes || {};
  settings.peer_volumes[ip] = v;
  ampSet("v:" + ip, (deafened || v === 0) ? 0 : v);
  renderCallPanel();
}
// Проверка микрофона вне звонка: через 15 с отпускаем его, чтобы погас значок микрофона Windows.
let micIdleTimer = null;
function armMicIdleStop() {
  clearTimeout(micIdleTimer);
  micIdleTimer = setTimeout(() => {
    micIdleTimer = null;
    if (inVoice() || callSetupPeer) return;
    if (micMonitorNode) return armMicIdleStop(); // слушает себя — ждём, пока выключит мониторинг
    stopMic();
  }, 15000);
}
async function requestMic() {
    try { await startMic(); if (!inVoice()) armMicIdleStop(); toast("Микрофон работает <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>"); }
    catch (e) { micFailed(e); }
}
let gateGen = 0;
function gateMeter() {
  try {
    if (!micCtx || !gateNode) return;
    const myGen = ++gateGen;
    const an = micCtx.createAnalyser(); an.fftSize = 256;
    gateNode.connect(an);
    const data = new Uint8Array(an.frequencyBinCount);
    const tick = () => {
      if (myGen !== gateGen || !micCtx || !gateNode) return;
      try {
        an.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const v = Math.min(100, Math.round((sum / data.length / 255) * 300));
        const el = document.getElementById("mic-level-out");
        if (el) el.style.width = v + "%";
        const st = document.getElementById("gate-state");
        if (st) {
          const open = v > 1;
          st.style.color = open ? "#3ddc84" : "#da373c";
          st.textContent = open ? "● открыт" : "● закрыт";
        }
      } catch {}
      requestAnimationFrame(tick);
    };
    tick();
  } catch {}
}
let meterCtx = null;
function stopMicMeter() {
  if (meterCtx) { try { meterCtx.close(); } catch {} meterCtx = null; }
  const el = $("#mic-level"); if (el) el.style.width = "0%";
}
function micMeter(stream) {
  stopMicMeter();
  try {
    const ctx = meterCtx = new (window.AudioContext || window.webkitAudioContext)();
    const an = ctx.createAnalyser(); an.fftSize = 256;
    ctx.createMediaStreamSource(stream).connect(an);
    const data = new Uint8Array(an.frequencyBinCount);
    const tick = () => {
      if (ctx !== meterCtx || stream.getTracks().every((t) => t.readyState === "ended")) return;
      an.getByteFrequencyData(data);
      const v = Math.min(100, Math.round((data.reduce((a, b) => a + b, 0) / data.length / 255) * 300));
      const el = $("#mic-level"); if (el) el.style.width = v + "%";
      requestAnimationFrame(tick);
    };
    tick();
  } catch {}
}
const RING_MELODIES = {
  default: [[880, 0, 300], [660, 350, 300]],
  classic: [[523, 0, 200], [659, 250, 200], [784, 500, 400]],
  soft: [[440, 0, 400], [554, 500, 400], [659, 1000, 600]],
  urgent: [[880, 0, 150], [880, 200, 150], [880, 400, 150], [1100, 600, 300]],
  vibrant: [[523, 0, 150], [659, 200, 150], [784, 400, 150], [1047, 600, 400], [784, 1050, 150], [1047, 1250, 300]],
};

function playRingMelody(name) {
  if (!settings?.sound) return;
  const notes = RING_MELODIES[name];
  if (!notes) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    for (const [freq, offset, dur] of notes) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sine";
      o.frequency.value = freq;
      const t = ctx.currentTime + offset / 1000;
      g.gain.setValueAtTime(0, t);
      g.gain.linearRampToValueAtTime(0.3, t + 0.02);
      g.gain.linearRampToValueAtTime(0, t + dur / 1000);
      o.connect(g); g.connect(ctx.destination);
      o.start(t); o.stop(t + dur / 1000 + 0.05);
    }
    setTimeout(() => ctx.close().catch(() => {}), 3000);
  } catch {}
}

// Стандартные звуки — короткие мягкие переливы синусом (без файлов):
// [частота, начало с, длительность с, громкость].
const SOFT_SOUNDS = {
  message: [[880, 0, 0.22, 0.16], [1318.5, 0.08, 0.34, 0.13]],
  file: [[784, 0, 0.18, 0.12], [987.8, 0.09, 0.18, 0.12], [1318.5, 0.18, 0.46, 0.14]],
  notify: [[1046.5, 0, 0.7, 0.13], [1568, 0, 0.5, 0.045], [1318.5, 0.16, 0.6, 0.08]],
  // кладёшь трубку
  end_soft: [[659.3, 0, 0.22, 0.14], [440, 0.12, 0.42, 0.13]],
  end_chime: [[880, 0, 0.2, 0.12], [659.3, 0.11, 0.22, 0.12], [523.3, 0.22, 0.5, 0.13]],
  end_drop: [[392, 0, 0.12, 0.17], [261.6, 0.07, 0.34, 0.15]],
  end_busy: [[425, 0, 0.2, 0.12], [425, 0.32, 0.2, 0.12], [425, 0.64, 0.2, 0.12]],
};
function playCallEndSound(name) {
  const m = name || settings?.call_end_melody || "soft";
  if (m !== "off") softChime("end_" + m);
}
function softChime(name) {
  if (!settings?.sound) return;
  const notes = SOFT_SOUNDS[name]; if (!notes) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    if (settings.speaker_id && ctx.setSinkId) ctx.setSinkId(settings.speaker_id).catch(() => {});
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 4500;
    lp.connect(ctx.destination);
    let end = 0;
    for (const [freq, at, dur, vol] of notes) {
      const t = ctx.currentTime + 0.03 + at;
      // основной тон и тихий обертон: звучит как маленький колокольчик, а не писк
      for (const [mul, k] of [[1, 1], [2, 0.16]]) {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine"; o.frequency.value = freq * mul;
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(vol * k, t + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g); g.connect(lp);
        o.start(t); o.stop(t + dur + 0.05);
      }
      end = Math.max(end, at + dur);
    }
    setTimeout(() => ctx.close().catch(() => {}), (end + 0.6) * 1000);
  } catch {}
}
function blip(freq = 880, ms = 120) {
  if (!settings?.sound) return;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.frequency.value = freq; o.connect(g); g.connect(ctx.destination);
    o.start(); setTimeout(() => { try { o.stop(); } catch {} ctx.close().catch(() => {}); }, ms);
  } catch {}
}
function playOneShot(path, fallback) {
  if (!path) { fallback?.(); return; }
  try {
    const a = new Audio(tauriFile(path));
    if (settings.speaker_id && a.setSinkId) a.setSinkId(settings.speaker_id).catch(() => {});
    // если файл виснет — не молчим, а играем запасной звук
    const to = setTimeout(() => { try { a.pause(); } catch {} fallback?.(); }, 6000);
    a.addEventListener("playing", () => clearTimeout(to));
    a.addEventListener("ended", () => clearTimeout(to));
    a.addEventListener("error", () => { clearTimeout(to); fallback?.(); });
    a.play().then(() => {}).catch(() => { clearTimeout(to); fallback?.(); });
  } catch { fallback?.(); }
}
function playMsgSound() {
  if (!settings?.sound) return;
  playOneShot(settings.message_sound, () => softChime("message"));
}
function playFileSound() {
  if (!settings?.sound) return;
  playOneShot(settings.file_sound, () => softChime("file"));
}
function playNotifySound() {
  if (!settings?.sound) return;
  playOneShot(settings.notify_sound, () => softChime("notify"));
}
function playCallJoinSound() {
  if (!settings?.sound) return;
  const melody = settings.call_join_melody || "classic";
  const fallback = () => playRingMelody(melody);
  if (settings.call_join_sound) playOneShot(settings.call_join_sound, fallback);
  else fallback();
}
function playCallLeaveSound() {
  if (!settings?.sound) return;
  const melody = settings.call_leave_melody || "default";
  const fallback = () => playRingMelody(melody);
  if (settings.call_leave_sound) playOneShot(settings.call_leave_sound, fallback);
  else fallback();
}
// разблокировка звука первым жестом (иначе браузер душит Audio без клика)
let audioUnlocked = false;
function unlockAudio() {
  if (audioUnlocked) return; audioUnlocked = true;
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    if (ampCtx?.state === "suspended") ampCtx.resume().catch(() => {});
    if (micCtx?.state === "suspended") micCtx.resume().catch(() => {});
  } catch {}
  for (const p of [settings?.message_sound, settings?.ringtone, settings?.file_sound, settings?.notify_sound, settings?.call_join_sound, settings?.call_leave_sound]) {
    if (!p) continue;
    try { const t = new Audio(tauriFile(p)); t.preload = "auto"; t.load(); } catch {}
  }
}
["pointerdown", "keydown"].forEach((ev) => window.addEventListener(ev, unlockAudio));
// проверка аудиофайла: реально ли браузер его прочитает
function checkAudioFile(path) {
  return new Promise((resolve) => {
    const a = new Audio();
    const to = setTimeout(() => resolve("таймаут загрузки (8с) — файл недоступен"), 8000);
    a.addEventListener("canplaythrough", () => { clearTimeout(to); resolve(null); });
    a.addEventListener("error", () => { clearTimeout(to); resolve("файл не читается браузером (кодек/путь)"); });
    try { a.src = tauriFile(path); a.load(); }
    catch (e) { clearTimeout(to); resolve(String(e)); }
  });
}
// пинг свёрнутому окну: мигание иконкой (звук и тост идут отдельно и всегда)
function pingHidden() {
  if (!document.hidden || isDemo) return;
  invoke("flash_window").catch(() => {});
}
// гудок: кастомная мелодия файлом или встроенные мелодии
let ringbackTimer = null, ringbackAudio = null;
let incomingRingTimer = null, incomingRingAudio = null;

function incomingRingtoneStop() {
  if (incomingRingTimer) { clearTimeout(incomingRingTimer); incomingRingTimer = null; }
  if (incomingRingAudio) { try { incomingRingAudio.pause(); incomingRingAudio.currentTime = 0; } catch {} incomingRingAudio = null; }
}

function incomingRingtoneStart() {
  ringbackStop();
  incomingRingtoneStop();
  if (!settings?.sound) return;
  // телефон: звонит сам Android (мелодия вызова и вибрация, CallNotifier.kt) —
  // звук страницы на Android ненадёжен и звонил бы вдвоём
  if (window.SdInsets) return;
  if (settings.ringtone) {
    try {
      const a = incomingRingAudio = new Audio(tauriFile(settings.ringtone));
      a.loop = true;
      const spk = settings.speaker_id;
      if (spk && a.setSinkId) a.setSinkId(spk).catch(() => {});
      a.play().catch(() => { if (incomingRingAudio === a) incomingRingtoneStartBuiltIn(); });
      return;
    } catch {}
  }
  incomingRingtoneStartBuiltIn();
}

function incomingRingtoneStartBuiltIn() {
  if (!settings?.sound) return;
  const melody = settings.incoming_ringtone_melody || "default";
  const notes = RING_MELODIES[melody] || RING_MELODIES.default;
  const duration = Math.max(...notes.map(([, offset, dur]) => offset + dur));
  const play = () => {
    playRingMelody(melody);
    incomingRingTimer = setTimeout(play, duration + 1100);
  };
  play();
}

function ringbackStart() {
  ringbackStop();
  if (!settings?.sound) return;
  if (settings?.ringback_file) {
    try {
      const a = ringbackAudio = new Audio(tauriFile(settings.ringback_file));
      a.loop = true;
      const spk = settings.speaker_id;
      if (spk && a.setSinkId) a.setSinkId(spk).catch(() => {});
      a.play().catch(() => { if (ringbackAudio === a) ringbackBeeps(); });
      return;
    } catch {}
  }
  const melody = settings?.ringback_melody || "default";
  if (melody !== "default" && RING_MELODIES[melody]) {
    const play = () => {
      playRingMelody(melody);
      ringbackTimer = setTimeout(play, 2500);
    };
    play();
    return;
  }
  const beep = () => {
    blip(440, 400);
    ringbackTimer = setTimeout(beep, 2000);
  };
  beep();
}

function ringbackBeeps() {
  if (!settings?.sound) return;
  const beep = () => {
    blip(440, 400);
    ringbackTimer = setTimeout(beep, 2000);
  };
  beep();
}

function ringbackStop() {
  if (ringbackTimer) { clearTimeout(ringbackTimer); ringbackTimer = null; }
  if (ringbackAudio) { try { ringbackAudio.pause(); } catch {} ringbackAudio = null; }
  incomingRingtoneStop();
}

// ---------- звонки в чате (локально, в call-history.json) ----------
let callRows = [];
const CALL_IC = '<svg class="ic" viewBox="0 0 24 24"><path d="M21,15v3.93a2,2,0,0,1-2.29,2A18,18,0,0,1,3.14,5.29,2,2,0,0,1,5.13,3H9a1,1,0,0,1,1,.89,10.74,10.74,0,0,0,1,3.78,1,1,0,0,1-.42,1.26l-.86.49a1,1,0,0,0-.33,1.46,14.08,14.08,0,0,0,3.69,3.69,1,1,0,0,0,1.46-.33l.49-.86A1,1,0,0,1,16.33,13a10.74,10.74,0,0,0,3.78,1A1,1,0,0,1,21,15Z"/></svg>';
const RING_FOR = 60000; // сколько звоним, прежде чем звонок станет пропущенным
function fmtCallDuration(sec) {
  const h = Math.floor(sec / 3600), m = Math.floor(sec / 60) % 60, s = String(sec % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
}
async function loadCallRows() {
  try { callRows = (await invoke("get_call_history")) || []; } catch { callRows = []; }
  callRows.sort((a, b) => a.startedAt - b.startedAt);
  syncChatCalls();
}
// как зовут контакт, коротко: «Саня начал звонок»
function callName(ip, fallback = "") {
  const p = ip === TOUR_IP ? tourPeer : peers.find((x) => x.ip === ip || x.ips?.includes(ip));
  if (!p) return fallback || showAddr(ip);
  return myAlias(p) || p.nickname || fallback || dispName(p);
}
function callStarter(r) {
  if (r.direction === "outgoing") return myNick();
  return r.group ? r.starter : callName(r.peer);
}
// записи о звонках этого чата; старые записи (до 0.3.51) — по адресу или имени группы
function callsFor(key) {
  if (!key) return [];
  const gid = key.startsWith("g:") ? key.slice(2) : "";
  if (gid) {
    const g = groups.find((x) => x.id === gid);
    return callRows.filter((r) => r.chat ? r.chat === key : r.group && !!g && r.peer === g.name);
  }
  const p = peers.find((x) => x.ip === key);
  const mine = (a) => a === key || !!p?.ips?.includes(a);
  return callRows.filter((r) => !r.group && (mine(r.chat) || mine(r.peer)));
}
// звонок этого чата, который идёт или звонит прямо сейчас
function liveCallRow(key) {
  if (!key) return null;
  const gid = key.startsWith("g:") ? key.slice(2) : "";
  const row = (o) => ({ id: "live", live: true, group: !!gid, peer: key, ...o });
  if (gid ? groupCall?.id === gid : currentCall === key) {
    return row({ startedAt: activeCallStartedAt || Date.now(), direction: activeCallDirection, starter: groupCall?.starter || "", status: activeCallAnsweredAt ? "live" : "calling" });
  }
  if (pendingOffer && (gid ? pendingOffer.group?.id === gid : !pendingOffer.group && groupPeerIp(pendingOffer.ip) === key)) {
    return row({ startedAt: pendingOffer.at, direction: "incoming", starter: pendingOffer.from || "", status: "ringing" });
  }
  const live = gid && liveGroupCall(gid);
  if (!live) return null;
  return row({ startedAt: live.since, direction: live.initiator && isMyAddr(live.initiator) ? "outgoing" : "incoming", starter: live.starter || starterName(live.initiator), status: "live" });
}
function starterName(initiator) {
  if (!initiator) return "";
  if (isMyAddr(initiator)) return myNick();
  return peers.some((x) => x.ip === initiator || x.ips?.includes(initiator)) ? callName(initiator) : "";
}
const CALL_STATES = {
  completed: "завершён", missed: "пропущенный", declined: "отклонён", unanswered: "нет ответа",
  live: "идёт сейчас", calling: "звоним…", ringing: "звонит…",
};
// обычная строка в ленте: «Саня начал звонок · завершён · 5:12  16:32»
function callRowHTML(r) {
  const who = callStarter(r);
  const dur = r.status === "completed" ? `<span data-no-i18n> · ${fmtCallDuration(r.durationSecs)}</span>` : "";
  return `<span class="call-ic">${CALL_IC}</span><div>${who ? `<b data-no-i18n>${esc(who)}</b> <span>начал звонок</span>` : "<span>Звонок</span>"}`
    + ` · <span class="call-st">${CALL_STATES[r.status] || CALL_STATES.completed}</span>${dur}<time>${esc(msgTime({ sent_at: r.startedAt }))}</time></div>`;
}
function callRowsHere(key) {
  const live = liveCallRow(key);
  return live ? [...callsFor(key), live].sort((a, b) => a.startedAt - b.startedAt) : callsFor(key);
}
function buildCallRow(r, old) {
  const d = old || document.createElement("div");
  const bad = ["missed", "declined", "unanswered"].includes(r.status);
  d.className = "callrow " + (bad ? "bad" : "ok") + (r.live ? " now" : "");
  d.dataset.cid = r.id;
  d.title = new Date(r.startedAt).toLocaleString();
  setUiHtml(d, callRowHTML(r));
  return d;
}
// перерисовать чат, если изменились звонки в нём
let chatCallsSignature = "";
function chatCallsSig(key) {
  return JSON.stringify([key, callRowsHere(key).map((r) => [r.id, r.status, r.live ? 0 : r.startedAt, callStarter(r)])]);
}
function syncChatCalls() {
  if (renderedKey === curKey() && chatCallsSig(renderedKey) !== chatCallsSignature) renderChat();
}
// durationFrom — когда собеседник ответил: гудки в длительность не входят
function saveCallRecord({ direction, peer, chat = peer, group = false, status = "completed", startedAt = Date.now(), durationFrom = startedAt, participants = [], starter = "" }) {
  const durationSecs = status === "completed" ? Math.max(0, Math.floor((Date.now() - durationFrom) / 1000)) : 0;
  const record = { id: crypto.randomUUID(), startedAt, durationSecs, direction, status, peer, chat, group, participants, starter };
  callRows.push(record);
  invoke("add_call_record", { record }).catch((e) => console.warn("call history", e));
  setTimeout(syncChatCalls, 0); // когда состояние звонка уже обновлено
}
async function dropCallRows(key) {
  const ids = callsFor(key).map((r) => r.id);
  if (!ids.length) return;
  callRows = callRows.filter((r) => !ids.includes(r.id));
  await invoke("delete_call_records", { ids }).catch((e) => console.warn("call history", e));
}
// Входящий звонок закончился, а трубку не взяли: сбросил звонящий, прошла
// минута или отклонили сами. hang — послать отбой звонящему.
async function closePendingOffer(status, hang) {
  const o = pendingOffer; if (!o) return;
  pendingOffer = null;
  $("#call-modal").classList.add("hidden"); ringbackStop();
  const chat = o.group ? `g:${o.group.id}` : groupPeerIp(o.ip);
  if (o.group && hang && !groupCallLive[o.group.id]) {
    // звонок группы идёт без нас: видно, кто в нём, и можно войти
    groupCallLive[o.group.id] = { notified: true, since: o.at, starter: o.from, session: o.group.session || "", name: o.group.name || "", initiator: o.group.initiator || o.ip, by: { [o.ip]: { members: [o.ip], at: Date.now() } } };
  }
  saveCallRecord({ direction: "incoming", peer: o.group ? (o.group.name || o.group.id) : chat, chat, group: !!o.group, status, startedAt: o.at, starter: o.from });
  if (status === "missed") noteMissedCall(chat, callName(o.ip, o.from), o.group?.name);
  renderGroups(); renderConv();
  if (hang) await invoke("sig_send", { peerIp: o.ip, payload: { kind: "call-hangup", from: myNick() } }).catch(() => {});
}
function noteMissedCall(chat, who, group) {
  const away = document.hidden || !document.hasFocus();
  const where = group ? `${who} · ${group}` : who;
  if (chat !== curKey()) { unread[chat] = (unread[chat] || 0) + 1; renderContacts(); renderGroups(); }
  toast(`${t("Пропущенный звонок")}: ${where}`);
  playNotifySound(); pingHidden();
  if (away) invoke("notify_missed_call", { title: t("Пропущенный звонок"), body: where }).catch(() => {});
}
// звонили, пока мы говорили с другим
function missedWhileBusy(ip, from, group) {
  const chat = group ? `g:${group.id}` : groupPeerIp(ip);
  saveCallRecord({ direction: "incoming", peer: group ? (group.name || group.id) : chat, chat, group: !!group, status: "missed", starter: from || "" });
  noteMissedCall(chat, callName(ip, from), group?.name);
}
// Минута без ответа: входящий становится пропущенным, исходящий — «нет ответа»,
// а не взявшие трубку пропадают из группового звонка.
function sweepRinging() {
  const now = Date.now();
  if (pendingOffer && now - pendingOffer.at >= RING_FOR) void closePendingOffer("missed", true);
  if (currentCall && activeCallDirection === "outgoing" && callRingAt && !activeCallAnsweredAt && now - callRingAt >= (callReturning ? 20000 : RING_FOR)) {
    toast(callReturning ? t("Вернуться в звонок не вышло") : `${callName(currentCall)} ${t("не отвечает")}`);
    playCallLeaveSound(); hangup();
  }
  const call = groupCall;
  if (!call) return;
  const silent = Object.keys(gpc).filter((ip) => {
    const g = gpc[ip];
    return g.pc && !g.pc.remoteDescription && g.ringAt && now - g.ringAt >= RING_FOR && !call.heard?.has(ip);
  });
  for (const ip of silent) {
    // у того, кому ещё звоним, окно звонка закроется и появится «пропущенный»
    if (isMyAddr(call.initiator) && !gpc[ip].mesh) invoke("sig_send", { peerIp: ip, payload: { kind: "call-hangup", from: myNick() } }).catch(() => {});
    dropGroupMember(ip);
  }
  if (silent.length && !Object.keys(gpc).length) { toast("Никто не ответил", true); endGroupCall(true); }
}
setInterval(sweepRinging, 2000);
// участник вышел или не взял трубку — больше не показываем его в звонке
function dropGroupMember(ip) {
  try { gpc[ip]?.pc.close(); } catch {}
  delete gpc[ip]; dropRemoteVoice(ip);
  void closeScreensForPeer(ip); // ушёл из звонка — и его показ, и наш показ ему закрываются
  if (!groupCall) return;
  groupCall.members = groupCall.members.filter((m) => m !== ip);
  groupCall.heard?.delete(ip);
  renderCallPanel(); renderCallStage(); scheduleGroupCallState();
}

// ---------- WebRTC calls ----------
let pc = null, currentCall = null, callTimer = null, callSec = 0, pendingOffer = null, callSetupPeer = null;
let activeCallStartedAt = 0, activeCallDirection = "outgoing", activeCallAnsweredAt = 0;
let callRingAt = 0, callDeclined = false; // когда пошли гудки; собеседник отклонил
let iceOutBuf = [], iceInBuf = []; // кандидаты, пришедшие раньше готовности
// ICE-кандидаты, пришедшие раньше, чем есть кому их отдать: звонок ещё звенит
// или кандидат обогнал само предложение (через сервер кадры идут разными
// каналами). Без них TURN не пустит пакеты собеседника: напрямую соединение
// находилось и по встречным проверкам, через сервер — нет. Ждут до минуты.
// показ остановили, пока он ждал разрешения: открывать его уже незачем
// (ключ — вместе с адресом: share_id видят все зрители, и чужой показ отметить нельзя)
const endedShares = new Set();
function noteEndedShare(ip, id) {
  endedShares.add(`${ip}|${id}`);
  if (endedShares.size > 64) endedShares.delete(endedShares.values().next().value);
}
const earlyIce = {};
function earlyIcePush(key, cand) {
  const now = Date.now();
  for (const k of Object.keys(earlyIce)) if (now - earlyIce[k].at > 180000) delete earlyIce[k];
  if (!earlyIce[key] && Object.keys(earlyIce).length >= 32) return;
  const e = earlyIce[key] || (earlyIce[key] = { at: now, list: [] });
  if (e.list.length < 64) e.list.push(cand);
}
function takeEarlyIce(key) {
  const e = earlyIce[key];
  delete earlyIce[key];
  return e && Date.now() - e.at <= 180000 ? e.list : [];
}
function sendIce(peerIp, cand) {
  invoke("sig_send", { peerIp, payload: { kind: "ice", from: profile.nickname || settings.device_name, candidate: JSON.stringify(cand) } }).catch(() => {});
}
function flushOutIce(peerIp) {
  iceOutBuf = iceOutBuf.filter((x) => {
    if (x.peerIp === peerIp) { sendIce(peerIp, x.cand); return false; }
    return true;
  });
}
async function flushInIce() {
  if (!pc || !pc.remoteDescription) return;
  const rest = [];
  for (const c of iceInBuf) {
    try { await pc.addIceCandidate(JSON.parse(c)); } catch { rest.push(c); }
  }
  iceInBuf = rest;
}
// ---------- возврат в оборвавшийся звонок (один на один) ----------
// Собеседник вылетел или пропала связь: звонок не завершаем, а минуту держим и
// раз в 3 с говорим ему об этом (`call-wait`). Если SafeDrop у него запущен
// заново, он видит «Вернуться в звонок»; если звонок у него ещё открыт —
// соединение восстанавливается само. Отбой завершает звонок сразу, как обычно.
const CALL_HOLD = 60000;
let callId = "", callLinked = false; // номер звонка; голос уже соединялся
let callLead = false, callOfferAt = 0; // пересоединяет один из двоих — кто звонил или вернулся
let callReturning = false; // вернулись после вылета, ждём ответа
let callLost = null; // { at, until, timer }
let recentIce = []; // кандидаты могут обогнать сам кадр возврата
let returnOffer = null; // нас ждут в звонке: { ip, call, until, seen }
const endedCalls = new Set();
function noteEndedCall(id) {
  if (!id) return;
  endedCalls.add(id);
  if (endedCalls.size > 64) endedCalls.delete(endedCalls.values().next().value);
}
function sendHangup(ip) {
  return invoke("sig_send", { peerIp: ip, payload: { kind: "call-hangup", from: myNick() } }).catch(() => {});
}
function sendCallWait(ip, left) {
  invoke("sig_send", { peerIp: ip, payload: { kind: "call-wait", from: myNick(), call: callId, left } }).catch(() => {});
}
function holdCall() {
  if (!currentCall || callLost || !activeCallAnsweredAt) return;
  const now = Date.now();
  callLost = { at: now, until: now + CALL_HOLD, timer: setInterval(holdTick, 3000) };
  playCallLeaveSound();
  toast(`${esc(callName(currentCall))}: ${t("связь пропала, ждём минуту")}`);
  renderCallStage();
  holdTick();
}
function holdTick() {
  if (!callLost || !currentCall) return;
  if (pc?.connectionState === "connected") return releaseCall();
  const left = callLost.until - Date.now();
  if (left <= 0) {
    toast(`${esc(callName(currentCall))}: ${t("связь не вернулась, звонок завершён")}`);
    playCallLeaveSound(); hangup();
    return;
  }
  if (callId) sendCallWait(currentCall, Math.ceil(left / 1000));
}
function releaseCall() {
  if (!callLost) return;
  clearInterval(callLost.timer); callLost = null;
  renderCallStage();
}
function heldLabel(ip) { return callLost && currentCall === ip ? t("связь пропала, ждём") : ""; }
function rebuildPC(ip) {
  const old = pc; pc = null;
  if (old) { old.onconnectionstatechange = old.onicecandidate = old.ontrack = null; try { old.close(); } catch {} }
  dropRemoteVoice(ip); void closeScreensForPeer(ip);
  iceInBuf = [];
  return ensurePC(ip);
}
async function sendResume(ip) {
  const c = pc;
  callOfferAt = Date.now();
  const offer = localDesc(await c.createOffer());
  if (pc !== c) return;
  await c.setLocalDescription(offer);
  await invoke("sig_send", { peerIp: ip, payload: { kind: "call-resume", from: myNick(), sdp: JSON.stringify(offer), call: callId } });
}
async function answerResume(ip, sdp) {
  const c = rebuildPC(ip);
  callLead = false;
  try {
    await c.setRemoteDescription(linuxVoiceOffer(remoteDesc(sdp)));
    // чужие (от прошлого соединения) кандидаты браузер отклонит сам
    for (const x of recentIce) { try { await c.addIceCandidate(JSON.parse(x)); } catch {} }
    if (pc !== c) return;
    await flushInIce();
    const ans = localDesc(await c.createAnswer());
    await c.setLocalDescription(ans);
    if (pc !== c) return;
    await invoke("sig_send", { peerIp: ip, payload: { kind: "call-answer", from: myNick(), sdp: JSON.stringify(ans) } });
  } catch (e) { console.warn("call resume", e); }
}
function onCallWait({ ip, call, left }) {
  if (!ip || !call) return;
  if (currentCall === ip && callId === call) {
    // звонок открыт у обоих, пропало только соединение
    if (callLead) {
      if (Date.now() - callOfferAt > 10000 && activeCallAnsweredAt) { rebuildPC(ip); sendResume(ip).catch((e) => console.warn("call resume", e)); }
    } else if (!callLost) sendCallWait(ip, Math.ceil(CALL_HOLD / 1000));
    return;
  }
  if (endedCalls.has(call)) { sendHangup(ip); return; } // сами положили трубку, отбой не дошёл
  if (inVoice() || pendingOffer || callSetupPeer || !(left > 0)) return;
  const fresh = returnOffer?.call !== call;
  returnOffer = { ip, call, until: Date.now() + left * 1000, seen: Date.now() };
  if (!fresh) return;
  $("#rc-text").textContent = `${callName(ip)} ${t("ещё в звонке")}`;
  $("#return-modal").classList.remove("hidden");
  returnTick(); playNotifySound(); pingHidden();
}
function hideReturn() { returnOffer = null; $("#return-modal").classList.add("hidden"); }
function returnTick() {
  if (!returnOffer) return;
  const left = Math.ceil((returnOffer.until - Date.now()) / 1000);
  if (left <= 0 || Date.now() - returnOffer.seen > 15000 || inVoice() || pendingOffer || callSetupPeer) return hideReturn();
  $("#rc-left").textContent = `${t("Осталось секунд")}: ${left}`;
}
setInterval(returnTick, 1000);
async function returnToCall() {
  const r = returnOffer; hideReturn();
  if (!r || currentCall || groupCall || pendingOffer || callSetupPeer || noRtc()) return;
  const ip = r.ip;
  callSetupPeer = ip;
  try { await startMic(); } catch (e) { callSetupPeer = null; micFailed(e); return; }
  activeCallStartedAt = Date.now(); activeCallDirection = "outgoing"; activeCallAnsweredAt = 0;
  callId = r.call; callLead = callReturning = true; callLinked = false;
  try {
    ensurePC(ip);
    showCallUI(ip);
    if (selectedIp !== ip) await selectPeer(ip);
    await sendResume(ip);
  } catch (e) { toast(t("Вернуться в звонок не вышло"), true); console.warn("call return", e); if (currentCall) hangup(); }
  finally { callSetupPeer = null; }
}
$("#rc-return").onclick = returnToCall;
$("#rc-end").onclick = () => {
  const r = returnOffer; hideReturn();
  if (r) { noteEndedCall(r.call); sendHangup(r.ip); }
};
function ensurePC(peerIp) {
  if (pc) return pc;
  pc = new RTCPeerConnection(rtcConfig(peerIp));
  pc.onicecandidate = (e) => {
    if (!e.candidate) return;
    if (currentCall === peerIp) sendIce(peerIp, e.candidate);
    else iceOutBuf.push({ peerIp, cand: e.candidate }); // уйдут при showCallUI
  };
  pc.ontrack = (e) => { attachRemoteVoice(peerIp, e.streams?.[0] || new MediaStream([e.track])); };
  const own = pc;
  pc.onconnectionstatechange = () => {
    if (pc !== own) return;
    const st = own.connectionState;
    if (st === "connected") { callLinked = true; callReturning = false; releaseCall(); }
    if (st === "disconnected") setTimeout(() => { if (pc === own && own.connectionState !== "connected") holdCall(); }, 4000);
    if (st === "failed" && callLinked) holdCall();
    else if (st === "failed") toast(srvIce.mode === "server" ? "Звонок через сервер не соединился — проверь, открыты ли на сервере UDP-порты TURN" : "Прямое соединение не установилось — проверь Radmin и firewall", true);
    if (st === "connected") { toast("Голосовое соединение установлено <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>"); }
  };
  const audioStream = micTrackStream();
  micTracks().forEach((t) => { try { pc.addTrack(t, audioStream); } catch {} });
  return pc;
}
function showCallUI(peerIp) {
  currentCall = peerIp;
  callRingAt = Date.now(); callDeclined = false;
  callScreenOpen = true;
  bindSharesToCall(screenCallId(), [peerIp]);
  flushOutIce(peerIp); // отправить накопившиеся кандидаты
  ringbackStop();
  startCallTimer(); renderConv(); renderCallPanel(); renderCallStage(); updateVoiceBar(); updateBusy();
}
function hideCallUI() {
  const endedPeer = currentCall;
  if (endedPeer && activeCallStartedAt) {
    // исходящий без ответа — «без ответа», а не состоявшийся звонок
    const status = activeCallAnsweredAt ? "completed" : callDeclined ? "declined" : "unanswered";
    if (callLost && activeCallAnsweredAt) activeCallAnsweredAt += Date.now() - callLost.at; // ожидание — не разговор
    saveCallRecord({ direction: activeCallDirection, peer: endedPeer, status, startedAt: activeCallStartedAt, durationFrom: activeCallAnsweredAt });
    activeCallStartedAt = activeCallAnsweredAt = 0;
  }
  if (endedPeer) {
    dropRemoteVoice(endedPeer);
    void closeScreensForPeer(endedPeer);
  }
  if (callLost) clearInterval(callLost.timer);
  noteEndedCall(callId);
  callLost = null; callId = ""; callLinked = callLead = callReturning = false; recentIce = [];
  currentCall = null; clearInterval(callTimer); ringbackStop(); ringbackStop();
  try { wtEndCall(); } catch (e) { console.error("watch end", e); }
  iceOutBuf = []; iceInBuf = [];
  $("#call-panel").classList.add("hidden");
  monDrop("me");
  if (pc) { try { pc.close(); } catch {} pc = null; }
  const a = $("#remote-audio"); if (a) a.srcObject = null;
  stopMic();
  updateVoiceBar(); renderConv(); renderCallPanel(); renderCallStage(); updateBusy();
}
// max-bundle: весь звонок одним транспортом. WebKitGTK (GStreamer webrtcbin) не умеет
// политику balanced по умолчанию и без этого не соединяется; Chromium/WebView2 — умеет.
// SDP собеседника. WebKitGTK (Linux) объявляет расширение RTP «MID», но в видео
// пишет его не так, как договорились, и строк a=ssrc не даёт. Chromium (WebView2),
// увидев MID в договорённости, перестаёт узнавать пакеты по типу полезной нагрузки
// и выбрасывает всё видео с Linux: камера и экран были чёрными. Если секция одна,
// собеседник собирается слать, а a=ssrc нет (так делает только WebKit), убираем
// MID — Chromium узнаёт поток по PT. Обычный SDP Chromium содержит a=ssrc, так что
// звонки Windows ↔ Windows это не задевает. Нужно для Linux-версий до этой правки.
// Electron тоже принимает видео от старого WebKitGTK, поэтому использует тот же обход.
function remoteDesc(raw) {
  const desc = typeof raw === "string" ? JSON.parse(raw) : raw;
  try {
    if ((hostOs !== "windows" && !isElectron) || typeof desc?.sdp !== "string") return desc;
    const lines = desc.sdp.split(/\r?\n/);
    if (lines.filter((l) => l.startsWith("m=")).length !== 1) return desc;
    if (lines.some((l) => /^a=(ssrc|ssrc-group|rid|simulcast):/.test(l))) return desc;
    if (!lines.some((l) => /^a=(sendrecv|sendonly)$/.test(l))) return desc;
    const mid = /^a=extmap:\d+(\/\w+)?[ \t]+urn:ietf:params:rtp-hdrext:sdes:mid\b/;
    const kept = lines.filter((l) => !mid.test(l));
    return kept.length === lines.length ? desc : { type: desc.type, sdp: kept.join("\r\n") };
  } catch { return desc; }
}
// Своё SDP. На Linux (WebKitGTK) сразу не договариваемся о MID: тогда WebKit его
// не пишет, а любой Chromium — и старые версии SafeDrop на Windows — узнаёт поток
// по типу кодека (см. remoteDesc).
const MID_EXTMAP = /^a=extmap:\d+(\/\w+)?[ \t]+urn:ietf:params:rtp-hdrext:sdes:mid\b/;
function localDesc(desc) {
  try {
    if (!webkitLinux() || typeof desc?.sdp !== "string") return desc;
    const lines = desc.sdp.split(/\r?\n/);
    const first = lines.findIndex((l) => l.startsWith("m="));
    // только одна отправляющая секция: в recvonly-ответе и в нескольких секциях MID нужен
    if (first < 0 || lines.slice(first + 1).some((l) => l.startsWith("m="))) return desc;
    const media = lines.slice(first);
    if (!/^m=(audio|video) [1-9]\d* UDP\/TLS\/RTP\/SAVPF /.test(media[0])
      || !media.some((l) => /^a=(sendrecv|sendonly)$/.test(l))
      || media.some((l) => /^a=(rid|simulcast):/.test(l))) return desc;
    const kept = lines.filter((l) => !MID_EXTMAP.test(l));
    return kept.length === lines.length ? desc : { type: desc.type, sdp: kept.join("\r\n") };
  } catch { return desc; }
}
// Голосовой offer от Chromium для Linux. WebKitGTK сверяет a=msid чужой секции со
// своим треком, не находит совпадения и строит ответ из своих кодеков: Opus у него
// PT 96, у Chromium 111 — не пересекаются, и звонок с Windows шёл в G722. Если тот
// же msid записан ещё и в a=ssrc, строку a=msid секции убираем: WebKit берёт поток
// по виду (audio) и кодеки — из предложения. Номера PT, ssrc, mid не трогаем.
function linuxVoiceOffer(desc) {
  try {
    if (!webkitLinux() || desc?.type !== "offer" || typeof desc.sdp !== "string") return desc;
    const lines = desc.sdp.split(/\r?\n/);
    const first = lines.findIndex((l) => l.startsWith("m="));
    if (first < 0 || lines.slice(first + 1).some((l) => l.startsWith("m="))) return desc;
    const media = lines.slice(first);
    const audio = /^m=audio [1-9]\d* UDP\/TLS\/RTP\/SAVPF ([\d ]+)$/.exec(media[0]);
    if (!audio || !media.includes("a=sendrecv")) return desc;
    const opus = media.map((l) => /^a=rtpmap:(\d+) opus\/48000\/2$/i.exec(l)).find((m) => m && audio[1].split(" ").includes(m[1]));
    if (!opus) return desc;
    const msid = media.filter((l) => l.startsWith("a=msid:"));
    if (msid.length !== 1 || !/^a=msid:\S+ \S+$/.test(msid[0])) return desc;
    const dup = media.some((l) => /^a=ssrc:\d+ /.test(l) && l.slice(l.indexOf(" ") + 1) === msid[0].slice(2));
    if (!dup) return desc;
    return { type: desc.type, sdp: lines.filter((l, i) => i < first || l !== msid[0]).join("\r\n") };
  } catch { return desc; }
}
// Друг доступен через сервер: у него есть адрес sd- и он сейчас подключён к серверу.
function peerOnServer(ip) {
  const p = peers.find((x) => x.ip === ip || x.ips?.includes(ip));
  const ids = new Set((srv.peers || []).map((x) => "sd-" + x.id));
  return peerAddrs(p || { ip }).some((a) => ids.has(a));
}
function rtcConfig(peerIp) {
  const stun = settings?.stun_enabled ? [{ urls: "stun:stun.l.google.com:19302" }] : [];
  // сервер на связи: звоним через его TURN (relay). Друг без сервера (Radmin/LAN)
  // TURN не увидит — с ним ищем и прямые пути, TURN остаётся запасным.
  if (srvIce.mode === "server") {
    const turn = srvIce.urls ? [{ urls: srvIce.urls, username: srvIce.username, credential: srvIce.credential }] : [];
    if (peerIp && !peerOnServer(peerIp)) return { iceServers: [...turn, ...stun], bundlePolicy: "max-bundle" };
    if (turn.length) return { iceServers: turn, iceTransportPolicy: "relay", bundlePolicy: "max-bundle" };
    return { iceServers: [], bundlePolicy: "max-bundle" };
  }
  return { iceServers: stun, bundlePolicy: "max-bundle" };
}

// ---------- режим «через сервер» (вкладка «Сервер») ----------
let srv = { mode: "p2p", state: "off", peers: [] };
let srvIce = { mode: "p2p" };
function srvShort(id) { return String(id || "").slice(0, 8); }
function fpGroups(fp) { return (String(fp || "").match(/.{1,4}/g) || []).join(" "); }
async function refreshSrvIce() { try { srvIce = (await invoke("server_ice")) || { mode: "p2p" }; } catch { srvIce = { mode: "p2p" }; } }
let myActivity = { kind: "", name: "", icon: "" }; // во что играю — присылает Rust (activity.rs)
let myAddrLine = "…";
// под моим ником: то же, что видят друзья; нет игры — мой адрес
function renderMyStatus() {
  const a = gameHidden(myActivity.name) ? null : activityOf({ online: true, activity: myActivity });
  $("#me-ip").classList.toggle("is-game", !!a);
  $("#me-ip").title = a ? `${t("Нажми, чтобы выбрать, какие игры видят друзья")}\n${[a.name, playTime(a), myAddrLine].filter(Boolean).join(" · ")}` : myAddrLine;
  setUiHtml($("#me-ip"), a ? activityLineHTML(a) : esc(myAddrLine));
}
$("#me-ip").onclick = () => {
  if (!$("#me-ip").classList.contains("is-game")) return;
  openSettingsAt("sec-profile");
  $("#game-privacy").scrollIntoView({ block: "center" });
};
// ---------- какие игры и программы видят друзья ----------
// Скрытые названия — в настройках (hidden_games): их не отдаёт уже Rust.
// Здесь помним, что запускалось, чтобы было из чего выбирать.
const GAMES_STORE = "sd-games", GAMES_MAX = 40;
let runningGames = [];
function seenGames() {
  try { const list = JSON.parse(localStorage.getItem(GAMES_STORE) || "[]"); return Array.isArray(list) ? list.filter((g) => g?.name) : []; } catch { return []; }
}
function rememberGames(list) {
  const fresh = list.filter((g) => g?.name).map((g) => ({ name: g.name, icon: g.icon || "" }));
  if (!fresh.length) return;
  const names = new Set(fresh.map((g) => g.name.toLowerCase()));
  const all = [...fresh, ...seenGames().filter((g) => !names.has(g.name.toLowerCase()))].slice(0, GAMES_MAX);
  try { localStorage.setItem(GAMES_STORE, JSON.stringify(all)); } catch {}
}
function gameHidden(name) {
  const n = String(name || "").toLowerCase();
  return !!n && (settings?.hidden_games || []).some((h) => h.toLowerCase() === n);
}
async function setGameHidden(name, hide) {
  const before = settings.hidden_games || [];
  const rest = before.filter((h) => h.toLowerCase() !== name.toLowerCase());
  settings.hidden_games = hide ? [...rest, name] : rest;
  renderGameList();
  try { await invoke("save_settings", { settings }); }
  catch (e) { settings.hidden_games = before; renderGameList(); toast("Не сохранилось: " + e, true); return; }
  renderMyStatus(); sendPresence(); // не ждать следующей проверки: у друзей исчезнет сразу
}
async function refreshGameList() {
  runningGames = (await invoke("running_games").catch(() => [])) || [];
  rememberGames(runningGames);
  renderGameList();
}
function renderGameList() {
  const box = $("#game-list");
  const now = new Set(runningGames.map((g) => g.name.toLowerCase()));
  const list = seenGames();
  for (const name of settings?.hidden_games || []) {
    if (!list.some((g) => g.name.toLowerCase() === name.toLowerCase())) list.push({ name, icon: "" });
  }
  list.sort((a, b) => now.has(b.name.toLowerCase()) - now.has(a.name.toLowerCase()) || a.name.localeCompare(b.name));
  $("#game-privacy").classList.toggle("hidden", settings?.share_game === false);
  if (!list.length) { box.innerHTML = '<div class="game-empty">Здесь появятся игры, которые ты запускал.</div>'; return; }
  box.innerHTML = list.map((g) => {
    const hidden = gameHidden(g.name), icon = safeImg(g.icon);
    return `<div class="game-row${hidden ? " off" : ""}"><span class="game-ic">${icon ? `<img src="${esc(icon)}" alt="" />` : PAD_ICON}</span>`
      + `<span class="game-who"><b data-no-i18n>${esc(g.name)}</b><small><span>${hidden ? "скрыта от друзей" : "видна друзьям"}</span>${now.has(g.name.toLowerCase()) ? " · <span>сейчас запущена</span>" : ""}</small></span>`
      + `<button type="button">${hidden ? "Показывать" : "Скрыть"}</button></div>`;
  }).join("");
  box.querySelectorAll("button").forEach((b, i) => { b.onclick = () => setGameHidden(list[i].name, !gameHidden(list[i].name)); });
}
$("#btn-game-add").onclick = async () => {
  let g;
  try { g = await invoke("pick_program"); } catch (e) { return toast("" + e, true); }
  if (!g?.name) return;
  rememberGames([g]);
  await setGameHidden(g.name, true);
};
async function refreshMyIp() {
  try {
    const ips = await invoke("get_my_ips");
    myIps = ips;
    const viaServer = ips.filter((x) => x.startsWith("sd-"));
    myAddrLine = (viaServer.length ? viaServer : ips).map(showAddr).join(" · ");
    renderMyStatus();
    myIp = ips.find((x) => x.startsWith("sd-")) || ips.find((x) => x.startsWith("26.")) || ips[0] || "";
  } catch {}
}
function renderServer(st) {
  const prevMode = srv.mode;
  if (st) srv = st;
  const server = srv.mode === "server";
  const online = server && srv.state === "online";
  if (document.activeElement !== $("#srv-addr")) $("#srv-addr").value = srv.addr || "";
  if (document.activeElement !== $("#srv-pass")) $("#srv-pass").value = srv.pass || "";
  const labels = { off: "нет связи", connecting: "подключение…", online: "подключён", error: "ошибка" };
  const badge = $("#srv-badge");
  badge.textContent = server ? (labels[srv.state] || srv.state || "") : "";
  badge.className = "srv-badge" + (!server ? "" : srv.state === "online" ? " on" : srv.state === "connecting" ? " wait" : " err");
  const brand = $("#brand-mode");
  brand.innerHTML = uiIcon(online ? "server" : "direct") + (online ? " Сервер" : " Напрямую");
  brand.classList.toggle("srv", online);
  brand.title = online ? "Связь через сервер SafeDrop; с друзьями без сервера — напрямую"
    : server ? "Сервер сейчас недоступен — пока работаем напрямую (LAN, Radmin)" : "Сервер не подключён — работаем напрямую (LAN, Radmin)";
  let text = "", cls = "";
  if (!server) text = "Сервер не подключён: SafeDrop работает напрямую (LAN, Radmin).";
  else if (srv.state === "online") {
    cls = "on";
    text = `Подключён к ${esc(srv.addr)}${srv.server_ver ? ` · сервер ${esc(srv.server_ver)}` : ""}${srv.rtt_ms != null ? ` · ${srv.rtt_ms} мс` : ""}`
      + (srv.turn ? "" : "<br><span class='key-warn'>На сервере выключен TURN — звонки и демонстрации через сервер не пройдут.</span>");
  } else if (srv.state === "connecting") text = `Подключение к ${esc(srv.addr)}…${srv.error ? `<br><span class="muted">прошлая попытка: ${esc(srv.error)}</span>` : ""}`;
  else {
    cls = "err";
    // отказ сервера (пароль) и смена его ключа сами не пройдут — нужен пользователь
    const waits = !!srv.pending_fp || /^Сервер отказал/.test(srv.error || "");
    const next = srv.pending_fp ? "сверь ключ с владельцем сервера и нажми «Доверять новому ключу»" : waits ? "исправь и нажми «Подключиться»" : "повтор автоматически";
    text = `${esc(srv.error || "Нет связи с сервером")} — ${next}. Пока работаем напрямую (LAN, Radmin).`;
  }
  const se = $("#srv-state");
  se.innerHTML = text;
  se.className = "srv-state" + (cls ? " " + cls : "");
  const mine = srv.my_id ? `Мой ID: <code>${esc(srvShort(srv.my_id))}</code>` : "";
  $("#srv-key").innerHTML = srv.fp
    ? `Ключ сервера: <code>${esc(fpGroups(srv.fp.slice(0, 32)))}…</code>${mine ? " · " + mine : ""}`
      + (srv.pending_fp ? `<br><span class="key-warn">Сервер показал другой ключ: <code>${esc(fpGroups(srv.pending_fp.slice(0, 32)))}…</code>. Подтверждай, только если сервер переустанавливали.</span>` : "")
    : (server ? mine : "");
  $("#srv-trust-row").classList.toggle("hidden", !srv.pending_fp);
  const list = srv.peers || [];
  const live = server && srv.state === "online";
  $("#srv-count").textContent = live ? String(list.length) : "";
  $("#srv-peers").innerHTML = !live ? "—" : list.length
    ? list.map((p) => `<div class="srv-peer"><b>${esc(p.name || "без имени")}</b><span class="muted">${esc(srvShort(p.id))}${p.ver ? " · " + esc(p.ver) : ""}</span></div>`).join("")
    : "Кроме тебя — никого";
  $("#srv-disconnect").disabled = !server;
  if (prevMode !== srv.mode) refreshMyIp();
  refreshSrvIce();
  renderMyDevices();
}
// ---------- свои устройства (один аккаунт на ПК и телефоне) ----------
const devFormName = (f) => f === "phone" ? "Телефон" : f === "desktop" ? "Компьютер" : "Устройство";
function renderMyDevices() {
  const live = srv.mode === "server" && srv.state === "online";
  const sib = srv.siblings || [];
  $("#srv-devs").innerHTML = !live ? "Подключись к серверу, чтобы видеть свои устройства"
    : `<div class="srv-peer"><b>Это устройство</b><span class="muted">в сети</span></div>`
      + (sib.length ? sib.map((d) => `<div class="srv-peer"><b>${esc(devFormName(d.form))}</b><span class="muted">в сети${d.ver ? " · " + esc(d.ver) : ""}</span></div>`).join("")
        : `<div class="muted">Других своих устройств сейчас нет в сети</div>`);
  const btn = $("#pair-start");
  btn.disabled = !live || !srv.multi;
  btn.title = live && !srv.multi ? "Сервер SafeDrop старой версии: обнови его, чтобы подключать устройства" : "";
}
let pairTimer = null, pairEnds = 0;
// QR-код с тем же, что в коде, плюс адрес и пароль сервера: телефон сканирует
// его в настройках. Текст — в data-text и событии; картинку рисует renderPairQr.
function setPairQr(text) {
  const box = $("#pair-qr");
  if (!box) return;
  box.dataset.text = text;
  box.replaceChildren();
  box.dispatchEvent(new CustomEvent("pair-qr", { detail: text }));
}
// Рисует QR: уровень M, байты UTF-8, чёрное на белом (и в тёмной теме), белая
// рамка 4 модуля, около 220 px. В тексте пароль сервера — никуда его не сохранять
// и не писать в лог. Пустой текст — QR убран (.pair-qr:empty скрывает блок).
let qrLib = null;
async function renderPairQr(box, text) {
  if (!text) { box.replaceChildren(); return; }
  try {
    qrLib ||= import("./vendor/qrcode.mjs").then(({ qrcode }) => {
      qrcode.stringToBytes = (s) => Array.from(new TextEncoder().encode(s));
      return qrcode;
    });
    const qrcode = await qrLib;
    if (box.dataset.text !== text) return; // пока грузилось, QR сменился или убран
    const qr = qrcode(0, "M");
    qr.addData(text, "Byte");
    qr.make();
    const n = qr.getModuleCount(), quiet = 4, total = n + quiet * 2;
    const dpr = window.devicePixelRatio || 1;
    const px = Math.max(1, Math.round(220 * dpr / total));
    const cv = document.createElement("canvas");
    cv.width = cv.height = total * px;
    cv.style.width = `${total * px / dpr}px`; // высота — по пропорции (CSS), в узкой панели QR ужимается
    cv.setAttribute("role", "img");
    cv.setAttribute("aria-label", "QR-код для входа телефона");
    const g = cv.getContext("2d");
    g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height);
    g.fillStyle = "#000";
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (qr.isDark(r, c)) g.fillRect((c + quiet) * px, (r + quiet) * px, px, px);
    }
    box.replaceChildren(cv);
  } catch { qrLib = null; box.replaceChildren(); }
}
$("#pair-qr")?.addEventListener("pair-qr", (e) => renderPairQr(e.currentTarget, e.detail || ""));
function pairStop(msg) {
  if (pairTimer) { clearInterval(pairTimer); pairTimer = null; }
  pairEnds = 0;
  $("#pair-code").textContent = "";
  setPairQr("");
  $("#pair-status").textContent = msg || "";
  $("#pair-box").classList.toggle("hidden", !msg);
  $("#pair-cancel").textContent = "Закрыть";
}
async function pairStart(retry) {
  try {
    const r = await invoke("pair_start");
    $("#pair-box").classList.remove("hidden");
    $("#pair-code").textContent = r.code;
    setPairQr(r.qr || "");
    $("#pair-cancel").textContent = "Отмена";
    pairEnds = Date.now() + (r.secs || 300) * 1000;
    const tick = () => {
      const left = Math.max(0, Math.round((pairEnds - Date.now()) / 1000));
      if (!left) { invoke("pair_cancel").catch(() => {}); pairStop("Код устарел — нажми «Подключить телефон» ещё раз"); return; }
      $("#pair-status").textContent = `Код действует ещё ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
    };
    if (pairTimer) clearInterval(pairTimer);
    pairTimer = setInterval(tick, 1000); tick();
  } catch (e) { if (!retry && /занят/.test("" + e)) return pairStart(true); toast("" + e, true); }
}
$("#pair-start").onclick = () => pairStart(false);
$("#pair-cancel").onclick = () => { invoke("pair_cancel").catch(() => {}); pairStop(""); };
async function srvApply(mode) {
  const addr = $("#srv-addr").value.trim(), pass = $("#srv-pass").value;
  if (mode === "server" && !addr) { toast("Впиши адрес сервера", true); $("#srv-addr").focus(); renderServer(); return; }
  try {
    renderServer(await invoke("server_configure", { mode, addr, pass }));
    toast(mode === "server" ? "Подключаемся к серверу — дальше всё пойдёт через него" : "Сервер отключён — работаем напрямую (LAN, Radmin)");
  } catch (e) { toast("" + e, true); renderServer(); }
}
$("#srv-connect").onclick = () => srvApply("server");
$("#srv-disconnect").onclick = () => srvApply("p2p");
$("#srv-addr").onkeydown = (e) => { if (e.key === "Enter") srvApply("server"); };
$("#srv-trust").onclick = async () => {
  const fp = srv.pending_fp;
  if (!fp) return;
  const ok = await askConfirm("Новый ключ сервера", `Сервер ${srv.addr} показал другой ключ (${fpGroups(fp.slice(0, 16))}…). Если сервер переустанавливали — подтверди. Если нет, это может быть подмена: лучше спроси владельца сервера.`, "Доверять");
  if (!ok) return;
  try { await invoke("server_trust_key", { fp }); toast("Новый ключ сервера принят"); } catch (e) { toast("" + e, true); }
};
async function loadServer() { try { renderServer(await invoke("server_status")); } catch {} }
// WebKit на Linux бывает собран без WebRTC — тогда звонков и демонстраций нет вовсе.
// Без плагина webrtc GStreamer WebKit не создаёт соединение звонка и отвечает
// «InvalidAccessError: Bad Configuration Parameters» — объясняем заранее.
function noRtc() {
  if (typeof RTCPeerConnection === "undefined") {
    toast(isElectron ? "Звонки недоступны: Chromium не предоставил WebRTC. Перезапусти SafeDrop и проверь установку Electron." : "Звонки недоступны: WebKit в системе собран без WebRTC. На Arch поставь webkit2gtk-4.1-webrtc из packaging/arch.", true);
    return true;
  }
  const a = linuxAudio;
  // без gst-plugins-base звонок тоже не выйдет: нет ни opus, ни преобразования звука
  const need = a?.gst_base === false ? [...(a.missing || []), ...(a.call_missing || [])] : (a?.call_missing || []);
  if (!webkitLinux() || !need.length) return false;
  showHelp("Звонкам не хватает плагинов GStreamer",
    `<p>Звонки и демонстрация экрана на Linux идут через WebRTC GStreamer, а в системе нет пакета <code>${esc(need.join(" "))}</code>.</p>`
    + (a.install ? `<p>В терминале: <code>${esc(a.install)}</code></p>` : "") + "<p>После установки перезапусти SafeDrop.</p>",
    a.can_install ? "Установить" : null, a.can_install ? installLinuxAudio : null);
  return true;
}
async function startCall(peerIp) {
  if (!peerIp) return toast("Сначала выбери контакт", true);
  if (noRtc()) return;
  if (currentCall || groupCall || pendingOffer || callSetupPeer) return toast("Сначала заверши текущий звонок или ответь на приглашение", true);
  callSetupPeer = peerIp;
  activeCallStartedAt = Date.now(); activeCallDirection = "outgoing"; activeCallAnsweredAt = 0;
  try { await startMic(); } catch (e) { callSetupPeer = null; activeCallStartedAt = 0; micFailed(e); return; }
  callId = crypto.randomUUID(); callLead = true; callLinked = false; callOfferAt = Date.now();
  try {
    ensurePC(peerIp);
    const offer = localDesc(await pc.createOffer());
    await pc.setLocalDescription(offer);
    showCallUI(peerIp);
    ringbackStart();
    await invoke("sig_send", { peerIp, payload: { kind: "call-offer", from: profile.nickname || settings.device_name, sdp: JSON.stringify(offer), call: callId } });
  } catch (e) { toast("Звонок не вышел: " + e, true); hideCallUI(); }
  finally { callSetupPeer = null; }
}
async function acceptCall() {
  if (!pendingOffer || currentCall || groupCall || callSetupPeer) return;
  const { ip, sdp, call } = pendingOffer; pendingOffer = null;
  activeCallStartedAt = activeCallAnsweredAt = Date.now(); activeCallDirection = "incoming";
  callSetupPeer = ip;
  $("#call-modal").classList.add("hidden"); ringbackStop();
  try { if (noRtc()) throw new Error("no webrtc"); await startMic(); }
  catch (e) {
    if (e?.message === "no webrtc") {
      callSetupPeer = null;
      invoke("sig_send", { peerIp: ip, payload: { kind: "call-hangup", from: myNick() } }).catch(() => {});
      return;
    }
    callSetupPeer = null; activeCallStartedAt = activeCallAnsweredAt = 0;
    invoke("sig_send", { peerIp: ip, payload: { kind: "call-hangup", from: myNick() } }).catch(() => {});
    requestMic();
    return;
  }
  callId = call || ""; callLead = callLinked = false;
  try {
    ensurePC(ip);
    await pc.setRemoteDescription(linuxVoiceOffer(remoteDesc(sdp)));
    iceInBuf.push(...takeEarlyIce(ip)); // пришли, пока звонок звенел
    await flushInIce();
    const ans = localDesc(await pc.createAnswer());
    await pc.setLocalDescription(ans);
    await invoke("sig_send", { peerIp: ip, payload: { kind: "call-answer", from: profile.nickname || settings.device_name, sdp: JSON.stringify(ans) } });
    showCallUI(ip);
  } catch (e) { toast("Не удалось принять: " + e, true); hideCallUI(); }
  finally { callSetupPeer = null; }
}
async function hangup(peerIp = currentCall) {
  ringbackStop();
  const target = peerIp;
  hideCallUI();
  // закрываем программу — дождаться отправки: иначе собеседник минуту ждал бы нас
  if (target) await Promise.race([sendHangup(target), new Promise((r) => setTimeout(r, 1500))]);
}

// ---------- contact picker (для отправки из проводника) ----------
function openPicker(file) {
  pendingFile = file;
  $("#pick-file").textContent = fileName(file);
  const box = $("#pick-list"); box.innerHTML = "";
  if (!shownPeers().length) box.innerHTML = `<div class="empty-hint">Нет контактов — добавь через <svg class="ic" viewBox="0 0 24 24"><path d="M19,11H13V5a1,1,0,0,0-2,0v6H5a1,1,0,0,0,0,2h6v6a1,1,0,0,0,2,0V13h6a1,1,0,0,0,0-2Z"/></svg> или <svg class="ic" viewBox="0 0 24 24"><circle cx="10" cy="10" r="8"/><path d="M21.71,21.71a1,1,0,0,1-1.42,0L15.61,17A8.67,8.67,0,0,0,17,15.61l4.68,4.68A1,1,0,0,1,21.71,21.71Z"/></svg>.</div>`;
  for (const p of shownPeers()) {
    const d = document.createElement("div");
    d.className = "pick-row";
    d.innerHTML = `${avaHTML(p, "sm")}<div><b>${esc(dispName(p))}</b><div class="muted">${esc(showAddr(liveAddr(p)))} · ${p.online ? "в сети" : "не в сети"}</div></div>`;
    d.onclick = async () => { $("#pick-modal").classList.add("hidden"); await selectPeer(p.ip); sendPaths(p.ip, [pendingFile]); };
    box.appendChild(d);
  }
  $("#pick-modal").classList.remove("hidden");
}
$("#pick-cancel").onclick = () => $("#pick-modal").classList.add("hidden");
async function handlePending(pend) {
  if (!pend?.file) return;
  toast(`<svg class='ic' viewBox='0 0 24 24'><path d='M10,4H4A2,2,0,0,0,2,6V18a2,2,0,0,0,2,2H20a2,2,0,0,0,2-2V8a2,2,0,0,0-2-2H12Z'/></svg> Файл из проводника: ${fileName(pend.file)}`);
  if (pend.contact) {
    const p = peers.find((x) => x.ip === pend.contact);
    if (!p) { toast(`Контакт ${pend.contact} не найден — выбери вручную`, true); openPicker(pend.file); return; }
    await selectPeer(p.ip);
    sendPaths(p.ip, [pend.file]);
  } else openPicker(pend.file);
}

// ---------- call panel (громкости без захода в настройки) ----------
function inVoice() { return !!(currentCall || groupCall); }
// занят звонком/показом: просим бэкенд не душить ретрансляцию сканами
function updateBusy() {
  const busy = inVoice() || Object.keys(myShares).length > 0 || Object.keys(views).length > 0;
  invoke("set_busy", { busy }).catch(() => {});
}
// Где участник группового звонка: в звонке, подключается, ещё не зашёл.
function groupMemberState(ip) {
  const g = gpc[ip];
  if (!g?.pc) return "out";
  const st = g.pc.connectionState;
  if (st === "connected") return "in";
  if (st === "failed" || st === "closed" || st === "disconnected") return "lost";
  return g.pc.remoteDescription ? "joining" : "ringing";
}
// В звонке видно только тех, кто в нём, подключается или кому ещё звоним.
function groupCallShown() {
  return (groupCall?.members || []).filter((ip) => !isMyAddr(ip) && (groupMemberState(ip) !== "out" || groupCall.heard?.has(ip)));
}
function groupMemberLabel(ip) {
  const st = groupMemberState(ip);
  if (st !== "in" && st !== "joining" && groupCall?.heard?.has(ip)) return "в звонке, соединяемся…";
  switch (st) {
    case "in": return "";
    case "joining": return "подключается…";
    case "ringing": return groupCall?.initiator === myIp ? "звоним…" : "ещё не зашёл";
    case "lost": return "нет связи";
    default: return "не в звонке";
  }
}
function renderCallPanel() {
  const box = $("#cp-users"); if (!box) return; box.innerHTML = "";
  const parts = [];
  if (currentCall) parts.push(currentCall);
  if (groupCall) {
    $("#cp-title").textContent = `Группа: ${groupCall.name}`;
    for (const m of groupCallShown()) if (!parts.includes(m)) parts.push(m);
  } else if (currentCall) {
    const p = peers.find((x) => x.ip === currentCall);
    $("#cp-title").textContent = p ? dispName(p) : currentCall;
  }
  for (const ip of parts) {
    const p = peers.find((x) => x.ip === ip);
    const state = currentCall === ip ? "" : groupMemberLabel(ip);
    const v = peerVol(ip);
    const row = document.createElement("div");
    row.className = "cp-user";
    row.innerHTML = `<b>${esc(p ? dispName(p) : ip)}${state ? ` <small class="cp-state">(${esc(state)})</small>` : ""}</b><span class="cp-vol">${v}%</span><input type="range" min="0" max="200" value="${v}" /><button>${v > 0 ? '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg>' : '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'}</button>`;
    const r = row.querySelector("input"), b = row.querySelector("button"), pctLabel = row.querySelector(".cp-vol");
    r.oninput = () => {
      ampSet("v:" + ip, (deafened || r.value == 0) ? 0 : r.value);
      if (pctLabel) pctLabel.textContent = `${r.value}%`;
      b.innerHTML = r.value > 0 ? '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg>' : '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    };
    r.onchange = () => setPeerVol(ip, Number(r.value)).then(() => invoke("save_settings", { settings }).catch(() => {}));
    b.onclick = () => {
      const nv = (Number(r.value) > 0 ? 0 : 100);
      r.value = nv;
      ampSet("v:" + ip, (deafened || nv === 0) ? 0 : nv);
      b.innerHTML = nv > 0 ? '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg>' : '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
      setPeerVol(ip, nv).then(() => invoke("save_settings", { settings }).catch(() => {}));
    };
    box.appendChild(row);
  }
  renderShareList();
}
$("#cp-micvol").addEventListener("input", (e) => { settings.mic_volume = Number(e.target.value); applyMicVolume(); });
$("#cp-micvol").addEventListener("change", () => invoke("save_settings", { settings }).catch(() => {}));
$("#cp-close").onclick = () => { $("#call-panel").classList.add("hidden"); syncCallScreenControls(); };
document.addEventListener("pointerdown", (e) => {
  const panel = $("#call-panel");
  if (!panel || panel.classList.contains("hidden")) return;
  if (panel.contains(e.target) || e.target.closest?.("#vb-panel") || e.target.closest?.("#cs-panel") || e.target.closest?.("#cp-users")) return;
  panel.classList.add("hidden");
});

// ---------- Discord-style call UI: сцена сверху + голосовой бар ----------
// deafen (заглушить весь входящий звук), speaking-индикаторы, единый мут
let deafened = false;
const voiceEls = {};
let monCtx = null, monTimer = null;
const voiceMon = {};
function applyDeafen() {
  for (const ip of Object.keys(voiceEls)) ampSet("v:" + ip, deafened ? 0 : peerVol(ip));
  for (const id of Object.keys(views)) applyViewVolume(id);
  syncVbDeaf();
}
function toggleDeafen() {
  deafened = !deafened;
  applyDeafen(); syncVbDeaf();
  toast(deafened ? "<svg class='ic' viewBox='0 0 24 24'><path d='M3,9v6h4l5,5V4L7,9Z'/><line x1='23' y1='9' x2='17' y2='15' stroke='currentColor' stroke-width='2' stroke-linecap='round'/><line x1='17' y1='9' x2='23' y2='15' stroke='currentColor' stroke-width='2' stroke-linecap='round'/></svg> Весь звук заглушён" : "<svg class='ic' viewBox='0 0 24 24'><path d='M3,9v6h4l5,5V4L7,9Z'/><path d='M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z'/></svg> Звук включён");
}
function monEnsure() {
  if (!monCtx) { try { monCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch {} }
  if (monCtx?.state === "suspended") monCtx.resume().catch(() => {});
  return monCtx;
}
function monWatch(key, stream) {
  try {
    const old = voiceMon[key];
    if (old) { try { old.src.disconnect(); } catch {} }
    const ctx = monEnsure(); if (!ctx) return;
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser(); an.fftSize = 512; an.smoothingTimeConstant = 0.25;
    src.connect(an);
    voiceMon[key] = { an, data: new Uint8Array(an.fftSize), src, speaking: false };
    startMonTimer();
  } catch {}
}
function monDrop(key) {
  const old = voiceMon[key];
  if (old) { try { old.src.disconnect(); } catch {} }
  delete voiceMon[key];
  document.querySelectorAll(`[data-spk="${key}"]`).forEach((el) => el.classList.remove("speaking"));
  if (!Object.keys(voiceMon).length && monTimer) { clearInterval(monTimer); monTimer = null; }
  // участник ушёл (или звонок закончился) — вернуть громкость видео, таймер может уже не тикать
  if (typeof duckUpdate === "function") duckUpdate(true);
}
function startMonTimer() {
  if (monTimer) return;
  monTimer = setInterval(() => {
    for (const [key, m] of Object.entries(voiceMon)) {
      try {
        m.an.getByteTimeDomainData(m.data);
        let sum = 0;
        for (let i = 0; i < m.data.length; i++) {
          const x = (m.data[i] - 128) / 128;
          sum += x * x;
        }
        const rms = Math.sqrt(sum / m.data.length);
        // hysteresis: speech starts at 0.025 RMS and stops at 0.012 RMS,
        // so a silent track (or room noise) cannot keep the ring lit.
        const on = m.speaking ? rms > 0.012 : rms > 0.025;
        if (on === m.speaking) continue;
        m.speaking = on;
        document.querySelectorAll(`[data-spk="${key}"]`).forEach((el) => el.classList.toggle("speaking", on));
      } catch {}
    }
    duckUpdate();
  }, 150);
}

// ---------- приглушение видео, пока в звонке говорят ----------
// Свой голос не считаем: громкость видео важна тому, кто слушает собеседника.
// Возврат громкости — через 700 мс тишины, чтобы видео не «дышало» между словами.
const duck = { on: false, offTimer: null };
function duckLevel() { return Math.max(0, Math.min(90, Number(settings?.duck_level ?? 30))) / 100; }
function duckWanted() {
  if (!settings || settings.duck_media === false || typeof inVoice !== "function" || !inVoice()) return false;
  return Object.entries(voiceMon).some(([key, m]) => key !== "me" && m.speaking);
}
function duckApply() {
  try { wtApplyVolume(); } catch {}
  if (!isDemo) invoke("ytb_duck", { k: duck.on ? duckLevel() : 1 }).catch(() => {});
}
function duckUpdate(force) {
  const want = duckWanted();
  if (want) {
    if (duck.offTimer) { clearTimeout(duck.offTimer); duck.offTimer = null; }
    if (!duck.on || force) { duck.on = true; duckApply(); }
  } else if (duck.on && !duck.offTimer) {
    duck.offTimer = setTimeout(() => { duck.offTimer = null; if (!duckWanted()) { duck.on = false; duckApply(); } }, force ? 0 : 700);
  }
}
function tileHTML({ key, ava, name, sub, act, mic, off, screen, onwatch }) {
  return `<div class="vtile${off ? " off" : ""}" data-spk="${esc(key)}">${ava}<b>${esc(name)}</b><small>${esc(sub)}</small>${act ? `<small class="act-line" title="${esc(act.name)}">${activityHTML(act)}</small>` : ""}<span class="mic-ic">${mic}</span>${screen || ""}${onwatch || ""}</div>`;
}
function renderCallStage() {
  const box = $("#call-stage"); if (!box) return;
  if (!inVoice()) { box.innerHTML = ""; liveStageSignature = ""; renderLiveGroupStage(); renderCallScreen(); return; }
  box.classList.remove("hidden", "live-preview"); liveStageSignature = "";
  box.innerHTML = "";
  const myLetter = ((profile.nickname || settings?.device_name || "?"))[0].toUpperCase();
  const me = document.createElement("div");
  me.innerHTML = tileHTML({ key: "me", ava: `<span class="ava lg"><span>${avaInner(profile.avatar, myLetter)}</span></span>`, name: "Ты", sub: deafened ? "звук выключен" : (micIsMuted() ? "мут" : "в звонке"), mic: uiIcon(micIsMuted() ? "mic-off" : "mic") });
  box.appendChild(me.firstChild);
  const addPeer = (ip) => {
    const p = peers.find((x) => x.ip === ip);
    const state = currentCall === ip ? heldLabel(ip) : groupMemberLabel(ip);
    const alive = !state;
    // он сейчас показывает экран (мы смотрим) — видно прямо на его плитке
    const sharing = Object.values(views).some((v) => v.ip === ip);
    const d = document.createElement("div");
    d.innerHTML = tileHTML({ key: ip, act: activityOf(p), ava: avaHTML(p || { name: ip, ip, online: alive }, "lg"), name: p ? dispName(p) : ip, sub: alive ? (sharing ? `показывает экран · ${p?.ping_ms ?? "?"} мс` : `в звонке · ${p?.ping_ms ?? "?"} мс`) : state, mic: '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg>', off: !alive });
    box.appendChild(d.firstChild);
  };
  if (currentCall) addPeer(currentCall);
  if (groupCall) for (const m of groupCallShown()) addPeer(m);
  // активные демонстрации — мини-плитки со стрелкой смотреть
  for (const [id, s] of Object.entries(myShares)) {
    const d = document.createElement("div");
    d.className = "vtile screen-tile"; d.dataset.spk = "share-" + id;
    d.innerHTML = `<b><svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px;margin-right:4px"><path d="M14,10V22H4a2,2,0,0,1-2-2V10Z"/><path d="M22,10V20a2,2,0,0,1-2,2H16V10Z"/><path d="M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z"/></svg> мой экран</b><small>${Object.keys(s.pcs).length} зрит.</small><span class="mic-ic"><svg class="ic" viewBox="0 0 24 24"><path d="M8,5v14l11-7z"/></svg></span>`;
    const pv = document.createElement("video");
    pv.className = "mini-prev"; pv.muted = true; pv.playsInline = true; pv.srcObject = s.stream;
    pv.play().catch(() => {});
    d.insertBefore(pv, d.querySelector("small"));
    d.onclick = (e) => { if (e.target.closest(".mini-prev")) return; callScreenOpen = true; renderCallScreen(); };
    box.appendChild(d);
  }
  for (const [id, v] of Object.entries(views)) {
    const d = document.createElement("div");
    d.className = "vtile screen-tile"; d.dataset.spk = "share-" + id;
    d.innerHTML = `<b>${esc(v.label)}</b><small>демонстрация</small><button class="watch-btn">Смотреть</button>`;
    d.querySelector(".watch-btn").onclick = (e) => { e.stopPropagation(); openWatch(id); };
    d.onclick = () => openWatch(id);
    box.appendChild(d);
  }
  const wtInfo = typeof wtSessionInfo === "function" ? wtSessionInfo() : null;
  if (wtInfo) {
    const d = document.createElement("div");
    d.className = "vtile screen-tile wt-call-tile";
    d.innerHTML = wtTileHTML(wtInfo);
    d.querySelector(".watch-btn").onclick = (e) => { e.stopPropagation(); wtOpen(); };
    d.onclick = () => wtOpen();
    box.appendChild(d);
  }
  renderCallScreen();
}
// Мы не в звонке, а в открытой группе он идёт: над чатом видно, кто в нём.
let liveStageSignature = "";
function renderLiveGroupStage() {
  const box = $("#call-stage");
  if (!box || inVoice()) return;
  const g = curGroup(), live = g ? liveGroupCall(g.id) : null;
  if (!live) {
    box.classList.add("hidden"); box.classList.remove("live-preview");
    if (box.firstChild) box.innerHTML = "";
    liveStageSignature = ""; return;
  }
  const people = live.members.map((ip) => ({ ip, p: peers.find((x) => x.ip === ip) }));
  const signature = JSON.stringify([g.id, people.map(({ ip, p }) => [ip, p && dispName(p), p && dispAva(p), p?.online, activityOf(p), playTime(activityOf(p))])]);
  if (signature !== liveStageSignature) {
    liveStageSignature = signature;
    box.innerHTML = people.map(({ ip, p }) => tileHTML({ key: ip, act: activityOf(p), ava: avaHTML(p || { name: ip, ip, online: true }, "lg"), name: p ? dispName(p) : showAddr(ip), sub: "в звонке", mic: "", off: false })).join("")
      + `<div class="live-join"><button class="pill-btn live-call">${CALL_IC} <span>Присоединиться</span></button></div>`;
    box.querySelector(".live-join button").onclick = () => joinLiveGroupCall(g.id);
  }
  box.classList.add("live-preview"); box.classList.remove("hidden");
}
let peerCallSignature = "", peerChatSignature = "";
function renderPeerCallStage() {
  if (deferUi(renderPeerCallStage)) return;
  const ips = [currentCall, ...(groupCall?.members || []), ...Object.values(views).map((v) => v.ip)].filter(Boolean);
  const signature = JSON.stringify(ips.map((ip) => peerDisplay(peers.find((p) => p.ip === ip))));
  if (signature === peerCallSignature) return;
  peerCallSignature = signature;
  if (inVoice()) renderCallStage();
}
function renderPeerChat() {
  if (deferUi(renderPeerChat)) return;
  const g = curGroup();
  const ips = g ? g.members : [selectedIp];
  const signature = JSON.stringify([curKey(), g?.name, profile.nickname, profile.avatar, settings?.device_name,
    ips.map((ip) => { const p = peers.find((x) => x.ip === ip); return p ? [p.ip, dispName(p), dispAva(p)] : ip; })]);
  if (signature === peerChatSignature) return;
  peerChatSignature = signature;
  renderChat();
}
function switchSeg(name) {
  document.querySelectorAll("#seg .seg-btn").forEach((x) => x.classList.toggle("active", x.dataset.seg === name));
  const filesBtn = $("#btn-files-pane");
  if (filesBtn) filesBtn.classList.toggle("active", name === "files");
  $("#chat-pane").classList.toggle("hidden", name !== "chat");
  $("#files-pane").classList.toggle("hidden", name !== "files");
  $("#screens-pane").classList.toggle("hidden", name !== "screens");
  if (name === "chat") requestAnimationFrame(() => {
    const box = $("#messages");
    if (lastChatAtBottom) box.scrollTop = box.scrollHeight;
    updateChatBottomButton();
  });
}
const filesOpen = () => !$("#files-pane").classList.contains("hidden");
$("#btn-files-pane").onclick = () => switchSeg(filesOpen() ? "chat" : "files");
// Кнопка «Файлы и передачи» стоит в поле ввода и прячется вместе с чатом,
// поэтому у экрана файлов свой выход: кнопка, Esc или выбор чата в списке.
function leaveFiles() { if (filesOpen()) switchSeg("chat"); }
$("#btn-files-back").onclick = leaveFiles;
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !filesOpen()) return;
  if (!$("#call-panel").classList.contains("hidden") || !$("#chat-searchbar").classList.contains("hidden")) return;
  // Кнопку что-то закрывает (настройки, звонок, окно) — Esc относится к нему.
  const r = $("#btn-files-back").getBoundingClientRect();
  if (!document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)?.closest("#btn-files-back")) return;
  e.preventDefault(); e.stopPropagation();
  leaveFiles();
}, true);
function updateVoiceBar() {
  try { updateScreenBtn(); } catch {}
  const bar = $("#voice-bar"); if (!bar) return;
  if (!inVoice()) { bar.classList.add("hidden"); $("#vb-watch").classList.add("hidden"); renderCallScreen(); return; }
  bar.classList.remove("hidden"); $("#vb-watch").classList.remove("hidden");
  let label = "В звонке";
  if (groupCall) label = `Группа: ${groupCall.name}`;
  else if (currentCall) { const p = peers.find((x) => x.ip === currentCall); label = p ? dispName(p) : currentCall; }
  $("#vb-text").textContent = label;
  syncVbMic(); syncVbDeaf();
  renderCallScreen();
}
function syncVbMic() {
  const b = $("#vb-mic"); if (b) { b.innerHTML = uiIcon(micIsMuted() ? "mic-off" : "mic"); b.classList.toggle("off", micIsMuted()); }
  syncCallScreenControls();
}
function syncVbDeaf() {
  const b = $("#vb-deaf"); if (b) { b.innerHTML = uiIcon(deafened ? "sound-off" : "sound"); b.classList.toggle("off", deafened); }
  syncCallScreenControls();
}
let callScreenOpen = true;
let callScreenEscBound = false;
function onCallScreenEsc(e) {
  if (e.key !== "Escape" || !callScreenOpen) return;
  if (document.querySelector(".overlay:not(.hidden)")) return;
  if (!$("#call-panel")?.classList.contains("hidden")) return;
  e.preventDefault();
  callScreenOpen = false;
  renderCallScreen();
}
function syncCallScreenEsc(active) {
  if (active && !callScreenEscBound) {
    document.addEventListener("keydown", onCallScreenEsc, true);
    callScreenEscBound = true;
  } else if (!active && callScreenEscBound) {
    document.removeEventListener("keydown", onCallScreenEsc, true);
    callScreenEscBound = false;
  }
}
function syncCallScreenControls() {
  const mic = $("#cs-mic");
  if (mic) {
    mic.classList.toggle("off", micIsMuted());
    mic.innerHTML = uiIcon(micIsMuted() ? "mic-off" : "mic", "") + '<svg class="chev" viewBox="0 0 24 24"><path d="M7 10l5 5 5-5z"/></svg>';
  }
  const deaf = $("#cs-deaf");
  if (deaf) {
    deaf.classList.toggle("off", deafened);
    deaf.innerHTML = uiIcon(deafened ? "sound-off" : "sound", "") + '<svg class="chev" viewBox="0 0 24 24"><path d="M7 10l5 5 5-5z"/></svg>';
  }
  const cam = $("#cs-cam");
  if (cam) cam.classList.toggle("off", Object.values(myShares).some((s) => s.kind === "camera"));
  const screen = $("#cs-screen");
  if (screen) screen.classList.toggle("off", Object.values(myShares).some((s) => s.kind !== "camera"));
  const panel = $("#cs-panel");
  if (panel) panel.classList.toggle("off", !$("#call-panel")?.classList.contains("hidden"));
}
function callPeerByIp(ip) {
  return peers.find((x) => x.ip === ip) || null;
}
function callAvatarHTML(p, name) {
  const nm = name || (p ? dispName(p) : "?");
  return `<span class="ava lg${p?.online === false ? " off" : ""}"><span>${avaInner(p ? dispAva(p) : "", (nm || "?").toUpperCase()[0])}</span></span>`;
}
function callBadgeInfo() {
  if (groupCall) {
    const g = groups.find((x) => x.id === groupCall.id);
    const title = groupCall.name || g?.name || "Группа";
    return { title, av: g?.avatar || "", letter: (title || "G")[0].toUpperCase() };
  }
  if (currentCall) {
    const p = callPeerByIp(currentCall);
    const title = p ? dispName(p) : currentCall;
    return { title, av: p ? dispAva(p) : "", letter: (title || "?")[0].toUpperCase() };
  }
  return { title: t("Звонок"), av: "", letter: "S" };
}
function renderCallScreenStage() {
  const box = $("#cs-stage"), sharesBox = $("#cs-shares"), peopleBox = $("#cs-people");
  if (!box || !sharesBox || !peopleBox) return;
  sharesBox.innerHTML = "";
  peopleBox.innerHTML = "";
  const q = ($("#cs-search")?.value || "").trim().toLowerCase();
  const match = (s) => !q || String(s || "").toLowerCase().includes(q);
  const shares = [];
  for (const [id, s] of Object.entries(myShares)) {
    if (!match(s.label || (s.kind === "camera" ? "камера" : "экран"))) continue;
    shares.push({ id, stream: s.stream, label: s.label || (s.kind === "camera" ? "Моя камера" : "Мой экран"), mine: true });
  }
  for (const [id, v] of Object.entries(views)) {
    if (!match(v.label)) continue;
    shares.push({ id, stream: v.stream, label: v.label, mine: false });
  }
  box.classList.toggle("has-shares", shares.length > 0);
  for (const s of shares) {
    const tile = document.createElement("div");
    tile.className = "cs-share";
    const vid = document.createElement("video");
    vid.muted = true; vid.playsInline = true; vid.autoplay = true;
    if (vid.srcObject !== s.stream) vid.srcObject = s.stream;
    vid.play().catch(() => {});
    tile.appendChild(vid);
    const label = document.createElement("span");
    label.className = "cs-share-label";
    label.textContent = s.label;
    tile.appendChild(label);
    const btn = document.createElement("button");
    btn.className = "watch-btn";
    btn.textContent = s.mine ? "Остановить" : "Смотреть";
    btn.onclick = (e) => { e.stopPropagation(); if (s.mine) stopShare(s.id); else openWatch(s.id, true); };
    tile.appendChild(btn);
    tile.onclick = () => { if (!s.mine) openWatch(s.id, true); };
    sharesBox.appendChild(tile);
  }
  const wtInfo = typeof wtSessionInfo === "function" ? wtSessionInfo() : null;
  if (wtInfo && match(wtInfo.title)) {
    const tile = document.createElement("div");
    tile.className = "cs-share wt-tile";
    tile.innerHTML = wtTileHTML(wtInfo);
    tile.querySelector(".watch-btn").onclick = (e) => { e.stopPropagation(); wtOpen(); };
    tile.onclick = () => wtOpen();
    sharesBox.appendChild(tile);
    box.classList.add("has-shares");
  }
  const people = [];
  if (groupCall) {
    people.push({ key: "me", name: "Ты", ava: `<span class="ava lg"><span>${avaInner(profile.avatar, ((profile.nickname || settings?.device_name || "?")[0] || "?").toUpperCase())}</span></span>`, muted: micIsMuted() });
    for (const m of groupCallShown()) {
      const p = callPeerByIp(m);
      const nm = p ? dispName(p) : m;
      if (!match(nm)) continue;
      people.push({ key: m, name: nm, ava: callAvatarHTML(p, nm), muted: false, state: groupMemberLabel(m), act: activityOf(p) });
    }
  } else if (currentCall) {
    const p = callPeerByIp(currentCall);
    const nm = p ? dispName(p) : currentCall;
    if (match(nm)) people.push({ key: currentCall, name: nm, ava: callAvatarHTML(p, nm), muted: false, state: heldLabel(currentCall), act: activityOf(p) });
  }
  for (const person of people) {
    const tile = document.createElement("div");
    tile.className = "cs-person" + (person.state ? " not-in" : "");
    tile.dataset.spk = person.key;
    tile.innerHTML = `${person.ava}<b>${esc(person.name)}</b>${person.state ? `<small class="cs-state">${esc(person.state)}</small>` : ""}${person.act ? `<small class="cs-state act-line" title="${esc(person.act.name)}">${activityHTML(person.act)}</small>` : ""}${person.muted ? `<span class="cs-mic">${uiIcon("mic-off", "")}</span>` : ""}`;
    peopleBox.appendChild(tile);
  }
  box.classList.toggle("single", !shares.length && people.length === 1);
  if (!shares.length && !people.length && !wtInfo) sharesBox.innerHTML = '<div class="muted">Никого не найдено</div>';
}
function renderCallScreen() {
  const scr = $("#call-screen"); if (!scr) return;
  const active = inVoice() && callScreenOpen;
  scr.classList.toggle("hidden", !active);
  document.body.classList.toggle("call-screen", active);
  document.body.classList.toggle("call-compact", inVoice() && !callScreenOpen);
  syncCallScreenEsc(active);
  if (!active) {
    document.body.classList.remove("cs-side-chat");
    $("#cs-chat")?.classList.remove("on");
    const sb = $("#cs-shares"), pb = $("#cs-people");
    if (sb) sb.innerHTML = "";
    if (pb) pb.innerHTML = "";
    return;
  }
  const info = callBadgeInfo();
  const badge = $("#cs-badge"), name = $("#cs-title"), search = $("#cs-search");
  if (badge) {
    badge.innerHTML = info.av ? `<img src="${esc(info.av)}" alt="${esc(info.letter)}">` : esc(info.letter);
    const img = badge.querySelector("img");
    if (img) img.onerror = () => { badge.textContent = info.letter; };
  }
  if (name) name.textContent = info.title;
  if (search) search.placeholder = `Искать «${info.title}»`;
  syncCallScreenControls();
  renderCallScreenStage();
}
function toggleMic() {
  if (settings?.push_to_talk) return toast("Включён push-to-talk: говорите, удерживая клавишу. Выключить — в «Звонки и звук».");
  micMuted = !micMuted;
  syncMicTrack();
  syncVbMic(); renderCallStage();
  toast(micMuted ? "Микрофон выключен" : "Микрофон включён");
}
$("#vb-mic").onclick = toggleMic;
$("#vb-deaf").onclick = toggleDeafen;
$("#vb-screen").onclick = startScreen;
$("#vb-cam").onclick = startCamera;
$("#vb-panel").onclick = () => $("#call-panel").classList.toggle("hidden");
$("#vb-hang").onclick = () => { playCallEndSound(); if (groupCall) hangupGroup(); else hangup(); };
$("#vb-open").onclick = () => { callScreenOpen = true; renderCallScreen(); };
$("#cs-mic").onclick = toggleMic;
$("#cs-deaf").onclick = toggleDeafen;
$("#cs-cam").onclick = startCamera;
$("#cs-screen").onclick = startScreen;
$("#cs-panel").onclick = () => { $("#call-panel").classList.toggle("hidden"); syncCallScreenControls(); };
$("#cs-hang").onclick = () => { playCallEndSound(); if (groupCall) hangupGroup(); else hangup(); };
// Чат рядом: экран звонка уходит в левую половину окна, справа — чат этого
// звонка (группы или собеседника), в него можно писать, не выходя из звонка.
async function toggleCallSideChat(force) {
  const on = force ?? !document.body.classList.contains("cs-side-chat");
  document.body.classList.toggle("cs-side-chat", on);
  $("#cs-chat")?.classList.toggle("on", on);
  if (!on) return;
  try {
    if (groupCall && selGroup !== groupCall.id) await selectGroup(groupCall.id);
    else if (currentCall && selectedIp !== currentCall) await selectPeer(currentCall);
  } catch {}
  switchSeg("chat");
  $("#chat-input")?.focus();
}
$("#cs-chat").onclick = () => toggleCallSideChat();
$("#cs-min").onclick = () => { callScreenOpen = false; renderCallScreen(); };
// Иконки кнопок из набора System UI Line Icons (src/ui-icons.js): первая иконка
// кнопки меняется на новую, текст и стрелка выбора остаются.
const UI_STATIC_ICONS = [
  ["#btn-details", "settings"], ["#btn-add", "user-add"], ["#btn-scan", "scan"], ["#btn-group-add", "users"], ["#btn-group-edit", "user-add"],
  ["#btn-clear-chat", "trash"], ["#btn-msg-search", "search"], ["#btn-search-global", "search"], ["#cs-search", null],
  ["#vb-cam", "camera"], ["#cs-cam", "camera"], ["#vb-watch", "watch"], ["#cs-yt", "watch"],
  ["#vb-browser", "browser"], ["#cs-browser", "browser"], ["#vb-screen", "cast"], ["#cs-screen", "cast"],
  ["#vb-panel", "volumes"], ["#cs-panel", "volumes"], ["#cs-chat", "chat"],
  ["#btn-files-pane", "files"], ["#cs-min", "close-call"], ["#btn-notif-win", "bell"],
];
function applyUiIcons() {
  for (const [sel, name] of UI_STATIC_ICONS) {
    const el = sel === "#cs-search" ? document.querySelector(".cs-search") : document.querySelector(sel);
    const old = el?.querySelector("svg:not(.chev)");
    if (!old) continue;
    old.outerHTML = uiIcon(name || "search", (old.getAttribute("class") || "").replace(/\bui\b/, "").trim());
  }
}
applyUiIcons();
$("#cs-search").addEventListener("input", renderCallScreenStage);

// ---------- отладка WebRTC (SAFEDROP_RTC_DEBUG=1): сводка getStats в лог ----------
async function rtcStatsLine(name, c) {
  if (!c || c.connectionState === "closed" || c.signalingState === "closed") return "";
  let out = `${name}: ${c.connectionState}/${c.iceConnectionState}`;
  try {
    const st = await c.getStats();
    const codecs = {};
    st.forEach((r) => { if (r.type === "codec") codecs[r.id] = r.mimeType; });
    st.forEach((r) => {
      if (r.type === "outbound-rtp" || r.type === "inbound-rtp") {
        const dir = r.type === "outbound-rtp" ? "out" : "in";
        const fr = r.type === "outbound-rtp" ? r.framesEncoded : r.framesDecoded;
        out += ` | ${dir} ${r.kind} ${codecs[r.codecId] || "?"} ${r.bytesSent ?? r.bytesReceived ?? 0}B`
          + (r.kind === "video" ? ` fr=${fr ?? "-"} ${r.frameWidth || 0}x${r.frameHeight || 0}` : "")
          + (r.packetsLost ? ` lost=${r.packetsLost}` : "");
      }
      if (r.type === "candidate-pair" && r.nominated && r.state === "succeeded") out += ` | pair ok`;
    });
  } catch (e) { out += ` | stats: ${e}`; }
  return out;
}
// WebKitGTK: getStats во время закрытия соединения может намертво повесить
// страницу — опрашиваем по одному разу за раз и только живые соединения.
let rtcDebugBusy = false;
async function rtcDebugTick() {
  if (rtcDebugBusy) return;
  rtcDebugBusy = true;
  try { await rtcDebugCollect(); } finally { rtcDebugBusy = false; }
}
async function rtcDebugCollect() {
  const lines = [];
  if (pc) lines.push(await rtcStatsLine("call", pc));
  for (const [ip, g] of Object.entries(gpc || {})) lines.push(await rtcStatsLine("group " + ip, g.pc));
  for (const [sid, s] of Object.entries(myShares)) for (const [ip, c] of Object.entries(s.pcs)) lines.push(await rtcStatsLine(`share ${s.kind} ${sid}->${ip}`, c));
  for (const [sid, v] of Object.entries(views)) lines.push(await rtcStatsLine(`view ${sid}<-${v.ip}`, v.pc));
  for (const l of lines.filter(Boolean)) invoke("rtc_debug", { msg: l }).catch(() => {});
}
invoke("rtc_debug_on").then((on) => { if (on) setInterval(rtcDebugTick, 4000); }).catch(() => {});

const PHONE_IC = '<svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px"><path d="M21,15v3.93a2,2,0,0,1-2.29,2A18,18,0,0,1,3.14,5.29,2,2,0,0,1,5.13,3H9a1,1,0,0,1,1,.89,10.74,10.74,0,0,0,1,3.78,1,1,0,0,1-.42,1.26l-.86.49a1,1,0,0,0-.33,1.46,14.08,14.08,0,0,0,3.69,3.69,1,1,0,0,0,1.46-.33l.49-.86A1,1,0,0,1,16.33,13a10.74,10.74,0,0,0,3.78,1A1,1,0,0,1,21,15Z"/></svg>';
// ---------- group voice mesh ----------
let gpc = {}, groupCall = null;
// идущие звонки групп, где нас нет (см. liveGroupCall)
const groupCallLive = {};
let groupStateTimer = null;
let ginBuf = {};
const queuedMeshOffers = new Map();

function groupPeerIp(ip) {
  return peers.find((p) => p.ip === ip || p.ips?.includes(ip))?.ip || ip;
}
function sameGroupCall(a, b) {
  return a?.id === b.id && (!a.session || !b.session || a.session === b.session);
}
// Друзья знают друг друга по разным адресам (Radmin у одного, сервер у другого).
// В приглашении у каждого участника идут и его другие адреса — по ним его
// узнают остальные. Свои адреса друзей в LAN не рассылаем: хватает основного
// адреса и адреса на сервере.
function memberAliases(m) {
  const p = peers.find((x) => x.ip === m || x.ips?.includes(m));
  const list = [m, p?.ip, ...(p?.ips || [])].filter((a) => typeof a === "string" && a && (a === m || a === p?.ip || a.startsWith("sd-")));
  return [...new Set(list)].slice(0, 8);
}
function rosterAliases(roster, prev) {
  return roster.map((m, i) => {
    const got = Array.isArray(prev?.[i]) ? prev[i].filter((a) => typeof a === "string" && a && a.length <= 80) : [];
    return [...new Set([...memberAliases(m), ...got])].slice(0, 8);
  });
}
// какой это у нас контакт: по любому из адресов участника
function resolveMember(m, aliases) {
  for (const a of [m, ...(aliases || [])]) {
    const p = peers.find((x) => x.ip === a || x.ips?.includes(a));
    if (p) return p.ip;
  }
  return m;
}
function isMyAddr(m, aliases) {
  return [m, ...(aliases || [])].some((a) => a && (a === myIp || myIps.includes(a)));
}
function groupCallHasPeer(group, ip) {
  return group.members.some((m, i) => resolveMember(m, group.aliases?.[i]) === ip);
}
// номер сессии из строки o= предложения: по нему встречные предложения решают, кто уступает
function sdpSessionKey(sdpJson) {
  let sdp = "";
  try { sdp = JSON.parse(sdpJson)?.sdp || ""; } catch {}
  return sdpSessionId(sdpJson).padStart(24, "0") + sdp.length;
}
// одинаков у предложения и его повтора: в повторе только прибавились кандидаты
function sdpSessionId(sdpJson) {
  try { return /^o=\S+ (\d+) /m.exec(JSON.parse(sdpJson)?.sdp || "")?.[1] || ""; } catch { return ""; }
}
function queueMeshOffer(ip, sdp, group) {
  if (sdp.length > 64 * 1024 || group.id.length > 128) return;
  const now = Date.now();
  for (const [key, entry] of queuedMeshOffers) {
    if (now - entry.at > 180000) queuedMeshOffers.delete(key);
  }
  const key = JSON.stringify([group.id, group.session || "", ip]);
  if (queuedMeshOffers.size >= 64 && !queuedMeshOffers.has(key)) return;
  queuedMeshOffers.set(key, { ip, sdp, group: { id: group.id, session: group.session }, at: now });
}
function ensureGPC(peerIp) {
  if (gpc[peerIp]?.pc) return gpc[peerIp].pc;
  const c = new RTCPeerConnection(rtcConfig(peerIp));
  gpc[peerIp] = { pc: c };
  c.onicecandidate = (e) => {
    if (!e.candidate) return;
    invoke("sig_send", { peerIp, payload: { kind: "ice", from: myNick(), candidate: JSON.stringify(e.candidate) } }).catch(() => {});
  };
  c.ontrack = (e) => { attachRemoteVoice(peerIp, e.streams?.[0] || new MediaStream([e.track])); renderCallPanel(); };
  c.onconnectionstatechange = () => {
    if (gpc[peerIp]?.pc !== c) return;
    const p = peers.find((x) => x.ip === peerIp);
    const who = p ? dispName(p) : peerIp;
    if (c.connectionState === "connected") toast(`<svg class='ic' viewBox='0 0 24 24'><path d='M3,9v6h4l5,5V4L7,9Z'/><path d='M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z'/><path d='M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z'/></svg> ${esc(who)} в звонке`);
    if (c.connectionState === "failed") toast(`${esc(who)}: нет прямого соединения`, true);
    if (c.connectionState === "connected") { const back = !!gpc[peerIp].back; gpc[peerIp].back = false; void shareWithJoiner(peerIp, back); } // вошёл позже или вернулся — пусть видит показ
    renderCallPanel(); renderCallStage(); scheduleGroupCallState();
  };
  const audioStream = micTrackStream();
  micTracks().forEach((t) => { try { c.addTrack(t, audioStream); } catch {} });
  return c;
}
async function flushGin(ip) {
  const g = gpc[ip];
  if (!g?.pc?.remoteDescription) return;
  const buf = [...takeEarlyIce(ip), ...(ginBuf[ip] || [])]; ginBuf[ip] = [];
  for (const cd of buf) { try { await g.pc.addIceCandidate(JSON.parse(cd)); } catch {} }
}
function meshOfferPayload(group, roster, sdp, mesh) {
  const aliases = group.roster === roster && Array.isArray(group.aliases) ? group.aliases : rosterAliases(roster);
  return { kind: "call-offer", from: myNick(), sdp, group: { id: group.id, name: group.name, members: roster, aliases, initiator: group.initiator || myIp, session: group.session, mesh } };
}
async function offerTo(peerIp, group, roster, mesh = false) {
  if (gpc[peerIp]) return;
  const c = ensureGPC(peerIp);
  const offer = localDesc(await c.createOffer());
  await c.setLocalDescription(offer);
  if (groupCall !== group || gpc[peerIp]?.pc !== c) return;
  const sdp = JSON.stringify(offer);
  Object.assign(gpc[peerIp], { sentOffer: sdp, offeredAt: Date.now(), ringAt: Date.now(), mesh });
  await invoke("sig_send", { peerIp, payload: meshOfferPayload(group, roster, sdp, mesh) });
}
// своё предложение ещё ждёт ответа — переслать его же (могло потеряться)
function resendOffer(ip, call, exact = false) {
  const g = gpc[ip];
  if (!g?.sentOffer || g.pc.remoteDescription) return;
  g.offeredAt = Date.now();
  // Кандидаты к первому предложению могли уйти, пока у собеседника не было связи,
  // и потеряться. В текущем описании они уже собраны внутри — шлём его.
  const ld = g.pc.localDescription;
  // exact — встречное предложение: первое, скорее всего, дошло, и версии до 0.3.54
  // узнают повтор только по точному совпадению.
  const sdp = !exact && ld?.type === "offer" && ld.sdp ? JSON.stringify({ type: ld.type, sdp: ld.sdp }) : g.sentOffer;
  invoke("sig_send", { peerIp: ip, payload: meshOfferPayload(call, call.roster || call.members, sdp, true) }).catch(() => {});
}
async function startGroupCall(g) {
  if (!g?.members?.length) return toast("В группе нет участников", true);
  if (!groupCall && liveGroupCall(g.id)) return joinLiveGroupCall(g.id);
  if (currentCall || groupCall || pendingOffer || callSetupPeer) return toast("Сначала заверши текущий звонок или ответь на приглашение", true);
  if (noRtc()) return;
  endGroupCall(true); // before the mic starts: ending a call releases the mic
  callSetupPeer = myIp || g.id;
  try { await startMic(); } catch { requestMic(); return; }
  finally { callSetupPeer = null; }
  const roster = [...g.members];
  const aliases = rosterAliases(roster);
  const others = roster.map((m, i) => isMyAddr(m, aliases[i]) ? null : resolveMember(m, aliases[i]));
  const call = groupCall = { id: g.id, name: g.name, members: [...new Set(others.filter(Boolean))], initiator: myIp, starter: myNick(), session: crypto.randomUUID(), roster, aliases };
  showGroupUI();
  ringbackStart();
  toast(`Звоним группе «${g.name}»…`);
  await Promise.all(others.map(async (ip) => {
    if (!ip) return;
    try { await offerTo(ip, call, roster); } catch (e) { if (groupCall === call) toast(`${ip}: ${e}`, true); }
  }));
}
function startCallTimer() {
  callSec = 0;
  const t = $("#vb-time"); if (t) t.textContent = "00:00";
  clearInterval(callTimer);
  callTimer = setInterval(() => {
    callSec++;
    const el = $("#vb-time");
    if (el) el.textContent = `${String(Math.floor(callSec / 60)).padStart(2, "0")}:${String(callSec % 60).padStart(2, "0")}`;
  }, 1000);
}
function showGroupUI() {
  if (!activeCallStartedAt) {
    activeCallStartedAt = Date.now();
    activeCallDirection = groupCall?.initiator === myIp ? "outgoing" : "incoming";
    activeCallAnsweredAt = activeCallDirection === "incoming" ? activeCallStartedAt : 0;
  }
  callScreenOpen = true;
  bindSharesToCall(screenCallId(), groupCall?.members || []);
  startCallTimer(); renderConv(); renderCallPanel(); renderCallStage(); updateVoiceBar(); updateBusy();
  if (groupCall) { delete groupCallLive[groupCall.id]; scheduleGroupCallState(); }
}
async function acceptMeshOffer(ip, sdp) {
  const c = ensureGPC(ip);
  gpc[ip].offerSdp = sdp;
  await c.setRemoteDescription(linuxVoiceOffer(remoteDesc(sdp)));
  if (groupCall && !activeCallAnsweredAt) activeCallAnsweredAt = Date.now(); // кто-то вошёл в звонок
  await flushGin(ip);
  const ans = localDesc(await c.createAnswer());
  await c.setLocalDescription(ans);
  if (gpc[ip]?.pc === c) gpc[ip].answerSdp = JSON.stringify(ans);
  await invoke("sig_send", { peerIp: ip, payload: { kind: "call-answer", from: myNick(), sdp: JSON.stringify(ans) } });
}
function groupHasMember(gid, ip) {
  return !!groups.find((g) => g.id === gid)?.members.some((m) => groupPeerIp(m) === ip);
}
async function connectMeshPeer(ip, sdp, call) {
  if (groupCall !== call) return;
  if (gpc[ip]?.offerSdp === sdp) return; // то же предложение пришло второй раз (TCP, потом QUIC)
  if (!groupCallHasPeer(call, ip) && !groupHasMember(call.id, ip) && !call.heard?.has(ip)) return;
  const cur = gpc[ip];
  // Повтор предложения, на которое мы уже отвечаем: соединение то же. Новое здесь
  // разошлось бы с первым ответом, и разговор застревал на «подключается…».
  const id = sdpSessionId(sdp);
  if (id && cur?.offerSdp && sdpSessionId(cur.offerSdp) === id && !["failed", "closed"].includes(cur.pc.connectionState)) {
    if (cur.answerSdp && cur.pc.connectionState !== "connected") invoke("sig_send", { peerIp: ip, payload: { kind: "call-answer", from: myNick(), sdp: cur.answerSdp } }).catch(() => {});
    return;
  }
  // Его встречное предложение опоздало: наше он уже принял, и соединение есть.
  // Приняв и это, мы бы его разорвали. Если он и правда вошёл заново, то повторит.
  if (cur?.sentOffer && cur.pc.remoteDescription && Date.now() - cur.offeredAt < 5000 && sdpSessionKey(cur.sentOffer) < sdpSessionKey(sdp)
    && !["failed", "closed"].includes(cur.pc.connectionState)) return;
  if (cur?.pc && !cur.pc.remoteDescription) {
    // Встречные предложения (оба позвали друг друга): уступает тот, у кого номер
    // сессии больше. Победитель пересылает своё — проигравший примет его.
    if (cur.sentOffer && sdpSessionKey(cur.sentOffer) < sdpSessionKey(sdp)) { resendOffer(ip, call, true); return; }
    try { cur.pc.close(); } catch {}
    delete gpc[ip]; dropRemoteVoice(ip);
  } else if (cur?.pc) {
    // Соединение с ним уже было, а он прислал новое предложение: он вышел и
    // вернулся (его «отбой» мог потеряться). Старое соединение закрываем.
    try { cur.pc.close(); } catch {}
    delete gpc[ip]; dropRemoteVoice(ip);
  }
  if (gpc[ip]) return;
  call.left?.delete(ip);
  if (!call.members.includes(ip)) call.members.push(ip);
  // соединение новое (вернулся или перешёл на другое устройство): показ ему — заново
  if (cur?.pc?.remoteDescription) { ensureGPC(ip); gpc[ip].back = true; }
  try { await acceptMeshOffer(ip, sdp); }
  catch (err) { if (groupCall === call) toast(`${ip}: ${err}`, true); }
}
// ---------- идущий групповой звонок: видно всей группе, можно войти и вернуться ----------
// gid -> { session, name, initiator, by: { ip отправителя: { members, at } } }
const GROUP_LIVE_TTL = 45000;
// Звонок принят на другом своём устройстве: участники нам о нём не напоминают
// (для них мы уже в звонке), поэтому запись о нём не гаснет через 45 секунд.
const GROUP_LIVE_HOLD = 3 * 3600 * 1000;
const OWN_DEV = "own"; // в `by` — сведения от другого своего устройства
function liveGroupCall(gid) {
  const e = groupCallLive[gid]; if (!e) return null;
  const now = Date.now();
  const members = new Set();
  for (const [ip, r] of Object.entries(e.by)) {
    if (now - r.at > GROUP_LIVE_TTL && now > (e.hold || 0)) { delete e.by[ip]; continue; }
    if (ip !== OWN_DEV) members.add(groupPeerIp(ip));
    for (const m of r.members) members.add(groupPeerIp(m));
  }
  for (const ip of [myIp, ...myIps]) members.delete(ip);
  if (!members.size) { delete groupCallLive[gid]; return null; }
  return { ...e, members: [...members] };
}
function sendGroupCallState(call, active) {
  const g = groups.find((x) => x.id === call.id);
  const inCall = Object.keys(gpc).filter((ip) => groupMemberState(ip) === "in");
  const targets = new Set((g?.members || call.members).map(groupPeerIp));
  for (const ip of [myIp, ...myIps]) targets.delete(ip);
  if (active) for (const ip of inCall) targets.delete(ip); // они и так в звонке
  const payload = groupCallStatePayload(call, active);
  for (const ip of targets) invoke("sig_send", { peerIp: ip, payload }).catch(() => {});
  sendOwnGroupCall(call, active);
}
// Другим своим устройствам: в каком звонке это устройство (там появится
// «Присоединиться»). takeover — звонок перешёл сюда, остальные из него выходят.
function sendOwnGroupCall(call, active, takeover = false) {
  const members = Object.keys(gpc).filter((ip) => groupMemberState(ip) === "in").map((ip) => memberAliases(ip).find((a) => a.startsWith("sd-")) || ip);
  invoke("own_group_call", { state: { group: call.id, session: call.session || "", name: call.name || "", initiator: call.initiator || "", starter: call.starter || "", members: members.slice(0, 64), active, takeover } }).catch(() => {});
}
function onOwnGroupCall(v) {
  const gid = v?.group;
  if (!gid || !groups.some((g) => g.id === gid)) return;
  if (groupCall && groupCall.id === gid) {
    if (!v.active || !v.takeover || !sameGroupCall(groupCall, { id: gid, session: v.session || "" })) return;
    endGroupCall(true);
    toast("Звонок продолжается на другом устройстве");
  }
  let e = groupCallLive[gid];
  if (v.active) {
    if (!e || (v.session && e.session && e.session !== v.session)) e = groupCallLive[gid] = { since: Date.now(), session: v.session || "", name: v.name || "", initiator: v.initiator || "", by: {} };
    e.notified = true; // о своём же звонке не уведомляем
    if (v.starter) e.starter = v.starter;
    e.by[OWN_DEV] = { members: groupCallMembersOf(gid, v), at: Date.now() };
  } else if (e) {
    delete e.by[OWN_DEV];
    e.hold = 0; // то устройство вышло: дальше о звонке сообщают участники
  }
  renderGroups(); renderConv();
}
function groupCallStatePayload(call, active) {
  const inCall = Object.keys(gpc).filter((ip) => groupMemberState(ip) === "in");
  return { kind: "group-call-state", from: myNick(), group: call.id, session: call.session || "", name: call.name || "", initiator: call.initiator || "", members: [myIp, ...inCall].filter(Boolean).slice(0, 64), active };
}
// после перемен — через полсекунды, и раз в 15 секунд, пока звонок идёт
function scheduleGroupCallState() {
  if (!groupCall || groupStateTimer) return;
  groupStateTimer = setTimeout(() => {
    groupStateTimer = null;
    if (groupCall) sendGroupCallState(groupCall, true);
  }, 500);
}
// Отбой мог потеряться: соединение с участником пропало, и сам он больше не
// сообщает «я в звонке» — значит, вышел. Вернётся — его предложение примем.
function dropSilentPeers() {
  const now = Date.now();
  for (const [ip, at] of groupCall.heard || []) if (now - at > GROUP_LIVE_TTL) groupCall.heard.delete(ip);
  for (const [ip, g] of Object.entries(gpc)) {
    if (!["failed", "closed"].includes(g.pc?.connectionState)) { g.lostAt = 0; continue; }
    g.lostAt ||= now;
    if (now - g.lostAt >= 25000 && !groupCall.heard?.has(ip)) { dropGroupMember(ip); toast(`${callName(ip)} ${t("больше не в звонке")}`); }
  }
  if (!Object.keys(gpc).length && groupCall.members.length === 0) endGroupCall(true);
}
setInterval(() => {
  if (groupCall) dropSilentPeers();
  if (groupCall) sendGroupCallState(groupCall, true);
  // устаревшие звонки гаснут в списке групп и в шапке
  if (Object.keys(groupCallLive).length) { for (const gid of Object.keys(groupCallLive)) liveGroupCall(gid); renderGroups(); renderConv(); }
}, 15000);
// Участник нашего звонка сообщает «я в звонке», а связи с ним нет: его запрос
// потерялся, устарел или он узнал нас не по тому адресу. Соединяемся сами.
function healMeshPeer(ip, call) {
  if (groupCall !== call || !ip || isMyAddr(ip)) return;
  (call.heard ||= new Map()).set(ip, Date.now());
  if (!call.members.includes(ip)) call.members.push(ip);
  const cur = gpc[ip];
  const st = cur?.pc?.connectionState;
  if (st === "connected" || st === "disconnected" || st === "connecting") return;
  if (cur?.pc && !cur.pc.remoteDescription) {
    if (Date.now() - (cur.offeredAt || 0) > 8000) resendOffer(ip, call);
    return;
  }
  if (cur?.pc && st !== "failed" && st !== "closed") return; // ответ уже ушёл, ждём связь
  if (cur?.pc) { try { cur.pc.close(); } catch {} delete gpc[ip]; dropRemoteVoice(ip); }
  void offerTo(ip, call, call.roster || call.members, true).catch(() => {});
  renderCallPanel(); renderCallStage();
}
function onGroupCallState(v) {
  const gid = v?.group, ip = v?.ip;
  if (!gid || !ip || !groups.some((g) => g.id === gid)) return;
  if (groupCall && groupCall.id === gid) { // мы сами в этом звонке
    if (!sameGroupCall(groupCall, { id: gid, session: v.session || "" })) {
      if (v.active && emptyCallLosesTo(groupCall, v)) moveToLiveCall(gid, ip, v);
      return;
    }
    // left — уже сказал «вышел», а его отбой ещё в пути (см. endGroupCall)
    if (v.active) groupCall.left?.delete(ip); else (groupCall.left ||= new Set()).add(ip);
    if (v.active) healMeshPeer(ip, groupCall);
    else if (!gpc[ip]) dropGroupMember(ip); // вышел, а связаться с ним так и не успели
    return;
  }
  let e = groupCallLive[gid];
  if (v.active) {
    if (!e || (v.session && e.session && e.session !== v.session)) e = groupCallLive[gid] = { since: Date.now(), session: v.session || "", name: v.name || "", initiator: v.initiator || "", by: {} };
    if (v.name) e.name = v.name;
    e.by[ip] = { members: groupCallMembersOf(gid, v), at: Date.now() };
  } else if (e) {
    delete e.by[ip];
    for (const r of Object.values(e.by)) r.members = r.members.filter((m) => groupPeerIp(m) !== ip);
  }
  const live = liveGroupCall(gid);
  // звонок только начался и звонит приглашением — сообщаем, когда в нём уже говорят
  if (live && live.members.length >= 2 && !groupCallLive[gid].notified && !inVoice() && pendingOffer?.group?.id !== gid) {
    groupCallLive[gid].notified = true;
    const g = groups.find((x) => x.id === gid);
    toast(`${t("Идёт звонок в группе")} «${g?.name || live.name || "Группа"}»`);
    playNotifySound(); pingHidden();
  }
  renderGroups(); renderConv();
}
// Мы позвонили в группу заново (после обрыва связи не знали, что звонок идёт), а в
// ней уже говорят. Пока к нам никто не подключился, переходим в тот звонок.
// Два пустых звонка сразу: уступает тот, у кого номер сессии больше.
// В звонок зовём только тех, кто и правда в этой группе: список в сообщении пишет отправитель.
function groupCallMembersOf(gid, v) {
  return Array.isArray(v.members) ? v.members.filter((m) => typeof m === "string" && (isMyAddr(m) || groupHasMember(gid, groupPeerIp(m)))) : [];
}
function emptyCallLosesTo(call, v) {
  if (Object.values(gpc).some((x) => x.pc?.remoteDescription) || call.heard?.size) return false;
  const theirs = groupCallMembersOf(call.id, v).length;
  return theirs >= 2 || String(v.session || "") < String(call.session || "");
}
function moveToLiveCall(gid, ip, v) {
  const live = new Set([ip, ...groupCallMembersOf(gid, v).map(groupPeerIp)]);
  // кому наш новый звонок ещё звонит — отбой, они позовутся из идущего звонка
  for (const x of Object.keys(gpc)) {
    if (!live.has(x)) invoke("sig_send", { peerIp: x, payload: { kind: "call-hangup", from: myNick() } }).catch(() => {});
  }
  activeCallStartedAt = activeCallAnsweredAt = 0; // наш пустой звонок в историю не пишем
  endGroupCall(true);
  groupCallLive[gid] = { notified: true, since: Date.now(), session: v.session || "", name: v.name || "", initiator: v.initiator || "", by: { [ip]: { members: [...live], at: Date.now() } } };
  toast("В группе уже идёт звонок — входим в него");
  void joinLiveGroupCall(gid);
}
async function joinLiveGroupCall(gid) {
  if (pendingOffer?.group?.id === gid) {
    $("#call-modal").classList.add("hidden"); ringbackStop(); incomingRingtoneStop();
    return joinGroupCall(pendingOffer);
  }
  const live = liveGroupCall(gid);
  if (!live) { renderConv(); return toast("Звонок уже закончился", true); }
  if (currentCall || groupCall || pendingOffer || callSetupPeer) return toast("Сначала заверши текущий звонок или ответь на приглашение", true);
  if (noRtc()) return;
  endGroupCall(true); // before the mic starts: ending a call releases the mic
  callSetupPeer = myIp || gid;
  try { await startMic(); } catch { requestMic(); return; }
  finally { callSetupPeer = null; }
  if (currentCall || groupCall) return;
  const g = groups.find((x) => x.id === gid);
  const roster = [...new Set([...live.members, myIp].filter(Boolean))];
  const call = groupCall = { id: gid, name: g?.name || live.name || "Группа", members: live.members.slice(), initiator: live.initiator || live.members[0], starter: live.starter || starterName(live.initiator), session: live.session || "", roster, aliases: rosterAliases(roster) };
  call.takeover = true; // если звонок шёл на другом своём устройстве — он переходит сюда
  showGroupUI();
  toast("Входим в звонок…");
  // кто ещё был в приглашении: в звонке они или нет, неизвестно; кто не в нём, промолчит
  const ask = (live.ask || []).filter((ip) => !live.members.includes(ip) && !isMyAddr(ip) && groupHasMember(gid, ip));
  await Promise.all([...live.members, ...ask].map(async (ip) => {
    try { await offerTo(ip, call, roster, true); } catch (e) { if (groupCall === call) toast(`${ip}: ${e}`, true); }
  }));
  // никто не ответил — звонок, видимо, уже закончился
  setTimeout(() => {
    if (groupCall !== call || Object.values(gpc).some((x) => x.pc.remoteDescription)) return;
    toast("Никто не ответил — звонок уже закончился", true);
    activeCallStartedAt = activeCallAnsweredAt = 0; // не поговорили — в чат не пишем
    endGroupCall(true);
  }, 15000);
}
async function joinGroupCall(invitation) {
  const { group: gref, ip: viaIp, sdp: viaSdp } = invitation;
  if (callSetupPeer) return;
  if (noRtc()) {
    pendingOffer = null;
    invoke("sig_send", { peerIp: viaIp, payload: { kind: "call-hangup", from: myNick() } }).catch(() => {});
    return;
  }
  endGroupCall(true); // before the mic starts: ending a call releases the mic
  callSetupPeer = viaIp;
  try { await startMic(); }
  catch {
    if (pendingOffer === invitation) {
      pendingOffer = null;
      invoke("sig_send", { peerIp: viaIp, payload: { kind: "call-hangup", from: myNick() } }).catch(() => {});
      requestMic();
    }
    return;
  }
  finally { callSetupPeer = null; }
  if (pendingOffer !== invitation) { stopMic(); return; }
  pendingOffer = null;
  const roster = Array.isArray(gref.members) ? gref.members : [];
  const aliases = rosterAliases(roster, gref.aliases);
  const resolved = roster.map((m, i) => isMyAddr(m, aliases[i]) ? null : resolveMember(m, aliases[i]));
  const members = [...new Set([...resolved.filter(Boolean), viaIp])];
  const call = groupCall = { id: gref.id, name: gref.name || "Группа", members, initiator: gref.initiator || viaIp, starter: invitation.from || "", session: gref.session || "", roster, aliases };
  showGroupUI();
  try { await acceptMeshOffer(viaIp, viaSdp); }
  catch (e) { if (groupCall === call) { toast(`Не вступил: ${e}`, true); endGroupCall(); } return; }
  if (groupCall !== call) return;
  for (const [key, entry] of queuedMeshOffers) {
    if (!sameGroupCall(call, entry.group)) continue;
    queuedMeshOffers.delete(key);
    if (Date.now() - entry.at <= 180000) void connectMeshPeer(entry.ip, entry.sdp, call);
  }
  // Compare addresses from the host's roster so exactly one side makes each offer.
  // Кого так не позвали (запрос потерялся) — соединит healMeshPeer по их «я в звонке».
  const meIdx = roster.findIndex((m, i) => isMyAddr(m, aliases[i]));
  const me = meIdx >= 0 ? roster[meIdx] : myIp;
  await Promise.all(roster.map(async (m, i) => {
    const ip = resolved[i];
    if (!ip || ip === viaIp || m === call.initiator || (me && me >= m)) return;
    try { await offerTo(ip, call, roster, true); } catch (e) { if (groupCall === call) toast(`${ip}: ${e}`, true); }
  }));
}
function endGroupCall(silent) {
  const endedGroup = groupCall;
  if (endedGroup) {
    const stayed = Object.keys(gpc).filter((ip) => groupMemberState(ip) === "in" && !endedGroup.left?.has(ip));
    sendGroupCallState(endedGroup, false);
    // остальные ещё говорят — в звонок можно вернуться кнопкой «Войти в звонок»
    if (stayed.length) {
      const by = {};
      for (const ip of stayed) by[ip] = { members: [ip], at: Date.now() };
      groupCallLive[endedGroup.id] = { notified: true, since: Date.now(), starter: endedGroup.starter, session: endedGroup.session || "", name: endedGroup.name, initiator: endedGroup.initiator, by };
    }
    clearTimeout(groupStateTimer); groupStateTimer = null;
  }
  if (endedGroup && activeCallStartedAt) {
    const status = activeCallAnsweredAt ? "completed" : "unanswered";
    saveCallRecord({ direction: activeCallDirection, peer: endedGroup.name || endedGroup.id, chat: `g:${endedGroup.id}`, starter: endedGroup.starter, group: true, status, participants: endedGroup.members, startedAt: activeCallStartedAt, durationFrom: activeCallAnsweredAt });
    activeCallStartedAt = activeCallAnsweredAt = 0;
  }
  const hadCall = !!endedGroup || Object.keys(gpc).length > 0;
  ringbackStop();
  if (endedGroup) void closeScreensForCall(`group:${endedGroup.id}`, endedGroup.members);
  for (const ip of Object.keys(gpc)) {
    try { gpc[ip].pc.close(); } catch {}
    dropRemoteVoice(ip);
  }
  gpc = {}; ginBuf = {}; groupCall = null;
  try { wtEndCall(); } catch (e) { console.error("watch end", e); }
  monDrop("me");
  if (!currentCall) {
    clearInterval(callTimer);
    const t = $("#vb-time"); if (t) t.textContent = "00:00";
    $("#call-panel").classList.add("hidden");
  }
  if (hadCall && !silent) toast("Групповой звонок завершён");
  stopMic(); // also covers the silent end when the last peer leaves
  updateVoiceBar(); renderConv(); renderCallPanel(); renderCallStage(); updateBusy();
}
let groupLeaveInFlight = false;
async function hangupGroup() {
  if (groupLeaveInFlight) return;
  groupLeaveInFlight = true;
  const targets = groupCall ? [...new Set(groupCall.members)].filter((m) => m && m !== myIp && gpc[m]) : [];
  endGroupCall();
  try {
    const sends = targets.map((m) => invoke("sig_send", { peerIp: m, payload: { kind: "call-hangup", from: myNick() } }).catch(() => {}));
    await Promise.race([Promise.allSettled(sends), new Promise((r) => setTimeout(r, 1500))]);
  } finally { groupLeaveInFlight = false; }
}
async function leaveCallsBeforeClose() {
  if (pendingOffer) await closePendingOffer("declined", true);
  if (groupCall) await hangupGroup();
  if (currentCall) await hangup(currentCall);
  ringbackStop();
}
let closeInProgress = false;
async function closeAppWindow(quit = false) {
  if (closeInProgress) return;
  closeInProgress = true;
  try {
    await leaveCallsBeforeClose();
    stopVoiceRecording(quit);
    await invoke(quit ? "win_quit" : "win_hide");
    if (!quit) closeInProgress = false;
  } catch (e) {
    closeInProgress = false;
    toast("Не удалось закрыть приложение: " + e, true);
  }
}

// качество демонстрации: низкое — для слабого канала, высокое — для локалки
const SHARE_Q = {
  low: { w: 1280, h: 720, fps: 15, br: 900000, label: "низкое" },
  medium: { w: 1920, h: 1080, fps: 30, br: 2200000, label: "среднее" },
  high: { w: 1920, h: 1080, fps: 60, br: 4500000, label: "высокое" },
};
function shareQ() { return SHARE_Q[settings.share_quality] || SHARE_Q.medium; }
// ---------- screenshare ----------
let myShares = {}, views = {}, sinBuf = {};
const stageTiles = {};
function screenCallId() {
  if (groupCall) return `group:${groupCall.id}`;
  if (currentCall) return `call:${[myIp, currentCall].sort().join(":")}`;
  return "";
}
function bindSharesToCall(callId, members) {
  if (!callId) return;
  for (const share of Object.values(myShares)) {
    if (!share.callId && (share.targets || []).some((ip) => members.includes(ip))) share.callId = callId;
  }
}
async function closeScreensForPeer(ip) {
  if (!ip) return;
  for (const [id, share] of Object.entries(myShares)) {
    const connection = share.pcs?.[ip];
    if (!connection) continue;
    invoke("sig_send", { peerIp: ip, payload: { kind: "screen-stop", from: myNick(), share_id: id } }).catch(() => {});
    try { connection.close(); } catch {}
    delete share.pcs[ip];
    delete share.pcsAt?.[ip];
    share.targets = (share.targets || []).filter((target) => target !== ip);
    if (!Object.keys(share.pcs).length) await stopShare(id, false);
  }
  for (const [id, view] of Object.entries(views)) {
    if (view.ip === ip) {
      invoke("sig_send", { peerIp: ip, payload: { kind: "screen-stop", from: myNick(), share_id: id, request: true } }).catch(() => {});
      closeView(id, true);
    }
  }
}
async function closeScreensForCall(callId, peersToClose = []) {
  if (callId) {
    for (const [id, share] of Object.entries(myShares)) if (share.callId === callId) await stopShare(id);
    for (const [id, view] of Object.entries(views)) if (view.callId === callId) closeView(id, true);
  }
  for (const ip of peersToClose) await closeScreensForPeer(ip);
}
function shareTargets() {
  const on = (ip) => peers.find((p) => p.ip === ip)?.online;
  if (groupCall) return groupCall.members.filter(on);
  if (currentCall) return [currentCall];
  if (selGroup) return (curGroup()?.members || []).filter(on);
  if (selectedIp) return [selectedIp];
  return [];
}
let phoneScreenSource = null; // Android: () => Promise<MediaStream> (mobile.js)
async function startScreen() {
  if (noRtc()) return;
  const screens = Object.entries(myShares).filter(([, s]) => s.kind !== "camera");
  if (screens.length) {
    if (!await askConfirm("Остановить все свои демонстрации?", "", "Остановить")) return;
    for (const [id] of screens) await stopShare(id);
    updateScreenBtn(); return;
  }
  // Android: WebView не захватывает экран — поток даёт телефон (mobile.js)
  if (phoneScreenSource) {
    let phoneStream = null;
    try { phoneStream = await phoneScreenSource(); }
    catch (e) { return toast("Демонстрация отменена: " + (e?.message || e), true); }
    if (!phoneStream) return;
    await startShareStream(phoneStream, `Экран • ${myNick()}`, false, "screen", "no-audio-android");
    updateScreenBtn();
    return;
  }
  const q = shareQ();
  const videoC = { width: { max: q.w }, height: { max: q.h }, frameRate: { max: q.fps } };
  // Эхо-фикс: audio: true захватывает весь системный loopback ПК, включая голоса
  // участников звонка, играющие на динамиках демонстранта. restrictOwnAudio
  // (Chromium 111+, под капотом WASAPI process loopback с исключением своего
  // дерева процессов) отрезает звук самого SafeDrop, игра/видео остаются.
  let stream, withAudio = false, audioMode = "off";
  const picker = (audio) => navigator.mediaDevices.getDisplayMedia({ video: videoC, audio });
  try {
    if (hostOs !== "windows") {
      // Linux: WebKitGTK и Electron не захватывают системный звук; Electron выбирает экран в main/портале.
      stream = await picker(false);
      audioMode = "no-audio-linux";
    } else if (navigator.mediaDevices.getSupportedConstraints?.().restrictOwnAudio) {
      stream = await picker({ restrictOwnAudio: true });
      withAudio = stream.getAudioTracks().length > 0;
      audioMode = withAudio ? "restrict-own" : "no-audio-checked";
      const at = stream.getAudioTracks()[0];
      console.info("[share] аудиотрек демонстрации:", audioMode, at ? at.getSettings() : "нет");
    } else {
      const noAudio = await askConfirm(
        "Звук демонстрации с эхом",
        "Версия WebView2 здесь не умеет вырезать голоса звонка из системного звука демонстрации. Показать без звука? (Отмена → показать со звуком, но собеседников будет слышно в демонстрации — лучше наушники.)",
        "Без звука",
      );
      if (noAudio) {
        stream = await picker(false);
        toast("Без системного звука — в следующий раз включи «Поделиться звуком» в окне выбора");
      } else {
        stream = await picker(true);
        withAudio = stream.getAudioTracks().length > 0;
        audioMode = "loopback-full";
      }
      console.info("[share] аудиотрек демонстрации:", audioMode);
    }
  } catch (e) {
    // Electron на отмену выбора экрана отвечает AbortError
    if (e?.name === "NotAllowedError" || (isElectron && e?.name === "AbortError")) return toast("Демонстрация отменена", true);
    console.warn("[share] getDisplayMedia с ограничением аудио не сработал:", e);
    try {
      stream = await picker(false);
      audioMode = "fallback-no-audio";
      withAudio = false;
      toast("Без системного звука — в следующий раз включи «Поделиться звуком» в окне выбора");
    } catch { return toast("Демонстрация отменена", true); }
  }
  await startShareStream(stream, `Экран • ${myNick()}`, withAudio, "screen", audioMode);
}
async function startCamera() {
  if (noRtc()) return;
  const activeCam = Object.entries(myShares).find(([, s]) => s.kind === "camera");
  if (activeCam) { await stopShare(activeCam[0]); updateCameraBtn(); return; }
  const targets = shareTargets();
  if (!targets.length) return toast("Некому показать: выбери контакт/группу или позвони", true);
  let stream;
  try {
    stream = await cameraStream();
  } catch (e) { return toast("Камера недоступна: " + (e?.message || e), true); }
  await startShareStream(stream, `Камера • ${myNick()}`, false, "camera");
  updateCameraBtn();
}
function updateCameraBtn() {
  const b = $("#vb-cam"); if (!b) return;
  const on = Object.values(myShares).some((s) => s.kind === "camera");
  b.disabled = false;
  b.classList.toggle("off", on);
  b.title = on ? "Выключить камеру" : "Включить камеру";
  syncCallScreenControls();
}
// Видео — VP8 первым. WebKitGTK (GStreamer) сам предлагает H264, а его поток
// WebView2 на Windows не показывал. VP8 одинаково умеют обе стороны; Chromium и
// так ставит его первым. Звук не трогаем: после setCodecPreferences WebKitGTK
// пишет Opus как «opus/48000» без каналов, Chromium его отвергает и уходит в G722.
function preferCodecs(conn) {
  try {
    const caps = RTCRtpSender.getCapabilities?.("video")?.codecs || [];
    const vp8 = caps.filter((c) => /\/vp8$/i.test(c.mimeType));
    if (!vp8.length) return;
    const order = [...vp8, ...caps.filter((c) => !/\/vp8$/i.test(c.mimeType))];
    for (const t of conn.getTransceivers()) {
      const k = t.sender?.track?.kind || t.receiver?.track?.kind;
      if (k === "video") { try { t.setCodecPreferences(order); } catch {} }
    }
  } catch {}
}
async function startShareStream(stream, label, withAudio, kind = "screen", audioMode = "") {
  const targets = shareTargets();
  if (!targets.length) { stream.getTracks().forEach((track) => track.stop()); return toast("Некому показать: выбери контакт/группу или позвони", true); }
  let callId = screenCallId();
  if (!callId && screenCallId() && targets.some((ip) => shareTargets().includes(ip))) callId = screenCallId();
  if (callId && callId !== screenCallId()) {
    stream.getTracks().forEach((track) => track.stop());
    return toast("Звонок завершился, демонстрация не запущена", true);
  }
  const shareId = "sh-" + Date.now().toString(36);
  myShares[shareId] = { stream, pcs: {}, pcsAt: {}, label, targets, callId, kind, audioMode, withAudio };
  stream.getVideoTracks()[0]?.addEventListener("ended", () => stopShare(shareId));
  for (const ip of targets) await offerShareTo(shareId, ip);
  // плитка «мой экран» — рядом с людьми в звонке, а не только во вкладке «Экраны»
  updateScreenBtn(); updateCameraBtn(); renderStages(); renderCallStage(); updateBusy();
  toast(`<svg class='ic' viewBox='0 0 24 24'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> ${kind === "camera" ? "Камера включена" : "Показываешь экран"} (${targets.length})${withAudio ? " со звуком" : ""}`);
}
// показ одному зрителю: своё соединение и своё предложение
async function offerShareTo(shareId, ip) {
  const share = myShares[shareId]; if (!share) return;
  const { stream, label, withAudio, callId } = share;
  {
    try {
      const c = new RTCPeerConnection(rtcConfig(ip));
      share.pcs[ip] = c;
      share.pcsAt[ip] = Date.now();
      const senders = [];
      stream.getTracks().forEach((t) => { try { senders.push(c.addTrack(t, stream)); } catch {} });
      // режем битрейт под качество (на ретрансляции Radmin высокое может висеть)
      const qb = shareQ().br;
      for (const s of senders) {
        try {
          if (s.track?.kind === "video") {
            const p = s.getParameters();
            p.encodings = [{ maxBitrate: qb }];
            if ("degradationPreference" in p) p.degradationPreference = qb >= 2000000 ? "maintain-resolution" : "maintain-framerate";
            await s.setParameters(p);
          }
        } catch {}
      }
      c.onicecandidate = (e) => {
        if (e.candidate) invoke("sig_send", { peerIp: ip, payload: { kind: "screen-ice", from: myNick(), share_id: shareId, candidate: JSON.stringify(e.candidate) } }).catch(() => {});
      };
      if (webkitLinux()) preferCodecs(c);
      const offer = localDesc(await c.createOffer());
      await c.setLocalDescription(offer);
      await invoke("sig_send", { peerIp: ip, payload: { kind: "screen-offer", from: myNick(), sdp: JSON.stringify(offer), share_id: shareId, label, with_audio: withAudio, call_id: callId } });
    } catch (e) { toast(`${ip}: ${e}`, true); }
  }
}
// Участник вошёл в звонок позже или вернулся после обрыва — шлём ему идущие показы этого звонка.
async function shareWithJoiner(ip, again = false) {
  const callId = screenCallId();
  if (!callId || !ip) return;
  let sent = false;
  for (const [id, share] of Object.entries(myShares)) {
    if (share.callId !== callId) continue;
    const old = share.pcs[ip];
    if (old && !again && !["failed", "closed", "disconnected"].includes(old.connectionState)) continue;
    if (old) { try { old.close(); } catch {} delete share.pcs[ip]; delete share.pcsAt[ip]; }
    if (!(share.targets || []).includes(ip)) share.targets = [...(share.targets || []), ip];
    await offerShareTo(id, ip);
    sent = true;
  }
  if (sent) { renderStages(); renderCallStage(); updateBusy(); }
}
function updateScreenBtn() {
  syncCallScreenControls();
}
async function stopShare(shareId, notifyPeers = true) {
  const s = myShares[shareId]; if (!s) return;
  // сначала убираем из списков, чтобы плитка исчезла при любом исходе
  delete myShares[shareId];
  delete stageTiles[shareId];
  try {
    if (notifyPeers) for (const ip of Object.keys(s.pcs)) invoke("sig_send", { peerIp: ip, payload: { kind: "screen-stop", from: myNick(), share_id: shareId } }).catch(() => {});
    for (const ip of Object.keys(s.pcs)) { try { s.pcs[ip].close(); } catch {} }
    try { s.stream.getTracks().forEach((t) => t.stop()); } catch {}
  } finally {
    updateScreenBtn(); updateCameraBtn();
    renderStages(); renderShareList(); renderCallStage(); updateBusy();
  }
  toast("Показ остановлен <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>");
  renderStages(); renderShareList(); renderCallStage();
  const n = Object.keys(myShares).length + Object.keys(views).length;
  $("#screens-badge").textContent = n ? `• ${n}` : "";
}
$("#btn-close-all-shares").onclick = async () => {
  for (const id of Object.keys(myShares)) await stopShare(id);
  for (const id of Object.keys(views)) closeView(id);
  toast("Все показы закрыты");
};
$("#btn-share-dbg").onclick = () => {
  const lines = [];
  lines.push(`myShares: ${Object.keys(myShares).length}, views: ${Object.keys(views).length}, tiles in map: ${Object.keys(stageTiles).length}, tiles in DOM: ${document.querySelectorAll("#stages > .stage").length}`);
  for (const [sid, s] of Object.entries(myShares)) {
    const pcs = Object.entries(s.pcs).map(([ip, c]) => `${ip}:${c.connectionState}`).join(", ") || "нет зрителей";
    const vt = s.stream ? s.stream.getVideoTracks().map((t) => t.readyState).join(",") : "no stream";
    const at = s.stream ? s.stream.getAudioTracks().map((t) => t.readyState).join(",") : "нет";
    lines.push(`Мой ${sid}${s.audioMode ? ` [аудио: ${s.audioMode}]` : ""}: ${pcs} | видео: ${vt} | звук: ${at}`);
  }
  for (const [sid, v] of Object.entries(views)) {
    const tracks = v.stream ? [...v.stream.getTracks()].map((t) => `${t.kind}:${t.readyState}`).join(",") : "no stream";
    const tile = stageTiles[sid];
    const rs = tile?.querySelector("video")?.readyState;
    lines.push(`Просмотр ${sid} (${v.label}): pc=${v.pc?.connectionState}, треки=[${tracks}], video=${rs}`);
  }
  showHelp("Диагностика экранов", `<div class="muted left">${lines.map((l) => esc(l)).join("<br>")}<br><br>Если плитки висят — пришли скрин этого окна.</div>`);
};
// Показ открывается сам только от участника нашего звонка. Предложение может
// обогнать вход в звонок, поэтому немного ждём. Показ без звонка (выбран контакт
// или группа) — с вопросом; незнакомцу, которому мы не писали, не отвечаем.
const screenAsks = new Set();
const SCREEN_WAIT_MS = 20000;
async function screenAllowed({ ip, call_id, share_id }) {
  if (callHasIp(ip) || views[share_id]?.ip === ip) return true;
  if (call_id) {
    const until = Date.now() + SCREEN_WAIT_MS;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 250));
      if (callHasIp(ip)) return true;
    }
    return false;
  }
  const keys = [ip, ...groups.filter((g) => g.members?.includes(ip)).map((g) => "g:" + g.id)];
  let known = false;
  for (const k of keys) { // неоткрытые чаты в окно не загружены — спрашиваем ядро
    const rows = chats[k] || await invoke("get_chat", { peerIp: k }).catch(() => []);
    if (rows.some((m) => m.from_me && !m.restored)) { known = true; break; } // restored — вернулось из его же истории
  }
  if (!known) return false;
  if (screenAsks.size || confirmRes) return false; // одно окно за раз, чужой вопрос не перебиваем
  screenAsks.add(share_id);
  try {
    return await askConfirm(`${callName(ip)} хочет показать тебе экран`, "", "Смотреть");
  } finally { screenAsks.delete(share_id); }
}
async function acceptScreenView(offer) {
  if (!await screenAllowed(offer) || endedShares.has(`${offer.ip}|${offer.share_id}`)) return;
  const { ip, sdp, share_id, label, call_id } = offer;
  const had = views[share_id];
  if (had) {
    // тот же показ заново от того же человека (связь пропадала) — старый просмотр меняем на новый
    if (had.ip !== ip || had.offerSdp === sdp) return;
    closeView(share_id, true);
  }
  const c = new RTCPeerConnection(rtcConfig(ip));
  const stream = new MediaStream();
  views[share_id] = { pc: c, ip, offerSdp: sdp, label: label || `Экран • ${ip}`, callId: call_id || "", stream, volume: 100, muted: false, inbuf: takeEarlyIce("s:" + share_id), createdAt: Date.now(), firstTrackAt: 0 };
  c.ontrack = (e) => {
    try { stream.addTrack(e.track); } catch {}
    if (e.track.kind === "audio") {
      attachShareAudio(share_id, e.track);
    }
    try {
      // трек замолчал (показ убит на той стороне, а сессия жива) — через 6с закрываем
      e.track.onmute = () => {
        setTimeout(() => {
          const vv = views[share_id];
          if (!vv) return;
          const stillMuted = [...vv.stream.getTracks()].every((t) => t.muted || t.readyState === "ended");
          if (stillMuted) { closeView(share_id); toast("<svg class='ic' viewBox='0 0 24 24'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> Поток заглох — показ закрыт", true); }
        }, 6000);
      };
    } catch {}
    const vv = views[share_id]; if (vv && !vv.firstTrackAt) vv.firstTrackAt = Date.now(); renderStages();
  };
  c.onicecandidate = (e) => {
    if (e.candidate) invoke("sig_send", { peerIp: ip, payload: { kind: "screen-ice", from: myNick(), share_id, candidate: JSON.stringify(e.candidate) } }).catch(() => {});
  };
  await c.setRemoteDescription(remoteDesc(sdp));
  const buf = views[share_id].inbuf; views[share_id].inbuf = [];
  for (const cd of buf) { try { await c.addIceCandidate(JSON.parse(cd)); } catch {} }
  const ans = localDesc(await c.createAnswer());
  await c.setLocalDescription(ans);
  await invoke("sig_send", { peerIp: ip, payload: { kind: "screen-answer", from: myNick(), share_id, sdp: JSON.stringify(ans) } });
  renderStages();
  renderCallStage(); updateBusy();
  toast(`<svg class='ic' viewBox='0 0 24 24'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> ${views[share_id].label} — нажми <svg class='ic' viewBox='0 0 24 24'><path d='M8,5v14l11-7z'/></svg> на плитке, чтобы смотреть со звуком`);
}
function closeView(shareId, silent) {
  try { if (watchId === shareId) closeWatchModal(); } catch {}
  const v = views[shareId];
  delete views[shareId]; delete stageTiles[shareId];
  dropShareAudio(shareId);
  try {
    if (v) { try { v.pc.close(); } catch {} }
  } finally {
    renderStages(); renderShareList(); renderCallStage(); updateBusy();
  }
  if (!silent) toast("Просмотр закрыт");
}
// ---------- просмотр как в Discord: клик ▶ → большой оверлей со звуком ----------
let watchId = null;
let detachedWatchId = null;
const shareAudioGains = {};
function attachShareAudio(id, track) {
  const ctx = ampEnsure();
  if (!ctx || !track || track.readyState === "ended") return;
  dropShareAudio(id);
  try {
    // Build the gain directly from the received audio track. This avoids the
    // media-element routing that caused the stream slider to act like mute.
    const source = ctx.createMediaStreamSource(new MediaStream([track]));
    const gain = ctx.createGain();
    source.connect(gain); gain.connect(ctx.destination);
    shareAudioGains[id] = { source, gain };
    applyViewVolume(id);
  } catch (e) { console.warn("Не удалось подключить регулировку звука экрана", e); }
}
function dropShareAudio(id) {
  const rec = shareAudioGains[id];
  if (rec) {
    try { rec.source.disconnect(); } catch {}
    try { rec.gain.disconnect(); } catch {}
    delete shareAudioGains[id];
  }
}
function openWatch(id, fullscreen) {
  const V = views[id]; if (!V) return;
  const previousWatchId = watchId;
  const video = $("#watch-video");
  if (document.pictureInPictureElement === video) {
    detachedWatchId = null;
    document.exitPictureInPicture().catch(() => {});
  }
  watchId = id;
  $("#mini-watch").classList.add("hidden");
  $("#mini-watch-video").srcObject = null;
  if (previousWatchId && previousWatchId !== id) applyViewVolume(previousWatchId);
  $("#watch-label").textContent = V.label;
  const mv = video;
  mv.muted = true;
  if (mv.srcObject !== V.stream) mv.srcObject = V.stream;
  applyViewVolume(id);
  const modal = $("#watch-modal");
  modal.classList.remove("hidden");
  if (fullscreen !== undefined) {
    modal.classList.toggle("watch-fullscreen", !!fullscreen);
    $("#watch-fs").title = fullscreen ? "Выйти из полноэкранного" : "На весь экран";
  }
  mv.play().catch((e) => { if (e?.name !== "AbortError") toast("Не удалось воспроизвести: " + e, true); });
  const ctx = ampEnsure();
  try { if (settings.speaker_id && typeof ctx?.setSinkId === "function") ctx.setSinkId(settings.speaker_id).catch(() => {}); } catch {}
  if (ctx?.state === "suspended") ctx.resume().catch(() => {});
}
function closeWatchModal() {
  const previousWatchId = watchId;
  $("#watch-modal").classList.add("hidden");
  $("#watch-modal").classList.remove("watch-fullscreen");
  $("#watch-fs").title = "На весь экран";
  $("#mini-watch").classList.add("hidden");
  const mini = $("#mini-watch-video");
  try { mini.pause(); } catch {}
  mini.srcObject = null;
  const mv = $("#watch-video");
  if (document.pictureInPictureElement === mv) document.exitPictureInPicture().catch(() => {});
  try { mv.pause(); } catch {}
  mv.removeAttribute("src"); mv.srcObject = null;
  watchId = null;
  if (previousWatchId) applyViewVolume(previousWatchId);
  renderCallStage();
}
function minimizeWatch() {
  const id = watchId, V = views[id];
  if (!id || !V) return;
  const mv = $("#watch-video"), mini = $("#mini-watch-video");
  try { mv.pause(); } catch {}
  mini.srcObject = V.stream;
  mini.play().catch(() => {});
  $("#mini-watch-label").textContent = V.label;
  $("#mini-watch").classList.remove("hidden");
  $("#watch-modal").classList.add("hidden");
  $("#watch-modal").classList.remove("watch-fullscreen");
  applyViewVolume(id);
}
$("#mini-watch-restore").onclick = () => { if (watchId) openWatch(watchId); };
$("#mini-watch-close").onclick = closeWatchModal;
$("#mini-watch-video").onclick = () => { if (watchId) openWatch(watchId); };
async function detachWatchWindow() {
  const id = watchId;
  const video = $("#watch-video");
  if (!id || !views[id]) return;
  if (!document.pictureInPictureEnabled || typeof video.requestPictureInPicture !== "function") {
    toast("Отдельное окно просмотра не поддерживается этой версией WebView", true);
    return;
  }
  try {
    await video.requestPictureInPicture();
    detachedWatchId = id;
    $("#watch-modal").classList.add("hidden");
    toast("Просмотр открыт отдельно — окно можно перетаскивать между экранами");
  } catch (e) { toast("Не удалось открыть отдельное окно: " + (e?.message || e), true); }
}
$("#watch-video").addEventListener("leavepictureinpicture", () => {
  const id = detachedWatchId;
  detachedWatchId = null;
  if (!id || watchId !== id) return;
  const video = $("#watch-video");
  try { video.pause(); } catch {}
  video.removeAttribute("src"); video.srcObject = null;
  watchId = null;
  applyViewVolume(id);
});
function applyViewVolume(id) {
  const V = views[id]; if (!V) return;
  // Only the currently opened screen viewer should produce stream audio.
  // Keep stream gain independent from every participant's voice gain.
  const pct = (watchId !== id || V.muted || deafened) ? 0 : V.volume;
  const audioGain = shareAudioGains[id]?.gain;
  if (audioGain) {
    try {
      audioGain.gain.setTargetAtTime(pct / 100, ampCtx.currentTime, 0.025);
      if (ampCtx.state === "suspended") ampCtx.resume().catch(() => {});
    } catch {}
  }
  if (watchId === id) {
    const mv = $("#watch-video");
    mv.muted = true;
    const wv = $("#watch-vol");
    if (document.activeElement !== wv) wv.value = V.muted ? 0 : V.volume;
    $("#watch-mute").innerHTML = V.muted ? '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' : '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg>';
  }
  const row = document.querySelector(`#cp-shares [data-view="${id}"]`);
  if (row) {
    const r = row.querySelector("input");
    if (document.activeElement !== r) r.value = V.muted ? 0 : V.volume;
    const b = row.querySelector("button");
    if (b) b.innerHTML = V.muted ? '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' : '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg>';
  }
}
$("#watch-vol").addEventListener("input", (e) => {
  const V = views[watchId]; if (!V) return;
  V.volume = Number(e.target.value); V.muted = V.volume === 0;
  applyViewVolume(watchId);
});
$("#watch-mute").onclick = () => {
  const V = views[watchId]; if (!V) return;
  V.muted = !V.muted;
  applyViewVolume(watchId);
};
$("#watch-detach").onclick = detachWatchWindow;
$("#watch-min").onclick = minimizeWatch;
$("#watch-min").title = "Свернуть в мини-плеер";
$("#watch-app-min").onclick = () => invoke("win_min").catch((e) => toast("" + e, true));
// Close the large viewer and return to the tile. The tile's close button ends
// the stream; keeping those actions separate makes the stream reopenable.
$("#watch-x").onclick = closeWatchModal;
$("#watch-x").title = "Вернуться к экрану";
$("#watch-fs").onclick = () => {
  const modal = $("#watch-modal");
  const active = modal.classList.toggle("watch-fullscreen");
  $("#watch-fs").title = active ? "Оконный режим" : "На весь экран";
};
function renderStages() {
  const box = $("#stages"); if (!box) return;
  const ids = [...Object.keys(myShares), ...Object.keys(views)];
  for (const id of Object.keys(stageTiles)) {
    if (!ids.includes(id)) { stageTiles[id].remove(); delete stageTiles[id]; }
  }
  for (const id of ids) {
    let tile = stageTiles[id];
    if (!tile) {
      tile = document.createElement("div");
      tile.className = "stage";
      tile.innerHTML = `<video class="tile-v" playsinline muted></video><div class="srow"><b></b><input type="range" min="0" max="200" value="100" /><button class="mute"><svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg></button><button class="fs"><svg class="ic" viewBox="0 0 24 24"><path d="M7,14H5v5h5V17H7Z"/><path d="M5,10H7V7h3V5H5Z"/><path d="M17,17h-3v2h5V14H17Z"/><path d="M14,5v2h3v3h2V5Z"/></svg></button><button class="x"><svg class="ic" viewBox="0 0 24 24"><path d="M13.41,12l4.29-4.29a1,1,0,0,0-1.41-1.41L12,10.59,7.71,6.29A1,1,0,0,0,6.29,7.71L10.59,12,6.29,16.29a1,1,0,0,0,1.41,1.41L12,13.41l4.29,4.29a1,1,0,0,0,1.41-1.41Z"/></svg></button></div>`;
      stageTiles[id] = tile; box.appendChild(tile);
    }
    const mine = !!myShares[id];
    const V = mine ? myShares[id] : views[id];
    tile.querySelector("b").innerHTML = (mine ? "<svg class='ic' viewBox='0 0 24 24' style='vertical-align:-3px;margin-right:4px'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> мой • " : "") + esc(V.label) + (mine ? ` • ${Object.keys(V.pcs).length} зрит.` : "");
    const vid = tile.querySelector("video");
    // превью всегда без звука (автплей разрешён) — звук включается в оверлее по клику
    vid.muted = true;
    if (vid.srcObject !== V.stream) vid.srcObject = V.stream;
    vid.play().catch(() => {});
    vid.onclick = () => { if (!mine) openWatch(id); };
    vid.style.cursor = mine ? "default" : "pointer";
    const vol = tile.querySelector('input[type="range"]');
    if (document.activeElement !== vol) vol.value = mine ? 100 : (V.muted ? 0 : V.volume);
    vol.disabled = !!mine;
    vol.oninput = () => {
      if (mine) return;
      V.volume = Number(vol.value); V.muted = V.volume === 0;
      tile.querySelector(".mute").innerHTML = V.muted ? '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' : '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg>';
      applyViewVolume(id);
    };
    tile.querySelector(".mute").innerHTML = mine ? "—" : (V.muted ? '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' : '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg>');
    tile.querySelector(".mute").onclick = () => {
      if (mine) return;
      V.muted = !V.muted;
      tile.querySelector(".mute").innerHTML = V.muted ? '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' : '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg>';
      applyViewVolume(id);
    };
    tile.querySelector(".fs").onclick = () => { if (!mine) openWatch(id); };
    tile.querySelector(".fs").style.display = mine ? "none" : "";
    tile.querySelector(".x").onclick = () => { mine ? stopShare(id) : closeView(id); };
    tile.querySelector(".x").title = mine ? "Остановить показ" : "Закрыть просмотр";
  }
  const n = ids.length;
  $("#screens-badge").textContent = n ? `• ${n}` : "";
  updateScreenBtn();
  renderShareList();
  renderCallScreenStage();
}
function renderShareList() {
  const box = $("#cp-shares"); if (!box) return; box.innerHTML = "";
  for (const [id, s] of Object.entries(myShares)) {
    const d = document.createElement("div");
    d.className = "cp-share";
    d.innerHTML = `<b><svg class="ic" viewBox="0 0 24 24" style="vertical-align:-3px;margin-right:4px"><path d="M14,10V22H4a2,2,0,0,1-2-2V10Z"/><path d="M22,10V20a2,2,0,0,1-2,2H16V10Z"/><path d="M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z"/></svg> мой экран • ${Object.keys(s.pcs).length} зрит.</b>`;
    const b = document.createElement("button"); b.innerHTML = '<svg class="ic" viewBox="0 0 24 24"><path d="M6,6H18V18H6Z"/></svg>'; b.title = "Остановить";
    b.onclick = () => stopShare(id);
    d.appendChild(b); box.appendChild(d);
  }
  for (const [id, v] of Object.entries(views)) {
    const d = document.createElement("div");
    d.className = "cp-share";
    d.dataset.view = id;
    d.innerHTML = `<b>${esc(v.label)}</b>`;
    const r = document.createElement("input");
    r.type = "range"; r.min = 0; r.max = 200; r.value = v.muted ? 0 : v.volume;
    r.oninput = () => {
      v.volume = Number(r.value); v.muted = v.volume === 0;
      applyViewVolume(id);
    };
    const b = document.createElement("button");
    b.innerHTML = v.muted ? '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>' : '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/><path d="M14,3.23v2.06a7,7,0,0,1,0,13.42v2.06a9,9,0,0,0,0-17.54Z"/></svg>';
    b.onclick = () => {
      v.muted = !v.muted;
      applyViewVolume(id);
    };
    d.appendChild(r); d.appendChild(b); box.appendChild(d);
  }
  if (!box.children.length) box.innerHTML = `<div class="muted">Нет демонстраций.</div>`;
}

// ---------- настройки на весь экран, как в Discord ----------
// Слева — разделы, справа — выбранный раздел. «Внешний вид и темы» открывается
// в прежней боковой панели: так фон и цвета видно сразу, пока их настраиваешь.
const SET_NAV_GROUPS = [
  ["", ["sec-language"]],
  ["Пользователь", ["sec-profile"]],
  ["Связь", ["sec-server", "sec-net"]],
  ["Приложение", ["sec-call", "sec-audio", "sec-notif", "sec-chat", "sec-files", "sec-system"]],
  ["Оформление", ["sec-appearance"]],
  ["", ["sec-about"]],
];
let setSection = "sec-language";
function isMobileUi() { return document.documentElement.classList.contains("mobile"); }
function settingsFull() { return document.body.classList.contains("settings-full"); }
function buildSettingsNav() {
  const det = $("#details");
  if (!det || $("#set-nav") || isMobileUi()) return;
  const nav = document.createElement("nav");
  nav.id = "set-nav";
  for (const [title, ids] of SET_NAV_GROUPS) {
    if (title) { const h = document.createElement("h4"); h.textContent = title; nav.appendChild(h); }
    for (const id of ids) {
      const sum = document.querySelector(`#${id} > summary`);
      if (!sum) continue;
      const b = document.createElement("button");
      b.type = "button"; b.className = "set-nav-item"; b.dataset.sec = id;
      b.textContent = [...sum.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join("").trim();
      b.onclick = () => showSettingsSection(id);
      nav.appendChild(b);
    }
  }
  const close = document.createElement("button");
  close.id = "set-close"; close.type = "button"; close.title = "Закрыть (Esc)"; close.textContent = "✕";
  close.onclick = closeSettings;
  det.append(nav, close);
  const back = document.createElement("button");
  back.id = "set-back-full"; back.type = "button"; back.textContent = "← Все настройки";
  back.onclick = () => showSettingsSection("sec-language");
  const sum = $("#sec-appearance > summary");
  sum?.after(back);
}
// в полноэкранном режиме открыт ровно один раздел — выбранный слева
function applySettingsSection() {
  if (!settingsFull()) return;
  accProgrammatic = true;
  document.querySelectorAll("#settings-acc details.set-sec").forEach((d) => { d.open = d.id === setSection; });
  setTimeout(() => { accProgrammatic = false; }, 0);
  document.querySelectorAll("#set-nav .set-nav-item").forEach((b) => b.classList.toggle("active", b.dataset.sec === setSection));
}
function placeSettings() {
  const tb = $("#topbar");
  if (tb) $("#details").style.setProperty("--set-top", Math.round(tb.getBoundingClientRect().bottom + 8) + "px");
}
function showSettingsSection(id) {
  setSection = id;
  if (isMobileUi()) return;
  const full = id !== "sec-appearance";
  document.body.classList.toggle("settings-full", full);
  document.body.classList.toggle("settings-side", !full);
  syncCameraPreview();
  const inp = $("#set-search");
  if (inp?.value) { inp.value = ""; restoreSettingsSearch(); }
  if (full) {
    placeSettings();
    applySettingsSection();
    const acc = $("#settings-acc"); if (acc) acc.scrollTop = 0;
  } else {
    accProgrammatic = true;
    document.querySelectorAll("#settings-acc details.set-sec").forEach((d) => { d.open = d.id === id; });
    setTimeout(() => { accProgrammatic = false; }, 0);
    $("#details").scrollTop = 0;
  }
}
function closeSettings() {
  if (document.body.classList.contains("details-open")) $("#btn-details").click();
}
buildSettingsNav();
window.addEventListener("resize", () => { if (settingsFull()) placeSettings(); });
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape" || !settingsFull()) return;
  if (document.querySelector(".overlay:not(.hidden)")) return;
  e.preventDefault();
  closeSettings();
});

$("#set-language").onchange = async (e) => {
  settings.language = e.target.value === "ru" ? "ru" : "en";
  try { await invoke("save_settings", { settings }); } catch {}
  try { localStorage.setItem("sd-lang", settings.language); } catch {}
  location.reload();
};

// ---------- первый запуск: язык и обучение (tour.js) ----------
const TOUR_KEY = "sd-tour"; // new — язык ещё не выбран, go — показать обучение, done — пройдено
function tourState(v) {
  try { if (v) localStorage.setItem(TOUR_KEY, v); return localStorage.getItem(TOUR_KEY) || ""; } catch { return "done"; }
}
function openSettingsAt(id) {
  if (!document.body.classList.contains("details-open")) $("#btn-details").click();
  showSettingsSection(id);
}
// раздел оформления: нужная группа открыта, остальные свёрнуты
function openThemeGroup(id) {
  openSettingsAt("sec-appearance");
  accProgrammatic = true; // раскрыли мы, а не пользователь — не запоминаем
  document.querySelectorAll("#sec-appearance .theme-group").forEach((d) => { d.open = d.id === id; });
  setTimeout(() => { accProgrammatic = false; }, 0);
}
// ---------- тестовый контакт на время обучения ----------
// Живёт только в окне: в Rust, на диск и в сеть не попадает.
let beforeTour = null;
const calmMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
async function addTourContact() {
  if (tourPeer) return;
  const say = (ru, en) => (uiLang === "ru" ? ru : en), now = Date.now();
  const m = (id, mine, min, text) => ({
    id, peer: TOUR_IP, from_me: mine, from_nick: mine ? profile.nickname || settings.device_name : say("Тестовый друг", "Test friend"), text,
    ts: new Date(now - min * 60000).toLocaleTimeString(uiLang === "ru" ? "ru-RU" : "en-GB", { hour: "2-digit", minute: "2-digit" }),
    sent_at: now - min * 60000, image: "", images: [], audio: "", status: mine ? "delivered" : "", delivered_to: [], reply_to: "", edited_at: 0, reactions: [],
  });
  const call = (id, min, direction, status, durationSecs = 0) => ({ id, startedAt: now - min * 60000, durationSecs, direction, status, peer: TOUR_IP, chat: TOUR_IP, group: false, participants: [], starter: "" });
  beforeTour = { ip: selectedIp, group: selGroup };
  tourPeer = {
    ip: TOUR_IP, ips: [TOUR_IP], name: say("Тестовый друг", "Test friend"), nickname: "", avatar: "", custom_avatar: "", trusted: false, online: true, ping_ms: 12, state: "idle", detail: "",
    activity: { kind: "game", name: "Minecraft", icon: "", started: now - 25 * 60000 },
  };
  chats[TOUR_IP] = [
    m("tour-1", false, 14, say("Привет! Я тестовый друг, на мне удобно всё посмотреть", "Hi! I'm a test friend, here so you can look around")),
    m("tour-2", true, 13, say("О, а так выглядят мои сообщения", "Oh, so this is how my messages look")),
    m("tour-3", false, 3, say("Ага. После обучения я исчезну, а сюда придут твои настоящие друзья", "Yep. I'll disappear after the tour, and your real friends will show up here")),
  ];
  callRows.push(call("tour-c1", 10, "incoming", "missed"), call("tour-c2", 9, "outgoing", "completed", 312));
  callRows.sort((a, b) => a.startedAt - b.startedAt);
  await selectPeer(TOUR_IP);
  if (calmMotion()) return;
  const how = (delay) => ({ duration: 520, delay, easing: "cubic-bezier(.2,.8,.2,1)", fill: "backwards" });
  $(`#contact-list [data-ip="${TOUR_IP}"]`)?.animate([{ opacity: 0, transform: "translateY(-14px) scale(.94)" }, { opacity: 1, transform: "none" }], how(0));
  [...$("#messages").children].forEach((el, i) => el.animate([{ opacity: 0, transform: "translateY(16px)" }, { opacity: 1, transform: "none" }], how(160 + i * 90)));
}
// строка рассыпается слева направо на пылинки, остальные контакты подтягиваются
async function dissolve(el) {
  const r = el.getBoundingClientRect(), pad = 70, scale = devicePixelRatio || 1, wipe = 620, life = 560;
  const c = document.createElement("canvas"), x = c.getContext("2d"), css = getComputedStyle(document.documentElement);
  const colors = ["--accent", "--text", "--muted"].map((v) => css.getPropertyValue(v).trim() || "#fff");
  c.className = "tour-dust";
  c.width = (r.width + pad * 2) * scale; c.height = (r.height + pad * 2) * scale;
  Object.assign(c.style, { left: r.left - pad + "px", top: r.top - pad + "px", width: r.width + pad * 2 + "px", height: r.height + pad * 2 + "px" });
  document.body.appendChild(c);
  const dots = Array.from({ length: 420 }, () => {
    const k = Math.random();
    return { x: pad + k * r.width, y: pad + Math.random() * r.height, from: k * wipe, dx: 12 + Math.random() * 46, dy: -8 - Math.random() * 42, s: .7 + Math.random() * 1.5, color: colors[Math.floor(Math.random() * 3)] };
  });
  const start = performance.now();
  (function draw() {
    if (!c.isConnected) return;
    const time = performance.now() - start;
    x.setTransform(scale, 0, 0, scale, 0, 0); x.clearRect(0, 0, c.width, c.height);
    for (const d of dots) {
      const k = (time - d.from) / life;
      if (k < 0 || k > 1) continue;
      x.globalAlpha = (1 - k) * .9; x.fillStyle = d.color;
      x.beginPath(); x.arc(d.x + d.dx * k, d.y + d.dy * k * k, d.s, 0, 7); x.fill();
    }
    requestAnimationFrame(draw);
  })();
  el.animate([{ clipPath: "inset(0 0 0 0)" }, { clipPath: "inset(0 0 0 100%)" }], { duration: wipe, fill: "forwards" });
  // ждём по таймеру: в свёрнутом окне кадры и анимации стоят
  await new Promise((done) => setTimeout(done, wipe));
  el.style.overflow = "hidden"; el.style.boxSizing = "border-box";
  el.animate([{ height: r.height + "px" }, { height: 0, paddingTop: 0, paddingBottom: 0, marginTop: 0, marginBottom: 0, borderWidth: 0 }], { duration: 300, easing: "cubic-bezier(.2,.8,.2,1)", fill: "forwards" });
  await new Promise((done) => setTimeout(done, life));
  c.remove();
}
async function removeTourContact() {
  if (!tourPeer) return;
  const row = $(`#contact-list [data-ip="${TOUR_IP}"]`);
  if (row && !calmMotion() && !document.hidden) {
    if (selectedIp === TOUR_IP) [...$("#messages").children].reverse().forEach((el, i) => el.animate(
      [{ opacity: 1, transform: "none", filter: "none" }, { opacity: 0, transform: "translateY(-12px)", filter: "blur(6px)" }],
      { duration: 360, delay: i * 70, easing: "ease-in", fill: "forwards" }));
    await dissolve(row);
  }
  tourPeer = null; delete chats[TOUR_IP]; delete unread[TOUR_IP];
  callRows = callRows.filter((r) => r.chat !== TOUR_IP);
  const was = beforeTour; beforeTour = null;
  if (selectedIp !== TOUR_IP) { renderAll(); return; } // за время обучения открыли другой чат
  if (was?.group && groups.some((g) => g.id === was.group)) return selectGroup(was.group);
  const next = peers.find((p) => p.ip === was?.ip) || peers[0];
  if (next) return selectPeer(next.ip);
  closeChat();
}
async function startTour() {
  tourState("go");
  closeSettings();
  try {
    await runTour({
      lang: uiLang, nick: profile.nickname || "", avatar: safeImg(profile.avatar),
      saveNick: async (nickname) => {
        try {
          profile = await invoke("save_profile", { nickname, avatar: profile.avatar || "" });
          $("#me-nick").textContent = profile.nickname || settings.device_name;
          $("#set-nick").value = profile.nickname || "";
          renderMyAvatar();
        } catch (e) { toast("" + e, true); }
      },
      pickAvatar: async () => {
        try {
          const avatar = await chooseAvatar();
          if (!avatar) return "";
          profile = await invoke("save_profile", { nickname: profile.nickname || "", avatar });
          renderMyAvatar();
          return safeImg(avatar);
        } catch (e) { toast("" + e, true); return ""; }
      },
      actions: { openSettings: openSettingsAt, openTheme: openThemeGroup, closeSettings, addContact: addTourContact },
    });
  } finally { await removeTourContact(); }
  tourState("done");
}
async function firstRun() {
  if (isMobileUi()) return;
  const fresh = isDemo ? /[?&]tour/.test(location.search) : !profile.nickname && !peers.length && !groups.length;
  if (!tourState()) tourState(fresh ? "new" : "done");
  if (tourState() === "new") {
    const lang = await askLanguage();
    tourState("go");
    settings.language = lang;
    try { await invoke("save_settings", { settings }); } catch {}
    try { localStorage.setItem("sd-lang", lang); } catch {}
    if (lang !== uiLang) { location.reload(); return; }
  }
  if (tourState() === "go") await startTour();
}
$("#btn-tour").onclick = () => startTour();

// ---------- wire UI ----------
$("#peer-search").addEventListener("input", renderContacts);
$("#btn-details").onclick = () => {
  const open = document.body.classList.toggle("details-open");
  // настройки открываются на весь экран (оформление — в боковой панели)
  if (open && !isMobileUi()) showSettingsSection(setSection === "sec-appearance" ? "sec-language" : setSection);
  if (!open) document.body.classList.remove("settings-full", "settings-side");
  // закрыли настройки — все разделы свёрнуты к следующему открытию
  if (!open) document.querySelectorAll("#details details[open]").forEach((d) => { d.open = false; });
  syncCameraPreview();
};
try {
  navigator.mediaDevices?.addEventListener("devicechange", () => {
    refreshCameraList();
    stopCameraPreview(); syncCameraPreview();
  });
} catch {}
async function quietCtxRefresh() {
  if (settings?.ctx_menu) { try { await invoke("refresh_ctx_menu"); } catch {} }
}
async function doScan() {
  toast("Сканирую сеть Radmin…");
    try { peers = await invoke("scan_network"); renderAll(); quietCtxRefresh(); }
  catch (e) { toast("Скан: " + e, true); }
}
$("#btn-scan").onclick = doScan;
async function addPeerDlg() {
  const removed = peers.filter((p) => p.hidden);
  const typed = (await askPrompt("IP контакта (Radmin)", "", "например 26.1.2.3", { hint: removed.length ? "Удалённый контакт можно вернуть: впиши его ник." : "" }))?.trim(); if (!typed) return;
  const back = removed.find((p) => dispName(p).trim().toLowerCase() === typed.toLowerCase());
  const ip = back ? back.ip : typed;
  const name = back ? "" : await askPrompt("Имя контакта", "", "можно пустым") || "";
  try { const added = await invoke("add_peer", { ip, name }); peers = await invoke("get_peers"); renderAll(); quietCtxRefresh(); selectPeer(added?.ip || ip); toast("Контакт добавлен, запрашиваю его профиль…"); }
  catch (e) { toast("" + e, true); }
}
$("#btn-add").onclick = addPeerDlg;
$("#btn-call").onclick = () => { if (selGroup) startGroupCall(curGroup()); else startCall(selectedIp); };
async function pickAndSend() {
  if (!selectedIp && !selGroup) return toast("Сначала выбери контакт или группу", true);
  try {
    const paths = await invoke("pick_files");
    await sendPaths(selectedIp, paths);
  } catch (e) { toast("" + e, true); }
}
$("#btn-pick-files").onclick = pickAndSend;
// скрепка в чате: аудио, видео и картинки — сообщением прямо в чат, остальное — файлом
async function pickAndAttach() {
  if (!selectedIp && !selGroup) return toast("Сначала выбери контакт или группу", true);
  try {
    const paths = await invoke("pick_files");
    if (!paths?.length) return;
    const media = paths.filter((p) => AUDIO_EXT.test(p) || isChatVideo(p));
    const pics = paths.filter((p) => !media.includes(p) && IMAGE_EXT.test(p));
    const others = paths.filter((p) => !media.includes(p) && !pics.includes(p));
    for (const p of media) {
      try { await sendAudioToChat(p); } catch (err) { toast("" + err, true); }
    }
    for (const p of pics) {
      try { await sendImageDataUrl(await invoke("read_image_dataurl", { path: p })); } catch (err) { toast("" + err, true); }
    }
    if (others.length) await sendPaths(selectedIp, others);
  } catch (e) { toast("" + e, true); }
}
$("#btn-attach").onclick = pickAndAttach;
$("#btn-image").onclick = pickAndSendImage;
$("#chat-input").addEventListener("paste", async (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((x) => x.type.startsWith("image/"));
  if (!files.length) return;
  e.preventDefault();
  for (const f of files) {
    const raw = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(f); });
    await sendImageDataUrl(raw);
  }
});
$("#btn-send").onclick = () => { if (editingId) saveEdit(); else sendChat(); };
$("#chat-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") { if (editingId) saveEdit(); else sendChat(); }
  else if (e.key === "Escape" && (replyToId || editingId)) setReply(null);
});
// правка своего последнего сообщения по стрелке вверх в пустом поле
$("#chat-input").addEventListener("keydown", (e) => {
  if (editingId || replyToId || e.key !== "ArrowUp") return;
  const inp = e.target;
  if (inp.selectionStart !== null && inp.selectionStart !== 0) return;
  const rows = chats[curKey()] || [];
  const last = [...rows].reverse().find((m) => m.from_me && m.text && m.text.trim());
  if (!last) return;
  e.preventDefault();
  setEdit({ id: last.id, text: last.text });
});
// reply-bar
$("#reply-cancel").onclick = () => setReply(null);

// ---------- «печатает…» ----------
const typingPeers = new Map(); // key -> Map(nickname -> expiry)
const typingTimers = new Map(); // key -> render timer id
let typingLastSent = 0;

function stopTypingLocal() {
  // после отправки своего сообщения собеседник всё равно получит его;
  // просто сбрасываем счётчик throttle
  typingLastSent = 0;
}

function setTypingState(key, nick, active) {
  if (!typingPeers.has(key)) typingPeers.set(key, new Map());
  const m = typingPeers.get(key);
  if (active) m.set(nick, Date.now() + 4000);
  else m.delete(nick);
  renderTypingBadge(key);
}

function typingLabel(key) {
  const m = typingPeers.get(key);
  if (!m) return "";
  const now = Date.now();
  for (const [k, exp] of m) { if (exp < now) m.delete(k); }
  const names = [...m.keys()];
  if (!names.length) return "";
  if (!key.startsWith("g:")) return "печатает…"; // имя и так рядом
  if (names.length === 1) return `${names[0]} печатает…`;
  if (names.length <= 3) return `${names.join(", ")} печатают…`;
  return `${names.length} печатают…`;
}

function renderTypingBadge(key) {
  if (uiHidden || document.hidden) { pendingUi.add(renderCurrentTyping); return; }
  const el = $("#conv-typing");
  if (!el) return;
  if (key !== curKey()) return;
  const label = typingLabel(key);
  if (el.textContent !== label) el.textContent = label;
  el.classList.toggle("hidden", !label);
  const m = typingPeers.get(key);
  if (m && m.size) {
    if (!typingTimers.has(key)) {
      // перерисовываем через 1.5с — индикаторы протухают/меняются
      typingTimers.set(key, setTimeout(() => { typingTimers.delete(key); renderTypingBadge(key); }, 1500));
    }
  } else {
    const t = typingTimers.get(key);
    if (t) { clearTimeout(t); typingTimers.delete(key); }
  }
}
function renderCurrentTyping() { renderTypingBadge(curKey()); }

$("#chat-input").addEventListener("input", () => {
  // эмитим «печатает» не чаще раза в 2.5с, только когда есть контакт/группа
  if ((!selectedIp && !selGroup) || selectedIp === TOUR_IP) return;
  const now = Date.now();
  if (now - typingLastSent < 2500) return;
  const inp = $("#chat-input");
  if (!inp.value.trim()) return;
  typingLastSent = now;
  const key = curKey();
  invoke("chat_typing", { peerIp: key }).catch(() => {});
});
async function renameSel() {
  const g = curGroup();
  if (g) { openGroupModal(g); return; }
  if (sel()) renamePeer(sel().ip);
}
// своё имя для контакта; пустое — снова показывать ник, который выбрал друг
async function renamePeer(ip) {
  const p = ip === TOUR_IP ? tourPeer : peers.find((x) => x.ip === ip); if (!p) return;
  const mine = myAlias(p), own = p.nickname || p.device || showAddr(p.ip);
  const n = await askPrompt("Имя контакта", mine, own, {
    hint: "Это имя видно только тебе. Если оставить поле пустым, будет ник, который выбрал друг.",
    ok: "Сохранить", reset: mine && p !== tourPeer ? "Вернуть ник друга" : "",
  });
  if (n == null || n.trim() === mine) return;
  if (p === tourPeer) { p.name = n.trim() || p.name; renderAll(); renderChat(); return; }
  try {
    await invoke("rename_peer", { ip: p.ip, name: n.trim() });
    peers = await invoke("get_peers"); renderAll(); renderChat();
    toast("Имя сохранено");
  } catch (e) { toast("" + e, true); }
}
$("#rc-rename").onclick = renameSel;
$("#rc-avatar-btn").onclick = pickPeerAvatar;
async function toggleTrust(ip) {
  if (!ip) return;
  try {
    const on = await invoke("toggle_trust", { ip });
    peers = await invoke("get_peers"); renderAll();
    toast(on ? "Контакт теперь доверенный" : "Контакт больше не доверенный");
  } catch (e) { toast("" + e, true); }
}
function toggleTrustSel() { return toggleTrust(selectedIp); }
$("#rc-trust").onclick = toggleTrustSel;
let confirmRes = null;
function askConfirm(title, body, okText = "Да") {
  $("#confirm-title").textContent = title;
  $("#confirm-body").textContent = body || "";
  $("#confirm-ok").textContent = okText;
  $("#confirm-modal").classList.remove("hidden");
  confirmRes?.(false); // прошлый вопрос вытеснен этим — считаем, что на него ответили «нет»
  return new Promise((res) => { confirmRes = res; });
}
$("#confirm-ok").onclick = () => { $("#confirm-modal").classList.add("hidden"); confirmRes?.(true); confirmRes = null; };
$("#confirm-no").onclick = () => { $("#confirm-modal").classList.add("hidden"); confirmRes?.(false); confirmRes = null; };
let promptRes = null;
function askPrompt(title, initial = "", placeholder = "", { hint = "", ok = "Готово", reset = "" } = {}) {
  $("#prompt-title").textContent = title;
  $("#prompt-hint").textContent = hint;
  $("#prompt-hint").classList.toggle("hidden", !hint);
  $("#prompt-ok").textContent = ok;
  $("#prompt-reset").textContent = reset;
  $("#prompt-reset").classList.toggle("hidden", !reset);
  const inp = $("#prompt-input");
  inp.value = initial; inp.placeholder = placeholder;
  $("#prompt-modal").classList.remove("hidden");
  setTimeout(() => { inp.focus(); inp.select(); }, 50);
  return new Promise((res) => { promptRes = res; });
}
function promptDone(val) {
  $("#prompt-modal").classList.add("hidden");
  promptRes?.(val); promptRes = null;
}
$("#prompt-ok").onclick = () => promptDone($("#prompt-input").value);
$("#prompt-no").onclick = () => promptDone(null);
$("#prompt-reset").onclick = () => promptDone("");
$("#prompt-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") promptDone($("#prompt-input").value);
  if (e.key === "Escape") promptDone(null);
});
async function delSel() {
  const g = curGroup();
  if (g) {
    if (!await askConfirm(`Удалить группу «${g.name}»?`, "Переписка группы тоже удалится.", "Удалить")) return;
    try {
      await invoke("delete_group", { id: g.id });
      if (selGroup === g.id) selGroup = null;
      groups = await invoke("get_groups"); normalizeGroups(); renderAll(); renderChat(); toast("Группа удалена");
    } catch (e) { toast("" + e, true); }
    return;
  }
  if (selectedIp) removePeer(selectedIp);
}
async function removePeer(ip) {
  const p = peers.find((x) => x.ip === ip); if (!p) return;
  if (ip === currentCall) return toast("Сначала заверши звонок с этим контактом", true);
  if (!await askConfirm(`Удалить контакт «${dispName(p)}»?`, "Он пропадёт из списка, звёздочка и твоё имя для него сбросятся. Если он сам напишет или позвонит, контакт появится снова. Переписка на этом компьютере не стирается.", "Удалить")) return;
  try {
    await invoke("remove_peer", { ip });
    peers = await invoke("get_peers"); unread[ip] = 0;
    const next = shownPeers()[0];
    if (selectedIp === ip) { selectedIp = null; if (next) await selectPeer(next.ip); else renderChat(); }
    renderAll(); quietCtxRefresh(); toast("Контакт удалён");
  } catch (e) { toast("" + e, true); }
}
$("#rc-del").onclick = delSel;
$("#btn-avatar-pick").onclick = pickMyAvatar;
$("#btn-profile-save").onclick = async () => {
  try {
    profile = await invoke("save_profile", { nickname: $("#set-nick").value.trim(), avatar: profile.avatar || "" });
    $("#me-nick").textContent = profile.nickname || settings.device_name;
    renderMyAvatar(); renderAll(); toast("Профиль сохранён и разослан всем <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>");
  } catch (e) { toast("" + e, true); }
};
$("#btn-open-loaddrop").onclick = () => invoke("open_loaddrop").catch((e) => toast("" + e, true));
$("#btn-open-loaddrop2").onclick = $("#btn-open-loaddrop").onclick;
async function moveLoaddrop() {
  try {
    const dir = await invoke("pick_folder");
    if (!dir) return;
    await invoke("move_loaddrop", { newPath: dir });
    $("#loaddrop-path").textContent = dir; $("#set-loaddrop-view").textContent = dir;
    toast("Папка приёма: " + dir);
  } catch (e) { toast("" + e, true); }
}
$("#btn-move-loaddrop").onclick = moveLoaddrop;
$("#btn-move-loaddrop2").onclick = moveLoaddrop;
$("#btn-save").onclick = async () => {
  const oldPort = settings.tcp_port;
  const oldUdp = settings.udp_port;
  settings = { ...settings, device_name: $("#set-device").value, tcp_port: parseInt($("#set-port").value) || 47831, udp_enabled: $("#set-udp").checked, udp_port: parseInt($("#set-udpport").value) || 47833, stun_enabled: $("#set-stun").checked, auto_accept_trusted: $("#set-autotrust").checked, auto_accept_limit_mb: settings.auto_accept_limit_mb, autostart: $("#set-autostart").checked, minimize_to_tray: $("#set-tray").checked, ctx_menu: $("#set-ctxmenu").checked, theme: collectTheme() };
  try {
    await invoke("save_settings", { settings });
    if (hostOs === "windows") { try { await invoke("set_ctx_menu", { enabled: $("#set-ctxmenu").checked }); } catch (e) { toast("Меню проводника: " + e, true); } }
    toast((oldPort !== settings.tcp_port || oldUdp !== settings.udp_port) ? "Сохранено. Порты сменятся после перезапуска." : "Настройки сохранены <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>");
  } catch (e) { toast("" + e, true); }
};
$("#set-udp").onchange = (e) => { $("#set-udpport").disabled = !e.target.checked; };
// новые звонки берут STUN из настроек сразу, без кнопки «Сохранить» в разделе сети
$("#set-stun").onchange = (e) => { settings.stun_enabled = e.target.checked; invoke("save_settings", { settings }).catch((x) => toast("" + x, true)); };
// разделы «Файлы» и «Система» кнопки «Сохранить» не имеют — запоминаем сразу
for (const [id, key] of [["#set-autotrust", "auto_accept_trusted"], ["#set-autostart", "autostart"], ["#set-tray", "minimize_to_tray"]]) $(id).onchange = async (e) => {
  const on = e.target.checked;
  settings[key] = on;
  try { await invoke("save_settings", { settings }); }
  catch (err) { settings[key] = !on; e.target.checked = !on; toast("Не сохранилось: " + err, true); }
};
$("#set-limit").onchange = (e) => {
  const mb = parseInt(e.target.value);
  settings.auto_accept_limit_mb = Number.isFinite(mb) ? Math.min(100000, Math.max(0, mb)) : 500;
  e.target.value = settings.auto_accept_limit_mb;
  invoke("save_settings", { settings }).catch((err) => toast("Не сохранилось: " + err, true));
};
$("#btn-firewall").onclick = async () => {
  toast("Открываю порты… (если спросит — разреши права администратора)");
  try { const log = await invoke("open_firewall"); toast("Firewall: " + String(log).replace(/\n/g, " ")); }
  catch (e) { showHelp("Нужно разрешение администратора", `<div class="muted left">Автоматически не вышло: ${esc(e)}<br><br>Вручную в CMD <b>от администратора</b>:<br><code>netsh advfirewall firewall add rule name="SafeDrop files" dir=in action=allow protocol=TCP localport=${settings.tcp_port}</code><br><code>netsh advfirewall firewall add rule name="SafeDrop signal" dir=in action=allow protocol=TCP localport=${settings.sig_port}</code>${settings.udp_enabled ? `<br><code>netsh advfirewall firewall add rule name="SafeDrop QUIC" dir=in action=allow protocol=UDP localport=${settings.udp_port}</code>` : ""}</div>`); }
};
$("#set-ctxmenu").onchange = async (e) => {
  if (hostOs !== "windows") return;
  try { await invoke("set_ctx_menu", { enabled: e.target.checked }); settings.ctx_menu = e.target.checked; await invoke("save_settings", { settings }); toast(e.target.checked ? "Пункт в проводнике включён" : "Пункт в проводнике убран"); }
  catch (err) { toast("" + err, true); e.target.checked = false; }
  // выключили меню — убрать и пункт из основного меню Windows 11
  if (!e.target.checked && $("#set-win11menu")?.checked) await setWin11Menu(false);
  refreshWin11Menu();
};
// Пункт в основном меню Windows 11: пакет MSIX, регистрируется один раз с правами администратора.
async function refreshWin11Menu() {
  const row = $("#win11-menu-row"), box = $("#set-win11menu");
  if (!row || !box || hostOs !== "windows") return;
  try {
    const st = await invoke("win11_menu_status");
    row.classList.toggle("hidden", !st.supported);
    box.checked = !!st.enabled;
    box.disabled = !settings?.ctx_menu && !st.enabled;
  } catch { row.classList.add("hidden"); }
}
async function setWin11Menu(enabled) {
  const box = $("#set-win11menu");
  if (box) box.disabled = true;
  toast(enabled ? "Windows спросит разрешение администратора…" : "Убираю пункт из основного меню…");
  try {
    await invoke("win11_menu_set", { enabled });
    toast(enabled ? "Готово: «Отправить в SafeDrop» теперь в основном меню. Если не видно — перезапусти проводник." : "Пункт убран из основного меню");
  } catch (err) { toast("Основное меню Windows 11: " + err, true); }
  await refreshWin11Menu();
}
$("#set-win11menu").onchange = (e) => setWin11Menu(e.target.checked);
$("#btn-clear-peers").onclick = async () => {
  if (!await askConfirm("Удалить ВСЕ контакты?", "Дебаг-действие.", "Удалить")) return;
  try { await invoke("clear_peers"); peers = []; selectedIp = null; renderAll(); renderChat(); toast("Контакты очищены"); }
  catch (e) { toast("" + e, true); }
};
$("#btn-factory-reset").onclick = async () => {
  if (!await askConfirm("ПОЛНЫЙ СБРОС?", "Стереть контакты, чаты, настройки, оформление. Папка LoadDrop с файлами останется.", "Сбросить")) return;
  if (!await askConfirm("Точно-точно?", "Всё вернётся как при первом запуске.", "Да, сбросить")) return;
  try { await invoke("factory_reset"); } catch (e) { toast("" + e, true); return; }
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith("safedrop-") || key.startsWith("sd.") || key.startsWith("sd-")) localStorage.removeItem(key);
    }
  } catch {}
  location.reload();
};
$("#btn-clear-cache").onclick = async () => {
  try { toast(await invoke("clear_cache")); }
  catch (e) { toast("" + e, true); }
};
$("#btn-test-notify").onclick = () => invoke("test_notify").then((r) => toast(r)).catch((e) => toast("" + e, true));
$("#btn-notif-win").onclick = () => invoke("open_notif_settings").catch((e) => toast("" + e, true));
$("#btn-ctx-refresh").onclick = async () => {
  if (hostOs !== "windows") return;
  try {
    const n = await invoke("refresh_ctx_menu");
    toast(settings.ctx_menu ? `Контактов в подменю: ${n}` : "Меню выключено — включи галочку выше");
  }
  catch (e) { toast("" + e, true); }
};
$("#btn-netdbg").onclick = async () => {
  try {
    const d = await invoke("scan_debug");
    showHelp("Диагностика сети", `<div class="muted left">Мои IP: <b>${esc(d.my_ips.join(", ") || "—")}</b><br>Radmin IP (26.*): <b>${esc(d.radmin_ips.join(", ") || "НЕТ — Radmin не подключён!")}</b><br>Сканируются подсети:<br><b>${(d.scan_nets || []).map(esc).join("<br>") || "—"}</b><br>Порты: ${d.tcp_port} / ${d.sig_port} / UDP ${d.udp_enabled ? "вкл :" + d.udp_port : "выкл"}<br>Контактов: ${d.contacts_total}, в сети: ${d.online.map((o) => `${esc(o.ip)} (${o.ping} мс)`).join(", ") || "—"}<br><br>Если Radmin IP нет — проверь, что Radmin VPN запущен и ты в сети.<br>Если IP есть, а контактов нет — жми «Открыть порты в Firewall».</div>`);
  } catch (e) { toast("" + e, true); }
};
// Custom ringtone selection is handled by the visible [data-ringback="custom"] option below.
$("#btn-ringback-test").onclick = () => {
  if (inVoice() || pendingOffer) return toast("Во время звонка проверить гудки нельзя", true);
  ringbackStart();
  setTimeout(() => { if (!inVoice() && !pendingOffer) ringbackStop(); }, 3000);
};
$("#btn-ringback-clear").onclick = async () => {
  settings.ringback_melody = "default";
  settings.ringback_file = "";
  try { await invoke("save_settings", { settings }); } catch (e) { return toast("Не сохранилось: " + e, true); }
  $("#ringback-name").textContent = "Стандартный гудок";
  document.querySelectorAll("[data-ringback]").forEach((b) => b.classList.toggle("active", b.dataset.ringback === "default"));
};
document.querySelectorAll("[data-ringback]").forEach((b) => {
  b.onclick = async () => {
    const m = b.dataset.ringback;
    if (m === "custom") {
      try {
        const path = await invoke("pick_audio");
        if (!path) return;
        const bad = await checkAudioFile(path);
        if (bad) return toast("Гудок не подойдёт: " + bad, true);
        settings.ringback_file = path; settings.ringback_melody = "custom";
        await invoke("save_settings", { settings });
        $("#ringback-name").textContent = fileName(path);
        toast("Гудок установлен");
      } catch (e) { toast("" + e, true); }
      return;
    }
    settings.ringback_melody = m;
    settings.ringback_file = "";
    try { await invoke("save_settings", { settings }); } catch (e) { return toast("Не сохранилось: " + e, true); }
    $("#ringback-name").textContent = b.textContent;
    document.querySelectorAll("[data-ringback]").forEach((x) => x.classList.toggle("active", x.dataset.ringback === m));
    playRingMelody(m);
  };
});
document.querySelectorAll("[data-incoming-ring]").forEach((b) => {
  b.onclick = async () => {
    settings.incoming_ringtone_melody = b.dataset.incomingRing;
    settings.ringtone = "";
    try {
      await invoke("save_settings", { settings });
      $("#incoming-ring-name").textContent = b.textContent;
      document.querySelectorAll("[data-incoming-ring]").forEach((x) => x.classList.toggle("active", x === b));
      playRingMelody(b.dataset.incomingRing);
    } catch (e) { toast("" + e, true); }
  };
});
$("#btn-incoming-ring-pick").onclick = async () => {
  try {
    const path = await invoke("pick_audio");
    if (!path) return;
    const bad = await checkAudioFile(path);
    if (bad) return toast("Рингтон не подойдёт: " + bad, true);
    settings.ringtone = path;
    await invoke("save_settings", { settings });
    $("#incoming-ring-name").textContent = fileName(path);
    toast("Рингтон входящего звонка установлен");
    playOneShot(path);
  } catch (e) { toast("" + e, true); }
};
$("#btn-incoming-ring-clear").onclick = async () => {
  settings.ringtone = "";
  settings.incoming_ringtone_melody = "default";
  try {
    await invoke("save_settings", { settings });
    $("#incoming-ring-name").textContent = "Стандартный";
    document.querySelectorAll("[data-incoming-ring]").forEach((b) => b.classList.toggle("active", b.dataset.incomingRing === "default"));
    toast("Стандартный рингтон включён");
  } catch (e) { toast("" + e, true); }
};
$("#btn-incoming-ring-test").onclick = () => {
  if (settings.ringtone) playOneShot(settings.ringtone);
  else playRingMelody(settings.incoming_ringtone_melody || "default");
};
document.querySelectorAll("[data-call-join]").forEach((b) => {
  b.onclick = async () => {
    settings.call_join_melody = b.dataset.callJoin;
    settings.call_join_sound = "";
    try {
      await invoke("save_settings", { settings });
      $("#call-join-sound-name").textContent = b.textContent;
      document.querySelectorAll("[data-call-join]").forEach((x) => x.classList.toggle("active", x === b));
      playCallJoinSound();
    } catch (e) { toast("" + e, true); }
  };
});
$("#btn-call-join-pick").onclick = async () => {
  try {
    const path = await invoke("pick_audio");
    if (!path) return;
    const bad = await checkAudioFile(path);
    if (bad) return toast("Звук не подойдёт: " + bad, true);
    settings.call_join_sound = path;
    await invoke("save_settings", { settings });
    $("#call-join-sound-name").textContent = fileName(path);
    document.querySelectorAll("[data-call-join]").forEach((b) => b.classList.remove("active"));
    toast("Звук ответа участника установлен");
    playCallJoinSound();
  } catch (e) { toast("" + e, true); }
};
$("#btn-call-join-test").onclick = playCallJoinSound;
$("#btn-call-join-clear").onclick = async () => {
  settings.call_join_sound = "";
  settings.call_join_melody = "classic";
  try {
    await invoke("save_settings", { settings });
    $("#call-join-sound-name").textContent = "Классика";
    document.querySelectorAll("[data-call-join]").forEach((b) => b.classList.toggle("active", b.dataset.callJoin === "classic"));
    toast("Стандартный звук ответа включён");
  } catch (e) { toast("" + e, true); }
};
document.querySelectorAll("[data-call-end]").forEach((b) => {
  b.onclick = async () => {
    settings.call_end_melody = b.dataset.callEnd;
    document.querySelectorAll("[data-call-end]").forEach((x) => x.classList.toggle("active", x === b));
    playCallEndSound(b.dataset.callEnd);
    try { await invoke("save_settings", { settings }); } catch (e) { toast("Не сохранилось: " + e, true); }
  };
});
document.querySelectorAll("[data-call-leave]").forEach((b) => {
  b.onclick = async () => {
    settings.call_leave_melody = b.dataset.callLeave;
    settings.call_leave_sound = "";
    try {
      await invoke("save_settings", { settings });
      $("#call-leave-sound-name").textContent = b.textContent;
      document.querySelectorAll("[data-call-leave]").forEach((x) => x.classList.toggle("active", x === b));
      playCallLeaveSound();
    } catch (e) { toast("" + e, true); }
  };
});
$("#btn-call-leave-pick").onclick = async () => {
  try {
    const path = await invoke("pick_audio");
    if (!path) return;
    const bad = await checkAudioFile(path);
    if (bad) return toast("Звук не подойдёт: " + bad, true);
    settings.call_leave_sound = path;
    await invoke("save_settings", { settings });
    $("#call-leave-sound-name").textContent = fileName(path);
    document.querySelectorAll("[data-call-leave]").forEach((b) => b.classList.remove("active"));
    toast("Звук выхода участника установлен");
    playCallLeaveSound();
  } catch (e) { toast("" + e, true); }
};
$("#btn-call-leave-test").onclick = playCallLeaveSound;
$("#btn-call-leave-clear").onclick = async () => {
  settings.call_leave_sound = "";
  settings.call_leave_melody = "default";
  try {
    await invoke("save_settings", { settings });
    $("#call-leave-sound-name").textContent = "Стандартный";
    document.querySelectorAll("[data-call-leave]").forEach((b) => b.classList.toggle("active", b.dataset.callLeave === "default"));
    toast("Стандартный звук выхода включён");
  } catch (e) { toast("" + e, true); }
};
$("#btn-msg-pick").onclick = async () => {
  try {
    const path = await invoke("pick_audio");
    if (!path) return;
    const bad = await checkAudioFile(path);
    if (bad) return toast("Звук не подойдёт: " + bad, true);
    settings.message_sound = path; await invoke("save_settings", { settings });
    $("#msg-name").textContent = fileName(path); toast("Звук сообщений установлен <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>"); playMsgSound();
  } catch (e) { toast("" + e, true); }
};
$("#btn-msg-test").onclick = () => playMsgSound();
$("#btn-msg-clear").onclick = async () => {
  settings.message_sound = ""; try { await invoke("save_settings", { settings }); } catch (e) { return toast("Не сохранилось: " + e, true); }
  $("#msg-name").textContent = "Стандартный «динь-дон»"; toast("Стандартный звук");
};
$("#btn-snd-file-pick").onclick = async () => {
  try {
    const path = await invoke("pick_audio");
    if (!path) return;
    const bad = await checkAudioFile(path);
    if (bad) return toast("Звук не подойдёт: " + bad, true);
    settings.file_sound = path; await invoke("save_settings", { settings });
    $("#snd-file-name").textContent = fileName(path); toast("Звук файлов установлен <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>"); playFileSound();
  } catch (e) { toast("" + e, true); }
};
$("#btn-snd-file-test").onclick = () => playFileSound();
$("#btn-snd-file-clear").onclick = async () => {
  settings.file_sound = ""; try { await invoke("save_settings", { settings }); } catch (e) { return toast("Не сохранилось: " + e, true); }
  $("#snd-file-name").textContent = "Стандартный перелив"; toast("Стандартный звук");
};
$("#btn-snd-notify-pick").onclick = async () => {
  try {
    const path = await invoke("pick_audio");
    if (!path) return;
    const bad = await checkAudioFile(path);
    if (bad) return toast("Звук не подойдёт: " + bad, true);
    settings.notify_sound = path; await invoke("save_settings", { settings });
    $("#snd-notify-name").textContent = fileName(path); toast("Звук уведомлений установлен"); playNotifySound();
  } catch (e) { toast("" + e, true); }
};
$("#btn-snd-notify-test").onclick = () => playNotifySound();
$("#btn-snd-notify-clear").onclick = async () => {
  settings.notify_sound = ""; try { await invoke("save_settings", { settings }); } catch (e) { return toast("Не сохранилось: " + e, true); }
  $("#snd-notify-name").textContent = "Стандартный колокольчик"; toast("Стандартный звук");
};
$("#btn-clear-history").onclick = async () => {
  if (!await askConfirm("Очистить всю историю передач?", "Сами файлы не тронуты.", "Очистить")) return;
  try { await invoke("clear_transfers"); refreshTransfers(); toast("История очищена"); }
  catch (e) { toast("" + e, true); }
};
$("#mic-vol").addEventListener("input", (e) => { settings.mic_volume = Number(e.target.value); applyMicVolume(); });
$("#mic-vol").addEventListener("change", () => invoke("save_settings", { settings }).catch(() => {}));
$("#gate-vol").addEventListener("input", (e) => {
  settings.noise_gate = Number(e.target.value);
  const el = $("#gate-vol-v"); if (el) el.textContent = `${settings.noise_gate}`;
  gateNode?.port?.postMessage({ type: "settings", threshold: settings.noise_gate / 3000 });
});
$("#gate-vol").addEventListener("change", () => invoke("save_settings", { settings }).catch(() => {}));
async function saveMicProcessingSettings() {
  try {
    await invoke("save_settings", { settings });
    const constraints = {
      echoCancellation: { ideal: settings.echo_cancellation !== false },
      noiseSuppression: { ideal: (settings.noise_filter || "rnnoise") === "webrtc" || (webkitLinux() && (settings.noise_filter || "rnnoise") !== "off") },
      autoGainControl: { ideal: settings.auto_gain_control !== false },
    };
    await Promise.all(localStream?.getAudioTracks().map((track) => track.applyConstraints(constraints).catch(() => {})) || []);
  } catch (e) { toast(`Настройки микрофона: ${e}`, true); }
}
$("#noise-engine").addEventListener("change", async (e) => {
  settings.noise_filter = e.target.value;
  settings.noise_suppression = e.target.value === "webrtc";
  await saveMicProcessingSettings();
  toast(inVoice() ? "Шумодав сохранён — новый алгоритм включится после звонка" : "Алгоритм шумоподавления сохранён");
});
$("#noise-strength").addEventListener("input", (e) => {
  settings.noise_strength = Number(e.target.value);
  const strength = settings.noise_strength / 100;
  if (rnnoiseWetGain && rnnoiseDryGain) {
    rnnoiseWetGain.gain.setTargetAtTime(strength, micCtx.currentTime, 0.025);
    rnnoiseDryGain.gain.setTargetAtTime(1 - strength, micCtx.currentTime, 0.025);
  }
  const label = $("#noise-strength-v"); if (label) label.textContent = `${settings.noise_strength}%`;
});
$("#noise-strength").addEventListener("change", () => invoke("save_settings", { settings }).catch(() => {}));
$("#echo-cancel").addEventListener("change", (e) => { settings.echo_cancellation = e.target.checked; saveMicProcessingSettings(); });
$("#auto-gain").addEventListener("change", (e) => { settings.auto_gain_control = e.target.checked; saveMicProcessingSettings(); });
$("#noise-smooth").addEventListener("input", (e) => {
  settings.noise_smooth = Number(e.target.value);
  const el = $("#noise-smooth-v"); if (el) el.textContent = `${settings.noise_smooth}%`;
  gateNode?.port?.postMessage({ type: "settings", smooth: settings.noise_smooth });
});
$("#noise-smooth").addEventListener("change", () => invoke("save_settings", { settings }).catch(() => {}));
function collectTheme() {
  const old = normalizeTheme(settings.theme);
  return {
    bg_mode: document.querySelector(".seg-theme .seg-btn.active")?.dataset.bg || "gradient",
    bg_color: $("#th-color").value,
    bg_gradient: CSS.supports("background-image", $("#th-bg-gradient-css").value) ? $("#th-bg-gradient-css").value : old.bg_gradient,
    bg_image: old.bg_image,
    panel_color: $("#th-panel").value, panel_border_color: themeColor("th-panel-border", old.panel_border_color),
    blur: Number($("#th-blur").value), opacity: Number($("#th-opacity").value) / 100,
    gap_opacity: 1 - Number($("#th-gap").value) / 100,
    accent: $("#th-accent").value, accent_secondary: $("#th-accent2").value,
    button_mode: $("#th-button-mode").value, btn_color: themeColor("th-btn", old.btn_color),
    btn_text: $("#th-btntext").value, active_btn_text: $("#th-active-btntext").value,
    button_gradient_from: $("#th-button-gradient-from").value, button_gradient_to: $("#th-button-gradient-to").value,
    button_gradient_angle: Number($("#th-button-gradient-angle").value), radius: Number($("#th-radius").value),
    font: $("#th-font").value || "Segoe UI", custom_css: $("#th-css").value,
    text_color: $("#th-text").value, muted_color: $("#th-muted").value, link_color: $("#th-link").value,
    message_own_color: themeColor("th-message-own", old.message_own_color),
    message_peer_color: themeColor("th-message-peer", old.message_peer_color), input_color: themeColor("th-input", old.input_color, "rgba(0,0,0,.35)"),
  };
}
document.querySelectorAll("#sec-appearance input[id^='th-'], #sec-appearance select:not([id^='call-']):not([id^='bg-video-']), #th-css").forEach((el) => el.addEventListener("input", () => {
  if (el.id === "th-bg-gradient-css") {
    const valid = CSS.supports("background-image", el.value);
    el.setCustomValidity(valid ? "" : "Нужно корректное выражение градиента");
    if (!valid) return;
  }
  if (["th-bg-gradient-from", "th-bg-gradient-to", "th-bg-gradient-angle"].includes(el.id)) {
    $("#th-bg-gradient-css").value = `linear-gradient(${$("#th-bg-gradient-angle").value}deg,${$("#th-bg-gradient-from").value},${$("#th-bg-gradient-to").value})`;
  }
  // Редактирование градиента завершает совместимый смешанный режим.
  if (el.hasAttribute("data-theme-button-gradient") && $("#th-button-mode").value === "legacy") $("#th-button-mode").value = "gradient";
  settings.theme = collectTheme();
  if (el.id === "th-bg-gradient-css") syncBackgroundGradient();
  applyTheme();
}));
document.querySelectorAll(".seg-theme .seg-btn").forEach((b) => b.onclick = () => { settings.theme = { ...collectTheme(), bg_mode: b.dataset.bg, bg_image: settings.theme?.bg_image || "" }; applyTheme(); });
$("#btn-bg-pick").onclick = async () => {
  try {
    const path = await invoke("pick_bg_media");
    if (!path) return;
    settings.theme = { ...collectTheme(), bg_mode: "image", bg_image: path };
    applyTheme(); await invoke("save_settings", { settings }); toast("Фон установлен <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>");
  } catch (e) { toast("" + e, true); }
};
for (const [id, key] of [["#bg-video-height", "bg_video_height"], ["#bg-video-fps", "bg_video_fps"]]) $(id).onchange = (e) => {
  settings[key] = Number(e.target.value);
  const v = $("#bg-video");
  if (v) void bgVideoPick(v, v.dataset.path);
  invoke("save_settings", { settings }).catch((err) => toast("Не сохранилось: " + err, true));
};
$("#btn-bg-clear").onclick = async () => {
  settings.theme = { ...collectTheme(), bg_mode: "gradient", bg_image: "" };
  applyTheme(); try { await invoke("save_settings", { settings }); } catch (e) { return toast("Не сохранилось: " + e, true); } toast("Фон убран");
};
$("#btn-theme-save").onclick = async () => {
  settings.theme = collectTheme();
  try { await invoke("save_settings", { settings }); toast("Оформление сохранено <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>"); } catch (e) { toast("" + e, true); }
};
$("#btn-theme-export").onclick = () => {
  const blob = new Blob([JSON.stringify(settings.theme, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = "safedrop-theme.json"; a.click();
};
// Импорт темы из файла (*.safedrop-theme.json или экспортированного safedrop-theme.json).
// Берём только известные поля оформления с проверкой типов; картинку фона,
// если в файле её нет, оставляем свою.
const THEME_KEYS = {
  bg_mode: "s", bg_color: "s", bg_gradient: "s", bg_image: "s", blur: "n", opacity: "n", gap_opacity: "n", accent: "s",
  button_gradient_from: "s", button_gradient_to: "s", button_gradient_angle: "n", radius: "n", font: "s",
  custom_css: "s", text_color: "s", muted_color: "s", btn_color: "s", btn_text: "s", link_color: "s",
  panel_color: "s", panel_border_color: "s", button_mode: "s", active_btn_text: "s", accent_secondary: "s",
  message_own_color: "s", message_peer_color: "s", input_color: "s",
};
function themeFromFile(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("это не файл темы");
  const out = {};
  for (const [k, t] of Object.entries(THEME_KEYS)) {
    const v = obj[k];
    if (t === "s" && typeof v === "string" && v.length <= 20000) out[k] = v;
    if (t === "n" && typeof v === "number" && isFinite(v)) out[k] = v;
  }
  if (!Object.keys(out).length) throw new Error("в файле нет настроек оформления");
  if (out.bg_mode && !["gradient", "color", "image"].includes(out.bg_mode)) delete out.bg_mode;
  if (out.button_mode && !["legacy", "color", "gradient"].includes(out.button_mode)) delete out.button_mode;
  // Типы и диапазоны соответствуют Rust: импорт не должен ломать сохранение.
  for (const [key, min, max, integer] of [["blur", 0, 30, true], ["radius", 0, 24, true], ["opacity", 0, 1, false], ["gap_opacity", 0, 1, false], ["button_gradient_angle", 0, 360, true]]) {
    if (key in out) out[key] = Math.min(max, Math.max(min, integer ? Math.round(out[key]) : out[key]));
  }
  if (out.bg_image && /^(\\\\|\/\/)|:\/\//.test(out.bg_image)) delete out.bg_image;
  return out;
}
// Опасное в CSS темы: @import, url() на внешний адрес (сеть/UNC — маячок-трекер), expression(), экранирования.
const THEME_REMOTE_URL = /url\(\s*['"]?\s*(?:(?!data:)[a-z][a-z0-9+.-]*:|\/\/|\\)[^)]*\)?/gi; // любая схема кроме data:, //host, \\UNC
function themeRisks(v) {
  const r = [];
  if (/@import/i.test(v)) r.push("@import (подгрузка чужих стилей)");
  if (new RegExp(THEME_REMOTE_URL.source, "i").test(v)) r.push("url() на внешний адрес (тот сервер узнает твой IP и когда ты открыл программу)");
  if (/image-set\([^)]*['"]\s*(?:[a-z][a-z0-9+.-]*:|\/\/|\\)/i.test(v)) r.push("image-set() с внешним адресом");
  if (/expression\s*\(/i.test(v)) r.push("expression()");
  if (/\\/.test(v)) r.push("экранированные символы (могут прятать ссылки)");
  return r;
}
function themeStripRemote(v) {
  return v.replace(/@import\b[^;]*;?/gi, "").replace(THEME_REMOTE_URL, "none").replace(/expression\s*\(/gi, "none(");
}
$("#btn-theme-import").onclick = () => $("#theme-import-file").click();
$("#theme-import-file").onchange = async (e) => {
  const file = e.target.files && e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    if (file.size > 1_000_000) throw new Error("файл слишком большой для темы");
    const imported = themeFromFile(JSON.parse(await file.text()));
    const risky = {}; // поле -> что нашли (bg_image уже проверен в themeFromFile)
    for (const [k, v] of Object.entries(imported)) if (typeof v === "string" && k !== "bg_image" && k !== "bg_mode") { const r = themeRisks(v); if (r.length) risky[k] = r; }
    if (Object.keys(risky).length) {
      const found = [...new Set(Object.values(risky).flat())].join("; ");
      const ok = await askConfirm("В теме есть внешние ссылки или код",
        `Нашлось: ${found}. Поля: ${Object.keys(risky).join(", ")}. Такая тема может обращаться к чужим серверам (они увидят твой IP и время запуска) или прятать/подменять кнопки. «Применить как есть» — если доверяешь автору темы. «Отмена» — эти куски вырежутся, остальное оформление импортируется.`,
        "Применить как есть");
      if (!ok) {
        const dropped = [];
        for (const k of Object.keys(risky)) {
          const v = themeStripRemote(imported[k]);
          if (themeRisks(v).length) { delete imported[k]; dropped.push(k); } else imported[k] = v; // не вычистилось (экранирования и т.п.) — поле целиком не берём
        }
        if (dropped.length) toast("Не импортировано (не удалось очистить): " + dropped.join(", "));
      }
    }
    const keepImage = !imported.bg_image && settings.theme && settings.theme.bg_image;
    // Отсутствующие новые поля означают старый вид, а не цвета текущей темы.
    settings.theme = normalizeTheme(imported);
    if (keepImage) settings.theme.bg_image = keepImage;
    if (settings.theme.bg_mode === "image" && !settings.theme.bg_image) {
      toast("Тема импортирована. В ней фон-картинка — выбери свою кнопкой «Картинка…»");
    } else toast("Тема импортирована");
    await invoke("save_settings", { settings });
    loadAll();
  } catch (err) { toast("Не удалось импортировать тему: " + (err && err.message ? err.message : err), true); }
};
$("#btn-theme-reset").onclick = async () => {
  settings.theme = normalizeTheme();
  try { await invoke("save_settings", { settings }); loadAll(); } catch (e) { toast("" + e, true); }
};
document.querySelectorAll("#seg .seg-btn").forEach((b) => b.onclick = () => switchSeg(b.dataset.seg));

// ---------- обновления: раздача установщика (.exe) контактам ----------
function cmpVer(a, b) {
  const pa = String(a).split(".").map(Number), pb = String(b).split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}
let updPath = null, updVer = "", updOffer = null;
const updSkip = new Set();
let linuxInstalledVersion = hostOs === "linux" ? bootBuild.version : "";
let linuxLatestVersion = "";
if (hostOs === "linux") $("#updates-pane").classList.add("hidden");
function noteLinuxUpdate(version) {
  if (!linuxInstalledVersion || typeof version !== "string" || !/^\d{1,9}\.\d{1,9}\.\d{1,9}$/.test(version)) return;
  if (cmpVer(version, linuxLatestVersion || linuxInstalledVersion) <= 0) return;
  linuxLatestVersion = version;
  const message = `Есть новая версия SafeDrop ${version}. Обновите пакет или AppImage.`;
  const info = $("#linux-update-info");
  info.textContent = message;
  info.classList.remove("hidden");
  toast(message);
}
function checkLinuxPeerVersions() {
  if (hostOs !== "linux" || !linuxInstalledVersion) return;
  const versions = peers.filter((p) => p.online && typeof p.version === "string").map((p) => p.version);
  versions.sort((a, b) => cmpVer(b, a)).forEach(noteLinuxUpdate);
}
async function refreshMyVer() {
  try {
    const b = await invoke("get_build_info");
    $("#upd-myver").textContent = "v" + b.version;
    return b.version;
  } catch { return "0.0.0"; }
}
// ---------- обновления с GitHub ----------
// Раз в минуту (галочка «Искать обновления») Rust смотрит последний выпуск на
// GitHub. Есть новее — внизу слева зелёная кнопка; по нажатию «Да» установщик
// качается, проверяется подписью SafeDrop и ставится через apply_update.
let ghLatest = null; // версия новее своей, если нашлась
let ghBusy = false;
function ghShow(ver) {
  ghLatest = ver || null;
  const b = $("#me-update");
  if (!b) return;
  b.classList.toggle("hidden", !ghLatest);
  b.title = ghLatest ? `Вышел SafeDrop ${ghLatest} — нажми, чтобы обновиться` : "";
}
async function ghCheck(manual = false) {
  if (isDemo || hostOs !== "windows" || ghBusy) return;
  if (!manual && settings?.auto_update === false) return;
  const status = $("#upd-gh-status");
  try {
    const r = await invoke("check_github_update");
    ghShow(r.available ? r.latest : null);
    if (status) status.textContent = r.available ? `На GitHub есть версия ${r.latest}` : `Последняя версия на GitHub — ${r.latest}, у тебя ${r.current}`;
    if (r.available && r.behind >= 2 && ghAutoAllowed(r.latest) && !(await ghBusyNow())) await ghDownloadAndApply(r.latest, true);
  } catch (e) {
    if (status) status.textContent = "Не удалось проверить обновления: " + e;
  }
}
// Отстал на две версии и больше (галочка «Обновлять автоматически») — ставим
// без вопроса, но только когда SafeDrop никому не нужен прямо сейчас.
const GH_AUTO_KEY = "safedrop-auto-update"; // {ver, at} — последняя попытка
const GH_AUTO_RETRY = 6 * 3600 * 1000;      // не вышло — эту же версию снова не раньше
const GH_AUTO_IDLE = 60000;                 // столько в окне ничего не трогают
let ghLastInput = Date.now();
for (const ev of ["pointerdown", "pointermove", "keydown", "wheel"])
  window.addEventListener(ev, () => { ghLastInput = Date.now(); }, { passive: true, capture: true });
function ghAutoTried() {
  try { return JSON.parse(localStorage.getItem(GH_AUTO_KEY)) || null; } catch { return null; }
}
function ghAutoAllowed(ver) {
  if (settings?.auto_update === false || settings?.auto_install === false) return false;
  const t = ghAutoTried();
  return !(t && t.ver === ver && Math.abs(Date.now() - t.at) < GH_AUTO_RETRY);
}
async function ghBusyNow() {
  if (inVoice() || voiceRecorder || Date.now() - ghLastInput < GH_AUTO_IDLE) return true;
  if ($("#chat-input").value.trim() || !$("#confirm-modal").classList.contains("hidden")) return true;
  if (!$("#call-modal").classList.contains("hidden")) return true;
  try { return await invoke("update_busy"); } catch { return true; }
}
// Галочка «Обновлять автоматически» без поиска обновлений не работает.
function ghAutoSync() {
  const box = $("#set-auto-install");
  if (!box) return;
  box.checked = settings.auto_install !== false;
  box.disabled = settings.auto_update === false;
}
// После обновления без вопроса сказать, что произошло.
async function ghAutoReport() {
  const t = ghAutoTried();
  if (!t || cmpVer(await refreshMyVer(), t.ver) < 0) return;
  localStorage.removeItem(GH_AUTO_KEY);
  toast(`SafeDrop обновился до ${t.ver}`);
}
async function ghInstall() {
  const ver = ghLatest;
  if (!ver || ghBusy) return;
  const cur = (await refreshMyVer()) || "";
  const call = typeof inVoice === "function" && inVoice() ? " Звонок прервётся." : "";
  const yes = await askConfirm(`Обновить SafeDrop до ${ver}?`,
    `Сейчас стоит ${cur}. SafeDrop скачает установщик с GitHub, проверит его подпись, закроется, обновится и запустится снова.${call}`, "Да, обновить");
  if (yes) await ghDownloadAndApply(ver);
}
async function ghDownloadAndApply(ver, auto = false) {
  if (ghBusy) return;
  ghBusy = true;
  const btn = $("#me-update");
  if (btn) btn.disabled = true;
  toast(`Скачиваю SafeDrop ${ver}…`);
  try {
    if (auto) localStorage.setItem(GH_AUTO_KEY, JSON.stringify({ ver, at: Date.now() }));
    const path = await invoke("download_github_update", { version: ver });
    if (auto && (settings?.auto_update === false || settings?.auto_install === false || await ghBusyNow())) { // пока качали, человек вернулся
      localStorage.removeItem(GH_AUTO_KEY);
      return;
    }
    toast("Подпись верна — запускаю установщик…");
    await invoke("apply_update", { path, version: ver });
  } catch (e) {
    toast("Обновление не установлено: " + e, true);
  } finally {
    ghBusy = false;
    if (btn) btn.disabled = false;
  }
}
{
  let lastPct = -1;
  listen("safedrop-gh-update-progress", (e) => {
    const { done = 0, total = 0 } = e.payload || {};
    if (!total) return;
    const pct = Math.min(100, Math.floor((done / total) * 100));
    if (pct === lastPct || (pct % 25 && pct !== 100)) return;
    lastPct = pct;
    const status = $("#upd-gh-status");
    if (status) status.textContent = `Скачано ${pct}% (${(done / 1048576).toFixed(1)} из ${(total / 1048576).toFixed(1)} МБ)`;
  }).catch(() => {});
  const box = $("#set-auto-update");
  if (box) box.onchange = () => {
    settings.auto_update = box.checked;
    ghAutoSync();
    if (box.checked) ghCheck(); else { ghShow(null); const s = $("#upd-gh-status"); if (s) s.textContent = ""; }
    invoke("save_settings", { settings }).catch((err) => toast("Не сохранилось: " + err, true));
  };
  const auto = $("#set-auto-install");
  if (auto) auto.onchange = () => {
    settings.auto_install = auto.checked;
    invoke("save_settings", { settings }).catch((err) => toast("Не сохранилось: " + err, true));
  };
  setTimeout(() => ghAutoReport().catch(() => {}), 3000);
  $("#me-update")?.addEventListener("click", ghInstall);
  // проверить сейчас — и при снятой галочке «Искать обновления»
  const check = $("#btn-upd-check");
  if (check) check.onclick = async () => {
    if (ghBusy) return;
    check.disabled = true;
    const st = $("#upd-gh-status");
    st.textContent = "Проверяю…";
    try { await ghCheck(true); } finally { check.disabled = false; }
    if (st.textContent === "Проверяю…") st.textContent = ""; // проверять негде (демо)
  };
  check?.parentElement.classList.toggle("hidden", hostOs !== "windows");
  setTimeout(() => ghCheck(), 8000);
  setInterval(() => ghCheck(), 60000);
}
$("#btn-upd-pick").onclick = async () => {
  if (hostOs === "linux") return;
  try {
    const paths = await invoke("pick_files");
    const p = (paths || [])[0]; if (!p) return;
    updPath = p;
    $("#upd-file").textContent = fileName(p);
  } catch (e) { toast("" + e, true); }
};
$("#btn-upd-send").onclick = async () => {
  if (hostOs === "linux") return;
  if (!updPath) return toast("Сначала выбери установщик SafeDrop (.exe)", true);
  if (!/\.exe$/i.test(fileName(updPath))) return toast("Для обновления выбери установщик SafeDrop (.exe)", true);
  const targets = shownPeers().filter((p) => p.online);
  if (!targets.length) return toast("Никого нет в сети", true);
  const log = $("#upd-log"); log.innerHTML = "";
  for (const t of targets) {
    const d = document.createElement("div"); d.className = "tcard";
    d.dataset.updatePeer = t.ip; d.dataset.updateFile = fileName(updPath);
    const title = document.createElement("b"); title.textContent = `${dispName(t)} · ${fileName(updPath)}`;
    const details = document.createElement("div"); details.className = "muted update-details"; details.textContent = "Подключение к получателю…";
    const bar = document.createElement("div"); bar.className = "bar"; bar.innerHTML = "<div style='width:0%'></div>";
    d.append(title, details, bar); log.appendChild(d);
    try {
      await invoke("send_update", { peerIp: t.ip, filePath: updPath });
      details.textContent = "Установщик доставлен";
      bar.firstElementChild.style.width = "100%";
    } catch (e) { details.textContent = `Ошибка: ${String(e)}`; }
  }
};
$("#upd-no").onclick = () => { if (updOffer) updSkip.add(updOffer.version + updOffer.path); $("#update-modal").classList.add("hidden"); updOffer = null; };
$("#upd-yes").onclick = async () => {
  if (hostOs === "linux") return;
  const o = updOffer; $("#update-modal").classList.add("hidden"); updOffer = null;
  if (!o) return;
  toast("Запускаю установщик…");
  try { await invoke("apply_update", { path: o.path, version: o.version }); }
  catch (e) { toast("Не вышло: " + e, true); }
};
// ---------- версии у друзей в звонке: предложить обновление ----------
// Версию контакт сообщает в hello (с 0.3.25). Пусто — версия старше, чем
// эта проверка. Новые функции (браузер вместе, видео в фоне) работают только
// при одинаковых версиях, поэтому в звонке один раз спрашиваем, отправить ли
// установщик. Свой установщик ищет Rust (own_installer), иначе — выбрать файл.
const updAsked = new Set();
let updMyVer = "";
async function updCheckCallPeers() {
  if (hostOs === "linux" || isDemo || typeof inVoice !== "function" || !inVoice()) return;
  if (!$("#confirm-modal").classList.contains("hidden")) return;
  if (!updMyVer) updMyVer = await refreshMyVer();
  const ips = currentCall ? [currentCall] : (groupCall ? groupCall.members : []);
  for (const ip of ips) {
    if (!ip || ip === myIp) continue;
    const p = peers.find((x) => x.ip === ip);
    if (!p || !p.online) continue;
    const theirs = p.version || "";
    if (theirs && cmpVer(theirs, updMyVer) >= 0) continue;
    const key = ip + "|" + theirs;
    if (updAsked.has(key)) continue;
    updAsked.add(key);
    await updOfferSend(p, theirs);
    return; // по одному вопросу за раз
  }
}
async function updOfferSend(p, theirs) {
  const name = dispName(p);
  const vers = theirs ? `У него ${theirs}, у тебя ${updMyVer}.` : `Его версия старше 0.3.25 (не сообщает номер), у тебя ${updMyVer}.`;
  const ok = await askConfirm(`У ${name} старая версия SafeDrop`,
    `${vers} Браузер вместе, видео в фоне и другие новинки работают, только когда версии совпадают. Отправить ему установщик?`,
    "Отправить");
  if (!ok) return;
  let path = await invoke("own_installer").catch(() => null);
  if (!path) {
    toast(`Не нашёл свой установщик — выбери файл SafeDrop_${updMyVer}_x64-setup.exe`);
    const picked = await invoke("pick_files").catch(() => null);
    path = (picked || [])[0];
    if (!path) return;
  }
  toast(`Отправляю обновление: ${name}…`);
  try {
    await invoke("send_update", { peerIp: p.ip, filePath: path });
    toast(`${name}: установщик доставлен — у него появится предложение обновиться`);
  } catch (e) { toast("Не удалось отправить обновление: " + e, true); }
}
// окно: drag по топбару + кнопки через движок (надёжно)
(function () {
  const tb = $("#topbar");
  const interactive = (e) => e.target.closest("input,button,select,textarea,a");
  const bindDrag = (el) => {
    if (!el || isElectron) return; // в Electron drag и двойной щелчок обрабатывает ОС через CSS
    el.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || interactive(e)) return;
      invoke("win_drag").catch(() => {});
    });
    el.addEventListener("dblclick", (e) => {
      if (interactive(e)) return;
      invoke("win_max_toggle").catch(() => {});
    });
  };
  bindDrag(tb);
  bindDrag($("#call-screen .cs-top"));
})();
$("#btn-min").onclick = () => invoke("win_min").catch((e) => toast("" + e, true));
// «Сворачивать в трей» выключено — крестик закрывает программу
$("#btn-close").onclick = () => closeAppWindow(settings?.minimize_to_tray === false);
$("#btn-max").onclick = () => invoke("win_max_toggle").catch((e) => toast("" + e, true));
$("#cm-accept").onclick = async () => {
  if (pendingOffer?.group) {
    $("#call-modal").classList.add("hidden"); ringbackStop();
    await joinGroupCall(pendingOffer);
    return;
  }
  acceptCall();
};
$("#cm-decline").onclick = async () => {
  playCallEndSound();
  await closePendingOffer("declined", true);
};
// ---------- presence: кто в звонке / кто показывает ----------
function myPresence() {
  const call = !!(currentCall || groupCall);
  const sh = Object.keys(myShares).length > 0;
  return call && sh ? "incall+sharing" : call ? "incall" : sh ? "sharing" : "idle";
}
function stateBadge(st) {
  if (!st || st === "idle") return "";
  let s = "";
  if (st.includes("incall")) s += ' <svg class="ic" viewBox="0 0 24 24"><path d="M21,15v3.93a2,2,0,0,1-2.29,2A18,18,0,0,1,3.14,5.29,2,2,0,0,1,5.13,3H9a1,1,0,0,1,1,.89,10.74,10.74,0,0,0,1,3.78,1,1,0,0,1-.42,1.26l-.86.49a1,1,0,0,0-.33,1.46,14.08,14.08,0,0,0,3.69,3.69,1,1,0,0,0,1.46-.33l.49-.86A1,1,0,0,1,16.33,13a10.74,10.74,0,0,0,3.78,1A1,1,0,0,1,21,15Z"/></svg>';
  if (st.includes("sharing")) s += ' <svg class="ic" viewBox="0 0 24 24"><path d="M14,10V22H4a2,2,0,0,1-2-2V10Z"/><path d="M22,10V20a2,2,0,0,1-2,2H16V10Z"/><path d="M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z"/></svg>';
  return s;
}
function myPresenceDetail() {
  if (groupCall) return `группа ${groupCall.name}`;
  if (currentCall) { const p = peers.find((x) => x.ip === currentCall); return p ? dispName(p) : currentCall; }
  if (Object.keys(myShares).length) return "показывает экран";
  return "";
}
function sendPresence() {
  if (isDemo || !peers.length) return;
  // по сети — сколько секунд игра идёт, а не время запуска: часы у друзей могут врать
  const { started, ...game } = gameHidden(myActivity.name) ? { kind: "", name: "", icon: "" } : myActivity;
  if (started > 0) game.secs = Math.max(0, Math.round((Date.now() - started) / 1000));
  const payload = { kind: "presence", state: myPresence(), detail: myPresenceDetail() };
  for (const p of peers) {
    if (!p.online) continue;
    // игра — только доверенным (звёздочка): с сервера в контакты
    // попадают и незнакомые. Телефон не знает, во что играют на ПК, — поле не
    // шлёт, чтобы не стереть статус ПК
    const body = document.documentElement.classList.contains("mobile") ? payload : { ...payload, activity: p.trusted ? game : { kind: "", name: "", icon: "" } };
    invoke("sig_send", { peerIp: p.ip, payload: body }).catch(() => {});
  }
}
setInterval(sendPresence, 15000);
setInterval(() => { // минуты в «сколько играет»
  if (document.hidden) return;
  renderMyStatus(); renderContacts(); renderPeerCard(); renderPeerCallStage();
}, 20000);
listen("safedrop-activity", (e) => {
  myActivity = e.payload || { kind: "", name: "", icon: "" };
  renderMyStatus(); sendPresence(); refreshGameList();
});
invoke("get_activity").then((a) => { if (a?.name) { myActivity = a; renderMyStatus(); } }).catch(() => {});
// перезагрузка страницы = смерть звонка/показа: тормозим её во время голоса
window.addEventListener("beforeunload", (e) => {
  if (inVoice() || Object.keys(myShares).length || voiceStarting || voiceRecorder?.state === "recording") { e.preventDefault(); e.returnValue = ""; }
});
window.addEventListener("keydown", (e) => {
  if (!inVoice() && !Object.keys(myShares).length) return;
  if (e.key === "F5" || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "r")) {
    e.preventDefault();
    toast("<svg class='ic' viewBox='0 0 24 24'><path d='M12,2A10,10,0,1,0,22,12,10,10,0,0,0,12,2Zm0,18a8,8,0,1,1,8-8A8,8,0,0,1,12,20Z'/><path d='M12,6a1,1,0,0,0-1,1v4.59l-2.29,2.29a1,1,0,0,0,1.41,1.41l2.59-2.59A1,1,0,0,0,13,12V7A1,1,0,0,0,12,6Z'/></svg> Обновление во время звонка/показа всё оборвёт — сначала заверши", true);
  }
});

// ---------- удаление сообщений ----------
let delTarget = null; // {mode:'msg'|'clear', id, mine}
function openDel(t) {
  delTarget = t;
  $("#del-title").textContent = t.mode === "clear" ? "Очистить весь чат?" : "Удалить сообщение?";
  const all = $("#del-all");
  const canAll = !selGroup && (t.mode === "clear" || t.mine);
  all.style.display = canAll ? "" : "none";
  all.textContent = t.mode === "clear" ? "У обоих" : "У всех";
  $("#del-modal").classList.remove("hidden");
}
$("#del-cancel").onclick = () => { $("#del-modal").classList.add("hidden"); delTarget = null; };
$("#del-self").onclick = async () => {
  const t = delTarget; $("#del-modal").classList.add("hidden"); delTarget = null;
  const key = curKey();
  if (!t || !key) return;
  try {
    if (t.mode === "clear") { await invoke("clear_chat", { peerIp: key, forPeer: false }); await dropCallRows(key); }
    else await invoke("delete_msgs", { peerIp: key, ids: [t.id], forPeer: false });
    chats[key] = await invoke("get_chat", { peerIp: key }); renderChat();
  } catch (e) { toast("" + e, true); }
};
$("#del-all").onclick = async () => {
  const t = delTarget; $("#del-modal").classList.add("hidden"); delTarget = null;
  const key = curKey();
  if (!t || !key) return;
  try {
    if (t.mode === "clear") { await invoke("clear_chat", { peerIp: key, forPeer: true }); await dropCallRows(key); }
    else await invoke("delete_msgs", { peerIp: key, ids: [t.id], forPeer: true });
    chats[key] = await invoke("get_chat", { peerIp: key }); renderChat();
    toast("Удалено у обоих <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg>");
  } catch (e) { toast("" + e, true); }
};
$("#btn-clear-chat").onclick = () => { if (curKey()) openDel({ mode: "clear" }); };
$("#btn-mic-test").onclick = () => startMic().then(() => { if (!inVoice()) armMicIdleStop(); toast("Говори — полоска должна двигаться"); }).catch(() => {});
let micMonitorNode = null;
$("#btn-mic-monitor").onclick = () => {
  if (micMonitorNode) {
    try { micMonitorNode.disconnect(); } catch {}
    micMonitorNode = null;
    toast("Мониторинг выключен");
    return;
  }
  if (!micCtx || !localStream) return toast("Сначала включи микрофон", true);
  try {
    const src = micCtx.createMediaStreamSource(micDest?.stream || localStream);
    const gain = micCtx.createGain();
    gain.gain.value = 0.5;
    src.connect(gain); gain.connect(micCtx.destination);
    micMonitorNode = gain;
    toast("Мониторинг включён — слышишь себя");
  } catch (e) { toast("Не вышло: " + e, true); }
};
const _micMonitorBtn = $("#btn-mic-monitor");
if (_micMonitorBtn && !_micMonitorBtn.onclick) {
  _micMonitorBtn.onclick = () => {};
}
$("#btn-mic-win").onclick = () => invoke("open_mic_settings").catch((e) => toast("" + e, true));
$("#btn-mic-req").onclick = requestMic;

// ---------- аудио в чате ----------
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a|flac)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|bmp)$/i;
// Голосовое/видео догрузилось после сообщения: пересобрать его строку, чтобы
// плеер открыл уже лежащий на диске файл.
function refreshChatMedia(name) {
  if (!name) return;
  let hit = false;
  document.querySelectorAll("#messages .msgrow[data-mid]").forEach((row) => {
    const a = row._sdRow?.audio;
    if (a && fileName(a) === name) { pauseMediaIn(row); row.remove(); hit = true; }
  });
  if (hit) renderChat({ preserveScroll: true });
}
// Аудио в чат: сначала сам файл (под уникальным именем — у получателя может
// лежать другой файл с тем же), потом сообщение. Адресат фиксируется в начале:
// переключение чата во время передачи не уводит сообщение другому.
// opts: caption, images, replyTo; без caption подпись берётся из поля ввода.
async function sendAudioToChat(path, opts = {}) {
  const groupId = selGroup, peerIp = selectedIp;
  if (!peerIp && !groupId) { toast("Сначала выбери контакт или группу", true); return null; }
  const fromInput = opts.caption === undefined;
  const caption = fromInput ? ($("#chat-input")?.value || "").trim() : opts.caption;
  const group = groupId ? groups.find((g) => g.id === groupId) : null;
  const targets = group
    ? (group.members || []).filter((ip) => ip !== myIp && peers.find((p) => p.ip === ip)?.online)
    : [peerIp];
  let audio = path;
  try { audio = await invoke("stage_chat_audio", { path }); } catch {}
  const what = isChatVideo(audio) ? "видео" : /^safedrop-voice-/i.test(fileName(audio)) ? "голосовое" : "аудио";
  // Личный чат: друг не в сети или связь оборвалась — сообщение всё равно
  // сохраняется со статусом «отправлено», и Rust (flush_pending_for_peer) пришлёт
  // сначала файл, потом сообщение, когда друг появится. Как с обычным текстом.
  // никого нет в сети: сообщение сохранится, файл и его дошлёт Rust (flush_pending_for_peer)
  const offline = group ? !targets.length : !peers.find((p) => p.ip === peerIp)?.online;
  // Сообщение — сразу (у собеседника оно появится, файл догрузится следом),
  // файл — всем получателям параллельно и без вопроса «принять?» (chat-media).
  const images = opts.images || [];
  const payload = { text: caption, image: images[0] || "", images, audio };
  if (opts.replyTo) payload.replyTo = opts.replyTo;
  const m = group
    ? await invoke("send_group_chat", { groupId, ...payload })
    : await invoke("send_chat", { peerIp, ...payload });
  if (fromInput && $("#chat-input") && $("#chat-input").value.trim() === caption) $("#chat-input").value = "";
  if (m.peer === curKey() && pushMsg(m)) renderChat();
  stopTypingLocal();
  if (offline) {
    // Rust (flush_pending_for_peer) пришлёт файл, когда друг появится
    const who = peers.find((p) => p.ip === peerIp);
    toast(group ? `В группе сейчас никого нет в сети — ${what} уйдёт, когда кто-то появится`
      : `${who ? dispName(who) : "Собеседник"} сейчас не на связи — ${what} уйдёт, когда он появится`);
    return m;
  }
  void Promise.allSettled(targets.map((t) => invoke("send_chat_media", { peerIp: t, filePath: audio }))).then((res) => {
    const failed = res.filter((r) => r.status === "rejected");
    if (failed.length && group) toast(`${what}: не дошло до ${failed.length} из ${targets.length}`, true);
  });
  return m;
}
function dropOnChat(pos) {
  if (!pos || typeof pos.x !== "number" || typeof pos.y !== "number") return false;
  const dpr = window.devicePixelRatio || 1;
  const hit = document.elementFromPoint(pos.x / dpr, pos.y / dpr);
  const pane = $("#chat-pane");
  return !!(hit && pane && (hit === pane || pane.contains(hit)));
}

// перетаскивание файлов на окно: в Tauri приходят настоящие пути
try {
  await listen("tauri://drag-drop", async (e) => {
    const paths = e.payload?.paths || [];
    if (selectedIp === TOUR_IP) return toast("Это тестовый контакт: файл никуда не отправлен");
    if (!selectedIp && !selGroup) return toast("Сначала выбери контакт или группу", true);
    if (!paths.length) return;
    const onChat = dropOnChat(e.payload?.position);
    // аудио и видео на чат — сообщением с проигрывателем, остальное — обычной передачей
    const audioFiles = onChat ? paths.filter((p) => AUDIO_EXT.test(p) || isChatVideo(p)) : [];
    const imageFiles = onChat ? paths.filter((p) => IMAGE_EXT.test(p)) : [];
    const others = paths.filter((p) => !audioFiles.includes(p) && !imageFiles.includes(p));
    for (const p of audioFiles) {
      try { await sendAudioToChat(p); } catch (err) { toast("" + err, true); }
    }
    for (const p of imageFiles) {
      try {
        const raw = await invoke("read_image_dataurl", { path: p });
        await sendImageDataUrl(raw);
      } catch (err) { toast("" + err, true); }
    }
    if (others.length) await sendPaths(selectedIp, others);
  });
} catch {}
const dz = $("#dropzone");
if (dz) {
  dz.ondragover = (e) => { e.preventDefault(); dz.classList.add("dragover"); };
  dz.ondragleave = () => dz.classList.remove("dragover");
  dz.ondrop = () => { dz.classList.remove("dragover"); if (!isDemo) toast("Кидай файлы прямо на окно приложения"); };
}

// presets
const PRESETS = [
  { name: "SafeDrop", theme: { bg_mode: "gradient", bg_color: "#141824", bg_gradient: "linear-gradient(135deg,#1a2138,#0d1020)", bg_image: "", blur: 14, opacity: 0.85, accent: "#5b8cff", radius: 18, font: "Segoe UI", custom_css: "", text_color: "#eef1f8", muted_color: "#9aa3b8", btn_color: "#333a4d", btn_text: "#eef1f8" } },
  { name: "Неон", theme: { bg_mode: "gradient", bg_color: "#0b0020", bg_gradient: "linear-gradient(135deg,#2b0066,#00b3ff)", bg_image: "", blur: 8, opacity: 0.8, accent: "#00e5ff", radius: 20, font: "Segoe UI", custom_css: "", text_color: "#eef1f8", muted_color: "#9aa3b8", btn_color: "#333a4d", btn_text: "#eef1f8", link_color: "#7aa2ff" } },
  { name: "Графит", theme: { bg_mode: "color", bg_color: "#1b1e27", bg_gradient: "", bg_image: "", blur: 0, opacity: 1, accent: "#5b8cff", radius: 14, font: "Segoe UI", custom_css: "", text_color: "#eef1f8", muted_color: "#9aa3b8", btn_color: "#333a4d", btn_text: "#eef1f8", link_color: "#7aa2ff" } },
];
const pr = $("#presets");
PRESETS.forEach((p) => { const b = document.createElement("button"); b.textContent = p.name; b.onclick = async () => { settings.theme = normalizeTheme(p.theme); try { await invoke("save_settings", { settings }); loadAll(); } catch (e) { toast("" + e, true); } }; pr.appendChild(b); });

// ---------- аккордеон настроек: 9 секций, состояние запоминается ----------
const ACC_SECTION_IDS = ["sec-language", "sec-profile", "sec-net", "sec-call", "sec-audio", "sec-notif", "sec-chat", "sec-files", "sec-appearance", "sec-system", "sec-about",
  "theme-window", "theme-panels", "theme-text", "theme-buttons", "theme-accent", "theme-messages", "theme-inputs", "theme-call", "theme-css"];
function sectionsOpenMap() { return (settings.sections_open && typeof settings.sections_open === "object") ? settings.sections_open : {}; }
let accProgrammatic = false;
function renderAccordionState() {
  const open = sectionsOpenMap();
  accProgrammatic = true;
  ACC_SECTION_IDS.forEach((id) => {
    const d = document.getElementById(id);
    if (!d) return;
    if (id in open) d.open = !!open[id];
    if (!(id in open)) d.open = id === "theme-window"; // первая группа внутри закрытого раздела
  });
  setTimeout(() => { accProgrammatic = false; }, 0);
  applySettingsSection(); // на весь экран — только выбранный раздел
}
let accSaveTimer = null;
function bindAccordion() {
  const acc = $("#settings-acc");
  if (!acc) return;
  acc.querySelectorAll("details.set-sec, details.theme-group").forEach((d) => {
    d.addEventListener("toggle", () => {
      // поиск/восстановление состояния не должны перезаписывать настройку
      if (accProgrammatic || ($("#set-search")?.value || "").trim()) return;
      const map = sectionsOpenMap();
      const was = map[d.id];
      if (was === d.open) return;
      map[d.id] = d.open;
      settings.sections_open = map;
      clearTimeout(accSaveTimer);
      accSaveTimer = setTimeout(() => { invoke("save_settings", { settings }).catch(() => {}); }, 400);
    });
  });
}

// ---------- поиск по настройкам ----------
let setSearchTimer = null;
const setSearchOriginal = new Set(); // elements that got <mark> highlights
function restoreSettingsSearch() {
  document.querySelectorAll(".set-empty-hint").forEach((el) => el.remove());
  for (const el of setSearchOriginal) {
    el.querySelectorAll("mark").forEach((m) => m.replaceWith(document.createTextNode(m.textContent)));
    el.normalize();
  }
  setSearchOriginal.clear();
  document.querySelectorAll("#settings-acc .set-hit, #settings-acc .set-dim, #settings-acc .set-nohits")
    .forEach((el) => el.classList.remove("set-hit", "set-dim", "set-nohits"));
  renderAccordionState(); // вернуть запомненное состояние секций
}
$("#set-search").addEventListener("input", () => {
  clearTimeout(setSearchTimer);
  setSearchTimer = setTimeout(() => runSettingsSearch(), 250);
});
function runSettingsSearch() {
  const inp = $("#set-search");
  if (!inp) return;
  const q = inp.value.trim().toLowerCase();
  if (!q) { restoreSettingsSearch(); return; }
  restoreSettingsSearch();
  const acc = $("#settings-acc");
  if (!acc) return;
  const rowSel = "label[data-set-label], label.check, button[data-set-label], div.muted:not([id])";
  let any = false;
  acc.querySelectorAll("details.set-sec").forEach((sec) => {
    let secHit = false;
    const groupHits = new Set();
    sec.querySelectorAll(".theme-group").forEach((group) => {
      const summary = group.querySelector("summary");
      if (summary.textContent.toLowerCase().includes(q)) { groupHits.add(group); markTextMatches(summary, q); }
    });
    const rows = [...sec.querySelectorAll(rowSel)]
      .filter((el) => !el.parentElement?.closest(rowSel)); // только верхние строки
    for (const el of rows) {
      const labelText = (el.dataset.setLabel || "").toLowerCase();
      const bodyText = el.textContent.toLowerCase();
      const group = el.closest(".theme-group");
      if (labelText.includes(q) || bodyText.includes(q) || groupHits.has(group)) {
        secHit = true; any = true;
        el.classList.add("set-hit");
        markTextMatches(el, q);
      } else {
        el.classList.add("set-dim");
      }
    }
    // заголовки: только подсветка, не скрываем
    sec.querySelectorAll("h3").forEach((h) => {
      if (h.textContent.toLowerCase().includes(q)) { secHit = true; any = true; markTextMatches(h, q); }
    });
    sec.querySelectorAll(".theme-group").forEach((group) => {
      const hit = groupHits.has(group) || !!group.querySelector(".set-hit");
      if (hit) { group.open = true; secHit = true; any = true; }
      else group.classList.add("set-nohits");
    });
    if (secHit) sec.open = true;
    else sec.classList.add("set-nohits");
  });
  if (!any) {
    const hint = document.createElement("div");
    hint.className = "muted set-empty-hint";
    hint.textContent = "Ничего не найдено";
    acc.prepend(hint);
  }
}
function markTextMatches(el, q) {
  // обёртка совпадений тегом <mark>; при сбросе метки разворачиваются обратно
  setSearchOriginal.add(el);
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
  const targets = [];
  while (walker.nextNode()) {
    const n = walker.currentNode;
    if (!n.parentElement?.closest("select, textarea, input") && n.nodeValue.toLowerCase().includes(q)) targets.push(n);
  }
  for (const n of targets) {
    const text = n.nodeValue;
    const lower = text.toLowerCase();
    let idx = lower.indexOf(q);
    const frag = document.createDocumentFragment();
    let pos = 0;
    while (idx !== -1) {
      if (idx > pos) frag.appendChild(document.createTextNode(text.slice(pos, idx)));
      const mark = document.createElement("mark");
      mark.textContent = text.slice(idx, idx + q.length);
      frag.appendChild(mark);
      pos = idx + q.length;
      idx = lower.indexOf(q, pos);
    }
    if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
    n.parentNode.replaceChild(frag, n);
  }
}

// ---------- рендеринг сети: мои адаптеры + скан ----------
function adapterKeyOf(name, ip) { return `${name}|${ip}`; }
// адаптер в настройке скана узнаём по имени: адрес роутер может выдать новый
const adapterNameOf = (key) => key.slice(0, key.lastIndexOf("|"));
async function renderMyAdapters() {
  const host = $("#my-adapters-list");
  if (!host) return;
  try {
    const ads = await invoke("get_my_adapters");
    if (!ads.length) { host.innerHTML = "<span class=\"muted\">Адаптеры не найдены</span>"; return; }
    host.innerHTML = ads.map((a) => {
      const st = a.up ? '<span style="color:#3ddc84">●</span>' : '<span style="color:#666">○</span>';
      return `<div class="adapter-row" data-ip="${esc(a.ip)}" title="Клик — скопировать адрес">${st} <b>${esc(a.name)}</b><span class="adapter-ip">${esc(a.ip)}</span><span class="muted">/${a.prefix}</span></div>`;
    }).join("");
    host.querySelectorAll(".adapter-row").forEach((row) => {
      row.onclick = async () => {
        try {
          await navigator.clipboard.writeText(row.dataset.ip);
          toast(`Скопировано: ${row.dataset.ip}`);
        } catch { toast("Не скопировалось", true); }
      };
    });
  } catch (e) {
    host.textContent = "Адаптеры: " + e;
  }
}
function renderScanUI() {
  const host = $("#scan-adapters-list");
  const manual = $("#scan-manual-list");
  if (manual) {
    const list = settings.scan_manual || [];
    manual.innerHTML = list.map((s, i) => `<div class="scan-manual-row"><span>${esc(s)}</span><button data-i="${i}" title="Убрать">×</button></div>`).join("");
    manual.querySelectorAll("button[data-i]").forEach((b) => {
      b.onclick = () => {
        const arr = settings.scan_manual || [];
        arr.splice(Number(b.dataset.i), 1);
        settings.scan_manual = arr;
        invoke("save_settings", { settings }).catch(() => {});
        renderScanUI();
      };
    });
  }
  if (!host) return;
  const allowed = (settings.scan_adapters || []).map(adapterNameOf);
  invoke("get_my_adapters").then((ads) => {
    if (!ads.length) { host.innerHTML = "<div class=\"muted\">Адаптеры не найдены</div>"; return; }
    host.innerHTML = ads.map((a) => {
      const key = adapterKeyOf(a.name, a.ip);
      const on = allowed.length === 0 ? a.up : allowed.includes(a.name);
      return `<label class="check scan-adapter-check"><input type="checkbox" data-key="${esc(key)}" ${on ? "checked" : ""} /> ${a.up ? '<span style="color:#3ddc84">●</span>' : '<span style="color:#666">○</span>'} ${esc(a.name)} <span class="muted">${esc(a.ip)}</span></label>`;
    }).join("");
    host.querySelectorAll("input[data-key]").forEach((box) => {
      box.onchange = () => {
        const activeKeys = ads.filter((a) => a.up).map((a) => adapterKeyOf(a.name, a.ip));
        // рабочий список: явный, если задан; иначе все активные
        let list = ((settings.scan_adapters || []).length ? settings.scan_adapters.slice() : activeKeys.slice());
        const k = box.dataset.key;
        if (box.checked) {
          list = list.filter((x) => adapterNameOf(x) !== adapterNameOf(k));
          list.push(k);
        } else {
          list = list.filter((x) => adapterNameOf(x) !== adapterNameOf(k));
        }
        // все активные включены → авто-режим (пустой список)
        const allOn = activeKeys.length && activeKeys.every((x) => list.some((y) => adapterNameOf(y) === adapterNameOf(x)));
        settings.scan_adapters = allOn ? [] : list;
        invoke("save_settings", { settings }).catch(() => {});
        renderScanUI();
        toast("Скан: " + (allOn ? "все активные адаптеры" : `${(settings.scan_adapters || []).length} адаптеров`));
      };
    });
  }).catch(() => {});
}
$("#btn-scan-manual-add").onclick = () => {
  const inp = $("#scan-manual-input");
  if (!inp) return;
  const v = inp.value.trim();
  if (!v) return;
  // базовая проверка: IP или CIDR
  const re = /^\d{1,3}(\.\d{1,3}){3}(\/\d{1,2})?$/;
  if (!re.test(v)) { toast("Формат: 10.99.16.0/22 или 1.2.3.4", true); return; }
  const arr = settings.scan_manual || [];
  if (arr.includes(v)) { toast("Уже добавлено", true); return; }
  arr.push(v);
  settings.scan_manual = arr;
  invoke("save_settings", { settings }).catch(() => {});
  inp.value = "";
  renderScanUI();
};
let scanRunning = false;
$("#btn-scan-now").onclick = async () => {
  if (scanRunning) return toast("Скан уже идёт", true);
  scanRunning = true;
  const btn = $("#btn-scan-now");
  if (btn) btn.disabled = true;
  const prog = $("#scan-progress");
  if (prog) { prog.classList.remove("hidden"); prog.textContent = "Скан…"; }
  try {
    await invoke("scan_network");
  } catch (e) { toast("" + e, true); }
  await new Promise((r) => setTimeout(r, 300));
  renderMyAdapters();
  toast("Скан завершён");
  scanRunning = false;
  if (btn) btn.disabled = false;
};

// приглушение видео во время разговора
{
  const dk = $("#set-duck"), dl = $("#set-duck-level");
  if (dk) dk.onchange = () => {
    settings.duck_media = dk.checked;
    duckUpdate(true);
    invoke("save_settings", { settings }).catch((e) => toast("" + e, true));
  };
  if (dl) {
    dl.oninput = () => { settings.duck_level = Number(dl.value); $("#set-duck-level-v").textContent = dl.value + "%"; duckUpdate(true); };
    dl.onchange = () => invoke("save_settings", { settings }).catch((e) => toast("" + e, true));
  }
}

// биндинг настроек чата
{
  const st = $("#set-show-typing");
  if (st) st.onchange = () => {
    settings.show_typing = st.checked;
    invoke("save_settings", { settings }).catch((e) => toast("" + e, true));
  };
  const receipts = $("#set-read-receipts");
  if (receipts) receipts.onchange = () => {
    settings.read_receipts = receipts.checked;
    if (receipts.checked) { lastReadSent = ""; markDirectChatRead(); }
    invoke("save_settings", { settings }).catch((e) => toast("" + e, true));
  };
  const game = $("#set-share-game");
  if (game) game.onchange = () => {
    settings.share_game = game.checked;
    renderGameList();
    invoke("save_settings", { settings }).catch((e) => toast("" + e, true));
  };
  const audioStyle = $("#set-audio-player-style");
  if (audioStyle) audioStyle.onchange = () => {
    settings.audio_player_style = audioStyle.value;
    document.querySelectorAll(".audio-player").forEach((el) => el.setAudioStyle());
    invoke("save_settings", { settings }).catch((e) => toast("Не сохранилось: " + e, true));
  };
}

bindAccordion();
try {
  await listen("safedrop-scan-progress", (e) => {
    const { done = 0, total = 0 } = e.payload || {};
    const prog = $("#scan-progress");
    if (!prog) return;
    if (total && done < total) {
      prog.classList.remove("hidden");
      prog.textContent = `Скан: ${done}/${total}`;
    } else {
      prog.textContent = "Готово";
      setTimeout(() => prog.classList.add("hidden"), 1500);
    }
  });
} catch {}

// ---------- события из Rust ----------
try {
  await listen("safedrop-quit-requested", () => closeAppWindow(true));
  await listen("safedrop-peers", async (e) => {
    peers = Array.isArray(e.payload) ? e.payload : await invoke("get_peers").catch(() => peers);
    checkLinuxPeerVersions();
    migratePinned();
    if ((!sel() || sel().hidden) && !selGroup && shownPeers().length) {
      const ip = shownPeers()[0].ip; selectedIp = ip;
      try { chats[ip] = await invoke("get_chat", { peerIp: ip }); chats[ip].forEach((m) => seenIds.add(m.id)); } catch {}
    }
    schedulePeerUi();
  });
  // новый адрес оказался уже знакомым компьютером (тот же ключ): его чат
  // переехал в чат контакта — перечитать, непрочитанные перенести
  await listen("safedrop-contacts-merged", async (e) => {
    const map = e.payload || {};
    let reload = false;
    for (const [from, to] of Object.entries(map)) {
      if (unread[from]) { unread[to] = (unread[to] || 0) + unread[from]; delete unread[from]; }
      delete chats[from]; delete chats[to];
      if (selectedIp === from) selectedIp = to;
      if (selectedIp === to) reload = true;
      // показы экрана этого контакта: стоп теперь придёт с нового адреса
      for (const v of Object.values(views)) if (v.ip === from) v.ip = to;
    }
    if (reload && !selGroup) {
      try { chats[selectedIp] = await invoke("get_chat", { peerIp: selectedIp }); chats[selectedIp].forEach((m) => seenIds.add(m.id)); } catch { chats[selectedIp] = []; }
    }
    migratePinned();
    renderAll(); renderChat();
  });
  await listen("safedrop-chat", (e) => {
    const m = e.payload;
    if (!pushMsg(m)) return; // дубль
    const key = m.peer || curKey();
    setTypingState(key, m.from_nick, false); // сообщение пришло — «печатает» снимаем
    try { wtChatIncoming(m, key); } catch {}
    const sameChat = key === curKey();
    if (sameChat) { renderChat(); if (key === selectedIp) markDirectChatRead(); }
    else { unread[m.peer] = (unread[m.peer] || 0) + 1; renderContacts(); renderGroups(); toast(`<svg class='ic' viewBox='0 0 24 24'><path d="M20,2H4A2,2,0,0,0,2,4V22l4-4H20a2,2,0,0,0,2-2V4A2,2,0,0,0,20,2Z"/></svg> ${msgAuthor(m)}: ${(m.text || "<svg class='ic' viewBox='0 0 24 24'><path d='M20,3H4A2,2,0,0,0,2,5V16.76l4.88-4.88A3,3,0,0,1,11,11.76l.87-.88A3,3,0,0,1,14,10a3,3,0,0,1,2.12.88L22,16.76V5A2,2,0,0,0,20,3ZM11,9a2,2,0,1,1,2-2A2,2,0,0,1,11,9ZM21.93,19.51a2,2,0,0,1-1.42,1.42A1.7,1.7,0,0,1,20,21H4a1.7,1.7,0,0,1-.51-.07,2,2,0,0,1-1.42-1.42L4,17.58l4.29-4.29a1,1,0,0,1,1.42,0L11,14.59l2.29-2.3a1,1,0,0,1,1.42,0L20,17.58Z'/></svg> картинка").slice(0, 80)}`); }
    // Sound only when the app is not in the foreground. In a focused window
    // the open chat stays silent; any other chat still plays the sound.
    const foreground = !document.hidden && document.hasFocus();
    if (!sameChat || !foreground) playMsgSound();
    if (!foreground) pingHidden();
  });
  await listen("safedrop-ctx-send", (e) => handlePending(e.payload));
  await listen("safedrop-peer-lost", (e) => {
    const ip = e.payload?.ip; if (!ip) return;
    toast(`<span style="color:#666">●</span> ${esc(callName(ip))} отключился`);
    if (currentCall === ip) {
      if (!activeCallAnsweredAt) { playCallLeaveSound(); hangup(); }
      else if (pc?.connectionState !== "connected") holdCall(); // голос ещё идёт — звонок жив
    }
    if (gpc[ip]) {
      dropGroupMember(ip); // закрывает и показы с ним
      if (groupCall) playCallLeaveSound();
      renderCallPanel(); renderCallStage();
      if (groupCall && !Object.keys(gpc).length) endGroupCall(true);
    }
    for (const [sid, v] of Object.entries(views)) if (v.ip === ip) closeView(sid);
    for (const [sid, s] of Object.entries(myShares)) {
      if (s.pcs[ip]) { try { s.pcs[ip].close(); } catch {} delete s.pcs[ip]; }
    }
    for (const [sid, s] of Object.entries(myShares)) {
      if (!Object.keys(s.pcs).length) stopShare(sid, false);
    }
    renderStages();
  });
  await listen("safedrop-chat-changed", async (e) => {
    const key = e.payload?.peer;
    if (allChatsCache && key && key in allChatsCache) {
      try { allChatsCache[key] = await invoke("get_chat", { peerIp: key }); } catch {}
    }
    if (key && (key === selectedIp || key === curKey())) {
      try { chats[key] = await invoke("get_chat", { peerIp: key }); chats[key].forEach((m) => seenIds.add(m.id)); } catch {}
      renderChat();
    }
  });
  // Прямое обновление галочек по ack — гарантия отображения «доставлено».
  await listen("safedrop-chat-ack", async (e) => {
    const p = e.payload || {};
    const ids = new Set(p.ids || []);
    if (!ids.size) return;
    let hit = false;
    for (const key of Object.keys(chats)) {
      const rows = chats[key] || [];
      for (const m of rows) {
        if (m && m.from_me && ids.has(m.id) && m.status !== "delivered") {
          m.status = "delivered";
          hit = true;
        }
      }
    }
    if (hit) renderChat();
  });
  await listen("safedrop-typing", (e) => {
    const v = e.payload || {};
    const key = v.group ? `g:${v.group}` : (v.ip || "");
    if (!key) return;
    const nick = v.nickname || v.from || "";
    if (!nick) return;
    setTypingState(key, nick, true);
  });
  await listen("safedrop-transfers", () => refreshTransfers());
  await listen("safedrop-file-offer", (e) => { incomingFileOffers.push(e.payload); showNextIncomingFileOffer(); playNotifySound(); pingHidden(); });
  await listen("safedrop-file-offer-expired", (e) => expireIncomingFileOffer(e.payload?.id));
  await listen("safedrop-received", (e) => {
    if (e.payload?.kind === "chat-media") { refreshChatMedia(e.payload.filename); refreshTransfers(); return; }
    toast(`<svg class='ic' viewBox='0 0 24 24'><path d='M20,11H7.83l5.59-5.59L12,4l-8,8,8,8,1.41-1.41L7.83,13H20Z'/></svg> Получен файл: ${e.payload.filename}`); playFileSound(); pingHidden(); refreshTransfers();
  });
  await listen("safedrop-cancelled", (e) => { toast(`<svg class='ic' viewBox='0 0 24 24'><path d='M6,6H18V18H6Z'/></svg> Отменено: ${e.payload.filename} (хвост удалён)`); refreshTransfers(); });
  await listen("safedrop-call-offer", async (e) => {
    const { ip, sdp, from, group, call } = e.payload;
    if (group?.id) {
      if (groupCall && sameGroupCall(groupCall, group)) {
        await connectMeshPeer(ip, sdp, groupCall);
        return;
      }
      // Предложение от участника может обогнать приглашение или настройку микрофона.
      const waiting = pendingOffer?.group;
      if (group.mesh || (waiting && pendingOffer.ip !== ip && sameGroupCall(waiting, group))) {
        if (!waiting || (sameGroupCall(waiting, group) && (groupCallHasPeer(waiting, ip) || groupHasMember(group.id, ip)))) queueMeshOffer(ip, sdp, group);
        return;
      }
      if (waiting && pendingOffer.ip === ip && sameGroupCall(waiting, group)) return;
      // Участник группы звонит в неё заново, не зная, что звонок уже идёт (у него
      // пропадала связь). Не «занято», а рассказываем ему о звонке — он войдёт в него.
      if (groupCall && groupCall.id === group.id && !group.mesh && groupHasMember(group.id, ip)) {
        invoke("sig_send", { peerIp: ip, payload: groupCallStatePayload(groupCall, true) }).catch(() => {});
        return;
      }
      if (currentCall || groupCall || pendingOffer || callSetupPeer) {
        missedWhileBusy(ip, from, group);
        // занят: busy — на другом своём устройстве звонок пусть звонит дальше
        await invoke("sig_send", { peerIp: ip, payload: { kind: "call-hangup", from: myNick(), busy: true } }).catch(() => {});
        return;
      }
      pendingOffer = { ip, sdp, group, from: from || "", at: Date.now() };
      renderConv();
      $("#cm-name").textContent = `${group.name || "Группа"} — звонит ${from} · ${ip}`;
      $("#cm-avatar").outerHTML = `<span class="ava lg"><span><svg class="ic" viewBox="0 0 24 24" style="width:28px;height:28px"><g transform="translate(1.5 1.5)" stroke-width="1.35"><g fill="none" fill-rule="evenodd" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="translate(1 2)"> <path d="m7.5.5c1.65685425 0 3 1.34314575 3 3v2c0 1.65685425-1.34314575 3-3 3s-3-1.34314575-3-3v-2c0-1.65685425 1.34314575-3 3-3zm7 14v-.7281753c0-3.1864098-3.6862915-5.2718247-7-5.2718247s-7 2.0854149-7 5.2718247v.7281753c0 .5522847.44771525 1 1 1h12c.5522847 0 1-.4477153 1-1z"/> <path d="m11.5199327.67783074c1.1547685.41741154 1.9800673 1.52341097 1.9800673 2.82216926v1c0 1.29707884-.8475766 2.5813505-2 3 .6742649-.91876977 1.0109204-2.0857069 1.0099664-3.50081137s-.3309652-2.52222377-.9900337-3.32135789zm4.9800673 14.82216926h1c.5522847 0 1-.4477153 1-1 0-.2427251 0-.4854502 0-.7281753 0-2.1698712-1.7094418-3.82917861-3.8465775-4.66705336 0 0 2.8465775 2.39522866 1.8465775 6.39522866z" fill="currentColor"/> </g></g></svg></span></span>`.replace('class="ava lg', 'id="cm-avatar" class="ava lg');
      $("#call-modal").classList.remove("hidden");
      incomingRingtoneStart(); pingHidden();
      return;
    }
    if (currentCall || groupCall || pendingOffer || callSetupPeer) {
      if (currentCall === ip) {
        // он вылетел и просто позвонил заново: звонок с ним у нас ещё открыт
        if (activeCallAnsweredAt && (callLost || (call && call !== callId))) { callId = call || ""; await answerResume(ip, sdp); }
        return;
      }
      missedWhileBusy(ip, from);
      await invoke("sig_send", { peerIp: ip, payload: { kind: "call-hangup", from: myNick(), busy: true } }).catch(() => {});
      return;
    }
    pendingOffer = { ip, sdp, call, from: from || "", at: Date.now() };
    renderConv();
    const p = peers.find((x) => x.ip === ip);
    $("#cm-name").textContent = `${p ? myAlias(p) || from || dispName(p) : from || ip} · ${showAddr(ip)}`;
    $("#cm-avatar").outerHTML = (p ? avaHTML(p, "lg") : `<span class="ava lg"><span>?</span></span>`).replace('class="ava lg', 'id="cm-avatar" class="ava lg');
    $("#call-modal").classList.remove("hidden");
    incomingRingtoneStart(); pingHidden();
  });
  await listen("safedrop-call-answer", async (e) => {
    const t = e.payload;
    if (pc && currentCall === t.ip) {
      try {
        await pc.setRemoteDescription(remoteDesc(t.sdp));
        await flushInIce();
        if (!activeCallAnsweredAt) activeCallAnsweredAt = Date.now();
        ringbackStop();
        playCallJoinSound();
      } catch {}
      return;
    }
    const g = gpc[t.ip];
    if (g) {
      try {
        await g.pc.setRemoteDescription(remoteDesc(t.sdp));
        await flushGin(t.ip);
        if (groupCall && !activeCallAnsweredAt) activeCallAnsweredAt = Date.now();
        if (groupCall?.takeover) { groupCall.takeover = false; sendOwnGroupCall(groupCall, true, true); }
        ringbackStop();
        playCallJoinSound();
      } catch {}
    }
  });
  await listen("safedrop-ice", async (e) => {
    const t = e.payload;
    if (pc && currentCall === t.ip) {
      recentIce.push(t.candidate); if (recentIce.length > 64) recentIce.shift();
      if (pc.remoteDescription) { try { await pc.addIceCandidate(JSON.parse(t.candidate)); } catch {} }
      else iceInBuf.push(t.candidate); // придёт раньше answer — подождёт
      return;
    }
    const g = gpc[t.ip];
    if (g) {
      if (g.pc.remoteDescription) { try { await g.pc.addIceCandidate(JSON.parse(t.candidate)); } catch {} }
      else { ginBuf[t.ip] = ginBuf[t.ip] || []; ginBuf[t.ip].push(t.candidate); }
      return;
    }
    // звонок ещё звенит (или приглашение не дошло): кандидат подождёт ответа
    earlyIcePush(t.ip, t.candidate);
  });
  await listen("safedrop-call-wait", (e) => onCallWait(e.payload || {}));
  await listen("safedrop-call-resume", async (e) => {
    const { ip, sdp, call } = e.payload || {};
    if (currentCall === ip && call && call === callId && activeCallAnsweredAt) await answerResume(ip, sdp);
    else if (endedCalls.has(call)) sendHangup(ip);
  });
  await listen("safedrop-hangup", (e) => {
    const ip = e.payload?.ip;
    if (ip && returnOffer?.ip === ip) hideReturn();
    if (pendingOffer?.ip === ip) {
      void closePendingOffer("missed", false);
      return;
    }
    // участника могли уже убрать из списка (связь пропадала), а соединение или показ с ним остались
    if (groupCall && ip && (groupCall.members.includes(ip) || gpc[ip])) {
      const g = gpc[ip], joined = !!g?.pc.remoteDescription || groupCall.heard?.has(ip);
      const late = g?.ringAt && Date.now() - g.ringAt >= RING_FOR - 5000;
      dropGroupMember(ip);
      playCallLeaveSound();
      toast(`${callName(ip)} ${t(joined ? "больше не в звонке" : late ? "не отвечает" : "не взял трубку")}`);
      if (!Object.keys(gpc).length) endGroupCall(true);
      return;
    }
    if (groupCall || currentCall !== ip) return; // чужой или устаревший hangup
    ringbackStop();
    void closeScreensForPeer(ip);
    playCallLeaveSound();
    // отбой до ответа: сразу — отклонил, под конец минуты — просто не взял трубку
    callDeclined = !activeCallAnsweredAt && Date.now() - callRingAt < RING_FOR - 5000;
    toast(activeCallAnsweredAt || callReturning ? "Звонок завершён" : callDeclined ? "Звонок отклонён" : "Нет ответа"); hideCallUI();
  });
  await listen("safedrop-group-call-state", (e) => onGroupCallState(e.payload));
  await listen("safedrop-own-group-call", (e) => onOwnGroupCall(e.payload));
  await listen("safedrop-groups", (e) => {
    groups = e.payload || []; normalizeGroups();
    renderGroups(); renderConv(); renderPeerCard();
    if (selGroup && !curGroup()) { selGroup = null; renderConv(); renderPeerCard(); renderChat(); }
  });
  await listen("safedrop-key-changed", (e) => onKeyChanged(e.payload || {}));
  await listen("safedrop-server", (e) => renderServer(e.payload));
  await listen("safedrop-pair", (e) => {
    const { state, msg } = e.payload || {};
    if (state === "joining") {
      if (pairTimer) { clearInterval(pairTimer); pairTimer = null; }
      $("#pair-code").textContent = "";
      setPairQr("");
      $("#pair-status").textContent = "Новое устройство вводит код…";
    } else if (state === "done") {
      pairStop(`Подключено: ${msg || "новое устройство"}. История чатов сейчас перейдёт на него.`);
      toast(`Подключено: ${esc(msg || "новое устройство")}`);
    } else if (state === "error") {
      if (/занят/.test(msg || "") && pairEnds) { pairStart(true); return; }
      pairStop(`Не вышло: ${msg || "ошибка"}`);
    }
  });
  // свой профиль поменяли на другом своём устройстве
  await listen("safedrop-profile", (e) => {
    if (!e.payload) return;
    profile = e.payload;
    $("#me-nick").textContent = profile.nickname || settings.device_name;
    if ($("#set-nick") && document.activeElement !== $("#set-nick")) $("#set-nick").value = profile.nickname || "";
    try { renderMyAvatar(); } catch {}
  });
  // звонок приняли или отклонили на другом своём устройстве — здесь не звонит
  await listen("safedrop-call-elsewhere", (e) => {
    const { ip, what } = e.payload || {};
    if (!ip || !pendingOffer || groupPeerIp(pendingOffer.ip) !== groupPeerIp(ip)) return;
    const o = pendingOffer;
    pendingOffer = null;
    if (o.group?.id && what === "call-answer") {
      const ask = (o.group.members || []).map((m, i) => resolveMember(m, o.group.aliases?.[i]));
      groupCallLive[o.group.id] = { notified: true, since: o.at, hold: Date.now() + GROUP_LIVE_HOLD, ask, starter: o.from, session: o.group.session || "", name: o.group.name || "", initiator: o.group.initiator || o.ip, by: { [groupPeerIp(o.ip)]: { members: [], at: Date.now() } } };
      renderGroups();
    }
    $("#call-modal").classList.add("hidden");
    ringbackStop();
    renderConv();
    toast(what === "call-answer" ? "Звонок принят на другом устройстве" : "Звонок отклонён на другом устройстве");
  });
  loadServer();
  await listen("safedrop-linux-update-available", (e) => noteLinuxUpdate(e.payload));
  await listen("safedrop-update-offer", async (e) => {
    if (hostOs === "linux") return;
    const { version, path, peer, filename, signed, sig_error } = e.payload;
    // ставим только установщик с подписью SafeDrop (проверена в Rust); без неё —
    // ни окна, ни кнопки «всё равно установить»
    if (signed === false) { toast(`Обновление от ${peer || "?"} отклонено: ${sig_error || "нет подписи"}`, true); return; }
    let my = "0.0.0";
    try { my = (await invoke("get_build_info")).version; } catch {}
    if (!version) { toast(`<svg class='ic' viewBox='0 0 24 24'><path d='M21,8H17.17A5,5,0,0,0,13,4.17V3H11V4.17A5,5,0,0,0,6.83,8H3V20a2,2,0,0,0,2,2H19a2,2,0,0,0,2-2ZM12,6a3,3,0,0,1,3,3H9A3,3,0,0,1,12,6Z'/></svg> Пришёл пакет обновлений без версии от ${peer} — пропущен`, true); return; }
    if (updSkip.has(version + path)) return;
    const cmp = cmpVer(version, my);
    if (cmp < 0) { toast(`<svg class='ic' viewBox='0 0 24 24'><path d='M21,8H17.17A5,5,0,0,0,13,4.17V3H11V4.17A5,5,0,0,0,6.83,8H3V20a2,2,0,0,0,2,2H19a2,2,0,0,0,2-2ZM12,6a3,3,0,0,1,3,3H9A3,3,0,0,1,12,6Z'/></svg> Пакет v${version} от ${peer} старее твоей v${my} — пропущен`); return; }
    updOffer = { version, path };
    if (cmp === 0) {
      $("#upd-ver").textContent = `v${version} (у тебя v${my}) — та же версия, переустановить?`;
    } else {
      $("#upd-ver").textContent = `v${version} (у тебя v${my})`;
    }
    $("#upd-from").textContent = `Прислал: ${peer} · ${filename || ""}`;
    $("#update-modal").classList.remove("hidden");
  });
  await listen("safedrop-screen-offer", (e) => { pingHidden(); acceptScreenView(e.payload).catch((err) => toast(`Экран: ${err}`, true)); });
  await listen("safedrop-screen-answer", async (e) => {
    const t = e.payload;
    const c = myShares[t.share_id]?.pcs[t.ip];
    if (c && !c.remoteDescription) { try { await c.setRemoteDescription(remoteDesc(t.sdp)); } catch {} }
    const buf = sinBuf[t.share_id + t.ip] || []; delete sinBuf[t.share_id + t.ip];
    for (const cd of buf) { try { await c?.addIceCandidate(JSON.parse(cd)); } catch {} }
  });
  await listen("safedrop-screen-ice", async (e) => {
    const t = e.payload;
    const mine = myShares[t.share_id]?.pcs[t.ip];
    if (mine) {
      if (mine.remoteDescription) { try { await mine.addIceCandidate(JSON.parse(t.candidate)); } catch {} }
      else { const k = t.share_id + t.ip; sinBuf[k] = sinBuf[k] || []; sinBuf[k].push(t.candidate); }
      return;
    }
    const v = views[t.share_id];
    if (v) {
      if (v.pc.remoteDescription) { try { await v.pc.addIceCandidate(JSON.parse(t.candidate)); } catch {} }
      else v.inbuf.push(t.candidate);
      return;
    }
    // кандидат обогнал само предложение показа (через сервер — разные каналы)
    earlyIcePush("s:" + t.share_id, t.candidate);
  });
  await listen("safedrop-screen-stop", async (e) => {
    const t = e.payload;
    if (t.request && myShares[t.share_id]?.pcs?.[t.ip]) {
      const share = myShares[t.share_id];
      try { share.pcs[t.ip].close(); } catch {}
      delete share.pcs[t.ip];
      delete share.pcsAt?.[t.ip];
      share.targets = (share.targets || []).filter((target) => target !== t.ip);
      if (!Object.keys(share.pcs).length) await stopShare(t.share_id, false);
      else { renderStages(); renderShareList(); renderCallStage(); updateBusy(); }
      return;
    }
    if (t.request) return;
    noteEndedShare(t.ip, t.share_id);
    // закрыть показ может только тот, кто его ведёт (share_id видят все зрители)
    if (views[t.share_id] && views[t.share_id].ip === t.ip) { closeView(t.share_id); renderCallStage(); toast("Демонстрация завершена"); }
  });
} catch {}

// ---------- совместный просмотр YouTube ----------
// Сессия живёт, пока идёт звонок. Плеер создаётся один раз и переиспользуется
// для большого окна, мини-окна и повторного входа.
const WT_POS_KEY = "sd.wt.mini";
const WT_VOL_KEY = "sd.wt.vol";
const wtState = {
  player: null, playerReady: false,
  videoId: null, title: "", by: "", vertical: false,
  session: false, open: false, mini: false, bg: false, joining: false,
  applyingUntil: 0, justLoadedUntil: 0, joinedUntil: 0, contentDuration: 0,
  // seq от времени запуска: после перезапуска приложения номера не начинаются
  // заново с нуля и не отбрасываются как старые у остальных участников.
  seen: {}, lastAt: {}, seq: Date.now(),
  syncTimer: null, uiTimer: null, readyTimer: null, nowTimer: null,
  seeking: false, vol: 70, muted: false,
  pending: null, remotePos: 0, remotePaused: true,
  viewers: {},
  // общая очередь: список видео и её версия (счётчик Лэмпорта, без часов)
  queue: [], qv: 0, advancedAt: 0,
  // повтор: "off" | "all" (плейлист по кругу) | "one" (это видео); lv — версия
  loop: "off", lv: 0,
};
window.__wtId = window.__wtId || null;
let wtUiSig = "";

function myNick() { return profile.nickname || settings?.device_name || "Я"; }
function wtQ(id) { return document.getElementById(id); }
function wtOn(id, ev, fn) { const el = wtQ(id); if (el) el.addEventListener(ev, fn); return el; }
function wtFmt(s) {
  s = Math.max(0, Number(s) || 0);
  const m = Math.floor(s / 60), r = Math.floor(s % 60);
  return m + ":" + String(r).padStart(2, "0");
}
function wtNick(ip, fallback) {
  try {
    const p = typeof callPeerByIp === "function" ? callPeerByIp(ip) : null;
    if (p) return dispName(p);
  } catch {}
  return fallback || ip || "Участник";
}

function parseYT(url) {
  const raw = String(url || "");
  const m = raw.match(/(?:youtube\.com\/(?:watch\?[^ ]*v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/);
  const t = raw.match(/[?&#]t=(\d+)/);
  return { id: m && m[1], start: t ? Number(t[1]) : 0, vertical: /\/shorts\//.test(raw) };
}

function wtHasSession() { return !!wtState.session && !!wtState.videoId; }
function wtIsWatching() { return !!(wtState.open || wtState.mini || wtState.bg); }
function wtSessionInfo() {
  if (!wtHasSession()) return null;
  return { id: wtState.videoId, title: wtState.title || "Видео", by: wtState.by || "", vertical: !!wtState.vertical };
}

function wtTargets() {
  if (typeof inVoice !== "function" || !inVoice()) return [];
  let list = [];
  if (currentCall) list = [currentCall];
  else if (groupCall && Array.isArray(groupCall.members)) list = groupCall.members.slice();
  else if (typeof gpc !== "undefined") list = Object.keys(gpc);
  list = [...new Set(list)].filter((ip) => ip && ip !== myIp);
  return list.filter((ip) => {
    const p = (typeof peers !== "undefined" ? peers : []).find((x) => x.ip === ip);
    return !p || p.supports_watch !== false;
  });
}

function wtSetSession(videoId, title, by, vertical) {
  if (wtState.videoId !== videoId) wtState.contentDuration = 0;
  wtState.videoId = videoId;
  wtState.session = true;
  wtState.title = title || "Видео";
  wtState.by = by || wtState.by || myNick();
  wtState.vertical = !!vertical;
  window.__wtId = videoId;
  wtQ("watch-together")?.classList.toggle("wt-vert", !!vertical);
  // размытая обложка по бокам вертикального видео (id только [A-Za-z0-9_-])
  wtQ("wt-stage")?.style.setProperty("--wt-bg", `url("https://i.ytimg.com/vi/${videoId}/hqdefault.jpg")`);
  wtRenderQueue();
  wtRefreshUI();
}

function wtClearSession() {
  wtState.session = false; wtState.videoId = null; wtState.title = ""; wtState.by = "";
  wtState.vertical = false; wtState.pending = null;
  wtState.remotePos = 0; wtState.remotePaused = true; wtState.viewers = {};
  wtState.queue = []; wtState.qv = 0;
  wtState.loop = "off"; wtState.lv = 0;
  wtRenderQueue(); wtRenderLoop();
  window.__wtId = null;
  wtQ("watch-together")?.classList.remove("wt-vert");
  wtQ("wt-stage")?.style.removeProperty("--wt-bg");
  wtRefreshUI();
}

// Шлёт ли этот адрес участник текущего звонка (с учётом его других адресов).
function callHasIp(ip) {
  if (!ip || !inVoice()) return false;
  const ms = webMembers().concat(typeof gpc !== "undefined" ? Object.keys(gpc) : []);
  if (ms.includes(ip)) return true;
  const p = peers.find((x) => x.ip === ip || (x.ips || []).includes(ip));
  return !!p && [p.ip, ...(p.ips || [])].some((a) => ms.includes(a));
}
function wtAdopt(p) {
  if (!wtIdOk(p.video)) return;
  wtSetSession(p.video, p.title || "Видео", p.by || p.from || wtState.by, !!p.vertical);
  wtState.remotePos = Number(p.pos) || 0;
  wtState.remotePaused = !!p.paused;
}

function wtSend(payload, directIp) {
  if (typeof inVoice !== "function" || !inVoice()) return;
  const targets = directIp ? [directIp] : wtTargets();
  if (!targets.length) return;
  const msg = Object.assign({
    kind: "yt-sync",
    from: myNick(),
    at: Date.now(),
    seq: ++wtState.seq,
    video: wtState.videoId || "",
    title: wtState.title || "",
    by: wtState.by || "",
    vertical: !!wtState.vertical,
    watching: wtIsWatching(),
    queue: wtState.queue,
    qv: wtState.qv,
    loop: wtState.loop,
    lv: wtState.lv,
  }, payload || {});
  for (const ip of targets) invoke("sig_send", { peerIp: ip, payload: msg }).catch(() => {});
}

function wtSendState(directIp) {
  if (!wtHasSession() || !wtState.playerReady || !wtState.player) return;
  let pos = wtState.remotePos, paused = true, dur = 0;
  try {
    pos = wtState.player.getCurrentTime() || 0;
    dur = wtState.player.getDuration() || 0;
    paused = wtState.player.getPlayerState() !== 1;
    const vd = wtState.player.getVideoData ? wtState.player.getVideoData() : null;
    if (vd && vd.title && wtState.title === "Видео") wtState.title = vd.title;
  } catch {}
  // Реклама: не рассылаем позицию рекламного ролика как позицию видео.
  if (!directIp && dur > 0 && dur < 30 && wtState.contentDuration > 60) return;
  wtSend({ action: "state", pos, paused, watching: wtIsWatching(), dur }, directIp);
}

function wtMarkViewer(ip, watching) {
  if (!ip || !watching || ip === myIp) return;
  wtState.viewers[ip] = Date.now();
}
// IP смотрящих участников (без себя), устаревшие отметки выкидываются.
function wtViewerIps() {
  const now = Date.now();
  for (const [ip, ts] of Object.entries(wtState.viewers)) {
    if (now - ts > 12000 || ip === myIp) delete wtState.viewers[ip];
  }
  return Object.keys(wtState.viewers);
}

function wtStatus(text) {
  const el = wtQ("wt-now");
  if (el) el.textContent = text || "";
  if (wtState.nowTimer) clearTimeout(wtState.nowTimer);
  if (text) wtState.nowTimer = setTimeout(() => {
    const e2 = wtQ("wt-now");
    if (e2) e2.textContent = wtHasSession() ? "Идёт совместный просмотр" : "";
  }, 8000);
}
function wtLoadText(text) { const el = wtQ("wt-load-text"); if (el) el.textContent = text || ""; }
function wtShowLoader(on, text) {
  const l = wtQ("wt-loader"); if (!l) return;
  l.classList.toggle("hidden", !on);
  if (text) wtLoadText(text);
}
function wtShowError(text, retry = true) {
  wtShowLoader(false);
  const box = wtQ("wt-error"), t = wtQ("wt-error-text"), b = wtQ("wt-error-retry");
  if (t) t.textContent = text || "Ошибка плеера";
  if (b) b.classList.toggle("hidden", !retry);
  box?.classList.remove("hidden");
}
function wtHideError() { wtQ("wt-error")?.classList.add("hidden"); }
function wtShowEmpty(on) { wtQ("wt-empty")?.classList.toggle("hidden", !on); }
function wtHideMenu() { wtQ("wt-menu")?.classList.add("hidden"); wtQ("wt-queue")?.classList.add("hidden"); }

function wtSyncEntryButtons() {
  const on = wtHasSession();
  for (const id of ["vb-watch", "cs-yt"]) wtQ(id)?.classList.toggle("on", on);
  for (const id of ["vb-wt-play", "cs-wt-play"]) wtQ(id)?.classList.toggle("hidden", !(on && wtState.bg));
}
let wtViewersSig = "";
function wtRefreshViewers() {
  const el = wtQ("wt-viewers");
  if (!el) return;
  const ips = wtViewerIps();
  const me = wtIsWatching();
  const n = ips.length + (me ? 1 : 0);
  const sig = wtHasSession() && n > 0 ? (me ? "me," : "") + ips.join(",") : "";
  if (sig === wtViewersSig) return;
  wtViewersSig = sig;
  if (!sig) { el.innerHTML = ""; return; }
  const faces = [];
  if (me) faces.push(`<span class="ava" title="Ты"><span>${avaInner(profile.avatar, (myNick()[0] || "?").toUpperCase())}</span></span>`);
  for (const ip of ips.slice(0, me ? 3 : 4)) {
    const p = callPeerByIp(ip);
    const nm = p ? dispName(p) : ip;
    faces.push(`<span class="ava" title="${esc(nm)}"><span>${avaInner(p ? dispAva(p) : "", (nm[0] || "?").toUpperCase())}</span></span>`);
  }
  el.innerHTML = `<span class="wt-faces">${faces.join("")}</span><span>смотрят: ${n}</span>`;
}
function wtRefreshUI() {
  const info = wtSessionInfo();
  const title = wtQ("wt-title");
  if (title) title.textContent = info ? (info.title || "Видео") : "Смотреть вместе";
  const by = wtQ("wt-by");
  if (by) by.textContent = info && info.by ? "включил(а) " + info.by : "";
  wtSyncEntryButtons();
  wtRefreshViewers();
  const sig = [info ? info.id : "", info ? info.title : "", info ? info.by : ""].join("|");
  if (sig !== wtUiSig) {
    wtUiSig = sig;
    if (typeof inVoice === "function" && inVoice() && typeof renderCallStage === "function") renderCallStage();
  }
}

function wtTileHTML(info) {
  return `<img class="wt-thumb" src="https://i.ytimg.com/vi/${esc(info.id)}/mqdefault.jpg" alt="">` +
    `<b>Смотреть вместе</b><small>${esc(info.title || "Видео")}</small>` +
    (info.by ? `<small class="wt-tile-by">${esc(info.by)}</small>` : "") +
    `<button class="watch-btn">Смотреть</button>`;
}

// ---------- плеер ----------
// Плеер YouTube — только встроенный кадр (iframe), без скрипта iframe_api:
// скрипт работал бы в главном окне и мог бы вызывать команды SafeDrop. С
// кадром общаемся теми же сообщениями, что и сам iframe_api.
class YtPlayer {
  constructor(host, { onReady, onStateChange, onError }) {
    this.on = { onReady, onStateChange, onError };
    this.info = {}; this.infoAt = 0; this.state = -1; this.ready = false;
    const f = this.frame = document.createElement("iframe");
    f.id = host.id;
    f.allow = "autoplay; encrypted-media; fullscreen; picture-in-picture";
    f.referrerPolicy = "strict-origin-when-cross-origin";
    f.width = f.height = "100%"; f.style.border = "0";
    f.src = "https://www.youtube-nocookie.com/embed/?" + new URLSearchParams({
      enablejsapi: 1, rel: 0, modestbranding: 1, playsinline: 1,
      controls: 0, disablekb: 1, fs: 0, origin: location.origin, widgetid: 1,
    });
    this.onMessage = (e) => {
      if (e.source !== f.contentWindow || e.origin !== "https://www.youtube-nocookie.com") return;
      let m; try { m = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
      if (m) this.receive(m);
    };
    window.addEventListener("message", this.onMessage);
    // здороваемся до самого onReady: первый ответ (readyToListen) приходит
    // раньше, чем кадр готов, и без нового приветствия он замолкает
    this.hello = setInterval(() => this.post({ event: "listening" }), 250);
    host.replaceWith(f);
  }
  post(m) {
    try { this.frame.contentWindow?.postMessage(JSON.stringify({ ...m, id: 1, channel: "widget" }), "https://www.youtube-nocookie.com"); } catch {}
  }
  call(func, ...args) { this.post({ event: "command", func, args }); }
  receive(m) {
    if (m.event === "onReady") {
      if (this.ready) return;
      this.ready = true;
      clearInterval(this.hello);
      for (const ev of ["onStateChange", "onError"]) this.call("addEventListener", ev);
      this.on.onReady();
    } else if (m.event === "onStateChange") this.setState(Number(m.info));
    else if (m.event === "onError") this.on.onError({ data: Number(m.info) });
    else if ((m.event === "infoDelivery" || m.event === "initialDelivery") && m.info && typeof m.info === "object") {
      Object.assign(this.info, m.info);
      if (typeof m.info.currentTime === "number") this.infoAt = Date.now();
      if (typeof m.info.playerState === "number") this.setState(m.info.playerState);
    }
  }
  setState(st) {
    if (!Number.isFinite(st) || st === this.state) return;
    // время до паузы/продолжения фиксируем, чтобы не досчитать лишнего
    this.info.currentTime = this.getCurrentTime(); this.infoAt = Date.now();
    this.state = st;
    this.on.onStateChange({ data: st });
  }
  getPlayerState() { return this.state; }
  getCurrentTime() {
    const t = Number(this.info.currentTime) || 0;
    if (this.state !== 1 || !this.infoAt) return t;
    // между сообщениями досчитываем сами, но не дальше пары секунд
    return t + Math.min(2, (Date.now() - this.infoAt) / 1000) * (Number(this.info.playbackRate) || 1);
  }
  getDuration() { return Number(this.info.duration) || 0; }
  getVideoData() {
    const d = this.info.videoData || {};
    return { video_id: String(d.video_id || ""), title: String(d.title || "") };
  }
  getVolume() { return Number(this.info.volume ?? 100); }
  isMuted() { return !!this.info.muted; }
  setVolume(v) { this.info.volume = v; this.call("setVolume", v); }
  mute() { this.info.muted = true; this.call("mute"); }
  unMute() { this.info.muted = false; this.call("unMute"); }
  playVideo() { this.call("playVideo"); }
  pauseVideo() { this.call("pauseVideo"); }
  stopVideo() { this.call("stopVideo"); }
  seekTo(pos, ahead) { this.info.currentTime = pos; this.infoAt = Date.now(); this.call("seekTo", pos, ahead); }
  loadVideoById(id, start) { this.info.currentTime = start || 0; this.infoAt = 0; this.call("loadVideoById", id, start || 0); }
  destroy() {
    clearInterval(this.hello);
    window.removeEventListener("message", this.onMessage);
    const d = document.createElement("div"); d.id = this.frame.id;
    this.frame.replaceWith(d);
  }
}

function wtCreatePlayer() {
  if (wtState.player) { if (wtState.playerReady) wtPlayerReady(); return; }
  const root = wtQ("yt-player");
  if (!root) return;
  try {
    let saved = Number(localStorage.getItem(WT_VOL_KEY));
    wtState.vol = isFinite(saved) && saved >= 0 ? Math.min(100, Math.max(0, saved)) : 70;
    wtState.player = new YtPlayer(root, { onReady: wtPlayerReady, onStateChange: wtOnPlayerState, onError: wtOnPlayerError });
    if (wtState.readyTimer) clearTimeout(wtState.readyTimer);
    wtState.readyTimer = setTimeout(() => {
      if (!wtState.playerReady) wtShowError("Плеер YouTube не ответил за 10 секунд. Проверьте подключение к интернету.", true);
    }, 10000);
  } catch (e) {
    wtShowError("Ошибка инициализации плеера: " + (e && e.message ? e.message : e), true);
  }
}

function wtPlayerReady() {
  if (wtState.playerReady) return;
  wtState.playerReady = true;
  if (wtState.readyTimer) { clearTimeout(wtState.readyTimer); wtState.readyTimer = null; }
  wtApplyVolume();
  const volEl = wtQ("wt-vol");
  if (volEl) volEl.value = String(wtState.vol || 70);
  wtShowLoader(false); wtHideError(); wtShowEmpty(false);
  if (!wtState.uiTimer) wtState.uiTimer = setInterval(wtUpdateControls, 500);
  wtApplyPending();
  wtUpdateControls();
  wtPokeControls();
}

function wtApplyPending() {
  if (!wtState.playerReady || !wtState.player) return;
  const p = wtState.pending;
  wtState.pending = null;
  if (p && p.id) {
    try {
      wtState.applyingUntil = Date.now() + 900;
      wtState.justLoadedUntil = Date.now() + 1800;
      wtState.player.loadVideoById(p.id, Number(p.pos) || 0);
      if (p.paused) wtState.player.pauseVideo(); else wtState.player.playVideo();
    } catch {}
    return;
  }
  if (wtHasSession() && wtState.videoId && wtIsWatching()) {
    try {
      const vid = wtState.player.getVideoData ? wtState.player.getVideoData()?.video_id : "";
      if (vid !== wtState.videoId) {
        wtState.applyingUntil = Date.now() + 900;
        wtState.justLoadedUntil = Date.now() + 1800;
        wtState.player.loadVideoById(wtState.videoId, Number(wtState.remotePos) || 0);
        if (wtState.remotePaused) wtState.player.pauseVideo(); else wtState.player.playVideo();
      }
    } catch {}
  }
}

function wtOnPlayerState(e) {
  const st = e && e.data;
  if (st === 3) { if (wtIsWatching()) wtShowLoader(true, "Буферизация…"); }
  else if (st === 1 || st === 2 || st === 5) wtShowLoader(false);
  // видео пошло без движения мыши (команда участника, загрузка) — панель тоже прячется
  if (st === 1) wtPokeControls();
  if (st === 0) wtQueueNext();
  wtUpdateControls();
  // Команды шлём только из наших кнопок: так реклама и служебные
  // переключения YouTube не рассылаются участникам как действия пользователя.
}

function wtOnPlayerError(e) {
  const code = e && e.data;
  const map = {
    2: "Неверная ссылка на видео.",
    5: "Ошибка HTML5-плеера.",
    100: "Видео недоступно или удалено.",
    101: "Автор запретил встраивание этого видео.",
    150: "Автор запретил встраивание этого видео.",
    153: "Автор запретил встраивание этого видео.",
  };
  wtShowError((map[code] || "Не удалось воспроизвести видео (ошибка " + code + ").") + " У остальных участников сессия продолжается.", true);
}

function wtUpdateControls() {
  const p = wtState.player;
  if (!p || !wtState.playerReady) return;
  let cur = 0, dur = 0, st = -1;
  try {
    cur = p.getCurrentTime() || 0; dur = p.getDuration() || 0; st = p.getPlayerState();
    if (dur > 30 && dur > (wtState.contentDuration || 0)) wtState.contentDuration = dur;
    if (dur > 30 && wtState.contentDuration === 0) wtState.contentDuration = dur;
    const vd = p.getVideoData ? p.getVideoData() : null;
    if (vd && vd.title && wtHasSession() && vd.title !== wtState.title) {
      wtState.title = vd.title;
      wtRefreshUI();
    }
  } catch {}
  const seek = wtQ("wt-seek");
  if (seek && !wtState.seeking && document.activeElement !== seek) {
    seek.max = String(Math.max(1, Math.round(dur || 1)));
    seek.value = String(Math.min(cur, dur || cur || 1));
  }
  const time = wtQ("wt-time");
  if (time) time.textContent = wtFmt(cur) + " / " + wtFmt(dur);
  for (const id of ["vb-wt-play", "cs-wt-play"]) {
    const b = wtQ(id);
    if (!b || b.classList.contains("hidden")) continue;
    b.innerHTML = st === 1
      ? '<svg class="ic" viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>'
      : '<svg class="ic" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
    b.classList.toggle("on", st === 1);
    b.title = (wtState.title || "Видео") + (st === 1 ? " — пауза" : " — продолжить");
  }
  const toggle = wtQ("wt-toggle");
  if (toggle) toggle.innerHTML = st === 1
    ? '<svg class="ic" viewBox="0 0 24 24"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>'
    : '<svg class="ic" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>';
  wtSyncMuteIcon();
}

// Громкость плеера: своя громкость × приглушение, если сейчас кто-то говорит.
function wtApplyVolume() {
  const p = wtState.player;
  if (!p || !wtState.playerReady) return;
  const base = wtState.vol ?? 70;
  const k = (typeof duck !== "undefined" && duck.on) ? duckLevel() : 1;
  try { p.setVolume(Math.round(base * k)); } catch {}
}

function wtSyncMuteIcon() {
  const b = wtQ("wt-mute");
  if (!b) return;
  let muted = false, vol = wtState.vol;
  try { muted = !!wtState.player?.isMuted?.(); vol = wtState.player?.getVolume?.() ?? vol; } catch {}
  b.innerHTML = (muted || vol === 0)
    ? '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><line x1="23" y1="9" x2="17" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><line x1="17" y1="9" x2="23" y2="15" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>'
    : '<svg class="ic" viewBox="0 0 24 24"><path d="M3,9v6h4l5,5V4L7,9Z"/><path d="M16.5,12a4.5,4.5,0,0,0-2.5-4v8A4.5,4.5,0,0,0,16.5,12Z"/></svg>';
}

function wtTogglePlay() {
  const p = wtState.player;
  if (!p || !wtState.playerReady) return;
  let playing = false, pos = 0;
  try { playing = p.getPlayerState() === 1; pos = p.getCurrentTime() || 0; } catch {}
  try { if (playing) p.pauseVideo(); else p.playVideo(); } catch {}
  if (wtHasSession()) {
    wtSend({ action: playing ? "pause" : "play", pos, paused: playing });
    wtStatus(myNick() + (playing ? ": поставил на паузу" : ": включил"));
  }
  setTimeout(wtUpdateControls, 120);
}

function wtSeekBy(delta) {
  const p = wtState.player;
  if (!p || !wtState.playerReady) return;
  let cur = 0, dur = 0;
  try { cur = p.getCurrentTime() || 0; dur = p.getDuration() || 0; } catch {}
  const pos = Math.max(0, Math.min(dur || Infinity, cur + delta));
  try { wtState.applyingUntil = Date.now() + 500; p.seekTo(pos, true); } catch {}
  wtSend({ action: "seek", pos, paused: p.getPlayerState() !== 1 });
  wtStatus(myNick() + ": перемотал на " + wtFmt(pos));
  wtUpdateControls();
}

// ---------- применение удалённых команд ----------
function wtAccept(p) {
  const from = p.ip || p.from || "";
  const seq = Number(p.seq || 0);
  if (seq > 0) {
    if (seq <= (wtState.seen[from] || 0)) return false;
    wtState.seen[from] = seq;
  }
  // Время сравниваем только с пакетами того же отправителя: часы на разных
  // ПК расходятся, общий порог отбрасывал бы всё от участника с отстающими часами.
  const at = Number(p.at || 0), last = wtState.lastAt[from] || 0;
  if (at > 0 && last && at < last - 2500) return false;
  if (at > last) wtState.lastAt[from] = at;
  return true;
}

function wtApplyState(p) {
  wtAdopt(p);
  // Поправка на время в пути. Считается по чужим часам, поэтому не больше 1 с:
  // иначе расхождение часов на несколько секунд давало бы вечную перемотку.
  const lag = p.paused ? 0 : Math.min(1, Math.max(0, (Date.now() - Number(p.at || Date.now())) / 1000));
  const expected = Number(p.pos || 0) + lag;
  wtState.remotePos = expected;
  wtState.remotePaused = !!p.paused;
  if (!wtIsWatching() || !wtState.playerReady || !wtState.player) { wtRefreshUI(); return; }
  try {
    const vid = wtState.player.getVideoData ? wtState.player.getVideoData()?.video_id : "";
    const isNewVideo = !!p.video && p.video !== vid;
    const joining = Date.now() < (wtState.joinedUntil || 0);
    if (isNewVideo || joining) {
      wtState.applyingUntil = Date.now() + 1100;
      wtState.justLoadedUntil = Date.now() + 1900;
      if (isNewVideo) wtState.player.loadVideoById(p.video, expected);
      if (p.paused) wtState.player.pauseVideo(); else wtState.player.playVideo();
    } else {
      // Периодическая коррекция: только позиция, без команд паузы/плея,
      // и без прыжков на десятки секунд (так реклама одного участника
      // не перематывает видео у остальных).
      const cur = wtState.player.getCurrentTime() || 0;
      const diff = Math.abs(expected - cur);
      if (diff > 1.5 && diff < 15) {
        wtState.applyingUntil = Date.now() + 700;
        wtState.player.seekTo(expected, true);
      }
    }
  } catch {}
  wtShowLoader(false);
  wtUpdateControls();
  wtRefreshUI();
}

function wtApplyCommand(p) {
  if (!p.video && p.action !== "stop") return;
  if (p.video) wtAdopt(p);
  if (!wtIsWatching() || !wtState.playerReady || !wtState.player) { wtRefreshUI(); return; }
  const who = wtNick(p.ip || "", p.from);
  const pos = Number(p.pos || 0);
  try {
    let sameVideo = false;
    if (p.action === "load") {
      try {
        const vid = wtState.player.getVideoData ? wtState.player.getVideoData()?.video_id : "";
        sameVideo = vid === p.video && Math.abs((wtState.player.getCurrentTime() || 0) - pos) < 4;
      } catch {}
    }
    if (p.action === "load" && sameVideo) {
      wtStatus(who + ": включил видео");
    } else if (p.action === "load") {
      wtState.applyingUntil = Date.now() + 1100;
      wtState.justLoadedUntil = Date.now() + 1900;
      wtState.player.loadVideoById(p.video, pos);
      if (p.paused) wtState.player.pauseVideo(); else wtState.player.playVideo();
      wtStatus(who + ": включил видео");
      wtShowLoader(false);
    } else if (p.action === "seek") {
      wtState.applyingUntil = Date.now() + 700;
      wtState.player.seekTo(pos, true);
      wtStatus(who + ": перемотал на " + wtFmt(pos));
    } else if (p.action === "play" || p.action === "pause") {
      const cur = wtState.player.getCurrentTime() || 0;
      if (Math.abs(pos - cur) > 1.5) {
        wtState.applyingUntil = Date.now() + 700;
        wtState.player.seekTo(pos, true);
      }
      wtState.applyingUntil = Date.now() + 700;
      if (p.action === "play") wtState.player.playVideo(); else wtState.player.pauseVideo();
      wtStatus(who + (p.action === "play" ? ": включил" : ": поставил на паузу"));
    }
  } catch {}
  wtUpdateControls();
  wtRefreshUI();
}

function wtRemoteStop() {
  try { wtState.player?.stopVideo(); } catch {}
  if (webState.share) invoke("ytb_pause_media").catch(() => {});
  wtCloseMe(true);
  wtClearSession();
  wtStatus("Сессия просмотра остановлена");
  toast("Смотреть вместе: сессия остановлена");
}

function wtStopAll() {
  askConfirm("Остановить просмотр для всех?", "Плеер закроется у всех участников звонка.", "Остановить").then((ok) => {
    if (!ok) return;
    wtSend({ action: "stop" });
    try { wtState.player?.stopVideo(); } catch {}
    // видео, выбранное в окне браузера, играет в самом браузере — глушим и его
    if (!isDemo) invoke("ytb_pause_media").catch(() => {});
    wtCloseMe(true);
    wtClearSession();
    toast("Смотреть вместе остановлено");
  });
}

// ---------- открытие / сворачивание ----------
function wtOpenChange() {
  const row = wtQ("wt-change-row");
  if (!row) return;
  row.classList.remove("hidden");
  const input = wtQ("wt-url");
  if (input) {
    if (!input.value && wtState.videoId) input.value = "https://youtu.be/" + wtState.videoId;
    setTimeout(() => input.focus(), 30);
  }
}
function wtCloseChange() { wtQ("wt-change-row")?.classList.add("hidden"); }

function wtLoadVideo(url, title) {
  const pr = parseYT(url);
  if (!pr.id) {
    wtStatus("Не ссылка на YouTube. Пример: youtu.be/… или youtube.com/watch?v=…");
    toast("Не ссылка на YouTube", true);
    return false;
  }
  wtSetSession(pr.id, title || "Видео YouTube", myNick(), !!pr.vertical);
  wtState.remotePos = pr.start || 0;
  wtState.remotePaused = false;
  wtHideError(); wtShowEmpty(false); wtShowLoader(true, "Загрузка видео…");
  if (wtState.playerReady && wtState.player) {
    try {
      wtState.applyingUntil = Date.now() + 1100;
      wtState.justLoadedUntil = Date.now() + 1900;
      wtState.player.loadVideoById(pr.id, pr.start || 0);
      wtState.player.playVideo();
    } catch {}
  } else {
    wtState.pending = { id: pr.id, pos: pr.start || 0, paused: false };
    wtCreatePlayer();
  }
  wtSend({ action: "load", video: pr.id, pos: pr.start || 0, paused: false });
  wtStatus(myNick() + ": включил видео");
  wtCloseChange();
  wtUpdateControls();
  return true;
}

// Окно «YouTube» (полноценный сайт): поиск, рекомендации, плейлисты.
// Кнопка «Смотреть вместе» в его панели присылает сюда ytb-watch.
function wtOpenBrowser() {
  if (isDemo) return toast("Окно YouTube работает только в приложении", true);
  invoke("ytb_open", { url: null }).catch((e) => toast("YouTube: " + e, true));
}
function wtFromBrowser(p) {
  const reply = (text, ok) => invoke("ytb_notify", { text, ok }).catch(() => {});
  if (typeof inVoice === "function" && !inVoice()) {
    toast("Смотреть вместе: сначала начните звонок", true);
    return reply("Сначала начните звонок — тогда видео откроется у всех", false);
  }
  if (p.queue) {
    wtQueueAdd(p.url, p.title).then((r) => (r === "played" && invoke("ytb_pause_media").catch(() => {}), r)).then((r) => reply(r === "queued" ? "Добавлено в очередь" : r === "played" ? "Очередь была пуста — открыто у всех" : "Это не страница видео", r !== "bad"));
    return;
  }
  if (!wtState.open) wtOpen();
  else if (wtState.mini) wtSetMini(false);
  if (wtLoadVideo(p.url, p.title)) reply("Открыто у всех в звонке", true);
  else reply("Это не страница видео", false);
}

// ---------- чат поверх плеера и в окне браузера ----------
// Это обычный чат звонка (личный или группы), просто показанный поверх видео.
function wtChatKey() {
  if (currentCall) return currentCall;
  if (groupCall && groupCall.id) return `g:${groupCall.id}`;
  return null;
}
let wtChatUnread = 0;
async function wtChatEnsure(key) {
  if (!key || chats[key]) return;
  try { chats[key] = await invoke("get_chat", { peerIp: key }); chats[key].forEach((m) => seenIds.add(m.id)); } catch { chats[key] = []; }
}
function wtChatOpen() { return !wtQ("wt-chat")?.classList.contains("hidden"); }
async function wtRenderChat() {
  const list = wtQ("wt-chat-list");
  if (!list || !wtChatOpen()) return;
  const key = wtChatKey();
  if (!key) { list.innerHTML = '<div class="wt-chat-empty">Чат доступен во время звонка.</div>'; return; }
  await wtChatEnsure(key);
  const rows = (chats[key] || []).slice(-50);
  list.innerHTML = rows.length ? rows.map((m) => {
    const text = m.text || ((m.images && m.images.length) || m.image ? "🖼 картинка" : m.audio ? (isChatVideo(m.audio) ? "🎬 видео" : "🎵 аудио") : "");
    return `<div class="wt-cm${m.from_me ? " me" : ""}"><b>${esc(m.from_me ? "Ты" : (m.from_nick || "?"))}</b><span>${esc(text)}</span></div>`;
  }).join("") : '<div class="wt-chat-empty">Сообщений пока нет — напишите первым.</div>';
  list.scrollTop = list.scrollHeight;
}
function wtChatBadge() {
  const c = wtQ("wt-chat-count");
  if (c) { c.textContent = String(wtChatUnread); c.classList.toggle("hidden", !wtChatUnread); }
}
function wtChatToggle(force) {
  const box = wtQ("wt-chat"); if (!box) return;
  const on = typeof force === "boolean" ? force : box.classList.contains("hidden");
  box.classList.toggle("hidden", !on);
  if (on) { wtChatUnread = 0; wtChatBadge(); wtRenderChat(); setTimeout(() => wtQ("wt-chat-input")?.focus(), 30); }
}
async function wtChatSend(text) {
  text = String(text || "").trim();
  if (!text) return false;
  const key = wtChatKey();
  if (!key) { toast("Чат поверх видео работает во время звонка", true); return false; }
  try {
    const payload = { text, image: "", images: [], audio: "" };
    const m = key.startsWith("g:")
      ? await invoke("send_group_chat", { groupId: key.slice(2), ...payload })
      : await invoke("send_chat", { peerIp: key, ...payload });
    if (pushMsg(m)) { if (key === curKey()) renderChat(); }
    wtRenderChat();
    if (!isDemo) invoke("ytb_chat_show", { from: "Ты", text, mine: true }).catch(() => {});
    return true;
  } catch (e) { toast("Не отправлено: " + e, true); return false; }
}
function wtChatIncoming(m, key) {
  if (!m || m.from_me || key !== wtChatKey()) return;
  if (wtChatOpen()) wtRenderChat();
  else if (wtIsWatching() && !wtState.bg) { wtChatUnread++; wtChatBadge(); }
  if (!isDemo) invoke("ytb_chat_show", { from: m.from_nick || "", text: m.text || "🖼 картинка", mine: false }).catch(() => {});
}
// Панель чата в окне браузера просит историю текущего звонка.
async function wtChatSendHistory() {
  const key = wtChatKey();
  let title = "нет звонка", messages = [];
  if (key) {
    await wtChatEnsure(key);
    if (groupCall) title = groupCall.name || groups.find((g) => g.id === groupCall.id)?.name || "Группа";
    else { const p = callPeerByIp(currentCall); title = p ? dispName(p) : currentCall; }
    messages = (chats[key] || []).slice(-80).map((m) => ({
      from: m.from_nick || "", mine: !!m.from_me, ts: m.ts || "",
      text: m.text || ((m.images && m.images.length) || m.image ? "🖼 картинка" : m.audio ? (isChatVideo(m.audio) ? "🎬 видео" : "🎵 аудио") : ""),
    }));
  }
  invoke("ytb_chat_history", { data: { inCall: !!key, title, messages } }).catch(() => {});
}

// ---------- очередь видео ----------
// Все видят одну очередь: она едет в каждом yt-sync вместе с версией qv.
// Берём чужую очередь, если её версия новее (при равных — по IP, чтобы все
// пришли к одному результату). Когда видео кончилось, каждый смотрящий сам
// включает следующее; одинаковые «load» у других просто совпадают.
const WT_QUEUE_MAX = 30;
const wtIdOk = (id) => typeof id === "string" && /^[A-Za-z0-9_-]{6,20}$/.test(id);
function wtQueueClean(list) {
  if (!Array.isArray(list)) return null;
  const out = [];
  for (const it of list.slice(0, WT_QUEUE_MAX)) {
    if (!it || !wtIdOk(it.id)) continue;
    out.push({
      id: it.id,
      title: typeof it.title === "string" ? it.title.slice(0, 200) : "Видео YouTube",
      by: typeof it.by === "string" ? it.by.slice(0, 60) : "",
      v: !!it.v,
    });
  }
  return out;
}
function wtAdoptQueue(p) {
  const q = wtQueueClean(p.queue);
  const qv = Number(p.qv);
  if (!q || !isFinite(qv)) return;
  const newer = qv > wtState.qv || (qv === wtState.qv && qv > 0 && String(p.ip || "") > String(myIp || ""));
  if (!newer) return;
  wtState.queue = q; wtState.qv = qv;
  wtRenderQueue();
}
function wtQueueSet(list, announce) {
  wtState.queue = list.slice(0, WT_QUEUE_MAX);
  wtState.qv += 1;
  wtRenderQueue();
  if (announce) wtSend({ action: "queue" });
}
async function wtFetchTitle(id) {
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 2500);
    const r = await fetch("https://www.youtube.com/oembed?format=json&url=" + encodeURIComponent("https://www.youtube.com/watch?v=" + id), { signal: ctl.signal });
    clearTimeout(t);
    const j = await r.json();
    return typeof j.title === "string" ? j.title : "";
  } catch { return ""; }
}
async function wtQueueAdd(url, title) {
  const pr = parseYT(url);
  if (!pr.id) { toast("Не ссылка на YouTube", true); return "bad"; }
  if (!wtHasSession()) {
    if (!wtState.open) wtOpen();
    return wtLoadVideo(url, title) ? "played" : "bad";
  }
  const name = title || (await wtFetchTitle(pr.id)) || "Видео YouTube";
  wtQueueSet(wtState.queue.concat([{ id: pr.id, title: name, by: myNick(), v: !!pr.vertical }]), true);
  wtStatus(myNick() + ": добавил в очередь «" + name + "»");
  return "queued";
}
function wtQueuePlay(index) {
  const it = wtState.queue[index];
  if (!it) return;
  wtState.qi = index; wtState.qiGone = false; wtState.qiVid = it.id;
  wtLoadVideo((it.v ? "https://youtube.com/shorts/" : "https://youtu.be/") + it.id, it.title);
}
function wtQueueRemove(index) {
  if (!wtState.queue[index]) return;
  // играющий пункт убрали — следующим остаётся тот, что шёл за ним
  if (wtState.qi === index) { wtState.qi = index - 1; wtState.qiGone = true; }
  else if (wtState.qi > index) wtState.qi--;
  wtQueueSet(wtState.queue.filter((_, i) => i !== index), true);
}
// Видео закончилось: повтор, следующее в плейлисте или (по кругу) первое.
// Плейлист не убывает — сыгранные видео остаются в списке.
function wtQueueNext() {
  if (!wtHasSession() || !wtIsWatching()) return;
  try {
    const vid = wtState.player?.getVideoData?.()?.video_id;
    if (vid && vid !== wtState.videoId) return; // кончилась реклама, а не видео
  } catch {}
  if (Date.now() - wtState.advancedAt < 3000) return;
  const q = wtState.queue;
  const qi = typeof wtState.qi === "number" ? wtState.qi : -2;
  // одинаковые видео в списке: findIndex всегда находил первое и крутил A→B→A→B
  const i = qi >= -1 && qi < q.length && (wtState.qiGone ? wtState.qiVid === wtState.videoId : q[qi]?.id === wtState.videoId)
    ? qi : q.findIndex((it) => it.id === wtState.videoId);
  if (wtState.loop === "one" || (wtState.loop === "all" && (!q.length || (q.length === 1 && i === 0)))) {
    wtState.advancedAt = Date.now();
    wtReplay();
    return;
  }
  if (!q.length) return;
  let next = i < 0 ? 0 : i + 1;
  if (next >= q.length) {
    if (wtState.loop !== "all") return;
    next = 0;
  }
  wtState.advancedAt = Date.now();
  wtQueuePlay(next);
}
// То же видео с начала — у всех.
function wtReplay() {
  const p = wtState.player;
  if (!p || !wtState.playerReady) return;
  try { wtState.applyingUntil = Date.now() + 900; p.seekTo(0, true); p.playVideo(); } catch {}
  wtSend({ action: "seek", pos: 0, paused: false });
  wtSend({ action: "play", pos: 0, paused: false });
  wtStatus("Повтор: видео сначала");
  setTimeout(wtUpdateControls, 150);
}
const WT_LOOP_NEXT = { off: "all", all: "one", one: "off" };
const WT_LOOP_TITLE = {
  off: "Повтор выключен",
  all: "Повтор плейлиста: после последнего видео — снова первое",
  one: "Повтор этого видео",
};
function wtSetLoop(mode, announce) {
  if (!WT_LOOP_TITLE[mode]) return;
  wtState.loop = mode;
  wtState.lv += 1;
  wtRenderLoop();
  if (announce && wtHasSession()) {
    wtSend({ action: "loop" });
    wtStatus(myNick() + ": " + WT_LOOP_TITLE[mode].toLowerCase());
  }
}
function wtAdoptLoop(p) {
  const lv = Number(p.lv);
  if (!WT_LOOP_TITLE[p.loop] || !isFinite(lv) || lv <= 0) return;
  const newer = lv > wtState.lv || (lv === wtState.lv && String(p.ip || "") > String(myIp || ""));
  if (!newer) return;
  const changed = p.loop !== wtState.loop;
  wtState.loop = p.loop; wtState.lv = lv;
  wtRenderLoop();
  if (changed && p.action === "loop") wtStatus(wtNick(p.ip || "", p.from) + ": " + WT_LOOP_TITLE[p.loop].toLowerCase());
}
function wtRenderLoop() {
  const b = wtQ("wt-loop");
  if (b) {
    b.classList.toggle("on", wtState.loop !== "off");
    b.classList.toggle("one", wtState.loop === "one");
    b.title = WT_LOOP_TITLE[wtState.loop] + " — нажмите, чтобы сменить";
  }
  const h = wtQ("wt-queue-mode");
  if (h) h.textContent = wtState.loop === "all" ? "по кругу" : wtState.loop === "one" ? "повтор видео" : "следующее включится само";
}
function wtRenderQueue() {
  const n = wtState.queue.length;
  const cnt = wtQ("wt-queue-count");
  if (cnt) { cnt.textContent = String(n); cnt.classList.toggle("hidden", !n); }
  const list = wtQ("wt-queue-list");
  if (!list) return;
  wtQ("wt-queue-empty")?.classList.toggle("hidden", n > 0);
  const sig = JSON.stringify([wtState.queue, wtState.videoId]);
  if (list.dataset.sig === sig) return;
  list.dataset.sig = sig;
  list.innerHTML = wtState.queue.map((it, i) =>
    `<div class="wt-qitem${it.id === wtState.videoId ? " cur" : ""}" data-i="${i}"><img src="https://i.ytimg.com/vi/${it.id}/default.jpg" alt="">` +
    `<div class="wt-qtext"><b title="${esc(it.title)}">${esc(it.title)}</b><small>${it.by ? esc(it.by) : ""}</small></div>` +
    `<button data-act="play" title="Включить сейчас">▶</button><button data-act="del" title="Убрать из очереди">✕</button></div>`).join("");
}

function wtSubmitChange() {
  const input = wtQ("wt-url");
  wtLoadVideo(input ? input.value.trim() : "");
}

function wtOpen() {
  if (typeof inVoice === "function" && !inVoice()) return toast("Смотреть вместе доступно во время звонка", true);
  const root = wtQ("watch-together");
  if (!root) return;
  root.classList.remove("hidden", "wt-min", "wt-fullscreen", "wt-bg");
  root.classList.toggle("wt-vert", !!wtState.vertical);
  wtState.open = true; wtState.mini = false; wtState.bg = false; wtState.joining = true;
  wtState.joinedUntil = Date.now() + 6000;
  wtSyncMiniButton();
  wtHideMenu(); wtCloseChange();
  if (wtState.playerReady) wtShowLoader(false); else wtShowLoader(true, "Загрузка плеера…");
  wtShowEmpty(false); wtHideError();
  wtStatus("");
  wtRefreshUI();
  wtCreatePlayer();

  if (wtHasSession()) {
    if (wtState.playerReady && wtState.player) {
      try {
        const vid = wtState.player.getVideoData ? wtState.player.getVideoData()?.video_id : "";
        if (vid !== wtState.videoId) {
          wtState.applyingUntil = Date.now() + 1000;
          wtState.justLoadedUntil = Date.now() + 1800;
          wtState.player.loadVideoById(wtState.videoId, Number(wtState.remotePos) || 0);
          if (wtState.remotePaused) wtState.player.pauseVideo(); else wtState.player.playVideo();
        }
      } catch {}
      wtSend({ action: "state-request" });
      wtState.joining = false;
    } else {
      wtState.pending = { id: wtState.videoId, pos: wtState.remotePos || 0, paused: wtState.remotePaused !== false };
    }
  } else {
    wtState.joining = false;
    wtSend({ action: "state-request" });
  }

  setTimeout(() => {
    wtState.joining = false;
    if (!wtState.open) return;
    if (!wtHasSession()) { wtShowLoader(false); wtShowEmpty(true); }
    else wtShowLoader(false);
    wtUpdateControls();
    wtPokeControls();
  }, 1600);
}

function wtCloseMe(silent) {
  const root = wtQ("watch-together");
  root?.classList.add("hidden");
  root?.classList.remove("wt-min", "wt-fullscreen", "wt-bg");
  root?.style.removeProperty("left"); root?.style.removeProperty("top");
  root?.style.removeProperty("right"); root?.style.removeProperty("bottom");
  root?.style.removeProperty("width");
  wtState.open = false; wtState.mini = false; wtState.bg = false;
  try { wtState.player?.pauseVideo(); } catch {}
  wtHideMenu(); wtCloseChange(); wtHideError(); wtShowEmpty(false);
  wtShowLoader(true, "Загрузка плеера…");
  if (!silent) wtStatus(wtHasSession() ? "Вы не смотрите. Вернуться можно по плитке в звонке." : "");
  wtSyncMiniButton();
  wtSyncEntryButtons();
  wtRefreshUI();
}

function wtSyncMiniButton() {
  const b = wtQ("wt-min");
  if (!b) return;
  b.innerHTML = wtState.mini
    ? '<svg class="ic" viewBox="0 0 24 24"><path d="M5,5H11V7H7V11H5Z"/><path d="M13,17h4V13h2v6H13Z"/></svg>'
    : '<svg class="ic" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>';
  b.title = wtState.mini ? "Развернуть" : "Свернуть в мини-окно";
}

function wtSetMini(on) {
  const root = wtQ("watch-together");
  if (!root) return;
  root.classList.remove("wt-bg");
  wtState.bg = false;
  if (on) {
    root.classList.remove("hidden", "wt-fullscreen");
    root.classList.add("wt-min");
    wtState.mini = true; wtState.open = true;
    wtRestoreMiniPos();
    wtHideMenu(); wtCloseChange();
  } else {
    root.classList.remove("wt-min", "wt-fullscreen");
    wtState.mini = false; wtState.open = true;
    for (const k of ["left", "top", "right", "bottom", "width"]) root.style.removeProperty(k);
    wtUpdateControls();
    wtPokeControls();
  }
  wtSyncMiniButton();
  wtRefreshUI();
}

function wtToggleMini() { wtSetMini(!wtState.mini); }

// Фон: плеер уходит за экран (iframe продолжает играть), окна нет вообще.
// Управление — кнопкой в панели звонка, вернуть плеер — «Смотреть вместе».
function wtSetBg(on) {
  const root = wtQ("watch-together");
  if (!root) return;
  if (on && !wtHasSession()) { toast("Сначала включите видео", true); return; }
  root.classList.toggle("wt-bg", !!on);
  wtState.bg = !!on;
  if (on) {
    root.classList.remove("hidden", "wt-fullscreen");
    wtHideMenu(); wtCloseChange();
    toast("Видео играет в фоне. Вернуть плеер — кнопка «Смотреть вместе»");
  }
  wtSyncEntryButtons();
  wtUpdateControls();
}

function wtToggleFull() {
  const root = wtQ("watch-together");
  if (!root) return;
  const on = !root.classList.contains("wt-fullscreen");
  root.classList.toggle("wt-fullscreen", on);
  if (on) { root.classList.remove("wt-min"); wtState.mini = false; wtState.open = true; }
  wtUpdateControls();
}

function wtPokeControls() {
  const st = wtQ("wt-stage");
  if (!st) return;
  st.classList.remove("idle");
  if (wtState._idleTimer) clearTimeout(wtState._idleTimer);
  wtState._idleTimer = setTimeout(() => {
    if (wtState.mini) return;
    let playing = false;
    try { playing = wtState.player?.getPlayerState?.() === 1; } catch {}
    if (playing) st.classList.add("idle");
  }, 2500);
}

function wtRetryPlayer() {
  wtHideError();
  wtShowLoader(true, "Перезапуск плеера…");
  if (wtState.player && wtState.playerReady) { wtApplyPending(); return; }
  try { wtState.player?.destroy?.(); } catch {}
  wtState.player = null; wtState.playerReady = false;
  wtCreatePlayer();
}

function wtEndCall() {
  wtChatUnread = 0; wtChatBadge();
  try { wtState.player?.stopVideo(); } catch {}
  wtCloseMe(true);
  wtClearSession();
  wtState.seen = {}; wtState.lastAt = {};
  webReset();
}

// ---------- «Листать вместе»: общий браузер ----------
// Включено в окне браузера кнопкой «Листать вместе»: каждый свой переход
// уходит участникам звонка (web-sync), чужие переходы открываются у нас.
// Переход, открытый по команде участника, Rust помечает remote — его не шлём.
// Переходы нумеруются (navV, счётчик Лэмпорта): старое и повторное не
// применяется, а тот, кто открыл страницу последним, раз в 5 с повторяет её —
// потерянное сообщение не оставляет участников на разных страницах.
// Ещё уходят курсор (цвет — место в звонке) и прокрутка страницы.
const webState = {
  share: false, pending: null,
  navV: 0, navUrl: "", navTitle: "", leader: false,
  seq: Date.now(), seen: {}, hb: null, people: "",
};
const webIsUrl = (u) => /^https?:\/\//i.test(String(u || ""));
// те же цвета, что PALETTE в ytbrowse.rs и COLORS в yt-browser.html
const WEB_COLORS = ["#3fbf6f", "#ff5c6c", "#ffd23f", "#4aa8ff", "#b36bff", "#ff9f43", "#ff6bcb", "#2ee6d6"];

function webMembers() {
  if (currentCall) return [currentCall];
  if (groupCall && Array.isArray(groupCall.members)) return groupCall.members.slice();
  return typeof gpc !== "undefined" ? Object.keys(gpc) : [];
}
// Цвет участника — его место в отсортированном списке звонка (вместе с нами):
// у всех участников получается одинаковым.
function webSlot(ip) {
  const all = [...new Set([myIp, ...webMembers()])].filter(Boolean).sort();
  const i = all.indexOf(ip);
  return (i < 0 ? 0 : i) % WEB_COLORS.length;
}
function webSend(payload) {
  const targets = wtTargets();
  const msg = Object.assign({ kind: "web-sync", from: myNick(), at: Date.now(), seq: ++webState.seq }, payload);
  for (const ip of targets) invoke("sig_send", { peerIp: ip, payload: msg }).catch(() => {});
  return targets.length;
}
const webNotify = (text, ok) => invoke("ytb_notify", { text, ok }).catch(() => {});
// Кто листает вместе и каким цветом — в панель браузера.
function webPeople() {
  if (isDemo) return;
  const list = webState.share && inVoice()
    ? [{ nick: "Вы", slot: webSlot(myIp), me: true }].concat(wtTargets().map((ip) => ({ nick: wtNick(ip), slot: webSlot(ip) })))
    : [];
  const sig = JSON.stringify(list);
  if (sig === webState.people) return;
  webState.people = sig;
  invoke("ytb_people", { data: list }).catch(() => {});
}
function webStartHb() {
  if (webState.hb) return;
  webState.hb = setInterval(() => {
    if (!webState.share || !inVoice()) return;
    webPeople();
    if (webState.leader && webIsUrl(webState.navUrl)) {
      webSend({ action: "nav", url: webState.navUrl, title: webState.navTitle, v: webState.navV, hb: true });
    }
  }, 5000);
}
// auto — режим включился сам (друг листает, а у нас открыт браузер):
// свою прежнюю страницу участникам не рассылаем.
function webOnShare(on, auto) {
  if (on && !inVoice()) {
    invoke("ytb_notify", { text: "«Листать вместе» работает во время звонка", ok: false }).catch(() => {});
    invoke("ytb_set_share", { on: false }).catch(() => {});
    return;
  }
  webState.share = on;
  webState.sentOnce = false;
  if (on) {
    webHideJoin();
    webStartHb();
    if (!auto) {
      webNotify("Листаем вместе: участники звонка увидят страницы, которые вы открываете", true);
    }
  } else {
    webState.leader = false;
  }
  webPeople();
}
function webOnLocalUrl(p) {
  if (!webState.share || p.remote || !webIsUrl(p.url)) return;
  if (!inVoice()) return;
  // после включения текущая страница уходит участникам даже без перехода
  if (p.url === webState.navUrl && webState.sentOnce) { if (p.title) webState.navTitle = p.title; return; }
  webState.navV += 1;
  webState.navUrl = p.url; webState.navTitle = p.title || ""; webState.leader = true;
  const n = webSend({ action: "nav", url: p.url, title: p.title || "", v: webState.navV });
  // первая отправка после включения — показать, дошло ли до кого-то
  if (!webState.sentOnce) {
    webState.sentOnce = true;
    webNotify(n ? "Страница отправлена участникам: " + n : "Некому отправить: в звонке нет участников с новой версией SafeDrop", n > 0);
  }
}
function webOnRemote(p) {
  if (!p) return;
  if (p.ip && myIp && p.ip === myIp) return;
  if (!callHasIp(p.ip)) return; // после звонка чужие переходы и «закрыть» не применяем
  const who = wtNick(p.ip || "", p.from);
  if (p.action === "close") { webRemoteClose(who); return; }
  if (!webIsUrl(p.url)) return;
  if (p.action === "cursor" || p.action === "scroll") {
    if (!webState.share) return;
    // сообщения идут разными соединениями — старое не должно перебить новое
    const key = (p.ip || p.from || "") + ":" + p.action, seq = Number(p.seq) || 0;
    if (seq && seq <= (webState.seen[key] || 0)) return;
    if (seq) webState.seen[key] = seq;
    const x = Number(p.x), y = Number(p.y), h = Number(p.h);
    if (!isFinite(x) || !isFinite(y)) return;
    if (p.action === "cursor") invoke("ytb_remote_cursor", { slot: webSlot(p.ip || ""), x, y, url: p.url }).catch(() => {});
    else if (isFinite(h)) invoke("ytb_remote_scroll", { y, h, url: p.url }).catch(() => {});
    return;
  }
  if (p.action === "media") {
    // пауза/плей/перемотка видео на той же странице (Rust сверит адрес)
    const t = Number(p.t);
    if (!isFinite(t) || !["play", "pause", "seek", "time"].includes(p.media)) return;
    invoke("ytb_media_apply", { action: p.media, t, url: p.url, by: who }).catch(() => {});
    return;
  }
  if (p.action !== "nav") return;
  const v = Number(p.v) || 0; // 0 — старая версия SafeDrop без номеров
  if (v > 0 && v < webState.navV) return;
  if (v > 0 && v === webState.navV) {
    // одновременные переходы: у всех побеждает участник с большим IP
    if (p.url !== webState.navUrl && String(p.ip || "") < String(myIp || "")) return;
    // повтор уже открытой страницы; но если мы не листаем — пробуем присоединить
    if (p.url === webState.navUrl && webState.share) return;
  }
  if (v > 0) webState.navV = v;
  webState.navUrl = p.url; webState.navTitle = p.title || ""; webState.leader = false;
  webState.pending = { url: p.url, title: p.title || "", who };
  webPeople();
  invoke("ytb_remote_nav", { url: p.url, by: who }).then((applied) => {
    if (applied) webHideJoin();
    else webShowJoin();
  }).catch(() => webShowJoin());
}
// Наше действие с видео на странице (заметил Rust) — участникам.
function webOnLocalMedia(p) {
  if (!webState.share || !webIsUrl(p.url)) return;
  if (!inVoice()) return;
  webSend({ action: "media", media: p.action, t: Number(p.t) || 0, url: p.url });
}
// Наш курсор и прокрутка (Rust уже проредил их) — участникам.
function webOnLocalPointer(action, p) {
  if (!webState.share || !inVoice() || !webIsUrl(p.url)) return;
  const x = Number(p.x), y = Number(p.y), h = Number(p.h);
  if (action === "cursor" && isFinite(x) && isFinite(y)) webSend({ action, x, y, url: p.url });
  if (action === "scroll" && isFinite(y) && isFinite(h)) webSend({ action, y, h, url: p.url });
}
// «Закрыть у всех» из панели браузера.
function webCloseAll() {
  const n = inVoice() ? webSend({ action: "close", url: "" }) : 0;
  webState.leader = false; webState.pending = null;
  webHideJoin();
  invoke("ytb_close").catch(() => {});
  if (n) toast("Браузер закрыт у всех в звонке");
}
function webRemoteClose(who) {
  webHideJoin();
  webState.pending = null; webState.leader = false;
  if (isDemo || !webState.share) return; // свой браузер без «Листать вместе» не трогаем
  invoke("ytb_close").then((was) => { if (was) toast(who + " закрыл браузер у всех"); }).catch(() => {});
}
function webShowJoin() {
  const p = webState.pending;
  if (!p) return;
  if (wtQ("vb-web")?.classList.contains("hidden") && wtQ("cs-web")?.classList.contains("hidden")) {
    toast(p.who + " листает браузер. Нажмите «" + p.who + " в браузере» на панели звонка, чтобы смотреть вместе");
  }
  for (const id of ["vb-web", "cs-web"]) {
    const b = wtQ(id);
    if (!b) continue;
    const t = wtQ(id + "-text");
    if (t) t.textContent = p.who + " в браузере";
    b.title = "Присоединиться: " + (p.title || p.url);
    b.classList.remove("hidden");
  }
}
function webHideJoin() { for (const id of ["vb-web", "cs-web"]) wtQ(id)?.classList.add("hidden"); }
function webJoin() {
  const p = webState.pending;
  if (!p) return webHideJoin();
  webHideJoin();
  webState.navUrl = p.url;
  invoke("ytb_open", { url: p.url, remote: true })
    .then(() => invoke("ytb_set_share", { on: true, manual: true }))
    .catch((e) => toast("Браузер: " + e, true));
}
function webReset() {
  webHideJoin();
  webState.pending = null;
  if (webState.share && !isDemo) invoke("ytb_set_share", { on: false }).catch(() => {});
  webState.share = false; webState.leader = false;
  webState.navV = 0; webState.navUrl = ""; webState.navTitle = ""; webState.seen = {};
  webPeople();
}

// ---------- мини-окно: перетаскивание и размер ----------
function wtBindDrag(el, handleSel, key, enabled) {
  const handle = el?.querySelector(handleSel);
  if (!handle || handle.dataset.wtDrag) return;
  handle.dataset.wtDrag = "1";
  let start = null;
  handle.addEventListener("pointerdown", (e) => {
    if (enabled && !enabled()) return;
    if (e.button !== 0 || e.target.closest("button, input, a")) return;
    const r = el.getBoundingClientRect();
    start = { x: e.clientX, y: e.clientY, left: r.left, top: r.top };
    try { handle.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
  });
  handle.addEventListener("pointermove", (e) => {
    if (!start) return;
    const r = el.getBoundingClientRect();
    let left = start.left + (e.clientX - start.x);
    let top = start.top + (e.clientY - start.y);
    left = Math.max(4, Math.min(left, innerWidth - r.width - 4));
    top = Math.max(4, Math.min(top, innerHeight - r.height - 4));
    el.style.left = left + "px"; el.style.top = top + "px";
    el.style.right = "auto"; el.style.bottom = "auto";
  });
  const stop = () => {
    if (!start) return;
    start = null;
    try { localStorage.setItem(key, JSON.stringify({ left: el.style.left, top: el.style.top, width: el.style.width })); } catch {}
  };
  handle.addEventListener("pointerup", stop);
  handle.addEventListener("pointercancel", stop);
}

function wtBindResize(el, handleSel, key, enabled, min = 240) {
  const handle = el?.querySelector(handleSel);
  if (!handle || handle.dataset.wtResize) return;
  handle.dataset.wtResize = "1";
  let start = null;
  handle.addEventListener("pointerdown", (e) => {
    if (enabled && !enabled()) return;
    const r = el.getBoundingClientRect();
    start = { x: e.clientX, w: r.width };
    try { handle.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault(); e.stopPropagation();
  });
  handle.addEventListener("pointermove", (e) => {
    if (!start) return;
    const w = Math.max(min, Math.min(innerWidth - 20, start.w + (e.clientX - start.x)));
    el.style.width = w + "px";
  });
  const stop = () => {
    if (!start) return;
    start = null;
    try { localStorage.setItem(key, JSON.stringify({ left: el.style.left, top: el.style.top, width: el.style.width })); } catch {}
  };
  handle.addEventListener("pointerup", stop);
  handle.addEventListener("pointercancel", stop);
}

function wtRestoreMiniPos() {
  const root = wtQ("watch-together");
  if (!root) return;
  try {
    const saved = JSON.parse(localStorage.getItem(WT_POS_KEY) || "null");
    if (!saved) return;
    const savedW = parseFloat(saved.width);
    if (savedW > 0) root.style.width = Math.min(savedW, innerWidth - 20) + "px";
    if (saved.left) root.style.left = saved.left;
    if (saved.top) root.style.top = saved.top;
    if (saved.left || saved.top) { root.style.right = "auto"; root.style.bottom = "auto"; }
    requestAnimationFrame(() => {
      const rr = root.getBoundingClientRect();
      let l = parseFloat(root.style.left || "NaN");
      let t = parseFloat(root.style.top || "NaN");
      if (!isFinite(l)) l = rr.left;
      if (!isFinite(t)) t = rr.top;
      l = Math.max(4, Math.min(l, innerWidth - rr.width - 4));
      t = Math.max(4, Math.min(t, innerHeight - rr.height - 4));
      root.style.left = l + "px"; root.style.top = t + "px";
    });
  } catch {}
}

// ---------- синхронизация ----------
function wtStartSync() {
  if (wtState.syncTimer) return;
  wtState.syncTimer = setInterval(() => {
    if (!wtHasSession() || !wtIsWatching()) { wtRefreshViewers(); return; }
    wtSendState();
    wtRefreshViewers();
  }, 4000);
}

if (typeof listen === "function") {
  listen("safedrop-watch", (e) => {
    try {
      const t = e.payload || {}, p = t.payload || {};
      if (p.kind !== "yt-sync") return;
      const srcIp = t.ip || p.ip || "";
      if (srcIp && myIp && srcIp === myIp) return;
      if (!callHasIp(srcIp)) return; // не участник звонка — не командует
      if (srcIp) p.ip = srcIp;
      if (p.action === "state-request") {
        wtMarkViewer(srcIp, !!p.watching);
        if (wtHasSession() && wtIsWatching() && !wtState.joining) wtSendState(srcIp);
        return;
      }
      if (p.action === "stop") {
        if (wtAccept(p)) wtRemoteStop();
        return;
      }
      if (!wtAccept(p)) return;
      wtAdoptQueue(p);
      wtAdoptLoop(p);
      if (p.action === "queue" || p.action === "loop") { wtRefreshUI(); return; }
      if (p.action === "state") {
        // Состояние от участника, который сам не смотрит, не применяем:
        // он мог закрыть окно и поставить видео на паузу только у себя.
        if (p.watching === false) return;
        wtMarkViewer(srcIp, !!p.watching);
        wtApplyState(p);
        return;
      }
      if (p.watching) wtMarkViewer(srcIp, true);
      wtApplyCommand(p);
    } catch (err) { console.error("watch listener", err); }
  }).catch((err) => console.error("watch listen", err));
  listen("ytb-watch", (e) => {
    try { wtFromBrowser(e.payload || {}); } catch (err) { console.error("ytb-watch", err); }
  }).catch((err) => console.error("ytb listen", err));
  listenHere("ytb-url", (e) => { try { webOnLocalUrl(e.payload || {}); } catch (err) { console.error("ytb-url", err); } }).catch(() => {});
  listenHere("ytb-share", (e) => { try { webOnShare(!!(e.payload && e.payload.on), !!(e.payload && e.payload.auto)); } catch (err) { console.error("ytb-share", err); } }).catch(() => {});
  listen("ytb-cursor", (e) => { try { webOnLocalPointer("cursor", e.payload || {}); } catch {} }).catch(() => {});
  listen("ytb-scroll", (e) => { try { webOnLocalPointer("scroll", e.payload || {}); } catch {} }).catch(() => {});
  listen("ytb-close-all", () => { try { webCloseAll(); } catch (err) { console.error("ytb-close-all", err); } }).catch(() => {});
  listen("ytb-media", (e) => { try { webOnLocalMedia(e.payload || {}); } catch (err) { console.error("ytb-media", err); } }).catch(() => {});
  listen("ytb-chat-request", () => { wtChatSendHistory().catch(() => {}); }).catch(() => {});
  listen("ytb-chat-send", (e) => {
    const text = e.payload && e.payload.text;
    wtChatSend(text).then((ok) => { if (!ok) invoke("ytb_notify", { text: "Не отправлено: нужен звонок", ok: false }).catch(() => {}); });
  }).catch(() => {});
  listenHere("ytb-closed", () => { webState.share = false; webState.leader = false; webPeople(); }).catch(() => {});
  listen("safedrop-web", (e) => { try { webOnRemote(e.payload || {}); } catch (err) { console.error("safedrop-web", err); } }).catch(() => {});
}

// ---------- обработчики UI ----------
wtOn("vb-watch", "click", () => wtOpen());
wtOn("cs-yt", "click", () => wtOpen());
wtOn("wt-min", "click", () => wtToggleMini());
wtOn("wt-min2", "click", () => wtToggleMini());
wtOn("wt-close", "click", () => wtCloseMe());
wtOn("wt-close-me", "click", () => { wtHideMenu(); wtCloseMe(); });
wtOn("wt-stop-all", "click", () => { wtHideMenu(); wtStopAll(); });
wtOn("wt-more", "click", (e) => { e.stopPropagation(); wtQ("wt-queue")?.classList.add("hidden"); wtQ("wt-menu")?.classList.toggle("hidden"); });
wtOn("wt-change", "click", () => wtOpenChange());
wtOn("wt-empty-pick", "click", () => wtOpenChange());
wtOn("wt-browse", "click", () => wtOpenBrowser());
wtOn("vb-browser", "click", () => wtOpenBrowser());
wtOn("wt-bg", "click", () => wtSetBg(true));
wtOn("wt-bg-menu", "click", () => { wtHideMenu(); wtSetBg(true); });
wtOn("cs-browser", "click", () => wtOpenBrowser());
wtOn("vb-wt-play", "click", () => wtTogglePlay());
wtOn("cs-wt-play", "click", () => wtTogglePlay());
wtOn("vb-web", "click", () => webJoin());
wtOn("cs-web", "click", () => webJoin());
wtOn("wt-empty-browse", "click", () => wtOpenBrowser());
wtOn("wt-change-cancel", "click", () => wtCloseChange());
wtOn("wt-load", "click", () => wtSubmitChange());
wtOn("wt-queue-add", "click", async () => {
  const input = wtQ("wt-url");
  const r = await wtQueueAdd(input ? input.value.trim() : "");
  if (r !== "bad") { if (input) input.value = ""; wtCloseChange(); }
});
wtOn("wt-chat-btn", "click", (e) => { e.stopPropagation(); wtChatToggle(); });
const wtChatSubmit = async () => {
  const i = wtQ("wt-chat-input");
  if (i && await wtChatSend(i.value)) i.value = "";
};
wtOn("wt-chat-send", "click", wtChatSubmit);
wtOn("wt-chat-input", "keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); wtChatSubmit(); } });
wtOn("wt-queue-btn", "click", (e) => { e.stopPropagation(); wtHideMenu(); wtQ("wt-queue")?.classList.toggle("hidden"); });
wtOn("wt-queue-add-link", "click", () => { wtQ("wt-queue")?.classList.add("hidden"); const i = wtQ("wt-url"); if (i) i.value = ""; wtOpenChange(); });
wtOn("wt-queue-list", "click", (e) => {
  const b = e.target.closest("button[data-act]"), row = e.target.closest(".wt-qitem");
  if (!b || !row) return;
  const i = Number(row.dataset.i);
  if (b.dataset.act === "play") { wtQ("wt-queue")?.classList.add("hidden"); wtQueuePlay(i); }
  else wtQueueRemove(i);
});
wtOn("wt-url", "keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); wtSubmitChange(); } });
wtOn("wt-toggle", "click", () => wtTogglePlay());
wtOn("wt-loop", "click", () => wtSetLoop(WT_LOOP_NEXT[wtState.loop] || "off", true));
wtOn("wt-back10", "click", () => wtSeekBy(-10));
wtOn("wt-fwd10", "click", () => wtSeekBy(10));
wtOn("wt-fs", "click", () => wtToggleFull());
wtOn("wt-retry", "click", () => wtRetryPlayer());
wtOn("wt-error-retry", "click", () => wtRetryPlayer());
wtOn("wt-mute", "click", () => {
  const p = wtState.player;
  if (!p) return;
  try { if (p.isMuted()) p.unMute(); else p.mute(); } catch {}
  wtSyncMuteIcon();
});
wtQ("watch-together")?.addEventListener("pointerdown", (e) => {
  if (e.target !== e.currentTarget || wtState.mini) return;
  if (wtHasSession()) wtSetMini(true); else wtCloseMe();
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  if (document.activeElement === wtQ("wt-chat-input")) { e.preventDefault(); e.stopPropagation(); wtQ("wt-chat-input").blur(); return; }
  const root = wtQ("watch-together");
  if (!root || root.classList.contains("hidden") || wtState.bg) return;
  if (!wtState.mini) {
    e.preventDefault(); e.stopPropagation();
    if (root.classList.contains("wt-fullscreen")) wtToggleFull();
    else wtSetMini(true);
  }
}, true);
wtQ("wt-stage")?.addEventListener("pointermove", () => wtPokeControls());
wtQ("wt-stage")?.addEventListener("pointerdown", () => wtPokeControls());

// Щит поверх iframe: без него клик по видео ставил паузу только у себя
// (YouTube не сообщает об этом нашим кнопкам), а движение мыши над видео
// уходило в iframe и панель управления не появлялась.
// Большое окно: клик — плей/пауза, двойной клик — весь экран.
// Мини-окно: перетаскивание, двойной клик — развернуть.
const wtShield = wtQ("wt-shield");
if (wtShield) {
  let clickTimer = null;
  wtShield.addEventListener("click", () => {
    if (wtState.mini || clickTimer) return;
    clickTimer = setTimeout(() => { clickTimer = null; wtTogglePlay(); }, 230);
  });
  wtShield.addEventListener("dblclick", () => {
    if (clickTimer) { clearTimeout(clickTimer); clickTimer = null; }
    if (wtState.mini) wtSetMini(false); else wtToggleFull();
  });
}

const wtSeekEl = wtQ("wt-seek");
if (wtSeekEl) {
  const beginSeek = () => { wtState.seeking = true; };
  const endSeek = () => {
    if (!wtState.seeking) return;
    wtState.seeking = false;
    const pos = Number(wtSeekEl.value) || 0;
    try { wtState.applyingUntil = Date.now() + 600; wtState.player?.seekTo(pos, true); } catch {}
    wtSend({ action: "seek", pos, paused: wtState.player?.getPlayerState?.() !== 1 });
    wtStatus(myNick() + ": перемотал на " + wtFmt(pos));
    wtUpdateControls();
  };
  wtSeekEl.addEventListener("pointerdown", beginSeek);
  wtSeekEl.addEventListener("touchstart", beginSeek, { passive: true });
  wtSeekEl.addEventListener("input", () => {
    if (!wtState.seeking) return;
    const t = wtQ("wt-time");
    if (t) t.textContent = wtFmt(wtSeekEl.value) + " / " + wtFmt(wtState.player?.getDuration?.() || 0);
  });
  wtSeekEl.addEventListener("change", endSeek);
  wtSeekEl.addEventListener("pointerup", endSeek);
}

const wtVolEl = wtQ("wt-vol");
if (wtVolEl) {
  try {
    const saved = localStorage.getItem(WT_VOL_KEY);
    if (saved != null) wtVolEl.value = String(Math.min(100, Math.max(0, Number(saved) || 70)));
  } catch {}
  wtState.vol = Number(wtVolEl.value) || 70;
  wtVolEl.addEventListener("input", () => {
    wtState.vol = Number(wtVolEl.value) || 0;
    wtApplyVolume();
    try { localStorage.setItem(WT_VOL_KEY, String(wtState.vol)); } catch {}
    wtSyncMuteIcon();
  });
}

wtBindDrag(wtQ("watch-together"), "#wt-head", WT_POS_KEY, () => wtState.mini);
wtBindDrag(wtQ("watch-together"), "#wt-shield", WT_POS_KEY, () => wtState.mini);
wtBindResize(wtQ("watch-together"), "#wt-resize", WT_POS_KEY, () => wtState.mini, 260);
wtBindDrag(wtQ("mini-watch"), ".mw-head", "sd.mini-watch", () => true);
wtBindResize(wtQ("mini-watch"), "#mini-watch-resize", "sd.mini-watch", () => true, 220);

wtSyncEntryButtons();
wtSyncMiniButton();
wtStartSync();
window.wtSessionInfo = wtSessionInfo;
window.__wtSend = wtSend;

// catch all JS errors so the user sees them instead of a blank window
window.addEventListener("error", (e) => { try { console.error("[SafeDrop] JS error:", e.message, e.filename, e.lineno); } catch {} });
window.addEventListener("unhandledrejection", (e) => { try { console.error("[SafeDrop] unhandled:", e && e.reason); } catch {} });
if (isDemo) {
  $("#demo-banner").classList.remove("hidden");
  if (new URLSearchParams(location.search).has("demo-call")) {
    setTimeout(() => {
      currentCall = "26.0.0.2";
      callScreenOpen = true;
      updateVoiceBar(); renderCallStage();
    }, 500);
  }
} else {
  console.log("[SafeDrop] движок подключён:", bridgeInfo());
}
try {
  await loadAll();
  if (!selectedIp && shownPeers().length) { selectedIp = shownPeers()[0].ip; try { chats[selectedIp] = await invoke("get_chat", { peerIp: selectedIp }); chats[selectedIp].forEach((m) => seenIds.add(m.id)); } catch {} }
  renderAll(); renderChat(); refreshTransfers(); refreshMyVer();
  if (!isDemo && !peers.length) toast("Контактов нет — идёт автоскан сети Radmin…");
  if (!isDemo) {
    try {
      const pend = await invoke("get_pending_send");
      if (pend) handlePending(pend);
    } catch {}
    try {
      if (await invoke("take_mic_reset_flag")) toast("Запрет микрофона сброшен <svg class='ic' viewBox='0 0 24 24'><path d='M9,16.17,4.83,12l-1.42,1.41L9,19,21,7l-1.41-1.41Z'/></svg> Нажми «Запросить доступ»");
    } catch {}
  }
} catch (e) { toast("Ошибка запуска: " + e, true); }
uiReady = true;
syncBgVideo();
flushUi();
if (settings) firstRun().catch((e) => console.error("tour", e));
// чистка зависших показов: соединение умерло — плитку долой, без чёрных экранов
const discCount = {};
function sweepStale() {
  const now = Date.now();
  // самозалечивание DOM: узлы без живых записей удаляем в любом случае
  const liveIds = new Set([...Object.keys(myShares), ...Object.keys(views)]);
  let orphans = 0;
  document.querySelectorAll("#stages > .stage").forEach((el) => {
    let known = false;
    for (const id of Object.keys(stageTiles)) {
      if (stageTiles[id] === el && liveIds.has(id)) { known = true; break; }
    }
    if (!known) { try { el.remove(); } catch {} orphans++; }
  });
  if (orphans) {
    for (const id of Object.keys(stageTiles)) if (!liveIds.has(id)) delete stageTiles[id];
    toast(`Убрано зависших плиток: ${orphans}`);
  }
  const inSomeCall = !!(groupCall || currentCall || callSetupPeer || pendingOffer);
  for (const [sid, v] of Object.entries(views)) {
    // показ из звонка, а звонка у нас уже нет (отбой потерялся) — через 10 с закрываем и просим не слать
    if (v.callId && !inSomeCall) {
      v.noCallAt ||= now;
      if (now - v.noCallAt > 10000) {
        invoke("sig_send", { peerIp: v.ip, payload: { kind: "screen-stop", from: myNick(), share_id: sid, request: true } }).catch(() => {});
        closeView(sid, true);
        continue;
      }
    } else v.noCallAt = 0;
    const st = v.pc?.connectionState;
    if (st === "failed" || st === "closed") {
      closeView(sid);
      toast("<svg class='ic' viewBox='0 0 24 24'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> Сигнал потерян — показ закрыт", true);
      continue;
    }
    // треки умерли, а сессия жива — тоже чёрный квадрат
    try {
      const tracks = v.stream ? [...v.stream.getTracks()] : [];
      if (tracks.length && tracks.every((t) => t.readyState === "ended")) {
        closeView(sid);
        toast("<svg class='ic' viewBox='0 0 24 24'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> Поток завершён — показ закрыт");
        continue;
      }
    } catch {}
    if (st === "disconnected") {
      discCount[sid] = (discCount[sid] || 0) + 1;
      if (discCount[sid] >= 8) {
        delete discCount[sid];
        closeView(sid);
        toast("<svg class='ic' viewBox='0 0 24 24'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> Нет данных 12+ сек — показ закрыт", true);
      }
      continue;
    }
    delete discCount[sid];
    // рука не пожата / треков нет 15+ сек — тоже чёрный квадрат, долой
    if (!v.firstTrackAt && now - (v.createdAt || now) > 15000) {
      closeView(sid);
      toast("<svg class='ic' viewBox='0 0 24 24'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> Поток не пришёл — показ закрыт", true);
      continue;
    }
    // соединение есть, треки есть, а картинки нет 25+ сек — зависший кадр
    const tile = stageTiles[sid];
    const vid = tile?.querySelector("video");
    if (watchId === sid && v.pc?.connectionState === "connected" && vid && vid.readyState < 2) {
      v.stallSince = v.stallSince || now;
      if (now - v.stallSince > 25000) {
        closeView(sid);
        toast("<svg class='ic' viewBox='0 0 24 24'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> Картинка не идёт 25+ сек — показ закрыт", true);
      }
    } else {
      v.stallSince = 0;
    }
  }
  for (const [sid, v] of Object.entries(views)) {
    const st = v.pc?.connectionState;
    if (st === "failed" || st === "closed") {
      closeView(sid);
      toast("<svg class='ic' viewBox='0 0 24 24'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> Сигнал потерян — показ закрыт", true);
    }
  }
  const callNow = screenCallId();
  for (const [sid, s] of Object.entries(myShares)) {
    // показ был для звонка, а звонок закончился или он уже другой — показ гасим
    if (s.callId && s.callId !== callNow) { stopShare(sid); continue; }
    // свой источник умер (закрыли окно/экран мимо кнопки) — гасим показ
    try {
      const vt = s.stream ? s.stream.getVideoTracks() : [];
      if (vt.length && vt.every((t) => t.readyState === "ended")) {
        stopShare(sid);
        continue;
      }
    } catch {}
    let changed = false;
    const now2 = Date.now();
    for (const [ip, c] of Object.entries(s.pcs)) {
      const st = c.connectionState;
      const age = now2 - ((s.pcsAt && s.pcsAt[ip]) || now2);
      if (st === "failed" || st === "closed" || ((st === "new" || st === "connecting") && age > 30000)) {
        try { c.close(); } catch {}
        delete s.pcs[ip]; if (s.pcsAt) delete s.pcsAt[ip]; changed = true;
      }
    }
    if (!Object.keys(s.pcs).length) {
      stopShare(sid, false);
      toast("<svg class='ic' viewBox='0 0 24 24'><path d='M14,10V22H4a2,2,0,0,1-2-2V10Z'/><path d='M22,10V20a2,2,0,0,1-2,2H16V10Z'/><path d='M22,4V8H2V4A2,2,0,0,1,4,2H20A2,2,0,0,1,22,4Z'/></svg> Зрителей не осталось — показ остановлен");
    } else if (changed) renderStages();
  }
}
setInterval(() => { refreshTransfers(); sweepStale(); }, 1500);
setInterval(async () => { try { peers = await invoke("get_peers"); schedulePeerUi(); } catch {} }, 10000);
setInterval(() => { updCheckCallPeers().catch(() => {}); }, 10000);
