//! Настройки сервера: аргументы командной строки и справка.

use super::*;

pub(crate) struct Config {
    pub(crate) listen: SocketAddr,
    pub(crate) data_dir: PathBuf,
    pub(crate) password: String,
    pub(crate) turn_port: u16,
    pub(crate) relay_min: u16,
    pub(crate) relay_max: u16,
    pub(crate) public_ip: Option<Ipv4Addr>,
    pub(crate) max_clients: usize,
    pub(crate) max_conns: usize,
}

pub(crate) const HELP: &str = "SafeDrop Server — ретранслятор для режима «через сервер»

Использование: safedrop-server [параметры]

  --listen АДРЕС:ПОРТ   где принимать приложения (по умолчанию 0.0.0.0:47840)
  --data ПАПКА          где хранить ключ сервера (по умолчанию /var/lib/safedrop-server,
                        если она есть, иначе ./safedrop-server-data)
  --password ПАРОЛЬ     пароль для входа (или переменная SAFEDROP_SERVER_PASSWORD,
                        или --password-file ФАЙЛ); без пароля войти может любой
  --password-file ФАЙЛ  прочитать пароль из файла (первая строка)
  --public-ip IP        белый IPv4 сервера для звонков (по умолчанию — адрес
                        интерфейса, через который сервер выходит в интернет)
  --turn-port ПОРТ      UDP-порт TURN для звонков (по умолчанию 3478, 0 — выключить)
  --relay-ports A-B     внутренние UDP-порты TURN (по умолчанию 49160-49400;
                        снаружи не нужны, открывать их не надо)
  --max-clients N       сколько устройств может быть подключено (по умолчанию 500)
  --fingerprint         показать отпечаток ключа сервера и выйти
  --version             версия
  --help                эта справка

Порты, которые нужно открыть в файрволе: TCP 47840 и UDP 3478 (или те, что
заданы в --listen и --turn-port; можно один номер для обоих).";

pub(crate) fn parse_args() -> Result<(Config, bool), String> {
    let mut cfg = Config {
        listen: SocketAddr::from(([0, 0, 0, 0], DEFAULT_PORT)),
        data_dir: PathBuf::new(),
        password: std::env::var("SAFEDROP_SERVER_PASSWORD").unwrap_or_default(),
        turn_port: DEFAULT_TURN_PORT,
        relay_min: 49160,
        relay_max: 49400,
        public_ip: None,
        max_clients: 500,
        max_conns: 4096,
    };
    let mut print_fp = false;
    let mut args = std::env::args().skip(1);
    while let Some(a) = args.next() {
        let mut val = |name: &str| args.next().ok_or_else(|| format!("{name}: нужно значение"));
        match a.as_str() {
            "--listen" => cfg.listen = val("--listen")?.parse().map_err(|e| format!("--listen: {e}"))?,
            "--data" => cfg.data_dir = PathBuf::from(val("--data")?),
            "--password" => cfg.password = val("--password")?,
            "--password-file" => {
                let p = val("--password-file")?;
                let s = std::fs::read_to_string(&p).map_err(|e| format!("{p}: {e}"))?;
                cfg.password = s.lines().next().unwrap_or("").trim().to_string();
            }
            "--public-ip" => cfg.public_ip = Some(val("--public-ip")?.parse().map_err(|e| format!("--public-ip: {e}"))?),
            "--turn-port" => cfg.turn_port = val("--turn-port")?.parse().map_err(|e| format!("--turn-port: {e}"))?,
            "--relay-ports" => {
                let v = val("--relay-ports")?;
                let (a, b) = v.split_once('-').ok_or("--relay-ports: формат A-B")?;
                cfg.relay_min = a.trim().parse().map_err(|e| format!("--relay-ports: {e}"))?;
                cfg.relay_max = b.trim().parse().map_err(|e| format!("--relay-ports: {e}"))?;
                if cfg.relay_min == 0 || cfg.relay_max < cfg.relay_min {
                    return Err("--relay-ports: неверный диапазон".into());
                }
            }
            "--max-clients" => cfg.max_clients = val("--max-clients")?.parse().map_err(|e| format!("--max-clients: {e}"))?,
            "--fingerprint" => print_fp = true,
            "--version" | "-V" => {
                println!("safedrop-server {VERSION}");
                std::process::exit(0);
            }
            "--help" | "-h" => {
                println!("{HELP}");
                std::process::exit(0);
            }
            other => return Err(format!("неизвестный параметр {other} (см. --help)")),
        }
    }
    if cfg.data_dir.as_os_str().is_empty() {
        let sys = PathBuf::from("/var/lib/safedrop-server");
        cfg.data_dir = if sys.is_dir() { sys } else { PathBuf::from("safedrop-server-data") };
    }
    Ok((cfg, print_fp))
}
