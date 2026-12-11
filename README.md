<div align="center">

<img src="src/logo.png" alt="SafeDrop" width="96" />

# SafeDrop

Files, chat and calls straight from one Windows PC to another.<br>
No account, no cloud.

[![Latest release](https://img.shields.io/github/v/release/SANYA3212/safedrop?label=release&color=5b8cff)](https://github.com/SANYA3212/safedrop/releases/latest)
![Windows 10/11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4)
![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8db)
![Rust](https://img.shields.io/badge/Rust-stable-dea584)
[![License: MIT + Commons Clause](https://img.shields.io/badge/license-MIT%20%2B%20Commons%20Clause-9b59ff)](LICENSE)

[Download](https://github.com/SANYA3212/safedrop/releases/latest) · [Changelog](CHANGELOG.md) · [Русский](#safedrop-по-русски)

<img src="docs/screenshots/main.png" alt="SafeDrop main window" width="860" />

</div>

## What it is

SafeDrop connects your computer to your friends' computers directly. You can send files of any size, chat, send voice messages, call, share your screen and watch YouTube together. Nothing goes through someone else's servers and nobody needs to sign up.

It works when the computers can reach each other: on the same home network or over [Radmin VPN](https://www.radmin-vpn.com/). If your friends are on different networks, one of you can run a small SafeDrop server and everyone connects through it.

The interface is in English or Russian. You can switch it in Settings, it's the first item there.

## Installing

1. Download `SafeDrop_<version>_x64-setup.exe` from [Releases](https://github.com/SANYA3212/safedrop/releases/latest) and run it.
2. SafeDrop needs WebView2. Windows 10 and 11 almost always have it. If the window stays blank, install it from [Microsoft](https://developer.microsoft.com/microsoft-edge/webview2/).
3. On first start Windows may ask whether SafeDrop can use the network. Allow it.

You only install once. When a new version comes out, a green button shows up in the bottom left corner. Click it and SafeDrop downloads the update, checks its signature and restarts. Your contacts, chats and settings are kept.

## Connecting with friends

**Same network or Radmin VPN.** Start SafeDrop on both computers. After a few seconds your friend appears in Contacts by themselves. If they don't, press **+** next to Contacts and enter their IP address (Radmin addresses start with 26).

For direct connections Windows has to let SafeDrop through the firewall. The easiest way is the button in **Settings → Network → Diagnostics**. If you prefer to do it by hand, open TCP 47831 (files) and TCP 47832 (chat and calls).

**Through your own server.** If your friends aren't on your network, someone sets up SafeDrop Server on a Linux machine with a public IP. The steps are in [docs/server.md](docs/server.md). Then everyone enters the server address and password in **Settings → Server**. While the server is connected, everything goes through it. If it goes down, SafeDrop switches back to direct connections on its own. The server passes encrypted data along and can't read it.

## How to use it

- Click a contact to open the chat. To send a file, click the paperclip or just drag the file onto the window. Received files go to `Downloads\LoadDrop`.
- Hold the microphone button next to the message box to record a voice message.
- Press **Call** in the chat header to call. During a call you can turn on the camera, share your screen with sound, open the chat next to the call, watch a YouTube video together or browse a site together.
- To make a group, press the button next to Groups. Anyone in the group can start a call, and the others can join it later with **Join call**.
- In Explorer you can right-click a file and choose **Send to SafeDrop**.
- Settings open from the gear in the top bar.

## What it can do

**Files.** Any size, whole folders, resume after a dropped connection, a checksum on every file. Files from trusted contacts can be accepted automatically up to a size you choose.

**Chat.** Direct and group chats, pictures, videos, voice messages, replies, edits, reactions, forwarding, pinned messages, search, read receipts. If someone is offline, the message waits and reaches them when they're back.

**Calls.** One on one and in groups, camera, screen sharing with sound, picture in picture. Noise suppression (RNNoise), separate volume for each person, push to talk.

**Watching together.** A YouTube player inside the call that stays in sync for everyone. Anyone can pause, seek or change the video. There's also a shared browser for any other site.

**Looks.** Background color, gradient, picture or video, panel transparency, accent color, corner radius, font and your own CSS. Themes can be exported and imported.

<table>
<tr><td><img src="docs/screenshots/call.png" alt="Call" /></td><td><img src="docs/screenshots/call-chat.png" alt="Call with the chat next to it" /></td></tr>
<tr><td><img src="docs/screenshots/settings.png" alt="Settings" /></td><td><img src="docs/screenshots/appearance.png" alt="Appearance" /></td></tr>
</table>

## Privacy and security

Messages and files are encrypted with TLS 1.3, calls with WebRTC (DTLS-SRTP). Each computer has its own key. SafeDrop remembers your friend's key the first time you connect and refuses to connect if it changes later, so nobody can pretend to be them. You can compare a short safety code with your friend in their contact card.

Updates are signed. SafeDrop won't install an update without a valid signature, no matter where the file came from.

Everything is stored on your own computer in `%APPDATA%\safedrop`. The **Full app reset** button in **Settings → System** deletes it.

## Building from source

You need [Rust](https://rustup.rs/), the Tauri CLI (`cargo install tauri-cli`) and WebView2. `start.bat` runs the app in development mode, `build-release.bat` builds the installer into `update\`.

To look at the interface without building anything, run `python -m http.server 8799` in the repository folder and open `http://127.0.0.1:8799/src/index.html`. The network doesn't work there, it's only the interface.

The core is written in Rust (`src-tauri/`), the interface is plain HTML, CSS and JavaScript (`src/`), the server is in `server/`.

## License

[MIT with the Commons Clause](LICENSE). You can use, change and share the code, including in your own projects, but you can't sell SafeDrop or something whose value is mainly SafeDrop. RNNoise is under BSD, the icons (System UI Line Icons by CoreyGinnivan) are public domain.

<br>

---

<div align="center">

# SafeDrop по-русски

</div>

## Что это

SafeDrop соединяет твой компьютер с компьютерами друзей напрямую. Можно отправлять файлы любого размера, переписываться, записывать голосовые, звонить, показывать экран и вместе смотреть YouTube. Ничего не идёт через чужие серверы, регистрироваться не нужно.

Работает, когда компьютеры видят друг друга: в одной домашней сети или через [Radmin VPN](https://www.radmin-vpn.com/ru/). Если друзья в разных сетях, кто-то из вас может поднять небольшой сервер SafeDrop, и все подключатся через него.

Интерфейс на английском или русском. Язык меняется в настройках, это первый пункт.

## Установка

1. Скачай `SafeDrop_<версия>_x64-setup.exe` со страницы [Releases](https://github.com/SANYA3212/safedrop/releases/latest) и запусти.
2. SafeDrop нужен WebView2. В Windows 10 и 11 он почти всегда уже есть. Если окно осталось пустым, поставь его с сайта [Microsoft](https://developer.microsoft.com/microsoft-edge/webview2/).
3. При первом запуске Windows может спросить, можно ли SafeDrop пользоваться сетью. Разреши.

Ставить нужно один раз. Когда выйдет новая версия, внизу слева появится зелёная кнопка. Нажми её, и SafeDrop сам скачает обновление, проверит подпись и перезапустится. Контакты, переписка и настройки сохранятся.

## Как подключиться к друзьям

**Одна сеть или Radmin VPN.** Запусти SafeDrop на обоих компьютерах. Через несколько секунд друг сам появится в контактах. Если не появился, нажми **+** рядом с «Контакты» и введи его IP (у Radmin адреса начинаются с 26).

Для прямой связи Windows должна пропускать SafeDrop через брандмауэр. Проще всего нажать кнопку в **Настройки → Сеть → Диагностика**. Вручную нужно открыть TCP 47831 (файлы) и TCP 47832 (чат и звонки).

**Через свой сервер.** Если друзья не в твоей сети, кто-то ставит SafeDrop Server на Linux с белым IP. Как это сделать, написано в [docs/server.md](docs/server.md). Потом все вписывают адрес и пароль сервера в **Настройки → Сервер**. Пока сервер на связи, всё идёт через него. Если он отвалится, SafeDrop сам вернётся к прямой связи. Сервер пересылает зашифрованные данные и прочитать их не может.

## Как пользоваться

- Нажми на контакт, откроется чат. Чтобы отправить файл, нажми скрепку или просто перетащи файл в окно. Полученные файлы лежат в `Загрузки\LoadDrop`.
- Голосовое: зажми кнопку микрофона рядом с полем ввода.
- Позвонить: кнопка **Позвонить** в шапке чата. В звонке можно включить камеру, показать экран со звуком, открыть чат рядом со звонком, смотреть YouTube вместе или листать сайт вместе.
- Группа создаётся кнопкой рядом с «Группы». Звонок в группе может начать любой, остальные заходят позже кнопкой **Войти в звонок**.
- В Проводнике можно нажать на файл правой кнопкой и выбрать **Отправить в SafeDrop**.
- Настройки открываются шестерёнкой в верхней панели.

## Что умеет

**Файлы.** Любого размера, папки целиком, докачка после обрыва, проверка контрольной суммы. От доверенных контактов файлы можно принимать автоматически, до размера, который ты укажешь.

**Чат.** Личные и групповые чаты, картинки, видео, голосовые, ответы, правка, реакции, пересылка, закреплённые сообщения, поиск, отметки о прочтении. Если человек не в сети, сообщение дождётся его и придёт, когда он появится.

**Звонки.** Вдвоём и группой, камера, показ экрана со звуком, мини-окно. Шумодав RNNoise, громкость для каждого отдельно, push-to-talk.

**Смотреть вместе.** Плеер YouTube прямо в звонке, у всех синхронно. Ставить на паузу, перематывать и менять видео может любой. Для остальных сайтов есть общий браузер.

**Оформление.** Фон цветом, градиентом, картинкой или видео, прозрачность панелей, цвет акцента, скругления, шрифт и свой CSS. Темы можно сохранять и загружать.

## Безопасность

Сообщения и файлы шифруются TLS 1.3, звонки шифрует WebRTC (DTLS-SRTP). У каждого компьютера свой ключ. SafeDrop запоминает ключ друга при первом подключении и не соединится, если ключ потом сменится, поэтому выдать себя за друга не получится. Короткий код безопасности можно сверить с другом в его карточке.

Обновления подписаны. Без верной подписи SafeDrop обновление не поставит, откуда бы ни пришёл файл.

Всё хранится у тебя на компьютере в `%APPDATA%\safedrop`. Кнопка **Полный сброс программы** в **Настройки → Система** всё это удаляет.

## Сборка из исходников

Нужны [Rust](https://rustup.rs/), Tauri CLI (`cargo install tauri-cli`) и WebView2. `start.bat` запускает приложение в режиме разработки, `build-release.bat` собирает установщик в `update\`.

Посмотреть интерфейс без сборки: запусти в папке репозитория `python -m http.server 8799` и открой `http://127.0.0.1:8799/src/index.html`. Сеть там не работает, только интерфейс.

Ядро написано на Rust (`src-tauri/`), интерфейс на обычных HTML, CSS и JavaScript (`src/`), сервер лежит в `server/`.

## Лицензия

[MIT с Commons Clause](LICENSE). Код можно использовать, менять и распространять, в том числе в своих проектах, но продавать SafeDrop или то, что в основном и есть SafeDrop, нельзя. RNNoise под лицензией BSD, иконки (System UI Line Icons от CoreyGinnivan) в общественном достоянии.
