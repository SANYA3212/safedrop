use crate::state::TransferInfo;
use sha2::{Digest, Sha256};
use std::{path::{Path, PathBuf}, time::Instant};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    fs::File,
    io::{AsyncRead, AsyncReadExt, AsyncSeekExt, AsyncWrite, AsyncWriteExt, BufReader},
};

#[derive(serde::Serialize, serde::Deserialize, Debug)]
pub(crate) struct Offer {
    pub(crate) name: String,
    pub(crate) size: u64,
    pub(crate) id: String,
    pub(crate) from: String,
    #[serde(default)]
    pub(crate) kind: String, // "file" | "update" | "chat-media" (голосовое/видео из чата, с 0.3.46)
    #[serde(default)]
    pub(crate) confirm: bool,
    #[serde(default)]
    pub(crate) version: String,
    /// Докачка (с 0.3.26): получатель хранит недокачанную часть под этим
    /// ключом файла и отвечает, с какого байта продолжить.
    #[serde(default)]
    pub(crate) resume: bool,
    #[serde(default)]
    pub(crate) fkey: String,
    /// подпись установщика (`.sig`, только для kind = "update", с 0.3.31)
    #[serde(default)]
    pub(crate) sig: String,
}

/// С какой версии получатель понимает докачку (и всегда отвечает на заголовок).
const RESUME_SINCE: (u32, u32, u32) = (0, 3, 26);
const RESUME_ATTEMPTS: u32 = 6;

fn parse_ver(v: &str) -> Option<(u32, u32, u32)> {
    let mut it = v.trim().split('.').map(|p| p.parse::<u32>().ok());
    Some((it.next()??, it.next()??, it.next().flatten().unwrap_or(0)))
}

async fn peer_supports_resume(app: &AppHandle, peer_ip: &str) -> bool {
    let state: tauri::State<'_, crate::state::AppState> = app.state();
    let ver = state.peers.lock().await.get(peer_ip).map(|p| p.version.clone()).unwrap_or_default();
    parse_ver(&ver).map(|v| v >= RESUME_SINCE).unwrap_or(false)
}

/// Resumable downloads the user cancelled: (peer, fkey) -> when. The sender
/// retries after a dropped connection, so without this a cancel just restarted
/// the download from zero.
fn cancelled_parts() -> &'static std::sync::Mutex<std::collections::HashMap<(String, String), Instant>> {
    static M: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<(String, String), Instant>>> = std::sync::OnceLock::new();
    M.get_or_init(Default::default)
}

fn was_cancelled(peer_ip: &str, fkey: &str) -> bool {
    let mut m = cancelled_parts().lock().unwrap_or_else(|e| e.into_inner());
    m.retain(|_, t| t.elapsed() < std::time::Duration::from_secs(600));
    m.contains_key(&(peer_ip.to_string(), fkey.to_string()))
}

/// Which receiver currently owns a partial file. A retry from the sender may
/// arrive while the old connection is still alive; the newer one wins and the
/// old one stops writing instead of appending a second copy.
fn part_owners() -> &'static std::sync::Mutex<std::collections::HashMap<PathBuf, u64>> {
    static M: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<PathBuf, u64>>> = std::sync::OnceLock::new();
    M.get_or_init(Default::default)
}

fn part_owner_is(p: &Path, token: u64) -> bool {
    part_owners().lock().unwrap_or_else(|e| e.into_inner()).get(p) == Some(&token)
}

/// An update installer is a few tens of MB; anything far larger is not one.
const MAX_UPDATE_SIZE: u64 = 512 * 1024 * 1024;
/// A file offer header is a short JSON line.
const MAX_OFFER_LINE: usize = 64 * 1024;

fn valid_fkey(k: &str) -> bool {
    (16..=64).contains(&k.len()) && k.chars().all(|c| c.is_ascii_hexdigit())
}

/// Недокачанные части лежат рядом с папкой приёма (тот же диск — быстрый rename).
fn partial_dir(drop_dir: &str) -> PathBuf {
    Path::new(drop_dir).join(".safedrop-partial")
}

fn partial_path(drop_dir: &str, peer_ip: &str, fkey: &str) -> PathBuf {
    let who: String = peer_ip.chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect();
    partial_dir(drop_dir).join(format!("{who}_{fkey}.part"))
}

/// Рядом с частью: какой файл (имя, размер) пользователь принял под этим ключом.
fn partial_meta_path(part: &Path) -> PathBuf {
    let mut s = part.as_os_str().to_owned();
    s.push(".json");
    PathBuf::from(s)
}

#[derive(serde::Serialize, serde::Deserialize)]
struct PartMeta {
    name: String,
    size: u64,
}

/// Докачка без вопроса — только того же файла, что был принят.
fn part_meta_matches(raw: &[u8], name: &str, size: u64) -> bool {
    serde_json::from_slice::<PartMeta>(raw)
        .map(|m| m.name == name && m.size == size)
        .unwrap_or(false)
}

async fn write_part_meta(part: &Path, name: &str, size: u64) {
    let meta = PartMeta { name: name.to_string(), size };
    if let Ok(raw) = serde_json::to_vec(&meta) {
        let _ = tokio::fs::write(partial_meta_path(part), raw).await;
    }
}

/// Часть и её описание удаляются вместе.
async fn remove_partial(part: &Path) {
    let _ = tokio::fs::remove_file(part).await;
    let _ = tokio::fs::remove_file(partial_meta_path(part)).await;
}

/// Сколько уже скачано; часть больше файла (другой файл с тем же ключом) удаляется.
async fn partial_len(path: &Path, total: u64) -> u64 {
    match tokio::fs::metadata(path).await {
        Ok(m) if m.len() <= total => m.len(),
        Ok(_) => { remove_partial(path).await; 0 }
        Err(_) => 0,
    }
}

/// Старые недокачанные части (неделя без продолжения) удаляем.
async fn clean_old_partials(drop_dir: &str) {
    let Ok(mut rd) = tokio::fs::read_dir(partial_dir(drop_dir)).await else { return };
    while let Ok(Some(e)) = rd.next_entry().await {
        let path = e.path();
        // описание живёт, пока жива его часть
        if let Some(part) = path.to_str().and_then(|s| s.strip_suffix(".part.json")) {
            if tokio::fs::metadata(format!("{part}.part")).await.is_err() {
                let _ = tokio::fs::remove_file(&path).await;
            }
            continue;
        }
        let old = e.metadata().await.ok().and_then(|m| m.modified().ok())
            .and_then(|t| t.elapsed().ok())
            .map(|d| d.as_secs() > 7 * 24 * 3600)
            .unwrap_or(false);
        if old { remove_partial(&path).await; }
    }
}

/// Ключ файла: один и тот же файл (путь, размер, время изменения) даёт тот же
/// ключ при повторной отправке — по нему получатель находит недокачанную часть.
fn file_key(prep: &UploadPrep) -> String {
    let mtime = std::fs::metadata(&prep.real_path).ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mut h = Sha256::new();
    h.update(prep.real_path.to_string_lossy().as_bytes());
    h.update(prep.total.to_le_bytes());
    h.update(mtime.to_le_bytes());
    hex::encode(h.finalize())[..32].to_string()
}

fn should_auto_accept(auto_trusted: bool, trusted: bool, size: u64, limit_mb: u64) -> bool {
    auto_trusted && trusted && size <= limit_mb.saturating_mul(1024 * 1024)
}

/// Parse `safedrop-update-<ver>.zip` -> version string.
pub fn update_version(name: &str) -> Option<String> {
    let base = std::path::Path::new(name)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    let rest = base.strip_prefix("safedrop-update-")?;
    let ver = rest.strip_suffix(".zip")?;
    if ver.split('.').all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit())) {
        Some(ver.to_string())
    } else {
        None
    }
}

const CHUNK: usize = 4 * 1024 * 1024;

/// Check whether this transfer id was cancelled (consumes the flag).
pub(crate) async fn is_cancelled(app: &AppHandle, id: &str) -> bool {
    let state: tauri::State<'_, crate::state::AppState> = app.state();
    let x = state.cancel.lock().await.remove(id);
    x
}

const FILE_SLOTS: usize = 32;

/// TCP file server: 1 connection = 1 JSON-line header + raw bytes.
/// LoadDrop dir is read from settings per connection (moving folder works without restart).
pub async fn run_server(app: AppHandle, port: u16) {
    let addr = format!("0.0.0.0:{port}");
    let listener = match tokio::net::TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("SafeDrop bind {addr} failed: {e}");
            return;
        }
    };
    println!("SafeDrop listening on {addr}");
    // одновременных входящих передач: файл держит соединение минутами
    let slots = std::sync::Arc::new(tokio::sync::Semaphore::new(FILE_SLOTS));
    loop {
        let (sock, peer_addr) = match listener.accept().await {
            Ok(x) => x,
            Err(_) => continue,
        };
        let Ok(permit) = slots.clone().try_acquire_owned() else {
            eprintln!("files: занято {FILE_SLOTS} соединений, {peer_addr} отклонён");
            continue;
        };
        let app2 = app.clone();
        // current LoadDrop (user may move it in settings anytime)
        // a busy lock used to yield "" and save into the working directory
        let drop_dir: String = app
            .state::<crate::state::AppState>()
            .settings
            .lock()
            .await
            .loaddrop_dir
            .clone();
        tokio::spawn(async move {
            let _permit = permit;
            let _ = sock.set_nodelay(true);
            let sock = match crate::tls::accept(sock).await {
                Ok((s, auth)) => match crate::tls::check_inbound(&peer_addr.ip().to_string(), &auth) {
                    Ok(()) => s,
                    Err(e) => { eprintln!("conn error: {e}"); return; }
                },
                Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return,
                Err(e) => { eprintln!("conn error: {e}"); return; }
            };
            if let Err(e) = handle_conn(app2, sock, peer_addr.to_string(), drop_dir).await {
                eprintln!("conn error: {e}");
            }
        });
    }
}

/// Входящий файл по каналу через сервер (TLS и ключ уже проверены).
pub(crate) async fn serve_relayed(app: AppHandle, sock: crate::tls::Stream, peer_ip: String) -> Result<(), String> {
    let drop_dir = app.state::<crate::state::AppState>().settings.lock().await.loaddrop_dir.clone();
    handle_conn(app, sock, peer_ip, drop_dir).await.map_err(|e| e.to_string())
}

async fn handle_conn(
    app: AppHandle,
    sock: crate::tls::Stream,
    peer_addr: String,
    drop_dir: String,
) -> anyhow::Result<()> {
    let peer_ip = peer_addr.split(':').next().unwrap_or(&peer_addr).to_string();
    // файл от любого адреса контакта — к этому контакту (доверие, история, чат)
    let peer_ip = {
        use tauri::Manager;
        crate::ident::canon(&app.state::<crate::state::AppState>(), &peer_ip).await
    };
    let (read_half, mut write_half) = tokio::io::split(sock);
    let mut reader = BufReader::new(read_half);
    let line = crate::quic::read_line_limited(&mut reader, MAX_OFFER_LINE, std::time::Duration::from_secs(30))
        .await
        .map_err(|e| anyhow::anyhow!(e))?;
    let offer: Offer = serde_json::from_slice(&line)?;
    let resume = if offer.resume && offer.kind != "update" && valid_fkey(&offer.fkey) {
        clean_old_partials(&drop_dir).await;
        let p = partial_path(&drop_dir, &peer_ip, &offer.fkey);
        let mut have = partial_len(&p, offer.size).await;
        if have > 0 {
            // тот же ключ, но другое имя/размер (или старая часть без описания) —
            // это новый файл: часть выбрасываем и спрашиваем как обычно
            let same = match tokio::fs::read(partial_meta_path(&p)).await {
                Ok(raw) => part_meta_matches(&raw, &offer.name, offer.size),
                Err(_) => false,
            };
            if !same {
                remove_partial(&p).await;
                have = 0;
            }
        }
        Some((p, have))
    } else {
        None
    };
    // Продолжение уже принятого файла от того же отправителя второй раз не спрашиваем.
    let accepted = if resume.is_some() && was_cancelled(&peer_ip, &offer.fkey) {
        false
    } else {
        match &resume {
            Some((_, have)) if *have > 0 => true,
            _ => authorize_offer(&app, &offer, &peer_ip).await,
        }
    };
    if offer.confirm || resume.is_some() {
        let offset = resume.as_ref().map(|(_, h)| *h).unwrap_or(0);
        let reply = serde_json::json!({"kind":"file-offer-result","accepted":accepted,"offset":offset});
        write_half.write_all(format!("{}\n", reply).as_bytes()).await?;
        write_half.flush().await?;
    }
    if !accepted { return Ok(()); }
    receive_stream(app, offer, &mut reader, peer_ip, drop_dir, resume).await
}

/// Принимается установщик (по одному за раз).
static UPDATE_RX: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

struct UpdateSlot;

impl Drop for UpdateSlot {
    fn drop(&mut self) {
        UPDATE_RX.store(false, std::sync::atomic::Ordering::Release);
    }
}

/// Присланные установщики старше 6 часов больше не нужны: копиться в %TEMP%
/// им незачем (неподписанные удаляются сразу после приёма).
async fn clean_old_updates(dir: &Path) {
    let Ok(mut rd) = tokio::fs::read_dir(dir).await else { return };
    while let Ok(Some(e)) = rd.next_entry().await {
        let Ok(m) = e.metadata().await else { continue };
        let old = m.modified().ok().and_then(|t| t.elapsed().ok()).is_some_and(|d| d > std::time::Duration::from_secs(6 * 3600));
        if m.is_file() && old {
            let _ = tokio::fs::remove_file(e.path()).await;
        }
    }
}

/// Auto-accept only trusted peers under the configured size limit. Other
/// transfers pause before any file data is written until the user responds.
pub(crate) async fn authorize_offer(app: &AppHandle, offer: &Offer, peer_ip: &str) -> bool {
    let state: tauri::State<'_, crate::state::AppState> = app.state();
    let (auto_trusted, limit_mb) = {
        let settings = state.settings.lock().await;
        (settings.auto_accept_trusted, settings.auto_accept_limit_mb)
    };
    #[cfg(target_os = "linux")]
    if offer.kind == "update" {
        // Only the version is useful on Linux. Reject before reading the installer.
        if offer.size <= MAX_UPDATE_SIZE && state.peers.lock().await.contains_key(peer_ip) {
            let _ = app.emit("safedrop-linux-update-available", &offer.version);
        }
        return false;
    }
    let trusted = state.peers.lock().await.get(peer_ip).map(|p| p.trusted).unwrap_or(false);
    if offer.kind == "update" {
        // установщик — только от контакта и по одному за раз; дальше — как
        // обычный файл: без доверия и автоприёма спрашиваем (контактом
        // становится любой, кто прислал «привет», а копии забивали бы диск)
        if offer.size > MAX_UPDATE_SIZE
            || !state.peers.lock().await.contains_key(peer_ip)
            || UPDATE_RX.load(std::sync::atomic::Ordering::Acquire)
        {
            return false;
        }
    }
    if should_auto_accept(auto_trusted, trusted, offer.size, limit_mb) {
        return true;
    }
    // Голосовое или видео из чата: файл — часть сообщения, спрашивать «принять?»
    // не нужно (иначе голосовое можно «не принять»). Но контактом становится любой,
    // кто прислал «привет», поэтому сами принимаем только небольшие файлы и только
    // от того, кому пользователь сам писал, и не больше 200 МБ за сутки;
    // остальное — с вопросом.
    if offer.kind == "chat-media" && chat_media_ok(&offer.name, offer.size)
        && offer.size <= CHAT_MEDIA_AUTO_MAX && known_chat_peer(&state, peer_ip).await
        && media_quota(peer_ip, offer.size) {
        return true;
    }

    // удалённый контакт прислал файл — показать, от кого он
    if offer.kind != "update" {
        crate::ident::unhide(app, peer_ip).await;
    }

    // ключ ответа создаёт получатель: ID из сети можно повторить, и «Принять»
    // в окне старого предложения разрешило бы другой файл с тем же ID
    let approval_id = uuid::Uuid::new_v4().to_string();
    let (tx, rx) = tokio::sync::oneshot::channel();
    state.incoming_file_requests.lock().await.insert(approval_id.clone(), tx);
    let sender = state.peers.lock().await.get(peer_ip)
        .map(|p| p.display_name())
        .unwrap_or_else(|| peer_ip.to_string());
    let _ = app.emit("safedrop-file-offer", serde_json::json!({
        "id": approval_id, "filename": sanitize(&offer.name), "size": offer.size,
        "peer": peer_ip, "sender": sender,
    }));
    // в Linux через Electron окно показывает Electron (main.rs: focus_main)
    crate::focus_main(app);
    let response = tokio::time::timeout(std::time::Duration::from_secs(120), rx).await;
    if state.incoming_file_requests.lock().await.remove(&approval_id).is_some() {
        // не ответили вовремя: окно этого предложения больше не действует
        let _ = app.emit("safedrop-file-offer-expired", serde_json::json!({ "id": approval_id }));
    }
    matches!(response, Ok(Ok(true)))
}

/// Сами без вопроса принимаем голосовые и короткие видео из чата до этого размера.
const CHAT_MEDIA_AUTO_MAX: u64 = 20 * 1024 * 1024;
/// …и не больше этого от одного человека за сутки.
const CHAT_MEDIA_DAY_MAX: u64 = 200 * 1024 * 1024;

/// Учесть файл в суточном объёме отправителя; `false` — лимит исчерпан, спрашиваем.
fn media_quota(peer_ip: &str, size: u64) -> bool {
    use std::collections::HashMap;
    use std::time::Instant;
    static USED: std::sync::Mutex<Option<HashMap<String, (Instant, u64)>>> = std::sync::Mutex::new(None);
    let mut g = USED.lock().unwrap_or_else(|e| e.into_inner());
    let map = g.get_or_insert_with(HashMap::new);
    map.retain(|_, (since, _)| since.elapsed() < std::time::Duration::from_secs(24 * 3600));
    let (_, used) = map.entry(peer_ip.to_string()).or_insert((Instant::now(), 0));
    if used.saturating_add(size) > CHAT_MEDIA_DAY_MAX {
        return false;
    }
    *used += size;
    true
}

/// Пользователь сам писал этому человеку или в общую с ним группу. Чужих
/// сообщений мало: написать и добавить в группу может любой незнакомец.
/// Удалённый контакт знакомым не считается: его файл — с вопросом.
pub(crate) async fn known_chat_peer(state: &crate::state::AppState, peer_ip: &str) -> bool {
    if state.peers.lock().await.get(peer_ip).is_some_and(|p| p.hidden) {
        return false;
    }
    let mut keys = vec![peer_ip.to_string()];
    keys.extend(state.groups.lock().await.iter()
        .filter(|g| g.members.iter().any(|m| m == peer_ip)).map(|g| format!("g:{}", g.id)));
    let chats = state.chats.lock().await;
    keys.iter().any(|k| chats.get(k).is_some_and(|rows| crate::state::wrote_here(rows)))
}

/// Файл из чата: аудио или видео и не больше 2 ГБ (видео бывают большими).
fn chat_media_ok(name: &str, size: u64) -> bool {
    const MAX: u64 = 2 * 1024 * 1024 * 1024;
    let ext = Path::new(name).extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    size <= MAX && matches!(ext.as_str(), "mp3" | "wav" | "ogg" | "m4a" | "flac" | "webm" | "mp4" | "m4v" | "mov" | "mkv")
}

/// Shared receive path for TCP and QUIC transports.
/// Reads the file body, verifies size, moves into LoadDrop (or updates dir),
/// updates progress / history / notifications, cleans up on errors.
pub(crate) async fn receive_stream(
    app: AppHandle,
    offer: Offer,
    reader: &mut (impl AsyncRead + Unpin),
    peer_ip: String,
    drop_dir: String,
    resume: Option<(PathBuf, u64)>,
) -> anyhow::Result<()> {
    let total = offer.size;
    let safe_name = sanitize(&offer.name);
    let is_update = offer.kind == "update";
    let _update_slot = if is_update {
        if UPDATE_RX.swap(true, std::sync::atomic::Ordering::AcqRel) {
            anyhow::bail!("уже принимается другой установщик");
        }
        Some(UpdateSlot)
    } else {
        None
    };
    // updates go to temp dir (never LoadDrop) and trigger the update prompt
    let target_dir = if is_update {
        let d = std::env::temp_dir().join("safedrop-updates");
        let _ = tokio::fs::create_dir_all(&d).await;
        clean_old_updates(&d).await;
        d.to_string_lossy().to_string()
    } else {
        drop_dir
    };
    let _ = tokio::fs::create_dir_all(&target_dir).await;
    let final_path = Path::new(&target_dir).join(&safe_name);
    let resumable = resume.is_some();
    let (part_path, offset) = match resume {
        Some((p, have)) => {
            if let Some(dir) = p.parent() { let _ = tokio::fs::create_dir_all(dir).await; }
            (p, have)
        }
        // Each non-resumable receive owns its partial even if offer IDs coincide.
        None => (Path::new(&target_dir).join(format!(".{}.safedrop-part", uuid::Uuid::new_v4())), 0),
    };
    static NEXT_OWNER: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let owner = NEXT_OWNER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    part_owners().lock().unwrap_or_else(|e| e.into_inner()).insert(part_path.clone(), owner);
    // при обрыве недокачанное оставляем для докачки, иначе — удаляем
    let drop_part = |p: PathBuf| async move { if !resumable { let _ = tokio::fs::remove_file(p).await; } };

    let id = offer.id.clone();
    push_transfer(&app, TransferInfo {
        id: id.clone(), filename: safe_name.clone(), size: total, done: offset,
        speed_bps: 0, direction: "down".into(), peer: peer_ip.clone(),
        status: "active".into(), progress: if total > 0 { offset as f32 / total as f32 } else { 0.0 },
        error: String::new(),
    }).await;

    let mut hasher = Sha256::new();
    let opened = if offset > 0 {
        // хэш всего файла: сначала уже скачанная часть
        match File::open(&part_path).await {
            Ok(mut f) => {
                let mut b = vec![0u8; CHUNK];
                let mut left = offset;
                while left > 0 {
                    let n = f.read(&mut b[..(left.min(CHUNK as u64) as usize)]).await.unwrap_or(0);
                    if n == 0 { break; }
                    hasher.update(&b[..n]);
                    left -= n as u64;
                }
            }
            Err(_) => {}
        }
        // write exactly from `offset`: a stale writer may have added bytes
        match tokio::fs::OpenOptions::new().write(true).open(&part_path).await {
            Ok(mut f) => match f.set_len(offset).await {
                Ok(()) => f.seek(std::io::SeekFrom::Start(offset)).await.map(|_| f),
                Err(e) => Err(e),
            },
            Err(e) => Err(e),
        }
    } else {
        // старое описание не должно пережить новую часть
        if resumable { let _ = tokio::fs::remove_file(partial_meta_path(&part_path)).await; }
        let f = File::create(&part_path).await;
        if resumable && f.is_ok() { write_part_meta(&part_path, &offer.name, total).await; }
        f
    };
    let mut out = match opened {
        Ok(f) => f,
        Err(e) => {
            let msg = format!("can't write to disk: {e}");
            set_transfer_error(&app, &id, &msg).await;
            return Err(anyhow::anyhow!(msg));
        }
    };
    let mut done: u64 = offset;
    let mut user_cancel = false;
    let mut buf = vec![0u8; CHUNK];
    let start = Instant::now();
    let mut last_emit = Instant::now();
    // reader borrows sock mutably; read remainder manually.
    // NB: every failure below must mark the transfer — otherwise it hangs
    // in "active" forever with a stuck progress bar.
    loop {
        if is_cancelled(&app, &id).await {
            user_cancel = true;
            break;
        }
        if !part_owner_is(&part_path, owner) {
            // a newer connection for the same file took over; leave the part to it
            return Ok(());
        }
        // a sender that vanished without closing the socket must not keep the
        // transfer "active" forever
        let read = tokio::time::timeout(std::time::Duration::from_secs(60), reader.read(&mut buf))
            .await
            .unwrap_or_else(|_| Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "нет данных 60 с")));
        let n = match read {
            Ok(n) => n,
            Err(e) => {
                let msg = if resumable {
                    format!("связь оборвалась ({e}) — недокачанное сохранено, передача продолжится")
                } else {
                    format!("connection lost: {e}")
                };
                let _ = out.flush().await;
                drop(out);
                drop_part(part_path.clone()).await;
                set_transfer_error(&app, &id, &msg).await;
                return Err(anyhow::anyhow!(msg));
            }
        };
        if n == 0 { break; }
        // never write past the declared size
        let n = n.min(total.saturating_sub(done) as usize);
        if n == 0 { break; }
        if let Err(e) = out.write_all(&buf[..n]).await {
            let msg = format!("can't write to disk: {e}");
            drop_part(part_path.clone()).await;
            set_transfer_error(&app, &id, &msg).await;
            return Err(anyhow::anyhow!(msg));
        }
        hasher.update(&buf[..n]);
        done += n as u64;
        if last_emit.elapsed().as_millis() > 200 || done == total {
            let el = start.elapsed().as_secs_f64().max(0.01);
            let speed = ((done - offset) as f64 / el) as u64;
            update_transfer(&app, &id, done, speed, total).await;
            last_emit = Instant::now();
        }
        if done >= total { break; }
    }
    if let Err(e) = out.flush().await {
        let msg = format!("can't flush file: {e}");
        drop_part(part_path.clone()).await;
        set_transfer_error(&app, &id, &msg).await;
        return Err(anyhow::anyhow!(msg));
    }
    drop(out);
    if done < total && resumable && !user_cancel {
        // отправитель пропал без ошибки сокета — часть остаётся для докачки
        set_transfer_error(&app, &id, "связь оборвалась — недокачанное сохранено, передача продолжится").await;
        return Ok(());
    }
    if done < total {
        // cancelled or broken connection: no half-baked files, clean the cache
        if resumable && user_cancel {
            cancelled_parts().lock().unwrap_or_else(|e| e.into_inner())
                .insert((peer_ip.clone(), offer.fkey.clone()), Instant::now());
        }
        remove_partial(&part_path).await;
        set_transfer_status(&app, &id, "cancelled").await;
        let _ = app.emit("safedrop-cancelled", serde_json::json!({
            "filename": safe_name, "peer": peer_ip, "direction": "down",
        }));
        return Ok(());
    }
    part_owners().lock().unwrap_or_else(|e| e.into_inner()).remove(&part_path);
    let publish = || {
        let part = part_path.clone();
        let requested = final_path.clone();
        tokio::task::spawn_blocking(move || publish_received(&part, &requested))
    };
    let published = match publish().await? {
        Ok(path) => Ok(path),
        Err(_) => {
            // Antivirus or a file lock can hold the fresh file briefly.
            tokio::time::sleep(std::time::Duration::from_millis(600)).await;
            publish().await?
        }
    };
    let final_path = match published {
        Ok(path) => path,
        Err(e) => {
            let msg = format!("can't move into place: {e}");
            remove_partial(&part_path).await;
            set_transfer_error(&app, &id, &msg).await;
            return Err(anyhow::anyhow!(msg));
        }
    };
    if resumable { let _ = tokio::fs::remove_file(partial_meta_path(&part_path)).await; }
    let hash = hex::encode(hasher.finalize());
    println!("received {} ({} bytes, sha256 {})", final_path.display(), done, hash);
    finish_transfer(&app, &id).await;
    if is_update {
        // подпись — рядом с установщиком: её же проверит apply_update перед запуском
        let checked = if offer.sig.is_empty() {
            // подпись могла приехать встроенной в сам установщик
            crate::updsig::verify_file(&final_path).map_err(|_| "отправитель не приложил подпись".to_string())
        } else {
            let _ = std::fs::write(crate::updsig::sig_path(&final_path), offer.sig.as_bytes());
            crate::updsig::verify_file(&final_path)
        };
        let ver = match &checked {
            Ok(v) => v.clone(),
            Err(_) if offer.version.is_empty() => update_version(&safe_name).unwrap_or_default(),
            Err(_) => offer.version.clone(),
        };
        if checked.is_err() {
            // без верной подписи его всё равно не поставить: на диске не держим
            let _ = tokio::fs::remove_file(&final_path).await;
            let _ = tokio::fs::remove_file(crate::updsig::sig_path(&final_path)).await;
        }
        let _ = app.emit("safedrop-update-offer", serde_json::json!({
            "version": ver, "filename": safe_name,
            "path": final_path.to_string_lossy(),
            "size": done, "peer": peer_ip, "sha256": hash,
            "signed": checked.is_ok(), "sig_error": checked.err().unwrap_or_default(),
        }));
        crate::signal::notify(crate::state::tr("⬆ Доступно обновление SafeDrop", "⬆ SafeDrop update available"), &format!("{safe_name} — {} {peer_ip}", crate::state::tr("от", "from")), None);
        return Ok(());
    }
    mark_from_internet(&final_path);
    let _ = app.emit("safedrop-received", serde_json::json!({
        "filename": safe_name, "path": final_path.to_string_lossy(),
        "size": done, "peer": peer_ip, "sha256": hash, "kind": offer.kind,
    }));
    // голосовое/видео из чата: о нём уже сообщило само сообщение
    if offer.kind != "chat-media" {
        crate::signal::notify(crate::state::tr("📥 Файл получен", "📥 File received"), &format!("{safe_name} — {peer_ip}"), None);
    }
    Ok(())
}

/// «Получено из сети» (Mark of the Web), как у браузеров: Windows спросит
/// перед запуском присланной программы, Office откроет документ в защищённом
/// режиме. Без метки чужой .exe/.docm из LoadDrop запускался молча.
#[cfg(windows)]
pub(crate) fn mark_from_internet(p: &Path) {
    let mut ads = p.as_os_str().to_owned();
    ads.push(":Zone.Identifier");
    let _ = std::fs::write(PathBuf::from(ads), b"[ZoneTransfer]\r\nZoneId=3\r\n");
}

#[cfg(not(windows))]
pub(crate) fn mark_from_internet(_p: &Path) {}

/// Сравнить версии «x.y.z» (нечисловые части — как 0).
pub(crate) fn cmp_ver(a: &str, b: &str) -> std::cmp::Ordering {
    parse_ver(a).unwrap_or((0, 0, 0)).cmp(&parse_ver(b).unwrap_or((0, 0, 0)))
}

/// Client: send local file to peer_ip:port (kind "file" or "update")
pub async fn send_file_to(
    app: AppHandle,
    peer_ip: String,
    port: u16,
    file_path: String,
    device_name: String,
    kind: String,
    require_confirmation: bool,
    version: String,
    sig: String,
) -> Result<String, String> {
    let prep = prepare_upload(&file_path).await?;
    let resume = kind == "file" && peer_supports_resume(&app, &peer_ip).await;
    let fkey = if resume { file_key(&prep) } else { String::new() };
    let mut attempt = 0u32;
    loop {
        attempt += 1;
        let r = send_attempt(&app, &peer_ip, port, &prep, &device_name, &kind, require_confirmation, &version, &sig, resume, &fkey, attempt > 1).await;
        match r {
            Ok(id) => break Ok(id),
            Err(SendErr::Retry(msg)) if resume && attempt < RESUME_ATTEMPTS => {
                let delay = [3u64, 5, 10, 20, 30][(attempt as usize - 1).min(4)];
                set_transfer_error(&app, &prep.id, &format!("{msg} — повтор {attempt}/{} через {delay} с", RESUME_ATTEMPTS - 1)).await;
                tokio::time::sleep(std::time::Duration::from_secs(delay)).await;
                if is_cancelled(&app, &prep.id).await {
                    set_transfer_status(&app, &prep.id, "cancelled").await;
                    break Err("cancelled by user".into());
                }
            }
            Err(SendErr::Retry(msg)) | Err(SendErr::Fatal(msg)) => break Err(msg),
        }
    }
}

/// Ошибка попытки отправки: Retry — связь, имеет смысл повторить; Fatal — нет.
pub(crate) enum SendErr {
    Retry(String),
    Fatal(String),
}

#[allow(clippy::too_many_arguments)]
async fn send_attempt(
    app: &AppHandle,
    peer_ip: &str,
    port: u16,
    prep: &UploadPrep,
    device_name: &str,
    kind: &str,
    require_confirmation: bool,
    version: &str,
    sig: &str,
    resume: bool,
    fkey: &str,
    retrying: bool,
) -> Result<String, SendErr> {
    // на первой попытке «не подключилось» — сразу ошибка; при повторе — ждём дальше
    let conn_err = |m: String| if retrying { SendErr::Retry(m) } else { SendErr::Fatal(m) };
    let mut sock = crate::tls::connect(peer_ip, port, std::time::Duration::from_secs(10))
        .await
        .map_err(conn_err)?;
    let mut offer = serde_json::json!({"name": prep.fname, "size": prep.total, "id": prep.id, "from": device_name, "kind": kind, "confirm": require_confirmation, "version": version});
    if resume {
        offer["resume"] = serde_json::json!(true);
        offer["fkey"] = serde_json::json!(fkey);
    }
    if !sig.is_empty() {
        offer["sig"] = serde_json::json!(sig);
    }
    let mut header = serde_json::to_string(&offer).map_err(|e| SendErr::Fatal(e.to_string()))?;
    header.push('\n');
    tokio::time::timeout(std::time::Duration::from_secs(10), sock.write_all(header.as_bytes()))
        .await.map_err(|_| conn_err("тайм-аут отправки заголовка файла".to_string()))?
        .map_err(|e| conn_err(e.to_string()))?;
    let mut offset = 0u64;
    if require_confirmation || resume {
        let result = {
            let mut reader = BufReader::new(&mut sock);
            // ответ получателя — короткий JSON; поток без перевода строки не копим
            let line = match crate::quic::read_line_limited(&mut reader, 16 * 1024, std::time::Duration::from_secs(130)).await {
                Ok(l) => l,
                Err(e) if e == "read timeout" => return Err(SendErr::Fatal("Тайм-аут ожидания подтверждения приёма файла".to_string())),
                Err(e) if e == "frame too big" => return Err(SendErr::Fatal("Слишком длинный ответ получателя".to_string())),
                Err(e) => return Err(conn_err(format!("Не удалось получить ответ получателя: {e}"))),
            };
            serde_json::from_slice::<serde_json::Value>(&line).map_err(|e| SendErr::Fatal(format!("Некорректный ответ получателя: {e}")))?
        };
        if result.get("accepted").and_then(|v| v.as_bool()) != Some(true) {
            return Err(SendErr::Fatal("Получатель отклонил приём файла".into()));
        }
        if resume {
            offset = result.get("offset").and_then(|v| v.as_u64()).unwrap_or(0);
            if offset > prep.total { offset = 0; }
        }
    }
    let id = pump_upload(app, prep, offset, peer_ip, &mut sock).await?;
    // корректное закрытие (для TLS — close_notify) и ожидание, пока получатель
    // дочитает: иначе закрытие сбросом (RST) терялся хвост файла (см. tls::finish)
    crate::tls::finish(sock).await;
    Ok(id)
}

pub(crate) struct UploadPrep {
    pub real_path: std::path::PathBuf,
    pub total: u64,
    pub fname: String,
    pub id: String,
    tmp_zip: Option<PathBuf>,
}

impl Drop for UploadPrep {
    fn drop(&mut self) {
        if let Some(zip) = &self.tmp_zip {
            let _ = std::fs::remove_file(zip);
        }
    }
}

/// Shared upload preparation (exists check, dir zip, metadata).
pub(crate) async fn prepare_upload(file_path: &str) -> Result<UploadPrep, String> {
    let path = PathBuf::from(file_path);
    tokio::task::spawn_blocking(move || prepare_upload_blocking(&path))
        .await.map_err(|e| e.to_string())?
}

fn prepare_upload_blocking(path: &Path) -> Result<UploadPrep, String> {
    if !path.exists() { return Err("file not found".into()); }
    // directory -> zip it first
    let mut tmp_zip: Option<std::path::PathBuf> = None;
    let real_path: std::path::PathBuf;
    if path.is_dir() {
        let zip_path = std::env::temp_dir().join(format!(
            "{}-{}.zip",
            path.file_name().and_then(|s| s.to_str()).unwrap_or("folder"),
            &uuid::Uuid::new_v4().to_string()[..8]
        ));
        zip_dir(path, &zip_path).map_err(|e| e.to_string())?;
        tmp_zip = Some(zip_path.clone());
        real_path = zip_path;
    } else {
        real_path = path.to_path_buf();
    }
    let meta = std::fs::metadata(&real_path).map_err(|e| e.to_string())?;
    let total = meta.len();
    let fname = real_path.file_name().and_then(|s| s.to_str()).unwrap_or("file").to_string();
    let id = uuid::Uuid::new_v4().to_string();
    Ok(UploadPrep { real_path, total, fname, id, tmp_zip })
}

/// Shared upload pump (progress, cancel, errors, history) for TCP and QUIC.
/// `writer` must already carry the Offer header line.
pub(crate) async fn pump_upload(
    app: &AppHandle,
    prep: &UploadPrep,
    offset: u64,
    peer_ip: &str,
    writer: &mut (impl AsyncWrite + Unpin),
) -> Result<String, SendErr> {
    let UploadPrep { real_path, total, fname, id, .. } = prep;
    let (total, id) = (*total, id.clone());
    push_transfer(app, TransferInfo {
        id: id.clone(), filename: fname.clone(), size: total, done: offset,
        speed_bps: 0, direction: "up".into(), peer: peer_ip.to_string(),
        status: "active".into(), progress: if total > 0 { offset as f32 / total as f32 } else { 0.0 },
        error: String::new(),
    }).await;

    let mut f = match File::open(real_path).await {
        Ok(f) => f,
        Err(e) => {
            let msg = format!("can't read file: {e}");
            set_transfer_error(app, &id, &msg).await;
            return Err(SendErr::Fatal(msg));
        }
    };
    if offset > 0 {
        if let Err(e) = f.seek(std::io::SeekFrom::Start(offset)).await {
            let msg = format!("can't read file: {e}");
            set_transfer_error(app, &id, &msg).await;
            return Err(SendErr::Fatal(msg));
        }
    }
    // шлём ровно заявленный размер, даже если файл дописывается во время отправки
    let mut f = f.take(total.saturating_sub(offset));
    let mut buf = vec![0u8; CHUNK];
    let mut done: u64 = offset;
    let start = Instant::now();
    let mut last_emit = Instant::now();
    loop {
        if is_cancelled(app, &id).await {
            set_transfer_status(app, &id, "cancelled").await;
            let _ = app.emit("safedrop-cancelled", serde_json::json!({
                "filename": fname, "peer": peer_ip, "direction": "up",
            }));
            return Err(SendErr::Fatal("cancelled by user".into()));
        }
        let n = match f.read(&mut buf).await {
            Ok(n) => n,
            Err(e) => {
                let msg = format!("can't read file: {e}");
                set_transfer_error(app, &id, &msg).await;
                return Err(SendErr::Fatal(msg));
            }
        };
        if n == 0 { break; }
        let write_result = tokio::time::timeout(std::time::Duration::from_secs(30), writer.write_all(&buf[..n])).await;
        if let Err(e) = match write_result {
            Ok(result) => result,
            Err(_) => Err(std::io::Error::new(std::io::ErrorKind::TimedOut, "получатель не принимает данные 30 секунд")),
        } {
            let msg = format!("send failed: {e}");
            set_transfer_error(app, &id, &msg).await;
            return Err(SendErr::Retry(msg));
        }
        done += n as u64;
        if last_emit.elapsed().as_millis() > 200 || done == total {
            let el = start.elapsed().as_secs_f64().max(0.01);
            update_transfer(app, &id, done, ((done - offset) as f64 / el) as u64, total).await;
            last_emit = Instant::now();
        }
    }
    if let Err(e) = writer.flush().await {
        let msg = format!("send failed: {e}");
        set_transfer_error(app, &id, &msg).await;
        return Err(SendErr::Retry(msg));
    }
    finish_transfer(app, &id).await;
    Ok(id)
}

pub(crate) fn sanitize(name: &str) -> String {
    // имя приходит из сети: и `/`, и `\` — разделители (на любой системе)
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let mut s: String = base
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}'))
        .map(|c| if "\\/:*?\"<>|".contains(c) { '_' } else { c })
        .collect();
    if s.chars().count() > 200 {
        // длинное имя — короче, но с тем же расширением (если оно короткое)
        let ext: String = s.rfind('.').map(|i| s[i..].to_string()).filter(|e| e.chars().count() <= 16).unwrap_or_default();
        let stem: String = s.chars().take(200 - ext.chars().count()).collect();
        s = format!("{stem}{ext}");
    }
    // Windows отбрасывает точки и пробелы в конце имени
    while s.ends_with(['.', ' ']) {
        s.pop();
    }
    let s = s.trim_start().to_string();
    if s.is_empty() || s.chars().all(|c| c == '.') {
        return "file".into();
    }
    // CON, NUL, COM1.txt… — имена устройств, а не файлов
    let stem = s.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$")
        || ((stem.starts_with("COM") || stem.starts_with("LPT")) && {
            let mut rest = stem[3..].chars();
            matches!((rest.next(), rest.next()), (Some('0'..='9' | '¹' | '²' | '³'), None))
        });
    // desktop.ini и ярлыки с иконкой по сетевому пути: Проводник сам ходит по
    // этому пути и отдаёт хэш пароля Windows, просто открыв папку LoadDrop
    let lower = s.to_lowercase();
    let shell_bait = lower == "desktop.ini"
        || [".scf", ".url", ".lnk", ".library-ms", ".searchconnector-ms"].iter().any(|e| lower.ends_with(e));
    if reserved || shell_bait {
        format!("_{s}.txt")
    } else {
        s
    }
}

fn publish_received(part: &Path, requested: &Path) -> std::io::Result<PathBuf> {
    let stem = requested.file_stem().and_then(|s| s.to_str()).unwrap_or("file");
    let ext = requested.extension().and_then(|s| s.to_str()).map(|e| format!(".{e}")).unwrap_or_default();
    for suffix in 0..=u32::MAX {
        let path = if suffix == 0 {
            requested.to_path_buf()
        } else {
            requested.with_file_name(format!("{stem} ({suffix}){ext}"))
        };
        match move_without_replacing(part, &path) {
            Ok(()) => return Ok(path),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(e) => return Err(e),
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "no unused filename"))
}

#[cfg(target_os = "linux")]
fn move_without_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    use rustix::fs::{renameat_with, RenameFlags, CWD};
    use rustix::io::Errno;
    match renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE) {
        Ok(()) => Ok(()),
        Err(Errno::NOSYS | Errno::INVAL | Errno::NOTSUP | Errno::XDEV) => link_or_copy_without_replacing(from, to),
        Err(e) => Err(e.into()),
    }
}

#[cfg(not(windows))]
fn link_or_copy_without_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::io::ErrorKind;
    match std::fs::hard_link(from, to) {
        Ok(()) => {}
        Err(e) if matches!(e.kind(), ErrorKind::Unsupported | ErrorKind::PermissionDenied | ErrorKind::CrossesDevices) => {
            // Some shared folders support neither RENAME_NOREPLACE nor hard links.
            let mut source = std::fs::File::open(from)?;
            let mut dest = std::fs::OpenOptions::new().write(true).create_new(true).open(to)?;
            if let Err(e) = std::io::copy(&mut source, &mut dest) {
                drop(dest);
                let _ = std::fs::remove_file(to);
                return Err(e);
            }
        }
        Err(e) => return Err(e),
    }
    let _ = std::fs::remove_file(from);
    Ok(())
}

#[cfg(not(any(windows, target_os = "linux")))]
use link_or_copy_without_replacing as move_without_replacing;

#[cfg(windows)]
fn move_without_replacing(from: &Path, to: &Path) -> std::io::Result<()> {
    use std::io::{Error, ErrorKind};
    use windows::{core::HSTRING, Win32::Storage::FileSystem::{MoveFileExW, MOVE_FILE_FLAGS}};

    // Canonicalize only the parent to retain extended-length path support.
    let wide_path = |path: &Path| {
        if path.as_os_str().as_encoded_bytes().contains(&0) {
            return Err(Error::new(ErrorKind::InvalidInput, "file path contains NUL"));
        }
        let name = path.file_name().ok_or_else(|| Error::new(ErrorKind::InvalidInput, "missing filename"))?;
        let parent = path.parent().filter(|p| !p.as_os_str().is_empty()).unwrap_or(Path::new("."));
        Ok(HSTRING::from(std::fs::canonicalize(parent)?.join(name).as_path()))
    };
    if to.symlink_metadata().is_ok() {
        return Err(ErrorKind::AlreadyExists.into());
    }
    let from = wide_path(from)?;
    let to = wide_path(to)?;
    // With zero flags, an existing destination makes the move fail.
    unsafe { MoveFileExW(&from, &to, MOVE_FILE_FLAGS(0)) }.map_err(|e| {
        let code = e.code().0 as u32;
        if code & 0xffff0000 == 0x80070000 {
            Error::from_raw_os_error((code & 0xffff) as i32)
        } else {
            Error::other(e)
        }
    })
}

/// Папка → ZIP своими силами (без PowerShell: имя папки в команде было бы
/// поводом для подстановки команд, а `[` в именах ломал Compress-Archive).
fn write_folder_zip(src: &Path, dst: &Path) -> anyhow::Result<()> {
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

    let mut temp = tempfile::NamedTempFile::new_in(dst.parent().unwrap_or(Path::new(".")))?;
    #[cfg(unix)]
    let archive_id = {
        use std::os::unix::fs::MetadataExt;
        let m = temp.as_file().metadata()?;
        (m.dev(), m.ino())
    };
    #[cfg(not(unix))]
    let archive_path = std::fs::canonicalize(temp.path()).unwrap_or_else(|_| temp.path().to_path_buf());
    let mut writer = ZipWriter::new(temp.as_file_mut());
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    // Match the old zip -r: paths are relative to the folder, including dotfiles
    // and empty directories, and symlinks to files/directories are dereferenced.
    for entry in walkdir::WalkDir::new(src).min_depth(1).follow_links(true) {
        let entry = entry?;
        let meta = entry.metadata()?;
        #[cfg(unix)]
        let is_archive = {
            use std::os::unix::fs::MetadataExt;
            (meta.dev(), meta.ino()) == archive_id
        };
        #[cfg(not(unix))]
        let is_archive = std::fs::canonicalize(entry.path()).map(|p| p == archive_path).unwrap_or(false);
        if is_archive {
            continue; // The user can select a folder containing our temp archive.
        }
        let relative = entry.path().strip_prefix(src)?;
        let mut parts = Vec::new();
        for c in relative.components() {
            let part = c.as_os_str().to_str().ok_or_else(|| anyhow::anyhow!("Имя файла в папке должно быть в UTF-8"))?;
            if part.contains(['\\', ':']) {
                anyhow::bail!("Имя файла в папке содержит символ, несовместимый с ZIP на Windows: {part}");
            }
            parts.push(part);
        }
        let name = parts.join("/");
        #[cfg(unix)]
        let options = {
            use std::os::unix::fs::MetadataExt;
            options.unix_permissions(meta.mode() & 0o777)
        };
        if meta.is_dir() {
            writer.add_directory(name.as_str(), options)?;
        } else if meta.is_file() {
            writer.start_file(name.as_str(), options.large_file(meta.len() >= u32::MAX as u64))?;
            std::io::copy(&mut std::fs::File::open(entry.path())?, &mut writer)?;
        } else {
            anyhow::bail!("В папке есть специальный файл, который нельзя отправить: {name}");
        }
    }
    writer.finish()?;
    temp.persist_noclobber(dst)?;
    Ok(())
}

fn zip_dir(src: &Path, dst: &Path) -> anyhow::Result<()> {
    write_folder_zip(src, dst)
}

pub(crate) async fn push_transfer(app: &AppHandle, t: TransferInfo) {
    let state: tauri::State<'_, crate::state::AppState> = app.state();
    {
        let mut g = state.transfers.lock().await;
        if let Some(old) = g.iter_mut().find(|x| x.id == t.id) {
            *old = t.clone(); // повтор той же передачи — та же строка
        } else {
            g.push(t.clone());
            if g.len() > 200 { g.remove(0); }
        }
    }
    let _ = app.emit("safedrop-transfers", snapshot(app).await);
}

pub(crate) async fn update_transfer(app: &AppHandle, id: &str, done: u64, speed: u64, total: u64) {
    let state: tauri::State<'_, crate::state::AppState> = app.state();
    {
        let mut g = state.transfers.lock().await;
        if let Some(t) = g.iter_mut().find(|x| x.id == id) {
            t.done = done; t.speed_bps = speed;
            t.progress = if total > 0 { done as f32 / total as f32 } else { 0.0 };
        }
    }
    let _ = app.emit("safedrop-transfers", snapshot(app).await);
}

pub(crate) async fn set_transfer_status(app: &AppHandle, id: &str, status: &str) {
    let state: tauri::State<'_, crate::state::AppState> = app.state();
    {
        let mut g = state.transfers.lock().await;
        if let Some(t) = g.iter_mut().find(|x| x.id == id) {
            t.status = status.into();
            if status == "done" {
                t.progress = 1.0;
            }
        }
        // persist history
        let hist_path = state.history_path();
        let _ = std::fs::create_dir_all(&state.app_dir);
        let _ = crate::settings::write_atomic(&hist_path, serde_json::to_string_pretty(&*g).unwrap_or_default());
    }
    let _ = app.emit("safedrop-transfers", snapshot(app).await);
}

pub(crate) async fn finish_transfer(app: &AppHandle, id: &str) {
    set_transfer_status(app, id, "done").await;
}

/// Mark transfer as failed with a visible reason (never leaves it "active").
pub(crate) async fn set_transfer_error(app: &AppHandle, id: &str, msg: &str) {
    let state: tauri::State<'_, crate::state::AppState> = app.state();
    {
        let mut g = state.transfers.lock().await;
        if let Some(t) = g.iter_mut().find(|x| x.id == id) {
            t.status = "error".into();
            t.error = msg.chars().take(160).collect();
        }
        let hist_path = state.history_path();
        let _ = std::fs::create_dir_all(&state.app_dir);
        let _ = crate::settings::write_atomic(&hist_path, serde_json::to_string_pretty(&*g).unwrap_or_default());
    }
    let _ = app.emit("safedrop-transfers", snapshot(app).await);
}

async fn snapshot(app: &AppHandle) -> Vec<TransferInfo> {
    let state: tauri::State<'_, crate::state::AppState> = app.state();
    let x = state.transfers.lock().await.clone();
    x
}

// tiny hex helper to avoid extra dep
mod hex {
    pub fn encode(d: impl AsRef<[u8]>) -> String {
        d.as_ref().iter().map(|b| format!("{b:02x}")).collect()
    }
}

#[cfg(test)]
mod resume_tests {
    use super::{parse_ver, part_meta_matches, partial_meta_path, partial_path, publish_received, valid_fkey, RESUME_SINCE};

    #[test]
    fn folder_zip_has_relative_paths_and_empty_directories() {
        use std::io::Read;

        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir(root.join("empty")).unwrap();
        std::fs::create_dir(root.join("вложено")).unwrap();
        std::fs::write(root.join("вложено/.hidden"), b"data").unwrap();
        let archive = root.join("out.zip");
        super::zip_dir(root, &archive).unwrap();
        let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).unwrap()).unwrap();
        assert_eq!(zip.len(), 3);
        assert!(zip.by_name("empty/").unwrap().is_dir());
        let mut data = Vec::new();
        zip.by_name("вложено/.hidden").unwrap().read_to_end(&mut data).unwrap();
        assert_eq!(data, b"data");
    }

    #[test]
    fn simultaneous_downloads_keep_both_files_and_existing_name() {
        let dir = std::env::temp_dir().join(format!("safedrop-publish-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir(&dir).unwrap();
        let target = dir.join("same.txt");
        std::fs::write(&target, b"original").unwrap();
        let first = dir.join("first.part");
        let second = dir.join("second.part");
        std::fs::write(&first, b"first").unwrap();
        std::fs::write(&second, b"second").unwrap();

        let start = std::sync::Barrier::new(2);
        let (one, two) = std::thread::scope(|scope| {
            let one = scope.spawn(|| {
                start.wait();
                publish_received(&first, &target).unwrap()
            });
            start.wait();
            let two = publish_received(&second, &target).unwrap();
            (one.join().unwrap(), two)
        });
        assert_ne!(one, two);
        assert_eq!(std::fs::read(&target).unwrap(), b"original");
        assert_eq!(std::fs::read(one).unwrap(), b"first");
        assert_eq!(std::fs::read(two).unwrap(), b"second");
        assert!(!first.exists() && !second.exists());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn resume_only_for_the_same_accepted_file() {
        let raw = br#"{"name":"movie.mkv","size":1000}"#;
        assert!(part_meta_matches(raw, "movie.mkv", 1000));
        assert!(!part_meta_matches(raw, "evil.exe", 1000));
        assert!(!part_meta_matches(raw, "movie.mkv", 2000));
        assert!(!part_meta_matches(b"", "movie.mkv", 1000));
        assert!(!part_meta_matches(b"garbage", "movie.mkv", 1000));
    }

    #[test]
    fn part_meta_sits_next_to_the_part() {
        let p = partial_path("C:/LoadDrop", "26.1.2.3", "0123456789abcdef0123456789abcdef");
        let m = partial_meta_path(&p);
        assert_eq!(m.parent(), p.parent());
        assert!(m.to_string_lossy().ends_with("_0123456789abcdef0123456789abcdef.part.json"));
    }

    #[test]
    fn versions_gate_resume() {
        assert!(parse_ver("0.3.26").unwrap() >= RESUME_SINCE);
        assert!(parse_ver("0.4").unwrap() >= RESUME_SINCE);
        assert!(parse_ver("0.3.25").unwrap() < RESUME_SINCE);
        assert!(parse_ver("").is_none());
        assert!(parse_ver("abc").is_none());
    }

    #[test]
    fn network_file_names_stay_plain_files() {
        use super::sanitize;
        assert_eq!(sanitize("..\\..\\Windows\\evil.exe"), "evil.exe");
        assert_eq!(sanitize("../../etc/passwd"), "passwd");
        assert_eq!(sanitize("C:evil.exe"), "C_evil.exe");
        assert_eq!(sanitize("a.txt:stream"), "a.txt_stream");
        assert_eq!(sanitize(".."), "file");
        assert_eq!(sanitize(""), "file");
        assert_eq!(sanitize("doc.txt. . "), "doc.txt");
        assert_eq!(sanitize("CON"), "_CON.txt");
        assert_eq!(sanitize("nul.tar.gz"), "_nul.tar.gz.txt");
        assert_eq!(sanitize("com1.txt"), "_com1.txt.txt");
        assert_eq!(sanitize("console.txt"), "console.txt");
        assert_eq!(sanitize("Desktop.ini"), "_Desktop.ini.txt");
        assert_eq!(sanitize("x.lnk"), "_x.lnk.txt");
        assert_eq!(sanitize("photo\u{202E}gpj.exe"), "photogpj.exe");
        assert_eq!(sanitize("a\nb\0c"), "abc");
        assert_eq!(sanitize("Don\u{2019}t.txt"), "Don\u{2019}t.txt");
        assert!(sanitize(&"я".repeat(500)).chars().count() <= 200);
        let long = sanitize(&format!("{}.pdf", "б".repeat(300)));
        assert!(long.chars().count() <= 200 && long.ends_with(".pdf"), "{long}");
        assert_eq!(sanitize("SafeDrop_0.3.46_x64-setup.exe"), "SafeDrop_0.3.46_x64-setup.exe");
    }

    #[cfg(windows)]
    #[test]
    fn received_file_gets_mark_of_the_web() {
        let dir = tempfile::tempdir().unwrap();
        let f = dir.path().join("got.exe");
        std::fs::write(&f, b"x").unwrap();
        super::mark_from_internet(&f);
        let mut ads = f.as_os_str().to_owned();
        ads.push(":Zone.Identifier");
        let z = std::fs::read_to_string(std::path::PathBuf::from(ads)).unwrap();
        assert!(z.contains("ZoneId=3"));
    }

    #[test]
    fn fkey_must_be_hex_and_sized() {
        assert!(valid_fkey("0123456789abcdef0123456789abcdef"));
        assert!(!valid_fkey("../../evil"));
        assert!(!valid_fkey("short"));
        assert!(!valid_fkey(&"a".repeat(65)));
    }

    #[test]
    fn partial_path_stays_inside_partial_dir() {
        let p = partial_path("C:/LoadDrop","26.1.2.3", "0123456789abcdef0123456789abcdef");
        let s = p.to_string_lossy();
        assert!(s.contains(".safedrop-partial"));
        assert!(s.ends_with("26-1-2-3_0123456789abcdef0123456789abcdef.part"));
    }
}

#[cfg(test)]
mod acceptance_tests {
    use super::{chat_media_ok, media_quota, should_auto_accept};

    #[test]
    fn chat_media_from_one_sender_is_limited_per_day() {
        let mb = 1024 * 1024;
        for _ in 0..10 {
            assert!(media_quota("quota-test-a", 20 * mb));
        }
        assert!(!media_quota("quota-test-a", 1));
        assert!(media_quota("quota-test-b", 20 * mb));
    }

    #[test]
    fn chat_media_only_audio_and_video() {
        assert!(chat_media_ok("safedrop-voice-1.webm", 40_000));
        assert!(chat_media_ok("clip.MP4", 50 * 1024 * 1024));
        assert!(!chat_media_ok("setup.exe", 10));
        assert!(!chat_media_ok("voice.webm", 3 * 1024 * 1024 * 1024));
    }

    #[test]
    fn auto_accept_requires_all_three_conditions() {
        let one_mb = 1024 * 1024;
        assert!(should_auto_accept(true, true, one_mb, 1));
        assert!(!should_auto_accept(false, true, one_mb, 1));
        assert!(!should_auto_accept(true, false, one_mb, 1));
        assert!(!should_auto_accept(true, true, one_mb + 1, 1));
        assert!(!should_auto_accept(true, true, 1, 0));
    }
}
