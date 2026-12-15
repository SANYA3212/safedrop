//! Соединения: вход, управляющий канал клиента, каналы данных и пересылка
//! байтов между двумя концами.

use super::*;

pub(crate) async fn read_line_limited<R: tokio::io::AsyncBufRead + Unpin>(r: &mut R, max: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    loop {
        let buf = r.fill_buf().await.map_err(|e| e.to_string())?;
        if buf.is_empty() {
            return if out.is_empty() { Err("закрыто".into()) } else { Ok(out) };
        }
        if let Some(i) = buf.iter().position(|b| *b == b'\n') {
            out.extend_from_slice(&buf[..i]);
            r.consume(i + 1);
            return Ok(out);
        }
        let n = buf.len();
        out.extend_from_slice(buf);
        r.consume(n);
        if out.len() > max {
            return Err("слишком длинная строка".into());
        }
    }
}

pub(crate) async fn handle_conn(hub: Arc<Hub>, tls: tokio_rustls::TlsAcceptor, sock: TcpStream, addr: SocketAddr) {
    let _ = sock.set_nodelay(true);
    let mut first = [0u8; 1];
    match tokio::time::timeout(HANDSHAKE_TIMEOUT, sock.peek(&mut first)).await {
        Ok(Ok(1)) => {}
        _ => return,
    }
    match first[0] {
        0x16 => {
            let s = match tokio::time::timeout(HANDSHAKE_TIMEOUT, tls.accept(sock)).await {
                Ok(Ok(s)) => s,
                Ok(Err(e)) => {
                    eprintln!("{addr}: TLS: {e}");
                    return;
                }
                Err(_) => return,
            };
            let id = s.get_ref().1.peer_certificates().and_then(|c| c.first()).map(|c| fp_of(c));
            let Some(id) = id else { return };
            control(hub, s, id, addr).await;
        }
        b if b == DATA_MAGIC[0] => data(hub, sock).await,
        _ => {}
    }
}

pub(crate) async fn control(hub: Arc<Hub>, s: tokio_rustls::server::TlsStream<TcpStream>, id: String, addr: SocketAddr) {
    let (r, mut w) = tokio::io::split(s);
    let mut reader = BufReader::new(r);
    let hello = match tokio::time::timeout(HANDSHAKE_TIMEOUT, read_line_limited(&mut reader, MAX_CTL_LINE)).await {
        Ok(Ok(l)) => serde_json::from_slice::<ToServer>(&l).ok(),
        _ => None,
    };
    let Some(ToServer::Hello { pass, name, ver, dev, form, quiet, watch, .. }) = hello else { return };
    // сторожа не видно в списке, и каналы к нему не открываются
    let quiet = quiet || watch;
    let deny = |msg: &str| line(&ToClient::Deny { msg: msg.into() });
    if !hub.password.is_empty() && pass_fail_count(addr.ip()) >= PASS_FAILS {
        // перебор паролей: адрес ждёт, пока старые попытки не выйдут из окна
        let _ = w.write_all(deny("слишком много неверных паролей — подождите 10 минут").as_bytes()).await;
        let _ = w.shutdown().await;
        return;
    }
    if !hub.password.is_empty() && !same_secret(&pass, &hub.password) {
        note_pass_fail(addr.ip());
        eprintln!("{addr}: {} — неверный пароль", short(&id));
        // медленнее перебирать пароли
        tokio::time::sleep(Duration::from_secs(2)).await;
        let _ = w.write_all(deny("неверный пароль сервера").as_bytes()).await;
        let _ = w.shutdown().await;
        return;
    }
    if !valid_dev(&dev) {
        let _ = w.write_all(deny("неверный номер устройства").as_bytes()).await;
        let _ = w.shutdown().await;
        return;
    }
    let form = clean_form(&form);
    let (tx, mut rx) = mpsc::channel::<String>(512);
    let kick = Arc::new(Notify::new());
    let conn = hub.next_conn.fetch_add(1, Ordering::Relaxed);
    {
        let mut g = hub.clients.lock().await;
        let total: usize = g.values().map(|l| l.len()).sum();
        let same = g.get(&id).and_then(|l| l.iter().position(|c| c.dev == dev));
        let count = g.get(&id).map(|l| l.len()).unwrap_or(0);
        let refuse = if same.is_some() {
            None
        } else if total >= hub.max_clients {
            Some("сервер переполнен")
        } else if count >= MAX_DEVS {
            Some("у этого аккаунта слишком много устройств в сети")
        } else {
            None
        };
        if let Some(msg) = refuse {
            drop(g);
            let _ = w.write_all(deny(msg).as_bytes()).await;
            let _ = w.shutdown().await;
            return;
        }
        let client = Client {
            conn,
            dev: dev.clone(),
            form: form.clone(),
            quiet,
            since: Instant::now(),
            tx: tx.clone(),
            kick: kick.clone(),
            name: clean_name(&name),
            ver: clean_name(&ver),
            rtt: 0,
            peers_due: true,
        };
        let list = g.entry(id.clone()).or_default();
        if let Some(i) = same {
            // то же устройство подключилось заново (сменилась сеть): старое закрыть
            list.remove(i).kick.notify_one();
        }
        list.push(client);
    }
    eprintln!("{addr}: + {} «{}» {} {}{}", short(&id), clean_name(&name), clean_name(&ver), if form.is_empty() { "?" } else { &form }, if watch { " (сторож)" } else if quiet { " (вход по коду)" } else { "" });
    let welcome = ToClient::Welcome { id: id.clone(), server_ver: VERSION.into(), turn: hub.turn_info(&id), multi: true };
    let _ = tx.try_send(line(&welcome));
    hub.broadcast_peers().await;

    let wkick = kick.clone();
    let writer = tokio::spawn(async move {
        while let Some(l) = rx.recv().await {
            let ok = tokio::time::timeout(Duration::from_secs(30), async {
                w.write_all(l.as_bytes()).await?;
                w.flush().await
            })
            .await;
            if !matches!(ok, Ok(Ok(()))) {
                break;
            }
        }
        wkick.notify_one();
        let _ = w.shutdown().await;
    });

    let mut turn_at = Instant::now();
    // смена имени рассылает список всем: не чаще раза в пару секунд
    let mut name_at: Option<Instant> = None;
    let mut rtt_at: Option<Instant> = None;
    let mut joins: Vec<Instant> = Vec::new();
    let mut rings: Vec<Instant> = Vec::new();
    let idle = Duration::from_secs(if watch { WATCH_IDLE_SECS } else { PING_SECS * 3 });
    let mut keepalive = tokio::time::interval(Duration::from_secs(WATCH_KEEPALIVE_SECS));
    loop {
        let got = tokio::select! {
            r = tokio::time::timeout(idle, read_line_limited(&mut reader, MAX_CTL_LINE)) => r,
            _ = kick.notified() => break,
            // сторожу — сами: входящий пакет будит спящий телефон, и он отвечает ping
            _ = keepalive.tick(), if watch => {
                let _ = tx.try_send(line(&ToClient::Pong));
                continue;
            }
        };
        let Ok(Ok(l)) = got else { break };
        let Ok(msg) = serde_json::from_slice::<ToServer>(&l) else { continue };
        match msg {
            ToServer::Open { to, port, tok, dev: to_dev } => {
                if let Err(e) = hub.open(&id, conn, &dev, &to, &to_dev, &port, &tok).await {
                    let _ = tx.try_send(line(&ToClient::Fail { tok, msg: e }));
                }
            }
            ToServer::PairWait { slot } => {
                // ждать новое устройство может только настоящее (не входящее само)
                let r = if quiet { Err("сначала войдите в аккаунт".to_string()) } else { hub.pair_wait(&id, conn, &slot).await };
                if let Err(msg) = r {
                    let _ = tx.try_send(line(&ToClient::PairFail { slot, msg }));
                }
            }
            ToServer::Ring { to, state } => {
                rings.retain(|t| t.elapsed() < Duration::from_secs(60));
                if rings.len() >= RINGS_PER_MIN {
                    continue;
                }
                rings.push(Instant::now());
                let _ = hub.ring(&id, conn, &to, &state).await;
            }
            ToServer::PairCancel => {
                hub.pairs.lock().await.retain(|_, s| s.conn != conn);
            }
            ToServer::PairJoin { slot, tok } => {
                // открытая часть кода — 4 цифры: перебирать их нельзя
                joins.retain(|t| t.elapsed() < Duration::from_secs(60));
                let r = if joins.len() >= PAIR_JOINS_PER_MIN {
                    Err("слишком много попыток — подождите минуту".to_string())
                } else {
                    joins.push(Instant::now());
                    hub.pair_join(&id, conn, &dev, &slot, &tok).await
                };
                if let Err(e) = r {
                    eprintln!("{addr}: {} — код не подошёл: {e}", short(&id));
                    let _ = tx.try_send(line(&ToClient::Fail { tok, msg: e }));
                }
            }
            ToServer::Name { name } => {
                if name_at.is_some_and(|t| t.elapsed() < Duration::from_secs(2)) {
                    continue;
                }
                name_at = Some(Instant::now());
                let changed = {
                    let mut g = hub.clients.lock().await;
                    match g.get_mut(&id).and_then(|l| l.iter_mut().find(|c| c.conn == conn)) {
                        Some(c) if c.name != clean_name(&name) => {
                            c.name = clean_name(&name);
                            true
                        }
                        _ => false,
                    }
                };
                if changed {
                    hub.broadcast_peers().await;
                }
            }
            ToServer::Ping => {
                let _ = tx.try_send(line(&ToClient::Pong));
                if turn_at.elapsed() >= TURN_REFRESH {
                    turn_at = Instant::now();
                    if let Some(turn) = hub.turn_info(&id) {
                        let _ = tx.try_send(line(&ToClient::Turn { turn }));
                    }
                }
            }
            ToServer::Rtt { ms } => {
                // клиент шлёт раз в PING_SECS; чаще — не отвечаем (список бывает большим)
                if rtt_at.is_some_and(|t| t.elapsed() < Duration::from_secs(5)) {
                    continue;
                }
                rtt_at = Some(Instant::now());
                let list: Vec<PeerRtt> = {
                    let mut g = hub.clients.lock().await;
                    if let Some(c) = g.get_mut(&id).and_then(|l| l.iter_mut().find(|c| c.conn == conn)) {
                        c.rtt = ms.min(MAX_RTT_MS);
                    }
                    // у аккаунта с несколькими устройствами — лучший пинг из них
                    g.iter()
                        .filter_map(|(other, l)| {
                            let ms = l.iter().filter(|c| c.conn != conn && !c.quiet && c.rtt > 0).map(|c| c.rtt).min()?;
                            Some(PeerRtt { id: other.clone(), ms })
                        })
                        .take(MAX_CTL_LINE / 96) // строка не длиннее MAX_CTL_LINE
                        .collect()
                };
                let _ = tx.try_send(line(&ToClient::Rtts { list }));
            }
            ToServer::Hello { .. } | ToServer::Unknown => {}
        }
    }
    drop(tx);
    writer.abort();
    hub.pairs.lock().await.retain(|_, s| s.conn != conn);
    let removed = {
        let mut g = hub.clients.lock().await;
        let mut removed = false;
        if let Some(l) = g.get_mut(&id) {
            let before = l.len();
            l.retain(|c| c.conn != conn);
            removed = l.len() != before;
            if l.is_empty() {
                g.remove(&id);
            }
        }
        removed
    };
    if removed {
        eprintln!("{addr}: - {}", short(&id));
        hub.broadcast_peers().await;
    }
}

pub(crate) async fn data(hub: Arc<Hub>, mut sock: TcpStream) {
    let mut head = [0u8; 4 + TOKEN_LEN];
    match tokio::time::timeout(HANDSHAKE_TIMEOUT, sock.read_exact(&mut head)).await {
        Ok(Ok(_)) => {}
        _ => return,
    }
    if &head[..4] != DATA_MAGIC {
        return;
    }
    let Ok(tok) = std::str::from_utf8(&head[4..]).map(str::to_string) else { return };
    if !valid_token(&tok) {
        return;
    }
    // клиент подключается каналом сразу после `open`: запрос мог ещё не дойти
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        let mut p = hub.pending.lock().await;
        if let Some(e) = p.get_mut(&tok) {
            if let Some(w) = e.waiter.take() {
                p.remove(&tok);
                drop(p);
                let _ = w.send(sock);
                return;
            }
            if e.joined {
                return; // третий с тем же токеном
            }
            let (tx, rx) = oneshot::channel();
            e.waiter = Some(tx);
            e.joined = true;
            let (from, from_conn) = (e.from.clone(), e.from_conn);
            drop(p);
            match tokio::time::timeout(PAIR_TIMEOUT, rx).await {
                Ok(Ok(other)) => pump(sock, other).await,
                _ => {
                    hub.pending.lock().await.remove(&tok);
                    hub.send_to_conn(&from, from_conn, &ToClient::Fail { tok, msg: "собеседник не ответил".into() }).await;
                }
            }
            return;
        }
        drop(p);
        if Instant::now() >= deadline {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

pub(crate) fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Переслать байты между двумя концами канала (полузакрытие сохраняется:
/// TLS внутри канала на нём завершает соединение).
pub(crate) async fn pump(a: TcpStream, b: TcpStream) {
    let _ = b.set_nodelay(true);
    let last = Arc::new(AtomicU64::new(now_ms()));
    let (ar, aw) = a.into_split();
    let (br, bw) = b.into_split();
    tokio::join!(half(ar, bw, last.clone()), half(br, aw, last));
}

pub(crate) async fn half(mut r: tokio::net::tcp::OwnedReadHalf, mut w: tokio::net::tcp::OwnedWriteHalf, last: Arc<AtomicU64>) {
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        match tokio::time::timeout(Duration::from_secs(30), r.read(&mut buf)).await {
            Ok(Ok(0)) | Ok(Err(_)) => break,
            Ok(Ok(n)) => {
                last.store(now_ms(), Ordering::Relaxed);
                match tokio::time::timeout(IDLE_TIMEOUT, w.write_all(&buf[..n])).await {
                    Ok(Ok(())) => {}
                    _ => break,
                }
            }
            Err(_) => {
                // тишина в эту сторону — нормально (файл идёт в другую);
                // закрываем, только если молчат обе стороны
                if now_ms().saturating_sub(last.load(Ordering::Relaxed)) >= IDLE_TIMEOUT.as_millis() as u64 {
                    break;
                }
            }
        }
    }
    let _ = w.shutdown().await;
}
