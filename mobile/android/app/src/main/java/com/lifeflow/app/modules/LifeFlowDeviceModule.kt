package com.lifeflow.app.modules

import android.os.Build
import android.provider.Settings
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.lifeflow.app.BuildConfig

class LifeFlowDeviceModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "LifeFlowDevice"
  }

  override fun getName(): String = NAME

  private fun isProbablyEmulator(): Boolean {
    return (Build.BRAND.startsWith("generic") && Build.DEVICE.startsWith("generic")) ||
      Build.FINGERPRINT.startsWith("generic") ||
      Build.FINGERPRINT.startsWith("unknown") ||
      Build.HARDWARE.contains("goldfish") ||
      Build.HARDWARE.contains("ranchu") ||
      Build.MODEL.contains("google_sdk") ||
      Build.MODEL.contains("Emulator") ||
      Build.MODEL.contains("Android SDK built for x86") ||
      Build.MANUFACTURER.contains("Genymotion") ||
      Build.PRODUCT.contains("sdk_gphone") ||
      Build.PRODUCT.contains("google_sdk") ||
      Build.PRODUCT.contains("sdk_x86") ||
      Build.PRODUCT.contains("vbox86p") ||
      Build.PRODUCT.contains("emulator") ||
      Build.PRODUCT.contains("simulator")
  }

  private fun resolveDeviceName(): String? {
    return try {
      Settings.Global.getString(reactApplicationContext.contentResolver, Settings.Global.DEVICE_NAME)
        ?: Settings.Secure.getString(reactApplicationContext.contentResolver, "bluetooth_name")
        ?: Build.MODEL
    } catch (_: Throwable) {
      Build.MODEL
    }
  }

  override fun getConstants(): Map<String, Any?> {
    return mapOf(
      "isDevice" to !isProbablyEmulator(),
      "modelName" to Build.MODEL,
      "brand" to Build.BRAND,
      "manufacturer" to Build.MANUFACTURER,
      "productName" to Build.PRODUCT,
      "deviceName" to resolveDeviceName(),
      "osVersion" to Build.VERSION.RELEASE,
      "sdkInt" to Build.VERSION.SDK_INT,
      "defaultApiUrl" to BuildConfig.PROD_API_URL,
      "devTunnelUrl" to BuildConfig.DEV_TUNNEL_URL,
      "buildLanApiUrl" to BuildConfig.BUILD_LAN_API_URL,
      "isDebug" to BuildConfig.DEBUG
    )
  }
}
