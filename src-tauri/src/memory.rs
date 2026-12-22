//! Память: то, что SafeDrop может не держать.
//!
//! - `ui_memory` — окном не пользуются: просим WebView2 отдать кэши (скрипты,
//!   чат и уведомления продолжают работать), потом возвращаем обычный режим.
//! - `light_bg_video` — видео для фона больше или чаще, чем выбрано в
//!   «Оформлении» (по умолчанию 720p и 30 кадров):
//!   видеокарта держит распакованные кадры целиком, и ролик 4K занимает сотни
//!   мегабайт, хотя показывается в окне. Windows делает из него копию без звука
//!   (`bg-cache/` в папке данных), оригинал не трогаем. Не вышло — играет
//!   оригинал, как раньше. Пережимает отдельный процесс (`child`): кодеки
//!   Windows остаются в памяти программы, пока она не закроется.

use std::path::{Path, PathBuf};

/// Выбор из настроек: высота кадра и кадров в секунду, 0 — как в файле.
#[cfg(windows)]
#[derive(Clone, Copy, Debug)]
struct Limit {
    height: u32,
    fps: u32,
}
#[cfg(windows)]
impl Limit {
    /// Только значения из списка: на них рассчитаны размер и качество копии.
    fn new(height: u32, fps: u32) -> Self {
        Limit {
            height: if matches!(height, 0 | 480 | 720 | 1080) { height } else { 720 },
            fps: if matches!(fps, 0 | 15 | 24 | 30 | 60) { fps } else { 30 },
        }
    }
}
/// `safedrop.exe --light-bg-video <ролик> <папка> <высота> <кадры>` — только
/// сделать копию.
#[cfg(windows)]
const CHILD_ARG: &str = "--light-bg-video";
/// Длинный ролик пережимать слишком долго — оставляем как есть.
#[cfg(windows)]
const MAX_SECS: u64 = 180;

pub fn cache_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("bg-cache")
}

/// Окном не пользуются (`low`) или снова открыли.
#[tauri::command]
pub async fn ui_memory(app: tauri::AppHandle, low: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        use tauri::Manager;
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows::core::Interface;
        let w = app.get_webview_window("main").ok_or("no main window")?;
        w.with_webview(move |wv| unsafe {
            // старый WebView2 этого не умеет — тогда просто ничего не меняется
            let Ok(view) = wv.controller().CoreWebView2().and_then(|c| c.cast::<ICoreWebView2_19>()) else { return };
            let _ = view.SetMemoryUsageTargetLevel(if low {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
            } else {
                COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
            });
        })
        .map_err(|e| e.to_string())?;
    }
    #[cfg(not(windows))]
    let _ = (app, low);
    Ok(())
}

/// Какой файл играть на фоне: облегчённая копия или сам `path`.
#[tauri::command]
pub async fn light_bg_video(state: tauri::State<'_, crate::AppState>, path: String, height: u32, fps: u32) -> Result<String, String> {
    #[cfg(windows)]
    {
        let limit = Limit::new(height, fps);
        if limit.height == 0 && limit.fps == 0 {
            return Ok(path);
        }
        // по одному: тема применяется часто, два пережатия сразу не нужны
        static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        let _one = BUSY.lock().await;
        let dir = cache_dir(&state.app_dir);
        let src = PathBuf::from(&path);
        let Ok(ready) = ready_path(&src, &dir, limit) else { return Ok(path) };
        if !ready.is_file() && !ready.with_extension("none").is_file() {
            let exe = std::env::current_exe().map_err(|e| e.to_string())?;
            let mut job = tokio::process::Command::new(exe);
            job.arg(CHILD_ARG).arg(&src).arg(&dir).args([limit.height.to_string(), limit.fps.to_string()]);
            job.creation_flags(0x0800_0000 | 0x4000).kill_on_drop(true); // без консоли, приоритет ниже обычного
            let done = tokio::time::timeout(std::time::Duration::from_secs(600), job.status()).await;
            if !matches!(done, Ok(Ok(s)) if s.success()) {
                eprintln!("SafeDrop: видеофон играет без уменьшения");
            }
        }
        if ready.is_file() {
            return Ok(ready.to_string_lossy().to_string());
        }
    }
    #[cfg(not(windows))]
    let _ = (state, height, fps);
    Ok(path)
}

/// Запуск с `CHILD_ARG`: сделать копию и выйти. `true` — это был такой запуск.
#[cfg(windows)]
pub fn child() -> bool {
    let mut args = std::env::args_os().skip(1);
    if args.next().is_none_or(|a| a != CHILD_ARG) {
        return false;
    }
    let (Some(src), Some(dir)) = (args.next().map(PathBuf::from), args.next().map(PathBuf::from)) else { return true };
    let mut num = || args.next().and_then(|a| a.to_str()?.parse().ok()).unwrap_or(u32::MAX);
    let limit = Limit::new(num(), num());
    match light_copy(&src, &dir, limit) {
        Ok(Some(_)) => {}
        // копия не нужна — запомнить, чтобы не проверять при каждом запуске
        Ok(None) => {
            if let Ok(p) = ready_path(&src, &dir, limit) {
                let _ = std::fs::create_dir_all(&dir);
                let _ = std::fs::write(p.with_extension("none"), b"");
            }
        }
        Err(_) => std::process::exit(1),
    }
    true
}

/// Где лежит копия ролика. Сменился файл или выбор в настройках — имя другое.
#[cfg(windows)]
fn ready_path(src: &Path, dir: &Path, limit: Limit) -> Result<PathBuf, String> {
    use sha2::{Digest, Sha256};
    let meta = std::fs::metadata(src).map_err(|e| e.to_string())?;
    let changed = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
    let key = Sha256::digest(format!("{}|{}|{changed}|{}@{}", src.display(), meta.len(), limit.height, limit.fps));
    let name: String = key.iter().take(16).map(|b| format!("{b:02x}")).collect();
    Ok(dir.join(format!("{name}.mp4")))
}

/// Частота копии: не больше `max`. `None` — у ролика и так не больше.
#[cfg(windows)]
fn cap_fps(num: u32, den: u32, max: u32) -> Option<(u32, u32)> {
    (max > 0 && den > 0 && num as u64 > max as u64 * den as u64 + den as u64 / 2).then_some((max, 1))
}

/// Размер копии: вписать в 16:9 нужной высоты (вертикальное — в 9:16), чётные
/// стороны. `None` — ролик и так не больше.
#[cfg(windows)]
fn fit(w: u32, h: u32, height: u32) -> Option<(u32, u32)> {
    if w == 0 || h == 0 || height == 0 {
        return None;
    }
    let wide = (height * 16).div_ceil(9).next_multiple_of(2);
    let (mw, mh) = if w >= h { (wide, height) } else { (height, wide) };
    if w <= mw && h <= mh {
        return None;
    }
    let k = (mw as f64 / w as f64).min(mh as f64 / h as f64);
    let even = |v: f64| ((v / 2.0).round() as u32 * 2).max(2);
    Some((even(w as f64 * k), even(h as f64 * k)))
}

/// `Ok(None)` — копия не нужна.
#[cfg(windows)]
fn light_copy(src: &Path, dir: &Path, limit: Limit) -> Result<Option<PathBuf>, String> {
    use windows::core::HSTRING;
    use windows::Media::MediaProperties::{MediaEncodingProfile, VideoEncodingQuality};
    use windows::Media::Transcoding::MediaTranscoder;
    use windows::Storage::StorageFile;

    let ready = ready_path(src, dir, limit)?;
    if ready.is_file() {
        return Ok(Some(ready));
    }

    let err = |e: windows::core::Error| e.to_string();
    let plain = src.to_string_lossy().replace('/', "\\");
    let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(plain)).and_then(|o| o.join()).map_err(err)?;
    let info = file.Properties().and_then(|p| p.GetVideoPropertiesAsync()).and_then(|o| o.join()).map_err(err)?;
    let (sw, sh) = (info.Width().map_err(err)?, info.Height().map_err(err)?);
    let rate = MediaEncodingProfile::CreateFromFileAsync(&file)
        .and_then(|o| o.join())
        .and_then(|p| p.Video()?.FrameRate())
        .and_then(|r| Ok((r.Numerator()?, r.Denominator()?)))
        .unwrap_or((0, 0));
    let (size, fps) = (fit(sw, sh, limit.height), cap_fps(rate.0, rate.1, limit.fps));
    if size.is_none() && fps.is_none() {
        return Ok(None);
    }
    let (w, h) = size.unwrap_or((sw & !1, sh & !1));
    let secs = std::time::Duration::from(info.Duration().map_err(err)?).as_secs();
    if secs > MAX_SECS {
        return Ok(None);
    }

    let profile = MediaEncodingProfile::CreateMp4(VideoEncodingQuality::HD1080p).map_err(err)?;
    profile.SetAudio(None).map_err(err)?; // фон всегда без звука
    let video = profile.Video().map_err(err)?;
    video.SetWidth(w).map_err(err)?;
    video.SetHeight(h).map_err(err)?;
    // ролик на 24 или 25 кадров таким и остаётся: лишние кадры — это рывки
    let (num, den) = fps.unwrap_or(if rate.0 > 0 && rate.1 > 0 { rate } else { (30, 1) });
    // 720p и 30 кадров — около 5 Мбит/с, остальное — по числу точек
    let bits = w as u64 * h as u64 * num as u64 / den as u64 * 18 / 100;
    video.SetBitrate(bits.clamp(1_500_000, 30_000_000) as u32).map_err(err)?;
    let out_rate = video.FrameRate().map_err(err)?;
    out_rate.SetNumerator(num).map_err(err)?;
    out_rate.SetDenominator(den).map_err(err)?;

    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = ready.with_extension("tmp.mp4");
    let made = (|| {
        std::fs::write(&tmp, b"").map_err(|e| e.to_string())?;
        let out = StorageFile::GetFileFromPathAsync(&HSTRING::from(tmp.as_os_str())).and_then(|o| o.join()).map_err(err)?;
        let coder = MediaTranscoder::new().map_err(err)?;
        coder.SetHardwareAccelerationEnabled(true).map_err(err)?;
        let job = coder.PrepareFileTranscodeAsync(&file, &out, &profile).and_then(|o| o.join()).map_err(err)?;
        if !job.CanTranscode().map_err(err)? {
            return Err(format!("Windows не может пережать этот файл ({:?})", job.FailureReason().map_err(err)?));
        }
        job.TranscodeAsync().and_then(|o| o.join()).map_err(err)
    })();
    // недописанный файл (ошибка, выключили ПК) под готовым именем не появится
    if let Err(e) = made.and_then(|()| std::fs::rename(&tmp, &ready).map_err(|e| e.to_string())) {
        let _ = std::fs::remove_file(&tmp);
        return Err(e);
    }
    // копии прежних фонов больше не нужны (занятый файл удалится в следующий раз)
    for f in std::fs::read_dir(dir).into_iter().flatten().flatten() {
        if f.path() != ready {
            let _ = std::fs::remove_file(f.path());
        }
    }
    Ok(Some(ready))
}

#[cfg(all(test, windows))]
mod tests {
    use super::*;

    #[test]
    fn fits_into_chosen_size() {
        assert_eq!(fit(3840, 2160, 720), Some((1280, 720)));
        assert_eq!(fit(2160, 3840, 720), Some((720, 1280)));
        assert_eq!(fit(3440, 1440, 720), Some((1280, 536)));
        assert_eq!(fit(1920, 1080, 720), Some((1280, 720)));
        assert_eq!(fit(1280, 720, 720), None);
        assert_eq!(fit(3840, 2160, 1080), Some((1920, 1080)));
        assert_eq!(fit(1920, 1080, 480), Some((854, 480)));
        assert_eq!(fit(3840, 2160, 0), None); // «как в файле»
        assert_eq!(fit(0, 2160, 720), None);
    }

    #[test]
    fn unknown_choice_means_default() {
        let l = Limit::new(99999, 7);
        assert_eq!((l.height, l.fps), (720, 30));
        let l = Limit::new(0, 60);
        assert_eq!((l.height, l.fps), (0, 60));
    }

    #[test]
    fn no_more_fps_than_chosen() {
        assert_eq!(cap_fps(60, 1, 30), Some((30, 1)));
        assert_eq!(cap_fps(34, 1, 30), Some((30, 1)));
        assert_eq!(cap_fps(60000, 1001, 30), Some((30, 1)));
        assert_eq!(cap_fps(30, 1, 30), None);
        assert_eq!(cap_fps(30000, 1001, 30), None);
        assert_eq!(cap_fps(24, 1, 30), None);
        assert_eq!(cap_fps(30, 1, 15), Some((15, 1)));
        assert_eq!(cap_fps(144, 1, 0), None); // «как в файле»
        assert_eq!(cap_fps(0, 0, 30), None);
    }

    #[test]
    fn broken_video_is_an_error_without_leftovers() {
        let dir = std::env::temp_dir().join(format!("safedrop-bg-bad-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bad = dir.join("bad.mp4");
        std::fs::write(&bad, b"not a video").unwrap();
        let cache = cache_dir(&dir);
        assert!(!matches!(light_copy(&bad, &cache, Limit::new(720, 30)), Ok(Some(_))));
        assert_eq!(std::fs::read_dir(&cache).map(|d| d.count()).unwrap_or(0), 0);
        assert!(bad.is_file());
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Настоящее пережатие: `SAFEDROP_VIDEO=ролик.mp4 SAFEDROP_OUT=папка
    /// cargo test --release live_light_copy -- --ignored --nocapture`
    #[test]
    #[ignore]
    fn live_light_copy() {
        let src = PathBuf::from(std::env::var("SAFEDROP_VIDEO").expect("SAFEDROP_VIDEO"));
        let dir = PathBuf::from(std::env::var("SAFEDROP_OUT").expect("SAFEDROP_OUT"));
        for (height, fps) in [(720, 30), (480, 15), (1080, 60), (0, 24)] {
            let (limit, dir) = (Limit::new(height, fps), dir.join(format!("{height}-{fps}")));
            let t = std::time::Instant::now();
            let a = light_copy(&src, &dir, limit).expect("копия");
            println!("{height}p {fps} к/с: {a:?} за {:?}", t.elapsed());
            let t = std::time::Instant::now();
            assert_eq!(light_copy(&src, &dir, limit).expect("из кэша"), a);
            println!("повторно за {:?}", t.elapsed());
        }
    }
}
