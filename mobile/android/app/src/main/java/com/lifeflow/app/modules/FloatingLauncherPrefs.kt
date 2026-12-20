package com.lifeflow.app.modules

import android.content.Context
import android.content.SharedPreferences
import android.provider.Settings
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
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

  fun getRefreshToken(context: Context): String? =
    readSecureValue(context, "lifeflow_refresh_token")

  fun tryRefreshSession(context: Context, baseUrl: String): String? {
    val refreshToken = getRefreshToken(context)
    if (refreshToken.isNullOrBlank()) return null
    return try {
      val conn = (URL("${baseUrl.trimEnd('/')}/api/auth/refresh").openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 5000
        readTimeout = 6000
        doOutput = true
        setRequestProperty("Content-Type", "application/json")
        setRequestProperty("Accept", "application/json")
      }
      OutputStreamWriter(conn.outputStream, StandardCharsets.UTF_8).use {
        it.write(JSONObject().apply { put("refreshToken", refreshToken) }.toString())
      }
      if (conn.responseCode !in 200..299) return null
      val raw = BufferedReader(InputStreamReader(conn.inputStream)).use { it.readText() }
      val json = JSONObject(raw)
      val newSession = json.optString("sessionToken", "").trim()
      if (newSession.isEmpty()) return null
      writeSecureValue(context, "lifeflow_session_token", newSession)
      val newRefresh = json.optString("refreshToken", "").trim()
      if (newRefresh.isNotEmpty()) {
        writeSecureValue(context, "lifeflow_refresh_token", newRefresh)
      }
      newSession
    } catch (_: Throwable) {
      null
    }
  }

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

  private fun getSecretKey(createIfMissing: Boolean): SecretKey? {
    val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
    val existing = keyStore.getKey(KEY_ALIAS, null)
    if (existing is SecretKey) return existing
    if (!createIfMissing) return null
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
    val spec = KeyGenParameterSpec.Builder(
      KEY_ALIAS,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT,
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    generator.init(spec)
    return generator.generateKey()
  }

  private fun writeSecureValue(context: Context, key: String, value: String) {
    val secretKey = getSecretKey(createIfMissing = true) ?: return
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.ENCRYPT_MODE, secretKey)
    val iv = cipher.iv
    val ciphertext = cipher.doFinal(value.toByteArray(StandardCharsets.UTF_8))
    val combined = ByteArray(1 + iv.size + ciphertext.size)
    combined[0] = iv.size.toByte()
    System.arraycopy(iv, 0, combined, 1, iv.size)
    System.arraycopy(ciphertext, 0, combined, 1 + iv.size, ciphertext.size)
    val encoded = Base64.encodeToString(combined, Base64.NO_WRAP)
    context.applicationContext
      .getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE)
      .edit()
      .putString(key, encoded)
      .apply()
  }

  internal fun decryptEncodedValue(encoded: String, secretKey: SecretKey): String? {
    val trimmed = encoded.trim()
    if (trimmed.isEmpty()) return null

    // Legacy format: base64(IV):base64(ciphertext)
    if (trimmed.contains(":")) {
      val parts = trimmed.split(":", limit = 2)
      if (parts.size != 2) return null
      val iv = Base64.decode(parts[0], Base64.NO_WRAP)
      val ciphertext = Base64.decode(parts[1], Base64.NO_WRAP)
      if (iv.isEmpty() || ciphertext.isEmpty()) return null
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(128, iv))
      return String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8)
    }

    // Current LifeFlowSecureStoreModule format: Base64([1-byte IV length][IV][ciphertext])
    val combined = Base64.decode(trimmed, Base64.NO_WRAP)
    if (combined.size < 2) return null
    val ivLen = combined[0].toInt() and 0xFF
    if (ivLen <= 0 || combined.size <= 1 + ivLen) return null
    val iv = combined.copyOfRange(1, 1 + ivLen)
    val ciphertext = combined.copyOfRange(1 + ivLen, combined.size)
    val cipher = Cipher.getInstance("AES/GCM/NoPadding")
    cipher.init(Cipher.DECRYPT_MODE, secretKey, GCMParameterSpec(128, iv))
    return String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8)
  }

  private fun readSecureValue(context: Context, key: String): String? {
    return try {
      val sp = context.applicationContext.getSharedPreferences(SECURE_PREFS_NAME, Context.MODE_PRIVATE)
      val encoded = sp.getString(key, null) ?: return null
      val secretKey = getSecretKey(createIfMissing = false) ?: return null
      decryptEncodedValue(encoded, secretKey)
    } catch (_: Throwable) {
      null
    }
  }
}
