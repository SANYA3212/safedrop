<div align="center">

<img src="src/logo.png" alt="SafeDrop" width="96" />

# SafeDrop for Android (beta)

Chats, calls and files on your phone, through your own SafeDrop server.<br>
The same account as SafeDrop on your computer.

[![Android release](https://img.shields.io/github/v/release/SANYA3212/safedrop?include_prereleases&filter=*-android&label=android%20beta&color=3ddc84)](https://github.com/SANYA3212/safedrop/releases?q=android&expanded=true)
![Android 10+](https://img.shields.io/badge/Android-10%2B-3ddc84)
![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8db)
![Rust](https://img.shields.io/badge/Rust-stable-dea584)
[![License: MIT + Commons Clause](https://img.shields.io/badge/license-MIT%20%2B%20Commons%20Clause-9b59ff)](LICENSE)

[Download APK](https://github.com/SANYA3212/safedrop/releases?q=android&expanded=true) · [Windows version](https://github.com/SANYA3212/safedrop/tree/master) · [Changelog](CHANGELOG.md) · [Русский](#safedrop-для-android-по-русски)

<img src="docs/screenshots/android-chats.png" alt="Chats" width="240" /> <img src="docs/screenshots/android-chat.png" alt="Chat" width="240" /> <img src="docs/screenshots/android-call.png" alt="Call" width="240" /><br>
<img src="docs/screenshots/android-settings.png" alt="Settings" width="240" /> <img src="docs/screenshots/android-theme.png" alt="Your own theme" width="240" /> <img src="docs/screenshots/android-login.png" alt="Sign in" width="240" />

</div>

## What it is

This branch (`android-beta`) is SafeDrop for Android phones. It is the same SafeDrop as on Windows — the same core, protocol, encryption and chats — with an interface made for a phone, a bit like Telegram. Everything from the Windows version comes here too; the [`master`](https://github.com/SANYA3212/safedrop/tree/master) branch is the Windows version.

The phone works **only through a SafeDrop server**: it doesn't scan the local network and doesn't use Radmin VPN. You need a server that you or a friend run (how to set one up: [docs/server.md](docs/server.md)).

It's a beta: it works, but expect rough edges. The interface is in English or Russian, the same Language setting as on Windows.

## Installing

1. Download `SafeDrop_<version>_android-arm64.apk` from the [Android release](https://github.com/SANYA3212/safedrop/releases?q=android&expanded=true) and open it on the phone. Android will ask to allow installing apps from this source — allow it.
2. You need Android 10 or newer on a 64-bit (ARM64) phone.
3. The server only needs an update when it changes, not with every release. Version 0.3.51 or newer is fine. If yours is older, take `safedrop-server` from the [newest Android release that has it](https://github.com/SANYA3212/safedrop/releases?q=android&expanded=true) (now 0.3.54), copy it over the old one and run `sudo sh install.sh`. The password and the server key are kept. An older server works for chats, but not for one account on several devices or calls to a closed phone.

SafeDrop updates itself from version 0.3.53 on: it looks for Android releases on GitHub, checks that the APK is signed with the same key and installs it while the app is in the background. The first time, Android asks you to allow SafeDrop to install apps; some phones ask to confirm every update. You can also update by hand in Settings → Updates. Your chats and settings stay.

## Signing in

**You have SafeDrop on a computer.** On the computer: **Settings → Server → «Connect a phone»** — a QR code and a one-time code appear. On the phone press **Scan QR code** (or type the server address, password and code). The phone becomes the same account as the computer: the same code for your friends, the same nickname and avatar, and the chat history comes over from the computer.

**You don't.** Enter the server address and password and press **No PC version — new account**. The phone gets its own key, and your friends see it as a new contact.

## What it can do

SafeDrop for Android is a free messenger with file transfer and calls that works through your own server. Here is everything the phone app does.

### Chats

- Direct and group chats, search for a chat and inside messages.
- Pictures, videos and audio that play right in the chat.
- Voice messages: hold the mic to record, slide up to lock, slide left to cancel. Playback at 1.5x and 2x.
- Replies, editing, forwarding, emoji reactions, pinned messages.
- Delete a message only for yourself or for everyone.
- Delivered and read marks, "typing" status.
- If someone is offline, the message waits and is delivered when they come back.

### Files

- Send photos and videos from the gallery or any other file.
- Received files go to `Downloads/SafeDrop` and open with a tap.
- A broken transfer continues from where it stopped, and every file is checked with SHA-256.

### Calls

- Voice and video calls, one on one and in groups.
- Switching between the front and back camera.
- Screen sharing from the phone.
- A call rings full screen even when the app is swiped away or the phone is locked. **Answer** opens SafeDrop and connects the call.
- Over the lock screen only the call is shown. Your chats open only after unlocking.

A small "SafeDrop is connected" notification stays on after you sign in. It keeps a light connection to the server so calls and messages can reach the phone.

### One account on the computer and the phone

- Sign in with a QR code or a one-time code from the computer.
- Messages, files and calls come to both. Answer a call on one and the other stops ringing.
- History, edits, deletions, reactions, read marks, groups and the profile stay the same on both. A device that was off catches up.
- The phone can also have its own account, without a computer.

### Looks

- The same themes as on Windows: background, colors, transparency.
- English and Russian interface.

### Not on the phone

Direct connections (LAN, Radmin VPN), watching YouTube together and the shared browser. Those are in the [Windows version](https://github.com/SANYA3212/safedrop/tree/master).

## Making calls reach a closed phone

Phones (Xiaomi especially) like to stop apps in the background. Once:

1. In SafeDrop: **Settings → Calls while the app is closed → Allow background work**.
2. On Xiaomi: **Settings → Apps → SafeDrop**: turn on **Autostart**, and set **Battery saver** to **No restrictions**.

The person calling needs a current SafeDrop version for the call to wake a closed phone.

## Privacy and security

The same as on Windows: messages and files go over TLS 1.3, calls over WebRTC (DTLS-SRTP), and the server only passes encrypted data along. Signing in with a code hands over the account key only to the device that typed the correct code (SPAKE2); the server never sees the key. **Exit** (log out) on a phone that signed in with a code deletes the account key and the chats from that phone — they stay on the computer.

## Building from source

You need Rust, the Tauri CLI 2, the Android SDK and NDK, and JDK 17+:

```
rustup target add aarch64-linux-android
cargo tauri android build --apk --target aarch64
```

The APK lands in `src-tauri/gen/android/app/build/outputs/apk/`. The Android project is `src-tauri/gen/android`, the phone interface is `src/mobile.js` and `src/mobile.css` on top of the shared `src/app.js`, Android-only Rust is in `src-tauri/src/mobile.rs`. The server is in `server/` (`cargo build --release`).

## License

[MIT with the Commons Clause](LICENSE). You can use, change and share the code, including in your own projects, but you can't sell SafeDrop or something whose value is mainly SafeDrop. RNNoise is under BSD, the icons (System UI Line Icons by CoreyGinnivan) are public domain, the QR scanner uses jsQR (Apache 2.0) and the QR generator uses qrcode-generator (MIT).

<br>

---

<div align="center">

# SafeDrop для Android по-русски

</div>

## Что это

Эта ветка (`android-beta`) — SafeDrop для телефонов на Android. Это тот же SafeDrop, что на Windows: то же ядро, протокол, шифрование и переписка, только интерфейс сделан под телефон, похоже на Telegram. Всё новое из Windows-версии приходит и сюда. Ветка [`master`](https://github.com/SANYA3212/safedrop/tree/master) — версия для Windows.

Телефон работает **только через сервер SafeDrop**: локальную сеть он не сканирует и Radmin VPN не использует. Нужен сервер, который поднял ты или друг (как его поставить: [docs/server.md](docs/server.md)).

Это бета: всё работает, но шероховатости будут. Интерфейс на английском или русском — та же настройка «Язык», что и на Windows.

## Установка

1. Скачай `SafeDrop_<версия>_android-arm64.apk` из [выпуска для Android](https://github.com/SANYA3212/safedrop/releases?q=android&expanded=true) и открой на телефоне. Android попросит разрешить установку из этого источника — разреши.
2. Нужен Android 10 или новее на 64-битном (ARM64) телефоне.
3. Сервер нужно обновлять, только когда он изменился, а не с каждым выпуском. Версия 0.3.51 и новее подходит. Если твой старше, возьми `safedrop-server` из [последнего выпуска для Android, где он есть](https://github.com/SANYA3212/safedrop/releases?q=android&expanded=true) (сейчас это 0.3.54), положи его на место старого и выполни `sudo sh install.sh`. Пароль и ключ сервера сохранятся. Со старым сервером чаты работают, но не будет одного аккаунта на нескольких устройствах и звонков на закрытый телефон.

С версии 0.3.53 SafeDrop обновляется сам: находит на GitHub выпуски для Android, проверяет, что APK подписан тем же ключом, и ставит его, пока приложение свёрнуто. В первый раз Android попросит разрешить SafeDrop установку приложений, а некоторые телефоны просят подтверждать каждое обновление. Вручную — «Настройки» → «Обновления». Переписка и настройки остаются.

## Вход

**SafeDrop есть на компьютере.** На компьютере: **Настройки → Сервер → «Подключить телефон»** — появятся QR-код и одноразовый код. На телефоне нажми **Сканировать QR-код** (или впиши адрес и пароль сервера и код). Телефон станет тем же аккаунтом, что и компьютер: тот же код у друзей, тот же ник и аватар, а переписка придёт с компьютера.

**Компьютера нет.** Впиши адрес и пароль сервера и нажми **Нет ПК версии — новый аккаунт**. У телефона будет свой ключ, и друзья увидят его как новый контакт.

## Что умеет

SafeDrop для Android это бесплатный мессенджер с передачей файлов и звонками, который работает через твой собственный сервер. Вот всё, что есть в приложении для телефона.

### Чаты

- Личные и групповые чаты, поиск чата и поиск по сообщениям.
- Картинки, видео и аудио, которые играют прямо в чате.
- Голосовые: держи микрофон, чтобы записать, вверх закрепляет запись, влево отменяет. Слушать можно на скорости 1.5x и 2x.
- Ответы, правка, пересылка, реакции, закреплённые сообщения.
- Удаление сообщения только у себя или у всех.
- Отметки «доставлено» и «прочитано», статус «печатает».
- Если человек не в сети, сообщение подождёт и придёт, когда он появится.

### Файлы

- Отправка фото и видео из галереи и любых других файлов.
- Полученные файлы лежат в `Загрузки/SafeDrop` и открываются нажатием.
- Если связь оборвалась, передача продолжится с того же места. Каждый файл проверяется по SHA-256.

### Звонки

- Звонки голосом и с видео, вдвоём и группой.
- Переключение между фронтальной и основной камерой.
- Показ экрана с телефона.
- Звонок звонит на весь экран, даже если SafeDrop смахнули или телефон заблокирован. **Ответить** открывает SafeDrop и соединяет звонок.
- Поверх экрана блокировки виден только звонок. Переписка открывается только после разблокировки.

После входа остаётся маленькое уведомление «SafeDrop на связи». Оно держит лёгкое соединение с сервером, чтобы звонки и сообщения доходили до телефона.

### Один аккаунт на компьютере и телефоне

- Вход по QR-коду или одноразовому коду с компьютера.
- Сообщения, файлы и звонки приходят на оба устройства. Ответил на одном, на другом звонок замолкает.
- История, правки, удаления, реакции, прочитанное, группы и профиль совпадают. Выключенное устройство потом догоняет.
- Можно завести на телефоне и свой аккаунт, без компьютера.

### Оформление

- Те же темы, что на Windows: фон, цвета, прозрачность.
- Интерфейс на английском и русском.

### Чего на телефоне нет

Прямой связи (LAN, Radmin VPN), совместного просмотра YouTube и общего браузера. Это есть в [версии для Windows](https://github.com/SANYA3212/safedrop/tree/master).

## Чтобы звонок доходил до закрытого телефона

Телефоны (особенно Xiaomi) любят выключать приложения в фоне. Один раз:

1. В SafeDrop: **Настройки → «Звонки, когда приложение закрыто» → «Разрешить работу в фоне»**.
2. На Xiaomi: **Настройки → Приложения → SafeDrop**: включи **Автозапуск**, а **Контроль активности** поставь **Нет ограничений**.

Чтобы звонок будил закрытый телефон, у звонящего должна быть свежая версия SafeDrop.

## Безопасность

Так же, как на Windows: сообщения и файлы идут по TLS 1.3, звонки шифрует WebRTC (DTLS-SRTP), а сервер только пересылает зашифрованное. Вход по коду передаёт ключ аккаунта только устройству, где введён верный код (SPAKE2), сервер ключа не видит. **Выйти** на телефоне, вошедшем по коду, стирает с телефона ключ аккаунта и переписку — на компьютере всё остаётся.

## Сборка из исходников

Нужны Rust, Tauri CLI 2, Android SDK и NDK, JDK 17+:

```
rustup target add aarch64-linux-android
cargo tauri android build --apk --target aarch64
```

APK появится в `src-tauri/gen/android/app/build/outputs/apk/`. Проект Android — `src-tauri/gen/android`, интерфейс телефона — `src/mobile.js` и `src/mobile.css` поверх общего `src/app.js`, Rust только для Android — `src-tauri/src/mobile.rs`. Сервер — в `server/` (`cargo build --release`).

## Лицензия

[MIT с Commons Clause](LICENSE). Код можно использовать, менять и распространять, в том числе в своих проектах, но продавать SafeDrop или то, что в основном и есть SafeDrop, нельзя. RNNoise под лицензией BSD, иконки (System UI Line Icons от CoreyGinnivan) в общественном достоянии, сканер QR — jsQR (Apache 2.0), генератор QR — qrcode-generator (MIT).
