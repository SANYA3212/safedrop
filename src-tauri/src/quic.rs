//! QUIC transport (beta, `udp_port`): mirrors the TCP file + signaling
//! servers over UDP. Same JSON-line protocol; streams are dispatched by
//! content: `{"kind", ...}` is a signal frame, `{"name", ...}` a file offer.
//!
//! Nothing here changes TCP behaviour: when `udp_enabled` is off this
//! module is never used (the server doesn't even bind).

use std::{net::SocketAddr, path::PathBuf, sync::Arc, time::Duration};
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, BufReader};

const ALPN: &[u8] = b"safedrop/1";
/// One JSON line per stream. A chat message may carry up to 10 images of up
/// to 700 KB each, so 1 MB was too small and such messages were dropped.
pub(crate) const MAX_LINE: usize = 12 * 1024 * 1024;
/// Входящих QUIC-соединений и потоков одновременно (на весь SafeDrop).
const QUIC_CONNS: usize = 64;
const QUIC_STREAMS: usize = 128;
const QUIC_CONNS_PER_IP: usize = 8;
const QUIC_STREAMS_PER_CONN: usize = 16;

/// Место одного адреса в счётчике соединений (освобождается вместе с задачей).
struct IpSlot(Arc<std::sync::Mutex<std::collections::HashMap<std::net::IpAddr, usize>>>, std::net::IpAddr);

impl Drop for IpSlot {
    fn drop(&mut self) {
        let mut m = self.0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(n) = m.get_mut(&self.1) {
            *n = n.saturating_sub(1);
            if *n == 0 {
                m.remove(&self.1);
            }
        }
    }
}
const CONNECT_TIMEOUT: Duration = Duration::from_secs(8);
const STREAM_TIMEOUT: Duration = Duration::from_secs(5);

fn cert_paths(app_dir: &std::path::Path) -> (PathBuf, PathBuf) {
    (app_dir.join("quic_cert.der"), app_dir.join("quic_key.der"))
}

/// Load our self-signed QUIC cert, generating it once on first use.
pub(crate) fn load_or_gen_cert(app_dir: &std::path::Path) -> Result<(Vec<u8>, Vec<u8>), String> {
    let (cert_path, key_path) = cert_paths(app_dir);
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::PermissionsExt;
        if let Ok(meta) = std::fs::metadata(&key_path) {
            if !meta.is_file() {
                return Err("device key is not a regular file".into());
            }
            if meta.permissions().mode() & 0o7777 != 0o600 {
                if let Err(e) = std::fs::set_permissions(&key_path, std::fs::Permissions::from_mode(0o600)) {
                    eprintln!("SafeDrop: не удалось установить права 0600 на ключ устройства: {e}");
                }
            }
        }
    }
    let cert = std::fs::read(&cert_path);
    let key = crate::secure::read(&key_path);
    // ключ есть, но не расшифровался: новый ключ сделал бы этот ПК чужим для друзей
    if let Err(e) = &key {
        if e.kind() == std::io::ErrorKind::InvalidData {
            return Err(e.to_string());
        }
    }
    #[cfg(target_os = "linux")]
    for file in [&cert, &key] {
        if let Err(e) = file {
            if e.kind() != std::io::ErrorKind::NotFound {
                return Err(e.to_string());
            }
        }
    }
    if let (Ok(cert), Ok(key)) = (cert, key) {
        if !cert.is_empty() && !key.is_empty() {
            return Ok((cert, key));
        }
    }
    let key = rcgen::generate_simple_self_signed(vec!["safedrop".into()])
        .map_err(|e| e.to_string())?;
    let cert_der = key.cert.der().to_vec();
    let key_der = key.key_pair.serialize_der();
    let _ = std::fs::create_dir_all(app_dir);
    #[cfg(target_os = "linux")]
    {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600)
            .open(&key_path).and_then(|mut file| file.write_all(&key_der)).map_err(|e| e.to_string())?;
        std::fs::write(&cert_path, &cert_der).map_err(|e| e.to_string())?;
    }
    #[cfg(not(target_os = "linux"))]
    {
        std::fs::write(&cert_path, &cert_der).map_err(|e| e.to_string())?;
        crate::secure::write(&key_path, &key_der).map_err(|e| e.to_string())?;
    }
    Ok((cert_der, key_der))
}

/// Заменить ключ устройства (вход в аккаунт по коду: ключ пришёл с другого
/// своего устройства). Старый ключ сохраняется рядом (`*.old`), новый
/// пишется во временный файл и подменяет старый целиком.
pub(crate) fn install_cert(app_dir: &std::path::Path, cert_der: &[u8], key_der: &[u8]) -> Result<(), String> {
    let (cert_path, key_path) = cert_paths(app_dir);
    std::fs::create_dir_all(app_dir).map_err(|e| e.to_string())?;
    for p in [&cert_path, &key_path] {
        if p.is_file() {
            let _ = std::fs::copy(p, p.with_extension("der.old"));
        }
    }
    let put = |path: &PathBuf, data: &[u8]| -> Result<(), String> {
        let tmp = path.with_extension("der.new");
        std::fs::write(&tmp, data).map_err(|e| e.to_string())?;
        std::fs::rename(&tmp, path).map_err(|e| e.to_string())
    };
    put(&key_path, &crate::secure::encode(key_der).map_err(|e| e.to_string())?)?;
    put(&cert_path, cert_der)
}

pub(crate) fn ring_provider() -> Arc<rustls::crypto::CryptoProvider> {
    Arc::new(rustls::crypto::ring::default_provider())
}

fn server_crypto(app_dir: &std::path::Path) -> Result<quinn::crypto::rustls::QuicServerConfig, String> {
    let (cert_der, key_der) = load_or_gen_cert(app_dir)?;
    let cert = rustls::pki_types::CertificateDer::from(cert_der);
    let key = rustls::pki_types::PrivateKeyDer::Pkcs8(key_der.into());
    let mut inner = rustls::ServerConfig::builder_with_provider(ring_provider())
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .with_client_cert_verifier(Arc::new(crate::tls::ClientKeyVerify))
        .with_single_cert(vec![cert], key)
        .map_err(|e| e.to_string())?;
    inner.alpn_protocols = vec![ALPN.to_vec()];
    quinn::crypto::rustls::QuicServerConfig::try_from(inner).map_err(|e| e.to_string())
}

fn client_crypto() -> Result<quinn::crypto::rustls::QuicClientConfig, String> {
    let builder = rustls::ClientConfig::builder_with_provider(ring_provider())
        .with_protocol_versions(&[&rustls::version::TLS13])
        .map_err(|e| e.to_string())?
        .dangerous()
        .with_custom_certificate_verifier(Arc::new(crate::tls::KeyVerify));
    let mut inner = match crate::tls::my_cert() {
        Some((cert, key)) => builder.with_client_auth_cert(vec![cert], key).map_err(|e| e.to_string())?,
        None => builder.with_no_client_auth(),
    };
    inner.alpn_protocols = vec![ALPN.to_vec()];
    quinn::crypto::rustls::QuicClientConfig::try_from(inner).map_err(|e| e.to_string())
}

static CLIENT_EP: tokio::sync::OnceCell<quinn::Endpoint> = tokio::sync::OnceCell::const_new();

/// Shared outbound QUIC endpoint (one UDP socket for all client streams).
pub async fn client_endpoint() -> Result<quinn::Endpoint, String> {
    CLIENT_EP
        .get_or_try_init(|| async {
            let mut ep = quinn::Endpoint::client("0.0.0.0:0".parse().unwrap())
                .map_err(|e| e.to_string())?;
            ep.set_default_client_config(quinn::ClientConfig::new(Arc::new(client_crypto()?)));
            Ok::<_, String>(ep)
        })
        .await
        .map(|ep| ep.clone())
        .map_err(|e| e.to_string())
}

async fn connect(ip: &str, port: u16) -> Result<quinn::Connection, String> {
    // через сервер QUIC не ходит; телефон — только через сервер
    if crate::relay::is_relay(ip) || cfg!(target_os = "android") {
        return Err("QUIC через сервер не используется".into());
    }
    let ep = client_endpoint().await?;
    let addr: SocketAddr = format!("{ip}:{port}").parse().map_err(|e| format!("bad addr: {e}"))?;
    let connecting = ep
        .connect(addr, "safedrop")
        .map_err(|e| e.to_string())?;
    let conn = tokio::time::timeout(CONNECT_TIMEOUT, connecting)
        .await
        .map_err(|_| "quic timeout".to_string())?
        .map_err(|e| e.to_string())?;
    // тот же учёт ключей, что у TCP: чужой ключ — отказ
    if let Err(e) = crate::tls::check_quic_outbound(ip, &conn) {
        conn.close(0u32.into(), b"key");
        return Err(e);
    }
    Ok(conn)
}

async fn read_line_capped(
    reader: &mut (impl AsyncBufRead + Unpin),
    cap: usize,
) -> Result<Vec<u8>, String> {
    read_line_limited(reader, cap, STREAM_TIMEOUT.max(Duration::from_secs((cap / 200_000) as u64))).await
}

/// Reads one `\n`-terminated line, never buffering more than `cap + 1` bytes
/// and never waiting longer than `wait`: a peer that streams bytes without a
/// newline, or stalls mid-line, can't exhaust memory or hang the task.
pub(crate) async fn read_line_limited(
    reader: &mut (impl AsyncBufRead + Unpin),
    cap: usize,
    wait: Duration,
) -> Result<Vec<u8>, String> {
    use tokio::io::AsyncReadExt;
    let mut buf = Vec::new();
    tokio::time::timeout(wait, (&mut *reader).take(cap as u64 + 1).read_until(b'\n', &mut buf))
        .await
        .map_err(|_| "read timeout".to_string())?
        .map_err(|e| e.to_string())?;
    if buf.is_empty() {
        return Err("empty frame".into());
    }
    if buf.len() > cap {
        return Err("frame too big".into());
    }
    Ok(buf)
}

/// QUIC file + signaling server. Mirrors the TCP servers: same protocol,
/// same handlers, only the transport differs.
pub async fn run_quic_server(app: AppHandle, port: u16) {
    let app_dir: PathBuf = app
        .state::<crate::state::AppState>()
        .app_dir
        .clone();
    let crypto = match server_crypto(&app_dir) {
        Ok(c) => c,
        Err(e) => {
            eprintln!("SafeDrop QUIC crypto failed: {e}");
            return;
        }
    };
    let addr: SocketAddr = format!("0.0.0.0:{port}").parse().unwrap();
    let endpoint = match quinn::Endpoint::server(
        quinn::ServerConfig::with_crypto(Arc::new(crypto)),
        addr,
    ) {
        Ok(ep) => ep,
        Err(e) => {
            eprintln!("SafeDrop QUIC bind {addr} failed: {e}");
            return;
        }
    };
    println!("SafeDrop QUIC on {addr}");
    // как у TCP-серверов: общий предел соединений и потоков, иначе каждый
    // поток держит до MAX_LINE (12 МиБ) и сто потоков на соединение — это ГиБ
    // Пределы и на один адрес: иначе один посторонний занимал бы общий предел
    // и QUIC переставал работать для всех.
    let conn_slots = Arc::new(tokio::sync::Semaphore::new(QUIC_CONNS));
    let stream_slots = Arc::new(tokio::sync::Semaphore::new(QUIC_STREAMS));
    let per_ip: Arc<std::sync::Mutex<std::collections::HashMap<std::net::IpAddr, usize>>> = Default::default();
    while let Some(incoming) = endpoint.accept().await {
        // адрес отправителя UDP легко подделать: считаем его только после
        // проверки (stateless retry — ещё один круг, зато чужим адресом
        // не занять ни места этого адреса, ни общий предел)
        if !incoming.remote_address_validated() {
            if incoming.may_retry() {
                let _ = incoming.retry();
            } else {
                incoming.refuse();
            }
            continue;
        }
        let rip = incoming.remote_address().ip();
        let ip_ok = {
            let mut m = per_ip.lock().unwrap_or_else(|e| e.into_inner());
            let n = m.entry(rip).or_insert(0);
            if *n >= QUIC_CONNS_PER_IP { false } else { *n += 1; true }
        };
        if !ip_ok {
            incoming.refuse();
            continue;
        }
        let ip_slot = IpSlot(per_ip.clone(), rip);
        let Ok(conn_permit) = conn_slots.clone().try_acquire_owned() else {
            incoming.refuse();
            continue;
        };
        let stream_slots = stream_slots.clone();
        let app2 = app.clone();
        tokio::spawn(async move {
            let _conn_permit = conn_permit;
            let _ip_slot = ip_slot;
            let conn_streams = Arc::new(tokio::sync::Semaphore::new(QUIC_STREAMS_PER_CONN));
            let conn = match incoming.await {
                Ok(c) => c,
                Err(_) => return,
            };
            let ip = conn.remote_address().ip().to_string();
            let auth = crate::tls::PeerAuth { tls: true, fp: crate::tls::quic_peer_fp(&conn) };
            if let Err(e) = crate::tls::check_inbound(&ip, &auth) {
                eprintln!("quic: {e}");
                conn.close(0u32.into(), b"key");
                return;
            }
            loop {
                let (send, recv) = match conn.accept_bi().await {
                    Ok(s) => s,
                    Err(_) => break,
                };
                let Ok(own_permit) = conn_streams.clone().try_acquire_owned() else {
                    drop((send, recv));
                    continue;
                };
                let Ok(stream_permit) = stream_slots.clone().try_acquire_owned() else {
                    drop((send, recv));
                    continue;
                };
                let app3 = app2.clone();
                let ip3 = ip.clone();
                tokio::spawn(async move {
                    let _stream_permit = stream_permit;
                    let _own_permit = own_permit;
                    if let Err(e) = handle_quic_stream(app3, send, recv, ip3).await {
                        eprintln!("quic stream error: {e}");
                    }
                });
            }
        });
    }
}

async fn handle_quic_stream(
    app: AppHandle,
    mut send: quinn::SendStream,
    recv: quinn::RecvStream,
    ip: String,
) -> Result<(), String> {
    let mut reader = BufReader::new(recv);
    let buf = read_line_capped(&mut reader, MAX_LINE).await?;
    let v: serde_json::Value = serde_json::from_slice(&buf).map_err(|e| e.to_string())?;
    let r = if v.get("kind").is_some() {
        // signal frame
        let frame: crate::signal::Frame =
            serde_json::from_value(v).map_err(|e| e.to_string())?;
        crate::signal::process_frame(&app, frame, ip, &mut send).await
    } else {
        // file offer
        let offer: crate::transfer::Offer =
            serde_json::from_value(v).map_err(|e| e.to_string())?;
        let accepted = crate::transfer::authorize_offer(&app, &offer, &ip).await;
        if offer.confirm {
            let reply = serde_json::json!({"kind":"file-offer-result","accepted":accepted});
            let mut line = serde_json::to_vec(&reply).map_err(|e| e.to_string())?;
            line.push(b'\n');
            send.write_all(&line).await.map_err(|e| e.to_string())?;
        }
        if !accepted { let _ = send.finish(); return Ok(()); }
        let drop_dir: String = app
            .state::<crate::state::AppState>()
            .settings
            .lock()
            .await
            .loaddrop_dir
            .clone();
        crate::transfer::receive_stream(app, offer, &mut reader, ip, drop_dir, None)
            .await
            .map_err(|e| e.to_string())
    };
    // graceful FIN so the client knows we consumed everything
    let _ = send.finish();
    r
}

/// Wait for the peer's FIN: proves it consumed everything we sent.
/// Without this the connection may close before the peer reads (data loss).
async fn wait_peer_done(recv: &mut quinn::RecvStream, secs: u64) -> Result<(), String> {
    let mut tmp = [0u8; 64];
    loop {
        let r = tokio::time::timeout(Duration::from_secs(secs), recv.read(&mut tmp))
            .await
            .map_err(|_| "quic peer did not confirm".to_string())?
            .map_err(|e| e.to_string())?;
        match r {
            // clean FIN (or empty read): peer is done
            None | Some(0) => return Ok(()),
            // stray bytes: keep draining until FIN
            Some(_) => continue,
        }
    }
}

/// Send one signal frame over QUIC (mirrors signal::send_frame).
pub async fn send_frame_quic(
    ip: &str,
    port: u16,
    value: serde_json::Value,
    wait_reply: bool,
) -> Result<Option<serde_json::Value>, String> {
    let conn = connect(ip, port).await?;
    let (mut send, mut recv) = tokio::time::timeout(STREAM_TIMEOUT, conn.open_bi())
        .await
        .map_err(|_| "quic timeout".to_string())?
        .map_err(|e| e.to_string())?;
    let mut out = serde_json::to_string(&value).map_err(|e| e.to_string())?;
    out.push('\n');
    send.write_all(out.as_bytes()).await.map_err(|e| e.to_string())?;
    let _ = send.finish();
    if !wait_reply {
        wait_peer_done(&mut recv, 5).await?;
        return Ok(None);
    }
    let mut reader = BufReader::new(&mut recv);
    let buf = read_line_capped(&mut reader, MAX_LINE).await?;
    Ok(serde_json::from_slice::<serde_json::Value>(&buf).ok())
}

/// Dual-stack send: TCP first (5s budget), QUIC fallback when beta is on.
/// With beta off this behaves exactly like plain TCP (same timeouts).
pub async fn send_frame_dual(
    app: &AppHandle,
    ip: &str,
    sig_port: u16,
    value: serde_json::Value,
    wait_reply: bool,
) -> Result<Option<serde_json::Value>, String> {
    let (udp_on, udp_port) = {
        match app.state::<crate::state::AppState>().settings.try_lock() {
            Ok(s) => (s.udp_enabled, s.udp_port),
            Err(_) => (false, 47833),
        }
    };
    // через сервер QUIC не ходит: только каналы TCP
    if !udp_on || crate::relay::is_relay(ip) || crate::relay::on_server(ip) || cfg!(target_os = "android") {
        return crate::signal::send_frame(ip, sig_port, value, wait_reply).await;
    }
    match tokio::time::timeout(
        Duration::from_secs(5),
        crate::signal::send_frame(ip, sig_port, value.clone(), wait_reply),
    )
    .await
    {
        Ok(Ok(r)) if !(wait_reply && r.is_none()) => Ok(r),
        _ => send_frame_quic(ip, udp_port, value, wait_reply).await,
    }
}

/// Dual-stack file send: TCP first (5s budget), QUIC fallback when beta is on.
pub async fn send_file_dual(
    app: &AppHandle,
    peer_ip: String,
    tcp_port: u16,
    file_path: String,
    device_name: String,
    kind: String,
    require_confirmation: bool,
    version: String,
    sig: String,
) -> Result<String, String> {
    // QUIC fallback on a whole-file operation was unsafe: the 5s wrapper
    // cancelled a valid TCP upload mid-stream, then tried UDP even when the
    // remote peer had no QUIC listener. File data therefore always uses TCP.
    if kind == "file" {
        // у контакта несколько устройств (ПК и телефон): файл — каждому, по очереди
        if let crate::relay::Plan::All(devs) = crate::relay::plan(&peer_ip, "file") {
            let mut res = Err("не отправлено".to_string());
            for dev in devs {
                let r = crate::relay::to_dev(dev, crate::transfer::send_file_to(
                    app.clone(), peer_ip.clone(), tcp_port, file_path.clone(), device_name.clone(), kind.clone(), require_confirmation, version.clone(), sig.clone(),
                )).await;
                if r.is_ok() || res.is_err() {
                    res = r;
                }
            }
            return res;
        }
    }
    crate::transfer::send_file_to(
        app.clone(), peer_ip, tcp_port, file_path, device_name, kind, require_confirmation, version, sig,
    ).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "linux")]
    #[test]
    fn device_key_has_private_mode_without_changing_identity() {
        use std::os::unix::fs::{symlink, PermissionsExt};

        let dir = tempfile::tempdir().unwrap();
        let original = load_or_gen_cert(dir.path()).unwrap();
        let (_, key_path) = cert_paths(dir.path());
        let mode = || std::fs::metadata(&key_path).unwrap().permissions().mode() & 0o7777;
        assert_eq!(mode(), 0o600);

        std::fs::set_permissions(&key_path, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(mode(), 0o644);
        assert_eq!(load_or_gen_cert(dir.path()).unwrap(), original);
        assert_eq!(mode(), 0o600);

        let alias = dir.path().join("alias.der");
        std::fs::rename(&key_path, &alias).unwrap();
        symlink(&alias, &key_path).unwrap();
        std::fs::set_permissions(&alias, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(load_or_gen_cert(dir.path()).unwrap(), original);
        assert_eq!(mode(), 0o600);
    }

    /// QUIC plumbing smoke test: cert gen + endpoint bind + handshake +
    /// bidi echo over loopback. No Tauri state involved. Each test uses its
    /// own 127.0.0.x: remembered keys (tls.rs) are per address and shared.
    #[tokio::test]
    async fn quic_loopback_echo() {
        let dir = std::env::temp_dir().join("safedrop-quic-test");
        let _ = std::fs::create_dir_all(&dir);
        let crypto = server_crypto(&dir).expect("server crypto");
        // second call must reuse the stored cert files
        let (c1, k1) = load_or_gen_cert(&dir).expect("cert reload");
        assert!(!c1.is_empty() && !k1.is_empty());

        let server_ep =
            quinn::Endpoint::server(quinn::ServerConfig::with_crypto(Arc::new(crypto)), "127.0.0.2:0".parse().unwrap())
                .expect("server bind");
        let port = server_ep.local_addr().unwrap().port();

        let server = tokio::spawn(async move {
            let incoming = server_ep.accept().await.expect("no incoming");
            let conn = incoming.await.expect("handshake");
            let (mut send, mut recv) = conn.accept_bi().await.expect("no stream");
            let mut buf = vec![0u8; 5];
            recv.read_exact(&mut buf).await.expect("read");
            assert_eq!(&buf, b"ping\n");
            send.write_all(b"pong\n").await.expect("write");
            let _ = send.finish();
            // keep the connection alive a beat so the client drains first
            tokio::time::sleep(Duration::from_millis(500)).await;
        });

        let conn = connect("127.0.0.2", port).await.expect("client connect");
        let (mut send, mut recv) = conn.open_bi().await.expect("open_bi");
        send.write_all(b"ping\n").await.expect("write");
        let _ = send.finish();
        let mut reader = BufReader::new(&mut recv);
        let mut line = String::new();
        use tokio::io::AsyncBufReadExt;
        reader.read_line(&mut line).await.expect("read line");
        assert_eq!(line, "pong\n");

        server.await.expect("server task");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Client roundtrip against a raw QUIC server speaking our JSON-line
    /// protocol: fire-and-forget (EOF handshake) + request/reply.
    #[tokio::test]
    async fn quic_frame_roundtrip() {
        let dir = std::env::temp_dir().join("safedrop-quic-test2");
        let _ = std::fs::create_dir_all(&dir);
        let crypto = server_crypto(&dir).expect("server crypto");
        let server_ep =
            quinn::Endpoint::server(quinn::ServerConfig::with_crypto(Arc::new(crypto)), "127.0.0.3:0".parse().unwrap())
                .expect("server bind");
        let port = server_ep.local_addr().unwrap().port();

        let server = tokio::spawn(async move {
            // mirror run_quic_server: accept loop + per-connection tasks.
            // the test opens exactly 2 connections to this server
            // (the dead-port probe goes to port 1), so accept exactly 2.
            for _ in 0..2 {
                let incoming = server_ep.accept().await.expect("no incoming");
                let conn = incoming.await.expect("handshake");
                tokio::spawn(async move {
                    loop {
                        let (mut send, mut recv) = match conn.accept_bi().await {
                            Ok(s) => s,
                            Err(_) => break,
                        };
                        let mut reader = BufReader::new(&mut recv);
                        let mut line = String::new();
                        use tokio::io::AsyncBufReadExt;
                        if reader.read_line(&mut line).await.is_err() {
                            break;
                        }
                        if line.contains("hello") {
                            let _ = send.write_all(b"{\"kind\":\"hello-reply\"}\n").await;
                        }
                        let _ = send.finish();
                    }
                });
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        });

        // fire-and-forget must return Ok(None) after server FIN
        let r = send_frame_quic(
            "127.0.0.3",
            port,
            serde_json::json!({"kind": "ping"}),
            false,
        )
        .await
        .expect("fire-and-forget");
        assert!(r.is_none());

        // request/reply must return the parsed reply
        let r = send_frame_quic(
            "127.0.0.3",
            port,
            serde_json::json!({"kind": "hello"}),
            true,
        )
        .await
        .expect("request/reply");
        assert_eq!(r.unwrap().get("kind").and_then(|k| k.as_str()), Some("hello-reply"));

        // dead port must fail (not hang): proves fallback triggers on this path
        let bad = send_frame_quic("127.0.0.1", 1, serde_json::json!({"kind": "ping"}), false).await;
        assert!(bad.is_err());

        server.await.expect("server task");
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod line_tests {
    use super::read_line_limited;
    use std::time::Duration;

    #[tokio::test]
    async fn line_reads_are_capped() {
        let mut ok: &[u8] = b"{\"kind\":\"x\"}\nrest";
        let line = read_line_limited(&mut ok, 100, Duration::from_secs(1)).await.unwrap();
        assert_eq!(line, b"{\"kind\":\"x\"}\n");
        // no newline within the cap: rejected after reading cap+1 bytes, the rest stays unread
        let big = vec![b'a'; 10_000];
        let mut r: &[u8] = &big;
        assert!(read_line_limited(&mut r, 100, Duration::from_secs(1)).await.is_err());
        assert_eq!(r.len(), 10_000 - 101);
    }
}
