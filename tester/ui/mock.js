// Поддельное ядро SafeDrop для проверки интерфейса: выполняется в странице до app.js.
// Помнит настройки, контакты и чаты (sessionStorage — переживает перезагрузку),
// пишет в журнал каждую команду и умеет быть «другом»: берёт трубку настоящим WebRTC.
(() => {
  if (window.top !== window || !/^http:\/\/127\.0\.0\.1/.test(location.href)) return;
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const now = Date.now(), A = "26.0.0.2", B = "26.0.0.3", C = "26.0.0.4";
  const peer = (ip, name, on, x = {}) => ({ ip, name, device: name + "-PC", nickname: "", avatar: "", custom_avatar: "", trusted: false, supports_file_confirm: true, supports_chat_ack: true, supports_watch: true, version: "99.0.0", online: on, ping_ms: on ? 12 : null, last_seen: "сейчас", phash: "", state: "idle", detail: "", activity: { kind: "", name: "", icon: "", started: 0 }, ips: [ip], hidden: false, ...x });
  const msg = (id, p, mine, text, min, x = {}) => ({ id, peer: p, from_me: mine, from_nick: mine ? "Тестер" : "Анна", text, ts: "12:00", sent_at: now - min * 60000, image: "", images: [], audio: "", forwarded_from: "", status: mine ? "delivered" : "", delivered_to: [], read: false, reply_to: "", edited_at: 0, reactions: [], ...x });
  const fresh = () => ({
    settings: Object.assign(JSON.parse(JSON.stringify(window.__SETTINGS)), { language: "ru", device_name: "TEST-PC", auto_update: true, auto_install: true, theme: { ...window.__SETTINGS.theme, bg_mode: "gradient" } }),
    profile: { nickname: "Тестер", avatar: "" },
    peers: [peer(A, "Анна", true, { trusted: true }), peer(B, "Борис", true), peer(C, "Вера", false)],
    groups: [{ id: "g1", name: "Команда", members: [A, B], avatar: "", updated_at: 1 }],
    chats: { [A]: [msg("m1", A, false, "Привет из теста", 9), msg("m2", A, true, "Моё сообщение", 8), msg("m3", A, false, "", 7, { images: [PNG] })], "g:g1": [msg("g1m", "g:g1", false, "Сообщение в группе", 5)] },
    transfers: [{ id: "t1", direction: "down", filename: "отчёт.pdf", peer: A, size: 1000, done: 400, speed_bps: 100, status: "active", error: "", progress: 40 }, { id: "t0", direction: "up", filename: "готово.zip", peer: A, size: 1000, done: 1000, speed_bps: 0, status: "done", error: "", progress: 100 }],
    calls: [{ id: "c1", startedAt: now - 600000, durationSecs: 65, direction: "incoming", status: "completed", peer: A, chat: A, group: false, participants: [], starter: "" }],
    server: { mode: "p2p", addr: "", pass: "", state: "off", my_id: "", siblings: [], error: "", turn: true, multi: true },
    menu: { present: true, installed: false },
  });
  let st; try { st = JSON.parse(sessionStorage.getItem("__st")); } catch {}
  st ||= Object.assign(fresh(), window.__STATE || {});
  const keep = () => sessionStorage.setItem("__st", JSON.stringify(st));
  keep();
  try { if (!localStorage.getItem("sd-lang")) { localStorage.setItem("sd-lang", "ru"); localStorage.setItem("sd-tour", "done"); } } catch {}

  const T = (window.__T = { log: [], errors: [], sounds: 0, toasts: [], st, answers: {}, fail: {}, A, B, C, PNG, clip: null });
  setTimeout(() => window.__later?.(T), 0);
  const copy = (x) => (x === undefined ? null : JSON.parse(JSON.stringify(x)));
  // ---------- события ----------
  const subs = new Map();
  T.emit = (ev, payload) => { for (const f of subs.get(ev) || []) f({ event: ev, payload: copy(payload) }); };
  // ---------- друг ----------
  const F = (T.friend = { pcs: {}, answer: true, frames: [] });
  const media = async () => { const c = document.createElement("canvas"); c.width = 320; c.height = 180; const x = c.getContext("2d"); let i = 0; setInterval(() => { x.fillStyle = `hsl(${(i++ * 9) % 360},80%,50%)`; x.fillRect(0, 0, 320, 180); }, 100); const ac = new AudioContext(), o = ac.createOscillator(), d = ac.createMediaStreamDestination(); o.connect(d); o.start(); return new MediaStream([...c.captureStream(10).getVideoTracks(), ...d.stream.getAudioTracks()]); };
  const pcFor = (key, ip, ice, extra) => { const p = (F.pcs[key] = new RTCPeerConnection()); p.onicecandidate = (e) => e.candidate && T.emit(ice, { ip, candidate: JSON.stringify(e.candidate), ...extra }); p.buf = []; return p; };
  const flush = async (p) => { for (const c of p.buf.splice(0)) await p.addIceCandidate(JSON.parse(c)).catch(() => {}); };
  T.ringMe = async (ip = A, group) => { // друг звонит мне
    const p = pcFor("call:" + ip, ip, "safedrop-ice"); const m = await media(); m.getAudioTracks().forEach((t) => p.addTrack(t, m));
    const o = await p.createOffer(); await p.setLocalDescription(o);
    T.emit("safedrop-call-offer", { ip, from: "Анна", sdp: JSON.stringify(o), call: "call-1", group });
  };
  T.shareToMe = async (ip = A, call_id = "") => {
    const p = pcFor("in:s1", ip, "safedrop-screen-ice", { share_id: "s1" }); const m = await media(); m.getTracks().forEach((t) => p.addTrack(t, m));
    const o = await p.createOffer(); await p.setLocalDescription(o);
    T.emit("safedrop-screen-offer", { ip, from: "Анна", sdp: JSON.stringify(o), share_id: "s1", label: "Экран Анны", with_audio: true, call_id });
  };
  async function friendGets(ip, f) {
    F.frames.push({ ip, kind: f.kind, f });
    if (!F.answer) return;
    if (f.kind === "call-offer") {
      const p = pcFor("call:" + ip, ip, "safedrop-ice"); const m = await media(); m.getAudioTracks().forEach((t) => p.addTrack(t, m));
      await p.setRemoteDescription(JSON.parse(f.sdp)); const a = await p.createAnswer(); await p.setLocalDescription(a);
      T.emit("safedrop-call-answer", { ip, from: "Анна", sdp: JSON.stringify(a) }); await flush(p);
    } else if (f.kind === "call-answer") { const p = F.pcs["call:" + ip]; await p?.setRemoteDescription(JSON.parse(f.sdp)); if (p) await flush(p); }
    else if (f.kind === "ice") { const p = F.pcs["call:" + ip]; if (p) { p.buf.push(f.candidate); if (p.remoteDescription) await flush(p); } }
    else if (f.kind === "screen-offer") {
      const p = pcFor("out:" + f.share_id, ip, "safedrop-screen-ice", { share_id: f.share_id });
      await p.setRemoteDescription(JSON.parse(f.sdp)); const a = await p.createAnswer(); await p.setLocalDescription(a);
      T.emit("safedrop-screen-answer", { ip, share_id: f.share_id, sdp: JSON.stringify(a) });
    } else if (f.kind === "screen-answer") { const p = F.pcs["in:" + f.share_id]; await p?.setRemoteDescription(JSON.parse(f.sdp)); if (p) await flush(p); }
    else if (f.kind === "screen-ice") { const p = F.pcs["out:" + f.share_id] || F.pcs["in:" + f.share_id]; if (p) { p.buf.push(f.candidate); if (p.remoteDescription) await flush(p); } }
    else if (f.kind === "call-hangup") { F.pcs["call:" + ip]?.close(); delete F.pcs["call:" + ip]; }
  }
  T.soundFrom = async (key) => { const p = F.pcs[key]; if (!p) return 0; let n = 0; (await p.getStats()).forEach((s) => { if (s.type === "inbound-rtp") n += s.bytesReceived; }); return n; };
  // ---------- команды ----------
  const rows = (k) => (st.chats[k] ||= []);
  const wav = "C:\\test\\звук.wav";
  const cmds = {
    get_settings: () => st.settings, save_settings: (a) => { st.settings = copy(a.settings); },
    get_profile: () => st.profile, save_profile: (a) => (st.profile = { nickname: a.nickname, avatar: a.avatar }),
    get_build_info: () => ({ version: "0.0.1", build_time: "1700000000", exe: "C:\\test\\safedrop.exe", os: "windows" }),
    get_peers: () => st.peers, get_groups: () => st.groups, get_transfers: () => st.transfers, get_call_history: () => st.calls,
    get_my_ips: () => ["26.0.0.1"], get_my_adapters: () => [{ name: "Radmin VPN", ip: "26.0.0.1", prefix: 8, up: true }, { name: "Ethernet", ip: "192.168.1.10", prefix: 24, up: true }],
    get_chat: (a) => rows(a.peerIp), get_loaddrop: () => "C:\\LoadDrop", get_pending_send: () => null, take_mic_reset_flag: () => false,
    add_peer: (a) => { let p = st.peers.find((x) => x.ip === a.ip); if (!p) st.peers.push((p = peer(a.ip, a.name || a.ip, false))); p.hidden = false; T.emit("safedrop-peers", st.peers); return p; },
    rename_peer: (a) => { const p = st.peers.find((x) => x.ip === a.ip); p.name = a.name; T.emit("safedrop-peers", st.peers); },
    remove_peer: (a) => { const p = st.peers.find((x) => x.ip === a.ip); if (p) p.hidden = true; T.emit("safedrop-peers", st.peers); },
    set_peer_avatar: (a) => { const p = st.peers.find((x) => x.ip === a.ip); if (p) p.custom_avatar = a.avatar || ""; T.emit("safedrop-peers", st.peers); },
    toggle_trust: (a) => { const p = st.peers.find((x) => x.ip === a.ip); p.trusted = !p.trusted; T.emit("safedrop-peers", st.peers); return p.trusted; },
    clear_peers: () => { st.peers = []; T.emit("safedrop-peers", []); return 3; }, scan_network: () => [], ping_peer: () => 10,
    send_chat: (a) => { const m = msg("s" + T.log.length, a.peerIp, true, a.text || "", 0, { images: a.images || [], audio: a.audio || "", reply_to: a.replyTo || "", status: "sent" }); rows(a.peerIp).push(m); return m; },
    send_group_chat: (a) => { const k = "g:" + a.groupId, m = msg("s" + T.log.length, k, true, a.text || "", 0, { images: a.images || [], audio: a.audio || "", reply_to: a.replyTo || "", status: "sent" }); rows(k).push(m); return m; },
    chat_edit: (a) => { for (const k in st.chats) for (const m of st.chats[k]) if (m.id === (a.id || a.msgId)) { m.text = a.text; m.edited_at = Date.now(); } },
    chat_react: () => null, delete_msgs: (a) => { for (const k in st.chats) st.chats[k] = st.chats[k].filter((m) => !(a.ids || []).includes(m.id)); }, clear_chat: (a) => { st.chats[a.peerIp || a.key] = []; },
    create_group: (a) => { const g = { id: "g" + (st.groups.length + 1), name: a.name, members: a.members, avatar: a.avatar || "", updated_at: 2 }; st.groups.push(g); T.emit("safedrop-groups", st.groups); return g; },
    rename_group: (a) => { const g = st.groups.find((x) => x.id === a.id); if (g) g.name = a.name; T.emit("safedrop-groups", st.groups); }, set_group_avatar: (a) => { const g = st.groups.find((x) => x.id === a.id); if (g) g.avatar = a.avatar; T.emit("safedrop-groups", st.groups); },
    delete_group: (a) => { st.groups = st.groups.filter((x) => x.id !== a.id); T.emit("safedrop-groups", st.groups); }, leave_group: (a) => { st.groups = st.groups.filter((x) => x.id !== a.id); T.emit("safedrop-groups", st.groups); },
    clear_transfers: () => { st.transfers = []; T.emit("safedrop-transfers"); }, cancel_transfer: (a) => { st.transfers = st.transfers.filter((x) => x.id !== a.transferId); T.emit("safedrop-transfers"); },
    pick_files: () => ["C:\\test\\файл.txt"], pick_image: () => "C:\\test\\pic.png", pick_folder: () => "C:\\test\\Новая", pick_audio: () => wav, pick_bg_media: () => "C:\\test\\bg.png", pick_program: () => ({ kind: "game", name: "Программа", icon: "", exe: "prog.exe" }),
    read_image_dataurl: () => PNG, move_loaddrop: () => "C:\\test\\Новая", running_games: () => [{ kind: "game", name: "Dota 2", icon: "" }], get_activity: () => ({ kind: "", name: "", icon: "", started: 0 }),
    save_chat_image: () => "C:\\LoadDrop\\pic.png", save_voice_record: () => "C:\\LoadDrop\\safedrop-voice-1.webm", stage_chat_audio: () => "C:\\LoadDrop\\звук.wav", chat_audio_size: () => 1000, send_chat_media: () => "ok", send_file: () => "ok",
    server_status: () => st.server, server_configure: (a) => { Object.assign(st.server, { mode: a.mode, addr: a.addr ?? st.server.addr, pass: a.pass ?? st.server.pass, state: a.mode === "server" ? "online" : "off", my_id: a.mode === "server" ? "sd-ME" : "" }); T.emit("safedrop-server", st.server); return st.server; },
    server_trust_key: () => { st.server.pending_fp = ""; st.server.state = "online"; T.emit("safedrop-server", st.server); }, server_ice: () => null,
    pair_start: () => ({ code: "ABCD-1234", qr: "safedrop://pair?x=1", secs: 120 }), pair_cancel: () => null,
    win11_menu_status: () => st.menu, win11_menu_set: (a) => { st.menu.installed = !!(a.enabled ?? a.on); return st.menu; },
    check_github_update: () => ({ current: "0.0.1", latest: "0.0.1", available: false, behind: 0 }), download_github_update: () => "C:\\test\\setup.exe", update_busy: () => false,
    scan_debug: () => ({ my_ips: ["26.0.0.1"], radmin_ips: ["26.0.0.1"], tcp_port: 47831, sig_port: 47832, contacts_total: 3, online: ["26.0.0.2"] }),
    get_key_info: () => ({ code: "1234 5678", pinned: true, pending: "", pending_code: "" }), clear_cache: () => "Удалено: 1 МБ", test_notify: () => "show() OK", open_firewall: () => "Порты открыты", mic_privacy: () => [], fullscreen_app_running: () => false, factory_reset: () => null,
    light_bg_video: () => null, ytb_state: () => null, ui_memory: () => null, rtc_debug_on: () => false,
    sig_send: (a) => { friendGets(a.peerIp, a.payload).catch((e) => T.errors.push("друг: " + e)); },
  };
  const invoke = async (cmd, args = {}) => {
    T.log.push({ cmd, args: cmd === "save_settings" ? { settings: copy(args.settings) } : args, t: Math.round(performance.now()) });
    if (T.fail[cmd]) throw T.fail[cmd];
    const f = T.answers[cmd] || cmds[cmd];
    await new Promise((r) => setTimeout(r, 1));
    const r = f ? await f(args || {}) : null; keep(); return copy(r);
  };
  window.__TAURI__ = { core: { invoke, convertFileSrc: (p) => (/bg\.webm$/i.test(p) ? "/__tester/bg.webm" : /\.(wav|webm|mp3)$/i.test(p) ? "/__tester/sound.wav" : "/logo.png") }, event: { listen: async (ev, f) => { if (!subs.has(ev)) subs.set(ev, new Set()); subs.get(ev).add(f); return () => subs.get(ev).delete(f); }, emit: async () => {} } };
  // ---------- наблюдение ----------
  const ce = console.error.bind(console);
  console.error = (...a) => { T.errors.push(a.map((x) => x?.stack || String(x)).join(" ").slice(0, 600)); ce(...a); };
  addEventListener("error", (e) => T.errors.push(`${e.message} @ ${String(e.filename).split("/").pop()}:${e.lineno}`));
  addEventListener("unhandledrejection", (e) => T.errors.push("необработанная ошибка: " + (e.reason?.stack || e.reason)));
  const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { T.sounds++; return play.call(this).catch(() => {}); };
  for (const N of [OscillatorNode, AudioBufferSourceNode]) { const s = N.prototype.start; N.prototype.start = function (...a) { T.sounds++; return s.apply(this, a); }; }
  T.gdm = 0; navigator.mediaDevices.getDisplayMedia = async () => { T.gdm++; return media(); };
  const ff = Element.prototype.requestFullscreen; T.fs = 0; Element.prototype.requestFullscreen = function () { T.fs++; return ff.call(this).catch(() => {}); };
  navigator.clipboard && Object.defineProperty(navigator, "clipboard", { value: { write: async (x) => { T.clip = x; }, writeText: async (x) => { T.clip = x; }, readText: async () => "" } });
  addEventListener("DOMContentLoaded", () => new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1 && n.classList?.contains("toast")) T.toasts.push(n.textContent.trim().slice(0, 160)); }).observe(document.body, { childList: true, subtree: true }));
  T.vis = (sel) => { const e = typeof sel === "string" ? document.querySelector(sel) : sel; if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
})();
