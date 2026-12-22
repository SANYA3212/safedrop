//! Кто закрыл микрофон. Окну SafeDrop микрофон разрешён без вопроса
//! (`on_permission_request` в lib.rs), поэтому «Микрофон заблокирован» значит,
//! что отказала сама Windows (или антивирус) ещё до SafeDrop. Здесь только
//! читаем настройки конфиденциальности Windows и ничего в них не меняем.

/// Что нашли в реестре.
#[derive(Default, Debug, Clone)]
pub struct Found {
    /// Политика `LetAppsAccessMicrophone`: 2 — администратор запретил всем.
    pub policy: Option<u32>,
    /// «Доступ к микрофону на этом устройстве» (HKLM, `Value`).
    pub device: Option<String>,
    /// «Доступ к микрофону» для пользователя (HKCU, `Value`).
    pub user: Option<String>,
    /// «Разрешить классическим приложениям доступ к микрофону» (`NonPackaged`).
    pub desktop: Option<String>,
    /// Отдельные программы, которым запрещён микрофон (имена ключей `C:#...#app.exe`).
    pub denied_apps: Vec<String>,
}

fn deny(v: &Option<String>) -> bool {
    v.as_deref().is_some_and(|s| s.eq_ignore_ascii_case("Deny"))
}

/// Наша ли это программа: сам SafeDrop или движок его окна (WebView2).
fn ours(key: &str) -> bool {
    let k = key.to_ascii_lowercase();
    k.contains("safedrop") || k.contains("msedgewebview2")
}

/// Коды причин по порядку: от самой сильной к самой узкой.
/// `policy`, `device`, `user`, `desktop`, `app`. Пусто — Windows не запрещает,
/// значит, скорее всего, антивирус или микрофон выключен в самом устройстве.
pub fn verdict(f: &Found) -> Vec<&'static str> {
    let mut out = Vec::new();
    if f.policy == Some(2) {
        out.push("policy");
    }
    if deny(&f.device) {
        out.push("device");
    }
    if deny(&f.user) {
        out.push("user");
    }
    if deny(&f.desktop) {
        out.push("desktop");
    }
    if f.denied_apps.iter().any(|k| ours(k)) {
        out.push("app");
    }
    out
}

#[cfg(windows)]
fn read() -> Found {
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::System::Registry::{
        RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, KEY_READ,
        RRF_RT_REG_DWORD, RRF_RT_REG_SZ,
    };
    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
    const STORE: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\CapabilityAccessManager\\ConsentStore\\microphone";
    // SAFETY: строки с нулём на конце, буферы локальные и их размер передан
    unsafe fn text(root: HKEY, path: &str) -> Option<String> {
        let (p, v) = (wide(path), wide("Value"));
        let mut buf = [0u16; 64];
        let mut bytes = std::mem::size_of_val(&buf) as u32;
        let r = RegGetValueW(root, PCWSTR(p.as_ptr()), PCWSTR(v.as_ptr()), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut bytes));
        if r.is_err() {
            return None;
        }
        let n = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..n]))
    }
    let mut f = Found::default();
    // SAFETY: см. выше; открытый ключ закрывается
    unsafe {
        let (p, v) = (wide("SOFTWARE\\Policies\\Microsoft\\Windows\\AppPrivacy"), wide("LetAppsAccessMicrophone"));
        let mut d = 0u32;
        let mut bytes = 4u32;
        if RegGetValueW(HKEY_LOCAL_MACHINE, PCWSTR(p.as_ptr()), PCWSTR(v.as_ptr()), RRF_RT_REG_DWORD, None, Some((&mut d as *mut u32).cast()), Some(&mut bytes)).is_ok() {
            f.policy = Some(d);
        }
        f.device = text(HKEY_LOCAL_MACHINE, STORE);
        f.user = text(HKEY_CURRENT_USER, STORE);
        let np = format!("{STORE}\\NonPackaged");
        f.desktop = text(HKEY_CURRENT_USER, &np);
        let wnp = wide(&np);
        let mut key = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(wnp.as_ptr()), None, KEY_READ, &mut key).is_ok() {
            for i in 0..4000u32 {
                let mut name = [0u16; 512];
                let mut len = name.len() as u32;
                if RegEnumKeyExW(key, i, Some(PWSTR(name.as_mut_ptr())), &mut len, None, None, None, None).is_err() {
                    break;
                }
                let n = String::from_utf16_lossy(&name[..len as usize]);
                if !ours(&n) {
                    continue;
                }
                if deny(&text(key, &n)) {
                    f.denied_apps.push(n);
                }
            }
            let _ = RegCloseKey(key);
        }
    }
    f
}

#[cfg(not(windows))]
fn read() -> Found {
    Found::default()
}

/// Почему Windows не даёт микрофон: список кодов (см. `verdict`).
#[tauri::command]
pub async fn mic_privacy() -> Result<Vec<String>, String> {
    tokio::task::spawn_blocking(|| verdict(&read()).into_iter().map(String::from).collect())
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &str) -> Option<String> {
        Some(v.into())
    }

    #[test]
    fn all_allowed_means_nothing_found() {
        let f = Found { policy: Some(0), device: s("Allow"), user: s("Allow"), desktop: s("Allow"), denied_apps: vec![] };
        assert!(verdict(&f).is_empty());
        assert!(verdict(&Found::default()).is_empty());
    }

    #[test]
    fn names_each_switch() {
        let f = Found { policy: Some(2), device: s("Deny"), user: s("deny"), desktop: s("Deny"), denied_apps: vec![] };
        assert_eq!(verdict(&f), vec!["policy", "device", "user", "desktop"]);
        let f = Found { desktop: s("Deny"), ..Found::default() };
        assert_eq!(verdict(&f), vec!["desktop"]);
    }

    #[test]
    fn only_our_programs_count() {
        let f = Found { denied_apps: vec!["C:#Games#discord.exe".into()], ..Found::default() };
        assert!(verdict(&f).is_empty());
        let f = Found { denied_apps: vec!["C:#Program Files#SafeDrop#safedrop.exe".into()], ..Found::default() };
        assert_eq!(verdict(&f), vec!["app"]);
        let f = Found { denied_apps: vec!["C:#Program Files (x86)#Microsoft#EdgeWebView#Application#1.0#msedgewebview2.exe".into()], ..Found::default() };
        assert_eq!(verdict(&f), vec!["app"]);
    }

    #[test]
    fn force_allow_policy_is_not_a_block() {
        let f = Found { policy: Some(1), ..Found::default() };
        assert!(verdict(&f).is_empty());
    }
}
