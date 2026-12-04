package com.lifeflow.app.modules

import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.UiThreadUtil
import java.util.concurrent.atomic.AtomicBoolean

class LifeFlowBiometricModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "LifeFlowBiometric"
    private const val ALLOWED_AUTHENTICATORS =
      BiometricManager.Authenticators.BIOMETRIC_STRONG or
        BiometricManager.Authenticators.BIOMETRIC_WEAK
    private const val ALLOWED_WITH_CREDENTIAL =
      ALLOWED_AUTHENTICATORS or BiometricManager.Authenticators.DEVICE_CREDENTIAL
  }

  override fun getName(): String = NAME

  @ReactMethod
  fun hasHardwareAsync(promise: Promise) {
    try {
      val manager = BiometricManager.from(reactApplicationContext)
      val status = manager.canAuthenticate(ALLOWED_AUTHENTICATORS)
      val available =
        status != BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE &&
          status != BiometricManager.BIOMETRIC_ERROR_HW_UNAVAILABLE &&
          status != BiometricManager.BIOMETRIC_ERROR_UNSUPPORTED
      promise.resolve(available)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun isEnrolledAsync(promise: Promise) {
    try {
      val manager = BiometricManager.from(reactApplicationContext)
      val status = manager.canAuthenticate(ALLOWED_AUTHENTICATORS)
      promise.resolve(status == BiometricManager.BIOMETRIC_SUCCESS)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun authenticateAsync(
    promptMessage: String,
    cancelLabel: String?,
    disableDeviceFallback: Boolean,
    promise: Promise
  ) {
    UiThreadUtil.runOnUiThread {
      val activity = reactApplicationContext.currentActivity as? FragmentActivity
      if (activity == null) {
        val result = Arguments.createMap().apply {
          putBoolean("success", false)
          putString("error", "no_activity")
        }
        promise.resolve(result)
        return@runOnUiThread
      }

      val settled = AtomicBoolean(false)
      val executor = ContextCompat.getMainExecutor(activity)
      val prompt = BiometricPrompt(
        activity,
        executor,
        object : BiometricPrompt.AuthenticationCallback() {
          override fun onAuthenticationSucceeded(authResult: BiometricPrompt.AuthenticationResult) {
            if (settled.compareAndSet(false, true)) {
              val map = Arguments.createMap().apply { putBoolean("success", true) }
              promise.resolve(map)
            }
          }

          override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
            if (settled.compareAndSet(false, true)) {
              val map = Arguments.createMap().apply {
                putBoolean("success", false)
                putString("error", errString.toString())
              }
              promise.resolve(map)
            }
          }
        }
      )

      val builder = BiometricPrompt.PromptInfo.Builder()
        .setTitle(promptMessage.ifBlank { "Unlock LifeFlow" })

      if (disableDeviceFallback) {
        builder
          .setAllowedAuthenticators(ALLOWED_AUTHENTICATORS)
          .setNegativeButtonText(cancelLabel?.takeIf { it.isNotBlank() } ?: "Cancel")
      } else {
        builder.setAllowedAuthenticators(ALLOWED_WITH_CREDENTIAL)
      }

      try {
        prompt.authenticate(builder.build())
      } catch (t: Throwable) {
        if (settled.compareAndSet(false, true)) {
          val map = Arguments.createMap().apply {
            putBoolean("success", false)
            putString("error", t.message ?: "biometric_error")
          }
          promise.resolve(map)
        }
      }
    }
  }
}
