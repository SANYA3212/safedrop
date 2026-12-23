//! Обновления с GitHub. Раз в минуту (галочка «Искать обновления») приложение
//! смотрит, куда ведёт `github.com/<репо>/releases/latest`: GitHub отвечает
//! переадресацией на `/releases/tag/v<версия>`, и это не тратит лимит GitHub API.
//! Установщик качается по постоянной ссылке `/releases/download/v<версия>/
//! SafeDrop_<версия>_x64-setup.exe` и ставится, только если встроенная подпись
//! SafeDrop верна (`updsig`) и версия в подписи совпадает с ожидаемой —
//! подменённый файл или чужой ключ не пройдут, как и при обновлении по P2P.
//!
//! Android обновляется отдельно от Windows: только выпусками ветки `android-beta`
//! с тегом `v<версия>-android` и файлом `SafeDrop_<версия>_android-arm64.apk`.
//! `/releases/latest` ведёт на выпуск для Windows, поэтому выпуски Android
//! ищутся в ленте. Подпись APK сверяется с подписью установленного SafeDrop
//! (`AppUpdate.kt`), и ещё раз её проверяет сам Android при установке.

use std::path::PathBuf;
use std::sync::{Arc, OnceLock};
use std::time::Duration;
use tauri::Emitter;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const REPO: &str = "SANYA3212/safedrop";
/// Установщик ~10 МБ; всё намного больше — не наш файл.
const MAX_DOWNLOAD: usize = 200 * 1024 * 1024;
const MAX_HEAD: usize = 64 * 1024;
/// Лента выпусков — около 40 КБ, вместе с описаниями.
const MAX_FEED: usize = 4 * 1024 * 1024;

fn tls() -> Result<Arc<rustls::ClientConfig>, String> {
    static CFG: OnceLock<Arc<rustls::ClientConfig>> = OnceLock::new();
    if let Some(c) = CFG.get() {
        return Ok(c.clone());
    }
    let provider = Arc::new(rustls::crypto::ring::default_provider());
    #[cfg(target_os = "android")]
    {
        // до хранилища сертификатов Android из Rust не достать без Java-части,
        // поэтому корневые сертификаты (список Mozilla) — в самой программе
        let roots = rustls::RootCertStore { roots: webpki_roots::TLS_SERVER_ROOTS.to_vec() };
        let cfg = rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| e.to_string())?
            .with_root_certificates(roots)
            .with_no_client_auth();
        Ok(CFG.get_or_init(|| Arc::new(cfg)).clone())
    }
    #[cfg(not(target_os = "android"))]
    {
        use rustls_platform_verifier::BuilderVerifierExt;
        // сертификаты сайта проверяет хранилище Windows, как в браузере
        let cfg = rustls::ClientConfig::builder_with_provider(provider)
            .with_safe_default_protocol_versions()
            .map_err(|e| e.to_string())?
            .with_platform_verifier()
            .map_err(|e| e.to_string())?
            .with_no_client_auth();
        Ok(CFG.get_or_init(|| Arc::new(cfg)).clone())
    }
}

struct Resp {
    status: u16,
    location: Option<String>,
    body: Vec<u8>,
}

/// Одна загрузка по HTTPS (HTTP/1.1, без переадресаций). Переадресация
/// возвращается как есть: тело не читается.
async fn get(url: &tauri::Url, limit: usize, mut progress: impl FnMut(usize, Option<usize>)) -> Result<Resp, String> {
    if url.scheme() != "https" {
        return Err("обновления — только по https".into());
    }
    let host = url.host_str().ok_or("нет адреса сервера")?.to_string();
    let port = url.port().unwrap_or(443);
    let mut path = url.path().to_string();
    if let Some(q) = url.query() {
        path.push('?');
        path.push_str(q);
    }
    let step = Duration::from_secs(30);
    let tcp = tokio::time::timeout(step, tokio::net::TcpStream::connect((host.as_str(), port)))
        .await
        .map_err(|_| "GitHub не отвечает".to_string())?
        .map_err(|e| format!("нет связи с GitHub: {e}"))?;
    let name = rustls::pki_types::ServerName::try_from(host.clone()).map_err(|e| e.to_string())?;
    let mut s = tokio::time::timeout(step, tokio_rustls::TlsConnector::from(tls()?).connect(name, tcp))
        .await
        .map_err(|_| "GitHub не отвечает".to_string())?
        .map_err(|e| format!("защищённое соединение с {host} не установлено: {e}"))?;
    let req = format!(
        "GET {path} HTTP/1.1\r\nHost: {host}\r\nUser-Agent: SafeDrop/{}\r\nAccept: */*\r\nAccept-Encoding: identity\r\nConnection: close\r\n\r\n",
        crate::app_version()
    );
    s.write_all(req.as_bytes()).await.map_err(|e| e.to_string())?;

    // заголовки
    let mut buf = Vec::with_capacity(16 * 1024);
    let mut chunk = vec![0u8; 64 * 1024];
    let head_end = loop {
        if let Some(i) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
            break i + 4;
        }
        if buf.len() > MAX_HEAD {
            return Err("слишком длинный ответ сервера".into());
        }
        let n = tokio::time::timeout(step, s.read(&mut chunk)).await.map_err(|_| "GitHub не отвечает".to_string())?.map_err(|e| e.to_string())?;
        if n == 0 {
            return Err("сервер оборвал ответ".into());
        }
        buf.extend_from_slice(&chunk[..n]);
    };
    let head = String::from_utf8_lossy(&buf[..head_end]).to_string();
    let mut lines = head.split("\r\n");
    let status: u16 = lines
        .next()
        .and_then(|l| l.split_whitespace().nth(1))
        .and_then(|c| c.parse().ok())
        .ok_or("непонятный ответ сервера")?;
    let mut length: Option<usize> = None;
    let mut chunked = false;
    let mut location = None;
    for l in lines {
        let Some((k, v)) = l.split_once(':') else { continue };
        let v = v.trim();
        match k.trim().to_ascii_lowercase().as_str() {
            "content-length" => length = v.parse().ok(),
            "transfer-encoding" => chunked = v.to_ascii_lowercase().contains("chunked"),
            "location" => location = Some(v.to_string()),
            _ => {}
        }
    }
    if (300..400).contains(&status) || status >= 400 {
        return Ok(Resp { status, location, body: Vec::new() });
    }
    if length.is_some_and(|n| n > limit) {
        return Err("файл обновления слишком большой".into());
    }

    // тело
    let mut body = buf[head_end..].to_vec();
    let want = if chunked { None } else { length };
    progress(body.len(), want);
    loop {
        if want.is_some_and(|n| body.len() >= n) {
            break;
        }
        let n = match tokio::time::timeout(step, s.read(&mut chunk)).await.map_err(|_| "загрузка остановилась".to_string())? {
            Ok(n) => n,
            // сервер закрыл соединение без close_notify: для ответа без длины это конец
            Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof && want.is_none() => 0,
            Err(e) => return Err(e.to_string()),
        };
        if n == 0 {
            break;
        }
        body.extend_from_slice(&chunk[..n]);
        if body.len() > limit + 64 * 1024 {
            return Err("файл обновления слишком большой".into());
        }
        progress(body.len(), want);
    }
    if let Some(n) = want {
        if body.len() < n {
            return Err("загрузка оборвалась".into());
        }
        body.truncate(n);
    }
    if chunked {
        body = dechunk(&body)?;
    }
    Ok(Resp { status, location, body })
}

/// Тело `Transfer-Encoding: chunked` → обычные байты.
fn dechunk(mut data: &[u8]) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let eol = data.windows(2).position(|w| w == b"\r\n").ok_or("повреждённый ответ")?;
        let size_txt = std::str::from_utf8(&data[..eol]).map_err(|_| "повреждённый ответ")?;
        let size = usize::from_str_radix(size_txt.split(';').next().unwrap_or("").trim(), 16).map_err(|_| "повреждённый ответ")?;
        data = &data[eol + 2..];
        if size == 0 {
            return Ok(out);
        }
        if data.len() < size + 2 {
            return Err("загрузка оборвалась".into());
        }
        out.extend_from_slice(&data[..size]);
        data = &data[size + 2..];
    }
}

/// `…/releases/tag/v0.3.39` → `0.3.39`.
fn version_from_tag_url(location: &str) -> Option<String> {
    let tag = location.split("/releases/tag/").nth(1)?.split(['?', '#', '/']).next()?;
    let ver = tag.strip_prefix('v').unwrap_or(tag);
    let ok = ver.split('.').count() == 3 && ver.split('.').all(|p| !p.is_empty() && p.len() <= 5 && p.chars().all(|c| c.is_ascii_digit()));
    ok.then(|| ver.to_string())
}

/// Переадресация только на GitHub и его хранилище файлов, только https.
fn allowed_redirect(u: &tauri::Url) -> bool {
    u.scheme() == "https"
        && u.host_str().is_some_and(|h| h == "github.com" || h.ends_with(".githubusercontent.com"))
}

/// `…/releases/tag/v0.3.53-android` → `0.3.53`. Выпуски для Windows — не наши.
#[cfg(any(target_os = "android", test))]
fn android_version_from_tag_url(location: &str) -> Option<String> {
    let tag = location.split("/releases/tag/").nth(1)?.split(['?', '#', '/']).next()?;
    version_from_tag_url(&format!("/releases/tag/{}", tag.strip_suffix("-android")?))
}

/// Версии выпусков Android из ленты GitHub, без повторов.
#[cfg(any(target_os = "android", test))]
fn android_versions(feed: &str) -> std::collections::HashSet<String> {
    feed.split("href=\"").skip(1).filter_map(|s| android_version_from_tag_url(s.split('"').next()?)).collect()
}

/// Версия из `tauri.conf.json` ветки.
#[cfg(any(target_os = "android", test))]
fn version_from_conf(conf: &str) -> Option<String> {
    let v = serde_json::from_str::<serde_json::Value>(conf).ok()?.get("version")?.as_str()?.to_string();
    version_from_tag_url(&format!("/releases/tag/v{v}"))
}

/// Последний выпуск Android и сколько их вышло после `current`. В ленте только
/// 10 последних выпусков: если они все для Windows, версию называет ветка
/// `android-beta`, а выпуск с этой версией должен уже существовать.
#[cfg(target_os = "android")]
async fn latest_android(current: &str) -> Result<(String, usize), String> {
    use std::cmp::Ordering::Greater;
    let parse = |u: String| tauri::Url::parse(&u).map_err(|e| e.to_string());
    let r = get(&parse(format!("https://github.com/{REPO}/releases.atom"))?, MAX_FEED, |_, _| {}).await?;
    if r.status != 200 {
        return Err(format!("GitHub ответил {}", r.status));
    }
    let all = android_versions(&String::from_utf8_lossy(&r.body));
    if let Some(latest) = all.iter().max_by(|a, b| crate::transfer::cmp_ver(a, b)) {
        let behind = all.iter().filter(|v| crate::transfer::cmp_ver(v, current) == Greater).count();
        return Ok((latest.clone(), behind));
    }
    let r = get(&parse(format!("https://raw.githubusercontent.com/{REPO}/android-beta/src-tauri/tauri.conf.json"))?, MAX_HEAD, |_, _| {}).await?;
    if let Some(v) = version_from_conf(&String::from_utf8_lossy(&r.body)).filter(|v| crate::transfer::cmp_ver(v, current) == Greater) {
        let apk = get(&parse(asset_url(&v))?, MAX_HEAD, |_, _| {}).await?;
        if (300..400).contains(&apk.status) {
            return Ok((v, 1));
        }
    }
    Ok((current.to_string(), 0))
}

/// Имя установщика этой системы в выпуске и постоянная ссылка на него.
fn asset_name(version: &str) -> String {
    if cfg!(target_os = "android") { format!("SafeDrop_{version}_android-arm64.apk") } else { format!("SafeDrop_{version}_x64-setup.exe") }
}
fn asset_url(version: &str) -> String {
    let suffix = if cfg!(target_os = "android") { "-android" } else { "" };
    format!("https://github.com/{REPO}/releases/download/v{version}{suffix}/{}", asset_name(version))
}

#[cfg(not(target_os = "android"))]
async fn latest_version() -> Result<String, String> {
    let url = tauri::Url::parse(&format!("https://github.com/{REPO}/releases/latest")).map_err(|e| e.to_string())?;
    let r = get(&url, MAX_HEAD, |_, _| {}).await?;
    if !(300..400).contains(&r.status) {
        return Err(format!("GitHub ответил {}", r.status));
    }
    r.location
        .as_deref()
        .and_then(version_from_tag_url)
        .ok_or_else(|| "на GitHub нет выпусков SafeDrop".to_string())
}

#[cfg(target_os = "android")]
pub fn download_dir() -> PathBuf {
    crate::mobile::data_dir().join("updates")
}
#[cfg(not(target_os = "android"))]
fn download_dir() -> PathBuf {
    std::env::temp_dir().join("safedrop-updates").join("github")
}

/// Убрать скачанные установщики (сброс настроек).
pub fn clear_downloads() {
    let _ = std::fs::remove_dir_all(download_dir());
}

/// Сколько выпусков вышло после `current`, не считая тех, что новее `latest`.
/// `feed` — лента выпусков GitHub (последние 10). Выпуски Android
/// (`v0.3.48-android`) — не наши: `version_from_tag_url` их не признаёт.
#[cfg(not(target_os = "android"))]
fn releases_behind(feed: &str, current: &str, latest: &str) -> usize {
    use std::cmp::Ordering::Greater;
    let newer: std::collections::HashSet<String> = feed
        .split("href=\"")
        .skip(1)
        .filter_map(|s| version_from_tag_url(s.split('"').next()?))
        .filter(|v| crate::transfer::cmp_ver(v, current) == Greater && crate::transfer::cmp_ver(v, latest) != Greater)
        .collect();
    newer.len()
}

/// На сколько выпусков отстаём. Лента не открылась — 1: просто покажем кнопку.
#[cfg(not(target_os = "android"))]
async fn behind(current: &str, latest: &str) -> usize {
    let Ok(url) = tauri::Url::parse(&format!("https://github.com/{REPO}/releases.atom")) else { return 1 };
    match get(&url, MAX_FEED, |_, _| {}).await {
        Ok(r) if r.status == 200 => releases_behind(&String::from_utf8_lossy(&r.body), current, latest).max(1),
        _ => 1,
    }
}

/// Игра, кино или показ слайдов на весь экран.
#[cfg(windows)]
fn fullscreen_app() -> bool {
    use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN};
    unsafe { SHQueryUserNotificationState() }
        .is_ok_and(|s| s == QUNS_BUSY || s == QUNS_RUNNING_D3D_FULL_SCREEN || s == QUNS_PRESENTATION_MODE)
}
#[cfg(not(windows))]
fn fullscreen_app() -> bool {
    false
}

/// Нельзя обновляться без спроса прямо сейчас: идёт передача файла, открыт
/// браузер, запущена игра или что-то на весь экран. Звонок и набор сообщения
/// проверяет интерфейс.
#[tauri::command]
pub async fn update_busy(state: tauri::State<'_, crate::state::AppState>) -> Result<bool, String> {
    let transfer = state.transfers.lock().await.iter().any(|t| t.status == "active" || t.status == "waiting_accept");
    #[cfg(not(target_os = "android"))]
    let browser = crate::ytbrowse::is_open();
    #[cfg(target_os = "android")]
    let browser = false;
    Ok(transfer || browser || fullscreen_app() || !crate::activity::running_games().await.is_empty())
}

/// Есть ли на GitHub версия новее этой: {current, latest, available, behind}.
#[tauri::command]
pub async fn check_github_update() -> Result<serde_json::Value, String> {
    let current = crate::app_version();
    #[cfg(target_os = "android")]
    let (latest, behind) = latest_android(&current).await?;
    #[cfg(not(target_os = "android"))]
    let latest = latest_version().await?;
    let available = crate::transfer::cmp_ver(&latest, &current) == std::cmp::Ordering::Greater;
    #[cfg(not(target_os = "android"))]
    let behind = if available { behind(&current, &latest).await } else { 0 };
    Ok(serde_json::json!({ "current": current, "latest": latest, "available": available, "behind": behind }))
}

/// Скачать установщик версии `version` и проверить подпись. Возвращает путь
/// к файлу для `apply_update`. Ход загрузки — событие `safedrop-gh-update-progress`.
#[tauri::command]
pub async fn download_github_update(app: tauri::AppHandle, version: String) -> Result<String, String> {
    if cfg!(not(any(windows, target_os = "android"))) {
        return Err("Обновление с GitHub работает только в Windows и Android".into());
    }
    let version = version.trim().to_string();
    if version_from_tag_url(&format!("/releases/tag/v{version}")).as_deref() != Some(version.as_str()) {
        return Err("неверный номер версии".into());
    }
    if crate::transfer::cmp_ver(&version, &crate::app_version()) != std::cmp::Ordering::Greater {
        return Err(format!("версия {version} не новее установленной"));
    }
    // Повторное нажатие (или заново открытая страница) не качает второй раз:
    // ждёт первую загрузку и берёт её файл, если он проходит ту же проверку.
    #[cfg(target_os = "android")]
    static ONE: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    #[cfg(target_os = "android")]
    let _one = ONE.lock().await;
    #[cfg(target_os = "android")]
    {
        let ready = download_dir().join(asset_name(&version));
        if ready.is_file() && crate::mobile::update_verify(app.clone(), &ready, &version).await.is_ok() {
            return Ok(ready.to_string_lossy().to_string());
        }
    }
    let mut last: Option<std::time::Instant> = None;
    let emit = |done: usize, total: Option<usize>| {
        let finished = total.is_some_and(|t| done >= t);
        if finished || last.is_none_or(|t| t.elapsed() >= Duration::from_millis(200)) {
            last = Some(std::time::Instant::now());
            let _ = app.emit("safedrop-gh-update-progress", serde_json::json!({ "done": done, "total": total }));
        }
    };
    let body = fetch_installer(&version, emit).await?;
    #[cfg(target_os = "android")]
    {
        let path = save_asset(&download_dir(), &version, &body)?;
        if let Err(e) = crate::mobile::update_verify(app.clone(), &path, &version).await {
            let _ = std::fs::remove_file(&path);
            return Err(e);
        }
        Ok(path.to_string_lossy().to_string())
    }
    #[cfg(not(target_os = "android"))]
    save_verified(&download_dir(), &version, &body).map(|p| p.to_string_lossy().to_string())
}

/// Установщик версии `version` с GitHub (с переадресациями только на GitHub).
async fn fetch_installer(version: &str, mut progress: impl FnMut(usize, Option<usize>)) -> Result<Vec<u8>, String> {
    let file = asset_name(version);
    let mut url = tauri::Url::parse(&asset_url(version)).map_err(|e| e.to_string())?;
    for _ in 0..6 {
        let r = tokio::time::timeout(Duration::from_secs(600), get(&url, MAX_DOWNLOAD, &mut progress))
            .await
            .map_err(|_| "загрузка заняла больше 10 минут".to_string())??;
        if (300..400).contains(&r.status) {
            let next = r.location.ok_or("GitHub не сказал, где файл")?;
            let next = url.join(&next).map_err(|e| e.to_string())?;
            if !allowed_redirect(&next) {
                return Err(format!("GitHub отправил на чужой адрес: {}", next.host_str().unwrap_or("?")));
            }
            url = next;
            continue;
        }
        if r.status != 200 {
            return Err(if r.status == 404 { format!("в выпуске v{version} нет {file}") } else { format!("GitHub ответил {}", r.status) });
        }
        return Ok(r.body);
    }
    Err("слишком много переадресаций".into())
}

/// Сохранить скачанное в `dir` под именем из выпуска; прежние файлы убрать.
fn save_asset(dir: &std::path::Path, version: &str, body: &[u8]) -> Result<PathBuf, String> {
    let file = asset_name(version);
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    // прежние скачанные версии больше не нужны
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let _ = std::fs::remove_file(e.path());
        }
    }
    let path = dir.join(&file);
    let part = dir.join(format!("{file}.part"));
    std::fs::write(&part, body).map_err(|e| e.to_string())?;
    std::fs::rename(&part, &path).map_err(|e| e.to_string())?;
    Ok(path)
}

/// Сохранить установщик в `dir` и проверить подпись той же функцией, что и
/// установщик, присланный по P2P. Версия в подписи должна быть `version`.
#[cfg(not(target_os = "android"))]
fn save_verified(dir: &std::path::Path, version: &str, body: &[u8]) -> Result<PathBuf, String> {
    let path = save_asset(dir, version, body)?;
    match crate::updsig::verify_file(&path) {
        Ok(v) if v == version => Ok(path),
        Ok(v) => {
            let _ = std::fs::remove_file(&path);
            Err(format!("в подписи другая версия ({v}) — не ставлю"))
        }
        Err(e) => {
            let _ = std::fs::remove_file(&path);
            Err(format!("установщик с GitHub не прошёл проверку подписи: {e}"))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tag_url_version() {
        let v = |s: &str| version_from_tag_url(s);
        assert_eq!(v("https://github.com/SANYA3212/safedrop/releases/tag/v0.3.38").as_deref(), Some("0.3.38"));
        assert_eq!(v("https://github.com/x/y/releases/tag/0.4.1?x=1").as_deref(), Some("0.4.1"));
        assert_eq!(v("https://github.com/x/y/releases/tag/v0.3.33-untested"), None);
        assert_eq!(v("https://github.com/x/y/releases"), None);
        assert_eq!(v("https://github.com/x/y/releases/tag/v1.2"), None);
    }

    #[test]
    fn counts_missed_releases() {
        let feed: String = ["0.3.52", "0.3.51", "0.3.50", "0.3.48-android", "0.3.48", "0.3.48", "0.3.47"]
            .iter()
            .map(|v| format!("<link rel=\"alternate\" type=\"text/html\" href=\"https://github.com/SANYA3212/safedrop/releases/tag/v{v}\"/>"))
            .collect();
        assert_eq!(releases_behind(&feed, "0.3.51", "0.3.51"), 0);
        assert_eq!(releases_behind(&feed, "0.3.50", "0.3.51"), 1);
        // 0.3.49 не выпускали: пропущенный номер версией не считается
        assert_eq!(releases_behind(&feed, "0.3.48", "0.3.51"), 2);
        assert_eq!(releases_behind(&feed, "0.3.47", "0.3.51"), 3);
        assert_eq!(releases_behind(&feed, "0.3.51", "0.4.0"), 1);
        assert_eq!(releases_behind("не лента", "0.3.1", "0.3.51"), 0);
    }

    #[test]
    fn android_releases_apart_from_windows() {
        let feed: String = ["0.3.54", "0.3.53-android", "0.3.53", "0.3.48-android", "0.3.48-android", "0.3.30-linux", "9.9.9-android-x"]
            .iter()
            .map(|v| format!("<link rel=\"alternate\" href=\"https://github.com/SANYA3212/safedrop/releases/tag/v{v}\"/>"))
            .collect();
        let mut v: Vec<_> = android_versions(&feed).into_iter().collect();
        v.sort();
        assert_eq!(v, ["0.3.48", "0.3.53"]);
        assert!(android_versions("не лента").is_empty());
        assert_eq!(version_from_conf(r#"{"version":"0.3.53"}"#).as_deref(), Some("0.3.53"));
        assert_eq!(version_from_conf(r#"{"version":"../x"}"#), None);
        // версия в репозитории читается той же функцией
        assert!(version_from_conf(include_str!("../tauri.conf.json")).is_some());
    }

    #[test]
    fn redirects_only_to_github() {
        let ok = |s: &str| allowed_redirect(&tauri::Url::parse(s).unwrap());
        assert!(ok("https://github.com/SANYA3212/safedrop/releases/download/v1/a.exe"));
        assert!(ok("https://release-assets.githubusercontent.com/x"));
        assert!(!ok("http://release-assets.githubusercontent.com/x"));
        assert!(!ok("https://githubusercontent.com.evil.example/x"));
        assert!(!ok("https://example.com/x"));
    }

    #[test]
    fn chunked_body() {
        assert_eq!(dechunk(b"4\r\nWiki\r\n5;x=1\r\npedia\r\n0\r\n\r\n").unwrap(), b"Wikipedia");
        assert!(dechunk(b"4\r\nWi").is_err());
        assert!(dechunk(b"zz\r\n").is_err());
    }

    /// Настоящий GitHub: последняя версия, её установщик и подпись.
    /// `cargo test --release live_github -- --ignored --nocapture`
    #[tokio::test]
    #[ignore]
    async fn live_github() {
        let v = latest_version().await.expect("последняя версия");
        println!("последняя версия на GitHub: {v}");
        let missed = behind("0.3.49", &v).await;
        println!("после 0.3.49 вышло выпусков: {missed}");
        assert!(missed >= 2);
        let mut seen = 0;
        let body = fetch_installer(&v, |d, _| seen = d).await.expect("установщик");
        println!("скачано {} байт (прогресс {seen})", body.len());
        let dir = std::env::temp_dir().join(format!("safedrop-ghupdate-test-{}", std::process::id()));
        let path = save_verified(&dir, &v, &body).expect("подпись");
        println!("подпись верна: {}", path.display());
        // испорченный файл не проходит и удаляется
        let mut bad = body.clone();
        bad[1000] ^= 1;
        assert!(save_verified(&dir, &v, &bad).is_err());
        assert!(!dir.join(format!("SafeDrop_{v}_x64-setup.exe")).exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
