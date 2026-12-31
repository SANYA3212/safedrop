//! Signaling server: profiles sync + chat + WebRTC call signaling.
//! Port = sig_port (default 47832). Protocol: one JSON object per TCP connection,
//! terminated by newline. Large avatar dataURLs (~200KB) are OK.

use crate::state::{AppState, ChatMsg, Group, GroupSyncState, Peer};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::{
    io::{AsyncWrite, AsyncWriteExt, BufReader},
    net::{TcpListener, TcpStream},
};

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct GroupRef {
    #[serde(default)]
    pub id: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub members: Vec<String>,
    #[serde(default)]
    pub initiator: String,
    #[serde(default)]
    pub session: String,
    #[serde(default)]
    pub mesh: bool,
    /// Другие адреса каждого участника (параллельно `members`): по ним участники
    /// узнают друг друга, если знают друг друга по разным адресам (Radmin / сервер).
    #[serde(default)]
    pub aliases: Vec<Vec<String>>,
}

impl GroupRef {
    /// Не больше 64 участников по 8 коротких адресов; иначе адреса отбрасываются.
    fn trim_aliases(&mut self) {
        if self.aliases.len() > 64
            || self.aliases.iter().any(|a| a.len() > 8 || a.iter().any(|x| x.is_empty() || x.len() > 80))
        {
            self.aliases.clear();
        }
    }
}

/// Размеры и формат «в группе идёт звонок». Адрес через сервер (`sd-` и 64 знака
/// ID) длиннее 64: с таким пределом сообщение терялось у всех, кто на сервере.
fn group_call_state_ok(group: &str, session: &str, name: &str, initiator: &str, members: &[String]) -> bool {
    !group.is_empty() && group.len() <= 128 && name.len() <= 256 && initiator.len() <= 128
        && members.len() <= 64 && members.iter().all(|m| !m.is_empty() && m.len() <= 128)
        && (session.is_empty() || uuid::Uuid::parse_str(session).is_ok())
}

#[derive(Debug, serde::Serialize, serde::Deserialize)]
#[serde(tag = "kind")]
pub(crate) enum Frame {
    #[serde(rename = "hello")]
    Hello { nickname: String, avatar: String, device: String, #[serde(default)] file_confirm: bool, #[serde(default)] chat_ack: bool, #[serde(default)] watch: bool, #[serde(default)] version: String, #[serde(default)] group_sync: GroupSyncState, /* прямые адреса отправителя */ #[serde(default)] addrs: Vec<String> },
    #[serde(rename = "hello-reply")]
    HelloReply { nickname: String, avatar: String, device: String, #[serde(default)] file_confirm: bool, #[serde(default)] chat_ack: bool, #[serde(default)] watch: bool, #[serde(default)] version: String, #[serde(default)] group_sync: GroupSyncState, /* прямые адреса отправителя */ #[serde(default)] addrs: Vec<String> },
    #[serde(rename = "group-sync")]
    GroupSync { #[serde(default)] state: GroupSyncState },
    #[serde(rename = "chat")]
    Chat {
        from: String,
        nickname: String,
        text: String,
        ts: String,
        #[serde(default)]
        id: String,
        #[serde(default)]
        sent_at: i64,
        #[serde(default)]
        image: String,
        #[serde(default)]
        images: Vec<String>,
        #[serde(default)]
        audio: String,
        #[serde(default)]
        to_group: Option<String>,
        #[serde(default)]
        group_name: String,
        #[serde(default)]
        members: Vec<String>,
        #[serde(default)]
        reply_to: String,
        #[serde(default)]
        forwarded_from: String,
    },
    #[serde(rename = "chat-sync-request")]
    ChatSyncRequest { #[serde(default)] known_ids: Vec<String> },
    #[serde(rename = "chat-sync")]
    ChatSync { messages: Vec<ChatMsg> },
    #[serde(rename = "chat-ack")]
    ChatAck { ids: Vec<String> },
    #[serde(rename = "chat-read")]
    ChatRead { from: String, id: String },
    #[serde(rename = "call-offer")]
    CallOffer { from: String, sdp: String, #[serde(default)] group: Option<GroupRef>, #[serde(default)] dev: String, #[serde(default)] call: String },
    /// Звонок один на один оборвался, а мы в нём остались: ждём ещё `left` секунд.
    #[serde(rename = "call-wait")]
    CallWait { from: String, call: String, left: u32, #[serde(default)] dev: String },
    /// Новое соединение для того же звонка (`call`) после обрыва или вылета.
    #[serde(rename = "call-resume")]
    CallResume { from: String, sdp: String, call: String, #[serde(default)] dev: String },
    #[serde(rename = "call-answer")]
    CallAnswer { from: String, sdp: String, #[serde(default)] dev: String },
    #[serde(rename = "ice")]
    Ice { from: String, candidate: String },
    #[serde(rename = "call-hangup")]
    Hangup { from: String, #[serde(default)] dev: String },
    #[serde(rename = "screen-offer")]
    ScreenOffer { from: String, sdp: String, share_id: String, #[serde(default)] label: String, #[serde(default)] with_audio: bool, #[serde(default)] call_id: String },
    #[serde(rename = "screen-answer")]
    ScreenAnswer { from: String, share_id: String, sdp: String },
    #[serde(rename = "screen-ice")]
    ScreenIce { from: String, share_id: String, candidate: String },
    #[serde(rename = "screen-stop")]
    ScreenStop { from: String, share_id: String, #[serde(default)] request: bool },
    #[serde(rename = "profile-hash")]
    ProfileHash { hash: String, device: String },
    /// `activity`: нет поля — не трогать (старая версия или телефон того же
    /// аккаунта), пустое — статуса нет.
    #[serde(rename = "presence")]
    Presence { state: String, #[serde(default)] detail: String, #[serde(default)] activity: Option<crate::activity::Activity> },
    #[serde(rename = "chat-delete")]
    ChatDelete { from: String, ids: Vec<String>, all: bool },
    #[serde(rename = "chat-edit")]
    ChatEdit { from: String, id: String, text: String, #[serde(default)] edited_at: i64 },
    #[serde(rename = "chat-react")]
    ChatReact { from: String, nickname: String, id: String, emoji: String, #[serde(default)] remove: bool },
    #[serde(rename = "chat-typing")]
    ChatTyping { from: String, nickname: String, #[serde(default)] to_group: Option<String> },
    /// Идёт ли групповой звонок и кто в нём: участники рассылают это членам
    /// группы, чтобы те видели звонок и могли войти (или вернуться) в него.
    #[serde(rename = "group-call-state")]
    GroupCallState { from: String, group: String, #[serde(default)] session: String, #[serde(default)] name: String, #[serde(default)] initiator: String, #[serde(default)] members: Vec<String>, #[serde(default)] active: bool },
    #[serde(rename = "yt-sync")]
    YtSync { from: String, #[serde(default)] ip: String, #[serde(default)] nickname: String, #[serde(default)] action: String, #[serde(default)] video: String, #[serde(default)] pos: f64, #[serde(default)] paused: bool, #[serde(default)] at: i64, #[serde(default)] seq: i64, #[serde(default)] title: String, #[serde(default)] by: String, #[serde(default)] watching: bool, #[serde(default)] vertical: bool, #[serde(default)] queue: serde_json::Value, #[serde(default)] qv: i64, #[serde(default, rename = "loop")] repeat: String, #[serde(default)] lv: i64, #[serde(default)] to_group: Option<String> },
    /// «Листать вместе»: участник открыл страницу в окне браузера.
    #[serde(rename = "web-sync")]
    WebSync { from: String, #[serde(default)] action: String, #[serde(default)] url: String, #[serde(default)] title: String, #[serde(default)] at: i64, #[serde(default)] media: String, #[serde(default)] t: f64, #[serde(default)] x: f64, #[serde(default)] y: f64, #[serde(default)] h: f64, #[serde(default)] v: i64, #[serde(default)] seq: i64, #[serde(default)] to_group: Option<String> },
    #[serde(other)]
    Unknown,
}

/// Hash of a profile (nick+avatar) for cheap change detection.
pub fn profile_hash(nick: &str, avatar: &str) -> String {
    use sha2::{Digest, Sha256};
    let mut h = Sha256::new();
    h.update(nick.as_bytes());
    h.update([0u8]);
    h.update(avatar.as_bytes());
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

const MAX_AVATAR: usize = 300_000; // chars

/// Peers' avatars and chat images are rendered as <img src>, so accept only a
/// plain base64 image data URL — anything else could break out of the attribute.
pub fn is_data_image(s: &str) -> bool {
    let body = ["data:image/png;base64,", "data:image/jpeg;base64,", "data:image/webp;base64,", "data:image/gif;base64,"]
        .iter()
        .find_map(|p| s.strip_prefix(p));
    match body {
        Some(b) => b.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'+' || c == b'/' || c == b'='),
        None => false,
    }
}

fn trim_avatar(s: &str) -> String {
    if s.len() > MAX_AVATAR || !is_data_image(s) {
        String::new()
    } else {
        s.to_string()
    }
}

/// Sender clocks can be wrong or in another time zone: never trust timestamps
/// from the future. Old clients only send `ts` (HH:MM), keep it as a fallback.
fn normalize_sent_at(sent_at: i64) -> i64 {
    if sent_at <= 0 { 0 } else { sent_at.min(chrono::Utc::now().timestamp_millis()).max(1) }
}

const SIGNAL_SLOTS: usize = 128;

pub async fn run_signal_server(app: AppHandle, port: u16) {
    let addr = format!("0.0.0.0:{port}");
    let listener = match TcpListener::bind(&addr).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("SafeDrop signal bind {addr} failed: {e}");
            return;
        }
    };
    println!("SafeDrop signal on {addr}");
    // Кадр живёт секунды; столько одновременных соединений с запасом хватает
    // на группы и звонки, а зависшие или зацикленные клиенты не съедят память.
    let slots = std::sync::Arc::new(tokio::sync::Semaphore::new(SIGNAL_SLOTS));
    loop {
        let (sock, peer_addr) = match listener.accept().await {
            Ok(x) => x,
            Err(_) => continue,
        };
        let Ok(permit) = slots.clone().try_acquire_owned() else {
            eprintln!("signal: занято {SIGNAL_SLOTS} соединений, {peer_addr} отклонён");
            continue; // сокет закрывается здесь
        };
        let app2 = app.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let ip = peer_addr.ip().to_string();
            if let Err(e) = handle_frame(app2, sock, ip).await {
                eprintln!("signal error: {e}");
            }
        });
    }
}

async fn handle_frame(app: AppHandle, sock: TcpStream, ip: String) -> Result<(), String> {
    let (sock, auth) = match crate::tls::accept(sock).await {
        Ok(x) => x,
        Err(e) if e.kind() == std::io::ErrorKind::UnexpectedEof => return Ok(()), // tcp_ping
        Err(e) => return Err(e.to_string()),
    };
    // контакт с запомненным ключом: чужой ключ или соединение без ключа не разбираем
    crate::tls::check_inbound(&ip, &auth)?;
    // пришёл напрямую со своим ключом: по этому адресу ему можно ответить
    if auth.fp.is_some() {
        crate::ident::note_inbound(&ip);
    }
    serve_frame(app, sock, ip).await
}

/// Один кадр с уже установленного соединения (напрямую или через сервер).
pub(crate) async fn serve_frame(app: AppHandle, mut sock: crate::tls::Stream, ip: String) -> Result<(), String> {
    let mut reader = BufReader::new(&mut sock);
    // one JSON line per connection, size- and time-limited
    let buf = crate::quic::read_line_limited(&mut reader, crate::quic::MAX_LINE, std::time::Duration::from_secs(60)).await?;
    if buf.is_empty() {
        return Ok(());
    }
    if buf.len() > crate::quic::MAX_LINE {
        return Err("frame too big".into());
    }
    let frame: Frame = serde_json::from_slice(&buf).map_err(|e| e.to_string())?;
    drop(reader);
    let r = process_frame(&app, frame, ip, &mut sock).await;
    // TLS держит ответ в буфере до flush; shutdown корректно закрывает сессию
    let _ = sock.flush().await;
    let _ = sock.shutdown().await;
    r
}

async fn persist_group_sync(state: &AppState) {
    let sync = state.group_sync.lock().await.clone();
    let _ = std::fs::create_dir_all(&state.app_dir);
    if let Ok(data) = serde_json::to_string_pretty(&sync) {
        let _ = crate::settings::write_atomic(&state.group_sync_path(), data);
    }
}

/// Who sent a frame: every address of that contact (LAN, Radmin, ...) and its
/// nickname from hello. An unknown host gets just the connection IP.
async fn sender_identity(state: &AppState, ip: &str) -> (Vec<String>, String) {
    let peers = state.peers.lock().await;
    let mut addrs = vec![ip.to_string()];
    let mut nick = peers.get(ip).map(|p| p.nickname.trim().to_string()).unwrap_or_default();
    for p in peers.values().filter(|p| p.ip == ip || p.ips.iter().any(|x| x == ip)) {
        addrs.push(p.ip.clone());
        addrs.extend(p.ips.iter().cloned());
        if nick.is_empty() { nick = p.nickname.trim().to_string(); }
    }
    addrs.retain(|a| !a.is_empty());
    addrs.sort();
    addrs.dedup();
    (addrs, nick)
}

/// Chats a peer may edit/react in: its direct chat (stored under any of its
/// addresses) and the groups it is a member of. For groups the value lists
/// the nicknames of the other members (messages carry no sender IP).
async fn sender_chats(state: &AppState, addrs: &[String]) -> Vec<(String, Vec<String>)> {
    let groups: Vec<Group> = state.groups.lock().await.clone();
    let peers = state.peers.lock().await;
    let mut out: Vec<(String, Vec<String>)> = addrs.iter().map(|a| (a.clone(), Vec::new())).collect();
    for g in groups.iter().filter(|g| g.members.iter().any(|m| addrs.contains(m))) {
        let others = g.members.iter()
            .filter(|m| !addrs.contains(m))
            .filter_map(|m| peers.get(m).or_else(|| peers.values().find(|p| p.ips.iter().any(|x| x == m))))
            .map(|p| p.nickname.trim().to_string())
            .filter(|n| !n.is_empty())
            .collect();
        out.push((format!("g:{}", g.id), others));
    }
    out
}

/// Group id seen anywhere locally (group list or sync records).
fn group_known(gid: &str, groups: &[Group], sync: &GroupSyncState) -> bool {
    groups.iter().any(|g| g.id == gid)
        || sync.deleted.iter().any(|d| d.id == gid)
        || sync.departures.iter().any(|d| d.group_id == gid)
        || sync.rejoins.iter().any(|r| r.group_id == gid)
        || sync.metas.iter().any(|m| m.id == gid)
}

/// The source is a current member of the group. Past records give no rights:
/// a self-made departure or rejoin must not turn a stranger into a "member".
/// A departure of any of its addresses counts: a removed member must not come
/// back through its second address (LAN / Radmin / `sd-`).
fn current_member(gid: &str, src: &[String], groups: &[Group], sync: &GroupSyncState) -> bool {
    groups.iter().any(|g| g.id == gid && g.members.iter().any(|m| src.contains(m)))
        && !sync.departures.iter().any(|d| d.group_id == gid && src.contains(&d.member_ip))
}

/// Group records a contact may see: groups it is a member of, and records about
/// itself (its own removal, a deleted group it was in). A stranger gets nothing.
fn sync_for(sync: &GroupSyncState, groups: &[Group], addrs: &[String]) -> GroupSyncState {
    let mine = |gid: &str| current_member(gid, addrs, groups, sync);
    // записи, где он был в составе (наш выход доходит и после удаления группы у нас)
    let listed = |members: &Vec<String>| members.iter().any(|m| addrs.contains(m));
    GroupSyncState {
        deleted: sync.deleted.iter().filter(|d| mine(&d.id) || listed(&d.members)).cloned().collect(),
        departures: sync.departures.iter().filter(|d| mine(&d.group_id) || addrs.contains(&d.member_ip) || listed(&d.members)).cloned().collect(),
        rejoins: sync.rejoins.iter().filter(|r| mine(&r.group_id) || addrs.contains(&r.member_ip) || listed(&r.members)).cloned().collect(),
        metas: sync.metas.iter().filter(|m| mine(&m.id)).cloned().collect(),
    }
}

/// Что было при запуске: история пуста совсем (переустановка, «Сбросить всё»),
/// когда запустились и какие адреса контактов уже были известны.
struct Startup {
    fresh: bool,
    at: std::time::Instant,
    known: std::collections::HashSet<String>,
}

fn startup() -> &'static std::sync::OnceLock<Startup> {
    static S: std::sync::OnceLock<Startup> = std::sync::OnceLock::new();
    &S
}

/// Запомнить состояние после загрузки чатов и контактов (один раз при старте).
pub fn note_startup(chats_empty: bool, known: std::collections::HashSet<String>) {
    let _ = startup().set(Startup { fresh: chats_empty, at: std::time::Instant::now(), known });
}

/// Из чьей копии истории можно вернуть «свои» сообщения в пустой чат: в первые
/// 30 минут после запуска с пустой историей — от любого (переустановка: друзья
/// возвращают переписку), иначе — только от контакта, известного до запуска.
/// Новый собеседник на обжитом SafeDrop «твоих» слов вписать не может.
fn restore_allowed(ip: &str) -> bool {
    match startup().get() {
        Some(s) => (s.fresh && s.at.elapsed() < std::time::Duration::from_secs(1800)) || s.known.contains(ip),
        None => false,
    }
}

/// Окна восстановления истории: (от кого, чат) → до какого времени принимать
/// из его копии «свои» сообщения (чат был пуст, когда она начала приходить).
fn restore_windows() -> &'static std::sync::Mutex<std::collections::HashMap<(String, String), std::time::Instant>> {
    static W: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<(String, String), std::time::Instant>>> = std::sync::OnceLock::new();
    W.get_or_init(Default::default)
}

/// Пределы group-sync из сети: записей в кадре, участников в записи и всего
/// хранимых записей (иначе один кадр раздувал состояние и рассылку).
const SYNC_IN_MAX: usize = 256;
const SYNC_MEMBERS_MAX: usize = 256;
const SYNC_STORED_MAX: usize = 8192;
/// Из них — о группах, где нас нет (их присылает кто угодно).
const SYNC_FOREIGN_MAX: usize = 512;
/// Групп у нас всего и новых групп по приглашениям за один кадр.
const MAX_GROUPS: usize = 256;
const INVITES_PER_FRAME: usize = 4;
/// Групп, в которых состоит один недоверенный отправитель: посторонний не
/// займёт общий предел, и группа от друга всё равно создастся.
const GROUPS_PER_SENDER: usize = 16;

/// Можно ли завести ещё одну группу от этого отправителя (`pending` — уже
/// принятые в этом кадре). Доверенным — вдвое больший общий предел и без
/// предела на отправителя.
fn may_add_group(groups: &[Group], src: &[String], trusted: bool, pending: usize) -> bool {
    let total = groups.len() + pending;
    if trusted {
        return total < MAX_GROUPS * 2;
    }
    let by_sender = groups.iter().filter(|g| g.members.iter().any(|m| src.contains(m))).count() + pending;
    total < MAX_GROUPS && by_sender < GROUPS_PER_SENDER
}

/// Merge group deletions, departures and re-joins, then relay newly learned
/// records to the other participants so offline peers converge as well.
/// Records from a remote host (`source_ip`) are accepted only from members of
/// that group; local commands (`None`) are trusted.
pub async fn merge_group_sync(app: &AppHandle, incoming: GroupSyncState, source_ip: Option<&str>) {
    let state: tauri::State<'_, AppState> = app.state();
    let mut forwarded = GroupSyncState::default();
    let src_addrs: Option<Vec<String>> = match source_ip {
        Some(ip) => Some(sender_identity(&state, ip).await.0),
        None => None,
    };
    let local_groups: Vec<Group> = if src_addrs.is_some() { state.groups.lock().await.clone() } else { Vec::new() };
    let src_trusted = match source_ip {
        Some(ip) => state.peers.lock().await.get(ip).is_some_and(|p| p.trusted),
        None => true,
    };
    // кому вообще можно пересылать: контакты и участники групп ДО этого кадра
    // (иначе участники только что присланной «группы» сразу стали бы «знакомыми»)
    let known: std::collections::HashSet<String> = {
        let peers = state.peers.lock().await;
        let groups = state.groups.lock().await;
        peers.values().flat_map(|p| std::iter::once(p.ip.clone()).chain(p.ips.iter().cloned()))
            .chain(groups.iter().flat_map(|g| g.members.iter().cloned()))
            .collect()
    };
    {
        let mut local = state.group_sync.lock().await;
        // приглашение в группу, принятое выше в этом же кадре, делает
        // пригласившего участником и для записей ниже (название, аватарка):
        // иначе аватарка новой группы отбрасывалась, пока группа не появится
        let invited: std::cell::RefCell<std::collections::HashSet<String>> = Default::default();
        let trusted = |gid: &str, local: &GroupSyncState| match &src_addrs {
            None => true,
            Some(src) => current_member(gid, src, &local_groups, local) || invited.borrow().contains(gid),
        };
        let unknown = |gid: &str, local: &GroupSyncState| !group_known(gid, &local_groups, local);
        let stored = |l: &GroupSyncState| l.deleted.len() + l.departures.len() + l.rejoins.len() + l.metas.len();
        // записи о группах, где нас нет: их может прислать кто угодно, а хранятся
        // они вечно — немного и без тяжёлого (пентест: один кадр — 1,5 МБ, предел
        // был 8192 записи по 256 адресов, у названий — аватарки по 300 КБ)
        let ours = |gid: &str| local_groups.iter().any(|g| g.id == gid);
        let foreign = |l: &GroupSyncState| {
            l.deleted.iter().filter(|x| !ours(&x.id)).count()
                + l.departures.iter().filter(|x| !ours(&x.group_id)).count()
                + l.rejoins.iter().filter(|x| !ours(&x.group_id)).count()
                + l.metas.iter().filter(|x| !ours(&x.id)).count()
        };
        // новые записи о чужих группах — только пока есть место
        let room = |gid: &str, l: &GroupSyncState| trusted(gid, l) || (stored(l) < SYNC_STORED_MAX && foreign(l) < SYNC_FOREIGN_MAX);
        let local_ips: std::collections::HashSet<String> = crate::discovery::my_ips().into_iter().collect();
        let remote = src_addrs.is_some();
        let cap = |v: &mut Vec<String>| {
            v.retain(|m| !m.is_empty() && m.len() <= 128);
            v.truncate(SYNC_MEMBERS_MAX);
        };
        let take = |n: usize| if remote { SYNC_IN_MAX } else { n };
        let n_del = take(incoming.deleted.len());
        for mut deletion in incoming.deleted.into_iter().take(n_del) {
            if deletion.id.is_empty() || deletion.id.len() > 128 { continue; }
            // unknown group: nothing to delete, keep the record so it propagates
            if !trusted(&deletion.id, &local) && !unknown(&deletion.id, &local) { continue; }
            if !local.deleted.iter().any(|x| x.id == deletion.id) && !room(&deletion.id, &local) { continue; }
            cap(&mut deletion.members);
            if !trusted(&deletion.id, &local) {
                // удаление незнакомой группы: помним только сам факт
                deletion.members.clear();
            }
            deletion.members.sort();
            deletion.members.dedup();
            if let Some(current) = local.deleted.iter_mut().find(|x| x.id == deletion.id) {
                let old = current.clone();
                current.deleted_at = current.deleted_at.max(deletion.deleted_at);
                current.members.extend(deletion.members);
                current.members.sort();
                current.members.dedup();
                current.members.truncate(SYNC_MEMBERS_MAX);
                if *current != old { forwarded.deleted.push(current.clone()); }
            } else {
                local.deleted.push(deletion.clone());
                forwarded.deleted.push(deletion);
            }
        }
        let n_dep = take(incoming.departures.len());
        for mut departure in incoming.departures.into_iter().take(n_dep) {
            if departure.group_id.is_empty() || departure.member_ip.is_empty() || departure.group_id.len() > 128 || departure.member_ip.len() > 128 { continue; }
            // a member leaves itself, or a member removes someone
            if !trusted(&departure.group_id, &local) { continue; }
            cap(&mut departure.members);
            if local.rejoins.iter().any(|r| r.group_id == departure.group_id && r.member_ip == departure.member_ip && r.joined_at >= departure.left_at) { continue; }
            departure.members.sort();
            departure.members.dedup();
            if let Some(current) = local.departures.iter_mut().find(|x| x.group_id == departure.group_id && x.member_ip == departure.member_ip) {
                let old = current.clone();
                current.left_at = current.left_at.max(departure.left_at);
                current.members.extend(departure.members);
                current.members.push(current.member_ip.clone());
                current.members.sort();
                current.members.dedup();
                current.members.truncate(SYNC_MEMBERS_MAX);
                if *current != old { forwarded.departures.push(current.clone()); }
            } else {
                departure.members.push(departure.member_ip.clone());
                departure.members.sort();
                departure.members.dedup();
                local.departures.push(departure.clone());
                forwarded.departures.push(departure);
            }
        }
        let n_rej = take(incoming.rejoins.len());
        let mut invites = 0usize;
        for mut rejoin in incoming.rejoins.into_iter().take(n_rej) {
            if rejoin.group_id.is_empty() || rejoin.member_ip.is_empty() || rejoin.group_id.len() > 128 || rejoin.member_ip.len() > 128 { continue; }
            // added by a current member, or an invite of us: to a group we never
            // saw, or back into a group we left, by someone who was in it with us
            // (a stranger can no longer add itself to someone else's group)
            let for_me = local_ips.contains(&rejoin.member_ip);
            let back = for_me && src_addrs.as_ref().is_some_and(|src| {
                !local.deleted.iter().any(|d| d.id == rejoin.group_id)
                    // зовёт тот, кто сам из группы не выходил и не исключён
                    && !local.departures.iter().any(|d| d.group_id == rejoin.group_id && src.contains(&d.member_ip))
                    && local.departures.iter().any(|d| {
                        d.group_id == rejoin.group_id && local_ips.contains(&d.member_ip)
                            && d.left_at < rejoin.joined_at && d.members.iter().any(|m| src.contains(m))
                    })
            });
            let invite = for_me && (unknown(&rejoin.group_id, &local) || back);
            if !trusted(&rejoin.group_id, &local) && !invite { continue; }
            if invite && !trusted(&rejoin.group_id, &local) {
                // приглашение создаёт у нас группу: не больше нескольких за кадр
                // и не больше MAX_GROUPS всего (иначе их можно наплодить без конца)
                let src = src_addrs.as_deref().unwrap_or(&[]);
                if invites >= INVITES_PER_FRAME || !may_add_group(&local_groups, src, src_trusted, invites) { continue; }
                invites += 1;
            }
            if !local.rejoins.iter().any(|x| x.group_id == rejoin.group_id && x.member_ip == rejoin.member_ip) && !room(&rejoin.group_id, &local) { continue; }
            cap(&mut rejoin.members);
            if invite {
                // пригласивший — участник: у себя в составе он себя не пишет
                if let Some(ip) = source_ip {
                    rejoin.members.push(ip.to_string());
                }
            }
            rejoin.name = rejoin.name.chars().take(40).collect();
            if local.departures.iter().any(|d| d.group_id == rejoin.group_id && d.member_ip == rejoin.member_ip && d.left_at >= rejoin.joined_at) { continue; }
            if invite { invited.borrow_mut().insert(rejoin.group_id.clone()); }
            let rejoin_group_id = rejoin.group_id.clone();
            let rejoin_member_ip = rejoin.member_ip.clone();
            rejoin.members.push(rejoin.member_ip.clone());
            rejoin.members.sort();
            rejoin.members.dedup();
            if let Some(current) = local.rejoins.iter_mut().find(|x| x.group_id == rejoin.group_id && x.member_ip == rejoin.member_ip) {
                let old = current.clone();
                if rejoin.joined_at >= current.joined_at {
                    current.joined_at = rejoin.joined_at;
                    if !rejoin.name.is_empty() { current.name = rejoin.name; }
                }
                current.members.extend(rejoin.members);
                current.members.sort();
                current.members.dedup();
                current.members.truncate(SYNC_MEMBERS_MAX);
                if *current != old { forwarded.rejoins.push(current.clone()); }
            } else {
                local.rejoins.push(rejoin.clone());
                forwarded.rejoins.push(rejoin);
            }
            local.departures.retain(|d| !(d.group_id == rejoin_group_id && d.member_ip == rejoin_member_ip));
        }
        let n_meta = take(incoming.metas.len());
        for mut meta in incoming.metas.into_iter().take(n_meta) {
            if meta.id.is_empty() || meta.id.len() > 128 { continue; }
            // rename/avatar only from members (or for a group new to us)
            if !trusted(&meta.id, &local) && !unknown(&meta.id, &local) { continue; }
            if !local.metas.iter().any(|x| x.id == meta.id) && !room(&meta.id, &local) { continue; }
            meta.avatar = if trusted(&meta.id, &local) { trim_avatar(&meta.avatar) } else { String::new() };
            meta.name = meta.name.chars().take(40).collect();
            if let Some(current) = local.metas.iter_mut().find(|x| x.id == meta.id) {
                if meta.updated_at >= current.updated_at {
                    let old = current.clone();
                    if !meta.name.is_empty() { current.name = meta.name; }
                    current.avatar = meta.avatar;
                    current.updated_at = current.updated_at.max(meta.updated_at);
                    if *current != old { forwarded.metas.push(current.clone()); }
                }
            } else {
                local.metas.push(meta.clone());
                forwarded.metas.push(meta);
            }
        }
    }
    if forwarded.deleted.is_empty() && forwarded.departures.is_empty() && forwarded.rejoins.is_empty() && forwarded.metas.is_empty() { return; }
    persist_group_sync(&state).await;

    let local_ips: std::collections::HashSet<String> = crate::discovery::my_ips().into_iter().collect();
    let deleted_ids: std::collections::HashSet<String> = forwarded.deleted.iter().map(|d| d.id.clone()).collect();
    let all_deleted: std::collections::HashSet<String> = state.group_sync.lock().await.deleted.iter().map(|d| d.id.clone()).collect();
    let (all_departures, all_rejoins) = {
        let sync = state.group_sync.lock().await;
        (sync.departures.clone(), sync.rejoins.clone())
    };
    let local_departures: std::collections::HashSet<String> = all_departures.iter()
        .filter(|d| local_ips.contains(&d.member_ip))
        .map(|d| d.group_id.clone()).collect();

    let all_metas = state.group_sync.lock().await.metas.clone();
    let groups_changed = {
        let mut groups = state.groups.lock().await;
        let old = groups.clone();
        groups.retain(|g| !all_deleted.contains(&g.id) && !local_departures.contains(&g.id));
        for rejoin in &all_rejoins {
            if all_deleted.contains(&rejoin.group_id) { continue; }
            if all_departures.iter().any(|d| d.group_id == rejoin.group_id && d.member_ip == rejoin.member_ip && d.left_at >= rejoin.joined_at) { continue; }
            if local_ips.contains(&rejoin.member_ip) && !groups.iter().any(|g| g.id == rejoin.group_id) {
                groups.push(Group { id: rejoin.group_id.clone(), name: rejoin.name.clone(), members: rejoin.members.clone(), avatar: String::new(), updated_at: 0 });
            }
            if let Some(group) = groups.iter_mut().find(|g| g.id == rejoin.group_id) {
                group.members.extend(rejoin.members.iter().cloned());
                group.members.sort();
                group.members.dedup();
            }
        }
        for group in groups.iter_mut() {
            group.members.retain(|member| !all_departures.iter().any(|d| d.group_id == group.id && d.member_ip == *member));
        }
        // название и аватарка — после приглашений: группа из приглашения в этом
        // же кадре получает их сразу, а не со следующим hello
        for meta in &all_metas {
            if let Some(group) = groups.iter_mut().find(|g| g.id == meta.id) {
                if meta.updated_at >= group.updated_at {
                    if !meta.name.is_empty() { group.name = meta.name.clone(); }
                    group.avatar = meta.avatar.clone();
                    group.updated_at = meta.updated_at;
                }
            }
        }
        *groups != old
    };
    let chats_changed = {
        let mut chats = state.chats.lock().await;
        let old_len = chats.len();
        for id in deleted_ids.iter().chain(local_departures.iter()) {
            chats.remove(&format!("g:{id}"));
        }
        chats.len() != old_len
    };
    if groups_changed { persist_groups(&state).await; }
    if chats_changed { persist_chats(&state).await; }
    let groups: Vec<Group> = state.groups.lock().await.clone();
    let _ = app.emit("safedrop-groups", groups);
    for id in deleted_ids.iter().chain(local_departures.iter()) {
        let _ = app.emit("safedrop-chat-changed", serde_json::json!({"peer": format!("g:{id}")}));
    }

    let mut targets = std::collections::HashSet::new();
    for deletion in &forwarded.deleted { targets.extend(deletion.members.iter().cloned()); }
    for departure in &forwarded.departures { targets.extend(departure.members.iter().cloned()); }
    for rejoin in &forwarded.rejoins {
        targets.extend(rejoin.members.iter().cloned());
        targets.insert(rejoin.member_ip.clone());
    }
    if !forwarded.metas.is_empty() {
        let groups_for_metas: Vec<Group> = state.groups.lock().await.iter()
            .filter(|g| forwarded.metas.iter().any(|m| m.id == g.id))
            .cloned()
            .collect();
        for group in groups_for_metas { targets.extend(group.members.iter().cloned()); }
    }
    // из сети — только знакомым адресам (снимок до кадра), а не любому списку из
    // записи; свои команды (source_ip = None) рассылаются всем участникам
    targets.retain(|ip| !ip.is_empty() && (source_ip.is_none() || known.contains(ip)) && !local_ips.contains(ip) && source_ip != Some(ip.as_str()));
    if targets.is_empty() { return; }
    let port = state.settings.lock().await.sig_port;
    let value = std::sync::Arc::new(serde_json::json!({"kind":"group-sync", "state":forwarded}));
    static SENDS: std::sync::OnceLock<std::sync::Arc<tokio::sync::Semaphore>> = std::sync::OnceLock::new();
    let sends = SENDS.get_or_init(|| std::sync::Arc::new(tokio::sync::Semaphore::new(16))).clone();
    for ip in targets {
        let app = app.clone();
        let value = value.clone();
        let sends = sends.clone();
        tokio::spawn(async move {
            // не дошло (обрыв, тайм-аут) — ещё две попытки: иначе название или
            // аватарка группы терялись до следующего hello, а через сервер он
            // бывает только при входе контакта в сеть
            for wait in [0u64, 20, 90] {
                if wait > 0 { tokio::time::sleep(std::time::Duration::from_secs(wait)).await; }
                let Ok(_permit) = sends.clone().acquire_owned().await else { return };
                let sent = tokio::time::timeout(
                    std::time::Duration::from_secs(15),
                    crate::quic::send_frame_dual(&app, &ip, port, (*value).clone(), false),
                ).await;
                if matches!(sent, Ok(Ok(_))) { return; }
            }
        });
    }
}

/// Вернуться в оборвавшийся звонок может только контакт и только с того
/// устройства, с которым звонок шёл; дальше кадры звонка идут ему.
async fn resume_allowed(state: &AppState, ip: &str, call: &str, dev: &str) -> bool {
    if uuid::Uuid::parse_str(call).is_err()
        || !state.peers.lock().await.get(ip).is_some_and(|p| !p.hidden)
        || crate::relay::other_call_dev(ip, dev)
    {
        return false;
    }
    crate::relay::pin_call(ip, dev);
    true
}

/// Shared frame processing for TCP and QUIC transports.
/// `writer` carries replies (e.g. hello-reply) back on the same stream.
pub(crate) async fn process_frame(
    app: &AppHandle,
    frame: Frame,
    ip: String,
    writer: &mut (impl AsyncWrite + Unpin),
) -> Result<(), String> {
    let state: tauri::State<'_, AppState> = app.state();
    // один компьютер — один контакт: с какого бы из его адресов ни пришло
    // (ключ проверен TLS ещё до разбора кадра), это его чат и его профиль
    // ключ, который устройство за этим адресом само предъявило
    let sender_key = crate::ident::verified_key(&ip);
    let ip = crate::ident::canon(&state, &ip).await;
    let now = chrono::Local::now().format("%H:%M").to_string();

    // «привет» с незнакомого прямого адреса приходит без ключа: это может быть
    // своё же устройство в новой сети — себя в контакты не добавляем
    if matches!(frame, Frame::Hello { .. } | Frame::ProfileHash { .. })
        && !crate::relay::is_relay(&ip) && !state.peers.lock().await.contains_key(&ip)
    {
        let port = state.settings.lock().await.sig_port;
        if crate::tls::own_device(&ip, port).await == Some(true) {
            return Ok(());
        }
    }
    // удалённый контакт сам написал или позвонил — он снова в списке
    if matches!(&frame, Frame::Chat { to_group, .. } if to_group.as_deref().unwrap_or_default().is_empty())
        || matches!(&frame, Frame::CallOffer { group: None, .. })
    {
        crate::ident::unhide(app, &ip).await;
    }

    match frame {
        Frame::Hello { nickname, avatar, device, file_confirm, chat_ack, watch, version, group_sync, addrs } => {
            merge_group_sync(app, group_sync, Some(&ip)).await;
            let avatar = trim_avatar(&avatar);
            {
                let mut g = state.peers.lock().await;
                let e = g.entry(ip.clone()).or_insert(Peer {
                    ip: ip.clone(), name: ip.clone(), device: String::new(), nickname: String::new(),
                    avatar: String::new(), custom_avatar: String::new(),
                    trusted: false, online: true, ping_ms: None, last_seen: None,
                    supports_file_confirm: file_confirm, supports_chat_ack: chat_ack, supports_watch: watch,
                    phash: String::new(), state: "idle".into(), detail: String::new(), activity: Default::default(),
                    ips: vec![ip.clone()], hidden: false,
                    version: String::new(),
                });
                e.learn_device(&device, &nickname);
                e.nickname = nickname.clone();
                e.avatar = avatar.clone();
                e.phash = profile_hash(&nickname, &avatar);
                e.supports_file_confirm = file_confirm;
                e.supports_chat_ack = chat_ack;
                e.supports_watch = watch;
                e.version = version.clone();
                crate::tls::note_peer_version(&ip, &version);
                e.online = true;
                if !e.ips.contains(&ip) { e.ips.push(ip.clone()); }
                e.last_seen = Some(chrono::Local::now().format("%H:%M:%S").to_string());
            }
            crate::settings::persist_peers(&state);
            let peers: Vec<Peer> = state.peers.lock().await.values().cloned().collect();
            let _ = app.emit("safedrop-peers", peers);
            // reply with our profile so the caller learns us too
            let (nn, av, dev) = {
                let s = state.settings.lock().await;
                (
                    if s.profile.nickname.is_empty() { s.device_name.clone() } else { s.profile.nickname.clone() },
                    s.profile.avatar.clone(),
                    s.device_name.clone(),
                )
            };
            let group_sync = {
                let addrs = sender_identity(&state, &ip).await.0;
                let groups = state.groups.lock().await.clone();
                sync_for(&state.group_sync.lock().await.clone(), &groups, &addrs)
            };
            let reply = serde_json::json!({"kind":"hello-reply","nickname":nn,"avatar":av,"device":dev,"file_confirm":true,"chat_ack":true,"watch":true,"version":crate::app_version(),"group_sync":group_sync,"addrs":direct_for(&state, &ip, sender_key.is_some()).await});
            let mut out = serde_json::to_string(&reply).unwrap_or_default();
            out.push('\n');
            // write back on same stream
            let _ = writer.write_all(out.as_bytes()).await;
            let _ = writer.flush().await;
            let app2 = app.clone();
            let ip2 = ip.clone();
            tokio::spawn(async move { flush_pending_for_peer(&app2, &ip2, true).await; });
            if let Some(fp) = sender_key.filter(|_| !addrs.is_empty()) {
                let app2 = app.clone();
                if swaps_direct(&state, &ip).await {
                    tokio::spawn(async move { crate::ident::learn(&app2, fp, addrs).await; });
                }
            }
        }
        Frame::HelloReply { nickname, avatar, device, file_confirm, chat_ack, watch: _, version: _, group_sync, addrs: _ } => {
            // only happens on client side reading; ignore on server
            let _ = (nickname, avatar, device, file_confirm, chat_ack);
            merge_group_sync(app, group_sync, Some(&ip)).await;
        }
        Frame::GroupSync { state: group_sync } => {
            let local_ips: std::collections::HashSet<String> = crate::discovery::my_ips().into_iter().collect();
            let restored_groups: Vec<String> = group_sync.rejoins.iter()
                .filter(|r| local_ips.contains(&r.member_ip))
                .map(|r| r.group_id.clone())
                .collect();
            merge_group_sync(app, group_sync, Some(&ip)).await;
            if !restored_groups.is_empty() {
                let chats = state.chats.lock().await;
                let mut known_ids = Vec::new();
                for group_id in restored_groups {
                    if let Some(rows) = chats.get(&format!("g:{group_id}")) {
                        known_ids.extend(rows.iter().rev().take(500).map(|m| m.id.clone()));
                    }
                }
                drop(chats);
                known_ids.sort();
                known_ids.dedup();
                let port = state.settings.lock().await.sig_port;
                let request = serde_json::json!({"kind":"chat-sync-request", "known_ids": known_ids});
                let _ = crate::quic::send_frame_dual(app, &ip, port, request, false).await;
            }
        }
        Frame::Chat { from: _, nickname, text, ts, id, sent_at, image, images, audio, to_group, group_name, mut members, reply_to, forwarded_from } => {
            let text = text.chars().take(2000).collect::<String>();
            let mut images: Vec<String> = images.into_iter()
                .filter(|s| s.len() <= 700_000 && is_data_image(s))
                .take(10)
                .collect();
            if images.is_empty() && image.len() <= 700_000 && is_data_image(&image) {
                images.push(image);
            }
            let image = images.first().cloned().unwrap_or_default();
            let sent_at = if sent_at <= 0 {
                chrono::Utc::now().timestamp_millis()
            } else {
                normalize_sent_at(sent_at)
            };
            let audio = if audio.is_empty() {
                String::new()
            } else {
                let dir = state.settings.lock().await.loaddrop_dir.clone();
                local_audio_path(&dir, &audio)
            };
            // group message: sync group definition, store under g:<id>
            // в уведомлении — имя, которое я дал контакту, иначе его ник
            let shown = state.peers.lock().await.get(&ip).map(|p| p.alias().to_string())
                .filter(|n| !n.is_empty()).unwrap_or_else(|| nickname.clone());
            let (key, title) = if let Some(gid) = to_group {
                let key = format!("g:{gid}");
                let my_ips: std::collections::HashSet<String> = crate::discovery::my_ips().into_iter().collect();
                let sync = state.group_sync.lock().await.clone();
                if sync.deleted.iter().any(|d| d.id == gid)
                    || sync.departures.iter().any(|d| d.group_id == gid && my_ips.contains(&d.member_ip))
                {
                    return Ok(());
                }
                members.retain(|m| !my_ips.contains(m) && !sync.departures.iter().any(|d| d.group_id == gid && d.member_ip == *m));
                // размеры из сети: ID группы, состав, название
                if gid.is_empty() || gid.len() > 128 {
                    return Ok(());
                }
                members.retain(|m| !m.is_empty() && m.len() <= 128);
                members.truncate(SYNC_MEMBERS_MAX);
                let group_name: String = group_name.chars().take(40).collect();
                let meta = sync.metas.iter().find(|m| m.id == gid).cloned();
                let src_addrs = sender_identity(&state, &ip).await.0;
                let src_trusted = state.peers.lock().await.get(&ip).is_some_and(|p| p.trusted);
                {
                    let mut gs = state.groups.lock().await;
                    if let Some(g) = gs.iter_mut().find(|x| x.id == gid) {
                        // писать в группу и менять её состав может только её участник:
                        // иначе посторонний, узнав ID, вписывал себя и получал историю
                        if !g.members.iter().any(|m| src_addrs.contains(m))
                            || sync.departures.iter().any(|d| d.group_id == gid && src_addrs.contains(&d.member_ip))
                        {
                            return Ok(());
                        }
                        // название из сообщения — только для групп без записи о
                        // переименовании: у отправителя оно может быть ещё старым
                        if !group_name.is_empty() && meta.is_none() && g.updated_at == 0 {
                            g.name = group_name.clone();
                        }
                        if let Some(meta) = &meta {
                            if meta.updated_at >= g.updated_at {
                                if !meta.name.is_empty() { g.name = meta.name.clone(); }
                                g.avatar = meta.avatar.clone();
                                g.updated_at = meta.updated_at;
                            }
                        }
                        for m in &members {
                            if !g.members.contains(m) {
                                g.members.push(m.clone());
                            }
                        }
                        if !g.members.contains(&ip) {
                            g.members.push(ip.clone());
                        }
                    } else {
                        // новую группу может начать кто угодно — но не бесконечно
                        if !may_add_group(&gs, &src_addrs, src_trusted, 0) {
                            return Ok(());
                        }
                        let mut ms = members.clone();
                        if !ms.contains(&ip) {
                            ms.push(ip.clone());
                        }
                        let name = if let Some(meta) = &meta {
                            if !meta.name.is_empty() { meta.name.clone() }
                            else if group_name.is_empty() { "Группа".into() } else { group_name.clone() }
                        } else if group_name.is_empty() { "Группа".into() } else { group_name.clone() };
                        gs.push(Group {
                            id: gid.clone(),
                            name,
                            members: ms,
                            avatar: meta.as_ref().map(|m| m.avatar.clone()).unwrap_or_default(),
                            updated_at: meta.as_ref().map(|m| m.updated_at).unwrap_or(0),
                        });
                    }
                }
                persist_groups(&state).await;
                let gs: Vec<Group> = state.groups.lock().await.clone();
                let _ = app.emit("safedrop-groups", gs);
                let t = if group_name.is_empty() { "Группа".to_string() } else { group_name.clone() };
                (key, format!("{t} • {shown}"))
            } else {
                (ip.clone(), shown)
            };
            let msg = ChatMsg {
                id: if id.is_empty() { uuid::Uuid::new_v4().to_string() } else { id },
                peer: key.clone(),
                from_me: false,
                from_nick: nickname.clone(),
                text: text.clone(),
                ts: if ts.is_empty() { now } else { ts },
                sent_at,
                image,
                images,
                audio,
                forwarded_from: forwarded_from.trim().chars().take(64).collect(),
                status: String::new(),
                delivered_to: Vec::new(),
                read: false,
                reply_to: reply_to.clone(),
                edited_at: 0,
                reactions: Vec::new(),
                // кадр пришёл напрямую от автора: адрес соединения (у контакта с
                // запомненным ключом он подтверждён ключом) — автор сообщения
                from_ip: ip.clone(),
                restored: false,
            };
            let is_new = {
                let mut c = state.chats.lock().await;
                let rows = c.entry(key.clone()).or_default();
                let fresh = !rows.iter().any(|m| m.id == msg.id);
                if fresh {
                    rows.push(msg.clone());
                    rows.sort_by_key(|m| m.sent_at);
                }
                fresh
            };
            let ack_id = msg.id.clone();
            if !is_new {
                // A resend of a message we already have: just confirm it again.
                let app2 = app.clone();
                let ip2 = ip.clone();
                tokio::spawn(async move { send_chat_ack(&app2, &ip2, vec![ack_id]).await; });
                return Ok(());
            }
            persist_chats(&state).await;
            let _ = app.emit("safedrop-chat", msg.clone());
            // native Windows toast: avatar + name + text
            let av = state.peers.lock().await.get(&ip).map(|p| p.display_avatar());
            let icon = av.and_then(|a| avatar_icon_path(&state.app_dir, &ip, &a));
            let body = if !text.is_empty() {
                text.chars().take(120).collect()
            } else if !msg.audio.is_empty() {
                let ext = std::path::Path::new(&msg.audio).extension()
                    .and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
                if matches!(ext.as_str(), "mp4" | "m4v" | "mov" | "mkv") { crate::state::tr("🎬 видео", "🎬 video").to_string() } else { crate::state::tr("🎵 аудио", "🎵 audio").to_string() }
            } else {
                crate::state::tr("📷 картинка", "📷 picture").to_string()
            };
            notify(&title, &body, icon);
            // acknowledge only to peers that understand chat-ack (0.3.12+); time uses sent_at (0.3.13+)
            let app2 = app.clone();
            let ip2 = ip.clone();
            tokio::spawn(async move { send_chat_ack(&app2, &ip2, vec![ack_id]).await; });
        }
        Frame::ChatSyncRequest { known_ids } => {
            let app2 = app.clone();
            let peer_ip = ip.clone();
            // история — тому устройству контакта, которое спросило
            let dev = crate::relay::from_dev();
            tokio::spawn(async move { crate::relay::maybe_to_dev(dev, send_chat_sync(&app2, &peer_ip, known_ids)).await; });
        }
        Frame::ChatSync { messages } => {
            let (my_nick, loaddrop_dir) = {
                let s = state.settings.lock().await;
                let nick = if s.profile.nickname.is_empty() { s.device_name.clone() } else { s.profile.nickname.clone() };
                (nick, s.loaddrop_dir.clone())
            };
            let group_ids: std::collections::HashSet<String> = state.groups.lock().await.iter()
                .filter(|g| g.members.contains(&ip))
                .map(|g| format!("g:{}", g.id)).collect();
            let mut changed = std::collections::HashSet::new();
            let mut ack_ids = Vec::new();
            // удалённое на своём другом устройстве история контакта не возвращает
            let own_key = crate::own::wire_key(&state, &ip).await;
            {
                let mut chats = state.chats.lock().await;
                // «свои» сообщения из чужой истории — только чтобы вернуть пустой чат
                // (после переустановки); иначе контакт вписал бы «твои» слова.
                // Пустоту смотрим до вставок; окно восстановления — 2 минуты (история
                // приходит несколькими кадрами подряд), только для чатов, которые
                // этот контакт вообще может прислать, и не больше 1024 окон.
                let restoring: std::collections::HashSet<String> = {
                    let mut w = restore_windows().lock().unwrap_or_else(|e| e.into_inner());
                    w.retain(|_, until| *until > std::time::Instant::now());
                    let keys: std::collections::HashSet<String> = messages.iter()
                        .map(|m| if m.peer.starts_with("g:") { m.peer.clone() } else { ip.clone() })
                        .filter(|k| !k.starts_with("g:") || group_ids.contains(k))
                        .collect();
                    for k in &keys {
                        if w.len() < 1024 && restore_allowed(&ip) && chats.get(k).map_or(true, |r| r.is_empty()) && !w.contains_key(&(ip.clone(), k.clone())) {
                            w.insert((ip.clone(), k.clone()), std::time::Instant::now() + std::time::Duration::from_secs(120));
                        }
                    }
                    keys.into_iter().filter(|k| w.contains_key(&(ip.clone(), k.clone()))).collect()
                };
                for mut msg in messages {
                    msg.sent_at = normalize_sent_at(msg.sent_at);
                    msg.edited_at = normalize_sent_at(msg.edited_at);
                    msg.text = msg.text.chars().take(2000).collect();
                    // same rules as a live chat frame: only plain image data URLs
                    msg.images.retain(|s| s.len() <= 700_000 && is_data_image(s));
                    msg.images.truncate(10);
                    if msg.images.is_empty() && msg.image.len() <= 700_000 && is_data_image(&msg.image) {
                        msg.images.push(msg.image.clone());
                    }
                    msg.image = msg.images.first().cloned().unwrap_or_default();
                    let is_group = msg.peer.starts_with("g:");
                    if is_group {
                        if !group_ids.contains(&msg.peer) { continue; }
                        msg.from_me = msg.from_nick == my_nick;
                    } else {
                        // Direct chat keys are local IPs; flip the remote copy's perspective.
                        msg.peer = ip.clone();
                        msg.from_me = !msg.from_me;
                    }
                    if msg.from_me && !restoring.contains(&msg.peer) {
                        continue;
                    }
                    // метку ставим сами: присланной верить нельзя
                    msg.restored = msg.from_me;
                    // Delivery state is local to the sender; never inherit it from sync.
                    msg.status.clear();
                    msg.delivered_to.clear();
                    // история пришла от другого участника: кто автор, по ней не проверить
                    msg.from_ip.clear();
                    msg.read = false;
                    msg.forwarded_from = msg.forwarded_from.trim().chars().take(64).collect();
                    // Remote absolute paths are meaningless here: resolve audio from
                    // LoadDrop (for restored own messages too, never a peer's path).
                    if !msg.audio.is_empty() {
                        msg.audio = local_audio_path(&loaddrop_dir, &msg.audio);
                    }
                    let wire = if is_group { Some(msg.peer.clone()) } else { own_key.clone() };
                    if wire.is_some_and(|w| crate::own::is_gone(&w, &msg.id, msg.sent_at)) {
                        continue;
                    }
                    let rows = chats.entry(msg.peer.clone()).or_default();
                    // Message IDs are the identity. Comparing only minute-level
                    // timestamps and body text dropped legitimate repeated messages.
                    let duplicate = if msg.id.is_empty() {
                        rows.iter().any(|m| m.sent_at == msg.sent_at &&
                            m.from_me == msg.from_me && m.from_nick == msg.from_nick &&
                            m.text == msg.text && m.images == msg.images && m.audio == msg.audio)
                    } else {
                        rows.iter().any(|m| m.id == msg.id)
                    };
                    if !duplicate {
                        if !msg.id.is_empty() { ack_ids.push(msg.id.clone()); }
                        changed.insert(msg.peer.clone());
                        rows.push(msg);
                        rows.sort_by(|a, b| a.sent_at.cmp(&b.sent_at).then_with(|| a.id.cmp(&b.id)));
                    }
                }
            }
            if !changed.is_empty() {
                persist_chats(&state).await;
                for peer in changed { let _ = app.emit("safedrop-chat-changed", serde_json::json!({"peer": peer})); }
            }
            if !ack_ids.is_empty() {
                let app2 = app.clone();
                let ip2 = ip.clone();
                tokio::spawn(async move { send_chat_ack(&app2, &ip2, ack_ids).await; });
            }
        }
        Frame::ChatAck { ids } => {
            if ids.is_empty() { return Ok(()); }
            let mut changed = std::collections::HashSet::new();
            {
                let mut chats = state.chats.lock().await;
                for (key, rows) in chats.iter_mut() {
                    for m in rows.iter_mut() {
                        if !m.from_me || !ids.contains(&m.id) { continue; }
                        // repeated acks are idempotent: the same ip is stored once
                        if !m.delivered_to.iter().any(|x| x == &ip) {
                            m.delivered_to.push(ip.clone());
                        }
                        // Direct chat: one recipient. Group: two ticks once the
                        // message reached at least one member (other members may
                        // be offline; their acks still extend delivered_to).
                        m.status = if m.delivered_to.is_empty() { "sent".into() } else { "delivered".into() };
                        changed.insert(key.clone());
                    }
                }
            }
            if !changed.is_empty() {
                persist_chats(&state).await;
                let ack_ids: Vec<String> = ids.clone();
                for peer in changed.clone() { let _ = app.emit("safedrop-chat-changed", serde_json::json!({"peer": peer})); let _ = app.emit("safedrop-chat-ack", serde_json::json!({"peer": peer, "ids": ack_ids})); }
            }
        }
        Frame::ChatRead { from: _, id } => {
            let (addrs, _) = sender_identity(&state, &ip).await;
            let receipts_enabled = state.settings.lock().await.read_receipts;
            if !receipts_enabled { return Ok(()); }
            let mut changed = Vec::new();
            {
                let mut chats = state.chats.lock().await;
                // «прочитано до этого сообщения»: открыв чат, собеседник видел
                // и всё, что пришло раньше (старые версии отмечали только одно)
                for addr in addrs {
                    if let Some(rows) = chats.get_mut(&addr) {
                        let Some(upto) = rows.iter().find(|m| m.id == id && m.from_me).map(|m| m.sent_at) else { continue };
                        let mut any = false;
                        // только дошедшие: недоставленное раньше прочитанным не станет
                        for msg in rows.iter_mut().filter(|m| m.from_me && !m.read && m.sent_at <= upto && (m.id == id || m.status == "delivered")) {
                            msg.read = true;
                            any = true;
                        }
                        if any { changed.push(addr.clone()); }
                    }
                }
            }
            if !changed.is_empty() {
                persist_chats(&state).await;
                for peer in changed {
                    let _ = app.emit("safedrop-chat-changed", serde_json::json!({"peer": peer}));
                }
            }
        }
        Frame::CallOffer { from, sdp, mut group, dev, call } => {
            if let Some(g) = group.as_mut() {
                g.trim_aliases();
            }
            let mesh = group.as_ref().is_some_and(|g| g.mesh);
            if mesh && (sdp.len() > 64 * 1024 || group.as_ref().is_some_and(|g| {
                g.id.is_empty() || g.id.len() > 128
                    || (!g.session.is_empty() && uuid::Uuid::parse_str(&g.session).is_err())
            })) {
                return Ok(());
            }
            // у звонящего несколько устройств: отвечать тому, с которого звонят
            crate::relay::pin_call(&ip, &dev);
            let call = if uuid::Uuid::parse_str(&call).is_ok() { call } else { String::new() };
            let offer = serde_json::json!({"from": from, "ip": ip, "sdp": sdp, "group": group, "call": call});
            let _ = app.emit("safedrop-call-offer", offer.clone());
            // Между участниками соединение открывается только после принятия вызова.
            if mesh {
                return Ok(());
            }
            let title = match &group {
                Some(g) if !g.name.is_empty() => format!("📞 {}: {}", crate::state::tr("Групповой звонок", "Group call"), g.name),
                _ => crate::state::tr("📞 Входящий звонок", "📞 Incoming call").to_string(),
            };
            // телефон: звонок ждёт страницу (её может не быть — окно закрыто), а
            // звонит уведомление на весь экран, если окна не видно
            #[cfg(target_os = "android")]
            {
                let who = state.peers.lock().await.get(&ip).map(|p| p.display_name()).unwrap_or_default();
                let who = if who.trim().is_empty() { from.clone() } else { who };
                let caller = match &group {
                    Some(g) if !g.name.is_empty() => format!("{} — звонит {who}", g.name),
                    _ => who,
                };
                crate::mobile::call_offer(&ip, offer, &caller, &title.replace("📞 ", ""));
            }
            #[cfg(not(target_os = "android"))]
            {
                let _ = offer;
                let av = state.peers.lock().await.get(&ip).map(|p| p.display_avatar());
                let icon = av.and_then(|a| avatar_icon_path(&state.app_dir, &ip, &a));
                // The WebView plays the user's selected looping ringtone for calls.
                // Keep the Windows toast silent so it does not overlap that ringtone.
                notify_silent(&title, &format!("{from} ({ip})"), icon);
            }
        }
        Frame::CallAnswer { from, sdp, dev } => {
            // ответили с одного из устройств: дальше звонок — только с ним
            crate::relay::pin_call(&ip, &dev);
            crate::relay::note_answered(&ip);
            let _ = app.emit("safedrop-call-answer", serde_json::json!({"from": from, "ip": ip, "sdp": sdp}));
        }
        Frame::CallWait { from, call, left, dev } => {
            if !resume_allowed(&state, &ip, &call, &dev).await {
                return Ok(());
            }
            let _ = app.emit("safedrop-call-wait", serde_json::json!({"from": from, "ip": ip, "call": call, "left": left.min(60)}));
        }
        Frame::CallResume { from, sdp, call, dev } => {
            if sdp.len() > 64 * 1024 || !resume_allowed(&state, &ip, &call, &dev).await {
                return Ok(());
            }
            let _ = app.emit("safedrop-call-resume", serde_json::json!({"from": from, "ip": ip, "sdp": sdp, "call": call}));
        }
        Frame::Ice { from, candidate } => {
            let ice = serde_json::json!({"from": from, "ip": ip, "candidate": candidate});
            #[cfg(target_os = "android")]
            crate::mobile::call_ice(&ip, ice.clone());
            let _ = app.emit("safedrop-ice", ice);
        }
        Frame::Hangup { from, dev } => {
            // звонок идёт с одним устройством контакта: отбой с другого — не наш
            if crate::relay::other_call_dev(&ip, &dev) {
                return Ok(());
            }
            crate::relay::unpin_call(&ip);
            // мой исходящий звонок отклонён — новым устройствам его не досылать
            crate::relay::note_answered(&ip);
            // звонящий сбросил, пока звонок ждал ответа здесь — пропущенный
            #[cfg(target_os = "android")]
            crate::mobile::call_gone(&ip, true);
            let _ = app.emit("safedrop-hangup", serde_json::json!({"from": from, "ip": ip}));
        }
        Frame::ScreenOffer { from, sdp, share_id, label, with_audio, call_id } => {
            let _ = app.emit("safedrop-screen-offer", serde_json::json!({
                "from": from, "ip": ip, "sdp": sdp,
                "share_id": share_id, "label": label, "with_audio": with_audio, "call_id": call_id,
            }));
        }
        Frame::ScreenAnswer { from, share_id, sdp } => {
            let _ = app.emit("safedrop-screen-answer", serde_json::json!({
                "from": from, "ip": ip, "share_id": share_id, "sdp": sdp,
            }));
        }
        Frame::ScreenIce { from, share_id, candidate } => {
            let _ = app.emit("safedrop-screen-ice", serde_json::json!({
                "from": from, "ip": ip, "share_id": share_id, "candidate": candidate,
            }));
        }
        Frame::ScreenStop { from, share_id, request } => {
            let _ = app.emit("safedrop-screen-stop", serde_json::json!({
                "from": from, "ip": ip, "share_id": share_id, "request": request,
            }));
        }
        Frame::ProfileHash { hash, device } => {
            // lightweight heartbeat: if peer profile changed -> full sync
            let changed = {
                let mut g = state.peers.lock().await;
                let e = g.entry(ip.clone()).or_insert(Peer {
                    ip: ip.clone(), name: ip.clone(), device: String::new(), nickname: String::new(),
                    avatar: String::new(), custom_avatar: String::new(),
                    trusted: false, online: true, ping_ms: None, last_seen: None,
                    supports_file_confirm: false, supports_chat_ack: false, supports_watch: false,
                    phash: String::new(), state: "idle".into(), detail: String::new(), activity: Default::default(),
                    ips: vec![ip.clone()], hidden: false,
                    version: String::new(),
                });
                e.learn_device(&device, "");
                e.online = true;
                e.last_seen = Some(chrono::Local::now().format("%H:%M:%S").to_string());
                if e.phash != hash {
                    e.phash = hash;
                    true
                } else {
                    false
                }
            };
            if changed {
                crate::settings::persist_peers(&state);
                let peers: Vec<Peer> = state.peers.lock().await.values().cloned().collect();
                let _ = app.emit("safedrop-peers", peers);
                // pull their full profile (their reply syncs us back too)
                let app2 = app.clone();
                let ip2 = ip.clone();
                tokio::spawn(async move { announce_to(&app2, &ip2).await; });
            }
        }
        Frame::Presence { state: st, detail, activity } => {
            let st = if ["idle", "incall", "sharing", "incall+sharing"].contains(&st.as_str()) {
                st
            } else {
                "idle".to_string()
            };
            let detail = detail.chars().take(60).collect::<String>();
            let activity = activity.map(|a| a.sanitized());
            let changed = {
                let mut g = state.peers.lock().await;
                if let Some(p) = g.get_mut(&ip) {
                    let mut changed = false;
                    if let Some(mut a) = activity {
                        crate::activity::touch(&ip);
                        a.keep_start(&p.activity);
                        if p.activity != a {
                            p.activity = a;
                            changed = true;
                        }
                    }
                    if p.state != st || p.detail != detail {
                        p.state = st;
                        p.detail = detail;
                        changed = true;
                    }
                    changed
                } else {
                    false
                }
            };
            if changed {
                crate::settings::persist_peers(&state);
                let peers: Vec<Peer> = state.peers.lock().await.values().cloned().collect();
                let _ = app.emit("safedrop-peers", peers);
            }
        }
        Frame::ChatDelete { from: _, ids, all } => {            {
                let mut c = state.chats.lock().await;
                if let Some(v) = c.get_mut(&ip) {
                    if all {
                        v.clear();
                    } else {
                        v.retain(|m| !ids.contains(&m.id));
                    }
                }
            }
            persist_chats(&state).await;
            let _ = app.emit("safedrop-chat-changed", serde_json::json!({"peer": ip}));
        }
        Frame::ChatEdit { from, id, text, edited_at } => {
            // idempotent: applied by message id; text at most 2000 chars;
            // only the author of the message may edit it
            let text = text.trim().chars().take(2000).collect::<String>();
            // legacy clients send no time: treat the edit as made now
            let edited_at = if edited_at <= 0 { chrono::Utc::now().timestamp_millis() } else { normalize_sent_at(edited_at) };
            let (addrs, known_nick) = sender_identity(&state, &ip).await;
            // nickname from hello; the frame's own `from` only for unknown hosts
            let author = if known_nick.is_empty() { from.trim().to_string() } else { known_nick };
            let allowed = sender_chats(&state, &addrs).await;
            let mut updated: Option<String> = None;
            {
                let mut c = state.chats.lock().await;
                for (key, others) in &allowed {
                    let Some(rows) = c.get_mut(key) else { continue };
                    let Some(m) = rows.iter_mut().find(|m| m.id == id && !m.from_me) else { continue };
                    // direct chat: every message not ours is theirs (survives a
                    // rename); group: by the address the message came from, and
                    // for messages restored from history (no address) by nickname,
                    // not one another member holds
                    let theirs = !key.starts_with("g:") || if m.from_ip.is_empty() {
                        m.from_nick == author && !others.contains(&author)
                    } else {
                        addrs.contains(&m.from_ip)
                    };
                    // a stale resend must not undo a newer edit
                    if theirs && edited_at >= m.edited_at && (m.text != text || m.edited_at < edited_at) {
                        m.text = text.clone();
                        m.edited_at = edited_at;
                        updated = Some(key.clone());
                    }
                    break;
                }
            }
            if let Some(peer) = updated {
                persist_chats(&state).await;
                let _ = app.emit("safedrop-chat-changed", serde_json::json!({"peer": peer}));
            }
        }
        Frame::ChatReact { from, nickname, id, emoji, remove } => {
            if emoji.is_empty() || emoji.chars().count() > 8 { return Ok(()); }
            let (addrs, known_nick) = sender_identity(&state, &ip).await;
            // reactions are keyed by nickname: a peer adds/removes only its own
            // (nickname from hello; the frame's one only for unknown hosts)
            let who = if !known_nick.is_empty() {
                known_nick
            } else if nickname.trim().is_empty() {
                from.trim().to_string()
            } else {
                nickname.trim().to_string()
            };
            let allowed = sender_chats(&state, &addrs).await;
            let mut updated: Option<String> = None;
            {
                let mut c = state.chats.lock().await;
                for (key, _) in &allowed {
                    let Some(rows) = c.get_mut(key) else { continue };
                    if let Some(m) = rows.iter_mut().find(|m| m.id == id) {
                        let who = who.clone();
                        let entry = m.reactions.iter_mut().find(|r| r.emoji == emoji);
                        match (entry, remove) {
                            (Some(r), false) => {
                                if !r.by.iter().any(|b| b == &who) {
                                    r.by.push(who);
                                    updated = Some(key.clone());
                                }
                            }
                            (Some(r), true) => {
                                let before = r.by.len();
                                r.by.retain(|b| b != &who);
                                r.by.retain(|b| !b.is_empty());
                                if r.by.len() != before {
                                    if r.by.is_empty() {
                                        m.reactions.retain(|r| !(r.emoji == emoji && r.by.is_empty()));
                                    }
                                    updated = Some(key.clone());
                                }
                            }
                            (None, false) if !who.is_empty() => {
                                m.reactions.push(crate::state::ChatReaction { emoji: emoji.clone(), by: vec![who] });
                                updated = Some(key.clone());
                            }
                            _ => {}
                        }
                        break;
                    }
                }
            }
            if let Some(peer) = updated {
                persist_chats(&state).await;
                let _ = app.emit("safedrop-chat-changed", serde_json::json!({"peer": peer}));
            }
        }
        Frame::GroupCallState { from: _, group, session, name, initiator, members, active } => {
            if !group_call_state_ok(&group, &session, &name, &initiator, &members) {
                return Ok(());
            }
            // о звонке группы сообщает только её участник
            let src = sender_identity(&state, &ip).await.0;
            let groups: Vec<Group> = state.groups.lock().await.clone();
            let sync = state.group_sync.lock().await.clone();
            if !current_member(&group, &src, &groups, &sync) {
                return Ok(());
            }
            let _ = app.emit("safedrop-group-call-state", serde_json::json!({
                "ip": ip, "group": group, "session": session, "name": name,
                "initiator": initiator, "members": members, "active": active,
            }));
        }
        Frame::ChatTyping { from, nickname, to_group } => {
            // momentary indicator, never persisted or recorded in chat history
            let _ = app.emit("safedrop-typing", serde_json::json!({
                "ip": ip, "from": from, "nickname": nickname, "group": to_group,
            }));
        }

        Frame::YtSync { from, nickname, action, video, pos, paused, at, seq, title, by, watching, vertical, queue, qv, repeat, lv, .. } => {
            let nm = if nickname.is_empty() { from.clone() } else { nickname.clone() };
            let payload = serde_json::json!({
                "kind":"yt-sync",
                "from": nm,
                "ip": ip,
                "action": action,
                "video": video,
                "pos": pos,
                "paused": paused,
                "at": at,
                "seq": seq,
                "title": title,
                "by": by,
                "watching": watching,
                "vertical": vertical,
                "queue": queue,
                "qv": qv,
                "loop": repeat,
                "lv": lv,
            });
            let _ = app.emit("safedrop-watch", serde_json::json!({"ip": ip, "payload": payload}));
        }

        Frame::WebSync { from, action, url, title, at, media, t, x, y, h, v, seq, .. } => {
            // «Листать вместе»: только главному окну, решение о переходе — там
            let payload = serde_json::json!({
                "kind": "web-sync", "from": from, "ip": ip,
                "action": action, "url": url, "title": title, "at": at,
                "media": media, "t": t,
                "x": x, "y": y, "h": h, "v": v, "seq": seq,
            });
            let _ = app.emit_to("main", "safedrop-web", payload);
        }
        Frame::Unknown => { }
    }
    Ok(())
}

pub(crate) fn local_audio_path(dir: &str, remote: &str) -> String {
    let name = std::path::Path::new(remote)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    if name.is_empty() {
        return String::new();
    }
    std::path::Path::new(dir)
        .join(crate::transfer::sanitize(name))
        .to_string_lossy()
        .to_string()
}

async fn persist_chats(state: &AppState) {
    crate::settings::save_chats_soon(state);
}

pub async fn persist_groups(state: &AppState) {
    crate::own::changed();
    let g = state.groups.lock().await;
    let _ = std::fs::create_dir_all(&state.app_dir);
    if let Ok(data) = serde_json::to_string_pretty(&*g) {
        let _ = crate::settings::write_atomic(&state.groups_path(), data);
    }
}

async fn send_chat_sync(app: &AppHandle, peer_ip: &str, known_ids: Vec<String>) {
    let state: tauri::State<'_, AppState> = app.state();
    let known: std::collections::HashSet<String> = known_ids.into_iter().collect();
    let group_ids: std::collections::HashSet<String> = state.groups.lock().await.iter()
        .filter(|g| g.members.contains(&peer_ip.to_string()))
        .map(|g| format!("g:{}", g.id)).collect();
    let messages = {
        let chats = state.chats.lock().await;
        let mut out = Vec::new();
        // The requester lists only its last 500 ids per chat. Offering rows
        // older than that re-sent the whole history on every hello (~30 s), so
        // look only at our own last 400 rows: they overlap the requester's window.
        if let Some(rows) = chats.get(peer_ip) {
            out.extend(rows.iter().rev().take(400).filter(|m| !known.contains(&m.id)).cloned());
        }
        for key in group_ids {
            if let Some(rows) = chats.get(&key) {
                out.extend(rows.iter().rev().take(400).filter(|m| !known.contains(&m.id)).cloned());
            }
        }
        out.sort_by(|a, b| a.sent_at.cmp(&b.sent_at).then_with(|| a.id.cmp(&b.id)));
        out
    };
    if messages.is_empty() { return; }
    let port = state.settings.lock().await.sig_port;
    // Older peers accept frames up to 1 MB, so keep batches below that. Each
    // message is measured once instead of re-serializing the growing batch.
    let mut batch = Vec::new();
    let mut batch_len = 0usize;
    for msg in messages {
        let len = serde_json::to_vec(&msg).map(|v| v.len()).unwrap_or(usize::MAX / 2) + 1;
        if !batch.is_empty() && batch_len + len > 850_000 {
            let payload = serde_json::json!({"kind":"chat-sync", "messages": std::mem::take(&mut batch)});
            let _ = crate::quic::send_frame_dual(app, peer_ip, port, payload, false).await;
            batch_len = 0;
        }
        batch.push(msg);
        batch_len += len;
    }
    if !batch.is_empty() {
        let payload = serde_json::json!({"kind":"chat-sync", "messages": batch});
        let _ = crate::quic::send_frame_dual(app, peer_ip, port, payload, false).await;
    }
}

/// Save avatar dataURL to a temp file for toast icons. Returns file path.
/// Only png/jpeg are used (toast may reject webp/gif and drop the whole toast).
pub fn avatar_icon_path(app_dir: &std::path::Path, ip: &str, avatar_dataurl: &str) -> Option<String> {
    use base64::Engine;
    let (head, b64) = avatar_dataurl.split_once(',')?;
    let ext = if head.contains("image/png") {
        "png"
    } else if head.contains("image/jpeg") || head.contains("image/jpg") {
        "jpg"
    } else {
        return None;
    };
    if b64.len() > 500_000 {
        return None;
    }
    let bytes = base64::engine::general_purpose::STANDARD.decode(b64).ok()?;
    if bytes.len() < 100 {
        return None;
    }
    let dir = app_dir.join("avatars");
    let _ = std::fs::create_dir_all(&dir);
    let safe: String = ip.chars().map(|c| if c.is_alphanumeric() { c } else { '_' }).collect();
    let p = dir.join(format!("{safe}.{ext}"));
    std::fs::write(&p, &bytes).ok()?;
    Some(p.to_string_lossy().to_string())
}

/// Native Windows toast notification (branded SafeDrop via Start Menu shortcut).
pub fn notify(title: &str, body: &str, icon: Option<String>) {
    notify_impl(title, body, icon);
}

// телефон звонок показывает сам (mobile::call_offer)
#[cfg_attr(target_os = "android", allow(dead_code))]
pub fn notify_silent(title: &str, body: &str, icon: Option<String>) {
    notify_impl(title, body, icon);
}

#[cfg(target_os = "android")]
fn notify_impl(title: &str, body: &str, _icon: Option<String>) {
    crate::mobile::notify(title, body);
}

#[cfg(not(target_os = "android"))]
fn notify_impl(title: &str, body: &str, icon: Option<String>) {
    // проверочная копия уведомлений на экран не выводит: тестер читает их из файла
    if let Some(dir) = crate::settings::test_instance_dir() {
        use std::io::Write;
        if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dir.join("notify.log")) {
            let _ = writeln!(f, "{}", serde_json::json!({ "title": title, "body": body }));
        }
        return;
    }
    let mut n = notify_rust::Notification::new();
    n.summary(title);
    n.body(body);
    if let Some(ic) = icon {
        n.icon(&ic);
    } else {
        n.auto_icon();
    }
    #[cfg(windows)]
    n.app_id("com.safedrop.app");
    #[cfg(not(windows))]
    n.appname("SafeDrop");
    // Keep Windows toasts silent: the frontend plays the user's selected
    // notification sound, including while the window is minimized.
    if let Err(e) = n.show() {
        eprintln!("SafeDrop notify failed: {e:?}");
    }
}

/// Send one frame to peer. If wait_reply, read hello-reply (up to 5s),
/// otherwise flush and return immediately (chat/call/ice must not wait).
pub async fn send_frame(ip: &str, port: u16, mut value: serde_json::Value, wait_reply: bool) -> Result<Option<serde_json::Value>, String> {
    let kind = value.get("kind").and_then(|k| k.as_str()).unwrap_or("").to_string();
    let call = crate::relay::is_call_kind(&kind);
    // с какого моего устройства звонок: напрямую (без сервера) этого не видно
    if matches!(kind.as_str(), "call-offer" | "call-answer" | "call-hangup" | "call-wait" | "call-resume") {
        value["dev"] = crate::relay::my_dev().into();
    }
    // контакт записан по прямому адресу, но он есть на сервере: звонок с ним —
    // тоже дело всех устройств, его и моих
    if crate::relay::is_relay(ip) || (call && crate::relay::on_server(ip)) {
        // «занят» (здесь уже идёт звонок): решают другие свои устройства — пусть
        // звонок звонит там, а звонящему отбой не шлём, если есть кому ответить
        let busy = kind == "call-hangup" && value.get("busy").and_then(|b| b.as_bool()).unwrap_or(false);
        if busy && !crate::relay::siblings().is_empty() {
            return Ok(None);
        }
        // ответил или отклонил звонок здесь — на других своих устройствах он не звонит
        if (kind == "call-answer" || kind == "call-hangup") && !busy {
            let who = crate::ident::account_of(ip).map(|id| crate::relay::addr_of(&id)).unwrap_or_else(|| ip.to_string());
            crate::own::call_elsewhere(&who, &kind);
            // и уведомление о звонке здесь больше не нужно
            #[cfg(target_os = "android")]
            crate::mobile::call_gone(ip, false);
        }
        // свой исходящий звонок: запомнить приглашение, разбудить сторожей
        if kind != "call-offer" || value.pointer("/group/mesh").and_then(|v| v.as_bool()) != Some(true) {
            crate::relay::note_out_frame(ip, &kind, &value);
        }
        // ответ (hello) нужен один: его даёт основное устройство
        if !wait_reply {
            match crate::relay::plan(ip, &kind) {
                crate::relay::Plan::Default => {}
                crate::relay::Plan::One(dev) => return crate::relay::to_dev(dev, send_frame_one(ip, port, value, false)).await,
                crate::relay::Plan::All(devs) => {
                    // у контакта несколько устройств (ПК и телефон): каждому
                    let jobs: Vec<_> = devs
                        .into_iter()
                        .map(|dev| {
                            let (ip, v) = (ip.to_string(), value.clone());
                            tokio::spawn(crate::relay::to_dev(dev, async move { send_frame_one(&ip, port, v, false).await }))
                        })
                        .collect();
                    let mut err = String::from("не отправлено");
                    let mut ok = false;
                    for j in jobs {
                        match j.await {
                            Ok(Ok(_)) => ok = true,
                            Ok(Err(e)) => err = e,
                            Err(e) => err = e.to_string(),
                        }
                    }
                    return if ok { Ok(None) } else { Err(err) };
                }
            }
        }
    }
    send_frame_one(ip, port, value, wait_reply).await
}

async fn send_frame_one(ip: &str, port: u16, value: serde_json::Value, wait_reply: bool) -> Result<Option<serde_json::Value>, String> {
    let mut s = crate::tls::connect(ip, port, std::time::Duration::from_secs(13)).await?;
    let mut out = serde_json::to_string(&value).map_err(|e| e.to_string())?;
    out.push('\n');
    s.write_all(out.as_bytes()).await.map_err(|e| e.to_string())?;
    s.flush().await.map_err(|e| e.to_string())?;
    if !wait_reply {
        // не просто shutdown: см. tls::finish — иначе большие кадры (картинки)
        // обрывались. Дочитываем в фоне: вызывающий (и 5-секундный бюджет
        // send_frame_dual перед QUIC) ждать получателя не должен
        tokio::spawn(crate::tls::finish(s));
        return Ok(None);
    }
    let mut reader = BufReader::new(&mut s);
    // ответ (hello-reply с аватаркой) — не больше входящего кадра: поток без
    // перевода строки не должен расти в памяти все 5 секунд
    match crate::quic::read_line_limited(&mut reader, crate::quic::MAX_LINE, std::time::Duration::from_secs(5)).await {
        Ok(buf) => Ok(serde_json::from_slice::<serde_json::Value>(&buf).ok()),
        Err(_) => Ok(None),
    }
}

/// Send a delivery acknowledgement for stored chat ids. Only peers that
/// advertised `chat_ack` get the new frame, so older clients stay compatible.
async fn send_chat_ack(app: &AppHandle, peer_ip: &str, ids: Vec<String>) {
    let state: tauri::State<'_, AppState> = app.state();
    // Подтверждаем всегда: незнакомый кадр старые версии просто пропускают, а
    // флаг поддержки бывает ложным — контакт, впервые пришедший через
    // profile-hash, записан без флагов, и ack ему не уходил (серые галочки).
    let port = state.settings.lock().await.sig_port;
    let v = serde_json::json!({"kind":"chat-ack","ids":ids});
    let _ = crate::quic::send_frame_dual(app, peer_ip, port, v, false).await;
}

/// Re-send outgoing messages that were stored while the peer was offline.
/// Recipients deduplicate by message id, and acks move the row to "delivered".
/// File name of a stored audio path for the wire (remote peers resolve it
/// inside their own LoadDrop directory).
fn audio_name(path: &str) -> String {
    if path.is_empty() { return String::new(); }
    std::path::Path::new(path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_string()
}

/// Edits/reactions re-sent on hello: only this recent, at most this many per hello.
const EXTRAS_WINDOW_MS: i64 = 7 * 24 * 3600 * 1000;
const EXTRAS_MAX: usize = 30;

/// Edits/reactions already re-sent in this session (peer ip -> marks): every
/// hello (~30 s) used to re-send all of them again.
/// Аудиофайлы, уже отправленные при досылке: (собеседник, путь).
fn audio_sent() -> &'static std::sync::Mutex<std::collections::HashSet<(String, String)>> {
    static S: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<(String, String)>>> = std::sync::OnceLock::new();
    S.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

fn extras_sent() -> &'static std::sync::Mutex<std::collections::HashMap<String, std::collections::HashSet<String>>> {
    static SENT: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, std::collections::HashSet<String>>>> = std::sync::OnceLock::new();
    SENT.get_or_init(Default::default)
}

/// Re-send chat messages that are still "sent" to online peers. Called
/// periodically as well as on hello: a lost ack must not leave one tick
/// forever. Extras (edits/reactions) are only flushed on hello to avoid
/// needless traffic.
async fn flush_pending_for_peer(app: &AppHandle, peer_ip: &str, include_extras: bool) {
    let state: tauri::State<'_, AppState> = app.state();
    let (port, nick) = {
        let s = state.settings.lock().await;
        (
            s.sig_port,
            if s.profile.nickname.is_empty() { s.device_name.clone() } else { s.profile.nickname.clone() },
        )
    };
    let groups: Vec<(String, String, Vec<String>)> = state.groups.lock().await.iter()
        .map(|g| (format!("g:{}", g.id), g.name.clone(), g.members.clone()))
        .collect();
    let mut jobs: Vec<serde_json::Value> = Vec::new();
    // аудио недоставленных сообщений (id сообщения → файл): сначала файл,
    // иначе у получателя имя без файла
    let mut audio_of: std::collections::HashMap<String, String> = std::collections::HashMap::new();
    let mut extras: Vec<(String, serde_json::Value)> = Vec::new();
    {
        let chats = state.chats.lock().await;
        for (key, rows) in chats.iter() {
            let is_direct = key.as_str() == peer_ip;
            let group = groups.iter().find(|(k, _, members)| k == key && members.iter().any(|m| m == peer_ip));
            if !is_direct && group.is_none() { continue; }
            if is_direct {
                for m in rows.iter().rev().filter(|m| m.from_me && m.status == "sent").take(100) {
                    if !m.audio.is_empty() { audio_of.insert(m.id.clone(), m.audio.clone()); }
                    jobs.push(serde_json::json!({
                        "kind": "chat", "id": m.id, "sent_at": m.sent_at, "from": nick, "nickname": nick,
                        "text": m.text, "ts": m.ts, "image": m.image, "images": m.images,
                        "audio": audio_name(&m.audio), "reply_to": m.reply_to, "forwarded_from": m.forwarded_from,
                    }));
                }
            } else if let Some((gid, gname, members)) = group {
                // Группа: «доставлено» ставится, как только дошло до одного участника,
                // поэтому досылаем каждому, кому не дошло (по его ack), за последнюю неделю.
                let since = chrono::Utc::now().timestamp_millis() - EXTRAS_WINDOW_MS;
                for m in rows.iter().rev()
                    .filter(|m| m.from_me && m.sent_at > since && !m.delivered_to.iter().any(|x| x == peer_ip))
                    .take(100) {
                    if !m.audio.is_empty() { audio_of.insert(m.id.clone(), m.audio.clone()); }
                    jobs.push(serde_json::json!({
                        "kind": "chat", "id": m.id, "sent_at": m.sent_at, "from": nick, "nickname": nick,
                        "text": m.text, "ts": m.ts, "image": m.image, "images": m.images,
                        "audio": audio_name(&m.audio), "reply_to": m.reply_to, "forwarded_from": m.forwarded_from,
                        "to_group": gid.trim_start_matches("g:"), "group_name": gname, "members": members,
                    }));
                }
            }
            // offline catch-up for edits and own reactions (idempotent on the
            // receiving side: keyed by message id / (emoji, nickname) pair).
            // Only recent ones, each at most once per session and peer.
            if include_extras && (is_direct || group.is_some()) {
                let since = chrono::Utc::now().timestamp_millis() - EXTRAS_WINDOW_MS;
                let mut sent = extras_sent().lock().unwrap_or_else(|e| e.into_inner());
                let done = sent.entry(peer_ip.to_string()).or_default();
                if done.len() > 20_000 { done.clear(); }
                for m in rows.iter().rev().take(200) {
                    if extras.len() >= EXTRAS_MAX { break; }
                    if m.from_me && m.edited_at > since {
                        let mark = format!("e|{key}|{}|{}", m.id, m.edited_at);
                        if done.insert(mark.clone()) {
                            extras.push((mark, serde_json::json!({
                                "kind": "chat-edit", "from": nick, "id": m.id,
                                "text": m.text, "edited_at": m.edited_at,
                            })));
                        }
                    }
                    // reactions carry no time: use the message's age instead
                    if m.sent_at <= since { continue; }
                    for r in &m.reactions {
                        if extras.len() >= EXTRAS_MAX { break; }
                        if r.by.iter().any(|b| b == &nick) {
                            let mark = format!("r|{key}|{}|{}", m.id, r.emoji);
                            if done.insert(mark.clone()) {
                                extras.push((mark, serde_json::json!({
                                    "kind": "chat-react", "from": nick, "nickname": nick,
                                    "id": m.id, "emoji": r.emoji, "remove": false,
                                })));
                            }
                        }
                    }
                }
            }
        }
    }
    audio_of.retain(|_, p| std::path::Path::new(p).is_file());
    if audio_of.is_empty() {
        for v in jobs {
            let app2 = app.clone();
            let target = peer_ip.to_string();
            tokio::spawn(async move {
                let _ = crate::quic::send_frame_dual(&app2, &target, port, v, false).await;
            });
        }
    } else {
        let (tcp_port, device) = {
            let s = state.settings.lock().await;
            (s.tcp_port, s.device_name.clone())
        };
        let confirm = state.peers.lock().await.get(peer_ip).map(|p| p.supports_file_confirm).unwrap_or(false);
        let app2 = app.clone();
        let target = peer_ip.to_string();
        tokio::spawn(async move {
            for v in jobs {
                let id = v.get("id").and_then(|x| x.as_str()).unwrap_or("").to_string();
                if let Some(path) = audio_of.get(&id) {
                    // файл уже ушёл этому собеседнику (в этом запуске) или уходит
                    // сейчас из другой досылки — второй раз не шлём
                    let mark = (target.clone(), path.clone());
                    let fresh = audio_sent().lock().map(|mut s| s.insert(mark.clone())).unwrap_or(false);
                    if fresh {
                        let sent = crate::quic::send_file_dual(&app2, target.clone(), tcp_port, path.clone(), device.clone(), "chat-media".into(), confirm, String::new(), String::new()).await;
                        if sent.is_err() {
                            // файл не ушёл — и сообщение пока не шлём: иначе его
                            // подтвердят, и досылать будет нечего
                            if let Ok(mut s) = audio_sent().lock() { s.remove(&mark); }
                            continue;
                        }
                    }
                }
                let _ = crate::quic::send_frame_dual(&app2, &target, port, v, false).await;
            }
        });
    }
    if extras.is_empty() { return; }
    // one connection after another instead of a burst of parallel ones;
    // stop at the first failure and let the next hello retry the rest
    let app2 = app.clone();
    let target = peer_ip.to_string();
    tokio::spawn(async move {
        for i in 0..extras.len() {
            let v = extras[i].1.clone();
            if crate::quic::send_frame_dual(&app2, &target, port, v, false).await.is_err() {
                let mut sent = extras_sent().lock().unwrap_or_else(|e| e.into_inner());
                if let Some(done) = sent.get_mut(&target) {
                    for (mark, _) in &extras[i..] { done.remove(mark); }
                }
                break;
            }
        }
    });
}

/// Periodically re-send still-unacknowledged messages to online peers. Only
/// peers that advertise chat-ack participate, so older clients are not spammed.
pub async fn retry_pending(app: &AppHandle) {
    let state: tauri::State<'_, AppState> = app.state();
    let peers: Vec<String> = state.peers.lock().await.values()
        .filter(|p| p.online && p.supports_chat_ack)
        .map(|p| p.ip.clone())
        .collect();
    for ip in peers {
        flush_pending_for_peer(app, &ip, false).await;
    }
}

/// Мои прямые адреса для «привета» — только по проверенному зашифрованному
/// соединению (`keyed`) и только знакомому (`swaps_direct`).
async fn direct_for(state: &AppState, ip: &str, keyed: bool) -> Vec<String> {
    if keyed && swaps_direct(state, ip).await { crate::ident::my_direct() } else { Vec::new() }
}

/// Обмениваться ли прямыми адресами: доверенный или тот, кому пользователь
/// писал сам. Самого контакта мало: любой, кто зашёл на тот же сервер,
/// появляется в списке без спроса — ему незачем знать наш домашний адрес, а
/// нам — проверять адреса, которые он пришлёт.
async fn swaps_direct(state: &AppState, ip: &str) -> bool {
    let owner = crate::ident::owner(state, ip).await;
    let (hidden, trusted) = match state.peers.lock().await.get(&owner) {
        Some(p) => (p.hidden, p.trusted),
        None => return false,
    };
    !hidden && (trusted || crate::transfer::known_chat_peer(state, &owner).await)
}

/// Announce our profile to one peer; updates peer entry from reply.
pub async fn announce_to(app: &AppHandle, ip: &str) {
    let state: tauri::State<'_, AppState> = app.state();
    let (port, nn, av, dev, udp_on, udp_port) = {
        let s = state.settings.lock().await;
        (
            s.sig_port,
            if s.profile.nickname.is_empty() { s.device_name.clone() } else { s.profile.nickname.clone() },
            s.profile.avatar.clone(),
            s.device_name.clone(),
            s.udp_enabled,
            s.udp_port,
        )
    };
    let group_sync = {
        let addrs = sender_identity(&state, ip).await.0;
        let groups = state.groups.lock().await.clone();
        sync_for(&state.group_sync.lock().await.clone(), &groups, &addrs)
    };
    // ключ адреса известен — соединение будет только с ним и зашифрованным
    let peer_key = crate::ident::key_of(ip);
    let addrs = direct_for(&state, ip, peer_key.is_some()).await;
    let v = serde_json::json!({"kind":"hello","nickname":nn,"avatar":av,"device":dev,"file_confirm":true,"chat_ack":true,"watch":true,"version":crate::app_version(),"group_sync":group_sync,"addrs":addrs});
    let reply = match send_frame(ip, port, v.clone(), true).await {
        Ok(Some(r)) => Some(r),
        _ if udp_on => crate::quic::send_frame_quic(ip, udp_port, v, true).await.ok().flatten(),
        _ => None,
    };
    // после рукопожатия ключ этого адреса известен: если это новый адрес
    // знакомого устройства — склеить, и дальше работать с адресом контакта
    if reply.is_some() {
        crate::ident::merge_now(app).await;
    }
    let owner = crate::ident::owner(&state, ip).await;
    let ip: &str = &owner;
    match reply {
        Some(reply) => {
            if reply.get("kind").and_then(|k| k.as_str()) == Some("hello-reply") {
                let remote_group_sync = reply.get("group_sync").cloned()
                    .and_then(|value| serde_json::from_value::<GroupSyncState>(value).ok())
                    .unwrap_or_default();
                merge_group_sync(app, remote_group_sync, Some(ip)).await;
                if let (Some(fp), Some(list)) = (peer_key, reply.get("addrs").and_then(|x| x.as_array())) {
                    let list = list.iter().take(16).filter_map(|x| x.as_str()).map(str::to_string).collect();
                    let app2 = app.clone();
                    if swaps_direct(&state, ip).await {
                        tokio::spawn(async move { crate::ident::learn(&app2, fp, list).await; });
                    }
                }
                let nn = reply.get("nickname").and_then(|x| x.as_str()).unwrap_or("").to_string();
                let av = reply.get("avatar").and_then(|x| x.as_str()).unwrap_or("").to_string();
                let dev = reply.get("device").and_then(|x| x.as_str()).unwrap_or("").to_string();
                let file_confirm = reply.get("file_confirm").and_then(|x| x.as_bool()).unwrap_or(false);
                let chat_ack = reply.get("chat_ack").and_then(|x| x.as_bool()).unwrap_or(false);
                let watch = reply.get("watch").and_then(|x| x.as_bool()).unwrap_or(false);
                let version = reply.get("version").and_then(|x| x.as_str()).unwrap_or("").to_string();
                {
                    let mut g = state.peers.lock().await;
                    if let Some(p) = g.get_mut(ip) {
                        let av2 = trim_avatar(&av);
                        p.phash = profile_hash(&nn, &av2);
                        p.learn_device(&dev, &nn);
                        p.nickname = nn;
                        p.avatar = av2;
                        p.supports_file_confirm = file_confirm;
                        p.supports_chat_ack = chat_ack;
                        p.supports_watch = watch;
                        p.version = version.clone();
                        crate::tls::note_peer_version(ip, &version);
                    }
                }
                crate::settings::persist_peers(&state);
                let peers: Vec<Peer> = state.peers.lock().await.values().cloned().collect();
                let _ = app.emit("safedrop-peers", peers);
                let sync_now = {
                    let mut sent = state.chat_sync_at.lock().await;
                    let due = sent.get(ip).map(|t| t.elapsed() >= std::time::Duration::from_secs(30)).unwrap_or(true);
                    if due { sent.insert(ip.to_string(), std::time::Instant::now()); }
                    due
                };
                if sync_now {
                    let groups = state.groups.lock().await;
                    let group_keys: std::collections::HashSet<String> = groups.iter()
                        .filter(|g| g.members.iter().any(|m| m == ip))
                        .map(|g| format!("g:{}", g.id)).collect();
                    drop(groups);
                    let chats = state.chats.lock().await;
                    let mut known_ids = Vec::new();
                    for key in std::iter::once(ip.to_string()).chain(group_keys.into_iter()) {
                        if let Some(rows) = chats.get(&key) {
                            known_ids.extend(rows.iter().rev().take(500).map(|m| m.id.clone()));
                        }
                    }
                    known_ids.sort();
                    known_ids.dedup();
                    if known_ids.len() > 8000 {
                        known_ids.drain(..known_ids.len() - 8000);
                    }
                    drop(chats);
                    let request = serde_json::json!({"kind":"chat-sync-request", "known_ids": known_ids});
                    let _ = crate::quic::send_frame_dual(app, ip, port, request, false).await;
                }
                let app2 = app.clone();
                let ip2 = ip.to_string();
                tokio::spawn(async move { flush_pending_for_peer(&app2, &ip2, true).await; });
            }
        }
        _ => {}
    }
}

/// Quick liveness check of currently-online peers (cheap: only known online).
/// Marks dead ones offline. Returns their ips.
pub async fn dead_online(state: &AppState, port: u16) -> Vec<String> {
    // A contact may answer on any of its addresses (LAN, Radmin, ...): the scan
    // marks it online through any of them, so it is dead only when none answers.
    let online: Vec<(String, Vec<String>)> = state
        .peers
        .lock()
        .await
        .values()
        .filter(|p| p.online)
        .map(|p| {
            let mut addrs = vec![p.ip.clone()];
            addrs.extend(p.ips.iter().filter(|x| **x != p.ip).cloned());
            (p.ip.clone(), addrs)
        })
        .collect();
    let mut dead = Vec::new();
    for (ip, addrs) in online {
        let mut alive = false;
        for a in &addrs {
            // сервер на связи: прямой адрес жив и пока собеседник сам к нам
            // с него подключается (проба порта может не успеть)
            if crate::relay::active() && !crate::relay::is_relay(a)
                && crate::ident::inbound_within(a, crate::ident::DIRECT_GRACE) {
                alive = true;
                break;
            }
            if crate::discovery::tcp_ping(a, port, 1200).await.is_some() {
                alive = true;
                break;
            }
        }
        if alive {
            state.unreachable_since.lock().await.remove(&ip);
            continue;
        }
        let expired = {
            let mut since = state.unreachable_since.lock().await;
            let first = since.entry(ip.clone()).or_insert_with(std::time::Instant::now);
            first.elapsed() >= std::time::Duration::from_secs(5)
        };
        if expired {
            state.unreachable_since.lock().await.remove(&ip);
            dead.push(ip);
        }
    }
    if !dead.is_empty() {
        let mut g = state.peers.lock().await;
        for ip in &dead {
            if let Some(p) = g.get_mut(ip) {
                p.online = false;
                p.ping_ms = None;
                p.state = "idle".into();
                p.detail = String::new();
                p.activity = Default::default();
            }
        }
    }
    dead
}

/// Lightweight heartbeat: send our profile hash to all known peers.
/// Peers whose stored hash differs pull the full profile.
pub async fn broadcast_hash(app: &AppHandle) {
    let state: tauri::State<'_, AppState> = app.state();
    let (port, hash, dev, ips) = {
        let s = state.settings.lock().await;
        let nn = if s.profile.nickname.is_empty() {
            s.device_name.clone()
        } else {
            s.profile.nickname.clone()
        };
        let h = profile_hash(&nn, &s.profile.avatar);
        // только тем, кто в сети: соединение с выключенным ПК каждые 15 с
        // ничего не даёт (когда он появится, ему уйдёт announce_to)
        let g = state.peers.lock().await;
        (s.sig_port, h, s.device_name.clone(), g.values().filter(|p| p.online).map(|p| p.ip.clone()).collect::<Vec<_>>())
    };
    for ip in ips {
        let v = serde_json::json!({"kind":"profile-hash","hash":hash,"device":dev});
        let _ = send_frame(&ip, port, v, false).await;
    }
}

/// Push our profile to all known peers (fire-and-forget, parallel).
pub async fn announce_all(app: AppHandle) {
    let state: tauri::State<'_, AppState> = app.state();
    let x = state.peers.lock().await.keys().cloned().collect::<Vec<String>>();
    drop(state);
    for ip in x {
        let a = app.clone();
        let ip2 = ip.clone();
        tokio::spawn(async move { announce_to(&a, &ip2).await; });
    }
}

#[cfg(test)]
mod tests {
    use super::is_data_image;

    /// Прямые адреса — не любому из списка, а доверенному или тому, кому писали.
    #[tokio::test]
    async fn direct_addresses_only_for_people_the_user_knows() {
        use super::swaps_direct;
        let st = crate::state::AppState::new(std::env::temp_dir());
        let ip = "10.9.8.7";
        assert!(!swaps_direct(&st, ip).await, "не контакт");
        let peer: crate::state::Peer = serde_json::from_value(serde_json::json!({"ip": ip, "nickname": "Анна"})).unwrap();
        st.peers.lock().await.insert(ip.into(), peer);
        assert!(!swaps_direct(&st, ip).await, "сам появился в списке");
        let row = |me: bool| serde_json::from_value::<crate::state::ChatMsg>(serde_json::json!({"id":"1","peer":ip,"from_me":me,"from_nick":"","text":"","ts":""})).unwrap();
        st.chats.lock().await.insert(ip.into(), vec![row(false)]);
        assert!(!swaps_direct(&st, ip).await, "писал только он");
        st.chats.lock().await.get_mut(ip).unwrap().push(row(true));
        assert!(swaps_direct(&st, ip).await, "ему писали");
        st.peers.lock().await.get_mut(ip).unwrap().hidden = true;
        assert!(!swaps_direct(&st, ip).await, "удалён");
        st.chats.lock().await.clear();
        let mut g = st.peers.lock().await;
        let p = g.get_mut(ip).unwrap();
        (p.hidden, p.trusted) = (false, true);
        drop(g);
        assert!(swaps_direct(&st, ip).await, "доверенный");
    }

    #[test]
    fn call_resume_frames_match_the_page() {
        use super::Frame;
        let f = |v: serde_json::Value| serde_json::from_value::<Frame>(v);
        let id = "7d9f1c1e-3c53-4a55-9d55-0a4f0f1f2a3b";
        assert!(matches!(f(serde_json::json!({"kind":"call-wait","from":"A","call":id,"left":42})), Ok(Frame::CallWait { left: 42, .. })));
        assert!(matches!(f(serde_json::json!({"kind":"call-resume","from":"A","call":id,"sdp":"{}","dev":"d"})), Ok(Frame::CallResume { .. })));
        // приглашение от старой версии — без номера звонка
        assert!(matches!(f(serde_json::json!({"kind":"call-offer","from":"A","sdp":"{}"})), Ok(Frame::CallOffer { call, .. }) if call.is_empty()));
        assert!(matches!(f(serde_json::json!({"kind":"call-offer","from":"A","sdp":"{}","call":id})), Ok(Frame::CallOffer { call, .. }) if call == id));
    }

    #[test]
    fn group_ref_aliases_are_optional_and_bounded() {
        // приглашение старой версии — без адресов участников
        let old: super::GroupRef = serde_json::from_str(r#"{"id":"g","members":["26.0.0.2"],"mesh":true}"#).unwrap();
        assert!(old.aliases.is_empty());
        let mut g: super::GroupRef = serde_json::from_str(r#"{"id":"g","members":["26.0.0.2"],"aliases":[["26.0.0.2","sd-bbbb"]]}"#).unwrap();
        g.trim_aliases();
        assert_eq!(g.aliases, vec![vec!["26.0.0.2".to_string(), "sd-bbbb".to_string()]]);
        g.aliases = vec![vec!["x".repeat(81)]];
        g.trim_aliases();
        assert!(g.aliases.is_empty());
        g.aliases = vec![vec!["a".to_string(); 9]];
        g.trim_aliases();
        assert!(g.aliases.is_empty());
    }

    #[test]
    fn group_call_state_accepts_server_addresses() {
        let sd = crate::relay::addr_of(&"a".repeat(64)); // настоящая длина ID
        let ses = "7f0c0a52-5b0e-4c52-9d0c-0f6d3a1f2b11";
        let ok = |i: &str, m: &[String], s: &str| super::group_call_state_ok("g", s, "Группа", i, m);
        assert!(ok(&sd, &[sd.clone(), "26.0.0.2".into()], ses));
        assert!(ok("", &[], ""));
        assert!(!ok(&sd, &["x".repeat(129)], ses));
        assert!(!ok(&"x".repeat(129), &[], ses));
        assert!(!ok(&sd, &vec![sd.clone(); 65], ses));
        assert!(!ok(&sd, &[String::new()], ses));
        assert!(!ok(&sd, &[], "not-a-uuid"));
    }

    #[test]
    fn group_rights_are_current_membership_only() {
        use crate::state::{Group, GroupDeparture, GroupMeta, GroupSyncState};
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<String>>();
        let groups = vec![Group { id: "g".into(), name: "G".into(), members: s(&["26.0.0.2", "sd-aaaa", "26.0.0.3"]), avatar: String::new(), updated_at: 0 }];
        let mut sync = GroupSyncState::default();
        // посторонний — не участник; участник — по любому своему адресу
        assert!(!super::current_member("g", &s(&["10.0.0.9"]), &groups, &sync));
        assert!(super::current_member("g", &s(&["26.0.0.2", "sd-aaaa"]), &groups, &sync));
        // исключили по одному адресу — второй адрес прав не даёт
        sync.departures.push(GroupDeparture { group_id: "g".into(), member_ip: "26.0.0.2".into(), left_at: 1, members: s(&["26.0.0.2", "26.0.0.3"]) });
        assert!(!super::current_member("g", &s(&["26.0.0.2", "sd-aaaa"]), &groups, &sync));
        assert!(super::current_member("g", &s(&["26.0.0.3"]), &groups, &sync));
        sync.metas.push(GroupMeta { id: "g".into(), name: "G".into(), avatar: String::new(), updated_at: 1 });
        // постороннему — ничего; участнику — его группа; бывшему — запись о нём
        let stranger = super::sync_for(&sync, &groups, &s(&["10.0.0.9"]));
        assert!(stranger.departures.is_empty() && stranger.metas.is_empty() && stranger.rejoins.is_empty() && stranger.deleted.is_empty());
        let member = super::sync_for(&sync, &groups, &s(&["26.0.0.3"]));
        assert_eq!(member.metas.len(), 1);
        assert_eq!(member.departures.len(), 1);
        let gone = super::sync_for(&sync, &groups, &s(&["26.0.0.2"]));
        assert!(gone.metas.is_empty());
        assert_eq!(gone.departures.len(), 1);
    }

    #[test]
    fn only_plain_image_data_urls_pass() {
        assert!(is_data_image("data:image/png;base64,iVBORw0KGgo="));
        assert!(is_data_image("data:image/jpeg;base64,/9j/4AAQ+/="));
        assert!(!is_data_image(""));
        assert!(!is_data_image("x\" onerror=\"alert(1)"));
        assert!(!is_data_image("data:image/png;base64,abc\" onerror=\"x"));
        assert!(!is_data_image("data:image/svg+xml;base64,PHN2Zz4="));
        assert!(!is_data_image("https://example.com/a.png"));
    }
}
