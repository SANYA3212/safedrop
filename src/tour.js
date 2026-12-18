// Обучение при первом запуске: выбор языка и подсказки поверх настоящих кнопок.
// Тексты сразу на двух языках (data-no-i18n: общий переводчик их не трогает).
// Подсвеченную кнопку можно нажать по-настоящему, всё вокруг затемнено.

const CHEVRON = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M9 5l7 7-7 7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

/** Окно выбора языка. Возвращает "ru" или "en". */
export function askLanguage() {
  return new Promise((resolve) => {
    const root = document.createElement("div");
    root.id = "lang-first"; root.className = "overlay";
    root.setAttribute("data-no-i18n", "");
    root.innerHTML = `<div class="modal"><img src="logo.png" alt="" width="64" height="64" />
      <h2>SafeDrop</h2><p class="muted">Choose your language<br />Выбери язык</p>
      <div class="lang-list"><button data-lang="en">English${CHEVRON}</button><button data-lang="ru">Русский${CHEVRON}</button></div></div>`;
    root.querySelectorAll("button").forEach((b) => {
      b.onclick = () => { root.remove(); resolve(b.dataset.lang); };
    });
    document.body.appendChild(root);
    root.querySelector(navigator.language?.startsWith("ru") ? '[data-lang="ru"]' : '[data-lang="en"]').focus();
  });
}

// at — что подсветить; lock — нажать по-настоящему нельзя; click — нажатие ведёт
// дальше; enter / leave — что сделать перед показом шага и после него,
// arg — с каким разделом настроек
const STEPS = [
  {
    ru: ["Привет! Это SafeDrop", "Здесь можно писать друзьям, звонить им, показывать экран и передавать файлы любого размера. Покажу, что где находится и как настроить программу под себя. Это займёт пару минут."],
    en: ["Hi! This is SafeDrop", "Chat with friends, call them, share your screen and send files of any size. I'll show you where everything is and how to make it yours. It takes a couple of minutes."],
  },
  {
    at: "#me-card", nick: true, lock: true,
    ru: ["Это ты", "Впиши ник, под которым тебя увидят друзья. Аватарку можно поставить в «Настройки → Профиль»."],
    en: ["This is you", "Enter the nickname your friends will see. You can add a picture in “Settings → Profile”."],
  },
  {
    at: "#btn-add",
    ru: ["Добавь друга", "Если вы в одной сети или в Radmin VPN, нажми сюда и впиши его адрес. Друзья, которые подключены к тому же серверу SafeDrop, появятся в списке сами."],
    en: ["Add a friend", "If you share a network or use Radmin VPN, click here and enter their address. Friends connected to the same SafeDrop server show up in the list by themselves."],
  },
  {
    at: "#contact-list", lock: true,
    ru: ["Твои контакты", "Нажми на друга, чтобы открыть чат с ним. Зелёная точка значит, что он в сети. Под именем видно, во что он играет."],
    en: ["Your contacts", "Click a friend to open the chat. A green dot means they are online. Under the name you can see what they are playing."],
  },
  {
    at: "#composer", lock: true,
    ru: ["Пиши и отправляй", "Enter отправляет сообщение. Картинку можно вставить через Ctrl+V. Кнопка с микрофоном записывает голосовое: нажми, чтобы начать, и ещё раз, чтобы закончить."],
    en: ["Write and send", "Press Enter to send a message. Paste a picture with Ctrl+V. The microphone button records a voice message: click to start, click again to stop."],
  },
  {
    at: "#btn-attach", lock: true,
    ru: ["Отправь файл", "Нажми сюда или просто перетащи файл в окно. Если связь оборвётся, передача продолжится с того же места."],
    en: ["Send a file", "Click here or just drag a file into the window. If the connection drops, the transfer continues from the same place."],
  },
  {
    at: "#messages", lock: true,
    ru: ["Правая кнопка мыши", "Нажми правой кнопкой на сообщение, чтобы ответить, переслать, поставить реакцию или удалить. На картинке там же есть «Копировать» и «Сохранить»."],
    en: ["Right-click a message", "Right-click a message to reply, forward, react or delete. For a picture, you can also copy or save it there."],
  },
  {
    at: "#btn-call", lock: true,
    ru: ["Позвони", "Эта кнопка звонит тому, чей чат открыт. В звонке можно включить камеру, показать экран и смотреть видео вместе. Пропущенные и завершённые звонки видны прямо в чате."],
    en: ["Make a call", "This button calls the person whose chat is open. During a call you can turn on the camera, share your screen and watch videos together. Missed and finished calls appear right in the chat."],
  },
  {
    at: "#btn-group-add",
    ru: ["Собери группу", "Здесь создаётся группа с общим чатом и звонком. Если звонок в группе уже идёт, над чатом видно, кто в нём, и есть кнопка «Присоединиться»."],
    en: ["Create a group", "Groups have a shared chat and calls. If a group call is already running, you can see who is in it above the chat and join with one click."],
  },
  {
    at: "#btn-details", click: true,
    ru: ["Открой настройки", "Нажми на шестерёнку. Там язык, профиль, звук, уведомления и оформление."],
    en: ["Open the settings", "Click the gear. Language, profile, sound, notifications and themes are all there."],
  },
  {
    at: "#presets", enter: "openTheme", arg: "",
    ru: ["Выбери тему", "Это «Внешний вид и темы». Внизу готовые темы: нажми на любую, и она сразу применится. Не понравится, выбери другую или нажми «Сбросить тему»."],
    en: ["Pick a theme", "This is “Appearance and themes”. Ready-made themes are at the bottom: click one and it applies right away. If you don't like it, pick another or reset the theme."],
  },
  {
    at: "#theme-window", enter: "openTheme", arg: "theme-window",
    ru: ["Фон окна", "Фоном может быть цвет, градиент, своя картинка или видео. Попробуй поменять: окно меняется сразу."],
    en: ["Window background", "Use a color, a gradient, or your own picture or video. Try changing it: the window updates right away."],
  },
  {
    at: "#theme-panels", enter: "openTheme", arg: "theme-panels",
    ru: ["Панели", "Здесь цвет панелей, прозрачность, размытие фона под ними и скругление углов. Чтобы фон был лучше виден, уменьши «Плотность»."],
    en: ["Panels", "Panel color, transparency, blur and rounded corners are here. Lower the opacity to see more of the background."],
  },
  {
    at: "#theme-messages", enter: "openTheme", arg: "theme-messages",
    ru: ["Сообщения, текст и кнопки", "Здесь цвет своих и чужих сообщений. Рядом такие же разделы: «Текст» со шрифтом, «Кнопки», «Акцент» и «Поля ввода»."],
    en: ["Messages, text and buttons", "Set colors for your messages and other people's. The sections next to it cover text and font, buttons, accent colors and input fields."],
  },
  {
    at: "#theme-call", enter: "openTheme", arg: "theme-call",
    ru: ["Экран звонка", "Размер аватарок и плиток, имена, цвет кольца, когда человек говорит, и фон звонка."],
    en: ["Call screen", "Avatar and tile size, names, the ring color when someone speaks, and the call background."],
  },
  {
    at: "#btn-theme-save", lock: true, enter: "openTheme", arg: "",
    ru: ["Сохрани оформление", "Если меняешь цвета сам, нажми «Сохранить», иначе после перезапуска они не останутся. «Экспорт» делает файл с темой, чтобы отправить другу, а «Импорт» загружает чужую."],
    en: ["Save your look", "After changing colors yourself, click “Save” or they won't survive a restart. “Export” makes a theme file you can send to a friend, and “Import” loads one."],
  },
  {
    at: "#incoming-ring-name", lock: true, enter: "openSettings", arg: "sec-notif",
    ru: ["Свои звуки", "Здесь можно поставить свой рингтон, гудок и звуки сообщений, файлов, входа и выхода из звонка."],
    en: ["Your own sounds", "Set your own ringtone, ringback tone and sounds for messages, files, and people joining or leaving a call."],
  },
  {
    at: "#srv-addr", lock: true, enter: "openSettings", arg: "sec-server", leave: "closeSettings",
    ru: ["Связь через сервер", "Если вы с друзьями не в одной сети, впишите здесь один и тот же сервер SafeDrop: его адрес и пароль. Без сервера всё работает напрямую."],
    en: ["Connecting through a server", "If you and your friends are not on the same network, all of you can enter the same SafeDrop server here: its address and password. Without a server everything works directly."],
  },
  {
    ru: ["Готово!", "Теперь ты знаешь главное. Пройти обучение ещё раз можно в «Настройки → Язык»."],
    en: ["All set!", "Now you know the basics. You can take this tour again in “Settings → Language”."],
  },
];

let active = false;

/**
 * Показать обучение. ctx: lang, nick, saveNick(text), actions { openSettings(id),
 * openTheme(id), closeSettings }. Промис завершается, когда дошли до конца или пропустили.
 */
export function runTour(ctx) {
  if (active) return Promise.resolve();
  active = true;
  const say = (ru, en) => (ctx.lang === "ru" ? ru : en);
  return new Promise((resolve) => {
    const root = document.createElement("div");
    root.id = "tour"; root.setAttribute("data-no-i18n", "");
    root.innerHTML = `<i class="tour-shade"></i><i class="tour-shade"></i><i class="tour-shade"></i><i class="tour-shade"></i><i class="tour-ring"></i>
      <div class="tour-card" role="dialog" aria-live="polite"><div class="tour-bar"><i></i></div><h3></h3><p></p><input class="tour-nick hidden" maxlength="32" />
      <div class="tour-foot"><span class="tour-count"></span><button class="tour-skip">${say("Пропустить", "Skip")}</button><button class="tour-back">${say("Назад", "Back")}</button><button class="tour-next primary"></button></div></div>`;
    document.body.appendChild(root);
    const shades = [...root.querySelectorAll(".tour-shade")], ring = root.querySelector(".tour-ring");
    const card = root.querySelector(".tour-card"), nick = root.querySelector(".tour-nick");
    const next = root.querySelector(".tour-next"), back = root.querySelector(".tour-back");
    nick.placeholder = say("Мой ник", "My nickname");
    nick.value = ctx.nick || "";
    let at = 0, moving = false;

    const target = () => {
      const el = STEPS[at].at && document.querySelector(STEPS[at].at);
      const r = el?.getBoundingClientRect();
      return r && r.width > 0 && r.height > 0 ? r : null;
    };
    const box = (el, x, y, w, h) => {
      el.style.left = x + "px"; el.style.top = y + "px";
      el.style.width = Math.max(0, w) + "px"; el.style.height = Math.max(0, h) + "px";
    };
    function place() {
      const W = innerWidth, H = innerHeight, r = target();
      ring.classList.toggle("hidden", !r);
      root.classList.toggle("plain", !r);
      if (!r) {
        box(shades[0], 0, 0, W, H);
        for (const s of shades.slice(1)) box(s, 0, 0, 0, 0);
        card.style.left = (W - card.offsetWidth) / 2 + "px";
        card.style.top = (H - card.offsetHeight) / 2 + "px";
        return;
      }
      const pad = 6;
      const x1 = Math.max(0, r.left - pad), y1 = Math.max(0, r.top - pad);
      const x2 = Math.min(W, r.right + pad), y2 = Math.min(H, r.bottom + pad);
      box(shades[0], 0, 0, W, y1); box(shades[1], 0, y2, W, H - y2);
      box(shades[2], 0, y1, x1, y2 - y1); box(shades[3], x2, y1, W - x2, y2 - y1);
      box(ring, x1, y1, x2 - x1, y2 - y1);
      // карточка — там, где есть место: под целью, над ней, сбоку, иначе внутри
      const cw = card.offsetWidth, ch = card.offsetHeight, gap = 14;
      let x = x1 + (x2 - x1 - cw) / 2, y;
      if (y2 + gap + ch < H) y = y2 + gap;
      else if (y1 - gap - ch > 0) y = y1 - gap - ch;
      else {
        y = y1 + (y2 - y1 - ch) / 2;
        if (x2 + gap + cw < W) x = x2 + gap; else if (x1 - gap - cw > 0) x = x1 - gap - cw;
      }
      card.style.left = Math.max(12, Math.min(W - cw - 12, x)) + "px";
      card.style.top = Math.max(12, Math.min(H - ch - 12, y)) + "px";
    }
    function show() {
      const s = STEPS[at], [title, text] = say(s.ru, s.en);
      if (s.enter) ctx.actions[s.enter]?.(s.arg);
      card.querySelector("h3").textContent = title;
      card.querySelector("p").textContent = text;
      root.querySelector(".tour-count").textContent = `${at + 1} / ${STEPS.length}`;
      root.querySelector(".tour-bar i").style.transform = `scaleX(${(at + 1) / STEPS.length})`;
      nick.classList.toggle("hidden", !s.nick);
      back.classList.toggle("hidden", at === 0);
      root.querySelector(".tour-skip").classList.toggle("hidden", at === STEPS.length - 1);
      next.textContent = at === 0 ? say("Начать", "Start") : at === STEPS.length - 1 ? say("Готово", "Done") : say("Дальше", "Next");
      ring.classList.toggle("lock", !!s.lock);
      if (s.at) document.querySelector(s.at)?.scrollIntoView?.({ block: "nearest" });
      place();
      (s.nick ? nick : next).focus();
    }
    function finish() {
      clearInterval(timer);
      removeEventListener("resize", place);
      document.removeEventListener("click", onClick, true);
      ctx.actions.closeSettings?.();
      root.remove(); active = false; resolve();
    }
    async function go(step) {
      if (moving) return;
      moving = true;
      try {
        const s = STEPS[at], name = nick.value.trim();
        if (s.nick && name && name !== ctx.nick) { ctx.nick = name; await ctx.saveNick(name); }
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
    next.onclick = () => go(1);
    back.onclick = () => go(-1);
    root.querySelector(".tour-skip").onclick = finish;
    nick.onkeydown = (e) => { if (e.key === "Enter") { e.preventDefault(); go(1); } };
    document.addEventListener("click", onClick, true);
    addEventListener("resize", place);
    const timer = setInterval(place, 250); // контакты и настройки двигают кнопки
    show();
  });
}
