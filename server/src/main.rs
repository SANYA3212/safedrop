//! SafeDrop Server — ретранслятор для режима «через сервер».
//!
//! Приложения держат с сервером управляющее TLS-соединение (ключ устройства
//! = ID), видят друг друга в списке и открывают каналы: сервер сводит два
//! TCP-соединения и пересылает байты, не расшифровывая их (внутри — свой
//! взаимный TLS устройств). Звонки идут через встроенный TURN (`turnsrv`).
//! Описание протокола — в `proto.rs`.

mod config;
mod conn;
mod hub;
mod keys;
mod limits;
mod proto;
mod turnsrv;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use config::*;
use conn::*;
use hub::*;
use keys::*;
use limits::*;
use proto::*;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, Mutex, Notify, Semaphore};

const VERSION: &str = env!("CARGO_PKG_VERSION");
const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(10);
/// Сколько ждать второй конец канала.
const PAIR_TIMEOUT: Duration = Duration::from_secs(20);
/// Канал без единого байта в обе стороны столько времени закрывается.
const IDLE_TIMEOUT: Duration = Duration::from_secs(300);
/// Новые данные TURN — раньше, чем истекут старые.
const TURN_REFRESH: Duration = Duration::from_secs(12 * 3600);
const MAX_PENDING_PER_CLIENT: usize = 128;
const MAX_PENDING: usize = 8192;

fn outbound_ipv4() -> Option<Ipv4Addr> {
    // без отправки пакетов: только выбор маршрута ядром
    let s = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    s.connect("8.8.8.8:80").ok()?;
    match s.local_addr().ok()?.ip() {
        IpAddr::V4(v4) if !v4.is_unspecified() => Some(v4),
        _ => None,
    }
}

#[tokio::main]
async fn main() {
    let (cfg, print_fp) = match parse_args() {
        Ok(x) => x,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(2);
        }
    };
    let (cert, key) = match load_or_create_key(&cfg.data_dir) {
        Ok(x) => x,
        Err(e) => {
            eprintln!("ключ сервера: {e}");
            std::process::exit(1);
        }
    };
    let fp = fp_of(&cert);
    if print_fp {
        println!("{fp}");
        return;
    }
    let tls = match tls_config(cert, key) {
        Ok(c) => tokio_rustls::TlsAcceptor::from(c),
        Err(e) => {
            eprintln!("TLS: {e}");
            std::process::exit(1);
        }
    };
    let turn = if cfg.turn_port == 0 {
        None
    } else {
        let ip = cfg.public_ip.or_else(outbound_ipv4).unwrap_or(Ipv4Addr::LOCALHOST);
        match turnsrv::start(cfg.turn_port, ip, cfg.relay_min, cfg.relay_max).await {
            Ok(t) => {
                eprintln!("TURN: UDP {} (потоки {}-{}), адрес для звонков {ip}", cfg.turn_port, cfg.relay_min, cfg.relay_max);
                Some(t)
            }
            Err(e) => {
                eprintln!("{e} — звонки через сервер работать не будут");
                None
            }
        }
    };
    let hub = Arc::new(Hub {
        clients: Mutex::new(HashMap::new()),
        pending: Mutex::new(HashMap::new()),
        pairs: Mutex::new(HashMap::new()),
        next_conn: AtomicU64::new(1),
        password: cfg.password.clone(),
        max_clients: cfg.max_clients,
        turn,
        peers_kick: Notify::new(),
        peers_changed: std::sync::atomic::AtomicBool::new(false),
    });
    let listener = match TcpListener::bind(cfg.listen).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("{}: {e}", cfg.listen);
            std::process::exit(1);
        }
    };
    eprintln!("SafeDrop Server {VERSION} на {}", cfg.listen);
    eprintln!("ключ сервера: {fp}");
    eprintln!("данные: {}", cfg.data_dir.display());
    if cfg.password.is_empty() {
        eprintln!("ВНИМАНИЕ: пароль не задан — подключиться может любой, кто знает адрес");
    }
    {
        let hub = hub.clone();
        tokio::spawn(async move {
            loop {
                tokio::time::sleep(Duration::from_secs(10)).await;
                hub.sweep().await;
            }
        });
    }
    {
        let hub = hub.clone();
        tokio::spawn(async move {
            loop {
                // изменение — или раз в секунду, пока кому-то не досталось
                let mut left = false;
                loop {
                    if left {
                        let _ = tokio::time::timeout(Duration::from_secs(1), hub.peers_kick.notified()).await;
                    } else {
                        hub.peers_kick.notified().await;
                    }
                    tokio::time::sleep(Duration::from_millis(500)).await;
                    left = hub.send_peers().await;
                }
            }
        });
    }
    let slots = Arc::new(Semaphore::new(cfg.max_conns));
    let per_ip = Arc::new(PerIp::default());
    loop {
        let (sock, addr) = match listener.accept().await {
            Ok(x) => x,
            Err(_) => {
                tokio::time::sleep(Duration::from_millis(50)).await;
                continue;
            }
        };
        // один адрес не может занять все соединения сервера
        let Some(ip_slot) = per_ip.take(addr.ip()) else { continue };
        let Ok(permit) = slots.clone().try_acquire_owned() else { continue };
        let (hub, tls) = (hub.clone(), tls.clone());
        tokio::spawn(async move {
            let _permit = permit;
            let _ip_slot = ip_slot;
            handle_conn(hub, tls, sock, addr).await;
        });
    }
}
