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
- Click the microphone button next to the message box to record a voice message.
- Press **Call** in the chat header to call. During a call you can turn on the camera, share your screen with sound, open the chat next to the call, watch a YouTube video together or browse a site together.
- To make a group, press the button next to Groups. Anyone in the group can start a call, and the others can join it later with **Join call**.
- In Explorer you can right-click a file and choose **Send to SafeDrop**.
- Settings open from the gear in the top bar.

## What it can do

SafeDrop is a free peer-to-peer file transfer, chat and calling app for Windows. Here is everything it does.

### Files

- Send files of any size, several at once, or a whole folder (it arrives as a ZIP).
- Drag and drop, the paperclip button, or **Send to SafeDrop** in the Explorer right-click menu.
- A broken transfer continues from where it stopped.
- Every file is checked with SHA-256 after it arrives.
- The receiver is asked first. Files from trusted contacts can be accepted automatically, up to a size you set.
- You choose the folder for received files. There is a list of transfers with speed and progress.

### Chat

- Direct and group chats.
- Pictures (up to 10 in one message), videos and audio files that play right in the chat.
- Voice messages up to two minutes. You can listen before sending and play them at 1.5x or 2x.
- Replies, editing, forwarding, emoji reactions.
- Delete a message only for yourself or for everyone.
- Pin up to 5 messages in a chat.
- Search in one chat or in all of them.
- Delivered and read marks, "typing" status. Read marks and typing can be turned off.
- YouTube links open in a small player inside the chat.
- If someone is offline, the message waits and is delivered when they come back.

### Groups

- Create a group, give it a name and a picture, add and remove people.
- Group calls. Everyone in the group sees that a call is on and can join it later.

### Calls and screen sharing

- Voice and video calls, one on one and in groups.
- Screen sharing with sound in 720p, 1080p or 1080p at 60 fps. Several people can share at the same time.
- Picture in picture, full screen, and a chat panel next to the call.
- Noise suppression with RNNoise, which runs on your computer, or the one built into WebRTC. Echo cancellation and automatic volume.
- Separate volume and mute for each person.
- Push to talk with any key you like.
- Microphone, speaker and camera selection, microphone test.
- Call history with missed calls.
- Your own ringtone and other call sounds.

### Watching and browsing together

- Watch YouTube in sync during a call. Anyone can pause, seek or change the video.
- A shared playlist, repeat, a mini player and background playback.
- Chat on top of the video. The video gets quieter while someone is talking.
- A shared browser for other sites: pages, scrolling and video playback stay in sync, and you see each other's cursors.

### Contacts and connection

- Finds friends on the local network and in Radmin VPN, or you add them by IP address.
- Works directly between computers or through your own SafeDrop Server on Linux. It switches between the two by itself.
- Your own nickname and picture. You can also rename a contact just for yourself.
- See what game your friends are playing and for how long. Only trusted contacts see yours, and you can turn it off.
- One account on the computer and an Android phone. The phone is connected with a QR code. The phone app is a beta and lives in the [`android-beta`](https://github.com/SANYA3212/safedrop/tree/android-beta) branch.
- Network diagnostics and a button that opens the firewall ports.

### Security

- TLS 1.3 for messages and files, DTLS-SRTP for calls.
- Each device has its own key, and SafeDrop remembers the keys of your friends.
- A safety code you can compare with a friend.
- Signed updates.
- No account, no phone number, no email.

### Looks and system

- Background with a color, gradient, picture or video. Panel transparency and blur, colors, corner radius, fonts, your own CSS.
- Export and import of themes.
- Separate settings for how the call screen looks.
- English and Russian interface.
- Windows notifications, start with Windows, minimize to tray.
- Updates from GitHub in one click. You can also send the new installer to friends through SafeDrop.

<table>
<tr><td><img src="docs/screenshots/call.png" alt="Call" /></td><td><img src="docs/screenshots/call-chat.png" alt="Call with the chat next to it" /></td></tr>
<tr><td><img src="docs/screenshots/settings.png" alt="Settings" /></td><td><img src="docs/screenshots/appearance.png" alt="Appearance" /></td></tr>
</table>

## Privacy and security

Messages and files are encrypted with TLS 1.3, calls with WebRTC (DTLS-SRTP). Each computer has its own key. SafeDrop remembers your friend's key the first time you connect and refuses to connect if it changes later, so nobody can pretend to be them. You can compare a short safety code with your friend in their contact card.

Updates are signed. SafeDrop won't install an update without a valid signature, no matter where the file came from.

Everything is stored on your own computer in `%APPDATA%\safedrop`. Chats, contacts, settings and the key are encrypted, and only your Windows account can open them. Received files in LoadDrop are not encrypted. The **Full app reset** button in **Settings → System** deletes it.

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
- Голосовое: нажми кнопку микрофона рядом с полем ввода.
- Позвонить: кнопка **Позвонить** в шапке чата. В звонке можно включить камеру, показать экран со звуком, открыть чат рядом со звонком, смотреть YouTube вместе или листать сайт вместе.
- Группа создаётся кнопкой рядом с «Группы». Звонок в группе может начать любой, остальные заходят позже кнопкой **Войти в звонок**.
- В Проводнике можно нажать на файл правой кнопкой и выбрать **Отправить в SafeDrop**.
- Настройки открываются шестерёнкой в верхней панели.

## Что умеет

SafeDrop это бесплатная программа для Windows: передача файлов напрямую между компьютерами, чат и звонки. Вот всё, что в ней есть.

### Файлы

- Отправка файлов любого размера, нескольких сразу или целой папки (она приходит архивом ZIP).
- Перетаскивание в окно, кнопка со скрепкой или пункт **Отправить в SafeDrop** в меню Проводника по правой кнопке.
- Если связь оборвалась, передача продолжится с того же места.
- Каждый полученный файл проверяется по SHA-256.
- Получателя сначала спрашивают. От доверенных контактов файлы можно принимать автоматически, до размера, который ты укажешь.
- Папку для полученных файлов выбираешь сам. Есть список передач со скоростью и прогрессом.

### Чат

- Личные и групповые чаты.
- Картинки (до 10 в одном сообщении), видео и аудиофайлы, которые играют прямо в чате.
- Голосовые до двух минут. Перед отправкой можно прослушать, а слушать на скорости 1.5x и 2x.
- Ответы, правка, пересылка, реакции.
- Удаление сообщения только у себя или у всех.
- До 5 закреплённых сообщений в чате.
- Поиск по одному чату или по всем сразу.
- Отметки «доставлено» и «прочитано», статус «печатает». Отметки о прочтении и «печатает» можно выключить.
- Ссылки на YouTube открываются в маленьком плеере прямо в чате.
- Если человек не в сети, сообщение подождёт и придёт, когда он появится.

### Группы

- Создание группы, название и картинка, добавление и удаление участников.
- Групповые звонки. Вся группа видит, что идёт звонок, и может зайти позже.

### Звонки и показ экрана

- Звонки голосом и с видео, вдвоём и группой.
- Показ экрана со звуком в 720p, 1080p или 1080p 60 кадров. Показывать могут несколько человек сразу.
- Картинка в картинке, полный экран и чат рядом со звонком.
- Шумодав RNNoise, который работает на твоём компьютере, или встроенный в WebRTC. Подавление эха и выравнивание громкости.
- Громкость и отключение звука для каждого участника отдельно.
- Push-to-talk на любую клавишу.
- Выбор микрофона, динамиков и камеры, проверка микрофона.
- История звонков, в том числе пропущенных.
- Свой рингтон и другие звуки звонка.

### Смотреть и листать вместе

- Совместный просмотр YouTube во время звонка. Ставить на паузу, перематывать и менять видео может любой.
- Общий плейлист, повтор, мини-плеер и игра в фоне.
- Чат поверх видео. Когда кто-то говорит, видео становится тише.
- Общий браузер для остальных сайтов: страницы, прокрутка и видео совпадают у всех, видны курсоры друг друга.

### Контакты и связь

- Находит друзей в локальной сети и в Radmin VPN, можно добавить и по IP.
- Работает напрямую между компьютерами или через свой SafeDrop Server на Linux. Переключается между ними сам.
- Свой ник и аватарка. Контакт можно переименовать только у себя.
- Видно, во что играют друзья и как долго. Твою игру видят только доверенные контакты, это можно выключить.
- Один аккаунт на компьютере и телефоне с Android. Телефон подключается по QR-коду. Приложение для телефона пока в бете, оно в ветке [`android-beta`](https://github.com/SANYA3212/safedrop/tree/android-beta).
- Диагностика сети и кнопка, которая открывает порты в брандмауэре.

### Защита

- TLS 1.3 для сообщений и файлов, DTLS-SRTP для звонков.
- У каждого устройства свой ключ, ключи друзей SafeDrop запоминает.
- Код безопасности, который можно сверить с другом.
- Подписанные обновления.
- Без регистрации, номера телефона и почты.

### Оформление и система

- Фон цветом, градиентом, картинкой или видео. Прозрачность и размытие панелей, цвета, скругления, шрифты, свой CSS.
- Сохранение и загрузка тем.
- Отдельные настройки вида экрана звонка.
- Интерфейс на английском и русском.
- Уведомления Windows, автозапуск, сворачивание в трей.
- Обновление с GitHub в один клик. Новый установщик можно и разослать друзьям через SafeDrop.

## Безопасность

Сообщения и файлы шифруются TLS 1.3, звонки шифрует WebRTC (DTLS-SRTP). У каждого компьютера свой ключ. SafeDrop запоминает ключ друга при первом подключении и не соединится, если ключ потом сменится, поэтому выдать себя за друга не получится. Короткий код безопасности можно сверить с другом в его карточке.

Обновления подписаны. Без верной подписи SafeDrop обновление не поставит, откуда бы ни пришёл файл.

Всё хранится у тебя на компьютере в `%APPDATA%\safedrop`. Чаты, контакты, настройки и ключ зашифрованы, и открыть их можно только под твоей учётной записью Windows. Полученные файлы лежат в LoadDrop без шифрования. Кнопка **Полный сброс программы** в **Настройки → Система** всё это удаляет.

## Сборка из исходников

Нужны [Rust](https://rustup.rs/), Tauri CLI (`cargo install tauri-cli`) и WebView2. `start.bat` запускает приложение в режиме разработки, `build-release.bat` собирает установщик в `update\`.

Посмотреть интерфейс без сборки: запусти в папке репозитория `python -m http.server 8799` и открой `http://127.0.0.1:8799/src/index.html`. Сеть там не работает, только интерфейс.

Ядро написано на Rust (`src-tauri/`), интерфейс на обычных HTML, CSS и JavaScript (`src/`), сервер лежит в `server/`.

## Лицензия

[MIT с Commons Clause](LICENSE). Код можно использовать, менять и распространять, в том числе в своих проектах, но продавать SafeDrop или то, что в основном и есть SafeDrop, нельзя. RNNoise под лицензией BSD, иконки (System UI Line Icons от CoreyGinnivan) в общественном достоянии.
