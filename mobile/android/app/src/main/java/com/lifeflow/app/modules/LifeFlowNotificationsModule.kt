package com.lifeflow.app.modules

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.lifeflow.app.MainActivity
import com.lifeflow.app.R
import java.lang.ref.WeakReference

class LifeFlowNotificationsModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  companion object {
    const val NAME = "LifeFlowNotifications"
    const val EXTRA_NOTIFICATION_DATA = "lifeflow_notification_data"
    const val EVENT_NOTIFICATION_TAPPED = "LifeFlowNotificationTapped"
    const val CHANNEL_DEFAULT = "lifeflow-default"
    const val CHANNEL_SECURITY = "lifeflow-security"
    const val CHANNEL_TASKS = "lifeflow-tasks"
    const val CHANNEL_REMINDERS = "lifeflow-reminders"
    const val CHANNEL_FINANCE = "lifeflow-finance"

    @Volatile
    private var activeModuleRef: WeakReference<LifeFlowNotificationsModule>? = null

    @Volatile
    private var pendingLaunchDataJson: String? = null

    fun handleIntent(intent: Intent?) {
      val dataJson = intent?.getStringExtra(EXTRA_NOTIFICATION_DATA) ?: return
      val module = activeModuleRef?.get()
      if (module != null && module.reactApplicationContext.hasActiveReactInstance()) {
        module.emitTappedEvent(dataJson)
      } else {
        pendingLaunchDataJson = dataJson
      }
    }
  }

  override fun getName(): String = NAME

  override fun initialize() {
    super.initialize()
    activeModuleRef = WeakReference(this)
    createNotificationChannels()
  }

  override fun invalidate() {
    if (activeModuleRef?.get() === this) {
      activeModuleRef = null
    }
    super.invalidate()
  }

  private fun emitTappedEvent(dataJson: String) {
    try {
      reactApplicationContext
        .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
        .emit(EVENT_NOTIFICATION_TAPPED, dataJson)
    } catch (_: Throwable) {
    }
  }

  private fun createNotificationChannels() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager =
      reactApplicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        ?: return

    val defaultChannel = NotificationChannel(
      CHANNEL_DEFAULT,
      "LifeFlow Updates",
      NotificationManager.IMPORTANCE_DEFAULT
    ).apply {
      description = "General reminders, budget alerts, and activity summaries"
    }

    val securityChannel = NotificationChannel(
      CHANNEL_SECURITY,
      "Security Alerts",
      NotificationManager.IMPORTANCE_HIGH
    ).apply {
      description = "Login, 2FA, and account security notifications"
      enableVibration(true)
      lockscreenVisibility = android.app.Notification.VISIBILITY_PRIVATE
    }

    val tasksChannel = NotificationChannel(
      CHANNEL_TASKS,
      "Tasks & Academic",
      NotificationManager.IMPORTANCE_HIGH
    ).apply {
      description = "Task deadlines, assignments, exams, and placement alerts"
    }

    val remindersChannel = NotificationChannel(
      CHANNEL_REMINDERS,
      "Habits & Calendar",
      NotificationManager.IMPORTANCE_DEFAULT
    ).apply {
      description = "Habit reminders, routines, and calendar events"
    }

    val financeChannel = NotificationChannel(
      CHANNEL_FINANCE,
      "Money & Expenses",
      NotificationManager.IMPORTANCE_DEFAULT
    ).apply {
      description = "Budget alerts, subscriptions, and payment reminders"
    }

    manager.createNotificationChannel(defaultChannel)
    manager.createNotificationChannel(securityChannel)
    manager.createNotificationChannel(tasksChannel)
    manager.createNotificationChannel(remindersChannel)
    manager.createNotificationChannel(financeChannel)
  }

  private fun hasRuntimePermission(): Boolean {
    val managerEnabled = NotificationManagerCompat.from(reactApplicationContext).areNotificationsEnabled()
    if (!managerEnabled) return false
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
      val status = ContextCompat.checkSelfPermission(
        reactApplicationContext,
        Manifest.permission.POST_NOTIFICATIONS
      )
      return status == PackageManager.PERMISSION_GRANTED
    }
    return true
  }

  @ReactMethod
  fun ensureChannelsAsync(promise: Promise) {
    try {
      createNotificationChannels()
      promise.resolve(true)
    } catch (t: Throwable) {
      promise.reject("E_NOTIF_CHANNELS", t.message, t)
    }
  }

  @ReactMethod
  fun areNotificationsEnabledAsync(promise: Promise) {
    try {
      promise.resolve(hasRuntimePermission())
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun showLocalNotificationAsync(
    tag: String?,
    title: String,
    body: String,
    channelId: String?,
    dataJson: String?,
    promise: Promise
  ) {
    try {
      createNotificationChannels()
      if (!hasRuntimePermission()) {
        promise.resolve(false)
        return
      }
      val resolvedChannel = when (channelId) {
        CHANNEL_SECURITY -> CHANNEL_SECURITY
        CHANNEL_TASKS -> CHANNEL_TASKS
        CHANNEL_REMINDERS -> CHANNEL_REMINDERS
        CHANNEL_FINANCE -> CHANNEL_FINANCE
        else -> CHANNEL_DEFAULT
      }

      val launchIntent = Intent(reactApplicationContext, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        if (!dataJson.isNullOrBlank()) {
          putExtra(EXTRA_NOTIFICATION_DATA, dataJson)
        }
      }

      val notifId = ((tag ?: "${System.currentTimeMillis()}").hashCode() and 0x7FFFFFFF)
      val pendingIntent = PendingIntent.getActivity(
        reactApplicationContext,
        notifId,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )

      val isPublicLockscreen = dataJson?.contains("\"lockScreenVisibility\":\"public\"") == true
      val builder = NotificationCompat.Builder(reactApplicationContext, resolvedChannel)
        .setSmallIcon(R.drawable.notification_icon)
        .setColor(ContextCompat.getColor(reactApplicationContext, R.color.notification_icon_color))
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setAutoCancel(true)
        .setVisibility(
          if (resolvedChannel == CHANNEL_SECURITY || !isPublicLockscreen) {
            NotificationCompat.VISIBILITY_PRIVATE
          } else {
            NotificationCompat.VISIBILITY_PUBLIC
          }
        )
        .setContentIntent(pendingIntent)
        .setPriority(
          if (resolvedChannel == CHANNEL_SECURITY || resolvedChannel == CHANNEL_TASKS) {
            NotificationCompat.PRIORITY_HIGH
          } else {
            NotificationCompat.PRIORITY_DEFAULT
          }
        )

      NotificationManagerCompat.from(reactApplicationContext).notify(notifId, builder.build())
      promise.resolve(true)
    } catch (t: Throwable) {
      promise.reject("E_NOTIF_SHOW", t.message, t)
    }
  }

  @ReactMethod
  fun getInitialNotificationDataAsync(promise: Promise) {
    val data = pendingLaunchDataJson
    pendingLaunchDataJson = null
    promise.resolve(data)
  }

  @ReactMethod
  fun scheduleLocalReminderAsync(
    id: String,
    triggerAtMs: Double,
    title: String,
    body: String,
    channelId: String?,
    dataJson: String?,
    promise: Promise
  ) {
    try {
      createNotificationChannels()
      if (!hasRuntimePermission()) {
        promise.resolve(false)
        return
      }
      val triggerMsLong = triggerAtMs.toLong()
      if (triggerMsLong <= System.currentTimeMillis()) {
        promise.resolve(false)
        return
      }
      val resolvedChannel = when (channelId) {
        CHANNEL_SECURITY -> CHANNEL_SECURITY
        CHANNEL_TASKS -> CHANNEL_TASKS
        CHANNEL_REMINDERS -> CHANNEL_REMINDERS
        CHANNEL_FINANCE -> CHANNEL_FINANCE
        else -> CHANNEL_DEFAULT
      }
      CalendarReminderReceiver.scheduleAlarm(
        context = reactApplicationContext,
        id = id,
        triggerAtMs = triggerMsLong,
        title = title,
        body = body,
        channelId = resolvedChannel,
        dataJson = dataJson,
      )
      promise.resolve(true)
    } catch (t: Throwable) {
      promise.reject("E_NOTIF_SCHEDULE", t.message, t)
    }
  }

  @ReactMethod
  fun cancelLocalReminderAsync(id: String, promise: Promise) {
    try {
      CalendarReminderReceiver.cancelAlarm(reactApplicationContext, id)
      promise.resolve(true)
    } catch (t: Throwable) {
      promise.reject("E_NOTIF_CANCEL", t.message, t)
    }
  }

  @ReactMethod
  fun addListener(eventName: String) {
    // Required by React Native NativeEventEmitter contract.
  }

  @ReactMethod
  fun removeListeners(count: Int) {
    // Required by React Native NativeEventEmitter contract.
  }
}
