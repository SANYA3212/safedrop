// Невидимый Edge: раздаёт src/, открывает чистую страницу под каждую проверку.
import http from "node:http"; import fs from "node:fs"; import path from "node:path"; import os from "node:os"; import { spawn } from "node:child_process";
export const ROOT = path.resolve(import.meta.dirname, "../.."), HERE = path.resolve(import.meta.dirname, "..");
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".png": "image/png", ".wasm": "application/wasm", ".wav": "audio/wav" };
function wav() { const n = 16000, b = Buffer.alloc(44 + n * 2); b.write("RIFF"); b.writeUInt32LE(36 + n * 2, 4); b.write("WAVEfmt ", 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(8000, 24); b.writeUInt32LE(16000, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write("data", 36); b.writeUInt32LE(n * 2, 40); for (let i = 0; i < n; i++) b.writeInt16LE(Math.sin(i / 3) * 3000, 44 + i * 2); return b; }
const EDGES = ["C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"];

export class Browser {
  async start() {
    const sound = wav();
    this.srv = http.createServer((q, r) => { const u = decodeURIComponent(new URL(q.url, "http://x").pathname); if (u === "/__tester/sound.wav") { r.writeHead(200, { "content-type": "audio/wav" }); return r.end(sound); } if (u === "/__tester/bg.webm") { r.writeHead(200, { "content-type": "video/webm" }); return r.end(fs.readFileSync(path.join(HERE, "ui/bg.webm"))); }
      const f = path.join(ROOT, "src", u); fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { "content-type": TYPES[path.extname(f)] || "application/octet-stream" }); r.end(e ? "" : b); }); });
    await new Promise((r) => this.srv.listen(0, "127.0.0.1", r)); this.base = `http://127.0.0.1:${this.srv.address().port}`;
    this.prof = fs.mkdtempSync(path.join(os.tmpdir(), "sd-tester-"));
    this.p = spawn(EDGES.find((x) => fs.existsSync(x)), ["--headless=new", "--disable-gpu", "--mute-audio", "--remote-debugging-port=0", "--window-size=1280,860", "--user-data-dir=" + this.prof, "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required", "--disable-features=IsolateOrigins,site-per-process,WebRtcHideLocalIpsWithMdns", "--disable-site-isolation-trials", "--no-first-run", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "about:blank"], { stdio: "ignore", windowsHide: true });
    const pf = path.join(this.prof, "DevToolsActivePort"); let port, ws;
    for (let i = 0; i < 80 && !ws; i++) { await sleep(150); try { [port, ws] = fs.readFileSync(pf, "utf8").split("\n"); } catch {} }
    if (!ws) throw new Error("Edge не запустился");
    this.ws = new WebSocket(`ws://127.0.0.1:${port}${ws}`); await new Promise((r, j) => { this.ws.onopen = r; this.ws.onerror = j; });
    this.id = 0; this.wait = new Map(); this.on = new Map();
    this.ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id) { const w = this.wait.get(d.id); this.wait.delete(d.id); w?.(d); } else this.on.get(d.sessionId)?.(d); };
    return this;
  }
  cmd(method, params = {}, sessionId) { const id = ++this.id; return new Promise((r, j) => { const t = setTimeout(() => { this.wait.delete(id); j(new Error(`страница не ответила за 20 с (${method})`)); }, 20000); this.wait.set(id, (d) => { clearTimeout(t); d.error ? j(new Error(method + ": " + d.error.message)) : r(d.result); }); this.ws.send(JSON.stringify({ id, method, params, sessionId })); }); }
  async page({ state, init = "", wait = true } = {}) {
    const { browserContextId } = await this.cmd("Target.createBrowserContext"); const { targetId } = await this.cmd("Target.createTarget", { url: "about:blank", browserContextId, width: 1280, height: 860 });
    const { sessionId } = await this.cmd("Target.attachToTarget", { targetId, flatten: true }); const pg = new Page(this, sessionId, targetId, browserContextId);
    this.on.set(sessionId, (d) => pg.event(d));
    await pg.cmd("Page.enable"); await pg.cmd("Runtime.enable"); await pg.cmd("Emulation.setFocusEmulationEnabled", { enabled: true });
    await pg.cmd("Fetch.enable", { patterns: [{ urlPattern: "https://www.youtube-nocookie.com/*" }] });
    await pg.cmd("Page.addScriptToEvaluateOnNewDocument", { source: `window.__SETTINGS=${fs.readFileSync(HERE + "/ui/settings.json", "utf8")};window.__STATE=${JSON.stringify(state || null)};${init};` + fs.readFileSync(HERE + "/ui/mock.js", "utf8") });
    await pg.cmd("Page.navigate", { url: this.base + "/index.html" }); if (wait) await pg.ready(); return pg;
  }
  async stop() { try { await this.cmd("Browser.close"); } catch {} this.srv.close(); await sleep(400); try { this.p.kill(); } catch {} try { await fs.promises.rm(this.prof, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} }
}
const YT = fs.readFileSync(path.join(HERE, "ui/yt.html")).toString("base64");
export class Page {
  constructor(b, s, t, c) { Object.assign(this, { b, s, t, c, crashed: false }); }
  event(d) { if (d.method === "Inspector.targetCrashed") this.crashed = true;
    if (d.method === "Fetch.requestPaused") this.cmd("Fetch.fulfillRequest", { requestId: d.params.requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "text/html" }], body: YT }).catch(() => {}); }
  cmd(m, p) { return this.b.cmd(m, p, this.s); }
  async js(expression) { const d = await this.cmd("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }); if (d.exceptionDetails) throw new Error(d.exceptionDetails.exception?.description || d.exceptionDetails.text); return d.result.value; }
  async until(expr, ms = 6000, what = expr) { const t = Date.now(); let v, err; while (Date.now() - t < ms) { try { v = await this.js(expr); err = ""; if (v) return v; } catch (e) { err = e.message; } await sleep(60); } throw new Error(`не дождались за ${ms / 1000} с: ${what}${err ? " (" + err.split("\n")[0] + ")" : ""}`); }
  async ready() { await this.until(`!!window.__T && __T.log.some(x=>x.cmd==="get_transfers") && document.readyState==="complete"`, 15000, "интерфейс загрузился"); await sleep(250); }
  async reload() { await this.js(`window.__old=1`); await this.cmd("Page.reload"); await this.until(`!window.__old`, 8000, "страница перезагрузилась"); await this.ready(); }
  // настоящий щелчок мышью в середину элемента: заодно видно, что он не закрыт другим
  async click(sel, button = "left") {
    // окно ещё выезжает — ждём, пока элемент встанет на место, иначе щелчок уйдёт мимо
    const p = await this.js(`(async()=>{const e=document.querySelector(${JSON.stringify(sel)});if(!e)return{err:"элемента нет на странице"};e.scrollIntoView({block:"center",inline:"nearest"});let r=e.getBoundingClientRect();for(let i=0,same=0;i<30&&same<2;i++){await new Promise(k=>setTimeout(k,30));const q=e.getBoundingClientRect();same=Math.abs(q.x-r.x)+Math.abs(q.y-r.y)+Math.abs(q.width-r.width)<.5?same+1:0;r=q}if(!r.width||!r.height)return{err:"элемент не виден"};if(e.disabled)return{err:"элемент отключён"};await new Promise(k=>{requestAnimationFrame(()=>requestAnimationFrame(k));setTimeout(k,500)});const x=r.left+r.width/2,y=r.top+r.height/2,h=document.elementFromPoint(x,y);if(!h||!(e.contains(h)||h.contains(e)||h.closest("label")?.contains(e)))return{err:"элемент закрыт другим: "+(h?(h.id?"#"+h.id:h.tagName+"."+h.className):"вне окна")};return{x,y}})()`);
    if (p.err) throw new Error(`${sel}: ${p.err}`);
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await this.cmd("Input.dispatchMouseEvent", { type, x: p.x, y: p.y, button: type === "mouseMoved" ? "none" : button, buttons: 0, clickCount: type === "mouseMoved" ? 0 : 1 });
  }
  async key(key, code = key, vk = 0, text) { for (const type of ["keyDown", "keyUp"]) await this.cmd("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: vk, text: type === "keyDown" ? text : undefined }); }
  enter() { return this.key("Enter", "Enter", 13, "\r"); }
  esc() { return this.key("Escape", "Escape", 27); }
  async type(sel, text) { await this.js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});e.focus();e.select?.()})()`); await this.cmd("Input.insertText", { text }); }
  // поменять значение поля любого вида, вернуть новое
  set(sel, v) { return this.js(`(()=>{const e=document.querySelector(${JSON.stringify(sel)});let v=${JSON.stringify(v ?? null)};if(!e)throw Error("элемента нет на странице");if(e.disabled)throw Error("элемент отключён");if(e.type==="checkbox"){e.click();return e.checked}
    if(v===null){if(e.tagName==="SELECT"){const o=[...e.options].filter(o=>!o.disabled&&o.value!==e.value);if(!o.length)return null;v=o[0].value}else if(e.type==="color")v=e.value==="#123456"?"#654321":"#123456";else if(e.type==="range"||e.type==="number"){const a=+(e.min||0),b=+(e.max||a+100),s=+(e.step||1)||1;v=String(+(a+Math.round((b-a)*0.4/s)*s).toFixed(4));if(v===e.value)v=String(+(+v+s).toFixed(4))}else v="тест"}
    e.focus();e.value=v;e.dispatchEvent(new Event("input",{bubbles:true}));e.dispatchEvent(new Event("change",{bubbles:true}));if(v!==null&&e.tagName==="SELECT"&&e.value!==v)throw Error("в списке не держится «"+v+"», стоит «"+e.value+"»");return e.value})()`); }
  shot(f) { return this.cmd("Page.captureScreenshot", { format: "png" }).then((r) => fs.writeFileSync(f, Buffer.from(r.data, "base64"))); }
  async close() { this.b.on.delete(this.s); try { await this.b.cmd("Target.disposeBrowserContext", { browserContextId: this.c }); } catch {} }
}
