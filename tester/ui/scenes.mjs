// Сцены: как дойти до места, где кнопка видна. Каждая начинается с чистой страницы.
import { sleep } from "../lib/browser.mjs";
const has = (sel) => `__T.vis(${JSON.stringify(sel)})`;
export const talk = async (p) => { await p.click("#btn-call"); await p.until(`__T.toasts.some(x=>/соединение установлено/.test(x))`, 12000, "разговор начался"); };
export const S = {
  main: async () => {},
  group: async (p) => { await p.click('#group-list [data-gid="g1"]'); await p.until(`document.querySelector("#messages")?.textContent.includes("Сообщение в группе")`, 4000, "открылся чат группы"); },
  settings: async (p, sec) => { await p.click("#btn-details"); await p.until(has("#set-nav"), 4000, "открылись настройки"); await p.click(`#set-nav [data-sec="${sec}"]`); await p.until(`document.querySelector("#${sec}").open`, 3000, "открылся раздел " + sec); },
  theme: async (p, g) => { await S.settings(p, "sec-appearance"); if (g) { await p.js(`document.querySelector("#${g}").open=true`); await sleep(80); } },
  call: async (p) => { await talk(p); if (await p.js(has("#call-screen"))) { await p.click("#cs-min"); await p.until("!" + has("#call-screen"), 3000, "экран звонка свернулся"); } await p.until(has("#voice-bar"), 3000, "появилась полоса звонка"); },
  callscreen: async (p) => { await talk(p); if (!await p.js(has("#call-screen"))) await p.click("#vb-open"); await p.until(has("#call-screen"), 3000, "открылся экран звонка"); },
  ringing: async (p) => { await p.js("__T.ringMe()"); await p.until(has("#cm-accept"), 5000, "появилось окно входящего звонка"); },
  watch: async (p) => { await S.callscreen(p); await p.js(`__T.shareToMe(__T.A,"")`); await p.until(has("#call-screen .watch-btn"), 8000, "появилась плитка с экраном друга"); await p.click("#call-screen .watch-btn"); await p.until(has("#watch-modal"), 4000, "открылся просмотр экрана"); await sleep(400); },
  miniwatch: async (p) => { await S.watch(p); await p.click("#watch-min"); await p.until(has("#mini-watch-restore"), 4000, "просмотр свернулся в мини-окно"); },
  wt: async (p) => { await S.callscreen(p); await p.click("#cs-yt"); await p.until(has("#wt-empty-pick"), 5000, "открылось окно «Смотреть вместе»"); },
  wtlink: async (p) => { await S.wt(p); await p.click("#wt-empty-pick"); await p.until(has("#wt-url"), 3000, "появилось поле ссылки"); await p.type("#wt-url", "https://youtu.be/dQw4w9WgXcQ"); },
  wtplay: async (p) => { await S.wtlink(p); await p.click("#wt-load"); await p.until(`/10:00/.test(document.querySelector("#wt-time").textContent)`, 8000, "ролик загрузился"); await p.js(`document.querySelector("#wt-stage").dispatchEvent(new MouseEvent("mousemove",{bubbles:true}))`); await sleep(200); },
  wtbg: async (p) => { await S.wtplay(p); await p.click("#wt-bg"); await p.until(`document.querySelector("#watch-together").getBoundingClientRect().right<0`, 3000, "плеер ушёл в фон"); },
  image: async (p) => { await p.click(".chat-img"); await p.until(has("#img-close"), 3000, "открылась картинка"); },
  file: async (p) => { await p.js(`__T.emit("safedrop-file-offer",{id:"o1",sender:"Борис",peer:__T.B,filename:"архив.zip",size:5000})`); await p.until(has("#incoming-file-accept"), 3000, "появился вопрос о файле"); },
  update: async (p) => { await p.js(`__T.emit("safedrop-update-offer",{version:"9.9.9",path:"C:\\\\\\\\u.exe",peer:"Анна",filename:"u.exe",signed:true})`); await p.until(has("#upd-yes"), 3000, "появилось окно обновления"); },
  ret: async (p) => { await p.js(`__T.emit("safedrop-call-wait",{ip:__T.A,from:"Анна",call:"c-77",left:50000})`); await p.until(has("#rc-return"), 3000, "появилось «Вернуться в звонок»"); },
  files: async (p) => { await p.click("#btn-files-pane"); await p.until(has("#btn-files-back"), 3000, "открылись файлы"); },
  groupnew: async (p) => { await p.click("#btn-group-add"); await p.until(has("#group-save"), 3000, "открылось окно группы"); },
  groupedit: async (p) => { await S.group(p); await p.click("#btn-group-edit"); await p.until(has("#group-del"), 3000, "открылась правка группы"); },
  msgmenu: async (p) => { await p.click('.msgrow.me', "right"); await p.until(has('#msg-menu [data-act="reply"]'), 3000, "открылось меню сообщения"); },
  peermenu: async (p) => { await p.click('#contact-list [data-ip="26.0.0.3"]', "right"); await p.until(has('#msg-menu [data-act="remove"]'), 3000, "открылось меню контакта"); },
  delmsg: async (p) => { await S.msgmenu(p); await p.click('#msg-menu [data-act="del"]'); await p.until(has("#del-self"), 3000, "открылось окно удаления"); },
  prompt: async (p) => { await p.click("#btn-add"); await p.until(has("#prompt-ok"), 3000, "открылся вопрос"); },
  confirm: async (p) => { await S.files(p); await p.click("#btn-clear-history"); await p.until(has("#confirm-ok"), 3000, "открылось подтверждение"); },
  search: async (p) => { await p.click("#btn-msg-search"); await p.until(has("#chat-search-input"), 3000, "открылся поиск"); },
  searchall: async (p) => { await S.search(p); await p.click("#btn-search-global"); await p.until(has("#search-all-input"), 3000, "открылся общий поиск"); },
};
export { has };
