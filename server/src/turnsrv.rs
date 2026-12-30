//! TURN для звонков и демонстраций экрана через сервер.
//!
//! Обычный TURN-сервер пересылает UDP куда угодно, и любой, у кого есть
//! пароль, мог бы слать пакеты с этого сервера в чужие сети или в его же
//! локальные службы. Здесь пересылка разрешена только между выделенными
//! этим же сервером адресами: SafeDrop в режиме сервера разрешает WebRTC
//! только relay-кандидаты, поэтому обе стороны звонка — наши адреса.
//! Пакеты между ними идут через 127.0.0.1 (не зависит от того, умеет ли
//! провайдер «петлю» на белый IP), а получателю показывается белый адрес,
//! как и положено по TURN.

use std::collections::{HashMap, HashSet};
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use async_trait::async_trait;
use turn::relay::RelayAddressGenerator;
use turn::server::config::{ConnConfig, ServerConfig};
use turn::server::Server;
use webrtc_util::Conn;

/// Срок данных для входа в TURN; клиент получает новые раньше (см. main).
pub const CRED_TTL: Duration = Duration::from_secs(24 * 3600);

pub struct Turn {
    _server: Server,
    secret: String,
    pub port: u16,
}

impl Turn {
    /// Имя и пароль TURN для пользователя `id` (см. `credentials_for`).
    pub fn credentials(&self, id: &str) -> Option<(String, String, u64)> {
        credentials_for(&self.secret, id)
    }
}

/// Имя и пароль TURN для пользователя `id`: «срок:начало ID», пароль — по
/// общему секрету (как в coturn `use-auth-secret`). Имя своё у каждого
/// пользователя: по нему считается, сколько адресов TURN он занимает.
/// Клиент имя не разбирает, а только передаёт браузеру — старые версии
/// работают как прежде.
fn credentials_for(secret: &str, id: &str) -> Option<(String, String, u64)> {
    let expires = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_secs() + CRED_TTL.as_secs();
    let tag: String = id.chars().filter(|c| c.is_ascii_hexdigit()).take(USER_TAG).collect();
    let user = format!("{expires}:{tag}");
    let cred = long_term_password(secret, &user);
    Some((user, cred, expires))
}

/// Сколько символов ID пользователя в имени TURN.
const USER_TAG: usize = 16;

/// Пароль TURN для имени: base64(HMAC-SHA1(секрет, имя)).
fn long_term_password(secret: &str, user: &str) -> String {
    use base64::Engine;
    let mac = ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret.as_bytes()), user.as_bytes());
    base64::engine::general_purpose::STANDARD.encode(mac.as_ref())
}

/// Имя TURN → (до какого времени действует, чьё). Старый вид — одно число.
fn parse_user(user: &str) -> Option<(u64, &str)> {
    let (exp, who) = user.split_once(':').unwrap_or((user, ""));
    if who.len() > USER_TAG || !who.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    Some((exp.parse().ok()?, who))
}

/// Действующее имя: не просрочено и не слишком далеко в будущем.
fn user_fresh(user: &str) -> Option<&str> {
    let (until, who) = parse_user(user)?;
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).ok()?.as_secs();
    (until >= now && until <= now + 2 * CRED_TTL.as_secs()).then_some(who)
}

/// Проверка входа в TURN по нашим именам «срок:чьё».
struct UserAuth {
    secret: String,
}

impl turn::auth::AuthHandler for UserAuth {
    // только классический MD5-ключ: его подпись проверяет наш фильтр
    fn password_algorithms(&self) -> Vec<u16> {
        vec![1]
    }

    fn auth_handle_algorithm(&self, username: &str, realm: &str, _src: SocketAddr, algorithm: u16) -> Result<Vec<u8>, turn::Error> {
        if user_fresh(username).is_none() {
            return Err(turn::Error::Other(format!("TURN: неверное или просроченное имя {username}")));
        }
        let password = long_term_password(&self.secret, username);
        turn::auth::generate_auth_key_algorithm(username, realm, &password, algorithm)
    }

    fn auth_handle(&self, username: &str, realm: &str, src: SocketAddr) -> Result<Vec<u8>, turn::Error> {
        self.auth_handle_algorithm(username, realm, src, 1)
    }
}

/// Сколько разных клиентских адресов (а значит, выделенных портов TURN) может
/// одновременно держать один пользователь. Звонок — 1–2, с показом экрана и
/// группой — больше; весь диапазон портов один человек больше не займёт.
const ALLOCS_PER_USER: usize = 12;
/// Адрес без подписанных запросов столько времени — его выделение истекло.
const ALLOC_IDLE: Duration = Duration::from_secs(600);

/// С одного IP — не больше стольких адресов TURN на всех его пользователей
/// (новый ключ = новый пользователь, но IP от этого не меняется).
const ALLOCS_PER_IP: usize = 24;

#[derive(Default)]
struct Quota(HashMap<String, HashMap<SocketAddr, std::time::Instant>>);

impl Quota {
    /// Подписанный запрос пользователя `who` с адреса `src`; `alloc` — Allocate.
    /// Новый адрес учитывается только при Allocate, прошедшем оба предела.
    fn allow(&mut self, who: &str, src: SocketAddr, alloc: bool, now: std::time::Instant) -> bool {
        if self.0.len() > 10_000 {
            self.0.retain(|_, a| {
                a.retain(|_, t| now.duration_since(*t) < ALLOC_IDLE);
                !a.is_empty()
            });
        }
        let ip_key = format!("ip:{}", src.ip());
        let mut ok = true;
        for (key, cap) in [(who.to_string(), ALLOCS_PER_USER), (ip_key.clone(), ALLOCS_PER_IP)] {
            let addrs = self.0.entry(key).or_default();
            addrs.retain(|_, t| now.duration_since(*t) < ALLOC_IDLE);
            if !addrs.contains_key(&src) && (!alloc || addrs.len() >= cap) {
                ok = false;
            }
        }
        if ok {
            for key in [who.to_string(), ip_key] {
                self.0.entry(key).or_default().insert(src, now);
            }
            return true;
        }
        // не Allocate с нового адреса — пропускаем (это не новое выделение), но не учитываем
        !alloc
    }

    /// Выделение адреса `src` закрыто (звонок кончился или истёк срок): место
    /// свободно сразу. Иначе несколько коротких звонков за `ALLOC_IDLE`
    /// занимали весь предел, и следующие не соединялись.
    fn release(&mut self, who: &str, src: SocketAddr) {
        for key in [who.to_string(), format!("ip:{}", src.ip())] {
            if let Some(addrs) = self.0.get_mut(&key) {
                addrs.remove(&src);
                if addrs.is_empty() {
                    self.0.remove(&key);
                }
            }
        }
    }
}

pub async fn start(port: u16, public_ip: Ipv4Addr, min_port: u16, max_port: u16) -> Result<Turn, String> {
    if min_port == 0 || max_port < min_port {
        return Err("неверный диапазон портов TURN".into());
    }
    let secret = crate::random_hex(32);
    let sock = tokio::net::UdpSocket::bind(("0.0.0.0", port))
        .await
        .map_err(|e| format!("TURN: UDP {port}: {e}"))?;
    let live: Live = Arc::new(Mutex::new(HashSet::new()));
    // о закрытых выделениях сообщает сама библиотека: по запросу клиента судить
    // нельзя — она могла его отклонить, а место в квоте уже освободилось бы.
    // Очередь не короче числа портов: закрытие не ждёт, пока её разберут
    let (closed_tx, closed_rx) = tokio::sync::mpsc::channel((max_port - min_port) as usize + 64);
    let guard = GuardConn {
        sock,
        public_ip,
        secret: secret.clone(),
        lim: Mutex::new(Limiter::default()),
        quota: Mutex::new(Quota::default()),
        closed: Mutex::new(closed_rx),
    };
    let server = Server::new(ServerConfig {
        conn_configs: vec![ConnConfig {
            conn: Arc::new(guard),
            relay_addr_generator: Box::new(LoopRelay { public_ip, min_port, max_port, live }),
        }],
        realm: REALM.into(),
        auth_handler: Arc::new(UserAuth { secret: secret.clone() }),
        channel_bind_timeout: Duration::from_secs(0),
        alloc_close_notify: Some(closed_tx),
    })
    .await
    .map_err(|e| format!("TURN: {e}"))?;
    Ok(Turn { _server: server, secret, port })
}

/// Порты, на которых сейчас живут выделенные адреса (только между ними и
/// пересылаем: другая служба на порту из диапазона не достижима через TURN).
type Live = Arc<Mutex<HashSet<u16>>>;

struct LoopRelay {
    public_ip: Ipv4Addr,
    min_port: u16,
    max_port: u16,
    live: Live,
}

#[async_trait]
impl RelayAddressGenerator for LoopRelay {
    fn validate(&self) -> Result<(), turn::Error> {
        Ok(())
    }

    fn supports_family(&self, use_ipv4: bool) -> bool {
        use_ipv4
    }

    async fn allocate_conn(
        &self,
        use_ipv4: bool,
        requested_port: u16,
    ) -> Result<(Arc<dyn Conn + Send + Sync>, SocketAddr), turn::Error> {
        if !use_ipv4 {
            return Err(turn::Error::Other("только IPv4".into()));
        }
        let span = (self.max_port - self.min_port) as u32 + 1;
        let tries: Vec<u16> = if requested_port != 0 {
            if !(self.min_port..=self.max_port).contains(&requested_port) {
                return Err(turn::Error::Other("порт вне диапазона".into()));
            }
            vec![requested_port]
        } else {
            (0..span.min(40)).map(|_| self.min_port + (crate::random_u32() % span) as u16).collect()
        };
        for p in tries {
            if let Ok(sock) = tokio::net::UdpSocket::bind(("0.0.0.0", p)).await {
                self.live.lock().unwrap_or_else(|e| e.into_inner()).insert(p);
                let conn = LoopConn { sock, public_ip: self.public_ip, min_port: self.min_port, max_port: self.max_port, live: self.live.clone(), port: p };
                return Ok((Arc::new(conn), SocketAddr::new(IpAddr::V4(self.public_ip), p)));
            }
        }
        Err(turn::Error::Other("нет свободных портов TURN".into()))
    }
}

/// Сокет выделенного адреса: шлёт только на другие наши адреса (через петлю).
struct LoopConn {
    sock: tokio::net::UdpSocket,
    public_ip: Ipv4Addr,
    min_port: u16,
    max_port: u16,
    live: Live,
    port: u16,
}

impl LoopConn {
    fn ours(&self, port: u16) -> bool {
        (self.min_port..=self.max_port).contains(&port) && self.live.lock().unwrap_or_else(|e| e.into_inner()).contains(&port)
    }
}

impl Drop for LoopConn {
    fn drop(&mut self) {
        self.live.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.port);
    }
}

// ---------- фильтр перед TURN-библиотекой ----------

/// Запросов Allocate/Refresh/CreatePermission/ChannelBind (каждый может
/// создать запись nonce на час) в секунду: всего и с одного адреса. Звонок
/// делает несколько таких запросов, продления — раз в несколько минут.
const UNAUTH_RATE: f64 = 50.0;
const UNAUTH_BURST: f64 = 100.0;
const UNAUTH_RATE_IP: f64 = 10.0;
const UNAUTH_BURST_IP: f64 = 30.0;
/// С верной подписью — свой, более высокий лимит на адрес (без общего: чужой
/// поток без пароля не съедает честным звонкам их запас).
const SIGNED_RATE_IP: f64 = 30.0;
const SIGNED_BURST_IP: f64 = 100.0;

struct Bucket {
    tokens: f64,
    at: Instant,
}

impl Bucket {
    fn new(burst: f64) -> Self {
        Bucket { tokens: burst, at: Instant::now() }
    }
    fn take(&mut self, rate: f64, burst: f64) -> bool {
        let now = Instant::now();
        self.tokens = (self.tokens + now.duration_since(self.at).as_secs_f64() * rate).min(burst);
        self.at = now;
        if self.tokens >= 1.0 {
            self.tokens -= 1.0;
            true
        } else {
            false
        }
    }
}

struct Limiter {
    global: Bucket,
    per_ip: HashMap<IpAddr, Bucket>,
    signed_ip: HashMap<IpAddr, Bucket>,
}

impl Default for Limiter {
    fn default() -> Self {
        Limiter { global: Bucket::new(UNAUTH_BURST), per_ip: HashMap::new(), signed_ip: HashMap::new() }
    }
}

impl Limiter {
    fn allow_signed(&mut self, ip: IpAddr) -> bool {
        if self.signed_ip.len() > 10_000 {
            self.signed_ip.clear();
        }
        self.signed_ip.entry(ip).or_insert_with(|| Bucket::new(SIGNED_BURST_IP)).take(SIGNED_RATE_IP, SIGNED_BURST_IP)
    }

    fn allow(&mut self, ip: IpAddr) -> bool {
        if self.per_ip.len() > 10_000 {
            self.per_ip.clear();
        }
        let b = self.per_ip.entry(ip).or_insert_with(|| Bucket::new(UNAUTH_BURST_IP));
        b.take(UNAUTH_RATE_IP, UNAUTH_BURST_IP) && self.global.take(UNAUTH_RATE, UNAUTH_BURST)
    }
}

#[derive(Debug, PartialEq)]
enum Verdict {
    Pass,
    /// запрос, создающий состояние, — пропустить только в пределах лимита
    Unauth,
    /// подписано верным действующим паролем TURN — свой лимит на адрес;
    /// чьё имя и Allocate ли это (для квоты адресов на пользователя)
    Signed { who: String, alloc: bool },
    Drop,
}

const STUN_COOKIE: u32 = 0x2112_A442;

/// Разобрать STUN-заголовок и атрибуты (без копирования). Не STUN — пропустить
/// как есть (ChannelData и мусор разбирает сама библиотека).
fn verdict(pkt: &[u8], public_ip: Ipv4Addr, secret: Option<&str>) -> Verdict {
    if pkt.len() < 20 || pkt[0] & 0xC0 != 0 || u32::from_be_bytes([pkt[4], pkt[5], pkt[6], pkt[7]]) != STUN_COOKIE {
        return Verdict::Pass;
    }
    let typ = u16::from_be_bytes([pkt[0], pkt[1]]);
    if typ & 0x0110 != 0 {
        return Verdict::Pass; // не запрос (индикация или ответ)
    }
    let method = (typ & 0x000F) | ((typ & 0x00E0) >> 1) | ((typ & 0x3E00) >> 2);
    // Allocate, Refresh, CreatePermission, ChannelBind
    if !matches!(method, 0x003 | 0x004 | 0x008 | 0x009) {
        return Verdict::Pass;
    }
    let end = (20 + u16::from_be_bytes([pkt[2], pkt[3]]) as usize).min(pkt.len());
    let mut i = 20;
    let mut user: Option<&[u8]> = None;
    let mut signed = false;
    // есть ли в запросе подпись или имя (любого вида): такой запрос библиотека
    // может принять как вход — значит, и мы обязаны его проверить
    let mut claims = false;
    let mut mi_seen = false;
    while i + 4 <= end {
        let at = u16::from_be_bytes([pkt[i], pkt[i + 1]]);
        let len = u16::from_be_bytes([pkt[i + 2], pkt[i + 3]]) as usize;
        let v = &pkt[i + 4..(i + 4 + len).min(end)];
        match at {
            // библиотека берёт первый атрибут каждого вида — и мы тоже
            0x0006 => {
                claims = true;
                user.get_or_insert(v);
            }
            // MESSAGE-INTEGRITY: проверяем сами — верная подпись снимает лимит,
            // поддельная (библиотека проверила бы её уже после nonce) — нет
            0x0008 if !mi_seen => {
                claims = true;
                mi_seen = true;
                signed = match (user, secret) {
                    (Some(u), Some(sec)) if v.len() == 20 => mi_ok(pkt, i, u, v, sec),
                    _ => false,
                };
                // дальше не останавливаемся: адрес пира за подписью библиотека
                // тоже прочтёт — проверяем и его
            }
            // MESSAGE-INTEGRITY-SHA256 и USERHASH: мы их не проверяем — и не пропускаем
            0x001C | 0x001E => claims = true,
            // XOR-PEER-ADDRESS: разрешения и каналы — только к нашим же адресам;
            // иначе каждый новый IP — запись и таймер у библиотеки, без предела
            0x0012 if matches!(method, 0x008 | 0x009) => {
                if v.len() < 8 || v[1] != 0x01 {
                    return Verdict::Drop;
                }
                let c = STUN_COOKIE.to_be_bytes();
                let ip = Ipv4Addr::new(v[4] ^ c[0], v[5] ^ c[1], v[6] ^ c[2], v[7] ^ c[3]);
                if ip != public_ip && !ip.is_loopback() {
                    return Verdict::Drop;
                }
            }
            _ => {}
        }
        i += 4 + ((len + 3) & !3);
    }
    match (signed, user.and_then(|u| std::str::from_utf8(u).ok()).and_then(user_fresh)) {
        (true, Some(who)) => Verdict::Signed { who: who.to_string(), alloc: method == 0x003 },
        // с подписью, которую мы не подтвердили, нельзя: иначе обход квоты
        // (только при известном секрете — в тестах разбора его нет)
        _ if claims && secret.is_some() => Verdict::Drop,
        // без подписи — первый запрос за nonce: под общий лимит
        _ => Verdict::Unauth,
    }
}

/// Подпись запроса (RFC 5389 §15.4) ключом долгосрочных данных TURN:
/// пароль = base64(HMAC-SHA1(секрет, имя)), ключ = MD5(имя:realm:пароль).
fn mi_ok(pkt: &[u8], mi_at: usize, user: &[u8], mi: &[u8], secret: &str) -> bool {
    use base64::Engine;
    let Ok(user) = std::str::from_utf8(user) else { return false };
    // имя TURN — «срок:чьё»: просроченные не в счёт
    if user_fresh(user).is_none() {
        return false;
    }
    let pass = ring::hmac::sign(&ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, secret.as_bytes()), user.as_bytes());
    let pass = base64::engine::general_purpose::STANDARD.encode(pass.as_ref());
    let key = turn::auth::generate_auth_key(user, REALM, &pass);
    // длина в заголовке — как будто сообщение кончается сразу после MESSAGE-INTEGRITY
    let mut head = pkt[..mi_at].to_vec();
    let len = (mi_at - 20 + 24) as u16;
    head[2..4].copy_from_slice(&len.to_be_bytes());
    ring::hmac::verify(&ring::hmac::Key::new(ring::hmac::HMAC_SHA1_FOR_LEGACY_USE_ONLY, &key), &head, mi).is_ok()
}

const REALM: &str = "safedrop";

/// Сокет TURN (порт 3478) с фильтром: см. `verdict`.
struct GuardConn {
    sock: tokio::net::UdpSocket,
    public_ip: Ipv4Addr,
    quota: Mutex<Quota>,
    /// закрытые выделения, ещё не снятые с учёта (см. `settle`)
    closed: Mutex<tokio::sync::mpsc::Receiver<turn::allocation::AllocationInfo>>,
    secret: String,
    lim: Mutex<Limiter>,
}

impl GuardConn {
    /// Снять с учёта закрытые выделения. Делается до проверки очередного
    /// запроса, а не отдельной задачей: иначе запоздалое «закрыто» сняло бы с
    /// учёта новое выделение с того же адреса.
    fn settle(&self) {
        let mut rx = self.closed.lock().unwrap_or_else(|e| e.into_inner());
        while let Ok(a) = rx.try_recv() {
            if let Some((_, who)) = parse_user(&a.username) {
                self.quota.lock().unwrap_or_else(|e| e.into_inner()).release(who, a.five_tuple.src_addr);
            }
        }
    }
}

#[async_trait]
impl Conn for GuardConn {
    async fn connect(&self, addr: SocketAddr) -> webrtc_util::Result<()> {
        Ok(self.sock.connect(addr).await?)
    }

    async fn recv(&self, buf: &mut [u8]) -> webrtc_util::Result<usize> {
        Ok(self.recv_from(buf).await?.0)
    }

    async fn recv_from(&self, buf: &mut [u8]) -> webrtc_util::Result<(usize, SocketAddr)> {
        loop {
            let (n, src) = self.sock.recv_from(buf).await?;
            self.settle();
            match verdict(&buf[..n], self.public_ip, Some(&self.secret)) {
                Verdict::Pass => return Ok((n, src)),
                Verdict::Signed { who, alloc } => {
                    // сначала лимит частоты, потом квота (иначе поток запросов
                    // обновлял бы учёт адресов)
                    let rate_ok = self.lim.lock().unwrap_or_else(|e| e.into_inner()).allow_signed(src.ip());
                    if rate_ok && self.quota.lock().unwrap_or_else(|e| e.into_inner()).allow(&who, src, alloc, std::time::Instant::now()) {
                        return Ok((n, src));
                    }
                }
                Verdict::Drop => {}
                Verdict::Unauth => {
                    if self.lim.lock().unwrap_or_else(|e| e.into_inner()).allow(src.ip()) {
                        return Ok((n, src));
                    }
                }
            }
        }
    }

    async fn send(&self, buf: &[u8]) -> webrtc_util::Result<usize> {
        Ok(self.sock.send(buf).await?)
    }

    async fn send_to(&self, buf: &[u8], target: SocketAddr) -> webrtc_util::Result<usize> {
        Ok(self.sock.send_to(buf, target).await?)
    }

    fn local_addr(&self) -> webrtc_util::Result<SocketAddr> {
        Ok(self.sock.local_addr()?)
    }

    fn remote_addr(&self) -> Option<SocketAddr> {
        None
    }

    async fn close(&self) -> webrtc_util::Result<()> {
        Ok(())
    }

    fn as_any(&self) -> &(dyn std::any::Any + Send + Sync) {
        self
    }
}

/// Куда на самом деле отправить пакет для `target` (None — запрещено).
fn route(target: SocketAddr, public_ip: Ipv4Addr, ours: impl Fn(u16) -> bool) -> Option<SocketAddr> {
    match target.ip() {
        IpAddr::V4(ip) if (ip == public_ip || ip.is_loopback()) && ours(target.port()) => {
            Some(SocketAddr::new(IpAddr::V4(Ipv4Addr::LOCALHOST), target.port()))
        }
        _ => None,
    }
}

/// Кем показать отправителя пришедшего пакета (None — выбросить).
fn source(src: SocketAddr, public_ip: Ipv4Addr, ours: impl Fn(u16) -> bool) -> Option<SocketAddr> {
    match src.ip() {
        IpAddr::V4(ip) if ip.is_loopback() && ours(src.port()) => Some(SocketAddr::new(IpAddr::V4(public_ip), src.port())),
        _ => None,
    }
}

#[async_trait]
impl Conn for LoopConn {
    async fn connect(&self, _addr: SocketAddr) -> webrtc_util::Result<()> {
        Err(webrtc_util::Error::Other("not supported".into()))
    }

    async fn recv(&self, buf: &mut [u8]) -> webrtc_util::Result<usize> {
        Ok(self.recv_from(buf).await?.0)
    }

    async fn recv_from(&self, buf: &mut [u8]) -> webrtc_util::Result<(usize, SocketAddr)> {
        loop {
            let (n, src) = self.sock.recv_from(buf).await?;
            if let Some(shown) = source(src, self.public_ip, |p| self.ours(p)) {
                return Ok((n, shown));
            }
        }
    }

    async fn send(&self, _buf: &[u8]) -> webrtc_util::Result<usize> {
        Err(webrtc_util::Error::Other("not supported".into()))
    }

    async fn send_to(&self, buf: &[u8], target: SocketAddr) -> webrtc_util::Result<usize> {
        match route(target, self.public_ip, |p| self.ours(p)) {
            Some(to) => Ok(self.sock.send_to(buf, to).await?),
            // чужой адрес: молча выбрасываем, как это делает сеть
            None => Ok(buf.len()),
        }
    }

    fn local_addr(&self) -> webrtc_util::Result<SocketAddr> {
        Ok(self.sock.local_addr()?)
    }

    fn remote_addr(&self) -> Option<SocketAddr> {
        None
    }

    async fn close(&self) -> webrtc_util::Result<()> {
        Ok(())
    }

    fn as_any(&self) -> &(dyn std::any::Any + Send + Sync) {
        self
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn relay_only_between_own_addresses() {
        let pubip = Ipv4Addr::new(203, 0, 113, 7);
        let ours = |p: u16| (50000..=50010).contains(&p);
        let a = |ip: [u8; 4], p: u16| SocketAddr::from((ip, p));
        assert_eq!(route(a([203, 0, 113, 7], 50003), pubip, ours), Some(a([127, 0, 0, 1], 50003)));
        assert_eq!(route(a([203, 0, 113, 7], 22), pubip, ours), None);
        assert_eq!(route(a([127, 0, 0, 1], 53), pubip, ours), None);
        assert_eq!(route(a([8, 8, 8, 8], 50003), pubip, ours), None);
        assert_eq!(route(a([192, 168, 1, 1], 50003), pubip, ours), None);
        assert_eq!(source(a([127, 0, 0, 1], 50004), pubip, ours), Some(a([203, 0, 113, 7], 50004)));
        assert_eq!(source(a([127, 0, 0, 1], 9999), pubip, ours), None);
        assert_eq!(source(a([8, 8, 8, 8], 50004), pubip, ours), None);
    }

    /// STUN-запрос: тип, атрибуты (тип, значение) — с выравниванием по 4.
    fn stun(typ: u16, attrs: &[(u16, Vec<u8>)]) -> Vec<u8> {
        let mut body = Vec::new();
        for (t, v) in attrs {
            body.extend_from_slice(&t.to_be_bytes());
            body.extend_from_slice(&(v.len() as u16).to_be_bytes());
            body.extend_from_slice(v);
            while body.len() % 4 != 0 {
                body.push(0);
            }
        }
        let mut p = typ.to_be_bytes().to_vec();
        p.extend_from_slice(&(body.len() as u16).to_be_bytes());
        p.extend_from_slice(&STUN_COOKIE.to_be_bytes());
        p.extend_from_slice(&[7u8; 12]);
        p.extend_from_slice(&body);
        p
    }

    fn xor_peer(ip: [u8; 4], port: u16) -> Vec<u8> {
        let c = STUN_COOKIE.to_be_bytes();
        let xp = port ^ 0x2112;
        let mut v = vec![0, 1];
        v.extend_from_slice(&xp.to_be_bytes());
        v.extend((0..4).map(|i| ip[i] ^ c[i]));
        v
    }

    #[test]
    fn guard_limits_unauthenticated_and_foreign_permissions() {
        let pubip = Ipv4Addr::new(203, 0, 113, 7);
        let mi = (0x0008u16, vec![0u8; 20]);
        // Allocate без пароля — под лимитом; с паролем — как есть
        assert_eq!(verdict(&stun(0x0003, &[]), pubip, None), Verdict::Unauth);
        assert_eq!(verdict(&stun(0x0003, &[mi.clone()]), pubip, None), Verdict::Unauth);
        // Binding, ответы и ChannelData не трогаем
        assert_eq!(verdict(&stun(0x0001, &[]), pubip, None), Verdict::Pass);
        assert_eq!(verdict(&stun(0x0103, &[]), pubip, None), Verdict::Pass);
        assert_eq!(verdict(&[0x40, 0, 0, 4, 1, 2, 3, 4], pubip, None), Verdict::Pass);
        // CreatePermission: к своему адресу — да, к чужому — выбросить
        assert_eq!(verdict(&stun(0x0008, &[(0x0012, xor_peer([203, 0, 113, 7], 49200)), mi.clone()]), pubip, None), Verdict::Unauth);
        assert_eq!(verdict(&stun(0x0008, &[(0x0012, xor_peer([8, 8, 8, 8], 49200)), mi.clone()]), pubip, None), Verdict::Drop);
        assert_eq!(verdict(&stun(0x0009, &[(0x0012, xor_peer([10, 0, 0, 1], 53)), mi.clone()]), pubip, None), Verdict::Drop);
        // обрезанный пакет не роняет разбор
        let mut cut = stun(0x0008, &[(0x0012, xor_peer([8, 8, 8, 8], 1))]);
        cut.truncate(26);
        let _ = verdict(&cut, pubip, None);
        // настоящая подпись (как у браузера) — без лимита, чужим ключом — под лимит
        let secret = "s3cr3t";
        let signed = |sec: &str| {
            use stun::message::{Message, Setter};
            let user = format!("{}:0123abcd", std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_secs() + 3600);
            let user = user.as_str();
            let pass = long_term_password(sec, user);
            let mut m = Message::new();
            m.set_type(stun::message::MessageType::new(stun::message::METHOD_ALLOCATE, stun::message::CLASS_REQUEST));
            m.new_transaction_id().unwrap();
            m.write_header();
            stun::textattrs::Username::new(stun::attributes::ATTR_USERNAME, user.into()).add_to(&mut m).unwrap();
            stun::textattrs::Realm::new(stun::attributes::ATTR_REALM, REALM.into()).add_to(&mut m).unwrap();
            stun::textattrs::Nonce::new(stun::attributes::ATTR_NONCE, "n".into()).add_to(&mut m).unwrap();
            stun::integrity::MessageIntegrity::new_long_term_integrity(user.into(), REALM.into(), pass).add_to(&mut m).unwrap();
            stun::fingerprint::FINGERPRINT.add_to(&mut m).unwrap();
            m.raw
        };
        assert!(matches!(verdict(&signed(secret), pubip, Some(secret)), Verdict::Signed { ref who, alloc: true } if who == "0123abcd"));
        // подпись чужим ключом теперь отбрасывается сразу (раньше — под лимит)
        assert_eq!(verdict(&signed("other"), pubip, Some(secret)), Verdict::Drop);
        // MESSAGE-INTEGRITY-SHA256, которую мы не проверяем, — тоже
        assert_eq!(verdict(&stun(0x0003, &[(0x001C, vec![0u8; 32])]), pubip, Some(secret)), Verdict::Drop);
        // без подписи — первый запрос за nonce: под лимит
        assert_eq!(verdict(&stun(0x0003, &[]), pubip, Some(secret)), Verdict::Unauth);
        let mut l = Limiter::default();
        let ip: IpAddr = "198.51.100.1".parse().unwrap();
        let ok = (0..100).filter(|_| l.allow(ip)).count();
        assert!(ok <= UNAUTH_BURST_IP as usize + 1, "{ok}");
    }

    #[test]
    fn per_user_names_and_allocation_quota() {
        use turn::auth::AuthHandler;
        // имя своё у каждого и проверяется сервером TURN
        let auth = UserAuth { secret: "s".into() };
        let (u, p, exp) = credentials_for("s", &"ab".repeat(32)).unwrap();
        assert_eq!(u, format!("{exp}:{}", "ab".repeat(8)));
        assert_eq!(p, long_term_password("s", &u));
        let src: SocketAddr = "198.51.100.1:5000".parse().unwrap();
        assert!(auth.auth_handle(&u, REALM, src).is_ok());
        assert!(auth.auth_handle("1:ab", REALM, src).is_err(), "просрочено");
        assert!(auth.auth_handle("9999999999999:zz", REALM, src).is_err(), "чужой вид");
        assert_eq!(parse_user("123"), Some((123, "")));
        // квота адресов: 12 разных, 13-й Allocate — нет, повтор со старого — да
        let mut q = Quota::default();
        let now = std::time::Instant::now();
        for i in 0..ALLOCS_PER_USER {
            assert!(q.allow("u1", SocketAddr::from(([10, 0, 0, 1], 6000 + i as u16)), true, now));
        }
        assert!(!q.allow("u1", "10.0.0.1:7000".parse().unwrap(), true, now));
        assert!(q.allow("u1", "10.0.0.1:6000".parse().unwrap(), true, now));
        assert!(q.allow("u2", "10.0.0.1:7000".parse().unwrap(), true, now), "у другого своя квота");
        // но на один IP — не больше ALLOCS_PER_IP на всех его «пользователей»
        let mut q2 = Quota::default();
        let mut ok = 0;
        for i in 0..40u16 {
            ok += q2.allow(&format!("k{i}"), SocketAddr::from(([10, 9, 9, 9], 8000 + i)), true, now) as usize;
        }
        assert_eq!(ok, ALLOCS_PER_IP);
        // не Allocate с незнакомого адреса — пропускается, но не учитывается
        assert!(q2.allow("k99", "10.9.9.9:9999".parse().unwrap(), false, now));
        assert!(!q2.allow("k99", "10.9.9.9:9999".parse().unwrap(), true, now));
        // закончившийся звонок освобождает место сразу и не оставляет пустых записей
        let mut q3 = Quota::default();
        for i in 0..100u16 {
            let a = SocketAddr::from(([10, 0, 0, 2], 6000 + i));
            assert!(q3.allow("u3", a, true, now), "звонок {i}");
            q3.release("u3", a);
        }
        assert!(q3.0.is_empty());
        // освободилось по времени
        assert!(q.allow("u1", "10.0.0.1:7000".parse().unwrap(), true, now + ALLOC_IDLE + Duration::from_secs(1)));
    }
}
