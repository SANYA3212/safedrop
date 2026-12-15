//! Кто подключён: устройства аккаунтов, их список для клиентов, ожидающие
//! каналы и коды сопряжения.

use super::*;

/// Сколько живёт код сопряжения.
pub(crate) const PAIR_TTL: Duration = Duration::from_secs(300);
pub(crate) const MAX_PAIRS: usize = 1024;
/// Попыток ввести код с одного соединения за минуту.
pub(crate) const PAIR_JOINS_PER_MIN: usize = 5;
/// `Ring` с одного соединения за минуту.
pub(crate) const RINGS_PER_MIN: usize = 60;

/// Одно подключённое устройство. У аккаунта (ID = ключ) их может быть
/// несколько: ПК и телефон одного человека с одним ключом.
pub(crate) struct Client {
    pub(crate) conn: u64,
    pub(crate) dev: String,
    pub(crate) form: String,
    /// не показывать другим (телефон, который только входит по коду, и сторож)
    pub(crate) quiet: bool,
    pub(crate) since: Instant,
    pub(crate) tx: mpsc::Sender<String>,
    pub(crate) kick: Arc<Notify>,
    pub(crate) name: String,
    pub(crate) ver: String,
    /// его пинг до сервера (мс), 0 — неизвестен
    pub(crate) rtt: u32,
    /// ему ещё не отправлен актуальный список (очередь была занята)
    pub(crate) peers_due: bool,
}

/// Устройство, к которому идут каналы без `dev` (от старых версий): ПК
/// раньше телефона, из равных — кто подключён дольше.
pub(crate) fn primary(list: &[Client]) -> Option<&Client> {
    list.iter()
        .filter(|c| !c.quiet)
        .min_by_key(|c| (c.form != FORM_DESKTOP, c.since))
        .or_else(|| list.first())
}

/// Устройство аккаунта по `dev`: точное совпадение; пусто — основное.
pub(crate) fn pick<'a>(list: &'a [Client], dev: &str) -> Option<&'a Client> {
    list.iter().find(|c| c.dev == dev).or_else(|| if dev.is_empty() { primary(list) } else { None })
}

pub(crate) struct Pending {
    pub(crate) from: String,
    /// соединение, которое открыло канал (ему — `Fail`)
    pub(crate) from_conn: u64,
    pub(crate) at: Instant,
    /// первый подключившийся конец ждёт здесь второй
    pub(crate) waiter: Option<oneshot::Sender<TcpStream>>,
    pub(crate) joined: bool,
}

/// Устройство ждёт новое по коду (`PairWait`).
pub(crate) struct PairSlot {
    pub(crate) id: String,
    pub(crate) conn: u64,
    pub(crate) at: Instant,
}

pub(crate) struct Hub {
    pub(crate) clients: Mutex<HashMap<String, Vec<Client>>>,
    pub(crate) pending: Mutex<HashMap<String, Pending>>,
    pub(crate) pairs: Mutex<HashMap<String, PairSlot>>,
    pub(crate) next_conn: AtomicU64,
    pub(crate) password: String,
    pub(crate) max_clients: usize,
    pub(crate) turn: Option<turnsrv::Turn>,
    /// список изменился — разослать (см. `send_peers`)
    pub(crate) peers_kick: Notify,
    pub(crate) peers_changed: std::sync::atomic::AtomicBool,
}

pub(crate) fn line<T: serde::Serialize>(m: &T) -> String {
    let mut s = serde_json::to_string(m).unwrap_or_default();
    s.push('\n');
    s
}

pub(crate) fn short(id: &str) -> &str {
    &id[..id.len().min(8)]
}

pub(crate) fn same_secret(a: &str, b: &str) -> bool {
    use sha2::{Digest, Sha256};
    let (x, y) = (Sha256::digest(a.as_bytes()), Sha256::digest(b.as_bytes()));
    x.iter().zip(y.iter()).fold(0u8, |acc, (p, q)| acc | (p ^ q)) == 0
}

pub(crate) fn dev_info(c: &Client) -> DevInfo {
    DevInfo { dev: c.dev.clone(), form: c.form.clone(), ver: c.ver.clone() }
}

/// Список для одного устройства (`me` — его соединение): все аккаунты, у
/// которых есть видимые устройства, и свой — если подключены другие свои.
pub(crate) fn peers_for(g: &HashMap<String, Vec<Client>>, me: u64) -> Vec<PeerInfo> {
    let mut out = Vec::new();
    for (id, list) in g.iter() {
        let devs: Vec<&Client> = list.iter().filter(|c| !c.quiet && c.conn != me).collect();
        if devs.is_empty() {
            continue;
        }
        // имя и версия — основного устройства (старые версии видят одну строку)
        let main = primary(list).filter(|c| c.conn != me && !c.quiet).unwrap_or(devs[0]);
        out.push(PeerInfo { id: id.clone(), name: main.name.clone(), ver: main.ver.clone(), devs: devs.into_iter().map(dev_info).collect() });
    }
    out
}

/// Сколько строк может ждать в очереди клиента, чтобы ему ещё слать список.
pub(crate) const PEERS_BACKLOG: usize = 16;

/// Строка `peers` для клиента не длиннее MAX_CTL_LINE: длиннее клиент
/// (и старые версии) отвергает и переподключается — сотня лишних ID от одного
/// пользователя сервера отключала всех. Свои устройства — первыми.
pub(crate) fn peers_line(g: &HashMap<String, Vec<Client>>, me: u64) -> String {
    let mut list = peers_for(g, me);
    let my_id = g.iter().find(|(_, l)| l.iter().any(|c| c.conn == me)).map(|(id, _)| id.clone());
    list.sort_by_key(|p| Some(&p.id) != my_id.as_ref());
    let full = line(&ToClient::Peers { list: list.clone() });
    if full.len() <= MAX_CTL_LINE {
        return full;
    }
    let mut lo = 0usize;
    let mut hi = list.len();
    while lo < hi {
        let mid = (lo + hi + 1) / 2;
        if line(&ToClient::Peers { list: list[..mid].to_vec() }).len() <= MAX_CTL_LINE { lo = mid } else { hi = mid - 1 }
    }
    list.truncate(lo);
    line(&ToClient::Peers { list })
}

impl Hub {
    pub(crate) fn turn_info(&self, id: &str) -> Option<TurnInfo> {
        let t = self.turn.as_ref()?;
        let (user, cred, expires) = t.credentials(id)?;
        Some(TurnInfo { port: t.port, user, cred, expires })
    }

    /// Список изменился: разошлём через `send_peers` (не чаще раза в 0,5 с).
    /// Раньше каждое подключение, отключение и смена имени сразу строили и
    /// клали в очередь каждого клиента полный список — до 512 копий на клиента.
    pub(crate) async fn broadcast_peers(&self) {
        self.peers_changed.store(true, Ordering::Release);
        self.peers_kick.notify_one();
    }

    /// Разослать актуальный список тем, кому он ещё не отправлен. Тому, у кого
    /// очередь не разобрана, — позже: копии устаревших списков не копятся, а
    /// один медленный клиент не заставляет строить списки для всех заново.
    /// Возвращает, остались ли такие (повторить через секунду).
    pub(crate) async fn send_peers(&self) -> bool {
        let full = self.peers_changed.swap(false, Ordering::AcqRel);
        let mut g = self.clients.lock().await;
        let mut due = Vec::new();
        for list in g.values_mut() {
            for c in list.iter_mut() {
                c.peers_due |= full;
                if c.peers_due {
                    due.push(c.conn);
                }
            }
        }
        let mut left = false;
        for conn in due {
            let busy = g.values().flatten().find(|c| c.conn == conn).map(|c| c.tx.capacity() + PEERS_BACKLOG < c.tx.max_capacity());
            match busy {
                Some(true) => left = true,
                Some(false) => {
                    let l = peers_line(&g, conn);
                    if let Some(c) = g.values_mut().flatten().find(|c| c.conn == conn) {
                        let _ = c.tx.try_send(l);
                        c.peers_due = false;
                    }
                }
                None => {}
            }
        }
        left
    }

    /// Звонок / отбой / отказ: всем подключениям аккаунта `to`, кроме себя.
    pub(crate) async fn ring(&self, from: &str, from_conn: u64, to: &str, state: &str) -> Result<(), String> {
        if !valid_id(to) || !valid_ring_state(state) {
            return Err("неверный запрос".into());
        }
        let g = self.clients.lock().await;
        let name = g.get(from).and_then(|l| l.iter().find(|c| c.conn == from_conn)).map(|c| c.name.clone()).unwrap_or_default();
        let msg = line(&ToClient::Ring { from: from.into(), name, state: state.into() });
        for c in g.get(to).map(|l| l.as_slice()).unwrap_or(&[]) {
            if c.conn != from_conn {
                let _ = c.tx.try_send(msg.clone());
            }
        }
        Ok(())
    }

    pub(crate) async fn send_to_conn(&self, id: &str, conn: u64, m: &ToClient) {
        if let Some(c) = self.clients.lock().await.get(id).and_then(|l| l.iter().find(|c| c.conn == conn)) {
            let _ = c.tx.try_send(line(m));
        }
    }

    /// Запомнить канал и позвать второй конец. Ошибка — текст для `Fail`.
    pub(crate) async fn invite(&self, from: &str, from_conn: u64, target: mpsc::Sender<String>, msg: ToClient, tok: &str) -> Result<(), String> {
        {
            let mut p = self.pending.lock().await;
            if p.len() >= MAX_PENDING {
                return Err("сервер занят".into());
            }
            if p.values().filter(|e| e.from == from).count() >= MAX_PENDING_PER_CLIENT {
                return Err("слишком много каналов сразу".into());
            }
            if p.contains_key(tok) {
                return Err("токен занят".into());
            }
            p.insert(tok.to_string(), Pending { from: from.into(), from_conn, at: Instant::now(), waiter: None, joined: false });
        }
        if target.try_send(line(&msg)).is_err() {
            self.pending.lock().await.remove(tok);
            return Err("адресат не успевает".into());
        }
        Ok(())
    }

    /// Открыть канал from → to (устройство `dev`). Ошибка — текст для `Fail`.
    pub(crate) async fn open(&self, from: &str, from_conn: u64, from_dev: &str, to: &str, dev: &str, port: &str, tok: &str) -> Result<(), String> {
        if !valid_id(to) || !valid_port(port) || !valid_token(tok) || !valid_dev(dev) {
            return Err("неверный запрос".into());
        }
        let target = {
            let g = self.clients.lock().await;
            let list = g.get(to).map(|l| l.as_slice()).unwrap_or(&[]);
            let c = if to == from {
                // к своему другому устройству — только по его dev
                if dev.is_empty() {
                    return Err("это же устройство".into());
                }
                list.iter().find(|c| c.dev == dev && c.conn != from_conn && !c.quiet)
            } else {
                pick(list, dev).filter(|c| !c.quiet)
            };
            c.map(|c| c.tx.clone())
        };
        let Some(target) = target else { return Err("не в сети".into()) };
        let msg = ToClient::Incoming { from: from.into(), port: port.into(), tok: tok.into(), dev: from_dev.into() };
        self.invite(from, from_conn, target, msg, tok).await
    }

    /// Устройство показало код: ждать по его открытой части.
    pub(crate) async fn pair_wait(&self, id: &str, conn: u64, slot: &str) -> Result<(), String> {
        if !valid_slot(slot) {
            return Err("неверный код".into());
        }
        let mut p = self.pairs.lock().await;
        p.retain(|_, s| s.conn != conn && s.at.elapsed() < PAIR_TTL);
        if p.contains_key(slot) {
            return Err("этот код занят — попробуйте ещё раз".into());
        }
        if p.len() >= MAX_PAIRS {
            return Err("сервер занят".into());
        }
        p.insert(slot.to_string(), PairSlot { id: id.into(), conn, at: Instant::now() });
        Ok(())
    }

    /// Новое устройство ввело код: канал к тому, кто его ждёт. Код действует
    /// на одну попытку (секретную часть проверяют сами устройства).
    pub(crate) async fn pair_join(&self, from: &str, from_conn: u64, from_dev: &str, slot: &str, tok: &str) -> Result<(), String> {
        if !valid_slot(slot) || !valid_token(tok) {
            return Err("неверный запрос".into());
        }
        let owner = self.pairs.lock().await.remove(slot).filter(|s| s.at.elapsed() < PAIR_TTL);
        let Some(owner) = owner else { return Err("код не найден или устарел — получите новый".into()) };
        if owner.conn == from_conn {
            return Err("это же устройство".into());
        }
        let target = self.clients.lock().await.get(&owner.id).and_then(|l| l.iter().find(|c| c.conn == owner.conn)).map(|c| c.tx.clone());
        let Some(target) = target else { return Err("устройство с этим кодом уже не в сети".into()) };
        let msg = ToClient::Incoming { from: from.into(), port: PORT_PAIR.into(), tok: tok.into(), dev: from_dev.into() };
        self.invite(from, from_conn, target, msg, tok).await
    }

    pub(crate) async fn sweep(&self) {
        {
            let mut p = self.pending.lock().await;
            p.retain(|_, e| e.joined || e.at.elapsed() < PAIR_TIMEOUT + Duration::from_secs(10));
        }
        self.pairs.lock().await.retain(|_, s| s.at.elapsed() < PAIR_TTL);
    }
}
