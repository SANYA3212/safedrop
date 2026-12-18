// Обучение при первом запуске: выбор языка, приветствие, подсказки у настоящих
// кнопок. Тексты сразу на двух языках (data-no-i18n: общий переводчик их не трогает).
// Подсвеченную кнопку можно нажать по-настоящему, всё вокруг затемнено.

const svg = (body, size = 24) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICONS = {
  camera: '<path d="M4 8.5a2 2 0 0 1 2-2h1.6l1.2-2h6.4l1.2 2H18a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/><circle cx="12" cy="12.5" r="3.2"/>',
  chevron: '<path d="M9 5l7 7-7 7"/>',
  close: '<path d="M7 7l10 10M17 7L7 17"/>',
  call: '<path d="M21 16.9v2.6a2 2 0 0 1-2.200 2A18 18 0 0 1 3 5.700 2 2 0 0 1 5 3.500h2.600a1.500 1.500 0 0 1 1.500 1.300l.5 2.900a1.500 1.500 0 0 1-.4 1.300l-1.300 1.300a14 14 0 0 0 5.800 5.800l1.300-1.300a1.500 1.500 0 0 1 1.300-.4l2.900.5a1.500 1.500 0 0 1 1.300 1.500z"/>',
  file: '<path d="M6 5.500a2 2 0 0 1 2-2h5.500L18 8v10.500a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2z"/><path d="M13.500 3.500V8H18M12 17v-5.500M9.700 13.700l2.300-2.300 2.300 2.300"/>',
  lock: '<rect x="5" y="10.500" width="14" height="10" rx="2.800"/><path d="M8 10.500V8a4 4 0 0 1 8 0v2.500"/>',
  brush: '<path d="M12 3.500a8.500 8.500 0 1 0 0 17c1.500 0 2-1 1.500-2.200-.6-1.500.3-2.800 1.900-2.800h2.100a3 3 0 0 0 3-3c0-5-3.800-9-8.500-9z"/><circle cx="8" cy="11" r=".9"/><circle cx="11.500" cy="7.600" r=".9"/><circle cx="15.800" cy="9.200" r=".9"/>',
};

/** Окно выбора языка. Возвращает "ru" или "en". */
export function askLanguage() {
  return new Promise((resolve) => {
    const root = document.createElement("div");
    root.id = "lang-first"; root.className = "overlay";
    root.setAttribute("data-no-i18n", "");
    root.innerHTML = `<div class="tour-sheet"><div class="tour-scene" aria-hidden="true"><p><b>С</b><span>Созвон вечером?</span></p><p class="me"><span>Sure, calling you now</span></p><p class="ring"><i>${svg(ICONS.call, 20)}</i></p></div>
      <h2>SafeDrop</h2><p>Выбери язык · Choose your language</p>
      <div class="lang-list"><button data-lang="ru">Русский${svg(ICONS.chevron, 18)}</button><button data-lang="en">English${svg(ICONS.chevron, 18)}</button></div></div>`;
    root.querySelectorAll("button").forEach((b) => {
      b.onclick = () => { root.remove(); resolve(b.dataset.lang); };
    });
    document.body.appendChild(root);
  });
}

// page — экран по центру, остальное — подсказка у кнопки at; art — картинка в
// подсказке; lock — нажать кнопку по-настоящему нельзя; click — нажатие ведёт
// дальше; enter / leave — что сделать перед показом шага и после него,
// arg — с каким разделом настроек
const STEPS = [
  {
    page: "welcome",
    ru: ["Добро пожаловать в SafeDrop", ""],
    en: ["Welcome to SafeDrop", ""],
    features: [
      ["call", ["Звонки", "Голос, камера, показ экрана и видео вместе с друзьями."], ["Calls", "Voice, camera, screen sharing and watching videos together."]],
      ["file", ["Файлы любого размера", "Если связь оборвётся, передача продолжится с того же места."], ["Files of any size", "If the connection drops, the transfer picks up where it stopped."]],
      ["lock", ["Только для вас", "Сообщения, звонки и файлы зашифрованы."], ["Just between you", "Messages, calls and files are encrypted."]],
      ["brush", ["Выглядит как хочешь", "Темы, свой фон, цвета и звуки."], ["Looks the way you like", "Themes, your own background, colors and sounds."]],
    ],
  },
  {
    page: "nick",
    ru: ["Как тебя зовут?", "Ник и аватарку увидят друзья. Нажми на кружок, чтобы выбрать картинку."],
    en: ["What's your name?", "Friends will see your nickname and picture. Click the circle to choose one."],
  },
  {
    at: "#btn-add",
    ru: ["Добавь друга", "Нажми и впиши его адрес, если вы в одной сети или в Radmin VPN. Друзья с того же сервера SafeDrop появятся сами."],
    en: ["Add a friend", "Click and enter their address if you share a network or use Radmin VPN. Friends on the same SafeDrop server appear by themselves."],
  },
  {
    at: "#contact-list .contact", lock: true, enter: "addContact",
    ru: ["Твои контакты", "Это тестовый друг, после обучения он исчезнет. Нажатие открывает чат, зелёная точка значит «в сети», а рядом видно, во что человек играет. Карандаш меняет имя: его увидишь только ты."],
    en: ["Your contacts", "This is a test friend who disappears after the tour. A click opens the chat, a green dot means online, and next to it you can see what they're playing. The pencil changes the name, and only you see it."],
  },
  {
    at: "#composer", lock: true,
    ru: ["Пиши", "Enter отправляет сообщение, Ctrl+V вставляет картинку, а микрофон записывает голосовое."],
    en: ["Write", "Enter sends the message, Ctrl+V pastes a picture, and the microphone records a voice message."],
  },
  {
    at: "#btn-attach", lock: true, art: "file",
    ru: ["Отправь файл", "Нажми сюда или просто перетащи файл в окно."],
    en: ["Send a file", "Click here or just drag a file into the window."],
  },
  {
    at: "#messages", lock: true, art: "menu",
    ru: ["Правая кнопка мыши", "Ответить, переслать, поставить реакцию, скопировать или сохранить картинку: всё в меню сообщения."],
    en: ["Right-click", "Reply, forward, react, copy or save a picture: it's all in the message menu."],
  },
  {
    at: "#btn-call", lock: true, art: "call",
    ru: ["Позвони", "Кнопка звонит тому, чей чат открыт. Пропущенные и завершённые звонки остаются в чате."],
    en: ["Make a call", "The button calls the person whose chat is open. Missed and finished calls stay in the chat."],
  },
  {
    at: "#btn-group-add", art: "group",
    ru: ["Собери группу", "Общий чат и звонок на всех. Кто сейчас в звонке, видно над чатом. Добавить людей можно и потом, кнопкой вверху чата группы."],
    en: ["Create a group", "One chat and call for everyone. You can see who's in the call above the chat. Add people later with the button at the top of the group chat."],
  },
  {
    at: "#btn-details", click: true,
    ru: ["Открой настройки", "Нажми на шестерёнку. Сейчас настроим SafeDrop под тебя."],
    en: ["Open the settings", "Click the gear. Let's make SafeDrop yours."],
  },
  {
    at: "#presets", enter: "openTheme", arg: "",
    ru: ["Выбери тему", "Нажми на любую, и она сразу применится. Вернуть как было можно кнопкой «Сбросить тему»."],
    en: ["Pick a theme", "Click one and it applies right away. “Reset theme” brings the original back."],
  },
  {
    at: "#theme-window", enter: "openTheme", arg: "theme-window",
    ru: ["Поставь свой фон", "Цвет, градиент, картинка или видео. Попробуй: окно меняется сразу."],
    en: ["Set your background", "A color, a gradient, a picture or a video. Try it: the window changes right away."],
  },
  {
    at: "#theme-panels", enter: "openTheme", arg: "theme-panels",
    ru: ["Настрой панели", "Цвет, прозрачность, размытие и скругление углов. Уменьши «Плотность», и фон станет виднее."],
    en: ["Adjust the panels", "Color, transparency, blur and rounded corners. Lower the opacity to see more of the background."],
  },
  {
    at: "#theme-messages", enter: "openTheme", arg: "theme-messages",
    ru: ["Раскрась чат", "Здесь цвет своих и чужих сообщений. Шрифт, кнопки и акцент меняются в соседних разделах."],
    en: ["Color your chat", "Colors for your messages and everyone else's. Font, buttons and accent are in the sections nearby."],
  },
  {
    at: "#theme-call", enter: "openTheme", arg: "theme-call",
    ru: ["Экран звонка", "Размер аватарок, имена, цвет кольца, когда человек говорит, и фон."],
    en: ["Call screen", "Avatar size, names, the ring color when someone speaks, and the background."],
  },
  {
    at: "#btn-theme-save", lock: true, enter: "openTheme", arg: "",
    ru: ["Не забудь сохранить", "Свои цвета останутся после перезапуска, только если нажать «Сохранить». «Экспорт» делает файл с темой для друга."],
    en: ["Remember to save", "Your own colors survive a restart only after you click “Save”. “Export” makes a theme file for a friend."],
  },
  {
    at: "#incoming-ring-name", lock: true, enter: "openSettings", arg: "sec-notif",
    ru: ["Свои звуки", "Поставь свой рингтон, гудок и звуки сообщений, файлов и звонков."],
    en: ["Your own sounds", "Choose your ringtone, ringback tone and sounds for messages, files and calls."],
  },
  {
    at: "#srv-addr", lock: true, enter: "openSettings", arg: "sec-server", leave: "closeSettings",
    ru: ["Если вы в разных сетях", "Впишите все один и тот же сервер SafeDrop и его пароль. Без сервера программа соединяет вас напрямую."],
    en: ["On different networks?", "Everyone enters the same SafeDrop server and its password. Without a server you connect directly."],
  },
  {
    page: "done",
    ru: ["Всё готово", "Пройти обучение ещё раз можно в «Настройки → Язык»."],
    en: ["You're all set", "You can take this tour again in “Settings → Language”."],
  },
];
const TIPS = STEPS.filter((s) => !s.page).length;

// маленькие движущиеся картинки в подсказках
function artHTML(kind, say) {
  const face = (letter, cls = "") => `<b class="${cls}">${letter}</b>`;
  switch (kind) {
    case "file": return `<u></u><i class="doc">${svg(ICONS.file, 26)}</i><u></u>`;
    case "menu": return `<em></em><div class="pop"><span>${say("Ответить", "Reply")}</span><span>${say("Переслать", "Forward")}</span><span>${say("Сохранить", "Save")}</span></div>`;
    case "call": return face(say("Т", "Y"), "talk") + face(say("Д", "F"), "talk later");
    case "group": return face(say("С", "A")) + face(say("М", "M")) + face(say("Д", "K")) + face("+", "join");
    default: return "";
  }
}

let active = false;

/**
 * Показать обучение. ctx: lang, nick, avatar, saveNick(text), pickAvatar() → картинка
 * или "", actions { openSettings(id), openTheme(id), closeSettings, addContact }. Промис завершается, когда дошли до конца или пропустили.
 */
export function runTour(ctx) {
  if (active) return Promise.resolve();
  active = true;
  const say = (ru, en) => (ctx.lang === "ru" ? ru : en);
  return new Promise((resolve) => {
    const root = document.createElement("div");
    root.id = "tour"; root.setAttribute("data-no-i18n", "");
    root.innerHTML = `<i class="tour-shade"></i><i class="tour-shade"></i><i class="tour-shade"></i><i class="tour-shade"></i><i class="tour-ring"></i><div class="tour-card" role="dialog"></div>`;
    document.body.appendChild(root);
    const shades = [...root.querySelectorAll(".tour-shade")], ring = root.querySelector(".tour-ring");
    const card = root.querySelector(".tour-card");
    let at = 0, moving = false, typed = ctx.nick || "";

    const target = () => {
      const el = STEPS[at].at && document.querySelector(STEPS[at].at);
      const r = el?.getBoundingClientRect();
      return r && r.width > 0 && r.height > 0 ? r : null;
    };
    const box = (el, x, y, w, h) => {
      el.style.left = x + "px"; el.style.top = y + "px";
      el.style.width = Math.max(0, w) + "px"; el.style.height = Math.max(0, h) + "px";
    };
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    function place() {
      const W = innerWidth, H = innerHeight, r = target();
      const cw = card.offsetWidth, ch = card.offsetHeight;
      root.classList.toggle("plain", !r);
      if (!r) {
        box(shades[0], 0, 0, W, H);
        for (const s of shades.slice(1)) box(s, 0, 0, 0, 0);
        card.dataset.side = "";
        card.style.left = (W - cw) / 2 + "px"; card.style.top = Math.max(12, (H - ch) / 2) + "px";
        return;
      }
      const pad = 6;
      const x1 = Math.max(3, r.left - pad), y1 = Math.max(3, r.top - pad);
      const x2 = Math.min(W - 3, r.right + pad), y2 = Math.min(H - 3, r.bottom + pad);
      box(shades[0], 0, 0, W, y1); box(shades[1], 0, y2, W, H - y2);
      box(shades[2], 0, y1, x1, y2 - y1); box(shades[3], x2, y1, W - x2, y2 - y1);
      box(ring, x1, y1, x2 - x1, y2 - y1);
      // подсказка там, где есть место; у высоких панелей — сначала сбоку
      const gap = 18, m = 12;
      const fits = { bottom: y2 + gap + ch + m <= H, top: y1 - gap - ch >= m, left: x1 - gap - cw >= m, right: x2 + gap + cw + m <= W };
      const order = y2 - y1 > 200 ? ["left", "right", "bottom", "top"] : ["bottom", "top", "left", "right"];
      const side = order.find((k) => fits[k]) || "";
      const cx = (x1 + x2) / 2, cy = (y1 + y2) / 2;
      let x = clamp(cx - cw / 2, m, W - cw - m), y = clamp(cy - ch / 2, m, H - ch - m);
      if (side === "bottom") y = y2 + gap;
      if (side === "top") y = y1 - gap - ch;
      if (side === "left") x = x1 - gap - cw;
      if (side === "right") x = x2 + gap;
      card.dataset.side = side;
      card.style.setProperty("--arrow", (side === "left" || side === "right" ? clamp(cy - y, 28, ch - 28) : clamp(cx - x, 28, cw - 28)) + "px");
      card.style.left = x + "px"; card.style.top = y + "px";
    }

    const letter = () => (typed.trim()[0] || "?").toUpperCase();
    function pageHTML(s, title, text) {
      const next = (label) => `<button class="tour-go">${label}</button>`;
      if (s.page === "welcome") {
        const rows = s.features.map(([icon, ru, en]) => {
          const [name, about] = say(ru, en);
          return `<li>${svg(ICONS[icon], 34)}<div><b>${name}</b><span>${about}</span></div></li>`;
        }).join("");
        return `<img class="tour-logo" src="logo.png" alt="" width="76" height="76" /><h2>${title}</h2><ul>${rows}</ul>${next(say("Продолжить", "Continue"))}<button class="tour-skip">${say("Пропустить обучение", "Skip the tour")}</button>`;
      }
      if (s.page === "nick") {
        return `<button class="ava-pick" title="${say("Выбрать аватарку", "Choose a picture")}"><span class="ava-face"></span><i class="ava-cam">${svg(ICONS.camera, 18)}</i></button><h2>${title}</h2><p>${text}</p><input class="tour-nick" maxlength="32" spellcheck="false" placeholder="${say("Ник", "Nickname")}" />${next(say("Продолжить", "Continue"))}<button class="tour-back">${say("Назад", "Back")}</button>`;
      }
      return `<svg class="tour-check" viewBox="0 0 80 80" width="84" height="84" aria-hidden="true"><circle cx="40" cy="40" r="36"/><path d="M25 41.500l10.500 10.500L56 30.500"/></svg><h2>${title}</h2><p>${text}</p>${next(say("Начать", "Get started"))}`;
    }
    function tipHTML(s, title, text) {
      const n = STEPS.slice(0, at + 1).filter((x) => !x.page).length;
      const stop = say("Закончить обучение", "End the tour");
      return `<button class="tour-skip" title="${stop}" aria-label="${stop}">${svg(ICONS.close, 18)}</button>`
        + (s.art ? `<div class="tour-art ${s.art}" aria-hidden="true">${artHTML(s.art, say)}</div>` : "")
        + `<h3>${title}</h3><p>${text}</p><div class="tour-foot"><span>${n} ${say("из", "of")} ${TIPS}</span><button class="tour-back">${say("Назад", "Back")}</button><button class="tour-go">${say("Далее", "Next")}</button></div>`;
    }
    function show() {
      const s = STEPS[at], [title, text] = say(s.ru, s.en), wasPage = card.classList.contains("tour-sheet");
      if (s.enter) ctx.actions[s.enter]?.(s.arg);
      card.className = "tour-card" + (s.page ? ` tour-sheet ${s.page}` : "");
      card.innerHTML = s.page ? pageHTML(s, title, text) : tipHTML(s, title, text);
      ring.classList.toggle("lock", !!s.lock);
      card.querySelector(".tour-go").onclick = () => go(1);
      const back = card.querySelector(".tour-back"), skip = card.querySelector(".tour-skip"), nick = card.querySelector(".tour-nick");
      if (back) back.onclick = () => go(-1);
      if (skip) skip.onclick = finish;
      if (nick) {
        const face = card.querySelector(".ava-face");
        const draw = () => {
          if (!ctx.avatar) { face.textContent = letter(); return; }
          const img = new Image(); img.src = ctx.avatar; img.alt = ""; face.replaceChildren(img);
        };
        nick.value = typed; draw();
        nick.oninput = () => { typed = nick.value; if (!ctx.avatar) draw(); };
        card.querySelector(".ava-pick").onclick = async () => {
          const picked = await ctx.pickAvatar();
          if (picked) { ctx.avatar = picked; draw(); face.animate([{ transform: "scale(.7)", opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 420, easing: "cubic-bezier(.2,.8,.2,1)" }); }
          nick.focus();
        };
        nick.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); go(1); } };
      }
      if (s.at) document.querySelector(s.at)?.scrollIntoView?.({ block: "nearest" });
      // экран и первая подсказка появляются на своём месте, дальше подсказка переезжает
      const jump = !!s.page || wasPage || !card.style.left;
      card.classList.toggle("jump", jump); ring.classList.toggle("jump", jump);
      place();
      if (jump) { void card.offsetWidth; card.classList.remove("jump"); ring.classList.remove("jump"); }
      if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
        const how = { duration: s.page ? 480 : 300, easing: "cubic-bezier(.2,.8,.2,1)" };
        if (jump) card.animate([{ opacity: 0, transform: s.page ? "translateY(14px) scale(.98)" : "scale(.94)" }, { opacity: 1, transform: "none" }], how);
        else for (const el of card.children) el.animate([{ opacity: 0 }, { opacity: 1 }], how);
      }
      (nick || card.querySelector(".tour-go")).focus({ preventScroll: true });
    }
    function finish() {
      clearInterval(timer);
      removeEventListener("resize", place);
      document.removeEventListener("click", onClick, true);
      document.removeEventListener("keydown", onKey, true);
      ctx.actions.closeSettings?.();
      root.remove(); active = false; resolve();
    }
    async function go(step) {
      if (moving) return;
      moving = true;
      try {
        const s = STEPS[at], name = typed.trim();
        if (s.page === "nick" && name && name !== ctx.nick) { ctx.nick = name; await ctx.saveNick(name); }
        if (step > 0 && s.leave) ctx.actions[s.leave]?.();
        if (step < 0 && s.enter) ctx.actions.closeSettings?.();
        at += step;
        if (at >= STEPS.length) finish(); else show();
      } finally { moving = false; }
    }
    // подсвеченную кнопку нажали по-настоящему
    function onClick(e) {
      const s = STEPS[at];
      if (s.click && e.target.closest?.(s.at)) setTimeout(() => go(1), 60);
    }
    function onKey(e) {
      // Tab не уводит за подсказку, к кнопкам под затемнением
      if (e.key === "Tab" && !document.querySelector(".overlay:not(.hidden)") && (STEPS[at].lock || STEPS[at].page)) {
        const all = [...card.querySelectorAll("button, input")], i = all.indexOf(document.activeElement);
        e.preventDefault(); all[(i + (e.shiftKey ? -1 : 1) + all.length) % all.length].focus();
        return;
      }
      if (e.key !== "Escape" || document.querySelector(".overlay:not(.hidden)")) return; // Esc — для окна поверх
      e.preventDefault(); e.stopPropagation(); finish();
    }
    document.addEventListener("click", onClick, true);
    document.addEventListener("keydown", onKey, true);
    addEventListener("resize", place);
    const timer = setInterval(place, 250); // контакты и настройки двигают кнопки
    show();
  });
}
