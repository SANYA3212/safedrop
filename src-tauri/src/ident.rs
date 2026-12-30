//! Один компьютер — один контакт. Адрес контакта (IP в LAN, Radmin, другой
//! VPN, `sd-<ID>` через сервер) — это лишь способ до него достучаться, а кто
//! он — определяет ключ устройства: отпечаток TLS-сертификата, проверенный при
//! рукопожатии (`tls::pin_of`), а у адресов через сервер он и есть ID.
//!
//! Адреса с одним ключом склеиваются в один контакт: первичный `Peer.ip`
//! остаётся ключом контакта и чата, остальные адреса живут в `Peer.ips`.
//! Отправка идёт по тому адресу из `ips`, который сейчас отвечает быстрее
//! (`route`), а входящее с любого адреса попадает в один контакт (`canon`).
//! Подделать склейку нельзя: ключ берётся только из проверенного TLS.

use crate::state::{AppState, CallRecord, ChatMsg, Peer};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Адрес считается живым столько после последнего ответа.
const ALIVE_FOR: Duration = Duration::from_secs(120);

struct Routes {
    /// любой адрес → первичный адрес контакта
    owner: HashMap<String, String>,
    /// первичный адрес → все адреса контакта (первичный первым)
    addrs: HashMap<String, Vec<String>>,
    /// адрес → (пинг, когда ответил)
    alive: HashMap<String, (u64, Instant)>,
    /// адрес → когда контакт сам подключился к нам с него по взаимному TLS
    /// (неудачное исходящее соединение эту отметку не стирает)
    inbound: HashMap<String, Instant>,
}

fn routes() -> &'static Mutex<Routes> {
    static R: std::sync::OnceLock<Mutex<Routes>> = std::sync::OnceLock::new();
    R.get_or_init(|| Mutex::new(Routes { owner: HashMap::new(), addrs: HashMap::new(), alive: HashMap::new(), inbound: HashMap::new() }))
}

/// Все адреса контакта: первичный и остальные, без повторов.
pub fn addrs_of(p: &Peer) -> Vec<String> {
    let mut out = vec![p.ip.clone()];
    for a in &p.ips {
        if !a.is_empty() && !out.contains(a) {
            out.push(a.clone());
        }
    }
    out
}

/// Обновить таблицу адресов (вызывается при каждом сохранении контактов).
pub fn sync(peers: &HashMap<String, Peer>) {
    let Ok(mut r) = routes().lock() else { return };
    r.owner.clear();
    r.addrs.clear();
    for p in peers.values() {
        let list = addrs_of(p);
        for a in &list {
            r.owner.insert(a.clone(), p.ip.clone());
        }
        r.addrs.insert(p.ip.clone(), list);
    }
}

/// Адрес ответил (скан, пинг, удачное соединение).
pub fn note_alive(addr: &str, ping_ms: u64) {
    if let Ok(mut r) = routes().lock() {
        r.alive.insert(addr.to_string(), (ping_ms, Instant::now()));
    }
}

/// Адрес не ответил.
pub fn note_dead(addr: &str) {
    if let Ok(mut r) = routes().lock() {
        r.alive.remove(addr);
    }
}

/// Контакт сам подключился к нам с этого адреса по взаимному TLS: адрес
/// живой, и по нему можно ответить (даже если у нас режим «через сервер»,
/// а у собеседника — прямые соединения).
pub fn note_inbound(addr: &str) {
    if let Ok(mut r) = routes().lock() {
        r.inbound.insert(addr.to_string(), Instant::now());
    }
}

/// Сколько после последнего входящего кадра контакт считается в сети и ему
/// можно отвечать напрямую: три пропущенных сердцебиения (раз в 15 с).
pub const DIRECT_GRACE: Duration = Duration::from_secs(45);

/// Ответить напрямую на входящий можно столько: чтение большого кадра (картинки)
/// само занимает до минуты, а подтверждение уходит уже после него.
pub const REPLY_GRACE: Duration = Duration::from_secs(120);

/// Контакт подключался к нам с этого адреса не дольше `within` назад.
pub fn inbound_within(addr: &str, within: Duration) -> bool {
    inbound_age(addr).is_some_and(|age| age < within)
}

fn inbound_age(addr: &str) -> Option<Duration> {
    routes().lock().ok()?.inbound.get(addr).map(|at| at.elapsed())
}

/// С адресом был живой обмен (он ответил нам или сам подключился) не дольше `within` назад.
pub fn seen_within(addr: &str, within: Duration) -> bool {
    routes().lock().ok().is_some_and(|r| {
        r.alive.get(addr).is_some_and(|(_, at)| at.elapsed() < within)
            || r.inbound.get(addr).is_some_and(|at| at.elapsed() < within)
    })
}

/// Режим «через сервер»: прямой адрес годится для ответа, только если контакт
/// сам недавно пришёл с него и ключ этого адреса запомнен (ответ уйдёт по TLS
/// с проверкой ключа). Телефон работает только через сервер.
pub fn direct_reply_ok(addr: &str) -> bool {
    !cfg!(target_os = "android")
        && inbound_within(addr, REPLY_GRACE)
        && crate::tls::pin_of(addr).is_some_and(|p| p.mutual && !p.fp.is_empty())
}

/// Куда подключаться, чтобы достучаться до контакта с адресом `addr`: его
/// адреса в порядке предпочтения. Сервер на связи — сначала адреса через
/// сервер, за ними прямые (запасной путь: контакт без сервера, сервер его не
/// видит). Кадр от контакта только что пришёл напрямую — отвечаем тем же путём.
/// Сервера нет — только прямые. Внутри: сначала недавно ответившие (по пингу),
/// потом сам `addr`, потом остальные.
pub fn route(addr: &str) -> Vec<String> {
    let relay_mode = crate::relay::active();
    let (all, alive) = {
        let Ok(r) = routes().lock() else { return vec![addr.to_string()] };
        let all = r
            .owner
            .get(addr)
            .and_then(|o| r.addrs.get(o))
            .cloned()
            .unwrap_or_else(|| vec![addr.to_string()]);
        let alive: HashMap<String, u64> = all
            .iter()
            .filter_map(|a| r.alive.get(a).filter(|(_, at)| at.elapsed() < ALIVE_FOR).map(|(p, _)| (a.clone(), *p)))
            .collect();
        (all, alive)
    };
    let all = same_key_only(addr, &all, key_of);
    // прямые адреса, на которые можно ответить: адрес → секунд с его входящего
    let reply_ok: HashMap<String, u64> = if relay_mode {
        all.iter()
            .filter(|a| !crate::relay::is_relay(a) && direct_reply_ok(a))
            .filter_map(|a| inbound_age(a).map(|age| (a.clone(), age.as_secs())))
            .collect()
    } else {
        HashMap::new()
    };
    order(addr, &all, relay_mode, |a| alive.get(a).copied(), |a| reply_ok.get(a).copied())
}

/// Запасные адреса — только с тем же запомненным ключом, что у контакта:
/// адрес без ключа (ключ забыли, сбросили) не получает право говорить от
/// имени контакта, и соединение с ним не обойдёт проверку ключа.
/// Сам `addr` остаётся всегда — это прежнее поведение для него.
fn same_key_only(addr: &str, all: &[String], key: impl Fn(&str) -> Option<String>) -> Vec<String> {
    let Some(fp) = key(addr).or_else(|| all.iter().find_map(|a| key(a))) else {
        return vec![addr.to_string()];
    };
    all.iter()
        .filter(|a| *a == addr || key(a).as_deref() == Some(fp.as_str()))
        .cloned()
        .collect()
}

/// Ключ, который устройство за адресом само предъявило нам при входящем
/// соединении (взаимный TLS), или ID адреса через сервер. Только такой
/// ключ даёт право считать входящее с адреса — контактом.
pub fn verified_key(addr: &str) -> Option<String> {
    if let Some(id) = crate::relay::id_of(addr) {
        return Some(id.to_string());
    }
    crate::tls::pin_of(addr).filter(|p| p.mutual && !p.fp.is_empty()).map(|p| p.fp)
}

fn order(addr: &str, all: &[String], relay_mode: bool, alive: impl Fn(&str) -> Option<u64>, reply_age: impl Fn(&str) -> Option<u64>) -> Vec<String> {
    let usable: Vec<&String> = all.iter().filter(|a| crate::relay::is_relay(a) == relay_mode).collect();
    let mut out: Vec<String> = Vec::new();
    if !usable.is_empty() {
        let mut live: Vec<(u64, &String)> = usable.iter().filter_map(|a| alive(a).map(|p| (p, *a))).collect();
        live.sort_by_key(|(p, _)| *p);
        out = live.into_iter().map(|(_, a)| a.clone()).collect();
        if usable.iter().any(|a| *a == addr) && !out.iter().any(|a| a == addr) {
            out.push(addr.to_string());
        }
        for a in usable {
            if !out.contains(a) {
                out.push(a.clone());
            }
        }
    }
    if relay_mode && !cfg!(target_os = "android") {
        // прямые адреса, с которых контакт сам к нам пришёл: только что (до 10 с) —
        // первыми (ответ тому же устройству, тем же путём), иначе — запасным путём
        let mut direct: Vec<(u64, &String)> = all.iter()
            .filter(|a| !crate::relay::is_relay(a))
            .filter_map(|a| reply_age(a).map(|age| (age, a)))
            .collect();
        direct.sort_by_key(|(age, _)| *age);
        let fresh: Vec<String> = direct.iter().filter(|(age, _)| *age < 10).map(|(_, a)| (*a).clone()).collect();
        out.retain(|a| !fresh.contains(a));
        let mut front = fresh;
        front.extend(out);
        out = front;
        for (_, a) in direct {
            if !out.contains(a) {
                out.push(a.clone());
            }
        }
        // остальные прямые адреса: сначала живые (по пингу), потом сам addr, потом прочие
        let mut rest: Vec<(u64, &String)> = all.iter()
            .filter(|a| !crate::relay::is_relay(a) && !out.contains(a))
            .map(|a| (alive(a).unwrap_or(u64::MAX), a))
            .collect();
        rest.sort_by_key(|(p, a)| (*p, *a != addr));
        for (_, a) in rest {
            out.push(a.clone());
        }
    }
    if out.is_empty() {
        // нет адреса для этого режима: пусть соединение само скажет почему
        return vec![addr.to_string()];
    }
    out
}

/// Ключ устройства за адресом, если он известен и проверен.
pub fn key_of(addr: &str) -> Option<String> {
    if let Some(id) = crate::relay::id_of(addr) {
        return Some(id.to_string());
    }
    crate::tls::pin_of(addr).map(|p| p.fp).filter(|fp| !fp.is_empty())
}

/// Аккаунт (ID на сервере, он же ключ) контакта по любому его адресу: контакт
/// бывает записан по прямому адресу (Radmin, LAN), а устройств у него несколько.
pub fn account_of(addr: &str) -> Option<String> {
    key_of(addr).or_else(|| {
        let r = routes().lock().ok()?;
        let all = r.owner.get(addr).and_then(|o| r.addrs.get(o))?;
        all.iter().find_map(|a| crate::relay::id_of(a)).map(str::to_string)
    })
}

/// Ключ контакта: по любому из его адресов.
fn key_of_peer(p: &Peer, key: &impl Fn(&str) -> Option<String>) -> Option<String> {
    addrs_of(p).iter().find_map(|a| key(a))
}

/// Чей это адрес: первичный адрес контакта, у которого этот адрес уже есть
/// или у которого тот же ключ устройства.
fn owner_in(peers: &HashMap<String, Peer>, addr: &str, key: &impl Fn(&str) -> Option<String>) -> Option<String> {
    if peers.contains_key(addr) {
        return Some(addr.to_string());
    }
    if let Some(p) = peers.values().find(|p| p.ips.iter().any(|a| a == addr)) {
        return Some(p.ip.clone());
    }
    let fp = key(addr)?;
    let mut owners: Vec<&Peer> = peers.values().filter(|p| key_of_peer(p, key).as_deref() == Some(fp.as_str())).collect();
    owners.sort_by(|a, b| a.ip.cmp(&b.ip));
    owners.first().map(|p| p.ip.clone())
}

/// Первичный адрес контакта для входящего с `addr`. Чужой адрес считается
/// контактом только по ключу, который устройство на нём само предъявило
/// (`verified_key`): одного членства в списке адресов мало — иначе кто-то
/// без ключа на старом адресе получил бы доверие контакта. Новый адрес с
/// ключом известного контакта сразу приклеивается к нему.
pub async fn canon(state: &AppState, addr: &str) -> String {
    let mut g = state.peers.lock().await;
    if g.contains_key(addr) {
        return addr.to_string();
    }
    let Some(fp) = verified_key(addr) else { return addr.to_string() };
    let mut owners: Vec<String> = g
        .values()
        .filter(|p| key_of_peer(p, &key_of).as_deref() == Some(fp.as_str()))
        .map(|p| p.ip.clone())
        .collect();
    owners.sort();
    let Some(owner) = owners.into_iter().next() else { return addr.to_string() };
    let added = match g.get_mut(&owner) {
        Some(p) if !p.ips.iter().any(|a| a == addr) => {
            if !p.ips.contains(&p.ip) {
                p.ips.insert(0, p.ip.clone());
            }
            p.ips.push(addr.to_string());
            true
        }
        _ => false,
    };
    drop(g);
    if added {
        crate::settings::persist_peers(state);
    }
    owner
}

/// Чей это адрес — для своих исходящих (мы сами подключились и проверили
/// ключ): ничего не приклеивает и прав входящим не даёт.
pub async fn owner(state: &AppState, addr: &str) -> String {
    let g = state.peers.lock().await;
    owner_in(&g, addr, &key_of).unwrap_or_else(|| addr.to_string())
}

/// Найти контакт для адреса и приклеить адрес к нему (для мест, которые уже
/// держат блокировку контактов: скан, список устройств сервера).
pub fn attach(peers: &mut HashMap<String, Peer>, addr: &str) -> Option<String> {
    let owner = owner_in(peers, addr, &key_of)?;
    if let Some(p) = peers.get_mut(&owner) {
        if !p.ips.contains(&p.ip) {
            p.ips.insert(0, p.ip.clone());
        }
        if !p.ips.iter().any(|a| a == addr) {
            p.ips.push(addr.to_string());
        }
    }
    Some(owner)
}

/// Говорит ли адрес от имени контакта. У контакта известен ключ, а у адреса его
/// нет или он другой — сообщения туда не пойдут (`same_key_only`), значит, и
/// «в сети» по такому адресу показывать нельзя.
pub fn speaks_for(p: &Peer, addr: &str) -> bool {
    p.ip == addr || key_of_peer(p, &key_of).is_none_or(|k| key_of(addr).as_deref() == Some(k.as_str()))
}

/// Живые адреса, у которых ключ ещё не запомнен, но при проверке они показали
/// ключ контакта: запомнить (новый прямой адрес друга, известного через сервер).
/// Адрес, по которому теперь отвечает другое устройство, у контакта убирается.
pub fn adopt_live(peers: &mut HashMap<String, Peer>, live: &[(String, u64)]) {
    let keys: HashSet<String> = peers.values().filter_map(|p| key_of_peer(p, &key_of)).collect();
    for (addr, _) in live {
        if crate::tls::pin_of(addr).is_none() {
            if let Some(fp) = crate::tls::seen_key(addr).filter(|fp| keys.contains(fp)) {
                crate::tls::adopt(addr, &fp);
            }
        }
        let Some(now) = key_of(addr).or_else(|| crate::tls::seen_key(addr)) else { continue };
        drop_foreign(peers, addr, &now, &key_of);
    }
}

fn drop_foreign(peers: &mut HashMap<String, Peer>, addr: &str, now: &str, key: &impl Fn(&str) -> Option<String>) {
    for p in peers.values_mut().filter(|p| p.ip != addr && p.ips.iter().any(|a| a == addr)) {
        // ключ контакта — по остальным его адресам
        let own = addrs_of(p).iter().filter(|a| *a != addr).find_map(|a| key(a));
        if own.is_some_and(|k| k != now) {
            p.ips.retain(|a| a != addr);
        }
    }
}

// ---------- обмен прямыми адресами ----------

/// Сколько прямых адресов рассказываем и слушаем.
const MAX_DIRECT: usize = 8;
/// Сколько всего адресов помним у контакта.
const MAX_ADDRS: usize = 16;

/// Мои прямые адреса (LAN, Radmin) для контакта: узнав их через сервер, он
/// дозовётся и без сервера. Уходят только по зашифрованному соединению.
pub fn my_direct() -> Vec<String> {
    if cfg!(target_os = "android") {
        return Vec::new();
    }
    #[cfg(feature = "rig")]
    if let Ok(s) = std::env::var("SAFEDROP_DIRECT") {
        return s.split(',').filter(|a| !a.is_empty()).map(str::to_string).collect();
    }
    let mut out: Vec<String> = crate::discovery::my_adapters().into_iter().filter(|a| a.up).map(|a| a.ip).collect();
    out.sort_by_key(|a| !a.starts_with("26.")); // Radmin — первым
    out.dedup();
    out.truncate(MAX_DIRECT);
    out
}

/// Какие из присланных адресов вообще стоит проверять: домашние и рабочие сети
/// и те, что лежат в одной сети с нашими адаптерами (Radmin). Любой адрес
/// интернета контакт нам подсунуть не может.
fn worth_probing(addrs: &[String], ads: &[crate::discovery::AdapterInfo]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for a in addrs.iter().take(MAX_DIRECT) {
        let Ok(v4) = a.parse::<std::net::Ipv4Addr>() else { continue };
        if cfg!(feature = "rig") && v4.is_loopback() {
            out.push(v4.to_string());
            continue;
        }
        if v4.is_loopback() || v4.is_multicast() || v4.is_link_local() || v4.is_unspecified() || v4.is_broadcast() {
            continue;
        }
        let near = ads.iter().filter(|x| x.up).any(|x| {
            let Ok(my) = x.ip.parse::<std::net::Ipv4Addr>() else { return false };
            let mask = u32::MAX.checked_shl(32 - u32::from(x.prefix.clamp(1, 32))).unwrap_or(0);
            my != v4 && u32::from(my) & mask == u32::from(v4) & mask
        });
        let mine = ads.iter().any(|x| x.ip == *a);
        let s = v4.to_string();
        if !mine && (near || v4.is_private()) && !out.contains(&s) {
            out.push(s);
        }
    }
    out
}

/// Пора ли снова проверять адрес, который не подошёл: раз в 10 минут или
/// сразу после смены своей сети.
fn probe_due(addr: &str, fp: &str, sig: &str) -> bool {
    static TRIED: Mutex<Option<(String, HashMap<String, Instant>)>> = Mutex::new(None);
    let Ok(mut g) = TRIED.lock() else { return false };
    if g.as_ref().is_none_or(|(s, _)| s != sig) {
        *g = Some((sig.to_string(), HashMap::new()));
    }
    let Some((_, m)) = g.as_mut() else { return false };
    m.retain(|_, at| at.elapsed() < Duration::from_secs(600));
    let k = format!("{addr}|{fp}");
    if m.contains_key(&k) {
        return false;
    }
    m.insert(k, Instant::now());
    true
}

/// Контакт с ключом `fp` (проверен TLS) сообщил свои прямые адреса. Верим не
/// словам, а ключу: адрес приклеивается, только если на нём отвечает
/// устройство с тем же ключом.
pub async fn learn(app: &tauri::AppHandle, fp: String, addrs: Vec<String>) {
    use tauri::{Emitter, Manager};
    if cfg!(target_os = "android") || addrs.is_empty() {
        return;
    }
    let ads = crate::discovery::my_adapters();
    let sig = crate::discovery::adapter_signature(&ads);
    let state = app.state::<AppState>();
    let port = state.settings.lock().await.sig_port;
    let mut good = Vec::new();
    for a in worth_probing(&addrs, &ads) {
        let known = crate::tls::pin_of(&a).is_some();
        if (known || probe_due(&a, &fp, &sig)) && crate::tls::confirm(&a, port, &fp).await {
            good.push(a);
        }
    }
    let changed = {
        let mut g = state.peers.lock().await;
        let mut changed = false;
        for a in good {
            drop_foreign(&mut g, &a, &fp, &key_of);
            changed |= add_direct(&mut g, &fp, &a, &key_of, |x| seen_within(x, ALIVE_FOR));
        }
        changed
    };
    if changed {
        crate::settings::persist_peers(&state);
        let peers: Vec<Peer> = state.peers.lock().await.values().cloned().collect();
        let _ = app.emit("safedrop-peers", peers);
    }
    merge_now(app).await;
}

/// Приклеить проверенный прямой адрес к контакту с этим ключом. Если адрес уже
/// записан отдельным контактом, их склеит `merge_now`.
fn add_direct(peers: &mut HashMap<String, Peer>, fp: &str, addr: &str, key: &impl Fn(&str) -> Option<String>, alive: impl Fn(&str) -> bool) -> bool {
    if peers.contains_key(addr) {
        return false;
    }
    let Some(p) = peers.values_mut().find(|p| !p.hidden && key_of_peer(p, key).as_deref() == Some(fp)) else { return false };
    if p.ips.iter().any(|a| a == addr) {
        return false;
    }
    if !p.ips.contains(&p.ip) {
        p.ips.insert(0, p.ip.clone());
    }
    if p.ips.len() >= MAX_ADDRS {
        // место занимают старые адреса прежних сетей — убрать самый старый неживой
        let main = p.ip.clone();
        let Some(i) = p.ips.iter().position(|a| *a != main && !crate::relay::is_relay(a) && !alive(a)) else { return false };
        p.ips.remove(i);
    }
    p.ips.push(addr.to_string());
    true
}

/// Склеить контакты с одним ключом устройства. Возвращает пары
/// «бывший первичный адрес → первичный адрес контакта, в который он вошёл».
/// `weight` — сколько у адреса сообщений: первичным становится контакт со
/// звёздочкой, а среди равных — с самым большим чатом (меньше переносить).
pub fn merge_peers(
    peers: &mut HashMap<String, Peer>,
    key: impl Fn(&str) -> Option<String>,
    weight: impl Fn(&str) -> usize,
) -> Vec<(String, String)> {
    let mut by_key: HashMap<String, Vec<String>> = HashMap::new();
    for p in peers.values() {
        if let Some(fp) = key_of_peer(p, &key) {
            by_key.entry(fp).or_default().push(p.ip.clone());
        }
    }
    let mut moved = Vec::new();
    let mut groups: Vec<Vec<String>> = by_key.into_values().filter(|v| v.len() > 1).collect();
    groups.sort();
    for mut ips in groups {
        ips.sort_by(|a, b| {
            let (pa, pb) = (&peers[a], &peers[b]);
            pb.trusted
                .cmp(&pa.trusted)
                .then_with(|| weight(b).cmp(&weight(a)))
                .then_with(|| crate::relay::is_relay(a).cmp(&crate::relay::is_relay(b)))
                .then_with(|| a.cmp(b))
        });
        let primary = ips[0].clone();
        for other in ips.into_iter().skip(1) {
            let Some(o) = peers.remove(&other) else { continue };
            if let Some(p) = peers.get_mut(&primary) {
                absorb(p, o);
                moved.push((other, primary.clone()));
            }
        }
    }
    moved
}

/// Свои устройства, записанные как контакты прошлыми версиями: телефон с тем
/// же аккаунтом в каждой новой сети появлялся отдельным контактом. Ключа у
/// таких записей нет (свой ключ не запоминается), ник — свой. Живые найдёт
/// проверка ключа при скане, а здесь убираются те, чей адрес уже не отвечает.
/// Доверенных, названных вручную и тех, с кем есть переписка, не трогаем.
pub fn drop_own_copies(
    peers: &mut HashMap<String, Peer>,
    my_nick: &str,
    key: impl Fn(&str) -> Option<String>,
    weight: impl Fn(&str) -> usize,
) -> usize {
    let nick = my_nick.trim();
    if nick.is_empty() {
        return 0;
    }
    let before = peers.len();
    peers.retain(|_, p| {
        p.nickname.trim() != nick || p.trusted || !p.alias().is_empty()
            || key_of_peer(p, &key).is_some() || addrs_of(p).iter().any(|a| weight(a) > 0)
    });
    before - peers.len()
}

/// По этому адресу отвечает своё же устройство: убрать адрес из контактов
/// (и сам контакт, если это его главный адрес).
pub fn drop_own_addr(peers: &mut HashMap<String, Peer>, addr: &str) {
    let Some(owner) = peers.values().find(|p| addrs_of(p).iter().any(|a| a == addr)).map(|p| p.ip.clone()) else { return };
    if owner == addr {
        peers.remove(&owner);
    } else if let Some(p) = peers.get_mut(&owner) {
        p.ips.retain(|a| a != addr);
    }
}

/// Удалённый контакт сам написал, позвонил или прислал файл — вернуть его в список.
pub async fn unhide(app: &tauri::AppHandle, ip: &str) {
    use tauri::{Emitter, Manager};
    let state = app.state::<AppState>();
    let peers: Vec<Peer> = {
        let mut g = state.peers.lock().await;
        match g.get_mut(ip) {
            Some(p) if p.hidden => p.hidden = false,
            _ => return,
        }
        g.values().cloned().collect()
    };
    crate::settings::persist_peers(&state);
    let _ = app.emit("safedrop-peers", peers);
}

/// Влить контакт `o` в `p` (это одно устройство).
fn absorb(p: &mut Peer, o: Peer) {
    let mut all = addrs_of(p);
    for a in addrs_of(&o) {
        if !all.contains(&a) {
            all.push(a);
        }
    }
    p.ips = all;
    // своё имя для контакта: если у первичного его не было (имя = адрес)
    let named = |x: &Peer| !x.name.is_empty() && x.name != x.ip;
    if !named(p) && named(&o) && o.name != p.device {
        p.name = o.name.clone();
    }
    if p.device.is_empty() {
        p.device = o.device.clone();
    }
    if p.custom_avatar.is_empty() {
        p.custom_avatar = o.custom_avatar.clone();
    }
    // профиль — от того, кто сейчас в сети (он свежее)
    if (o.online && !p.online) || p.nickname.is_empty() {
        if !o.nickname.is_empty() {
            p.nickname = o.nickname.clone();
            p.avatar = o.avatar.clone();
            p.phash = o.phash.clone();
        }
        if !o.version.is_empty() {
            p.version = o.version.clone();
        }
        if o.online {
            p.state = o.state.clone();
            p.detail = o.detail.clone();
            p.activity = o.activity.clone();
        }
    }
    p.hidden &= o.hidden;
    p.trusted |= o.trusted;
    p.supports_file_confirm |= o.supports_file_confirm;
    p.supports_chat_ack |= o.supports_chat_ack;
    p.supports_watch |= o.supports_watch;
    if o.online {
        p.ping_ms = match (p.online, p.ping_ms, o.ping_ms) {
            (true, Some(a), Some(b)) => Some(a.min(b)),
            (true, a, b) => a.or(b),
            (false, _, b) => b,
        };
        p.online = true;
    }
    if o.last_seen > p.last_seen {
        p.last_seen = o.last_seen;
    }
}

/// Перенести чаты склеенных адресов в чат контакта.
pub fn merge_chats(chats: &mut HashMap<String, Vec<ChatMsg>>, moved: &[(String, String)]) -> bool {
    let mut changed = false;
    for (from, to) in moved {
        let Some(mut rows) = chats.remove(from) else { continue };
        changed = true;
        for m in rows.iter_mut() {
            m.peer = to.clone();
        }
        let dst = chats.entry(to.clone()).or_default();
        let mut seen: HashSet<String> = dst.iter().map(|m| m.id.clone()).collect();
        dst.extend(rows.into_iter().filter(|m| seen.insert(m.id.clone())));
        dst.sort_by(|a, b| a.sent_at.cmp(&b.sent_at).then_with(|| a.id.cmp(&b.id)));
    }
    changed
}

/// История звонков: адреса склеенных контактов → адрес контакта.
pub fn merge_calls(calls: &mut [CallRecord], moved: &[(String, String)]) -> bool {
    let map: HashMap<&str, &str> = moved.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
    let mut changed = false;
    for c in calls.iter_mut() {
        if let Some(to) = map.get(c.peer.as_str()) {
            c.peer = to.to_string();
            changed = true;
        }
        for p in c.participants.iter_mut() {
            if let Some(to) = map.get(p.as_str()) {
                *p = to.to_string();
                changed = true;
            }
        }
    }
    changed
}

/// Перед первой склейкой — копии файлов как были (на случай отката).
fn backup(state: &AppState, chats: &HashMap<String, Vec<ChatMsg>>) {
    // история теперь в chats/ и media/: копия — одним файлом в старом формате
    crate::chatstore::backup_legacy_format(&state.app_dir, chats);
    for path in [state.peers_path(), state.call_history_path()] {
        let Some(name) = path.file_stem().and_then(|s| s.to_str()).map(|s| s.to_string()) else { continue };
        let copy = path.with_file_name(format!("{name}.before-merge.json"));
        if path.exists() && !copy.exists() {
            let _ = std::fs::copy(&path, &copy);
        }
    }
}

fn chat_weight(chats: &HashMap<String, Vec<ChatMsg>>) -> impl Fn(&str) -> usize + '_ {
    move |ip| chats.get(ip).map_or(0, |v| v.len())
}

fn save_calls(state: &AppState, calls: &[CallRecord]) {
    if let Ok(data) = serde_json::to_vec_pretty(calls) {
        let _ = crate::settings::write_atomic(&state.call_history_path(), data);
    }
}

/// При запуске (до окна): склеить накопившиеся дубли.
pub fn merge_at_start(state: &AppState) {
    let (Ok(mut peers), Ok(mut chats), Ok(mut calls)) =
        (state.peers.try_lock(), state.chats.try_lock(), state.call_history.try_lock())
    else {
        return;
    };
    let nick = state.settings.try_lock().map(|s| s.profile.nickname.clone()).unwrap_or_default();
    let own = drop_own_copies(&mut peers, &nick, key_of, chat_weight(&chats));
    let moved = merge_peers(&mut peers, key_of, chat_weight(&chats));
    sync(&peers);
    if moved.is_empty() {
        drop((peers, chats, calls));
        if own > 0 {
            crate::settings::persist_peers(state);
        }
        return;
    }
    backup(state, &chats);
    merge_chats(&mut chats, &moved);
    if merge_calls(&mut calls, &moved) {
        save_calls(state, &calls);
    }
    drop((peers, chats, calls));
    crate::settings::persist_peers(state);
    crate::settings::save_chats_now(state);
    eprintln!("SafeDrop: склеены контакты одного устройства: {moved:?}");
}

/// Во время работы (после скана, знакомства): склеить новые дубли и сказать
/// интерфейсу, какой чат куда переехал.
pub async fn merge_now(app: &tauri::AppHandle) {
    use tauri::{Emitter, Manager};
    let state = app.state::<AppState>();
    let moved = {
        let mut peers = state.peers.lock().await;
        let chats = state.chats.lock().await;
        merge_peers(&mut peers, key_of, chat_weight(&chats))
    };
    if moved.is_empty() {
        return;
    }
    {
        let chats = state.chats.lock().await;
        backup(&state, &chats);
    }
    if merge_chats(&mut *state.chats.lock().await, &moved) {
        crate::settings::save_chats_soon(&state);
    }
    {
        let mut calls = state.call_history.lock().await;
        if merge_calls(&mut calls, &moved) {
            save_calls(&state, &calls);
        }
    }
    crate::settings::persist_peers(&state);
    let map: HashMap<&str, &str> = moved.iter().map(|(a, b)| (a.as_str(), b.as_str())).collect();
    let _ = app.emit("safedrop-contacts-merged", map);
    let peers: Vec<Peer> = state.peers.lock().await.values().cloned().collect();
    let _ = app.emit("safedrop-peers", peers);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn peer(ip: &str) -> Peer {
        Peer {
            ip: ip.into(), name: ip.into(), device: String::new(), nickname: String::new(), avatar: String::new(),
            custom_avatar: String::new(), trusted: false, supports_file_confirm: false,
            supports_chat_ack: false, supports_watch: false, version: String::new(), online: false,
            ping_ms: None, last_seen: None, phash: String::new(), state: "idle".into(),
            detail: String::new(), activity: Default::default(), ips: vec![ip.into()], hidden: false,
        }
    }

    fn msg(id: &str, peer: &str, at: i64) -> ChatMsg {
        serde_json::from_value(serde_json::json!({
            "id": id, "peer": peer, "from_me": false, "from_nick": "", "text": id, "ts": "", "sent_at": at
        }))
        .unwrap()
    }

    const K: &str = "aaaa";

    #[test]
    fn direct_address_joins_the_server_contact_with_the_same_key() {
        let key = |a: &str| match a { "sd-1" | "10.0.0.5" => Some(K.to_string()), "sd-2" => Some("bbbb".into()), _ => None };
        let mut peers: HashMap<String, Peer> = ["sd-1", "sd-2"].iter().map(|a| (a.to_string(), peer(a))).collect();
        assert!(add_direct(&mut peers, K, "10.0.0.5", &key, |_| false));
        assert!(!add_direct(&mut peers, K, "10.0.0.5", &key, |_| false)); // второй раз — ничего
        assert_eq!(peers["sd-1"].ips, vec!["sd-1", "10.0.0.5"]);
        assert_eq!(peers["sd-2"].ips, vec!["sd-2"]);
        // удалённому контакту адреса не добавляются, незнакомому ключу — тоже
        peers.get_mut("sd-2").unwrap().hidden = true;
        assert!(!add_direct(&mut peers, "bbbb", "10.0.0.6", &key, |_| false));
        assert!(!add_direct(&mut peers, "cccc", "10.0.0.7", &key, |_| false));
        // список не растёт без конца: уходит старый неживой, главный и живой остаются
        for i in 0..40 { add_direct(&mut peers, K, &format!("10.0.1.{i}"), &key, |a| a == "10.0.0.5"); }
        let ips = &peers["sd-1"].ips;
        assert_eq!(ips.len(), MAX_ADDRS);
        assert!(ips.contains(&"sd-1".to_string()) && ips.contains(&"10.0.0.5".to_string()) && ips.contains(&"10.0.1.39".to_string()));
    }

    #[test]
    fn address_taken_by_another_device_leaves_the_contact() {
        let key = |a: &str| match a { "sd-1" => Some(K.to_string()), "10.0.0.5" => Some("bbbb".into()), _ => None };
        let mut p = peer("sd-1");
        p.ips.push("10.0.0.5".into());
        let mut peers = HashMap::from([("sd-1".to_string(), p)]);
        drop_foreign(&mut peers, "10.0.0.5", K, &key); // тот же ключ — адрес остаётся
        assert_eq!(peers["sd-1"].ips.len(), 2);
        drop_foreign(&mut peers, "10.0.0.5", "bbbb", &key);
        assert_eq!(peers["sd-1"].ips, vec!["sd-1"]);
    }

    #[test]
    fn advertised_addresses_are_filtered() {
        let ad = |ip: &str, prefix| crate::discovery::AdapterInfo { name: "x".into(), ip: ip.into(), prefix, up: true };
        let ads = [ad("26.1.2.3", 8), ad("192.168.1.17", 24)];
        let list: Vec<String> = ["26.9.9.9", "192.168.1.17", "8.8.8.8", "127.0.0.1", "10.4.4.4", "sd-1", "10.4.4.4"].iter().map(|s| s.to_string()).collect();
        assert_eq!(worth_probing(&list, &ads), vec!["26.9.9.9", "10.4.4.4"]);
        assert!(worth_probing(&["26.9.9.9".to_string()], &ads[1..]).is_empty()); // Radmin у нас нет — и не проверяем
    }

    #[test]
    fn own_copies_are_dropped_and_real_contacts_stay() {
        let mut peers = HashMap::new();
        let mut add = |ip: &str, nick: &str, f: &dyn Fn(&mut Peer)| {
            let mut p = peer(ip);
            p.nickname = nick.into();
            f(&mut p);
            peers.insert(ip.to_string(), p);
        };
        add("192.168.1.7", "Анна", &|_| {});
        add("192.168.43.2", "Анна ", &|_| {});
        add("10.0.0.1", "Боря", &|_| {});
        add("10.0.0.2", "Анна", &|p| p.trusted = true); // тёзка, которому доверяют
        add("10.0.0.3", "Анна", &|p| p.name = "Анна с работы".into());
        add("10.0.0.4", "Анна", &|_| {}); // есть чужой ключ
        add("10.0.0.5", "Анна", &|_| {}); // есть переписка
        let key = |a: &str| (a == "10.0.0.4").then(|| K.to_string());
        let weight = |a: &str| usize::from(a == "10.0.0.5");
        assert_eq!(drop_own_copies(&mut peers, "", key, weight), 0);
        assert_eq!(drop_own_copies(&mut peers, "Анна", key, weight), 2);
        let mut left: Vec<&str> = peers.keys().map(|s| s.as_str()).collect();
        left.sort();
        assert_eq!(left, ["10.0.0.1", "10.0.0.2", "10.0.0.3", "10.0.0.4", "10.0.0.5"]);
    }

    #[test]
    fn own_address_leaves_a_contact_with_other_addresses() {
        let mut peers = HashMap::new();
        let mut p = peer("10.0.0.1");
        p.ips.push("192.168.1.7".into());
        peers.insert(p.ip.clone(), p);
        peers.insert("192.168.1.8".into(), peer("192.168.1.8"));
        drop_own_addr(&mut peers, "192.168.1.7");
        drop_own_addr(&mut peers, "192.168.1.8");
        assert_eq!(peers.len(), 1);
        assert_eq!(addrs_of(&peers["10.0.0.1"]), ["10.0.0.1"]);
    }

    #[test]
    fn removed_contact_stays_hidden_when_its_address_answers() {
        let mut peers = HashMap::new();
        let mut p = peer("10.0.0.1");
        p.trusted = true;
        p.name = "Боря".into();
        p.hide();
        assert!(!p.trusted && p.alias().is_empty());
        peers.insert(p.ip.clone(), p);
        assert_eq!(attach(&mut peers, "10.0.0.1").as_deref(), Some("10.0.0.1"));
        assert!(peers["10.0.0.1"].hidden);
        // старый файл контактов без этого поля читается как раньше
        let old: Peer = serde_json::from_str(r#"{"ip":"10.0.0.2"}"#).unwrap();
        assert!(!old.hidden);
        // скрытый и видимый контакты с одним ключом — видимый
        peers.insert("10.0.0.2".into(), peer("10.0.0.2"));
        merge_peers(&mut peers, |_| Some(K.to_string()), |_| 0);
        assert_eq!(peers.len(), 1);
        assert!(!peers.values().next().unwrap().hidden);
    }

    fn keys(addr: &str) -> Option<String> {
        match addr {
            "10.0.0.1" | "26.0.0.1" => Some(K.into()),
            a if a == format!("sd-{}", "b".repeat(64)) => Some("b".repeat(64)),
            _ => None,
        }
    }

    #[test]
    fn my_name_wins_over_nickname_and_device() {
        let mut p = peer("10.0.0.1");
        assert_eq!(p.display_name(), "10.0.0.1");
        p.learn_device("DESKTOP-1", "Hazyy");
        assert_eq!(p.display_name(), "DESKTOP-1");
        p.nickname = "Hazyy".into();
        assert_eq!((p.alias(), p.display_name().as_str()), ("", "Hazyy"));
        p.rename("  Лёша\n ");
        p.learn_device("DESKTOP-2", "Hazyy2");
        assert_eq!(p.display_name(), "Лёша");
        // стёр своё имя — снова ник друга, и новый hello его не подменяет
        p.rename(" ");
        p.learn_device("DESKTOP-2", "Hazyy");
        assert_eq!((p.name.as_str(), p.display_name().as_str()), ("10.0.0.1", "Hazyy"));
        // своё имя может совпасть с именем компьютера: это не запись старой версии
        p.rename("DESKTOP-2");
        p.learn_device("DESKTOP-2", "Hazyy");
        assert_eq!(p.alias(), "DESKTOP-2");
    }

    #[test]
    fn old_version_wrote_device_into_name() {
        let old = |name: &str| {
            let mut p = peer("10.0.0.1");
            p.name = name.into();
            p.nickname = "Hazyy".into();
            p.learn_device("ASUSROG", "Hazyy New");
            p.alias().to_string()
        };
        assert_eq!(old("ASUSROG"), "");
        assert_eq!(old("Hazyy"), "");
        assert_eq!(old("Друг"), "Друг");
    }

    #[test]
    fn same_key_becomes_one_contact_with_one_chat() {
        let mut peers: HashMap<String, Peer> = HashMap::new();
        let mut a = peer("10.0.0.1");
        a.name = "Друг".into();
        let mut b = peer("26.0.0.1");
        b.trusted = true;
        b.online = true;
        b.ping_ms = Some(30);
        b.nickname = "Hazyy".into();
        peers.insert(a.ip.clone(), a);
        peers.insert(b.ip.clone(), b);
        peers.insert("10.0.0.9".into(), peer("10.0.0.9")); // без ключа — не трогаем

        let mut chats: HashMap<String, Vec<ChatMsg>> = HashMap::new();
        chats.insert("10.0.0.1".into(), vec![msg("m1", "10.0.0.1", 1), msg("m3", "10.0.0.1", 3)]);
        chats.insert("26.0.0.1".into(), vec![msg("m2", "26.0.0.1", 2), msg("m3", "26.0.0.1", 3)]);

        let moved = merge_peers(&mut peers, keys, |ip| chats.get(ip).map_or(0, |v| v.len()));
        // первичный — со звёздочкой, хоть чат у них одинаковый
        assert_eq!(moved, vec![("10.0.0.1".to_string(), "26.0.0.1".to_string())]);
        assert_eq!(peers.len(), 2);
        let p = &peers["26.0.0.1"];
        assert_eq!(p.ips, vec!["26.0.0.1".to_string(), "10.0.0.1".to_string()]);
        assert_eq!(p.name, "Друг");
        assert!(p.trusted && p.online);
        assert_eq!(p.nickname, "Hazyy");

        assert!(merge_chats(&mut chats, &moved));
        assert_eq!(chats.len(), 1);
        let ids: Vec<&str> = chats["26.0.0.1"].iter().map(|m| m.id.as_str()).collect();
        assert_eq!(ids, vec!["m1", "m2", "m3"]);
        assert!(chats["26.0.0.1"].iter().all(|m| m.peer == "26.0.0.1"));

        // повторная склейка ничего не меняет
        assert!(merge_peers(&mut peers, keys, |_| 0).is_empty());
    }

    #[test]
    fn biggest_chat_wins_and_calls_follow() {
        let mut peers: HashMap<String, Peer> = HashMap::new();
        for ip in ["10.0.0.1", "26.0.0.1"] {
            peers.insert(ip.into(), peer(ip));
        }
        let moved = merge_peers(&mut peers, keys, |ip| if ip == "10.0.0.1" { 5 } else { 1 });
        assert_eq!(moved, vec![("26.0.0.1".to_string(), "10.0.0.1".to_string())]);
        let mut calls: Vec<CallRecord> = vec![serde_json::from_value(serde_json::json!({
            "id": "c", "startedAt": 0, "durationSecs": 0, "direction": "incoming", "status": "completed",
            "peer": "26.0.0.1", "participants": ["26.0.0.1", "10.0.0.7"]
        }))
        .unwrap()];
        assert!(merge_calls(&mut calls, &moved));
        assert_eq!(calls[0].peer, "10.0.0.1");
        assert_eq!(calls[0].participants, vec!["10.0.0.1".to_string(), "10.0.0.7".to_string()]);
    }

    #[test]
    fn relay_address_joins_by_its_id() {
        let relay = format!("sd-{}", "b".repeat(64));
        let mut peers: HashMap<String, Peer> = HashMap::new();
        peers.insert("192.168.1.5".into(), peer("192.168.1.5"));
        peers.insert(relay.clone(), peer(&relay));
        let key = |a: &str| if a == "192.168.1.5" { Some("b".repeat(64)) } else { keys(a) };
        let moved = merge_peers(&mut peers, key, |_| 0);
        // при равенстве первичным остаётся прямой адрес
        assert_eq!(moved, vec![(relay.clone(), "192.168.1.5".to_string())]);
        assert_eq!(peers["192.168.1.5"].ips, vec!["192.168.1.5".to_string(), relay.clone()]);
        assert_eq!(owner_in(&peers, &relay, &key).as_deref(), Some("192.168.1.5"));
    }

    #[test]
    fn backup_addresses_need_the_same_key() {
        let all = vec!["10.0.0.1".to_string(), "26.0.0.1".to_string(), "10.9.9.9".to_string()];
        // 10.9.9.9 в списке, но ключа у него нет (забыли) — не запасной адрес
        assert_eq!(same_key_only("10.0.0.1", &all, keys), vec!["10.0.0.1", "26.0.0.1"]);
        let other = |a: &str| if a == "10.9.9.9" { Some("zzzz".to_string()) } else { keys(a) };
        assert_eq!(same_key_only("10.0.0.1", &all, other), vec!["10.0.0.1", "26.0.0.1"]);
        // у контакта вообще нет ключа — только сам адрес
        assert_eq!(same_key_only("10.0.0.9", &["10.0.0.9".to_string(), "10.0.0.8".to_string()], keys), vec!["10.0.0.9"]);
    }

    #[test]
    fn route_prefers_live_address_of_the_right_mode() {
        let relay = format!("sd-{}", "c".repeat(64));
        let all = vec!["10.0.0.1".to_string(), "26.0.0.1".to_string(), relay.clone()];
        let alive = |a: &str| match a { "26.0.0.1" => Some(40), _ => None };
        let came = |a: &str| (a == "26.0.0.1").then_some(30);
        let none = |_: &str| None;
        assert_eq!(order("10.0.0.1", &all, false, alive, came), vec!["26.0.0.1", "10.0.0.1"]);
        // сервер на связи: сначала сервер, потом прямые — живой, затем сам addr
        assert_eq!(order("10.0.0.1", &all, true, alive, came), vec![relay.clone(), "26.0.0.1".to_string(), "10.0.0.1".to_string()]);
        assert_eq!(order("10.0.0.1", &all, true, alive, none), vec![relay.clone(), "26.0.0.1".to_string(), "10.0.0.1".to_string()]);
        // сервер на связи, но прямой адрес никогда не отвечал — всё равно запасной путь
        assert_eq!(order("10.0.0.1", &all, true, |_| None, none), vec![relay.clone(), "10.0.0.1".to_string(), "26.0.0.1".to_string()]);
        assert_eq!(order("10.0.0.9", &["10.0.0.9".to_string()], true, |_| None, none), vec!["10.0.0.9"]);
        // контакт без адреса на сервере, но он сам пришёл напрямую — отвечаем напрямую
        let direct_only = vec!["26.0.0.1".to_string()];
        assert_eq!(order("26.0.0.1", &direct_only, true, |_| None, came), vec!["26.0.0.1"]);
        // кадр пришёл напрямую только что — отвечаем тем же путём, сервер запасным
        let just = |a: &str| (a == "26.0.0.1").then_some(2);
        assert_eq!(order("10.0.0.1", &all, true, alive, just), vec!["26.0.0.1".to_string(), relay.clone(), "10.0.0.1".to_string()]);
    }
}
