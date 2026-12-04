package com.lifeflow.app.modules

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import java.nio.charset.StandardCharsets
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

class LifeFlowSecureStoreModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "LifeFlowSecureStore"
    private const val KEYSTORE_PROVIDER = "AndroidKeyStore"
    private const val KEY_ALIAS = "lifeflow_secure_store_key_v1"
    private const val PREFS_NAME = "lifeflow_secure_store_prefs"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"
    private const val GCM_TAG_LENGTH_BITS = 128
  }

  override fun getName(): String = NAME

  private fun prefs() =
    reactApplicationContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)

  private fun getOrCreateSecretKey(): SecretKey {
    val keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER).apply { load(null) }
    val existing = keyStore.getKey(KEY_ALIAS, null)
    if (existing is SecretKey) {
      return existing
    }
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER)
    val spec = KeyGenParameterSpec.Builder(
      KEY_ALIAS,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .build()
    generator.init(spec)
    return generator.generateKey()
  }

  private fun encrypt(plaintext: String): String {
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.ENCRYPT_MODE, getOrCreateSecretKey())
    val iv = cipher.iv
    val ciphertext = cipher.doFinal(plaintext.toByteArray(StandardCharsets.UTF_8))
    val combined = ByteArray(1 + iv.size + ciphertext.size)
    combined[0] = iv.size.toByte()
    System.arraycopy(iv, 0, combined, 1, iv.size)
    System.arraycopy(ciphertext, 0, combined, 1 + iv.size, ciphertext.size)
    return Base64.encodeToString(combined, Base64.NO_WRAP)
  }

  private fun decrypt(encoded: String): String? {
    val combined = Base64.decode(encoded, Base64.NO_WRAP)
    if (combined.size < 2) return null
    val ivLen = combined[0].toInt() and 0xFF
    if (combined.size <= 1 + ivLen) return null
    val iv = combined.copyOfRange(1, 1 + ivLen)
    val ciphertext = combined.copyOfRange(1 + ivLen, combined.size)
    val cipher = Cipher.getInstance(TRANSFORMATION)
    cipher.init(Cipher.DECRYPT_MODE, getOrCreateSecretKey(), GCMParameterSpec(GCM_TAG_LENGTH_BITS, iv))
    val plaintext = cipher.doFinal(ciphertext)
    return String(plaintext, StandardCharsets.UTF_8)
  }

  @ReactMethod
  fun setItemAsync(key: String, value: String, promise: Promise) {
    try {
      val encrypted = encrypt(value)
      prefs().edit().putString(key, encrypted).apply()
      promise.resolve(null)
    } catch (t: Throwable) {
      promise.reject("E_SECURE_STORE_SET", t.message, t)
    }
  }

  @ReactMethod
  fun getItemAsync(key: String, promise: Promise) {
    try {
      val encoded = prefs().getString(key, null)
      if (encoded == null) {
        promise.resolve(null)
        return
      }
      val decrypted = try {
        decrypt(encoded)
      } catch (_: Throwable) {
        prefs().edit().remove(key).apply()
        null
      }
      promise.resolve(decrypted)
    } catch (t: Throwable) {
      promise.reject("E_SECURE_STORE_GET", t.message, t)
    }
  }

  @ReactMethod
  fun deleteItemAsync(key: String, promise: Promise) {
    try {
      prefs().edit().remove(key).apply()
      promise.resolve(null)
    } catch (t: Throwable) {
      promise.reject("E_SECURE_STORE_DELETE", t.message, t)
    }
  }
}
