package com.lifeflow.app.modules

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build

class FloatingLauncherBootReceiver : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: return
    if (action != Intent.ACTION_BOOT_COMPLETED && action != Intent.ACTION_MY_PACKAGE_REPLACED) return
    if (!FloatingLauncherPrefs.isEnabled(context)) return
    if (!FloatingLauncherPrefs.canDrawOverlays(context)) return

    val serviceIntent = Intent(context, FloatingLauncherService::class.java)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      context.startForegroundService(serviceIntent)
    } else {
      context.startService(serviceIntent)
    }
  }
}
