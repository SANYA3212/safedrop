// Проверка каждой кнопки, поля, галочки и списка из src/index.html.
// Новый элемент без строки здесь тестер считает ошибкой («нет проверки»).
//   btn(сцена, "что должно стать правдой", {до, что делает})
//   keep(сцена, "поле настроек") — изменить, убедиться, что сохранилось и пережило перезапуск
// В выражениях доступны: inv(команда, условие) — вызвана после нажатия; toast(/…/); vis("#…"); snd() — звуков; F — кадры другу; set — настройки.
import { S } from "./scenes.mjs"; import { sleep } from "../lib/browser.mjs";
const btn = (scene, want, say, pre) => ({ scene, want, say, pre });
const keep = (scene, key, x = {}) => ({ scene, key, ...x });
const sec = (s) => ["settings", "sec-" + s], th = (s) => ["theme", "theme-" + s];
const phone = (why) => ({ skip: why });
const saveTheme = (p) => p.click("#btn-theme-save"); // оформление видно сразу, а хранится после «Сохранить»
const click = (sel) => (p) => p.click(sel);
const videoBg = async (p) => { await p.js(`__T.answers.pick_bg_media=()=>"C:\\\\t\\\\bg.webm"`); await p.click("#btn-bg-pick"); await p.until(`!document.querySelector("#bg-video-height").disabled`, 3000, "качество видео стало доступно"); };
const frame = (k) => `F("${k}")`;
export const C = {
  // ---------- шапка и список контактов ----------
  "#peer-search": { scene: "main", val: "Бори", want: `[...document.querySelectorAll("#contact-list [data-ip]")].filter(vis).length===1`, say: "в списке остался только Борис" },
  "#btn-details": btn("main", `vis("#set-nav")`, "открылись настройки"),
  "#btn-min": btn("main", `inv("win_min")`, "окно свернулось"), "#btn-max": btn("main", `inv("win_max_toggle")`, "окно развернулось"), "#btn-close": btn("main", `inv("win_hide")||inv("win_quit")`, "окно закрылось или ушло в трей"),
  "#btn-add": btn("main", `vis("#prompt-input")`, "спросило адрес контакта"), "#btn-scan": btn("main", `inv("scan_network")`, "начался скан сети"),
  "#btn-group-add": btn("main", `vis("#group-save")`, "открылось окно новой группы"),
  "#me-update": btn("main", `vis("#confirm-ok")`, "спросило, обновиться ли", async (p) => { await p.js(`__T.answers.check_github_update=()=>({current:"0.0.1",latest:"0.0.2",available:true,behind:1})`); await p.until(`vis("#me-update")`, 11000, "через 8 секунд появилась зелёная кнопка"); }),
  "#btn-call": btn("main", `F("call-offer")&&toast(/соединение установлено/)`, "звонок дозвонился и соединился"),
  "#btn-group-edit": btn("group", `vis("#group-modal")`, "открылась правка группы"),
  "#btn-clear-chat": btn("main", `vis("#del-self")&&vis("#del-all")`, "спросило, у кого очистить"),
  "#btn-msg-search": btn("main", `vis("#chat-search-input")`, "открылся поиск"),
  // ---------- полоса звонка ----------
  "#vb-open": btn("call", `vis("#call-screen")`, "открылся экран звонка"),
  "#vb-cam": btn("call", frame("screen-offer") + `&&toast(/Камера включена/)`, "камера включилась и ушла другу"),
  "#vb-mic": btn("call", `toast(/Микрофон выключен/)`, "микрофон выключился"), "#vb-deaf": btn("call", `toast(/звук заглуш/)`, "звук заглушён"),
  "#vb-watch": btn("call", `vis("#watch-together")`, "открылось «Смотреть вместе»"),
  "#vb-wt-play": btn("wtbg", `F("yt-sync")`, "пауза видео в фоне ушла другу", async (p) => { await p.click("#cs-min"); }),
  "#vb-browser": btn("call", `inv("ytb_open")`, "открылся браузер"),
  "#vb-web": btn("call", `inv("ytb_open",a=>/example/.test(a.url))`, "открылась страница друга", async (p) => { await p.js(`__T.emit("safedrop-web",{ip:__T.A,from:"Анна",action:"nav",url:"https://example.com/",share:true,seq:1})`); }),
  "#vb-screen": btn("call", frame("screen-offer") + `&&toast(/Показываешь экран/)`, "экран показывается другу"),
  "#vb-panel": btn("call", `vis("#call-panel")&&document.querySelectorAll("#cp-users .cp-user").length===1`, "открылись громкости участников"),
  "#vb-hang": btn("call", frame("call-hangup") + `&&!vis("#voice-bar")`, "звонок завершён, другу ушёл отбой"),
  '[data-seg="chat"]': phone("вкладки есть только на телефоне"), '[data-seg="screens"]': phone("вкладки есть только на телефоне"),
  // ---------- чат ----------
  "#chat-search-input": { scene: "search", val: "сообщение", want: `/Моё сообщение/.test(document.querySelector("#chat-search-results").textContent)`, say: "нашлось сообщение" },
  "#btn-search-global": btn("search", `vis("#search-all-input")`, "открылся поиск по всем чатам"), "#btn-chat-search-close": btn("search", `!vis("#chat-search-input")`, "поиск закрылся"),
  "#chat-scroll-bottom": btn("main", `(()=>{const m=document.querySelector("#messages");return m.scrollHeight-m.scrollTop-m.clientHeight<40})()`, "прокрутило к новым", async (p) => { await p.js(`(async()=>{for(let i=0;i<60;i++)__T.emit("safedrop-chat",{...__T.st.chats[__T.A][0],id:"z"+i,text:"строка "+i});await new Promise(r=>setTimeout(r,500));const m=document.querySelector("#messages");m.scrollTop=0;m.dispatchEvent(new Event("scroll"))})()`); await p.until(`vis("#chat-scroll-bottom")`, 3000, "появилась кнопка «вниз»"); }),
  "#reply-cancel": btn("msgmenu", `!vis("#reply-bar")`, "ответ отменён", async (p) => { await p.click('#msg-menu [data-act="reply"]'); await p.until(`vis("#reply-bar")`, 2000, "появилась цитата"); }),
  "#btn-attach": btn("main", `inv("send_file",a=>/файл\\.txt/.test(a.filePath)&&a.peerIp===__T.A)`, "выбранный файл отправился"),
  "#btn-files-pane": btn("main", `vis("#files-pane")&&!vis("#chat-pane")`, "открылись файлы"), "#btn-files-back": btn("files", `vis("#chat-pane")&&!vis("#files-pane")`, "вернулся чат"),
  "#btn-image": btn("main", `document.querySelectorAll("#pending-attachments img").length===1`, "картинка приложена"),
  "#btn-record-audio": btn("main", `/active|rec/.test(document.querySelector("#btn-record-audio").className)`, "началась запись"),
  "#chat-input": { scene: "main", val: "при", want: `inv("chat_typing",a=>a.peerIp===__T.A)`, say: "другу видно «печатает»" },
  "#btn-send": btn("main", `inv("send_chat",a=>a.text==="проверка"&&a.peerIp===__T.A)&&document.querySelector("#chat-input").value===""&&/проверка/.test(document.querySelector("#messages").textContent)`, "сообщение ушло и появилось в чате", (p) => p.type("#chat-input", "проверка")),
  // ---------- файлы ----------
  "#btn-open-loaddrop": btn("files", `inv("open_loaddrop")`, "открылась папка"), "#btn-move-loaddrop": btn("files", `inv("move_loaddrop")&&/Новая/.test(document.querySelector("#loaddrop-path").textContent)`, "папка сменилась"),
  "#btn-clear-history": btn("files", `vis("#confirm-ok")`, "спросило, очистить ли историю"), "#btn-pick-files": btn("files", `inv("send_file")`, "файл отправился"),
  // ---------- вкладка экранов и карточка справа: на ПК скрыты ----------
  "#share-q": phone("на ПК скрыт"), "#btn-close-all-shares": phone("на ПК скрыт"), "#btn-share-dbg": phone("на ПК скрыт"),
  "#rc-rename": phone("на ПК — в меню правой кнопки"), "#rc-avatar-btn": phone("на ПК скрыт"), "#rc-trust": phone("на ПК — в меню правой кнопки"), "#rc-del": phone("на ПК — в меню правой кнопки"),
  // ---------- настройки ----------
  "#set-search": { scene: sec("language"), val: "эхо", want: `vis("#echo-cancel")&&!vis("#set-nick")`, say: "нашлась настройка эха" },
  "#set-close": btn(sec("language"), `!document.body.classList.contains("details-open")`, "настройки закрылись"),
  "#set-language": { scene: sec("language"), val: "en", reload: true, want: `document.documentElement.innerText.includes("Settings")||/Language/.test(document.querySelector("#set-nav,#details").textContent)&&/Profile/.test(document.body.textContent)`, say: "интерфейс стал английским" },
  "#btn-tour": btn(sec("language"), `vis("#tour")`, "началось обучение"),
  "#set-nick": { scene: sec("profile"), val: "Новый", then: click("#btn-profile-save"), want: `inv("save_profile",a=>a.nickname==="Новый")`, say: "ник сохранился кнопкой" },
  "#btn-avatar-pick": btn(sec("profile"), `inv("save_profile",a=>/^data:image/.test(a.avatar))`, "аватарка сохранилась"), "#btn-profile-save": btn(sec("profile"), `inv("save_profile")&&toast(/сохран/)`, "профиль разослан"),
  "#set-share-game": keep(sec("profile"), "share_game"), "#btn-game-add": btn(sec("profile"), `inv("save_settings",a=>a.settings.hidden_games.length===1)`, "программа скрыта"),
  "#scan-manual-input": { scene: sec("net"), val: "10.1.2.3", then: click("#btn-scan-manual-add"), want: `inv("save_settings",a=>a.settings.scan_manual.join().includes("10.1.2"))`, say: "адрес добавлен в скан" },
  "#btn-scan-manual-add": btn(sec("net"), `inv("save_settings",a=>a.settings.scan_manual.length===1)`, "адрес добавлен", (p) => p.type("#scan-manual-input", "10.1.2.3")),
  "#btn-scan-now": btn(sec("net"), `inv("scan_network")`, "начался скан"),
  "#set-device": keep(sec("net"), "device_name", { then: click("#btn-save") }), "#set-port": keep(sec("net"), "tcp_port", { val: "47900", then: click("#btn-save") }), "#set-udp": keep(sec("net"), "udp_enabled", { then: click("#btn-save") }),
  "#set-udpport": keep(sec("net"), "udp_port", { val: "47901", pre: click("#set-udp"), then: click("#btn-save") }),
  "#btn-save": btn(sec("net"), `inv("save_settings")&&toast(/сохранены/)`, "настройки сохранены"), "#btn-firewall": btn(sec("net"), `inv("open_firewall")`, "порты открываются"), "#btn-netdbg": btn(sec("net"), `vis("#help-modal")&&/47832/.test(document.querySelector("#help-body").textContent)`, "показана диагностика"),
  "#srv-addr": { scene: sec("server"), val: "srv.test:1", then: click("#srv-connect"), want: `inv("server_configure",a=>a.mode==="server"&&a.addr==="srv.test:1")`, say: "адрес сервера применился" },
  "#srv-pass": { scene: sec("server"), val: "test", pre: (p) => p.type("#srv-addr", "srv.test:1"), then: click("#srv-connect"), want: `inv("server_configure",a=>a.pass==="test")`, say: "пароль применился" },
  "#srv-connect": btn(sec("server"), `inv("server_configure",a=>a.mode==="server")&&/подключён/.test(document.querySelector("#srv-badge").textContent)`, "подключился", (p) => p.type("#srv-addr", "srv.test:1")),
  "#srv-disconnect": btn(sec("server"), `inv("server_configure",a=>a.mode==="p2p")||vis("#confirm-ok")`, "отключился", async (p) => { await p.type("#srv-addr", "srv.test:1"); await p.click("#srv-connect"); await p.until(`!document.querySelector("#srv-disconnect").disabled`, 3000, "кнопка отключения ожила"); }),
  "#srv-trust": btn(sec("server"), `vis("#confirm-ok")`, "спросило про новый ключ", async (p) => { await p.js(`__T.emit("safedrop-server",Object.assign(__T.st.server,{mode:"server",state:"error",addr:"srv.test:1",error:"ключ сервера изменился",pending_fp:"ab".repeat(32)}))`); await sleep(100); }),
  "#pair-start": btn(sec("server"), `inv("pair_start")&&/ABCD/.test(document.querySelector("#pair-code").textContent)`, "показан код для телефона", async (p) => { await p.type("#srv-addr", "srv.test:1"); await p.click("#srv-connect"); await p.until(`!document.querySelector("#pair-start").disabled`, 3000, "кнопка телефона ожила"); }),
  "#pair-cancel": btn(sec("server"), `inv("pair_cancel")`, "код отменён", async (p) => { await C["#pair-start"].pre(p); await p.click("#pair-start"); await p.until(`vis("#pair-cancel")`, 3000, "появилась отмена"); }),
  "#set-ptt": keep(sec("call"), "push_to_talk"),
  "#set-ptt-key": { scene: sec("call"), act: "click", then: (p) => p.key("k", "KeyK", 75), want: `inv("save_settings",a=>a.settings.push_to_talk_key==="KeyK")`, say: "клавиша запомнилась" },
  "#set-stun": keep(sec("call"), "stun_enabled"), "#cam-select": keep(sec("call"), "camera_id", { optional: true }),
  "#mic-select": keep(sec("audio"), "mic_id", { noreload: true }), "#spk-select": keep(sec("audio"), "speaker_id", { noreload: true }),
  "#btn-mic-test": btn(sec("audio"), `toast(/Говори/)&&vis("#mic-level")`, "проверка микрофона идёт"),
  "#btn-mic-monitor": btn(sec("audio"), `toast(/Слышишь|слыш|Мониторинг|наушник/i)&&!toast(/Сначала/)`, "слышно себя", async (p) => { await p.click("#btn-mic-test"); await p.until(`__T.toasts.some(x=>/Говори/.test(x))`, 4000, "микрофон включился"); }),
  "#btn-mic-req": btn(sec("audio"), `toast(/Микрофон работает/)`, "доступ есть"), "#btn-mic-win": btn(sec("audio"), `inv("open_mic_settings")`, "открылись параметры Windows"),
  "#mic-vol": keep(sec("audio"), "mic_volume"), "#set-duck": keep(sec("audio"), "duck_media"), "#set-duck-level": keep(sec("audio"), "duck_level"), "#noise-engine": keep(sec("audio"), "noise_filter"), "#noise-strength": keep(sec("audio"), "noise_strength"), "#gate-vol": keep(sec("audio"), "noise_gate"), "#echo-cancel": keep(sec("audio"), "echo_cancellation"), "#auto-gain": keep(sec("audio"), "auto_gain_control"), "#noise-smooth": keep(sec("audio"), "noise_smooth"),
  "#btn-test-notify": btn(sec("notif"), `inv("test_notify")`, "уведомление отправлено"), "#btn-notif-win": btn(sec("notif"), `inv("open_notif_settings")`, "открылись параметры Windows"),
  "#set-show-typing": keep(sec("chat"), "show_typing"), "#set-read-receipts": keep(sec("chat"), "read_receipts"), "#set-audio-player-style": keep(sec("chat"), "audio_player_style"),
  "#btn-open-loaddrop2": btn(sec("files"), `inv("open_loaddrop")`, "открылась папка"), "#btn-move-loaddrop2": btn(sec("files"), `inv("move_loaddrop")`, "папка сменилась"),
  "#set-autotrust": keep(sec("files"), "auto_accept_trusted"), "#set-limit": keep(sec("files"), "auto_accept_limit_mb", { val: "700" }),
  "#set-autostart": keep(sec("system"), "autostart"), "#set-tray": keep(sec("system"), "minimize_to_tray"), "#set-ctxmenu": keep(sec("system"), "ctx_menu"),
  "#set-win11menu": { scene: sec("system"), pre: async (p) => { await p.js(`__T.answers.win11_menu_status=()=>({supported:true,enabled:!!__T.m11});__T.answers.win11_menu_set=(a)=>{__T.m11=a.enabled;return{supported:true,enabled:a.enabled}}`); await p.click("#set-ctxmenu"); await p.until(`!document.querySelector("#set-win11menu").disabled`, 3000, "галочка ожила"); }, want: `inv("win11_menu_set",a=>a.enabled===true)`, say: "пункт добавляется в меню Windows 11" },
  "#btn-ctx-refresh": btn(sec("system"), `inv("refresh_ctx_menu")`, "меню обновлено"), "#btn-clear-peers": btn(sec("system"), `vis("#confirm-ok")&&!inv("clear_peers")`, "сначала спросило"), "#btn-clear-cache": btn(sec("system"), `inv("clear_cache")`, "кэш очищен"), "#btn-factory-reset": btn(sec("system"), `vis("#confirm-ok")&&!inv("factory_reset")`, "сначала спросило"),
  "#set-auto-update": keep(sec("about"), "auto_update"), "#set-auto-install": keep(sec("about"), "auto_install"),
  "#btn-upd-check": btn(sec("about"), `inv("check_github_update")&&/Последняя версия на GitHub/.test(document.querySelector("#upd-gh-status").textContent)`, "показано, что версия последняя", (p) => p.click("#set-auto-update")),
  "#btn-upd-pick": btn(sec("about"), `/файл/.test(document.querySelector("#upd-file").textContent)`, "установщик выбран", (p) => p.js(`document.querySelector("#updates-pane").open=true`)),
  "#btn-upd-send": btn(sec("about"), `inv("send_update",a=>/setup/.test(a.filePath))&&/доставлен/.test(document.querySelector("#upd-log").textContent)`, "установщик разослан", async (p) => { await p.js(`document.querySelector("#updates-pane").open=true;__T.answers.pick_files=()=>["C:\\\\\\\\t\\\\\\\\setup.exe"]`); await p.click("#btn-upd-pick"); await sleep(150); }),
  // ---------- оформление ----------
  "#set-back-full": btn(sec("appearance"), `document.body.classList.contains("settings-full")`, "вернулись все настройки"),
  '[data-bg="color"]': { scene: th("window"), act: "click", then: saveTheme, want: `inv("save_settings",a=>a.settings.theme.bg_mode==="color")`, say: "фон — цвет" }, '[data-bg="gradient"]': { scene: th("window"), act: "click", pre: click('[data-bg="color"]'), then: saveTheme, want: `inv("save_settings",a=>a.settings.theme.bg_mode==="gradient")`, say: "фон — градиент" }, '[data-bg="image"]': btn(th("window"), `document.querySelector('[data-bg="image"]').classList.contains("active")&&vis("#btn-bg-pick")`, "предложило выбрать картинку"),
  "#th-color": keep(th("window"), "theme.bg_color", { then: saveTheme, look: true, pre: click('[data-bg="color"]') }), "#th-bg-gradient-from": keep(th("window"), "theme.bg_gradient", { then: saveTheme, look: true }), "#th-bg-gradient-to": keep(th("window"), "theme.bg_gradient", { then: saveTheme, look: true }), "#th-bg-gradient-angle": keep(th("window"), "theme.bg_gradient", { then: saveTheme, look: true }), "#th-bg-gradient-css": keep(th("window"), "theme.bg_gradient", { then: saveTheme, val: "linear-gradient(90deg,#111111,#222222)", look: true }),
  "#btn-bg-pick": btn(th("window"), `inv("save_settings",a=>/bg\\.png/.test(a.settings.theme.bg_image))`, "картинка фона поставлена"), "#btn-bg-clear": btn(th("window"), `inv("save_settings",a=>!a.settings.theme.bg_image)`, "картинка фона убрана", async (p) => { await p.click("#btn-bg-pick"); await sleep(200); }),
  "#bg-video-height": keep(th("window"), "bg_video_height", { val: "1080", pre: videoBg }), "#bg-video-fps": keep(th("window"), "bg_video_fps", { val: "15", pre: videoBg }),
  ...Object.fromEntries([["panel", "panels"], ["opacity", "panels"], ["blur", "panels"], ["gap", "panels"], ["panel-border", "panels"], ["panel-border-opacity", "panels"], ["radius", "panels"], ["text", "text"], ["muted", "text"], ["link", "text"], ["font", "text"], ["button-mode", "buttons"], ["btn", "buttons"], ["btn-opacity", "buttons"], ["button-gradient-from", "buttons"], ["button-gradient-to", "buttons"], ["button-gradient-angle", "buttons"], ["btntext", "buttons"], ["active-btntext", "buttons"], ["accent", "accent"], ["accent2", "accent"], ["message-own", "messages"], ["message-own-opacity", "messages"], ["message-peer", "messages"], ["message-peer-opacity", "messages"], ["input", "inputs"], ["input-opacity", "inputs"]].map(([id, g]) => ["#th-" + id, keep(th(g), "theme", { look: true, then: saveTheme, ...(id === "font" ? { val: "Arial" } : id === "btn-opacity" || id === "btn" ? { pre: (p) => p.set("#th-button-mode", "color") } : {}) })])),
  ...Object.fromEntries([["tile-size", "tile_size"], ["avatar-size", "avatar_size"], ["show-names", "show_names"], ["ring-color", "ring_color"], ["ring-width", "ring_width"], ["people-pos", "people_pos"], ["show-controls", "show_controls"], ["bg-mode", "bg_mode"], ["bg-from", "bg_from"], ["bg-to", "bg_to"], ["bg-color", "bg_color"], ["accent-color", "accent_color"], ["text-color", "text_color"], ["show-logo", "show_logo"]].map(([id, k]) => ["#call-" + id, keep(th("call"), "call_ui." + k)])),
  "#btn-call-ui-reset": btn(th("call"), `inv("save_settings",a=>a.settings.call_ui.show_names===true)&&toast(/сброшен/)`, "вид звонка сброшен", click("#call-show-names")),
  "#th-css": keep(th("css"), "theme.custom_css", { then: saveTheme, val: "body{--проверка:1}" }),
  "#btn-theme-save": btn(sec("appearance"), `inv("save_settings")&&toast(/сохранено/)`, "оформление сохранено"),
  "#btn-theme-export": btn(sec("appearance"), `/\\.json$/.test(window.__dl||"")`, "тема скачалась файлом", (p) => p.js(`(()=>{const c=HTMLAnchorElement.prototype.click;HTMLAnchorElement.prototype.click=function(){if(this.download)window.__dl=this.download;else c.call(this)}})()`)),
  "#btn-theme-import": btn(sec("appearance"), `window.__fi===1`, "открылся выбор файла", (p) => p.js(`HTMLInputElement.prototype.click=function(){window.__fi=1}`)),
  "#theme-import-file": { scene: sec("appearance"), act: (p) => p.js(`(()=>{const e=document.querySelector("#theme-import-file"),d=new DataTransfer();const t={...__T.st.settings.theme,accent:"#abcdef"};d.items.add(new File([JSON.stringify(t)],"t.json",{type:"application/json"}));e.files=d.files;e.dispatchEvent(new Event("change",{bubbles:true}))})()`), want: `inv("save_settings",a=>a.settings.theme.accent==="#abcdef")`, say: "тема из файла применилась" },
  "#btn-theme-reset": btn(sec("appearance"), `inv("save_settings",a=>a.settings.theme.accent!=="#123456")`, "тема сброшена", async (p) => { await p.js(`document.querySelector("#theme-accent").open=true`); await p.set("#th-accent", "#123456"); await sleep(400); }),
  // ---------- экран звонка ----------
  "#cs-search": { scene: "callscreen", val: "нет такого", want: `!vis("#cs-people")||!/Анна/.test(document.querySelector("#cs-people").innerText)`, say: "участники отфильтрованы" },
  "#cs-min": btn("callscreen", `!vis("#call-screen")&&vis("#voice-bar")`, "экран звонка свернулся"), "#cs-mic": btn("callscreen", `toast(/Микрофон выключен/)`, "микрофон выключился"), "#cs-deaf": btn("callscreen", `toast(/звук заглуш/)`, "звук заглушён"), "#cs-cam": btn("callscreen", frame("screen-offer") + `&&toast(/Камера включена/)`, "камера ушла другу"), "#cs-screen": btn("callscreen", frame("screen-offer") + `&&toast(/Показываешь экран/)`, "экран показывается"),
  "#cs-panel": btn("callscreen", `vis("#call-panel")`, "открылись громкости"), "#cs-chat": btn("callscreen", `document.body.classList.contains("cs-side-chat")&&vis("#chat-input")`, "чат открылся рядом"), "#cs-wt-play": btn("wtbg", `F("yt-sync")`, "пауза видео в фоне ушла другу"), "#cs-browser": btn("callscreen", `inv("ytb_open")`, "открылся браузер"),
  "#cs-web": btn("callscreen", `inv("ytb_open",a=>/example/.test(a.url))`, "открылась страница друга", (p) => p.js(`__T.emit("safedrop-web",{ip:__T.A,from:"Анна",action:"nav",url:"https://example.com/",share:true,seq:1})`)),
  "#cs-yt": btn("callscreen", `vis("#watch-together")`, "открылось «Смотреть вместе»"), "#cs-hang": btn("callscreen", frame("call-hangup") + `&&!vis("#call-screen")`, "звонок завершён"),
  "#cm-accept": btn("ringing", frame("call-answer") + `&&toast(/соединение установлено/)`, "звонок принят и соединился"), "#cm-decline": btn("ringing", frame("call-hangup") + `&&!vis("#call-modal")`, "звонок отклонён, другу ушёл отбой"),
  "#rc-return": btn("ret", frame("call-resume"), "вернулись в звонок"), "#rc-end": btn("ret", frame("call-hangup") + `&&!vis("#return-modal")`, "отказ от возврата ушёл другу"),
  "#cp-close": btn("call", `!vis("#call-panel")`, "громкости закрылись", click("#vb-panel")), "#cp-micvol": keep("call", "mic_volume", { noreload: true, pre: click("#vb-panel") }),
  // ---------- окна ----------
  "#help-ok": btn(sec("net"), `!vis("#help-modal")`, "подсказка закрылась", async (p) => { await p.click("#btn-netdbg"); await p.until(`vis("#help-ok")`, 3000, "подсказка открылась"); }),
  "#pick-cancel": btn("main", `!vis("#pick-modal")&&!inv("send_file")`, "отправка отменена", async (p) => { await p.js(`__T.emit("safedrop-ctx-send",{contact:"",file:"C:\\\\\\\\a.txt"})`); await p.until(`vis("#pick-modal")`, 3000, "спросило, кому отправить"); }),
  "#btn-img-copy": btn("image", `toast(/скопирована/)&&!!__T.clip`, "картинка в буфере"), "#btn-img-save": btn("image", `inv("save_chat_image")`, "картинка сохранена"), "#img-close": btn("image", `!vis("#img-modal")`, "картинка закрылась"),
  "#watch-mute": btn("watch", `document.querySelector("#watch-mute").innerHTML!==window.__was`, "звук экрана выключился", (p) => p.js(`window.__was=document.querySelector("#watch-mute").innerHTML`)),
  "#watch-vol": { scene: "watch", val: "40", want: `document.querySelector("#watch-vol").value==="40"`, say: "громкость изменилась" },
  "#watch-fs": btn("watch", `document.querySelector("#watch-modal").classList.contains("watch-fullscreen")!==window.__full`, "полный экран переключился", (p) => p.js(`window.__full=document.querySelector("#watch-modal").classList.contains("watch-fullscreen")`)), "#watch-detach": btn("watch", `toast(/отдельно/)&&!vis("#watch-modal")`, "экран ушёл в отдельное окно"), "#watch-app-min": btn("watch", `inv("win_min")`, "окно свернулось"),
  "#watch-min": btn("watch", `vis("#mini-watch")&&!vis("#watch-modal")`, "просмотр стал мини-окном"), "#watch-x": btn("watch", `!vis("#watch-modal")`, "просмотр закрыт"),
  "#mini-watch-restore": btn("miniwatch", `vis("#watch-modal")`, "просмотр развернулся", click("#cs-min")), "#mini-watch-close": btn("miniwatch", `!vis("#mini-watch")`, "мини-окно закрылось", click("#cs-min")),
  // ---------- смотреть вместе ----------
  "#wt-browse": btn("wtplay", `inv("ytb_open")`, "открылся YouTube"), "#wt-change": btn("wtplay", `vis("#wt-url")`, "появилось поле ссылки"), "#wt-chat-btn": btn("wtplay", `vis("#wt-chat")`, "открылся чат"), "#wt-queue-btn": btn("wtplay", `vis("#wt-queue")`, "открылась очередь"), "#wt-more": btn("wtplay", `vis("#wt-menu")`, "открылось меню"),
  "#wt-bg": btn("wtplay", `hiddenPlayer()&&toast(/в фоне/)`, "видео ушло в фон"), "#wt-min": btn("wtplay", `vis("#wt-resize")`, "мини-окно"), "#wt-close": btn("wtplay", `!vis("#watch-together")`, "закрыто для меня"),
  "#wt-url": { scene: "wt", pre: click("#wt-empty-pick"), val: "https://youtu.be/dQw4w9WgXcQ", then: (p) => p.enter(), want: `F("yt-sync",f=>/dQw4w9WgXcQ/.test(JSON.stringify(f)))`, say: "ролик открылся по Enter и ушёл другу" },
  "#wt-load": btn("wtlink", `F("yt-sync",f=>/dQw4w9WgXcQ/.test(JSON.stringify(f)))&&/10:00/.test(document.querySelector("#wt-time").textContent)`, "ролик открылся у обоих"), "#wt-queue-add": btn("wtlink", `F("yt-sync")&&(toast(/очеред|плейлист/i)||/dQw4|Ролик/.test(document.querySelector("#wt-queue-list").textContent)||/10:00/.test(document.querySelector("#wt-time").textContent))`, "ролик добавлен"), "#wt-change-cancel": btn("wtlink", `!vis("#wt-url")`, "поле закрылось"),
  "#wt-queue-add-link": btn("wtplay", `vis("#wt-url")`, "появилось поле ссылки", click("#wt-queue-btn")), "#wt-bg-menu": btn("wtplay", `hiddenPlayer()`, "видео в фоне", click("#wt-more")), "#wt-close-me": btn("wtplay", `!vis("#watch-together")`, "закрыто для меня", click("#wt-more")), "#wt-stop-all": btn("wtplay", `F("yt-sync",f=>f.action==="stop")||vis("#confirm-ok")`, "остановлено для всех", click("#wt-more")),
  "#wt-retry": { skip: "видна, только если плеер не загрузился за время ожидания; проверяется сценарием «плеер не загрузился»", ok: true }, "#wt-error-retry": btn("wtplay", `!vis("#wt-error")`, "плеер пробует снова", async (p) => { await p.js(`window.dispatchEvent(new MessageEvent("message",{source:document.querySelector("#yt-player").contentWindow,origin:"https://www.youtube-nocookie.com",data:JSON.stringify({event:"onError",info:5})}))`); await p.until(`vis("#wt-error-retry")`, 3000, "показана ошибка плеера"); }),
  "#wt-empty-browse": btn("wt", `inv("ytb_open")`, "открылся YouTube"), "#wt-empty-pick": btn("wt", `vis("#wt-url")`, "появилось поле ссылки"),
  "#wt-chat-input": { scene: "wtplay", pre: click("#wt-chat-btn"), val: "привет", then: (p) => p.enter(), want: `inv("send_chat",a=>a.text==="привет")`, say: "сообщение ушло по Enter" }, "#wt-chat-send": btn("wtplay", `inv("send_chat",a=>a.text==="ку")`, "сообщение ушло", async (p) => { await p.click("#wt-chat-btn"); await p.type("#wt-chat-input", "ку"); }),
  "#wt-toggle": btn("wtplay", `F("yt-sync",f=>f.action==="pause")`, "пауза ушла другу"), "#wt-back10": btn("wtplay", `F("yt-sync",f=>f.action==="seek")`, "перемотка ушла другу", (p) => p.set("#wt-seek", "100")), "#wt-fwd10": btn("wtplay", `F("yt-sync",f=>f.action==="seek"&&JSON.stringify(f).match(/1\\d(\\.|,|})/))`, "перемотка на 10 с ушла другу"), "#wt-loop": btn("wtplay", `F("yt-sync",f=>f.action==="loop")`, "повтор ушёл другу"),
  "#wt-seek": { scene: "wtplay", act: click("#wt-seek"), want: `F("yt-sync",f=>f.action==="seek"&&f.pos>250&&f.pos<350)&&/^(4|5):/.test(document.querySelector("#wt-time").textContent)`, say: "щелчок по середине полосы — середина ролика у обоих" }, "#wt-mute": btn("wtplay", `/line/.test(document.querySelector("#wt-mute").innerHTML)`, "звук выключился"), "#wt-vol": { scene: "wtplay", val: "40", want: `document.querySelector("#wt-vol").value==="40"`, say: "громкость изменилась" }, "#wt-fs": btn("wtplay", `document.querySelector("#watch-together").classList.contains("wt-fullscreen")`, "на весь экран"), "#wt-min2": btn("wtplay", `vis("#wt-resize")`, "мини-окно"),
  // ---------- поиск, удаление, подтверждения ----------
  "#search-all-input": { scene: "searchall", val: "группе", want: `/Сообщение в группе/.test(document.querySelector("#search-all-results").textContent)`, say: "нашлось сообщение в другом чате" }, "#search-all-close": btn("searchall", `!vis("#search-modal")`, "поиск закрылся"),
  "#del-self": btn("delmsg", `inv("delete_msgs",a=>a.forPeer===false)&&!/Моё сообщение/.test(document.querySelector("#messages").textContent)`, "сообщение удалено у меня"), "#del-all": btn("delmsg", `inv("delete_msgs",a=>a.forPeer===true)`, "сообщение удалено у всех"), "#del-cancel": btn("delmsg", `!vis("#del-modal")&&!inv("delete_msgs")`, "ничего не удалено"),
  "#confirm-ok": btn("confirm", `inv("clear_transfers")`, "действие выполнено"), "#confirm-no": btn("confirm", `!vis("#confirm-modal")&&!inv("clear_transfers")`, "действие отменено"),
  "#incoming-file-accept": btn("file", `inv("respond_file_offer",a=>a.accepted===true&&a.offerId==="o1")`, "файл принят"), "#incoming-file-reject": btn("file", `inv("respond_file_offer",a=>a.accepted===false)`, "файл отклонён"),
  "#prompt-no": btn("prompt", `!vis("#prompt-modal")&&!inv("add_peer")`, "ввод отменён"), "#prompt-input": { scene: "prompt", val: "26.9.9.9", then: async (p) => { await p.enter(); await sleep(250); await p.enter(); }, want: `inv("add_peer",a=>a.ip==="26.9.9.9")`, say: "контакт добавлен по Enter" },
  "#prompt-ok": btn("prompt", `/Имя контакта/.test(document.querySelector("#prompt-title").textContent)`, "спросило имя", (p) => p.type("#prompt-input", "26.9.9.9")), "#prompt-reset": btn("peermenu", `inv("rename_peer",a=>a.name==="")`, "имя сброшено", async (p) => { await p.click('#msg-menu [data-act="rename"]'); await p.until(`vis("#prompt-reset")`, 3000, "есть «вернуть ник»"); }),
  "#upd-yes": btn("update", `inv("apply_update",a=>a.version==="9.9.9")`, "обновление ставится"), "#upd-no": btn("update", `!vis("#update-modal")&&!inv("apply_update")`, "обновление отложено"),
  // ---------- группы ----------
  "#group-cancel": btn("groupnew", `!vis("#group-modal")&&!inv("create_group")`, "окно закрылось"), "#group-avatar-pick": btn("groupnew", `vis("#group-avatar-clear")`, "аватарка выбрана"), "#group-avatar-clear": btn("groupnew", `!vis("#group-avatar-clear")`, "аватарка убрана", async (p) => { await p.click("#group-avatar-pick"); await p.until(`vis("#group-avatar-clear")`, 3000, "аватарка выбрана"); }),
  "#group-name": { scene: "groupnew", val: "Новая", then: async (p) => { await p.click("#group-members .gm-row"); await p.click("#group-save"); }, want: `inv("create_group",a=>a.name==="Новая"&&a.members.length===1)`, say: "группа создана с этим именем" },
  "#group-search": { scene: "groupnew", state: "many", val: "Друг 7", want: `document.querySelectorAll("#group-members .gm-row").length===1`, say: "найден один контакт" },
  "#group-save": btn("groupedit", `inv("rename_group",a=>a.name==="Другое"&&a.id==="g1")`, "название сохранилось", (p) => p.type("#group-name", "Другое")), "#group-leave": btn("groupedit", `vis("#confirm-ok")&&!inv("leave_group")`, "сначала спросило"), "#group-del": btn("groupedit", `vis("#confirm-ok")&&!inv("delete_group")`, "сначала спросило"),
};
// звуки: выбрать свой, послушать, сбросить — одинаково для всех
const N = sec("notif"), snd = "snd()>0";
for (const [id, key] of [["msg", "message_sound"], ["snd-file", "file_sound"], ["snd-notify", "notify_sound"]]) { C[`#btn-${id}-pick`] = btn(N, `inv("save_settings",a=>/wav/.test(a.settings.${key}))`, "звук установлен"); C[`#btn-${id}-test`] = btn(N, snd, "звук играет"); C[`#btn-${id}-clear`] = btn(N, `inv("save_settings",a=>!a.settings.${key})`, "звук сброшен", async (p) => { await p.click(`#btn-${id}-pick`); await sleep(150); }); }
for (const [id, key] of [["incoming-ring", "ringtone"], ["call-join", "call_join_sound"], ["call-leave", "call_leave_sound"]]) { C[`#btn-${id}-pick`] = btn(N, `inv("save_settings",a=>/wav/.test(a.settings.${key}))`, "звук установлен"); C[`#btn-${id}-test`] = btn(N, snd, "звук играет"); C[`#btn-${id}-clear`] = btn(N, `inv("save_settings",a=>!a.settings.${key})`, "звук сброшен", async (p) => { await p.click(`#btn-${id}-pick`); await sleep(150); }); }
C["#btn-ringback-test"] = btn(N, snd, "гудок играет"); C["#btn-ringback-clear"] = btn(N, `inv("save_settings",a=>a.settings.ringback_melody==="default")`, "гудок сброшен", click('[data-ringback="soft"]'));
for (const [d, key, list] of [["ringback", "ringback_melody", "default classic soft urgent vibrant custom"], ["incoming-ring", "incoming_ringtone_melody", "default classic soft urgent vibrant"], ["call-join", "call_join_melody", "default classic soft urgent vibrant"], ["call-leave", "call_leave_melody", "default classic soft urgent vibrant"], ["call-end", "call_end_melody", "soft chime drop busy off"]])
  for (const v of list.split(" ")) C[`[data-${d}="${v}"]`] = btn(N, `inv("save_settings",a=>a.settings.${key}==="${v}")${v === "off" || v === "custom" ? "" : "&&" + snd}`, "мелодия выбрана" + (v === "off" ? "" : " и играет"));

// ---------- как выполняется одна проверка ----------
export const HELPERS = `(()=>{const n=__T.log.length,t=__T.toasts.length,s=__T.sounds,f=__T.friend.frames.length;window.vis=__T.vis;window.inv=(c,p)=>__T.log.slice(n).some(x=>x.cmd===c&&(!p||p(x.args)));window.toast=(r)=>__T.toasts.slice(t).some(x=>r.test(x));window.snd=()=>__T.sounds-s;window.F=(k,p)=>__T.friend.frames.slice(f).some(x=>x.kind===k&&(!p||p(x.f)));
 window.hiddenPlayer=()=>document.querySelector("#watch-together").getBoundingClientRect().right<0;window.look=()=>[document.documentElement,document.body,document.querySelector("#bg"),...document.querySelectorAll("style")].map(e=>(e?.getAttribute("style")||"")+(e?.sheet?[...e.sheet.cssRules].slice(0,5).map(r=>r.cssText).join(""):"")).join("|");window.__look=look()})()`;
const get = (k) => k.split(".").reduce((s, x) => s + `?.[${JSON.stringify(x)}]`, "__T.st.settings");
export const STATES = { many: `for(let i=1;i<10;i++)st.peers.push({...st.peers[0],ip:"26.1.0."+i,ips:["26.1.0."+i],name:"Друг "+i})` };
export async function runControl(p, sel, c) {
  await p.js(`window.vis=__T.vis`); if (c.state) { await p.js(`(()=>{const st=__T.st;${STATES[c.state]};__T.emit("safedrop-peers",st.peers)})()`); await sleep(100); }
  const [s, arg] = [c.scene].flat(); await S[s](p, arg); if (c.pre) await c.pre(p); await sleep(60); await p.js(HELPERS);
  if (c.key) { // настройка: меняем → сохранилось → видно на глаз → пережила перезапуск
    const was = await p.js(`JSON.stringify(${get(c.key)})`); const v = await p.set(sel, c.val);
    if (v === null) { if (c.optional) return "нет вариантов для выбора"; throw new Error("в списке нечего выбрать"); }
    if (c.then) await c.then(p);
    await p.until(`JSON.stringify(${get(c.key)})!==${JSON.stringify(was)}`, 2500, `настройка «${c.key}» сохранилась (было ${was}, поле теперь «${v}»)`);
    if (c.look) await p.until(`look()!==__look`, 1500, "оформление окна изменилось на глаз");
    if (c.noreload) return;
    await p.reload(); const now = await p.js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});return e.type==="checkbox"?e.checked:e.value})()`);
    if (String(now) !== String(v)) throw new Error(`после перезапуска в поле «${now}», а ставили «${v}»`);
    return;
  }
  if (typeof c.act === "function") await c.act(p); else if (c.act === "click" || (c.val === undefined && await p.js(`document.querySelector(${JSON.stringify(sel)})?.tagName==="BUTTON"`))) await p.click(sel);
  else if (await p.js(`["SELECT"].includes(document.querySelector(${JSON.stringify(sel)}).tagName)||["checkbox","range","color"].includes(document.querySelector(${JSON.stringify(sel)}).type)`)) await p.set(sel, c.val); else { await p.click(sel); await p.type(sel, c.val); }
  if (c.reload) { await sleep(1200); await p.ready(); await p.js(HELPERS); await p.click("#btn-details"); }
  if (c.then) { await sleep(80); await c.then(p); }
  await p.until(c.want, 7000, c.say);
}
