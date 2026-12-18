// Shim: в Tauri — настоящие invoke/listen, в браузере — демо (сеть недоступна).
// Детект по обоим мостам: window.__TAURI__ (нужен withGlobalTauri)
// и низкоуровневый window.__TAURI_INTERNALS__ (есть всегда).
// Linux: окно — Electron, мост — window.safedropElectron (electron/preload.js).
const T = () => window.__TAURI__;
const TI = () => window.__TAURI_INTERNALS__;
const E = () => window.safedropElectron;
export const isElectron = !!E();
const hasInvoke = () =>
  !!(E() || T()?.core?.invoke || TI()?.invoke);
export const isDemo = !hasInvoke();
export const bridgeInfo = () =>
  `electron=${isElectron} __TAURI__=${!!T()} core=${!!T()?.core?.invoke} event=${!!T()?.event?.listen} internals=${!!TI()}`;

export function tauriFile(path) {
  try {
    if (!path) return "";
    if (isDemo && DEMO_AUDIO_PATHS.includes(path)) return demoAudioUrl(path);
    if (E()) return E().fileUrl(path);
    if (TI()?.convertFileSrc) return TI().convertFileSrc(path);
    if (T()?.core?.convertFileSrc) return T().core.convertFileSrc(path);
  } catch {}
  return "file:///" + String(path).replace(/\\/g, "/");
}

// Android: часть команд (выбор файлов) выполняет сам интерфейс — см. mobile.js
const overrides = new Map();
export function overrideInvoke(cmd, fn) { overrides.set(cmd, fn); }

export async function invoke(cmd, args = {}) {
  const own = overrides.get(cmd);
  if (own) return own(args || {});
  if (E()) return E().invoke(cmd, args || {});
  if (T()?.core?.invoke) return T().core.invoke(cmd, args);
  if (TI()?.invoke) return TI().invoke(cmd, args || {});
  // --- demo: всё локально, сети нет ---
  await new Promise((r) => setTimeout(r, 60));
  switch (cmd) {
    case "get_settings": return demo.settings;
    case "save_settings": demo.settings = args.settings; persist(); return;
    case "get_profile": return demo.settings.profile;
    case "save_profile": demo.settings.profile = { nickname: args.nickname, avatar: args.avatar }; persist(); return demo.settings.profile;
    case "set_peer_avatar": return;
    case "get_my_ips": return ["26.0.0.1 (демо)"];
    case "get_my_adapters": return [{ name: "Radmin VPN (демо)", ip: "26.0.0.1", prefix: 24, up: true }, { name: "Ethernet (демо)", ip: "192.168.1.10", prefix: 24, up: true }];
    case "get_peers": return DEMO_EMPTY ? [] : demoPeers();
    case "add_peer": return { ip: args.ip, name: args.name || args.ip };
    case "rename_peer": case "remove_peer": return;
    case "toggle_trust": return true;
    case "ping_peer": return null;
    case "scan_network": return [];
    case "get_transfers": return [];
    case "fullscreen_app_running": return false;
    case "running_games": return [{ kind: "game", name: "Dota 2", icon: "" }, { kind: "game", name: "Wallpaper Engine", icon: "" }];
    case "get_activity": return { kind: "game", name: "Dota 2", icon: "", started: Date.now() - 12 * 60000 };
    case "send_file": throw "демо-режим: запусти приложение";
    case "open_loaddrop": return;
    case "move_loaddrop": return;
    case "get_loaddrop": return L("C:\\LoadDrop (демо)", "C:\\LoadDrop (demo)");
    case "get_chat": return demoChat(args.peerIp);
    case "send_chat": throw "демо-режим: запусти приложение";
    case "chat_edit": case "chat_react": case "chat_typing": return;
    case "get_groups": return DEMO_GROUP ? [{ id: "demo", name: L("Команда", "Squad"), avatar: "", members: ["26.0.0.2", "26.0.0.3", "26.0.0.4"] }] : [];
    case "get_call_history": return DEMO_EMPTY ? [] : demoCalls();
    case "save_chat_image": throw "демо-режим: запусти приложение";
    case "create_group": case "send_group_chat": throw "демо-режим: запусти приложение";
    case "rename_group": case "delete_group": case "leave_group": case "group_add_member": case "group_remove_member": return;
    case "sig_send": return;
    case "pick_files": case "pick_image": case "pick_bg_media": case "pick_folder": case "pick_audio": return null;
    case "clear_peers": case "open_firewall": case "set_ctx_menu": case "refresh_ctx_menu": case "fix_mic_blocked": return null;
    case "take_mic_reset_flag": return false;
    case "clear_cache": return "демо: нечего чистить";
    case "open_mic_settings": case "open_notif_settings": return;
    case "send_update": case "apply_update": throw "демо-режим: запусти приложение";
    case "scan_debug": return { my_ips: ["демо"], radmin_ips: [], tcp_port: 47831, sig_port: 47832, contacts_total: 0, online: [] };
    case "factory_reset": localStorage.clear(); location.reload(); return;
    case "read_image_dataurl": throw "демо-режим";
    // демо подсказок для Linux: index.html?linux
    case "get_build_info": return DEMO_LINUX ? { version: "demo", build_time: "?", exe: "", os: "linux" } : null;
    case "linux_audio_status": return { server: "pipewire", pipewire: true, pipewire_pulse: false, pulseaudio: false, pulse_socket: false, gst_pipewire: false, gst_pulse: true, gst_webrtc: true, gst_nice: true, via: "", missing: ["gst-plugin-pipewire"], call_missing: [], install: "sudo pacman -S --needed gst-plugin-pipewire", can_install: true, distro: "Arch Linux" };
    case "linux_audio_install": throw "демо-режим: запусти приложение";
    default: return null;
  }
}
const DEMO_LINUX = /[?&]linux\b/.test(location.search);

export async function listen(event, handler) {
  if (E()) return E().listen(event, handler);
  if (window.__TAURI__?.event?.listen) return window.__TAURI__.event.listen(event, handler);
  return () => {};
}

// Только события, адресованные этому окну. Обычный listen получает и то, что
// Rust шлёт другим окнам через emit_to (например, панели браузера) — дубли.
export async function listenHere(event, handler) {
  if (E()) return E().listen(event, handler); // в Electron одно окно
  const ev = window.__TAURI__?.event;
  if (!ev?.listen) return () => {};
  const label = window.__TAURI_INTERNALS__?.metadata?.currentWebview?.label || "main";
  return ev.listen(event, handler, { target: { kind: "AnyLabel", label } });
}

// демо-настройки только для просмотра вёрстки
const demo = {
  settings: JSON.parse(localStorage.getItem("sd-settings") || "null") || {
    device_name: "My-PC", loaddrop_dir: "C:\\LoadDrop", tcp_port: 47831, sig_port: 47832,
    auto_accept_trusted: true, auto_accept_limit_mb: 500,
    minimize_to_tray: true, autostart: false, sound: true, audio_player_style: "wave", mic_id: "", speaker_id: "", camera_id: "",
    theme: { bg_mode: "gradient", bg_color: "#141824", bg_gradient: "linear-gradient(135deg,#1a2138,#0d1020)", bg_image: "", blur: 14, opacity: 0.85, accent: "#5b8cff", radius: 18, font: "Segoe UI", custom_css: "" },
    call_ui: { tile_size: 120, avatar_size: 120, show_names: true, ring_color: "#23a559", ring_width: 4, people_pos: "bottom", show_controls: true, bg_mode: "gradient", bg_color: "#1b1230", bg_from: "#1b1230", bg_to: "#120d20", accent_color: "#7c3aed", text_color: "#f2f3f5", show_logo: true },
    profile: { nickname: "", avatar: "" },
  },
};
function persist() { localStorage.setItem("sd-settings", JSON.stringify(demo.settings)); }

// Small PCM WAVs are generated in memory, with no external audio or binary assets.
// демо-контакты и переписка — на языке интерфейса
const DEMO_RU = (() => { try { return localStorage.getItem("sd-lang") === "ru"; } catch { return false; } })();
const L = (ru, en) => (DEMO_RU ? ru : en);
const DEMO_AUDIO_PATHS = ["demo/safedrop-voice-preview.wav", L("demo/Тестовый сигнал.wav", "demo/Test tone.wav")];
const demoAudioUrls = new Map();
function demoAudioUrl(path) {
  if (demoAudioUrls.has(path)) return demoAudioUrls.get(path);
  const sampleRate = 8000, samples = sampleRate * 3;
  const bytes = new ArrayBuffer(44 + samples * 2), view = new DataView(bytes);
  const text = (offset, value) => { for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i)); };
  text(0, "RIFF"); view.setUint32(4, 36 + samples * 2, true); text(8, "WAVE"); text(12, "fmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, "data"); view.setUint32(40, samples * 2, true);
  const frequency = path === DEMO_AUDIO_PATHS[0] ? 330 : 440;
  for (let i = 0; i < samples; i++) {
    const t = i / sampleRate;
    const envelope = Math.min(1, t * 8, (3 - t) * 8) * (0.35 + 0.65 * Math.sin(t * 7) ** 2);
    view.setInt16(44 + i * 2, Math.sin(t * frequency * Math.PI * 2) * envelope * 2400, true);
  }
  const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
  demoAudioUrls.set(path, url);
  return url;
}

// демо-контакты и переписка: чтобы вёрстку (и скриншоты для README) было видно
// не на пустом окне. Только браузерный демо-режим, в приложении не используется.
function demoPeer(ip, name, nickname, online, state = "idle", ping = 18, activity = { kind: "", name: "", icon: "" }) {
  return {
    ip, name, nickname, avatar: "", custom_avatar: "", trusted: true,
    supports_file_confirm: true, supports_chat_ack: true, supports_watch: true, version: "0.3.25",
    online, ping_ms: online ? ping : null, last_seen: online ? L("сейчас", "now") : L("вчера", "yesterday"),
    phash: "", state, detail: "", ips: [ip], activity,
  };
}
// index.html?demo-group — группа, в которую можно зайти
const DEMO_EMPTY = /[?&]empty/.test(location.search); // index.html?empty — новичок без контактов
const DEMO_GROUP = /[?&]demo-group/.test(location.search);
function demoCalls() {
  const ago = (min) => Date.now() - min * 60000;
  const c = (id, min, direction, status, durationSecs = 0) => ({ id, startedAt: ago(min), durationSecs, direction, status, peer: "26.0.0.2", chat: "26.0.0.2", group: false, participants: [], starter: "" });
  return [c("c1", 12.5, "incoming", "missed"), c("c2", 9, "outgoing", "completed", 312)];
}
function demoPeers() {
  return [
    demoPeer("26.0.0.2", L("Лёша", "Alex"), L("Alex", ""), true, "idle", 12, { kind: "game", name: "Counter-Strike 2", icon: "", started: Date.now() - 80 * 60000 }),
    demoPeer("26.0.0.3", L("Маша", "Masha"), L("Masha", ""), true, "incall", 24),
    demoPeer("26.0.0.4", L("Рабочий ПК", "Work PC"), "", false),
  ];
}
function demoChat(ip) {
  if (ip !== "26.0.0.2") return [];
  const now = Date.now();
  const m = (id, mine, text, minAgo) => ({
    id, peer: ip, from_me: mine, from_nick: mine ? L("Я", "Me") : "Alex", text,
    ts: new Date(now - minAgo * 60000).toLocaleTimeString(DEMO_RU ? "ru-RU" : "en-GB", { hour: "2-digit", minute: "2-digit" }),
    sent_at: now - minAgo * 60000, image: "", images: [], audio: "",
    status: mine ? "delivered" : "", delivered_to: [], reply_to: "", edited_at: 0, reactions: [],
  });
  return [
    m("d1", false, L("Привет! Скинешь запись вчерашней катки?", "Hey! Can you send the recording of yesterday's match?"), 14),
    m("d2", true, L("Да, лови — 2,3 ГБ, через SafeDrop быстрее, чем через облако", "Sure, here — 2.3 GB, quicker over SafeDrop than through the cloud"), 13),
    m("d3", false, L("Дошло за минуту 🔥 Вечером созвон и посмотрим что-нибудь вместе?", "Got it in a minute 🔥 Call tonight and watch something together?"), 9),
    m("d4", true, L("Давай, включу «Смотреть вместе» с YouTube", "Sure, I'll start «Watch together» with YouTube"), 8),
    { ...m("d5", false, "", 3), audio: DEMO_AUDIO_PATHS[0] },
    { ...m("d6", true, L("А это аудиофайл для проверки плеера", "And here's an audio file to try the player"), 2), audio: DEMO_AUDIO_PATHS[1] },
  ];
}
