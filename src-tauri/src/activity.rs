//! Статус «во что играет» — как в Discord, под именем контакта.
//!
//! Что уходит друзьям: только название игры и её иконка. Другие программы не
//! показываются; заголовки окон, имена файлов и пути никуда не передаются.
//! Выключается настройкой `share_game`; отдельные игры и программы —
//! списком `hidden_games` (по названию).
//!
//! Игру узнаём без сети: по библиотекам Steam и Epic, папкам других магазинов
//! и списку игр, который ведёт сама Windows (GameConfigStore).

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

const MAX_NAME: usize = 60;
/// Иконка 32×32 в PNG — обычно 1–4 КБ; больше этого из сети не берём.
const MAX_ICON: usize = 16 * 1024;
const ICON_PREFIX: &str = "data:image/png;base64,";
/// Свой статус повторяется каждые 15 с (у свёрнутого окна — до минуты).
/// Дольше тишина — статус устарел, даже если контакт ещё в сети с телефона.
const STALE_AFTER: Duration = Duration::from_secs(150);

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Activity {
    /// "game" | "" — ничего не показывать
    #[serde(default)]
    pub kind: String,
    #[serde(default)]
    pub name: String,
    /// data:image/png;base64,… или пусто
    #[serde(default)]
    pub icon: String,
    /// когда игру запустили, мс по часам этого компьютера; 0 — неизвестно
    #[serde(default)]
    pub started: i64,
    /// По сети идёт не время запуска, а сколько секунд игра уже идёт: часы у
    /// друзей могут врать. Здесь же при приёме превращается в `started`.
    #[serde(default, skip_serializing)]
    pub secs: Option<u64>,
}

impl Activity {
    /// Пришло из сети: неизвестный вид — пусто, название — короткое и без
    /// управляющих и «переворачивающих» символов, иконка — маленький PNG.
    pub fn sanitized(self) -> Activity {
        let name = clean_name(&self.name);
        if name.is_empty() || self.kind != "game" {
            return Activity::default();
        }
        let icon = if small_png(&self.icon) { self.icon } else { String::new() };
        // больше 30 дней или не указано — время просто не показываем
        let started = match self.secs {
            Some(s) if s <= 30 * 24 * 3600 => chrono::Utc::now().timestamp_millis() - s as i64 * 1000,
            _ => 0,
        };
        Activity { kind: self.kind, name, icon, started, secs: None }
    }

    /// Статус повторяется каждые 15 с, и время запуска каждый раз чуть «плавает»
    /// из-за задержек сети: пока это та же игра, оставить прежнее.
    pub fn keep_start(&mut self, old: &Activity) {
        if self.name == old.name && old.started > 0 && (self.started - old.started).abs() < 20_000 {
            self.started = old.started;
        }
    }
}

fn clean_name(s: &str) -> String {
    let bad = |c: char| {
        c.is_control()
            || matches!(c, '\u{200B}'..='\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2060}'..='\u{2069}' | '\u{FEFF}' | '®' | '™' | '©')
    };
    let s: String = s.chars().take(MAX_NAME * 4).map(|c| if c.is_whitespace() { ' ' } else { c }).filter(|c| !bad(*c)).collect();
    let s = s.split_whitespace().collect::<Vec<_>>().join(" ");
    s.chars().take(MAX_NAME).collect::<String>().trim().to_string()
}

/// PNG не больше 64×64: размер берётся из заголовка, чтобы крошечный файл
/// не развернулся у получателя в огромную картинку.
fn small_png(s: &str) -> bool {
    use base64::Engine;
    if s.len() > MAX_ICON || !crate::signal::is_data_image(s) {
        return false;
    }
    let Some(body) = s.strip_prefix(ICON_PREFIX) else { return false };
    let Ok(b) = base64::engine::general_purpose::STANDARD.decode(body) else { return false };
    if b.len() < 24 || !b.starts_with(b"\x89PNG\r\n\x1a\n") || &b[12..16] != b"IHDR" {
        return false;
    }
    let num = |at: usize| u32::from_be_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]]);
    (1..=64).contains(&num(16)) && (1..=64).contains(&num(20))
}

static SEEN: LazyLock<Mutex<HashMap<String, Instant>>> = LazyLock::new(Default::default);
static MINE: LazyLock<Mutex<Activity>> = LazyLock::new(Default::default);
/// Всё, что сейчас запущено и похоже на игру, вместе со скрытым: для списка в
/// настройках, по сети не уходит.
static RUNNING: LazyLock<Mutex<Vec<Activity>>> = LazyLock::new(Default::default);

#[cfg(any(windows, test))]
fn is_hidden(name: &str, hidden: &[String]) -> bool {
    let name = name.to_lowercase();
    hidden.iter().any(|h| h.to_lowercase() == name)
}

/// От контакта пришёл статус: отметить время, чтобы потом убрать устаревший.
pub fn touch(ip: &str) {
    SEEN.lock().unwrap_or_else(|e| e.into_inner()).insert(ip.to_string(), Instant::now());
}

/// Убрать статусы, которые давно не подтверждались. true — что-то изменилось.
pub fn expire(peers: &mut HashMap<String, crate::state::Peer>) -> bool {
    let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    seen.retain(|_, at| at.elapsed() < STALE_AFTER);
    let mut changed = false;
    for (key, p) in peers.iter_mut() {
        if p.activity != Activity::default() && (!p.online || !seen.contains_key(key)) {
            p.activity = Activity::default();
            changed = true;
        }
    }
    changed
}

/// Мой текущий статус (интерфейс спрашивает при загрузке страницы).
#[tauri::command]
pub async fn get_activity() -> Activity {
    MINE.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Игры, запущенные сейчас (и скрытые тоже) — для списка в настройках.
#[tauri::command]
pub async fn running_games() -> Vec<Activity> {
    RUNNING.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

/// Выбрать программу (.exe), чтобы скрыть её заранее. Название — то же, под
/// которым её увидели бы друзья. None — окно выбора закрыли.
#[tauri::command]
pub async fn pick_program(app: tauri::AppHandle) -> Result<Option<Activity>, String> {
    #[cfg(windows)]
    return tokio::task::spawn_blocking(move || {
        crate::file_dialog(&app)
            .set_title(crate::state::tr("Выбери игру или программу", "Choose a game or an app"))
            .add_filter("exe", &["exe"])
            .pick_file()
            .map(|p| win::describe(&p.to_string_lossy()))
    })
    .await
    .map_err(|e| e.to_string());
    #[cfg(not(windows))]
    {
        let _ = app;
        Ok(None)
    }
}

/// Следит за запущенными играми; о переменах сообщает интерфейсу,
/// а тот рассылает их контактам вместе с «в звонке».
#[cfg(windows)]
pub fn start(app: tauri::AppHandle) {
    use tauri::{Emitter, Manager};
    let spawned = std::thread::Builder::new().name("activity".into()).spawn(move || {
        let mut watch = win::Watch::default();
        loop {
            let (show, hidden) = {
                let state: tauri::State<'_, crate::state::AppState> = app.state();
                let s = state.settings.blocking_lock();
                (s.share_game, s.hidden_games.clone())
            };
            let (now, running) = if show { watch.tick(&hidden) } else { Default::default() };
            *RUNNING.lock().unwrap_or_else(|e| e.into_inner()) = running;
            let changed = {
                let mut mine = MINE.lock().unwrap_or_else(|e| e.into_inner());
                let changed = *mine != now;
                *mine = now.clone();
                changed
            };
            if changed {
                let _ = app.emit("safedrop-activity", now);
            }
            std::thread::sleep(Duration::from_secs(5));
        }
    });
    if let Err(e) = spawned {
        eprintln!("activity: {e}");
    }
}

#[cfg(not(windows))]
pub fn start(_app: tauri::AppHandle) {}

// ---------- что за программа (без обращений к системе — проверяется тестами) ----------

#[cfg(any(windows, test))]
mod rules {
    /// Сам SafeDrop, части Windows, оверлеи и службы: статусом не считаются.
    const IGNORED: &[&str] = &[
        "safedrop", "safedrop-shell", "explorer", "applicationframehost", "textinputhost", "searchhost",
        "lockapp", "taskmgr", "msedgewebview2", "nvidia overlay", "nvidia app", "gamebar", "gamebarftserver",
        "wallpaper32", "wallpaper64", "ui32", "webwallpaper32", "rvrvpngui", "easyanticheat",
        "easyanticheat_eos", "start_protected_game", "crashreportclient", "unitycrashhandler64",
        "unitycrashhandler32", "crashpad_handler",
    ];
    /// Лежат в папках игр, но играми не являются.
    const NOT_GAMES: &[&str] = &[
        "blender", "obs64", "obs32", "soundpad", "aseprite", "krita", "vrmonitor", "vrserver", "godot",
        "steam", "steamwebhelper", "epicgameslauncher", "riotclientservices", "riotclientux", "riot client",
        "battle.net", "battle.net launcher", "eadesktop", "ealauncher", "galaxyclient", "upc", "ubisoftconnect",
        "chrome", "firefox", "msedge", "opera", "browser", "zen", "brave", "vivaldi", "discord", "telegram", "code", "vlc",
        "mpc-hc64", "mpv", "prismlauncher", "tlauncher", "minecraftlauncher", "launcher",
    ];
    const GAME_DIRS: &[&str] = &[
        "\\steamapps\\common\\", "\\epic games\\", "\\gog galaxy\\games\\", "\\gog games\\", "\\riot games\\",
        "\\xboxgames\\", "\\ubisoft game launcher\\games\\", "\\ea games\\", "\\origin games\\",
        "\\rockstar games\\", "\\wargaming.net\\", "\\battlestate games\\",
    ];
    /// Названия-заглушки из сведений о файле: говорят о движке, а не об игре.
    const GENERIC: &[&str] = &[
        "electron", "bootstrappackagedgame", "application", "game", "client", "launcher", "unity", "unityplayer",
        "unreal engine", "ue4 game", "godot engine", "openjdk platform binary", "java(tm) platform se binary", "python",
    ];

    pub fn stem(path: &str) -> String {
        let file = path.rsplit(['\\', '/']).next().unwrap_or(path);
        let lower = file.to_ascii_lowercase();
        if lower.ends_with(".exe") { file[..file.len() - 4].to_string() } else { file.to_string() }
    }

    pub fn ignored(path: &str, windir: &str) -> bool {
        let p = path.to_ascii_lowercase();
        let w = windir.trim_end_matches('\\').to_ascii_lowercase();
        (!w.is_empty() && p.starts_with(&format!("{w}\\"))) || IGNORED.contains(&stem(&p).as_str())
    }

    pub fn looks_like_game(path: &str, known_to_windows: bool) -> bool {
        let p = path.to_ascii_lowercase();
        if NOT_GAMES.contains(&stem(&p).as_str()) {
            return false;
        }
        known_to_windows || GAME_DIRS.iter().any(|d| p.contains(d))
    }

    /// (папка steamapps, папка игры) из пути внутри библиотеки Steam.
    pub fn steam_dirs(path: &str) -> Option<(&str, &str)> {
        const MARK: &str = "\\steamapps\\common\\";
        let at = path.to_ascii_lowercase().find(MARK)?;
        let rest = &path[at + MARK.len()..];
        let dir = &rest[..rest.find('\\')?];
        Some((&path[..at + "\\steamapps".len()], dir))
    }

    /// Значение ключа из appmanifest_*.acf: строка вида `"name"  "Dota 2"`.
    pub fn acf_value(text: &str, key: &str) -> Option<String> {
        text.lines().find_map(|line| {
            let rest = line.trim().strip_prefix('"')?;
            let (k, rest) = rest.split_once('"')?;
            if !k.eq_ignore_ascii_case(key) {
                return None;
            }
            let v = rest.trim().strip_prefix('"')?.strip_suffix('"')?;
            Some(v.replace("\\\"", "\""))
        })
    }

    /// Понятное название: описание файла, название продукта, иначе имя exe.
    pub fn pretty(path: &str, description: &str, product: &str) -> String {
        let exe = stem(path);
        let low = exe.to_ascii_lowercase();
        if low == "steamwebhelper" {
            return "Steam".into();
        }
        for raw in [description, product] {
            let mut name = super::clean_name(raw);
            if name.to_ascii_lowercase().ends_with(".exe") {
                name.truncate(name.len() - 4);
            }
            let l = name.to_lowercase();
            if !name.is_empty() && !GENERIC.contains(&l.as_str()) && !l.contains("microsoft windows") {
                return name;
            }
        }
        let mut name = exe;
        for tail in ["-win64-shipping", "-wingdk-shipping", "-win32-shipping"] {
            if name.to_ascii_lowercase().ends_with(tail) {
                name.truncate(name.len() - tail.len());
            }
        }
        super::clean_name(&name)
    }
}

#[cfg(windows)]
mod win {
    use super::{clean_name, is_hidden, rules, small_png, Activity, ICON_PREFIX};
    use std::collections::{HashMap, HashSet};
    use std::path::Path;
    use std::time::{Duration, Instant};
    use windows::core::{BOOL, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows::Win32::Graphics::Gdi::{
        DeleteObject, GetDC, GetDIBits, ReleaseDC, BITMAPINFO, BITMAPINFOHEADER, DIB_RGB_COLORS, HBITMAP,
    };
    use windows::Win32::Storage::FileSystem::{GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, KEY_READ, RRF_RT_REG_SZ,
    };
    use windows::Win32::System::Threading::{
        GetProcessTimes, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        DestroyIcon, EnumWindows, GetClassLongPtrW, GetForegroundWindow, GetIconInfo, GetWindowTextLengthW,
        GetWindowTextW, GetWindowThreadProcessId, IsWindowVisible, PrivateExtractIconsW, GCLP_HICON, HICON, ICONINFO,
    };

    /// Через сколько заново разобраться, что за программа: Windows могла
    /// только что добавить новую игру в свой список.
    const RECHECK: Duration = Duration::from_secs(60);
    const ICON: usize = 32;

    #[derive(Clone)]
    enum Class {
        Ignore,
        Game(Activity),
    }

    #[derive(Default)]
    pub struct Watch {
        classes: HashMap<String, (Class, Instant)>,
        known_games: HashSet<String>,
        known_at: Option<Instant>,
        minecraft: Option<Activity>,
        game_pid: u32,
    }

    impl Watch {
        /// (что показать друзьям, всё запущенное)
        pub fn tick(&mut self, hidden: &[String]) -> (Activity, Vec<Activity>) {
            let windows = visible_windows();
            let front = foreground_pid();
            let mut pids: Vec<u32> = windows.keys().copied().collect();
            pids.sort_unstable();
            let mut classes: HashMap<u32, Class> = HashMap::new();
            for pid in pids.iter().copied().filter(|p| *p != std::process::id()) {
                if let Some(path) = process_path(pid) {
                    classes.insert(pid, self.class_of(&path, windows[&pid]));
                }
            }
            let mut running: Vec<Activity> = Vec::new();
            for pid in &pids {
                if let Some(Class::Game(a)) = classes.get(pid) {
                    if !running.iter().any(|r| r.name == a.name) {
                        running.push(a.clone());
                    }
                }
            }
            // игра: активная; иначе та, что уже была; иначе любая запущенная.
            // Скрытых для друзей будто нет
            let is_game = |pid: &u32| matches!(classes.get(pid), Some(Class::Game(a)) if !is_hidden(&a.name, hidden));
            let game = [front, self.game_pid].into_iter().find(|p| is_game(p))
                .or_else(|| pids.iter().copied().find(|p| is_game(p)));
            self.game_pid = game.unwrap_or(0);
            if let Some(Class::Game(a)) = game.and_then(|p| classes.get(&p)) {
                return (Activity { started: process_started(self.game_pid), ..a.clone() }, running);
            }
            (Activity::default(), running)
        }

        fn class_of(&mut self, path: &str, hwnd: isize) -> Class {
            let key = path.to_ascii_lowercase();
            // Java одна на всё: Minecraft отличается только заголовком окна,
            // и иконка у него своя, в окне
            if matches!(rules::stem(&key).as_str(), "javaw" | "java") {
                if !window_title(hwnd).starts_with("Minecraft") {
                    return Class::Ignore;
                }
                if self.minecraft.as_ref().is_none_or(|a| a.icon.is_empty()) {
                    self.minecraft = Some(Activity { kind: "game".into(), name: "Minecraft".into(), icon: window_icon(hwnd), ..Default::default() });
                }
                return self.minecraft.clone().map_or(Class::Ignore, Class::Game);
            }
            if let Some((class, at)) = self.classes.get(&key) {
                if matches!(class, Class::Game(_)) || at.elapsed() < RECHECK {
                    return class.clone();
                }
            }
            let class = self.classify(path, &key);
            if self.classes.len() > 500 {
                self.classes.clear();
            }
            self.classes.insert(key, (class.clone(), Instant::now()));
            class
        }

        fn classify(&mut self, path: &str, key: &str) -> Class {
            let windir = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
            if rules::ignored(path, &windir) {
                return Class::Ignore;
            }
            if self.known_at.is_none_or(|at| at.elapsed() >= RECHECK) {
                self.known_games = windows_known_games();
                self.known_at = Some(Instant::now());
            }
            if !rules::looks_like_game(path, self.known_games.contains(key)) {
                return Class::Ignore;
            }
            let a = describe(path);
            if a.name.is_empty() { Class::Ignore } else { Class::Game(a) }
        }
    }

    /// Название и иконка программы — такими их видят друзья.
    pub fn describe(path: &str) -> Activity {
        let name = steam_name(path).or_else(|| epic_name(&path.to_ascii_lowercase())).map(|n| clean_name(&n)).filter(|n| !n.is_empty()).unwrap_or_else(|| {
            let (description, product) = version_strings(path);
            rules::pretty(path, &description, &product)
        });
        Activity { kind: "game".into(), name, icon: file_icon(path), ..Default::default() }
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Процессы с видимыми окнами: pid → одно из окон (с заголовком).
    fn visible_windows() -> HashMap<u32, isize> {
        unsafe extern "system" fn each(hwnd: HWND, out: LPARAM) -> BOOL {
            // SAFETY: out — указатель на HashMap ниже, живой до конца EnumWindows
            unsafe {
                if IsWindowVisible(hwnd).as_bool() && GetWindowTextLengthW(hwnd) > 0 {
                    let mut pid = 0u32;
                    GetWindowThreadProcessId(hwnd, Some(&mut pid));
                    if pid != 0 {
                        let map = &mut *(out.0 as *mut HashMap<u32, isize>);
                        map.entry(pid).or_insert(hwnd.0 as isize);
                    }
                }
            }
            true.into()
        }
        let mut map: HashMap<u32, isize> = HashMap::new();
        // SAFETY: обратный вызов работает только во время EnumWindows
        unsafe {
            let _ = EnumWindows(Some(each), LPARAM(&mut map as *mut _ as isize));
        }
        map
    }

    fn foreground_pid() -> u32 {
        let mut pid = 0u32;
        // SAFETY: только чтение; пустой hwnd оставит pid нулём
        unsafe {
            let hwnd = GetForegroundWindow();
            if !hwnd.0.is_null() {
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
            }
        }
        pid
    }

    fn window_title(hwnd: isize) -> String {
        let mut buf = [0u16; 128];
        // SAFETY: буфер локальный, размер передаётся вместе с ним
        let n = unsafe { GetWindowTextW(HWND(hwnd as *mut _), &mut buf) }.max(0) as usize;
        String::from_utf16_lossy(&buf[..n.min(buf.len())])
    }

    fn process_path(pid: u32) -> Option<String> {
        // SAFETY: дескриптор закрывается здесь же, буфер локальный.
        // Право только на имя файла: память процесса не читается (античиты).
        unsafe {
            let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = vec![0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let _ = CloseHandle(h);
            ok.then(|| String::from_utf16_lossy(&buf[..(len as usize).min(buf.len())]))
        }
    }

    /// Когда запущен процесс, мс с 1970 года; 0 — не узнать.
    fn process_started(pid: u32) -> i64 {
        // SAFETY: дескриптор закрывается здесь же, выходные значения локальные
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return 0 };
            let (mut created, mut a, mut b, mut c) = Default::default();
            let ok = GetProcessTimes(h, &mut created, &mut a, &mut b, &mut c).is_ok();
            let _ = CloseHandle(h);
            let ticks = ((created.dwHighDateTime as i64) << 32) | created.dwLowDateTime as i64;
            // FILETIME: сотни наносекунд с 1601 года
            if ok && ticks > 0 { ticks / 10_000 - 11_644_473_600_000 } else { 0 }
        }
    }

    // ---------- иконка ----------

    /// Иконка из exe, 32×32, как data:image/png. Нет иконки — пустая строка.
    fn file_icon(path: &str) -> String {
        let file = wide(path);
        let mut name = [0u16; 260];
        if file.len() > name.len() {
            return String::new();
        }
        name[..file.len()].copy_from_slice(&file);
        let mut icons = [HICON::default()];
        // SAFETY: имя с нулём на конце; полученная иконка удаляется здесь же
        unsafe {
            PrivateExtractIconsW(&name, 0, ICON as i32, ICON as i32, Some(&mut icons), None, 0);
            if icons[0].is_invalid() {
                return String::new();
            }
            let out = icon_png(icons[0]);
            let _ = DestroyIcon(icons[0]);
            out
        }
    }

    /// Иконка класса окна (Minecraft: в самой java.exe иконка — Java).
    fn window_icon(hwnd: isize) -> String {
        // SAFETY: иконка принадлежит окну, мы её только читаем
        unsafe {
            let icon = HICON(GetClassLongPtrW(HWND(hwnd as *mut _), GCLP_HICON) as *mut _);
            if icon.is_invalid() { String::new() } else { icon_png(icon) }
        }
    }

    fn icon_png(icon: HICON) -> String {
        let mut info = ICONINFO::default();
        // SAFETY: GetIconInfo отдаёт копии картинок — их удаляем сами
        let rgba = unsafe {
            if GetIconInfo(icon, &mut info).is_err() {
                return String::new();
            }
            let color = bitmap_pixels(info.hbmColor);
            let mask = bitmap_pixels(info.hbmMask);
            let _ = DeleteObject(info.hbmColor.into());
            let _ = DeleteObject(info.hbmMask.into());
            let Some(mut px) = color else { return String::new() };
            // старые иконки без прозрачности: её задаёт отдельная маска
            let no_alpha = px.chunks_exact(4).all(|p| p[3] == 0);
            for (i, p) in px.chunks_exact_mut(4).enumerate() {
                p.swap(0, 2); // BGRA → RGBA
                if no_alpha {
                    p[3] = if mask.as_ref().is_some_and(|m| m[i * 4] != 0) { 0 } else { 255 };
                }
            }
            px
        };
        encode_png(&rgba).filter(|s| small_png(s)).unwrap_or_default()
    }

    /// Пиксели картинки 32×32 сверху вниз, BGRA.
    unsafe fn bitmap_pixels(bmp: HBITMAP) -> Option<Vec<u8>> {
        if bmp.is_invalid() {
            return None;
        }
        let mut px = vec![0u8; ICON * ICON * 4];
        let mut head = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: ICON as i32,
                biHeight: -(ICON as i32),
                biPlanes: 1,
                biBitCount: 32,
                ..Default::default()
            },
            ..Default::default()
        };
        // SAFETY: буфер ровно на ICON строк по ICON пикселей, как в заголовке
        let rows = unsafe {
            let dc = GetDC(None);
            let rows = GetDIBits(dc, bmp, 0, ICON as u32, Some(px.as_mut_ptr().cast()), &mut head, DIB_RGB_COLORS);
            ReleaseDC(None, dc);
            rows
        };
        (rows as usize == ICON).then_some(px)
    }

    fn encode_png(rgba: &[u8]) -> Option<String> {
        use base64::Engine;
        let mut out = Vec::new();
        {
            let mut enc = png::Encoder::new(&mut out, ICON as u32, ICON as u32);
            enc.set_color(png::ColorType::Rgba);
            enc.set_depth(png::BitDepth::Eight);
            enc.write_header().ok()?.write_image_data(rgba).ok()?;
        }
        Some(format!("{ICON_PREFIX}{}", base64::engine::general_purpose::STANDARD.encode(out)))
    }

    // ---------- названия ----------

    /// Игры, которые Windows уже видела на этом компьютере (пути, строчными).
    fn windows_known_games() -> HashSet<String> {
        let mut out = HashSet::new();
        let root = wide("System\\GameConfigStore\\Children");
        let value = wide("MatchedExeFullPath");
        // SAFETY: строки с нулём на конце, буферы локальные, ключ закрывается
        unsafe {
            let mut key = HKEY::default();
            if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(root.as_ptr()), None, KEY_READ, &mut key).is_err() {
                return out;
            }
            for i in 0..2000u32 {
                let mut name = [0u16; 256];
                let mut len = name.len() as u32;
                if RegEnumKeyExW(key, i, Some(PWSTR(name.as_mut_ptr())), &mut len, None, None, None, None).is_err() {
                    break;
                }
                let mut buf = [0u16; 1024];
                let mut bytes = std::mem::size_of_val(&buf) as u32;
                let got = RegGetValueW(
                    key, PCWSTR(name.as_ptr()), PCWSTR(value.as_ptr()), RRF_RT_REG_SZ, None,
                    Some(buf.as_mut_ptr().cast()), Some(&mut bytes),
                );
                if got.is_ok() {
                    let n = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
                    out.insert(String::from_utf16_lossy(&buf[..n]).to_ascii_lowercase());
                }
            }
            let _ = RegCloseKey(key);
        }
        out
    }

    /// Название из библиотеки Steam (appmanifest рядом с папкой common).
    fn steam_name(path: &str) -> Option<String> {
        let (lib, dir) = rules::steam_dirs(path)?;
        let found = std::fs::read_dir(lib).ok().and_then(|entries| {
            entries.flatten().take(5000).find_map(|e| {
                let file = e.file_name().to_string_lossy().to_ascii_lowercase();
                if !file.starts_with("appmanifest_") || !file.ends_with(".acf") {
                    return None;
                }
                let text = std::fs::read_to_string(e.path()).ok()?;
                if !rules::acf_value(&text, "installdir")?.eq_ignore_ascii_case(dir) {
                    return None;
                }
                rules::acf_value(&text, "name")
            })
        });
        Some(found.unwrap_or_else(|| dir.to_string()))
    }

    /// Название из списка установленных игр Epic Games.
    fn epic_name(key: &str) -> Option<String> {
        let data = std::env::var("ProgramData").ok()?;
        let dir = Path::new(&data).join("Epic\\EpicGamesLauncher\\Data\\Manifests");
        std::fs::read_dir(dir).ok()?.flatten().take(2000).find_map(|e| {
            if e.path().extension().is_none_or(|x| !x.eq_ignore_ascii_case("item")) {
                return None;
            }
            let v: serde_json::Value = serde_json::from_str(&std::fs::read_to_string(e.path()).ok()?).ok()?;
            let at = v["InstallLocation"].as_str()?.replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase();
            if at.is_empty() || !key.starts_with(&format!("{at}\\")) {
                return None;
            }
            v["DisplayName"].as_str().map(str::to_string)
        })
    }

    /// (описание файла, название продукта) из сведений о версии exe.
    fn version_strings(path: &str) -> (String, String) {
        let none = || (String::new(), String::new());
        let file = wide(path);
        // SAFETY: данные читаются из буфера data, пока он жив; длины даёт Windows
        unsafe {
            let size = GetFileVersionInfoSizeW(PCWSTR(file.as_ptr()), None);
            if size == 0 || size > 4 << 20 {
                return none();
            }
            let mut data = vec![0u8; size as usize];
            if GetFileVersionInfoW(PCWSTR(file.as_ptr()), None, size, data.as_mut_ptr().cast()).is_err() {
                return none();
            }
            let query = |sub: &str| -> Option<(*const u16, usize)> {
                let sub = wide(sub);
                let mut ptr = std::ptr::null_mut();
                let mut len = 0u32;
                (VerQueryValueW(data.as_ptr().cast(), PCWSTR(sub.as_ptr()), &mut ptr, &mut len).as_bool() && !ptr.is_null())
                    .then_some((ptr as *const u16, len as usize))
            };
            let mut langs = Vec::new();
            if let Some((p, bytes)) = query("\\VarFileInfo\\Translation") {
                if bytes >= 4 {
                    langs.push(format!("{:04x}{:04x}", p.read_unaligned(), p.add(1).read_unaligned()));
                }
            }
            langs.extend(["040904b0".to_string(), "040904e4".to_string(), "000004b0".to_string()]);
            let text = |field: &str| {
                langs.iter().find_map(|l| {
                    let (p, len) = query(&format!("\\StringFileInfo\\{l}\\{field}"))?;
                    let chars: Vec<u16> = (0..len.min(512)).map(|i| p.add(i).read_unaligned()).take_while(|c| *c != 0).collect();
                    let s = String::from_utf16_lossy(&chars).trim().to_string();
                    (!s.is_empty()).then_some(s)
                }).unwrap_or_default()
            };
            (text("FileDescription"), text("ProductName"))
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        /// Что видно на этом компьютере прямо сейчас:
        /// cargo test --release activity_live -- --ignored --nocapture
        #[test]
        #[ignore]
        fn activity_live() {
            let mut html = String::from("<meta charset=utf-8><body style='background:#222;color:#eee;font:13px sans-serif'>");
            let mut w = Watch::default();
            let mut show = |class: Class, path: &str| {
                let (what, a) = match class {
                    Class::Ignore => ("-", Activity::default()),
                    Class::Game(a) => ("ИГРА", a),
                };
                println!("{what} {} (иконка {} Б)  <=  {path}", a.name, a.icon.len());
                if !a.name.is_empty() {
                    html += &format!("<p><img width=16 height=16 src='{0}'> <img src='{0}'> {what}: {1}</p>", a.icon, a.name);
                }
            };
            for (pid, hwnd) in visible_windows() {
                let Some(path) = process_path(pid) else { println!("{pid}: нет доступа"); continue };
                show(w.class_of(&path, hwnd), &path);
            }
            println!("известные игры:");
            let mut known: Vec<_> = windows_known_games().into_iter().collect();
            known.sort();
            for p in known.iter().filter(|p| Path::new(p).exists()) {
                show(w.class_of(p, 0), p);
            }
            let started = Instant::now();
            let (a, running) = w.tick(&[]);
            // скрытое друзьям не показывается, а в списке настроек остаётся
            let names: Vec<String> = running.iter().map(|r| r.name.to_uppercase()).collect();
            assert_eq!(w.tick(&names), (Activity::default(), running));
            println!("статус: {} {}, проверка заняла {:?}", a.kind, a.name, started.elapsed());
            let age = chrono::Utc::now().timestamp_millis() - process_started(std::process::id());
            println!("время работы этого процесса: {age} мс");
            assert!((0..120_000).contains(&age));
            if let Ok(out) = std::env::var("ACTIVITY_HTML") {
                std::fs::write(out, html).unwrap();
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{clean_name, is_hidden, rules, small_png, Activity, ICON_PREFIX};
    use base64::Engine;

    fn png_head(w: u32, h: u32) -> String {
        let mut b = b"\x89PNG\r\n\x1a\n\0\0\0\x0dIHDR".to_vec();
        b.extend(w.to_be_bytes());
        b.extend(h.to_be_bytes());
        format!("{ICON_PREFIX}{}", base64::engine::general_purpose::STANDARD.encode(b))
    }

    #[test]
    fn hidden_games_match_by_name() {
        let hidden = vec!["Dota 2".to_string(), "Ведьмак".to_string()];
        assert!(is_hidden("dota 2", &hidden) && is_hidden("ВЕДЬМАК", &hidden));
        assert!(!is_hidden("Dota", &hidden) && !is_hidden("", &hidden));
    }

    #[test]
    fn network_activity_is_checked() {
        let a = |kind: &str, name: &str| Activity { kind: kind.into(), name: name.into(), ..Default::default() }.sanitized();
        assert_eq!(a("game", "  Dota\u{202E} 2\n").name, "Dota 2");
        assert_eq!(a("virus", "Dota 2"), Activity::default());
        assert_eq!(a("app", "Steam"), Activity::default());
        assert_eq!(a("game", " \u{200B} "), Activity::default());
        assert_eq!(a("game", &"я".repeat(5000)).name.chars().count(), 60);
        assert_eq!(clean_name("Tom Clancy's Rainbow Six® Siege™"), "Tom Clancy's Rainbow Six Siege");
    }

    #[test]
    fn network_icon_must_be_a_small_png() {
        assert!(small_png(&png_head(32, 32)));
        assert!(!small_png(&png_head(30000, 30000)));
        assert!(!small_png(&png_head(0, 32)));
        assert!(!small_png("data:image/png;base64,AAAA"));
        assert!(!small_png("data:image/svg+xml;base64,AAAA"));
        assert!(!small_png("https://example.com/a.png"));
        assert!(!small_png(&format!("{ICON_PREFIX}{}", "A".repeat(20_000))));
        // плохая иконка не отменяет название
        let a = Activity { kind: "game".into(), name: "Dota 2".into(), icon: "https://example.com/a.png".into(), ..Default::default() }.sanitized();
        assert_eq!((a.name.as_str(), a.icon.as_str()), ("Dota 2", ""));
    }

    #[test]
    fn play_time_comes_as_seconds() {
        let got = |json: &str| serde_json::from_str::<Activity>(json).unwrap().sanitized();
        let ago = |a: &Activity| (chrono::Utc::now().timestamp_millis() - a.started) / 1000;
        let a = got(r#"{"kind":"game","name":"Dota 2","secs":3600}"#);
        assert!((3600..3605).contains(&ago(&a)));
        // чужому времени запуска не верим, без секунд времени нет
        assert_eq!(got(r#"{"kind":"game","name":"Dota 2","started":5}"#).started, 0);
        assert_eq!(got(r#"{"kind":"game","name":"Dota 2","secs":99999999999}"#).started, 0);
        // повтор того же статуса ничего не меняет, перезапуск игры — меняет
        let mut same = got(r#"{"kind":"game","name":"Dota 2","secs":3605}"#);
        same.keep_start(&a);
        assert_eq!(same, a);
        let mut again = got(r#"{"kind":"game","name":"Dota 2","secs":1}"#);
        again.keep_start(&a);
        assert!(ago(&again) < 10);
    }

    #[test]
    fn steam_paths_and_manifests() {
        let p = "D:\\SteamLibrary\\steamapps\\common\\dota 2 beta\\game\\bin\\win64\\dota2.exe";
        assert_eq!(rules::steam_dirs(p), Some(("D:\\SteamLibrary\\steamapps", "dota 2 beta")));
        assert_eq!(rules::steam_dirs("C:\\Games\\x.exe"), None);
        let acf = "\"AppState\"\n{\n\t\"appid\"\t\t\"570\"\n\t\"name\"\t\t\"Dota 2\"\n\t\"installdir\"\t\t\"dota 2 beta\"\n}";
        assert_eq!(rules::acf_value(acf, "name").as_deref(), Some("Dota 2"));
        assert_eq!(rules::acf_value(acf, "installdir").as_deref(), Some("dota 2 beta"));
        assert_eq!(rules::acf_value(acf, "нет"), None);
    }

    #[test]
    fn games_apps_and_system_windows() {
        let win = "C:\\Windows";
        assert!(rules::ignored("C:\\WINDOWS\\explorer.exe", win));
        assert!(rules::ignored("D:\\Steam\\steamapps\\common\\wallpaper_engine\\wallpaper64.exe", win));
        assert!(!rules::ignored("C:\\Windows Games\\game.exe", win));
        assert!(rules::looks_like_game("D:\\Steam\\steamapps\\common\\Rust\\RustClient.exe", false));
        assert!(rules::looks_like_game("B:\\Game\\Factorio\\factorio.exe", true));
        assert!(!rules::looks_like_game("B:\\Game\\Factorio\\factorio.exe", false));
        assert!(!rules::looks_like_game("C:\\Steam\\steamapps\\common\\Blender\\blender.exe", true));
    }

    #[test]
    fn readable_names() {
        assert_eq!(rules::pretty("C:\\x\\GitHubDesktop.exe", "Electron", "GitHub Desktop"), "GitHub Desktop");
        assert_eq!(rules::pretty("C:\\x\\Abyss-Win64-Shipping.exe", "BootstrapPackagedGame", ""), "Abyss");
        assert_eq!(rules::pretty("C:\\x\\foo.exe", "foo.exe", "Bar"), "foo");
        assert_eq!(rules::pretty("C:\\x\\steamwebhelper.exe", "Steam Client WebHelper", ""), "Steam");
    }
}
