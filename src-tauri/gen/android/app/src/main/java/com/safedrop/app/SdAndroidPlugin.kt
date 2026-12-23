package com.safedrop.app

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.PowerManager
import android.provider.Settings
import androidx.appcompat.app.AppCompatActivity
import android.webkit.MimeTypeMap
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.Plugin
import java.io.File

@InvokeArg
class UrlArgs {
  lateinit var url: String
}

@InvokeArg
class FileArgs {
  lateinit var path: String
}

@InvokeArg
class UpdateArgs {
  lateinit var path: String
  lateinit var version: String
}

@InvokeArg
class KeepArgs {
  var on: Boolean = true
}

@InvokeArg
class ScreenArgs {
  var fps: Int = 12
  var max: Int = 1280
}

// Открыть ссылку в браузере и полученный файл приложением телефона; начать и
// остановить демонстрацию экрана (ScreenCaptureService). Вызывается из Rust
// (src-tauri/src/mobile.rs), путь к файлу там уже проверен.
@TauriPlugin
class SdAndroidPlugin(private val first: Activity) : Plugin(first) {
  private var screenFps = 12
  private var screenMax = 1280
  // окно могли закрыть и открыть заново (SafeDrop работал в фоне): берём текущее
  private var current: Activity = first
  private val activity: Activity get() = current

  override fun onResume(activity: AppCompatActivity) {
    current = activity
  }

  /** Работа в фоне: служба «SafeDrop на связи» (KeepAliveService). */
  @Command
  fun keepAlive(invoke: Invoke) {
    val args = invoke.parseArgs(KeepArgs::class.java)
    val ctx = activity.applicationContext
    if (args.on) KeepAliveService.start(ctx) else KeepAliveService.stop(ctx)
    invoke.resolve()
  }

  /** Работает ли SafeDrop без ограничений батареи; open — попросить это у Android. */
  @Command
  fun battery(invoke: Invoke) {
    val args = invoke.parseArgs(KeepArgs::class.java)
    val pm = activity.getSystemService(PowerManager::class.java)
    val free = pm?.isIgnoringBatteryOptimizations(activity.packageName) ?: true
    if (args.on && !free) {
      try {
        activity.startActivity(
          Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, Uri.parse("package:" + activity.packageName))
        )
      } catch (e: Exception) {
        try { activity.startActivity(Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)) } catch (e2: Exception) {}
      }
    }
    val r = app.tauri.plugin.JSObject()
    r.put("free", free)
    invoke.resolve(r)
  }

  /** Разрешено ли ставить обновления; on — открыть эту настройку Android. */
  @Command
  fun updateReady(invoke: Invoke) {
    val args = invoke.parseArgs(KeepArgs::class.java)
    val ready = Build.VERSION.SDK_INT < 26 || activity.packageManager.canRequestPackageInstalls()
    if (args.on && !ready) {
      try {
        activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName)))
      } catch (e: Exception) {
        try { activity.startActivity(Intent(Settings.ACTION_SECURITY_SETTINGS)) } catch (e2: Exception) {}
      }
    }
    val r = app.tauri.plugin.JSObject()
    r.put("ready", ready)
    invoke.resolve(r)
  }

  @Command
  fun updateVerify(invoke: Invoke) = update(invoke, false)

  @Command
  fun updateInstall(invoke: Invoke) = update(invoke, true)

  /** Как идёт установка (AppUpdate.state); on — снова открыть окно подтверждения. */
  @Command
  fun updateState(invoke: Invoke) {
    val args = invoke.parseArgs(KeepArgs::class.java)
    val (stage, why) = AppUpdate.state(activity.applicationContext, if (args.on) activity else null)
    val r = app.tauri.plugin.JSObject()
    r.put("stage", stage)
    r.put("why", why)
    invoke.resolve(r)
  }

  /** Проверить скачанный APK и, если надо, поставить (AppUpdate) — не в потоке окна. */
  private fun update(invoke: Invoke, install: Boolean) {
    val args = invoke.parseArgs(UpdateArgs::class.java)
    val ctx = activity.applicationContext
    Thread {
      try {
        val file = File(args.path)
        val bad = AppUpdate.problem(ctx, file, args.version)
        if (bad != null) { invoke.reject(bad); return@Thread }
        if (install) AppUpdate.install(ctx, file)
        invoke.resolve()
      } catch (e: Exception) {
        invoke.reject(e.message ?: "error")
      }
    }.start()
  }

  @Command
  fun startScreenCapture(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(ScreenArgs::class.java)
      screenFps = args.fps
      screenMax = args.max
      val mpm = activity.getSystemService(MediaProjectionManager::class.java)
      // Android сам спрашивает, можно ли показывать экран
      startActivityForResult(invoke, mpm.createScreenCaptureIntent(), "onScreenCaptureResult")
    } catch (e: Exception) {
      invoke.reject(e.message ?: "error")
    }
  }

  @ActivityCallback
  fun onScreenCaptureResult(invoke: Invoke, result: ActivityResult) {
    val data = result.data
    if (result.resultCode != Activity.RESULT_OK || data == null) {
      invoke.reject(Lang.tr(activity, "Показ экрана не разрешён", "Screen sharing was not allowed"))
      return
    }
    try {
      val i = Intent(activity, ScreenCaptureService::class.java)
        .putExtra(ScreenCaptureService.EXTRA_CODE, result.resultCode)
        .putExtra(ScreenCaptureService.EXTRA_DATA, data)
        .putExtra(ScreenCaptureService.EXTRA_FPS, screenFps)
        .putExtra(ScreenCaptureService.EXTRA_MAX, screenMax)
      ContextCompat.startForegroundService(activity, i)
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "error")
    }
  }

  @Command
  fun stopScreenCapture(invoke: Invoke) {
    activity.stopService(Intent(activity, ScreenCaptureService::class.java))
    invoke.resolve()
  }

  @Command
  fun openUrl(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(UrlArgs::class.java)
      val uri = Uri.parse(args.url)
      if (uri.scheme != "https" && uri.scheme != "http") {
        invoke.reject("bad url")
        return
      }
      activity.startActivity(Intent(Intent.ACTION_VIEW, uri))
      invoke.resolve()
    } catch (e: ActivityNotFoundException) {
      invoke.reject(Lang.tr(activity, "Нет браузера, чтобы открыть ссылку", "No browser to open the link"))
    } catch (e: Exception) {
      invoke.reject(e.message ?: "error")
    }
  }

  @Command
  fun openFile(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(FileArgs::class.java)
      val file = File(args.path)
      val uri = FileProvider.getUriForFile(activity, activity.packageName + ".fileprovider", file)
      val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension.lowercase()) ?: "*/*"
      val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, mime)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
      activity.startActivity(intent)
      invoke.resolve()
    } catch (e: ActivityNotFoundException) {
      invoke.reject(Lang.tr(activity, "На телефоне нет приложения, которое открывает такие файлы", "No app on the phone opens this kind of file"))
    } catch (e: Exception) {
      invoke.reject(e.message ?: "error")
    }
  }
}
