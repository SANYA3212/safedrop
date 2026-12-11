<div align="center">

<img src="src/logo.png" alt="SafeDrop" width="96" />

# SafeDrop

**Files, chat, calls and watching together — straight between computers, no cloud. Friends on different networks? Connect your own server and it just works.**

[![Latest release](https://img.shields.io/github/v/release/SANYA3212/safedrop?label=release&color=5b8cff)](https://github.com/SANYA3212/safedrop/releases/latest)
![Windows 10/11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078d4)
![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8db)
![Rust](https://img.shields.io/badge/Rust-stable-dea584)
[![License: MIT + Commons Clause](https://img.shields.io/badge/license-MIT%20%2B%20Commons%20Clause-9b59ff)](LICENSE)

[Download](https://github.com/SANYA3212/safedrop/releases/latest) · [Features](#features) · [Screenshots](#screenshots) · [Install](#install) · [Settings](#settings) · [Build](#building-from-source) · [Changelog](CHANGELOG.md) · [Русский](README.ru.md)

<img src="docs/screenshots/main.png" alt="SafeDrop main window" width="860" />

</div>

---

## What it is

SafeDrop is a Windows desktop app that connects friends' computers **directly** (peer-to-peer): on the same local network or a shared one like [Radmin VPN](https://www.radmin-vpn.com/). Files of any size, messages, voice messages, calls and screen sharing go from one computer to the other — no sign-up and no third-party servers.

If your friends aren't on the same network, run **your own server**: SafeDrop Server on any Linux box with a public IP relays the encrypted traffic and can't read it ([docs/server.md](docs/server.md)). There's no mode to pick: with a server connected everything goes through it; without one, SafeDrop talks directly.

The interface is in **English** by default; Russian is one click away in **Settings → Language**.

Current version: **0.3.47** (Windows 10/11). See [CHANGELOG.md](CHANGELOG.md) for what's new (the changelog is in Russian).

## Features

**📁 Files**
- Send files and folders of any size (folders are zipped for you), with progress, speed and resume after a dropped connection
- Received files land in the `LoadDrop` folder, never overwrite each other (`file (1).ext`) and are checked with SHA-256
- Auto-accept from trusted contacts up to a size limit; everything else asks first
- **«Send to SafeDrop»** in the Explorer right-click menu and in the Windows 11 main menu

**💬 Chat**
- Direct and group chats, pictures, videos with a built-in player, voice messages and audio
- Voice messages and videos just arrive — no «accept?» prompt; the message shows up right away and the file follows
- Replies, edits, reactions, forwarding, pinned messages, deleting, «typing…», delivered and read ticks
- Messages to offline friends aren't lost: they're delivered when each person comes back, in direct and group chats alike
- Search in a chat or across all chats; long chats open fast (last 300 messages, the rest under «Show earlier»)

**📞 Calls**
- One-on-one and group calls, camera, screen sharing **with sound**, picture-in-picture
- The whole group sees a running call: «call in progress» in the group list and a **«Join call»** button — join late or come back after leaving
- You can see where each participant is: «calling…», «connecting…», «in the call»
- **Chat beside the call**: the «Chat» button opens the call's chat on the right half of the window
- **RNNoise** noise suppression (runs on your computer) or the built-in WebRTC one, per-person volume, push-to-talk
- Pick your sounds: ringback, ringtone, join and leave, hang-up; a Discord-style call screen you can restyle

**🎬 Watch together**
- A synced YouTube player inside the call: pause, seek and switch videos for everyone; anyone can control it
- Large view, a mini window you can drag and resize, fullscreen, and **background mode** — music keeps playing while you watch a friend's screen
- Handles vertical videos (Shorts) and ads

**🌐 Browse together**
- A built-in browser for any site, with a start page and search
- **«Browse together»**: your friend sees the pages you open and can scroll too; video pause and seek on sites stay in sync
- Sites are isolated: they have no access to the app's commands

**🔒 Security**
- Files and messages are encrypted (TLS 1.3), calls and screen sharing use WebRTC (DTLS-SRTP)
- Every computer has its own key. SafeDrop remembers a contact's key and won't connect if it changes; you can compare the safety code with your friend by voice
- The server only relays encrypted data: it can't read your chats or pretend to be your friend
- Updates are signed: SafeDrop won't install an installer without a valid signature, whether it came from GitHub or a friend

**⚙️ Everything else**
- **One connection mode**: through the server when it's connected, directly otherwise; the header shows which one is in use
- Finds contacts on the Radmin network (`26.x.x.x`) and local subnets; one computer with several addresses is one contact
- Clear errors: «Your friend isn't answering…», «Your friend's key changed…» instead of system text
- Stays out of the way in games: network scans are rare and paused during fullscreen games, and a minimized window doesn't render
- Themes: gradient, color, picture or **video** background, glass, accent, corner radius, font, custom CSS; outline icons
- **Updates itself**: SafeDrop finds a new version on GitHub and shows a green button; you can also send the update to contacts directly

## Screenshots

| Call | Chat beside the call |
|---|---|
| <img src="docs/screenshots/call.png" alt="Call screen" /> | <img src="docs/screenshots/call-chat.png" alt="Call with the chat on half the window" /> |

| Fullscreen settings | Appearance and themes |
|---|---|
| <img src="docs/screenshots/settings.png" alt="Settings: Sound section" /> | <img src="docs/screenshots/appearance.png" alt="Appearance and themes in the side panel" /> |

> Screenshots were taken in demo mode with sample contacts and the [author's theme](#authors-theme).

## Install

1. Download `SafeDrop_<version>_x64-setup.exe` from [**Releases**](https://github.com/SANYA3212/safedrop/releases/latest) and run it.
2. You need the **WebView2 Runtime** — Windows 10/11 usually has it already ([download](https://developer.microsoft.com/microsoft-edge/webview2/)).
3. For direct connections the computers must see each other: the same local network or a shared [Radmin VPN](https://www.radmin-vpn.com/) network. On different networks, connect your own server (**Settings → Server**).
4. For direct connections, allow SafeDrop through the firewall (there's a button in **Settings → Network → Diagnostics**) or open the ports yourself:

| Port | Protocol | Used for |
|---|---|---|
| 47831 | TCP | file transfers |
| 47832 | TCP | chat, calls, profiles, sync |
| 47833 | UDP | QUIC transport (beta, optional) |

Install the **latest release** — after that SafeDrop finds and offers updates by itself. A new version installs over the old one and keeps your settings, contacts and chats. New call and chat features work once everyone in the call has the new version.

With a server you don't need to open ports on the computers — only on the server ([docs/server.md](docs/server.md)).

## Quick start

1. Start SafeDrop on both computers. Contacts on the same network show up by themselves; otherwise press **«+»** and enter your friend's IP, or connect a server.
2. Pick a contact to open the chat. Drop a file on the window or press the paperclip in the input box.
3. **«Call»** starts a voice call. In the call you have the camera, screen sharing, «Watch together», the browser and the **side chat**.
4. A group call already running without you? Press **«Join call»** in the group chat.

## Settings

The gear in the top bar opens fullscreen settings: sections on the left, the selected section on the right, search at the top. Close with ✕ or Esc.

| Section | What's there |
|---|---|
| **Language** | English or Russian |
| **Profile** | The nickname and avatar your contacts see |
| **Server** | Your SafeDrop Server address and password, the server key, your ID, your devices, phone sign-in by code or QR |
| **Network** | Your addresses, subnet scan, device name, file port, QUIC transport (beta), diagnostics and firewall |
| **Calls** | Push-to-talk, call history, STUN, camera |
| **Sound** | Microphone and speakers, volume and mic test, ducking video while someone talks, noise suppression (RNNoise / WebRTC, strength, threshold, echo, auto gain) |
| **Sounds and notifications** | Message, file and notification sounds; ringback, ringtone, join and leave, hang-up; Windows notifications |
| **Chat** | Show that you're typing, read receipts |
| **Files and LoadDrop** | Receive folder (`Downloads\LoadDrop` by default), auto-accept from trusted contacts and the size limit |
| **System** | Start with Windows, minimize to tray, the Explorer menu item and the Windows 11 main menu |
| **Appearance and themes** | Opens in the side panel so you see the background right away: window background (color, gradient, picture or video), panels, text, buttons, accent, messages, input fields, call screen, custom CSS; presets, theme export and import |
| **Updates** | Current version, checking GitHub for updates, sending the installer to contacts |

All data stays on your computer in `%APPDATA%\safedrop` (settings, contacts, chat history, groups, transfer and call history, remembered contact keys `pins.json`, server settings `server.json`). «Reset everything» in the settings deletes it.

## Author's theme

This is how the author has SafeDrop set up — the theme in the screenshots. Install it in one click: **Settings → Appearance and themes → Import** → [`themes/sanya.safedrop-theme.json`](themes/sanya.safedrop-theme.json) (pick your own background picture or video).

| Setting | Value |
|---|---|
| Background | video (black-and-white anime wallpaper from Wallpaper Engine), 3 px glass, panel opacity 23 % |
| Panels | `#030303`, borders `rgba(255,255,255,0.17)` |
| Accent | `#dbdbdb`, second `#2e2e2e` |
| Buttons | gradient `#c2c2c2` → `#000000`, 154°; regular `rgba(31,31,31,0.83)`, text `#dbe6ff` |
| Text | `#eef1f8`, muted `#e1f5fe`, links `#30db00` |
| Messages and fields | transparent messages, input fields `rgba(0,0,0,0.66)` |
| Corner radius, font | 12 px, Segoe UI |
| Call screen | gradient `#000000` → `#808080`, 160 px tiles, 120 px avatar, speaking ring `#23a43d` 2 px, names shown, logo hidden |
| Noise suppression | RNNoise, strength 100 %, echo cancellation and auto gain on |

## How it works

```
 PC 1                                          PC 2
┌──────────────────────┐   TCP 47831 files   ┌──────────────────────┐
│ WebView2 (HTML/JS)   │ ◄─────────────────► │ WebView2 (HTML/JS)   │
│  interface, WebRTC   │   TCP 47832 signal  │  interface, WebRTC   │
│ Rust (Tauri 2)       │ ◄─────────────────► │ Rust (Tauri 2)       │
│  network, files, data│   WebRTC audio/video│  network, files, data│
└──────────┬───────────┘ ◄═════════════════► └───────────┬──────────┘
           │        or through your own SafeDrop Server  │
           └────────────────► server ◄───────────────────┘
```

- **Rust** (`src-tauri/`) — signaling, file transfer, finding contacts, storage, the browser window.
- **Interface** (`src/`) — plain HTML, CSS and JavaScript, no frameworks; calls and screen sharing use WebRTC. The interface text is Russian in the code; `src/i18n.js` swaps it for English using the dictionary in `src/i18n-en.js`.
- **Messages** — JSON frames over TCP; older versions skip frame types they don't know, so different versions get along.
- **Encryption** — mutual TLS 1.3 with a device key per computer. A contact's key is remembered on first contact; after that SafeDrop only connects to them over TLS with the same key, and a new key has to be confirmed by hand (after comparing the safety code).
- **Route** — with a server connected SafeDrop reaches a friend through it and keeps the direct address as a fallback; without a server, only directly. A friend who reached you directly gets an answer the same way.
- **Server** (`server/`) — SafeDrop Server for Linux with a public IP: relays the encrypted channels, calls go through its TURN. Setup: [docs/server.md](docs/server.md).
- **Updates** — installers are signed with the author's key; SafeDrop checks the signature and version before installing, wherever the file came from.

## Building from source

You need [Rust](https://rustup.rs/) (stable), the [Tauri CLI](https://tauri.app/) (`cargo install tauri-cli`) and WebView2.

```bat
:: development mode
start.bat

:: release build: exe, Explorer extension and installer in update\
build-release.bat
```

The version lives in `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json` (along with the resource name `safedrop-shell-<version>.dll`) — they must match.

**Demo without building:** run `python -m http.server 8799` in the repo root and open `http://127.0.0.1:8799/src/index.html` (add `?demo-call` to open the call screen right away). The network doesn't work in demo mode — it's just the interface.

## Project layout

```
src/                 interface: index.html, app.js, styles.css, ui-icons.js (icons), i18n.js + i18n-en.js (English)
src/vendor/rnnoise/  RNNoise noise suppression (WASM)
src-tauri/src/       Rust: lib.rs, signal.rs (frames), transfer.rs, quic.rs, discovery.rs (finding contacts),
                     ident.rs (one computer = one contact, route choice), tls.rs (keys and encryption),
                     relay.rs (server connection), chatstore.rs (chat history files),
                     updsig.rs and ghupdate.rs (updates), ytbrowse.rs (browser window)
server/              SafeDrop Server for Linux: channels, TURN, setup (docs/server.md)
src-shell/           «Send to SafeDrop» Explorer extension
themes/              ready-made themes
design/              System UI Line Icons set (public domain)
docs/screenshots/    README screenshots
```

## Changelog

Version history is in [CHANGELOG.md](CHANGELOG.md) (in Russian); installers are on the [Releases](https://github.com/SANYA3212/safedrop/releases) page.

## License

[MIT + Commons Clause](LICENSE): you're free to use, study, change and share the code, including in your own projects — **but you may not sell SafeDrop, or products and services whose value comes mainly from SafeDrop.** Keep the license text when you redistribute it.

Third-party parts keep their own licenses: RNNoise — BSD (`src/vendor/rnnoise/`); System UI Line Icons (CoreyGinnivan) — public domain (`design/system-ui-line-icons/`).
