package com.safedrop.app

import android.content.Context
import org.json.JSONObject
import java.io.File

// Язык уведомлений Android — тот же, что у интерфейса: настройка «Язык»
// (`language` в settings.json, по умолчанию английский). Читается из файла:
// служба «SafeDrop на связи» живёт в своём процессе, без страницы и без Rust.
object Lang {
  @Volatile private var cached: Pair<Long, Boolean>? = null

  /** Русский интерфейс? */
  @JvmStatic
  fun ru(ctx: Context): Boolean {
    val f = File(ctx.filesDir, "settings.json")
    val stamp = if (f.isFile) f.lastModified() else 0L
    cached?.let { if (it.first == stamp) return it.second }
    val ru = try { JSONObject(f.readText()).optString("language") == "ru" } catch (e: Exception) { false }
    cached = stamp to ru
    return ru
  }

  /** Текст на языке интерфейса. */
  @JvmStatic
  fun tr(ctx: Context, ru: String, en: String): String = if (ru(ctx)) ru else en
}
