package com.lifeflow.app.modules

import android.content.Context
import android.content.SharedPreferences
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

object FloatingLauncherPrefs {
  const val PREFS_NAME = "lifeflow_floating_launcher_prefs"
  private const val SECURE_PREFS_NAME = "lifeflow_secure_store_prefs"
  private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
  private const val KEY_ALIAS = "lifeflow_secure_store_key_v1"

  const val KEY_ENABLED = "enabled"
  const val KEY_SNAP_TO_EDGE = "snap_to_edge"
  const val KEY_SHOW_NOTE = "show_note"
  const val KEY_SHOW_TASK = "show_task"
  const val KEY_SHOW_HABIT = "show_habit"
  const val KEY_SHOW_EXPENSE = "show_expense"
  const val KEY_POS_X = "pos_x"
  const val KEY_POS_Y = "pos_y"
  const val KEY_HAS_POS = "has_pos"
  const val KEY_API_BASE_URL = "api_base_url"
  const val KEY_OFFLINE_QUEUE = "offline_queue"

  fun prefs(context: Context): SharedPreferences =
    context.applicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  fun canDrawOverlays(context: Context): Boolean = Settings.canDrawOverlays(context)

  fun isEnabled(context: Context): Boolean = prefs(context).getBoolean(KEY_ENABLED, false)

  fun isSnapToEdge(context: Context): Boolean = prefs(context).getBoolean(KEY_SNAP_TO_EDGE, true)

  fun getVisibleActions(context: Context): Map<String, Boolean> {
    val p = prefs(context)
    return mapOf(
      "note" to p.getBoolean(KEY_SHOW_NOTE, true),
      "task" to p.getBoolean(KEY_SHOW_TASK, true),
      "habit" to p.getBoolean(KEY_SHOW_HABIT, true),
      "expense" to p.getBoolean(KEY_SHOW_EXPENSE, true),
    )
  }

  fun savePosition(context: Context, x: Int, y: Int) {
    prefs(context).edit()
      .putBoolean(KEY_HAS_POS, true)
      .putInt(KEY_POS_X, x)
      .putInt(KEY_POS_Y, y)
      .apply()
  }

  fun resetPosition(context: Context) {
    prefs(context).edit()
      .putBoolean(KEY_HAS_POS, false)
      .remove(KEY_POS_X)
      .remove(KEY_POS_Y)
      .apply()
  }

  fun getApiBaseUrl(context: Context): String {
    val saved = prefs(context).getString(KEY_API_BASE_URL, null)?.trim()
    if (!saved.isNullOrEmpty()) return saved.trimEnd('/')
    val overrideUrl = readSecureValue(context, "lifeflow_server_url_override")?.trim()
    if (!overrideUrl.isNullOrEmpty()) return overrideUrl.trimEnd('/')
    return com.lifeflow.app.BuildConfig.PROD_API_URL.trimEnd('/')
  }

  fun getSessionToken(context: Context): String? =
    readSecureValue(context, "lifeflow_session_token")

  fun enqueueOfflineAction(context: Context, item: JSONObject) {
    val p = prefs(context)
    val raw = p.getString(KEY_OFFLINE_QUEUE, "[]") ?: "[]"
    val arr = try { JSONArray(raw) } catch (_: Throwable) { JSONArray() }
    arr.put(item)
    p.edit().putString(KEY_OFFLINE_QUEUE, arr.toString()).apply()
  }

  fun drainOfflineQueue(context: Context): JSONArray {
    val p = prefs(context)
    val raw = p.getString(KEY_OFFLINE_QUEUE, "[]") ?: "[]"
    p.edit().putString(KEY_OFFLINE_QUEUE, "[]").apply()
    return try { JSONArray(raw) } catch (_: Throwable) { JSONArray() }
  }

  private fun readSecureValue(context: Context, key: String): String? {
    return try {
      val sp = context.applicationContext.getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE)
      val combined = sp.getString(key, null) ?: return null
      val parts = combined.split(":", limit = 2)
      if (parts.size != 2) return null
      val iv = Base64.decode(parts[0], Base64.NO_WRAP)
      val ciphertext = Base64.decode(parts[1], Base64.NO_WRAP)
      val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
      val secretKey = keyStore.getKey(KEY_ALIAS, null) as? SecretKey ?: return null
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(128, iv))
      String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8)
    } catch (_: Throwable) {
      null
    }
  }
}
