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

<img src="docs/screenshots/android-login.png" alt="Sign in" width="260" /> <img src="docs/screenshots/android-chats.png" alt="Chats" width="260" /> <img src="docs/screenshots/android-chat.png" alt="Chat" width="260" />

</div>

## What it is

This branch (`android-beta`) is SafeDrop for Android phones. It is the same SafeDrop as on Windows — the same core, protocol, encryption and chats — with an interface made for a phone, a bit like Telegram. Everything from the Windows version comes here too; the [`master`](https://github.com/SANYA3212/safedrop/tree/master) branch is the Windows version.

The phone works **only through a SafeDrop server**: it doesn't scan the local network and doesn't use Radmin VPN. You need a server that you or a friend run (how to set one up: [docs/server.md](docs/server.md)).

It's a beta: it works, but expect rough edges. The interface is in English or Russian, the same Language setting as on Windows.

## Installing

1. Download `SafeDrop_<version>_android-arm64.apk` from the [Android release](https://github.com/SANYA3212/safedrop/releases?q=android&expanded=true) and open it on the phone. Android will ask to allow installing apps from this source — allow it.
2. You need Android 10 or newer on a 64-bit (ARM64) phone.
3. Update the server to the one from the same release (`safedrop-server`): copy it over the old one and run `sudo sh install.sh`. The password and the server key are kept. An older server works for chats, but not for one account on several devices or calls to a closed phone.

There is no auto-update on the phone yet: install a new APK over the old one, your chats and settings stay.

## Signing in

**You have SafeDrop on a computer.** On the computer: **Settings → Server → «Connect a phone»** — a QR code and a one-time code appear. On the phone press **Scan QR code** (or type the server address, password and code). The phone becomes the same account as the computer: the same code for your friends, the same nickname and avatar, and the chat history comes over from the computer.

**You don't.** Enter the server address and password and press **No PC version — new account**. The phone gets its own key, and your friends see it as a new contact.

## What it can do

- **Chats** — direct and group, pictures, videos, files, voice messages (hold the mic, slide up to lock, slide left to cancel), replies, edits, reactions.
- **One account on the computer and the phone.** Messages, files and calls come to both. A call rings on both; answer on one and the other stops. History, edits, deletions, reactions, read marks, groups and the profile stay the same on both, and a device that was off catches up.
- **Calls** — voice and video, switching between the front and back camera, screen sharing from the phone.
- **Calls when the app is closed.** After signing in, a small «SafeDrop is connected» notification keeps a light connection to the server. A call rings full-screen even when the app is swiped away or the phone is locked; **Answer** opens SafeDrop and connects the call. Over the lock screen only the call is shown — your chats open only after unlocking.
- **Looks** — the same themes as on Windows: background, colors, transparency.

Not on the phone: direct connections (LAN, Radmin VPN), watching YouTube together and the shared browser.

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
3. Обнови сервер на тот, что в том же выпуске (`safedrop-server`): положи его на место старого и выполни `sudo sh install.sh`. Пароль и ключ сервера сохранятся. Со старым сервером чаты работают, но не будет одного аккаунта на нескольких устройствах и звонков на закрытый телефон.

Автообновления на телефоне пока нет: новый APK ставится поверх старого, переписка и настройки остаются.

## Вход

**SafeDrop есть на компьютере.** На компьютере: **Настройки → Сервер → «Подключить телефон»** — появятся QR-код и одноразовый код. На телефоне нажми **Сканировать QR-код** (или впиши адрес и пароль сервера и код). Телефон станет тем же аккаунтом, что и компьютер: тот же код у друзей, тот же ник и аватар, а переписка придёт с компьютера.

**Компьютера нет.** Впиши адрес и пароль сервера и нажми **Нет ПК версии — новый аккаунт**. У телефона будет свой ключ, и друзья увидят его как новый контакт.

## Что умеет

- **Чаты** — личные и групповые, картинки, видео, файлы, голосовые (держи микрофон, вверх — закрепить запись, влево — отменить), ответы, правка, реакции.
- **Один аккаунт на компьютере и телефоне.** Сообщения, файлы и звонки приходят на оба. Звонок звенит на обоих, ответил на одном — на другом замолкает. История, правки, удаления, реакции, прочитанное, группы и профиль совпадают, а выключенное устройство потом догоняет.
- **Звонки** — голосом и с видео, переключение фронтальной и основной камеры, показ экрана с телефона.
- **Звонки, когда приложение закрыто.** После входа маленькое уведомление «SafeDrop на связи» держит лёгкое соединение с сервером. Звонок звонит на весь экран, даже если SafeDrop смахнули или телефон заблокирован; **Ответить** открывает SafeDrop и соединяет звонок. Поверх экрана блокировки виден только звонок — переписка открывается только после разблокировки.
- **Оформление** — те же темы, что на Windows: фон, цвета, прозрачность.

Чего на телефоне нет: прямой связи (LAN, Radmin VPN), совместного просмотра YouTube и общего браузера.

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
