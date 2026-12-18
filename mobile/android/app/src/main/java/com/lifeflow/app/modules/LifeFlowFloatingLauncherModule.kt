package com.lifeflow.app.modules

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableMap
import com.facebook.react.bridge.WritableMap

class LifeFlowFloatingLauncherModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "LifeFlowFloatingLauncher"
  }

  override fun getName(): String = NAME

  private fun hasPostNotificationsPermission(): Boolean {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return true
    return ContextCompat.checkSelfPermission(
      reactApplicationContext,
      Manifest.permission.POST_NOTIFICATIONS,
    ) == PackageManager.PERMISSION_GRANTED
  }

  private fun buildStatusMap(): WritableMap {
    val ctx = reactApplicationContext
    val p = FloatingLauncherPrefs.prefs(ctx)
    val overlayGranted = FloatingLauncherPrefs.canDrawOverlays(ctx)
    val notifGranted = hasPostNotificationsPermission()
    val enabled = p.getBoolean(FloatingLauncherPrefs.KEY_ENABLED, false)

    val visible = Arguments.createMap().apply {
      putBoolean("note", p.getBoolean(FloatingLauncherPrefs.KEY_SHOW_NOTE, true))
      putBoolean("task", p.getBoolean(FloatingLauncherPrefs.KEY_SHOW_TASK, true))
      putBoolean("habit", p.getBoolean(FloatingLauncherPrefs.KEY_SHOW_HABIT, true))
      putBoolean("expense", p.getBoolean(FloatingLauncherPrefs.KEY_SHOW_EXPENSE, true))
    }

    return Arguments.createMap().apply {
      putBoolean("enabled", enabled)
      putBoolean("snapToEdge", p.getBoolean(FloatingLauncherPrefs.KEY_SNAP_TO_EDGE, true))
      putBoolean("overlayGranted", overlayGranted)
      putBoolean("notificationGranted", notifGranted)
      putBoolean("serviceRunning", FloatingLauncherService.isRunning)
      putMap("visibleActions", visible)
    }
  }

  @ReactMethod
  fun getStatus(promise: Promise) {
    promise.resolve(buildStatusMap())
  }

  @ReactMethod
  fun openOverlayPermissionSettings(promise: Promise) {
    try {
      val ctx = reactApplicationContext
      val intent = Intent(
        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
        Uri.parse("package:${ctx.packageName}"),
      ).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      ctx.startActivity(intent)
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.reject("OVERLAY_SETTINGS_ERR", e.message, e)
    }
  }

  @ReactMethod
  fun updateSettings(patch: ReadableMap, promise: Promise) {
    val ctx = reactApplicationContext
    val editor = FloatingLauncherPrefs.prefs(ctx).edit()

    if (patch.hasKey("enabled")) {
      editor.putBoolean(FloatingLauncherPrefs.KEY_ENABLED, patch.getBoolean("enabled"))
    }
    if (patch.hasKey("snapToEdge")) {
      editor.putBoolean(FloatingLauncherPrefs.KEY_SNAP_TO_EDGE, patch.getBoolean("snapToEdge"))
    }
    if (patch.hasKey("visibleActions")) {
      val vis = patch.getMap("visibleActions")
      if (vis != null) {
        if (vis.hasKey("note")) editor.putBoolean(FloatingLauncherPrefs.KEY_SHOW_NOTE, vis.getBoolean("note"))
        if (vis.hasKey("task")) editor.putBoolean(FloatingLauncherPrefs.KEY_SHOW_TASK, vis.getBoolean("task"))
        if (vis.hasKey("habit")) editor.putBoolean(FloatingLauncherPrefs.KEY_SHOW_HABIT, vis.getBoolean("habit"))
        if (vis.hasKey("expense")) editor.putBoolean(FloatingLauncherPrefs.KEY_SHOW_EXPENSE, vis.getBoolean("expense"))
      }
    }
    editor.apply()

    val shouldRun = FloatingLauncherPrefs.isEnabled(ctx) && FloatingLauncherPrefs.canDrawOverlays(ctx)
    val intent = Intent(ctx, FloatingLauncherService::class.java)
    if (shouldRun) {
      intent.action = FloatingLauncherService.ACTION_REFRESH
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        ctx.startForegroundService(intent)
      } else {
        ctx.startService(intent)
      }
    } else {
      ctx.stopService(intent)
    }

    promise.resolve(buildStatusMap())
  }

  @ReactMethod
  fun resetPosition(promise: Promise) {
    val ctx = reactApplicationContext
    FloatingLauncherPrefs.resetPosition(ctx)
    if (FloatingLauncherService.isRunning && FloatingLauncherPrefs.canDrawOverlays(ctx)) {
      val intent = Intent(ctx, FloatingLauncherService::class.java).apply {
        action = FloatingLauncherService.ACTION_RESET_POS
      }
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        ctx.startForegroundService(intent)
      } else {
        ctx.startService(intent)
      }
    }
    promise.resolve(true)
  }

  @ReactMethod
  fun syncApiBaseUrl(url: String?, promise: Promise) {
    val ctx = reactApplicationContext
    val editor = FloatingLauncherPrefs.prefs(ctx).edit()
    if (url.isNullOrBlank()) {
      editor.remove(FloatingLauncherPrefs.KEY_API_BASE_URL)
    } else {
      editor.putString(FloatingLauncherPrefs.KEY_API_BASE_URL, url.trim().trimEnd('/'))
    }
    editor.apply()
    promise.resolve(true)
  }

  @ReactMethod
  fun drainOfflineQueue(promise: Promise) {
    val arr = FloatingLauncherPrefs.drainOfflineQueue(reactApplicationContext)
    promise.resolve(arr.toString())
  }

  @ReactMethod
  fun requeueOfflineAction(itemJson: String, promise: Promise) {
    try {
      val obj = org.json.JSONObject(itemJson)
      FloatingLauncherPrefs.enqueueOfflineAction(reactApplicationContext, obj)
      promise.resolve(true)
    } catch (e: Throwable) {
      promise.resolve(false)
    }
  }
}
