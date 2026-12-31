use crate::state::{AppState, Settings};
use std::fs;

/// Записать файл целиком или не трогать вовсе: сначала во временный рядом,
/// потом переименовать поверх. Обычная запись при сбое питания или падении
/// оставляла обрезанный JSON — настройки и контакты молча сбрасывались.
/// Содержимое шифруется (secure.rs): читать — через `secure::read`.
pub fn write_atomic(path: &std::path::Path, data: impl AsRef<[u8]>) -> std::io::Result<()> {
    let data = crate::secure::encode(data.as_ref())?;
    use std::sync::atomic::{AtomicU64, Ordering};
    static N: AtomicU64 = AtomicU64::new(0);
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let tmp = path.with_file_name(format!(".{name}.{}-{}.tmp", std::process::id(), N.fetch_add(1, Ordering::Relaxed)));
    {
        use std::io::Write;
        let mut f = fs::File::create(&tmp)?;
        f.write_all(&data)?;
        f.sync_all()?;
    }
    // антивирус или поиск Windows могут ненадолго держать старый файл
    let mut last = None;
    for _ in 0..5 {
        match fs::rename(&tmp, path) {
            Ok(()) => return Ok(()),
            Err(e) => last = Some(e),
        }
        std::thread::sleep(std::time::Duration::from_millis(40));
    }
    let _ = fs::remove_file(&tmp);
    Err(last.unwrap_or_else(|| std::io::Error::other("rename failed")))
}

/// Отдельный экземпляр для проверок (переменная `SAFEDROP_DATA_DIR`): своя
/// папка данных, можно запустить рядом с обычным SafeDrop. Ярлык «Пуск»,
/// меню Проводника и автозапуск основной установки он не трогает.
pub fn test_instance_dir() -> Option<std::path::PathBuf> {
    std::env::var_os("SAFEDROP_DATA_DIR").filter(|v| !v.is_empty()).map(std::path::PathBuf::from)
}

pub fn app_dir() -> std::path::PathBuf {
    if let Some(dir) = test_instance_dir() {
        return dir;
    }
    #[cfg(target_os = "android")]
    return crate::mobile::data_dir();
    #[cfg(not(target_os = "android"))]
    dirs::config_dir()
        .map(|p| p.join("safedrop"))
        .unwrap_or(std::path::PathBuf::from("./safedrop-data"))
}

pub fn load_settings(state: &AppState) {
    let path = state.settings_path();
    if let Ok(data) = crate::secure::read_to_string(&path) {
        if let Ok(mut s) = serde_json::from_str::<Settings>(&data) {
            // an old or hand-edited file without a folder would save files
            // into the working directory
            if s.loaddrop_dir.trim().is_empty() {
                s.loaddrop_dir = Settings::default().loaddrop_dir;
            }
            // до 0.3.36 на Linux имя ПК не читалось и всегда было «My-PC»
            #[cfg(not(windows))]
            if s.device_name == "My-PC" {
                s.device_name = Settings::default().device_name;
            }
            crate::state::set_lang(&s.language);
            if let Ok(mut g) = state.settings.try_lock() {
                *g = s;
            }
        }
    }
    // ensure LoadDrop exists
    if let Ok(g) = state.settings.try_lock() {
        let _ = fs::create_dir_all(&g.loaddrop_dir);
    }
    let _ = fs::create_dir_all(state.app_dir.clone());
}

/// The persist helpers are sync and called from many places; a plain
/// `try_lock` silently dropped the write whenever a background task held the
/// lock for a moment. Retry for up to half a second instead.
pub fn try_lock_briefly<T>(m: &tokio::sync::Mutex<T>) -> Option<tokio::sync::MutexGuard<'_, T>> {
    for _ in 0..100 {
        if let Ok(g) = m.try_lock() {
            return Some(g);
        }
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    None
}

static CHAT_APP: std::sync::OnceLock<tauri::AppHandle> = std::sync::OnceLock::new();
static CHATS_DIRTY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

pub fn init_chat_saver(app: &tauri::AppHandle) {
    let _ = CHAT_APP.set(app.clone());
}

/// История лежит в `chats/` (по файлу на чат) и `media/` (картинки), см.
/// chatstore.rs. Пачка изменений превращается в одну фоновую запись примерно
/// через 0,4 с, и пишутся только изменившиеся чаты.
pub fn save_chats_soon(state: &AppState) {
    use std::sync::atomic::Ordering;
    // свои другие устройства (ПК и телефон одного аккаунта) получат изменения
    crate::own::changed();
    let Some(app) = CHAT_APP.get() else { save_chats_now(state); return };
    if CHATS_DIRTY.swap(true, Ordering::SeqCst) {
        return; // запись уже запланирована и увидит это изменение
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        use tauri::Manager;
        tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        CHATS_DIRTY.store(false, Ordering::SeqCst);
        let state = app.state::<AppState>();
        // под замком — только снимок (хеши и копии изменившихся чатов),
        // запись на диск уже без него
        let snap = crate::chatstore::snapshot(&*state.chats.lock().await);
        let dir = state.app_dir.clone();
        let _ = tauri::async_runtime::spawn_blocking(move || crate::chatstore::write(&dir, snap)).await;
    });
}

/// Synchronous save (app exit, or before the saver is set up).
pub fn save_chats_now(state: &AppState) {
    if let Some(g) = try_lock_briefly(&state.chats) {
        let snap = crate::chatstore::snapshot(&g);
        drop(g);
        crate::chatstore::write(&state.app_dir, snap);
    }
}

pub fn persist_settings(state: &AppState) {
    if let Some(g) = try_lock_briefly(&state.settings) {
        let _ = fs::create_dir_all(&state.app_dir);
        if let Ok(data) = serde_json::to_string_pretty(&*g) {
            let _ = write_atomic(&state.settings_path(), data);
        }
        let _ = fs::create_dir_all(&g.loaddrop_dir);
    }
}

pub fn load_peers(state: &AppState) {
    use crate::state::Peer;
    use std::collections::HashMap;
    let path = state.peers_path();
    if let Ok(data) = crate::secure::read_to_string(&path) {
        if let Ok(list) = serde_json::from_str::<Vec<Peer>>(&data) {
            if let Ok(mut g) = state.peers.try_lock() {
                *g = list.into_iter().map(|p| (p.ip.clone(), p)).collect::<HashMap<_, _>>();
                crate::ident::sync(&g);
            }
        }
    }
}

static PEERS_DIRTY: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
static PEERS_SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
/// (номер последнего записанного снимка, хеш его содержимого)
static PEERS_WRITTEN: std::sync::Mutex<(u64, u64)> = std::sync::Mutex::new((0, 0));

/// Снимок контактов под их замком: маршруты обновляются, снимок получает
/// номер — более старый снимок никогда не перезапишет более новый.
fn peers_snapshot(g: &std::collections::HashMap<String, crate::state::Peer>) -> (u64, Vec<crate::state::Peer>) {
    crate::ident::sync(g);
    let seq = PEERS_SEQ.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    (seq, g.values().cloned().collect())
}

/// Запись снимка (без замка контактов). Неизменившийся файл не переписывается.
fn write_peers(path: &std::path::Path, seq: u64, list: &[crate::state::Peer]) {
    use std::hash::{Hash, Hasher};
    let Ok(data) = serde_json::to_string_pretty(list) else { return };
    let mut h = std::collections::hash_map::DefaultHasher::new();
    data.hash(&mut h);
    let hash = h.finish();
    let mut w = PEERS_WRITTEN.lock().unwrap_or_else(|e| e.into_inner());
    if seq <= w.0 {
        return; // уже записан более свежий снимок
    }
    w.0 = seq;
    if hash == w.1 {
        return;
    }
    if write_atomic(path, data).is_ok() {
        w.1 = hash;
    }
}

/// Раньше каждый вызов ждал замок контактов (засыпая поток tokio до 0,5 с) и
/// синхронно писал peers.json под этим замком — сканирование раз в 30 с,
/// проверка связи раз в 2 с и сетевые кадры делали это постоянно. Теперь
/// маршруты обновляются сразу, если замок свободен, а пачка изменений
/// превращается в одну фоновую запись примерно через 0,25 с.
pub fn persist_peers(state: &AppState) {
    use std::sync::atomic::Ordering;
    let Some(app) = CHAT_APP.get() else { persist_peers_now(state); return };
    if let Ok(g) = state.peers.try_lock() {
        crate::ident::sync(&g);
    } else {
        // замок занят (часто — самим вызывающим): маршруты обновим, как только
        // он освободится, не дожидаясь отложенной записи
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            use tauri::Manager;
            let state = app.state::<AppState>();
            crate::ident::sync(&*state.peers.lock().await);
        });
    }
    if PEERS_DIRTY.swap(true, Ordering::SeqCst) {
        return; // запись уже запланирована и увидит это изменение
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        use tauri::Manager;
        tokio::time::sleep(std::time::Duration::from_millis(250)).await;
        PEERS_DIRTY.store(false, Ordering::SeqCst);
        let state = app.state::<AppState>();
        let (seq, list) = {
            let g = state.peers.lock().await;
            peers_snapshot(&g)
        };
        let path = state.peers_path();
        let _ = tauri::async_runtime::spawn_blocking(move || write_peers(&path, seq, &list)).await;
    });
}

/// Синхронная запись контактов (выход из программы, сброс).
pub fn persist_peers_now(state: &AppState) {
    if let Some(g) = try_lock_briefly(&state.peers) {
        let (seq, list) = peers_snapshot(&g);
        drop(g);
        write_peers(&state.peers_path(), seq, &list);
    }
}

/// Android: автозапуска нет (приложение запускает пользователь).
#[cfg(target_os = "android")]
pub fn apply_autostart(_enabled: bool) -> Result<(), String> {
    Ok(())
}

/// Linux autostart: ~/.config/autostart/safedrop.desktop (XDG).
#[cfg(not(any(windows, target_os = "android")))]
pub fn apply_autostart(enabled: bool) -> Result<(), String> {
    let dir = dirs::config_dir().ok_or("no config dir")?.join("autostart");
    let file = dir.join("safedrop.desktop");
    if enabled {
        // Electron: current_exe — ядро без окна, запускать надо оболочку
        // (/usr/bin/safedrop передаёт свой путь в SAFEDROP_LAUNCHER)
        let launcher = std::env::var_os("SAFEDROP_LAUNCHER")
            .map(std::path::PathBuf::from)
            .filter(|path| path.is_absolute());
        if launcher.is_none() && std::env::var("SAFEDROP_ELECTRON_CORE").as_deref() == Ok("1") {
            return Err("Автозапуск: неизвестно, как запускать SafeDrop (нет SAFEDROP_LAUNCHER)".into());
        }
        // AppImage: current_exe — временная точка монтирования, запускать надо сам образ
        let exe = launcher
            .or_else(|| std::env::var_os("APPIMAGE").map(std::path::PathBuf::from).filter(|path| path.is_absolute()))
            .map_or_else(|| std::env::current_exe().map_err(|e| e.to_string()), Ok)?;
        let exec = desktop_exec(&exe)?;
        let content = format!(
            "[Desktop Entry]\nType=Application\nName=SafeDrop\nExec={exec}\nIcon=safedrop\nX-GNOME-Autostart-enabled=true\n"
        );
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        use std::io::Write;
        let mut tmp = tempfile::NamedTempFile::new_in(&dir).map_err(|e| e.to_string())?;
        tmp.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
        tmp.persist(&file).map_err(|e| e.to_string())?;
    } else {
        match fs::remove_file(&file) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(e.to_string()),
        }
    }
    Ok(())
}

#[cfg(not(any(windows, target_os = "android")))]
fn desktop_exec(exe: &std::path::Path) -> Result<String, String> {
    let exe = exe.to_str().ok_or("Путь для автозапуска должен быть в UTF-8")?;
    if exe.contains('=') || exe.chars().any(char::is_control) {
        return Err("Путь содержит символы, которые нельзя записать в Exec для автозапуска".into());
    }
    // GIO проверяет первый аргумент до подстановки %%. env запускает путь как аргумент.
    // Сначала экранирование аргумента Exec, затем обратных косых в значении .desktop.
    let quoted = exe.replace('\\', "\\\\").replace('"', "\\\"")
        .replace('$', "\\$").replace('\x60', "\\\x60").replace('%', "%%");
    Ok(format!("env -- \"{}\"", quoted.replace('\\', "\\\\")))
}

/// Автозапуск Windows: значение SafeDrop в разделе Run текущего пользователя. Удаление программы
/// стирает его само (установщик Tauri чистит значение с именем продукта).
#[cfg(windows)]
pub fn apply_autostart(enabled: bool) -> Result<(), String> {
    // проверочный экземпляр не трогает автозапуск установленного SafeDrop
    if test_instance_dir().is_some() {
        return Ok(());
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let command = format!("\"{}\"", exe.display());
    set_run_value(r"Software\Microsoft\Windows\CurrentVersion\Run", enabled.then_some(command.as_str()))
}

#[cfg(windows)]
fn set_run_value(key: &str, command: Option<&str>) -> Result<(), String> {
    use windows::core::HSTRING;
    use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
    use windows::Win32::System::Registry::{RegDeleteKeyValueW, RegSetKeyValueW, HKEY_CURRENT_USER, REG_SZ};
    let (key, name) = (HSTRING::from(key), HSTRING::from("SafeDrop"));
    match command {
        Some(command) => {
            let wide: Vec<u16> = command.encode_utf16().chain(Some(0)).collect();
            let bytes = (wide.len() * 2) as u32;
            unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, &key, &name, REG_SZ.0, Some(wide.as_ptr().cast()), bytes) }
                .ok().map_err(|e| e.to_string())
        }
        None => {
            let r = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, &key, &name) };
            if r == ERROR_FILE_NOT_FOUND { return Ok(()); }
            r.ok().map_err(|e| e.to_string())
        }
    }
}

#[cfg(all(test, windows))]
mod autostart_tests {
    use super::set_run_value;

    #[test]
    fn run_value_is_written_and_removed() {
        // отдельный ключ: настоящий автозапуск тест не трогает
        let key = format!(r"Software\SafeDrop-test-{}", std::process::id());
        let query = || {
            let out = std::process::Command::new("reg").args(["query", &format!(r"HKCU\{key}"), "/v", "SafeDrop"]).output().unwrap();
            out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
        };
        set_run_value(&key, Some(r#""C:\Program Files\SafeDrop\safedrop.exe""#)).unwrap();
        assert!(query().unwrap().contains(r#""C:\Program Files\SafeDrop\safedrop.exe""#));
        set_run_value(&key, None).unwrap();
        assert!(query().is_none());
        set_run_value(&key, None).unwrap(); // уже выключен — не ошибка
        let _ = std::process::Command::new("reg").args(["delete", &format!(r"HKCU\{key}"), "/f"]).output();
    }
}

#[cfg(test)]
mod peers_write_tests {
    use super::write_peers;

    #[test]
    fn older_snapshot_never_overwrites_newer() {
        let dir = std::env::temp_dir().join(format!("safedrop-peers-test-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let path = dir.join("peers.json");
        let _ = std::fs::remove_file(&path);
        write_peers(&path, 10, &[]);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "[]");
        std::fs::write(&path, "newer").unwrap();
        write_peers(&path, 9, &[]); // старый снимок пришёл поздно — пропустить
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "newer");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod atomic_tests {
    #[test]
    fn atomic_write_replaces_whole_file_and_leaves_no_temp() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("settings.json");
        super::write_atomic(&p, "first").unwrap();
        super::write_atomic(&p, "second").unwrap();
        assert_eq!(std::fs::read_to_string(&p).unwrap(), "second");
        let names: Vec<String> = std::fs::read_dir(dir.path()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().to_string()).collect();
        assert_eq!(names, vec!["settings.json".to_string()]);
    }
}
