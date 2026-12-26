//! Шифрование данных SafeDrop на диске (Windows).
//!
//! Файлы в папке программы (чаты, картинки, контакты, настройки, ключ
//! устройства, пароль сервера) шифруются AES-256-GCM. Ключ случайный, свой у
//! каждой папки данных, лежит рядом в `data.key` и сам закрыт DPAPI: открыть
//! его может только та же учётная запись Windows. Это защищает от чтения с
//! диска (другой пользователь, вынутый диск, копия папки), но не от программы,
//! запущенной от имени самого пользователя.
//!
//! Файл: `SDENC1` + 12 байт nonce + шифротекст с тегом. Файл без этой метки —
//! старый, открытый: он читается как есть и шифруется при запуске
//! (`encrypt_existing`). На Android и Linux ключа нет, и всё пишется открыто.

use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use ring::rand::{SecureRandom, SystemRandom};
use std::io::{Error, ErrorKind, Result};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

const MAGIC: &[u8] = b"SDENC1";
const NONCE: usize = 12;
#[cfg(any(windows, test))]
const KEY_FILE: &str = "data.key";
/// Вторая копия: без ключа не прочитать ничего, один битый файл не должен
/// стоить всей истории.
#[cfg(any(windows, test))]
const KEY_COPY: &str = "data.key.bak";

static KEY: OnceLock<LessSafeKey> = OnceLock::new();

#[cfg(any(windows, test))]
fn make_key(raw: &[u8]) -> Option<LessSafeKey> {
    UnboundKey::new(&AES_256_GCM, raw).ok().map(LessSafeKey::new)
}

fn seal(key: &LessSafeKey, data: &[u8]) -> Result<Vec<u8>> {
    let mut nonce = [0u8; NONCE];
    SystemRandom::new().fill(&mut nonce).map_err(|_| Error::other("no random"))?;
    let mut body = data.to_vec();
    key.seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::empty(), &mut body)
        .map_err(|_| Error::other("encrypt failed"))?;
    let mut out = Vec::with_capacity(MAGIC.len() + NONCE + body.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&body);
    Ok(out)
}

fn is_sealed(data: &[u8]) -> bool {
    data.starts_with(MAGIC)
}

fn open(key: Option<&LessSafeKey>, data: Vec<u8>) -> Result<Vec<u8>> {
    if !is_sealed(&data) {
        return Ok(data);
    }
    let bad = || Error::new(ErrorKind::InvalidData, "не удалось расшифровать файл");
    let key = key.ok_or_else(bad)?;
    let head = MAGIC.len() + NONCE;
    if data.len() < head {
        return Err(bad());
    }
    let nonce = Nonce::try_assume_unique_for_key(&data[MAGIC.len()..head]).map_err(|_| bad())?;
    let mut body = data[head..].to_vec();
    let len = key.open_in_place(nonce, Aad::empty(), &mut body).map_err(|_| bad())?.len();
    body.truncate(len);
    Ok(body)
}

/// Данные для записи на диск: зашифрованные, если ключ есть.
pub fn encode(data: &[u8]) -> Result<Vec<u8>> {
    match KEY.get() {
        Some(k) => seal(k, data),
        None => Ok(data.to_vec()),
    }
}

/// Прочитать файл данных. Не расшифровался — `InvalidData`, а не «файла нет».
pub fn read(path: &Path) -> Result<Vec<u8>> {
    open(KEY.get(), std::fs::read(path)?)
}

pub fn read_to_string(path: &Path) -> Result<String> {
    String::from_utf8(read(path)?).map_err(|e| Error::new(ErrorKind::InvalidData, e))
}

/// Записать файл данных (не атомарно: вызывающий сам пишет во временный).
pub fn write(path: &Path, data: impl AsRef<[u8]>) -> Result<()> {
    std::fs::write(path, encode(data.as_ref())?)
}

/// Подготовить ключ. До чтения любых данных. Ошибка — ключ есть, но не
/// открывается: продолжать нельзя, иначе пустые данные записались бы поверх.
#[cfg(windows)]
pub fn init(app_dir: &Path) -> std::result::Result<(), String> {
    let raw = load_or_create(app_dir, dpapi::protect, dpapi::unprotect)?;
    if let Some(k) = raw.as_deref().and_then(make_key) {
        let _ = KEY.set(k);
    }
    Ok(())
}

/// Ключ папки: открыть существующий или создать. `Ok(None)` — система не дала
/// зашифровать новый ключ: работаем как раньше, без шифрования.
#[cfg(any(windows, test))]
fn load_or_create(
    dir: &Path,
    protect: impl Fn(&[u8]) -> Option<Vec<u8>>,
    unprotect: impl Fn(&[u8]) -> Option<Vec<u8>>,
) -> std::result::Result<Option<Vec<u8>>, String> {
    let (main, copy) = (dir.join(KEY_FILE), dir.join(KEY_COPY));
    let get = |p: &Path| std::fs::read(p).ok().and_then(|b| unprotect(&b)).filter(|k| k.len() == 32);
    let existing = || -> Option<Vec<u8>> {
        if let Some(k) = get(&main) {
            if get(&copy).as_ref() != Some(&k) {
                let _ = std::fs::copy(&main, &copy);
            }
            return Some(k);
        }
        let k = get(&copy)?;
        let _ = std::fs::copy(&copy, &main);
        Some(k)
    };
    if let Some(k) = existing() {
        return Ok(Some(k));
    }
    if main.exists() || copy.exists() || has_sealed(dir) {
        return Err("ключ данных не открывается".into());
    }
    let mut raw = vec![0u8; 32];
    SystemRandom::new().fill(&mut raw).map_err(|_| "нет случайных чисел".to_string())?;
    let Some(blob) = protect(&raw).filter(|b| unprotect(b).as_ref() == Some(&raw)) else {
        return Ok(None);
    };
    // второй запуск SafeDrop в ту же секунду (меню Проводника) не должен
    // подменить ключ: готовый файл ставится, только если ключа ещё нет
    let tmp = dir.join(format!("{KEY_FILE}.{}.tmp", std::process::id()));
    let put = write_synced(&tmp, &blob).and_then(|()| std::fs::hard_link(&tmp, &main));
    let _ = std::fs::remove_file(&tmp);
    match put {
        Ok(()) => {
            let _ = write_synced(&copy, &blob);
            Ok(Some(raw))
        }
        Err(e) if e.kind() == ErrorKind::AlreadyExists => existing().map(Some).ok_or_else(|| "ключ данных не открывается".into()),
        // диск без жёстких ссылок (FAT): папка данных на флешке — без шифрования
        Err(_) => Ok(None),
    }
}

#[cfg(any(windows, test))]
fn write_synced(path: &Path, data: &[u8]) -> Result<()> {
    use std::io::Write;
    let mut f = std::fs::File::create(path)?;
    f.write_all(data)?;
    f.sync_all()
}

/// В папке уже есть зашифрованные файлы (а ключа нет — его удалили).
#[cfg(any(windows, test))]
fn has_sealed(dir: &Path) -> bool {
    use std::io::Read;
    core_files(dir).iter().any(|p| {
        let mut head = [0u8; MAGIC.len()];
        std::fs::File::open(p).and_then(|mut f| f.read_exact(&mut head)).is_ok() && head == MAGIC
    })
}

const FILES: [&str; 10] = [
    "settings.json", "peers.json", "history.json", "groups.json", "group-sync.json",
    "call-history.json", "server.json", "pins.json", "own-sync.json", "quic_key.der",
];

fn with_ext(dir: &Path, ext: &str) -> Vec<PathBuf> {
    std::fs::read_dir(dir)
        .map(|rd| rd.flatten().map(|e| e.path()).filter(|p| p.is_file() && p.extension().is_some_and(|x| x == ext)).collect())
        .unwrap_or_default()
}

/// Файлы, которые SafeDrop переписывает на ходу.
fn core_files(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = FILES.iter().map(|f| dir.join(f)).filter(|p| p.is_file()).collect();
    v.extend(with_ext(&dir.join("chats"), "json"));
    v
}

/// Файлы, которые после записи не меняются: картинки и старые копии.
fn still_files(dir: &Path) -> Vec<PathBuf> {
    let mut v = Vec::new();
    for ext in ["png", "jpg", "gif", "webp"] {
        v.extend(with_ext(&dir.join("media"), ext));
    }
    v.extend(with_ext(&dir.join("chats"), "bad"));
    if let Ok(rd) = std::fs::read_dir(dir) {
        for e in rd.flatten() {
            let name = e.file_name().to_string_lossy().to_string();
            if e.path().is_file() && (name.starts_with("chats.json.old") || name.ends_with(".before-merge.json") || name == "quic_key.der.old") {
                v.push(e.path());
            }
        }
    }
    v
}

/// Зашифровать один старый файл: рядом пишется новый, читается обратно, и
/// только потом подменяет старый.
fn seal_file(key: &LessSafeKey, path: &Path) -> Result<bool> {
    let data = std::fs::read(path)?;
    if data.is_empty() || is_sealed(&data) {
        return Ok(false);
    }
    let name = path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let tmp = path.with_file_name(format!(".{name}.enc.tmp"));
    let done = (|| {
        use std::io::Write;
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(&seal(key, &data)?)?;
        f.sync_all()?;
        drop(f);
        if open(Some(key), std::fs::read(&tmp)?)? != data {
            return Err(Error::other("проверка не сошлась"));
        }
        std::fs::rename(&tmp, path)
    })();
    if done.is_err() {
        let _ = std::fs::remove_file(&tmp);
    }
    done.map(|()| true)
}

/// Зашифровать то, что осталось от прошлых версий. Вызывать, когда запущен
/// только один SafeDrop и ещё никто не пишет на диск; картинки и старые копии
/// шифруются в фоне.
pub fn encrypt_existing(app_dir: &Path) {
    let Some(key) = KEY.get() else { return };
    let run = |files: Vec<PathBuf>| {
        for p in files {
            if let Err(e) = seal_file(key, &p) {
                eprintln!("SafeDrop: не зашифрован {}: {e}", p.display());
            }
        }
    };
    run(core_files(app_dir));
    let dir = app_dir.to_path_buf();
    std::thread::spawn(move || run(still_files(&dir)));
}

/// Ключ не открылся: спросить, начать ли заново. Старая папка не удаляется,
/// а получает другое имя. `false` — выйти, ничего не трогая.
#[cfg(windows)]
pub fn ask_start_over(app_dir: &Path) -> bool {
    // настройки тоже не читаются, поэтому язык неизвестен — пишем на обоих
    let text = "Не удалось открыть данные SafeDrop: они зашифрованы для другой учётной записи Windows, или ключ повреждён.\n\n\
        «Да» — начать заново. Старые данные останутся рядом, в папке с пометкой locked.\n\
        «Нет» — закрыть SafeDrop и ничего не менять.\n\n\
        SafeDrop cannot open its data: it is encrypted for another Windows account, or the key is damaged.\n\n\
        Yes: start over. The old data stays next to it in a folder marked \"locked\".\n\
        No: close SafeDrop and change nothing.";
    let yes = rfd::MessageDialog::new()
        .set_title("SafeDrop")
        .set_level(rfd::MessageLevel::Warning)
        .set_description(text)
        .set_buttons(rfd::MessageButtons::YesNo)
        .show()
        == rfd::MessageDialogResult::Yes;
    if !yes {
        return false;
    }
    let ts = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let name = app_dir.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    std::fs::rename(app_dir, app_dir.with_file_name(format!("{name}.locked-{ts}"))).is_ok()
        && std::fs::create_dir_all(app_dir).is_ok()
}

#[cfg(windows)]
mod dpapi {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};

    fn blob(data: &[u8]) -> CRYPT_INTEGER_BLOB {
        CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr() as *mut u8 }
    }

    /// Забрать ответ Windows и освободить её память.
    fn take(out: CRYPT_INTEGER_BLOB) -> Option<Vec<u8>> {
        if out.pbData.is_null() {
            return None;
        }
        // SAFETY: при успехе Windows вернула cbData байт, выделенных LocalAlloc
        unsafe {
            let v = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
            let _ = LocalFree(Some(HLOCAL(out.pbData as *mut _)));
            Some(v)
        }
    }

    pub fn protect(data: &[u8]) -> Option<Vec<u8>> {
        let (input, mut out) = (blob(data), CRYPT_INTEGER_BLOB::default());
        // SAFETY: входные данные живут до конца вызова и не изменяются
        unsafe { CryptProtectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out) }.ok()?;
        take(out)
    }

    pub fn unprotect(data: &[u8]) -> Option<Vec<u8>> {
        let (input, mut out) = (blob(data), CRYPT_INTEGER_BLOB::default());
        // SAFETY: см. protect
        unsafe { CryptUnprotectData(&input, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out) }.ok()?;
        take(out)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key() -> LessSafeKey {
        make_key(&[7u8; 32]).unwrap()
    }
    // «DPAPI» для тестов: метка пользователя спереди
    fn wrap(d: &[u8]) -> Option<Vec<u8>> {
        Some([b"me:".as_slice(), d].concat())
    }
    fn unwrap_me(d: &[u8]) -> Option<Vec<u8>> {
        d.strip_prefix(b"me:".as_slice()).map(|x| x.to_vec())
    }

    #[test]
    fn sealed_data_opens_only_with_the_same_key_and_unchanged() {
        let secret = "привет".as_bytes();
        let sealed = seal(&key(), secret).unwrap();
        assert!(!sealed.windows(secret.len()).any(|w| w == secret));
        assert_ne!(sealed, seal(&key(), secret).unwrap());
        assert_eq!(open(Some(&key()), sealed.clone()).unwrap(), secret);
        assert_eq!(open(None, sealed.clone()).unwrap_err().kind(), ErrorKind::InvalidData);
        assert!(open(make_key(&[8u8; 32]).as_ref(), sealed.clone()).is_err());
        let mut bad = sealed.clone();
        *bad.last_mut().unwrap() ^= 1;
        assert!(open(Some(&key()), bad).is_err());
        assert!(open(Some(&key()), sealed[..10].to_vec()).is_err());
        // файлы прошлых версий читаются как есть
        assert_eq!(open(Some(&key()), b"{}".to_vec()).unwrap(), b"{}");
    }

    #[test]
    fn data_key_survives_restart_and_a_damaged_copy() {
        let d = tempfile::tempdir().unwrap();
        let k = load_or_create(d.path(), wrap, unwrap_me).unwrap().unwrap();
        assert_eq!(load_or_create(d.path(), wrap, unwrap_me).unwrap().unwrap(), k);
        std::fs::write(d.path().join(KEY_FILE), b"broken").unwrap();
        assert_eq!(load_or_create(d.path(), wrap, unwrap_me).unwrap().unwrap(), k);
        assert_eq!(std::fs::read(d.path().join(KEY_FILE)).unwrap(), wrap(&k).unwrap());
    }

    #[test]
    fn foreign_or_lost_key_is_an_error_not_a_new_key() {
        let d = tempfile::tempdir().unwrap();
        load_or_create(d.path(), wrap, unwrap_me).unwrap();
        let before = std::fs::read(d.path().join(KEY_FILE)).unwrap();
        assert!(load_or_create(d.path(), wrap, |_| None).is_err());
        assert_eq!(std::fs::read(d.path().join(KEY_FILE)).unwrap(), before);
        // ключ удалили, а зашифрованные файлы остались
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("peers.json"), seal(&key(), b"[]").unwrap()).unwrap();
        assert!(load_or_create(d.path(), wrap, unwrap_me).is_err());
    }

    #[test]
    fn no_system_encryption_means_plain_files_as_before() {
        let d = tempfile::tempdir().unwrap();
        assert!(load_or_create(d.path(), |_| None, unwrap_me).unwrap().is_none());
        assert!(!d.path().join(KEY_FILE).exists());
    }

    #[test]
    fn old_files_are_found_and_sealed_once() {
        let d = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(d.path().join("chats")).unwrap();
        std::fs::create_dir_all(d.path().join("media")).unwrap();
        let files = ["server.json", "quic_key.der", "chats/a.json", "media/b.png", "chats.json.old", "peers.before-merge.json"];
        for f in files {
            std::fs::write(d.path().join(f), f.as_bytes()).unwrap();
        }
        std::fs::write(d.path().join("quic_cert.der"), b"public").unwrap();
        let mut all = core_files(d.path());
        all.extend(still_files(d.path()));
        assert_eq!(all.len(), files.len());
        for p in &all {
            assert!(seal_file(&key(), p).unwrap());
            assert!(!seal_file(&key(), p).unwrap());
        }
        for f in files {
            assert_eq!(open(Some(&key()), std::fs::read(d.path().join(f)).unwrap()).unwrap(), f.as_bytes());
        }
    }

    #[cfg(windows)]
    #[test]
    fn windows_protects_the_key() {
        let raw = [9u8; 32];
        let blob = dpapi::protect(&raw).unwrap();
        assert!(!blob.windows(32).any(|w| w == raw));
        assert_eq!(dpapi::unprotect(&blob).unwrap(), raw);
        assert!(dpapi::unprotect(b"junk").is_none());
    }
}
