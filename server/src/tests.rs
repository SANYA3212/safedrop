//! Тесты сервера (кроме TURN и протокола — они в своих файлах).

use super::*;

fn client(conn: u64, dev: &str, form: &str, quiet: bool, age_s: u64) -> (Client, mpsc::Receiver<String>) {
    let (tx, rx) = mpsc::channel(16);
    let c = Client {
        conn,
        dev: dev.into(),
        form: form.into(),
        quiet,
        since: Instant::now() - Duration::from_secs(age_s),
        tx,
        kick: Arc::new(Notify::new()),
        name: format!("n{conn}"),
        ver: "1".into(),
        rtt: 0,
        peers_due: false,
    };
    (c, rx)
}

fn hub() -> Hub {
    Hub {
        clients: Mutex::new(HashMap::new()),
        pending: Mutex::new(HashMap::new()),
        pairs: Mutex::new(HashMap::new()),
        next_conn: AtomicU64::new(100),
        password: String::new(),
        max_clients: 10,
        turn: None,
        peers_kick: Notify::new(),
        peers_changed: std::sync::atomic::AtomicBool::new(false),
    }
}

#[test]
fn primary_prefers_desktop_then_oldest() {
    let (a, _ra) = client(1, "aaaaaaaa", FORM_PHONE, false, 100);
    let (b, _rb) = client(2, "bbbbbbbb", FORM_DESKTOP, false, 5);
    let (c, _rc) = client(3, "cccccccc", FORM_DESKTOP, false, 50);
    let list = vec![a, b, c];
    assert_eq!(primary(&list).unwrap().conn, 3);
    assert_eq!(pick(&list, "").unwrap().conn, 3);
    assert_eq!(pick(&list, "aaaaaaaa").unwrap().conn, 1);
    assert!(pick(&list, "dddddddd").is_none());
    // старая версия (dev пусто) — точное совпадение важнее основного
    let (d, _rd) = client(4, "", "", false, 1);
    let list2 = vec![list.into_iter().next().unwrap(), d];
    assert_eq!(pick(&list2, "").unwrap().conn, 4);
}

#[test]
fn peer_list_shows_siblings_and_hides_quiet() {
    let me = "a".repeat(64);
    let friend = "b".repeat(64);
    let lurker = "c".repeat(64);
    let mut g: HashMap<String, Vec<Client>> = HashMap::new();
    let (pc, _r1) = client(1, "11111111", FORM_DESKTOP, false, 10);
    let (ph, _r2) = client(2, "22222222", FORM_PHONE, false, 5);
    let (fr, _r3) = client(3, "", "", false, 5);
    let (lk, _r4) = client(4, "44444444", FORM_PHONE, true, 5);
    g.insert(me.clone(), vec![pc, ph]);
    g.insert(friend.clone(), vec![fr]);
    g.insert(lurker.clone(), vec![lk]);
    let for_pc = peers_for(&g, 1);
    let mine = for_pc.iter().find(|p| p.id == me).expect("свой телефон виден ПК");
    assert_eq!(mine.devs.len(), 1);
    assert_eq!(mine.devs[0].dev, "22222222");
    assert!(for_pc.iter().any(|p| p.id == friend));
    assert!(!for_pc.iter().any(|p| p.id == lurker), "входящий по коду не виден");
    let for_friend = peers_for(&g, 3);
    let acc = for_friend.iter().find(|p| p.id == me).unwrap();
    assert_eq!(acc.devs.len(), 2);
    assert_eq!(acc.name, "n1", "имя — основного устройства (ПК)");
    assert!(!for_friend.iter().any(|p| p.id == friend), "себя без других устройств не видно");
}

#[test]
fn peer_list_line_never_exceeds_limit_and_keeps_own_devices() {
    let me = "a".repeat(64);
    let mut g: HashMap<String, Vec<Client>> = HashMap::new();
    let mut keep = Vec::new();
    let (pc, r1) = client(1, "11111111", FORM_DESKTOP, false, 10);
    let (ph, r2) = client(2, "22222222", FORM_PHONE, false, 5);
    keep.push(r1);
    keep.push(r2);
    g.insert(me.clone(), vec![pc, ph]);
    for i in 0..600u64 {
        let (mut c, r) = client(100 + i, &format!("{:032x}", i), FORM_DESKTOP, false, 1);
        c.name = "я".repeat(64);
        c.ver = "v".repeat(64);
        keep.push(r);
        g.insert(format!("{:064x}", i + 1), vec![c]);
    }
    let l = peers_line(&g, 1);
    assert!(l.len() <= MAX_CTL_LINE, "{}", l.len());
    let m: ToClient = serde_json::from_str(l.trim()).unwrap();
    let ToClient::Peers { list } = m else { panic!("не список") };
    assert!(list.len() > 50 && list.len() < 600);
    assert_eq!(list[0].id, me, "свой телефон — первым");
}

#[tokio::test]
async fn open_routes_to_device_and_to_own_sibling() {
    let h = hub();
    let me = "a".repeat(64);
    let friend = "b".repeat(64);
    let (pc, mut rpc) = client(1, "11111111", FORM_DESKTOP, false, 10);
    let (ph, mut rph) = client(2, "22222222", FORM_PHONE, false, 5);
    let (fr, _rfr) = client(3, "33333333", FORM_DESKTOP, false, 5);
    h.clients.lock().await.insert(me.clone(), vec![pc, ph]);
    h.clients.lock().await.insert(friend.clone(), vec![fr]);
    let tok = |c: char| c.to_string().repeat(32);
    // друг — на телефон
    h.open(&friend, 3, "33333333", &me, "22222222", PORT_SIG, &tok('1')).await.unwrap();
    let m: ToClient = serde_json::from_str(rph.try_recv().unwrap().trim()).unwrap();
    assert_eq!(m, ToClient::Incoming { from: friend.clone(), port: PORT_SIG.into(), tok: tok('1'), dev: "33333333".into() });
    // старая версия без dev — на основное (ПК)
    h.open(&friend, 3, "33333333", &me, "", PORT_SIG, &tok('2')).await.unwrap();
    assert!(rpc.try_recv().is_ok());
    // своё другое устройство — можно, себе — нельзя, без dev — нельзя
    h.open(&me, 1, "11111111", &me, "22222222", PORT_SIG, &tok('3')).await.unwrap();
    assert!(rph.try_recv().is_ok());
    assert!(h.open(&me, 1, "11111111", &me, "11111111", PORT_SIG, &tok('4')).await.is_err());
    assert!(h.open(&me, 1, "11111111", &me, "", PORT_SIG, &tok('5')).await.is_err());
    // порт сопряжения обычным open не открыть
    assert!(h.open(&friend, 3, "33333333", &me, "", PORT_PAIR, &tok('6')).await.is_err());
    assert!(h.open(&friend, 3, "33333333", &me, "99999999", PORT_SIG, &tok('7')).await.is_err());
}

#[tokio::test]
async fn ring_reaches_every_session_including_watcher() {
    let h = hub();
    let me = "a".repeat(64);
    let friend = "b".repeat(64);
    let (pc, mut rpc) = client(1, "11111111", FORM_DESKTOP, false, 10);
    let (watcher, mut rw) = client(2, "22222222", FORM_PHONE, true, 5);
    let (fr, mut rfr) = client(3, "33333333", FORM_DESKTOP, false, 5);
    h.clients.lock().await.insert(me.clone(), vec![pc, watcher]);
    h.clients.lock().await.insert(friend.clone(), vec![fr]);
    h.ring(&friend, 3, &me, "").await.unwrap();
    for rx in [&mut rpc, &mut rw] {
        let m: ToClient = serde_json::from_str(rx.try_recv().unwrap().trim()).unwrap();
        assert_eq!(m, ToClient::Ring { from: friend.clone(), name: "n3".into(), state: String::new() });
    }
    assert!(rfr.try_recv().is_err(), "себе — нет");
    // сторож отклоняет: звонящий получает decline от аккаунта сторожа
    h.ring(&me, 2, &friend, RING_DECLINE).await.unwrap();
    let m: ToClient = serde_json::from_str(rfr.try_recv().unwrap().trim()).unwrap();
    assert!(matches!(m, ToClient::Ring { ref from, ref state, .. } if *from == me && state == RING_DECLINE));
    assert!(h.ring(&friend, 3, &me, "boom").await.is_err());
    assert!(h.ring(&friend, 3, "nope", "").await.is_err());
    // каналы к сторожу (quiet) не открываются
    assert!(h.open(&friend, 3, "33333333", &me, "22222222", PORT_SIG, &"9".repeat(32)).await.is_err());
}

#[tokio::test]
async fn pairing_code_is_single_use() {
    let h = hub();
    let me = "a".repeat(64);
    let newbie = "d".repeat(64);
    let (pc, mut rpc) = client(1, "11111111", FORM_DESKTOP, false, 10);
    let (nb, _rnb) = client(2, "22222222", FORM_PHONE, true, 1);
    h.clients.lock().await.insert(me.clone(), vec![pc]);
    h.clients.lock().await.insert(newbie.clone(), vec![nb]);
    h.pair_wait(&me, 1, "0420").await.unwrap();
    assert!(h.pair_wait(&newbie, 2, "0420").await.is_err(), "чужой код не перехватить");
    assert!(h.pair_wait(&me, 1, "42").await.is_err());
    let tok = "e".repeat(32);
    h.pair_join(&newbie, 2, "22222222", "0420", &tok).await.unwrap();
    let m: ToClient = serde_json::from_str(rpc.try_recv().unwrap().trim()).unwrap();
    assert_eq!(m, ToClient::Incoming { from: newbie.clone(), port: PORT_PAIR.into(), tok: tok.clone(), dev: "22222222".into() });
    // вторая попытка с тем же кодом — нет
    assert!(h.pair_join(&newbie, 2, "22222222", "0420", &"f".repeat(32)).await.is_err());
    // новый код того же устройства заменяет старый
    h.pair_wait(&me, 1, "1111").await.unwrap();
    h.pair_wait(&me, 1, "2222").await.unwrap();
    assert!(!h.pairs.lock().await.contains_key("1111"));
}
