//! Память: то, что SafeDrop может не держать.
//!
//! - `ui_memory` — окно спрятано: просим WebView2 отдать кэши (скрипты, чат и
//!   уведомления продолжают работать), при показе возвращаем обычный режим.
//! - `light_bg_video` — видео для фона больше 1080p: видеокарта держит
//!   распакованные кадры целиком, и ролик 4K занимает сотни мегабайт, хотя
//!   показывается в окне. Windows делает из него копию 1080p без звука
//!   (`bg-cache/` в папке данных), оригинал не трогаем. Не вышло — играет
//!   оригинал, как раньше.

use std::path::{Path, PathBuf};

#[cfg(windows)]
const MAX_W: u32 = 1920;
#[cfg(windows)]
const MAX_H: u32 = 1080;
/// Длинный ролик пережимать слишком долго — оставляем как есть.
#[cfg(windows)]
const MAX_SECS: u64 = 180;

pub fn cache_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("bg-cache")
}

/// Окно спрятано (`low`) или снова показано.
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
pub async fn light_bg_video(state: tauri::State<'_, crate::AppState>, path: String) -> Result<String, String> {
    #[cfg(windows)]
    {
        // по одному: тема применяется часто, два пережатия сразу не нужны
        static BUSY: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        let _one = BUSY.lock().await;
        let dir = cache_dir(&state.app_dir);
        let src = PathBuf::from(&path);
        let r = tokio::task::spawn_blocking(move || light_copy(&src, &dir)).await.map_err(|e| e.to_string())?;
        match r {
            Ok(Some(p)) => return Ok(p.to_string_lossy().to_string()),
            Ok(None) => {}
            Err(e) => eprintln!("SafeDrop: видеофон играет без уменьшения: {e}"),
        }
    }
    #[cfg(not(windows))]
    let _ = state;
    Ok(path)
}

/// Размер копии: вписать в 1920×1080 (вертикальное — в 1080×1920), чётные
/// стороны. `None` — ролик и так не больше.
#[cfg(windows)]
fn fit(w: u32, h: u32) -> Option<(u32, u32)> {
    if w == 0 || h == 0 {
        return None;
    }
    let (mw, mh) = if w >= h { (MAX_W, MAX_H) } else { (MAX_H, MAX_W) };
    if w <= mw && h <= mh {
        return None;
    }
    let k = (mw as f64 / w as f64).min(mh as f64 / h as f64);
    let even = |v: f64| ((v / 2.0).round() as u32 * 2).max(2);
    Some((even(w as f64 * k), even(h as f64 * k)))
}

/// `Ok(None)` — копия не нужна.
#[cfg(windows)]
fn light_copy(src: &Path, dir: &Path) -> Result<Option<PathBuf>, String> {
    use sha2::{Digest, Sha256};
    use windows::core::HSTRING;
    use windows::Media::MediaProperties::{MediaEncodingProfile, VideoEncodingQuality};
    use windows::Media::Transcoding::MediaTranscoder;
    use windows::Storage::StorageFile;

    let meta = std::fs::metadata(src).map_err(|e| e.to_string())?;
    let changed = meta.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis());
    let key = Sha256::digest(format!("{}|{}|{changed}", src.display(), meta.len()));
    let name: String = key.iter().take(16).map(|b| format!("{b:02x}")).collect();
    let ready = dir.join(format!("{name}.mp4"));
    if ready.is_file() {
        return Ok(Some(ready));
    }

    let err = |e: windows::core::Error| e.to_string();
    let plain = src.to_string_lossy().replace('/', "\\");
    let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(plain)).and_then(|o| o.join()).map_err(err)?;
    let info = file.Properties().and_then(|p| p.GetVideoPropertiesAsync()).and_then(|o| o.join()).map_err(err)?;
    let Some((w, h)) = fit(info.Width().map_err(err)?, info.Height().map_err(err)?) else { return Ok(None) };
    let secs = std::time::Duration::from(info.Duration().map_err(err)?).as_secs();
    if secs > MAX_SECS {
        return Ok(None);
    }

    let profile = MediaEncodingProfile::CreateMp4(VideoEncodingQuality::HD1080p).map_err(err)?;
    profile.SetAudio(None).map_err(err)?; // фон всегда без звука
    let video = profile.Video().map_err(err)?;
    video.SetWidth(w).map_err(err)?;
    video.SetHeight(h).map_err(err)?;
    video.SetBitrate(8_000_000).map_err(err)?;

    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{name}.tmp.mp4"));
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
    fn fits_into_1080p() {
        assert_eq!(fit(3840, 2160), Some((1920, 1080)));
        assert_eq!(fit(2160, 3840), Some((1080, 1920)));
        assert_eq!(fit(3440, 1440), Some((1920, 804)));
        assert_eq!(fit(1920, 1080), None);
        assert_eq!(fit(1280, 720), None);
        assert_eq!(fit(0, 2160), None);
    }

    #[test]
    fn broken_video_is_an_error_without_leftovers() {
        let dir = std::env::temp_dir().join(format!("safedrop-bg-bad-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let bad = dir.join("bad.mp4");
        std::fs::write(&bad, b"not a video").unwrap();
        let cache = cache_dir(&dir);
        assert!(!matches!(light_copy(&bad, &cache), Ok(Some(_))));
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
        let t = std::time::Instant::now();
        let a = light_copy(&src, &dir).expect("копия");
        println!("{a:?} за {:?}", t.elapsed());
        let t = std::time::Instant::now();
        assert_eq!(light_copy(&src, &dir).expect("из кэша"), a);
        println!("повторно за {:?}", t.elapsed());
    }
}
