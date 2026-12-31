// Тестер SafeDrop. node tester/run.mjs [code] [ui] [app] [rust] [--only=часть названия] [--jobs=N]
// Без аргументов — всё. Код выхода 1, если что-то сломано. Подробности: tester/README.md
import fs from "node:fs"; import { spawn } from "node:child_process"; import path from "node:path"; import os from "node:os"; import { HERE, ROOT, Browser } from "./lib/browser.mjs"; import { C, runControl } from "./ui/controls.mjs"; import { F as UI, runFlow } from "./ui/flows.mjs"; import { CHECKS } from "./code/checks.mjs"; import { F as APP } from "./app/flows.mjs"; import { World, EXE, SERVER, BUILD } from "./app/lib.mjs";
// Проверки идут в отдельном процессе: если он умрёт сам по себе, это будет сказано, а не останется тишиной.
if (!process.env.SD_TESTER) { const c = spawn(process.execPath, process.argv.slice(1), { env: { ...process.env, SD_TESTER: "1" }, stdio: "inherit" }); const code = await new Promise((r) => c.on("exit", (k, sig) => r(k ?? sig))); if (![0, 1, 2].includes(code)) console.log(`\nТестер упал сам (код ${code}), это не ошибка SafeDrop. Результат неполный — запусти ещё раз.`); process.exit([0, 1].includes(code) ? code : 2); }
const args = process.argv.slice(2), opt = (n) => args.find((a) => a.startsWith(`--${n}=`))?.split("=").slice(1).join("="), kinds = args.filter((a) => !a.startsWith("--")), want = (k) => !kinds.length || kinds.includes(k), only = opt("only"), pick = (n) => !only || n.toLowerCase().includes(only.toLowerCase());
const OUT = path.join(HERE, "out"); await fs.promises.rm(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true });
const app = fs.readFileSync(path.join(ROOT, "src/app.js"), "utf8").split("\n"), bad = [], passed = {}, t0 = Date.now(); let n = 0;
const line = (sel) => { const id = sel.match(/^#([\w-]+)$/)?.[1]; if (!id) return ""; const i = app.findIndex((l) => new RegExp(`["'#]${id}["'].{0,40}(\\.on\\w+ ?=|addEventListener|, "click")`).test(l)); const k = i < 0 ? app.findIndex((l) => l.includes(id)) : i; return k < 0 ? "" : `src/app.js:${k + 1}`; };
const fail = (kind, name, why, more = {}) => { bad.push({ kind, name, why, ...more }); console.log(`✗ [${kind}] ${name}\n    почему: ${why}${Object.entries(more).filter(([, v]) => v).map(([k, v]) => `\n    ${k}: ${v}`).join("")}`); };
const again = [], shaky = []; // упавшее проверяем второй раз, уже без нагрузки: настоящая поломка повторится
const good = (kind) => { passed[kind] = (passed[kind] || 0) + 1; };
const pool = async (list, jobs, run) => { let i = 0; await Promise.all([...Array(Math.min(jobs, list.length))].map(async (_, w) => { while (i < list.length) await run(list[i++], w); })); };
process.on("uncaughtException", (e) => { console.log("тестер сам сломался: " + (e.stack || e)); process.exit(2); });
const msg = (e) => String(e?.message || e).split("\n")[0].slice(0, 900);

if (want("code")) for (const c of CHECKS.filter((c) => pick(c.name))) try { c.run(); good("код"); } catch (e) { fail("код", c.name, msg(e)); }

const ui = async (names, par = Number(opt("jobs") || 14)) => {
  const jobs = [...UI.map((f) => ({ kind: "сценарий", name: f.name, init: f.init, where: f.where, run: (p) => runFlow(p, f) })), ...Object.entries(C).map(([s, c]) => ({ kind: "кнопка", name: `${s} — ${c.say || c.key || c.skip}`, sel: s, where: line(s), skip: c.skip, run: (p) => runControl(p, s, c) }))].filter((j) => names ? names.includes(j.name) : pick(j.name)); if (!jobs.length) return;
  const b = await new Browser().start();
  try { await pool(jobs, par, async (j) => { let p; try {
    p = await b.page({ init: j.init });
    if (j.skip) { if (await p.js(`__T.vis(${JSON.stringify(j.sel)})`)) throw new Error(`элемент виден, а помечен как «${j.skip}» — нужна проверка`); return good("скрыто на ПК"); }
    await j.run(p); const e = await p.js(`__T.errors.join(" | ")`).catch(() => ""); if (e) throw new Error("ошибка в консоли: " + e.slice(0, 500)); good(j.kind); if (names) shaky.push(j.name);
  } catch (e) { if (!names) { again.push(["ui", j.name]); return; } let info = {}; try { info = JSON.parse(await p.js(`JSON.stringify({t:__T.toasts.slice(-3),e:__T.errors.slice(-3),c:__T.log.filter(x=>!/^(get_|fullscreen|take_)/.test(x.cmd)).slice(-5).map(x=>x.cmd+(x.args?.payload?.kind?":"+x.args.payload.kind:""))})`)); } catch {}
    const shot = path.join(OUT, `${++n}.png`); await p?.shot(shot).catch(() => {}); fail(j.kind, j.name, msg(e), { "где искать": j.where, "сообщения на экране": info.t?.join(" / "), "ошибки в консоли": info.e?.join(" / "), "последние команды": info.c?.join(", "), снимок: fs.existsSync(shot) ? shot : "" });
  } finally { await p?.close().catch(() => {}); } }); } finally { await b.stop(); } };

const real = async (names) => { const l = APP.filter((f) => names ? names.includes(f.name) : pick(f.name)); if (!l.length) return;
  const newest = (d) => Math.max(...fs.readdirSync(path.join(ROOT, d), { recursive: true, withFileTypes: true }).filter((x) => x.isFile()).map((x) => fs.statSync(path.join(x.parentPath, x.name)).mtimeMs));
  for (const [exe, src] of [[EXE, ["src", "src-tauri/src"]], [SERVER, ["server/src"]]]) if (!fs.existsSync(exe) || src.some((d) => newest(d) > fs.statSync(exe).mtimeMs)) return fail("копии", "тестовая сборка", `${path.relative(ROOT, exe)} нет или она старее исходников`, { "чем собрать": BUILD });
  await pool(l, Number(opt("apps") || 4), async (f) => { const w = new World(APP.indexOf(f) + (names ? 20 : 0)), s = Date.now(); let step = "запуск"; try { await f.run(w, (x) => { step = x; }); const e = []; for (const i of w.all) if (!i.dead) for (const x of await i.js("__errs").catch(() => [])) e.push(`${i.name}: ${x}`); if (e.length) throw new Error("ошибка в консоли: " + e.join(" | ").slice(0, 500)); good("копии"); if (names) shaky.push(f.name); if (args.includes("--time")) console.log(`  ${((Date.now() - s) / 1000).toFixed(0)} с  ${f.name}`); }
    catch (e) { if (!names) { again.push(["app", f.name]); return; } const t = []; for (const i of w.all) if (!i.dead && i.ws) { const x = await i.js(`JSON.stringify({t:window.__toasts?.slice(-3),e:window.__errs?.slice(-3),pc:window.__pcs?.map(p=>p.connectionState)})`).catch(() => ""); t.push(`${i.name} ${x}`); } fail("копии", f.name, msg(e), { "на шаге": step, состояние: t.join("; ") }); }
    finally { await w.stop().catch(() => {}); } }); };

const rust = (dir) => new Promise((done) => { if (only) return done(); let out = ""; const p = spawn("cargo", ["+stable-x86_64-pc-windows-msvc", "test", "--release", "-j", "4", "--target-dir", "target-msvc"], { cwd: path.join(ROOT, dir), windowsHide: true }); os.setPriority(p.pid, os.constants.priority.PRIORITY_LOW); for (const s of [p.stdout, p.stderr]) s.on("data", (d) => { out += d; }); p.on("error", (e) => { fail("rust", dir, msg(e)); done(); });
  p.on("exit", (code) => { const ok = [...out.matchAll(/(\d+) passed/g)].reduce((a, m) => a + +m[1], 0); if (ok) passed.rust = (passed.rust || 0) + ok; if (code) { const names = [...new Set([...out.matchAll(/^test (\S+) \.\.\. FAILED/gm)].map((m) => m[1]))]; for (const t of names) fail("rust", `${dir}: ${t}`, (out.split(`---- ${t} stdout ----`)[1] || "").trim().split("\n").slice(0, 3).join(" ").slice(0, 500)); if (!names.length) fail("rust", `${dir}: сборка тестов`, (out.match(/^error.*(?:\n.*){0,4}/m)?.[0] || out.slice(-500)).replace(/\n/g, " ")); } done(); }); });

await Promise.all([want("ui") && ui(), want("app") && real()]);
if (again.length) { console.log(`Перепроверяю упавшее: ${again.length}`); const of = (k) => again.filter((x) => x[0] === k).map((x) => x[1]); if (of("ui").length) await ui(of("ui"), 4); if (of("app").length) await real(of("app")); }
if (want("rust")) { await rust("src-tauri"); await rust("server"); }
if (shaky.length) console.log(`\nСо второй попытки (похоже на нагрузку, но если повторяется из раза в раз — искать гонку): ${shaky.join("; ")}`);
const total = Object.values(passed).reduce((a, b) => a + b, 0);
const sum = `Прошло ${total} (${Object.entries(passed).map(([k, v]) => `${k}: ${v}`).join(", ")}), сломано ${bad.length}. Время ${Math.round((Date.now() - t0) / 1000)} с.`;
console.log("\n" + sum); fs.writeFileSync(path.join(OUT, "report.json"), JSON.stringify({ sum, bad, shaky }, null, 2)); process.exit(bad.length ? 1 : 0);
