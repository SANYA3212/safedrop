//! Ограничения: соединений с одного IP и попыток неверного пароля.

use super::*;

/// Соединений с одного IP одновременно (у клиента их много: управление,
/// каналы сообщений и файлов; за одним NAT бывает несколько человек).
pub(crate) const MAX_CONNS_PER_IP: usize = 256;

#[derive(Default)]
pub(crate) struct PerIp(pub(crate) std::sync::Mutex<HashMap<IpAddr, usize>>);

pub(crate) struct IpSlot(pub(crate) Arc<PerIp>, pub(crate) IpAddr);

impl PerIp {
    pub(crate) fn take(self: &Arc<Self>, ip: IpAddr) -> Option<IpSlot> {
        let mut m = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let n = m.entry(ip).or_insert(0);
        if *n >= MAX_CONNS_PER_IP {
            return None;
        }
        *n += 1;
        Some(IpSlot(self.clone(), ip))
    }
}

impl Drop for IpSlot {
    fn drop(&mut self) {
        let mut m = self.0 .0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(n) = m.get_mut(&self.1) {
            *n = n.saturating_sub(1);
            if *n == 0 {
                m.remove(&self.1);
            }
        }
    }
}

/// Неверный пароль с адреса: после стольких попыток за окно — отказ сразу.
pub(crate) const PASS_FAILS: usize = 10;
pub(crate) const PASS_WINDOW: Duration = Duration::from_secs(600);

pub(crate) fn pass_fails() -> &'static std::sync::Mutex<HashMap<IpAddr, Vec<Instant>>> {
    static M: std::sync::OnceLock<std::sync::Mutex<HashMap<IpAddr, Vec<Instant>>>> = std::sync::OnceLock::new();
    M.get_or_init(Default::default)
}

/// Чей это перебор: IPv4 — адрес, IPv6 — сеть /64 (у одного абонента их
/// миллиарды, по одному адресу их не посчитать).
pub(crate) fn pass_key(ip: IpAddr) -> IpAddr {
    match ip {
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => IpAddr::V4(v4),
            None => {
                let s = v6.segments();
                IpAddr::V6(std::net::Ipv6Addr::new(s[0], s[1], s[2], s[3], 0, 0, 0, 0))
            }
        },
        v4 => v4,
    }
}

/// Сколько неудачных паролей с этого адреса за последние 10 минут.
pub(crate) fn pass_fail_count(ip: IpAddr) -> usize {
    let ip = pass_key(ip);
    let mut m = pass_fails().lock().unwrap_or_else(|e| e.into_inner());
    let Some(v) = m.get_mut(&ip) else { return 0 };
    v.retain(|t| t.elapsed() < PASS_WINDOW);
    let n = v.len();
    if n == 0 {
        m.remove(&ip);
    }
    n
}

pub(crate) fn note_pass_fail(ip: IpAddr) {
    let ip = pass_key(ip);
    let mut m = pass_fails().lock().unwrap_or_else(|e| e.into_inner());
    if m.len() >= 10_000 && !m.contains_key(&ip) {
        m.retain(|_, v| {
            v.retain(|t| t.elapsed() < PASS_WINDOW);
            !v.is_empty()
        });
    }
    // записываем всегда: переполненная таблица не должна отключать защиту
    m.entry(ip).or_default().push(Instant::now());
}
