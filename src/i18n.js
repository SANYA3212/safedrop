// Язык интерфейса. Тексты в коде — русские; для английского переводчик на лету
// подменяет видимый текст и подсказки (title, placeholder, aria-label) по
// словарю i18n-en.js — в разметке, всплывашках и всём, что рисуется позже.
// Сообщения в чате, ники и названия, введённые людьми, не трогаются.
import { EN, EN_PATTERNS } from "./i18n-en.js";

const SKIP = [
  ".msgrow p[data-raw]", ".mhead b", ".quote", ".mquote", ".nm", "#conv-name", "#rc-nick", "#cs-title",
  ".cs-person b", ".vtile > b", ".cp-user b", "[data-no-i18n]", "script", "style", "textarea", "code", "pre",
].join(",");
const ATTRS = ["title", "placeholder", "aria-label"];
const patterns = EN_PATTERNS.map(([src, en, holes]) => [new RegExp(src), en, holes]);
let lang = "ru";

export function currentLang() { return lang; }

/** Перевод строки на текущий язык (русский — как есть). */
export function t(text) {
  if (lang !== "en" || !text) return text;
  const s = String(text);
  const trimmed = s.trim();
  if (!trimmed || !/[А-Яа-яЁё]/.test(trimmed)) return s;
  let out = EN[trimmed];
  if (out === undefined) {
    // «Не удалось X: текст ошибки» — начало до двоеточия из словаря, хвост отдельно
    const i = trimmed.indexOf(": ");
    const head = i > 0 ? EN[trimmed.slice(0, i + 1)] : undefined;
    if (head !== undefined) out = head + " " + t(trimmed.slice(i + 2));
  }
  if (out === undefined) {
    for (const [re, en, holes] of patterns) {
      const m = re.exec(trimmed);
      if (!m) continue;
      out = en.replace(/\{(\d+)\}/g, (_, n) => {
        const i = holes.indexOf(Number(n));
        return i >= 0 ? t(m[i + 1]) : "";
      });
      break;
    }
  }
  if (out === undefined) return s;
  const lead = s.match(/^\s*/)[0], tail = s.match(/\s*$/)[0];
  return lead + out + tail;
}

function skip(el) {
  return !!el?.closest?.(SKIP) || el?.isContentEditable;
}
function translateText(node) {
  const v = node.nodeValue;
  if (!v || !/[А-Яа-яЁё]/.test(v) || skip(node.parentElement)) return;
  const out = t(v);
  if (out !== v) node.nodeValue = out;
}
function translateAttrs(el) {
  if (skip(el)) return;
  for (const a of ATTRS) {
    const v = el.getAttribute?.(a);
    if (v && /[А-Яа-яЁё]/.test(v)) {
      const out = t(v);
      if (out !== v) el.setAttribute(a, out);
    }
  }
}
function translateTree(root) {
  if (root.nodeType === 3) { translateText(root); return; }
  if (root.nodeType !== 1) return;
  translateAttrs(root);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.nodeType === 3) translateText(n); else translateAttrs(n);
  }
}

/** Включить язык: "en" — перевести страницу и всё, что появится позже. */
export function applyLanguage(code) {
  lang = code === "ru" ? "ru" : "en";
  document.documentElement.lang = lang;
  if (lang !== "en") return;
  translateTree(document.body);
  document.title = t(document.title);
  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === "characterData") translateText(m.target);
      else if (m.type === "attributes") translateAttrs(m.target);
      else m.addedNodes.forEach(translateTree);
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATTRS });
}
