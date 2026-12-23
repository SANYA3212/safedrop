package com.safedrop.app

import android.app.Activity
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.os.Build
import android.os.SystemClock
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

// Обновление SafeDrop. APK скачивает Rust (ghupdate.rs) из выпусков ветки
// android-beta. Здесь он проверяется — тот же пакет, та же подпись, версия
// новее — и отдаётся установщику Android. С Android 12 своё обновление ставится
// без вопроса (так разрешает система), раньше и на части прошивок Android
// просит подтвердить: окно — сразу, если SafeDrop открыт, иначе уведомление.
object AppUpdate {
  private const val CHANNEL = "safedrop_update"
  private const val NOTE_ID = 4720
  private const val LIMIT = 3 * 60_000L

  // Ход установки: "" — не идёт, install — ставит Android, ask — ждёт, пока
  // человек подтвердит, failed / aborted — не вышло. Интерфейс спрашивает сам
  // (updateState): страницу могли закрыть и открыть заново.
  private var stage = ""
  private var why = ""
  private var session = -1
  private var since = 0L
  private var ask: Intent? = null

  /** Окно Android «Обновить приложение?»: открыть снова, если его закрыли. */
  @Synchronized
  fun state(ctx: Context, open: Activity?): Pair<String, String> {
    if (stage == "ask") {
      val alive = try { ctx.packageManager.packageInstaller.getSessionInfo(session) != null } catch (e: Exception) { false }
      if (!alive) stage = "aborted"
      else if (open != null) try { ask?.let { open.startActivity(Intent(it)) } } catch (e: Exception) { stage = "failed"; why = e.message ?: "error" }
    } else if (stage == "install" && SystemClock.elapsedRealtime() - since > LIMIT) {
      stage = "failed"
      why = Lang.tr(ctx, "Android не ответил", "Android did not answer")
    }
    return Pair(stage, why)
  }

  /** Ответ установщика; ответы прежних, прерванных попыток не считаются. */
  @Synchronized
  fun answer(id: Int, now: String, text: String = "", window: Intent? = null): Boolean {
    if (id != session) return false
    stage = now
    why = text
    ask = window
    return true
  }

  /** Обновление начато человеком — после установки сказать, что всё готово. */
  fun manualMark(ctx: Context) = File(ctx.filesDir, "updates/manual")

  private fun certFlags(): Int =
    if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES
    else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES

  /** Отпечатки ключей, которыми подписан пакет. */
  private fun signers(p: PackageInfo): Set<String> {
    val list = if (Build.VERSION.SDK_INT >= 28) p.signingInfo?.apkContentsSigners else @Suppress("DEPRECATION") p.signatures
    return (list ?: arrayOf()).map { s ->
      MessageDigest.getInstance("SHA-256").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }
    }.toSet()
  }

  private fun code(p: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= 28) p.longVersionCode else @Suppress("DEPRECATION") p.versionCode.toLong()

  /** Причина, по которой этот APK ставить нельзя, или null. */
  fun problem(ctx: Context, file: File, version: String): String? {
    val pm = ctx.packageManager
    val apk = pm.getPackageArchiveInfo(file.path, certFlags())
      ?: return Lang.tr(ctx, "скачанный файл повреждён", "the downloaded file is damaged")
    val own = pm.getPackageInfo(ctx.packageName, certFlags())
    if (apk.packageName != ctx.packageName || apk.versionName != version)
      return Lang.tr(ctx, "в файле не та программа или версия", "the file is a different app or version")
    if (code(apk) <= code(own)) return Lang.tr(ctx, "эта версия не новее установленной", "this version is not newer than the installed one")
    val keys = signers(apk)
    if (keys.isEmpty() || keys != signers(own))
      return Lang.tr(ctx, "APK подписан другим ключом — не ставлю", "the APK is signed with a different key, not installing")
    return null
  }

  @Synchronized
  fun install(ctx: Context, file: File) {
    val now = state(ctx, null).first
    if (now == "install" || now == "ask") return // уже ставится: вторую установку не начинать
    val installer = ctx.packageManager.packageInstaller
    // прерванные прошлые попытки
    installer.mySessions.forEach { try { installer.abandonSession(it.sessionId) } catch (e: Exception) {} }
    val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
    params.setAppPackageName(ctx.packageName)
    params.setSize(file.length())
    if (Build.VERSION.SDK_INT >= 31) params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
    val id = installer.createSession(params)
    try {
      if (MainActivity.onScreen) try { manualMark(ctx).writeText("1") } catch (e: Exception) {}
      installer.openSession(id).use { s ->
        s.openWrite("safedrop.apk", 0, file.length()).use { out ->
          file.inputStream().use { it.copyTo(out, 256 * 1024) }
          s.fsync(out)
        }
        // ответ Android дописывает в intent, поэтому он изменяемый; адресат — только свой приёмник
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or (if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0)
        val done = PendingIntent.getBroadcast(ctx, id, Intent(ctx, UpdateStatusReceiver::class.java), flags)
        session = id
        stage = "install"
        why = ""
        ask = null
        since = SystemClock.elapsedRealtime()
        s.commit(done.intentSender)
      }
    } catch (e: Exception) {
      stage = ""
      try { installer.abandonSession(id) } catch (e2: Exception) {}
      throw e
    }
  }

  fun note(ctx: Context, title: String, text: String, open: Intent) {
    val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
    if (Build.VERSION.SDK_INT >= 26 && nm.getNotificationChannel(CHANNEL) == null) {
      nm.createNotificationChannel(NotificationChannel(CHANNEL, Lang.tr(ctx, "Обновления", "Updates"), NotificationManager.IMPORTANCE_DEFAULT))
    }
    val pi = PendingIntent.getActivity(
      ctx, NOTE_ID, open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
      PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
    )
    val b = if (Build.VERSION.SDK_INT >= 26) Notification.Builder(ctx, CHANNEL) else @Suppress("DEPRECATION") Notification.Builder(ctx)
    try {
      nm.notify(NOTE_ID, b.setContentTitle(title).setContentText(text).setSmallIcon(R.drawable.ic_notification).setAutoCancel(true).setContentIntent(pi).build())
    } catch (e: SecurityException) {}
  }
}

/** Что ответил установщик Android: нужно подтверждение или не получилось. */
class UpdateStatusReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
    val id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
    if (status == PackageInstaller.STATUS_SUCCESS) return
    if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
      val ask = if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        else @Suppress("DEPRECATION") intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
      if (ask == null) { AppUpdate.answer(id, "failed", "no intent"); return }
      if (!AppUpdate.answer(id, "ask", window = ask)) return
      if (MainActivity.onScreen) {
        try { ctx.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)); return } catch (e: Exception) {}
      }
      AppUpdate.note(ctx, Lang.tr(ctx, "Обновление SafeDrop готово", "SafeDrop update is ready"), Lang.tr(ctx, "Нажми, чтобы установить", "Tap to install"), ask)
      return
    }
    if (status == PackageInstaller.STATUS_FAILURE_ABORTED) { AppUpdate.answer(id, "aborted"); return } // человек отказался
    val why = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: Lang.tr(ctx, "код $status", "code $status")
    if (!AppUpdate.answer(id, "failed", why.take(200)) || MainActivity.onScreen) return // на экране об этом скажет SafeDrop
    AppUpdate.note(ctx, Lang.tr(ctx, "SafeDrop не обновился", "SafeDrop was not updated"), why.take(200), Intent(ctx, MainActivity::class.java))
  }
}

/** SafeDrop обновился: Android его закрыл — вернуть связь, чтобы звонки приходили. */
class UpdatedReceiver : BroadcastReceiver() {
  override fun onReceive(ctx: Context, intent: Intent) {
    if (intent.action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    val server = try { JSONObject(File(ctx.filesDir, "server.json").readText()).optString("mode") == "server" } catch (e: Exception) { false }
    if (server) KeepAliveService.start(ctx)
    // Android закрыл SafeDrop посреди обновления, а открыть его сам не даёт
    val mark = AppUpdate.manualMark(ctx)
    if (mark.exists()) {
      mark.delete()
      val v = ctx.packageManager.getPackageInfo(ctx.packageName, 0).versionName
      AppUpdate.note(ctx, Lang.tr(ctx, "SafeDrop обновился до $v", "SafeDrop was updated to $v"), Lang.tr(ctx, "Нажми, чтобы открыть", "Tap to open"), Intent(ctx, MainActivity::class.java))
    }
  }
}
