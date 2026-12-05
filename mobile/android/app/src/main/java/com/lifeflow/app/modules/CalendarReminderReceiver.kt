package com.lifeflow.app.modules

import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.lifeflow.app.MainActivity
import com.lifeflow.app.R
import org.json.JSONObject

class CalendarReminderReceiver : BroadcastReceiver() {
  companion object {
    const val ACTION_FIRE = "com.lifeflow.app.ACTION_CALENDAR_REMINDER"
    const val PREFS_NAME = "lifeflow_scheduled_reminders"
    const val EXTRA_REMINDER_ID = "reminder_id"
    const val EXTRA_TITLE = "reminder_title"
    const val EXTRA_BODY = "reminder_body"
    const val EXTRA_CHANNEL = "reminder_channel"
    const val EXTRA_DATA_JSON = "reminder_data_json"

    fun scheduleAlarm(
      context: Context,
      id: String,
      triggerAtMs: Long,
      title: String,
      body: String,
      channelId: String,
      dataJson: String?
    ) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val entry = JSONObject().apply {
        put("id", id)
        put("triggerAtMs", triggerAtMs)
        put("title", title)
        put("body", body)
        put("channelId", channelId)
        put("dataJson", dataJson ?: "")
      }
      prefs.edit().putString(id, entry.toString()).apply()

      val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      val pendingIntent = buildBroadcastPendingIntent(context, id, title, body, channelId, dataJson)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        alarmManager.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
      } else {
        alarmManager.set(AlarmManager.RTC_WAKEUP, triggerAtMs, pendingIntent)
      }
    }

    fun cancelAlarm(context: Context, id: String) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      prefs.edit().remove(id).apply()

      val alarmManager = context.getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
      val intent = Intent(context, CalendarReminderReceiver::class.java).apply {
        action = ACTION_FIRE
      }
      val reqCode = id.hashCode() and 0x7FFFFFFF
      val pending = PendingIntent.getBroadcast(
        context,
        reqCode,
        intent,
        PendingIntent.FLAG_NO_CREATE or PendingIntent.FLAG_IMMUTABLE
      )
      if (pending != null) {
        alarmManager.cancel(pending)
        pending.cancel()
      }
    }

    private fun buildBroadcastPendingIntent(
      context: Context,
      id: String,
      title: String,
      body: String,
      channelId: String,
      dataJson: String?
    ): PendingIntent {
      val intent = Intent(context, CalendarReminderReceiver::class.java).apply {
        action = ACTION_FIRE
        putExtra(EXTRA_REMINDER_ID, id)
        putExtra(EXTRA_TITLE, title)
        putExtra(EXTRA_BODY, body)
        putExtra(EXTRA_CHANNEL, channelId)
        if (!dataJson.isNullOrBlank()) {
          putExtra(EXTRA_DATA_JSON, dataJson)
        }
      }
      val reqCode = id.hashCode() and 0x7FFFFFFF
      return PendingIntent.getBroadcast(
        context,
        reqCode,
        intent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
      )
    }
  }

  override fun onReceive(context: Context, intent: Intent) {
    val action = intent.action ?: return
    if (action == Intent.ACTION_BOOT_COMPLETED || action == Intent.ACTION_MY_PACKAGE_REPLACED) {
      val prefs = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
      val now = System.currentTimeMillis()
      for ((key, value) in prefs.all) {
        val raw = value as? String ?: continue
        try {
          val obj = JSONObject(raw)
          val triggerAtMs = obj.optLong("triggerAtMs", 0L)
          if (triggerAtMs > now - 60_000L) {
            scheduleAlarm(
              context = context,
              id = key,
              triggerAtMs = maxOf(now + 3_000L, triggerAtMs),
              title = obj.optString("title", "LifeFlow Reminder"),
              body = obj.optString("body", ""),
              channelId = obj.optString("channelId", LifeFlowNotificationsModule.CHANNEL_DEFAULT),
              dataJson = obj.optString("dataJson", "").ifBlank { null },
            )
          } else {
            prefs.edit().remove(key).apply()
          }
        } catch (_: Throwable) {
          prefs.edit().remove(key).apply()
        }
      }
      return
    }

    if (action == ACTION_FIRE) {
      val id = intent.getStringExtra(EXTRA_REMINDER_ID) ?: "${System.currentTimeMillis()}"
      val title = intent.getStringExtra(EXTRA_TITLE) ?: "LifeFlow Calendar"
      val body = intent.getStringExtra(EXTRA_BODY) ?: "Scheduled reminder"
      val channelId = intent.getStringExtra(EXTRA_CHANNEL) ?: LifeFlowNotificationsModule.CHANNEL_DEFAULT
      val dataJson = intent.getStringExtra(EXTRA_DATA_JSON)

      context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().remove(id).apply()

      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        val manager = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        if (manager != null && manager.getNotificationChannel(channelId) == null) {
          manager.createNotificationChannel(
            NotificationChannel(
              LifeFlowNotificationsModule.CHANNEL_DEFAULT,
              "LifeFlow Updates",
              NotificationManager.IMPORTANCE_DEFAULT,
            )
          )
        }
      }

      val launchIntent = Intent(context, MainActivity::class.java).apply {
        flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
        putExtra(LifeFlowNotificationsModule.EXTRA_NOTIFICATION_DATA, dataJson ?: """{"url":"/app/calendar"}""")
      }
      val notifId = id.hashCode() and 0x7FFFFFFF
      val tapPending = PendingIntent.getActivity(
        context,
        notifId,
        launchIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
      )

      val builder = NotificationCompat.Builder(context, channelId)
        .setSmallIcon(R.drawable.notification_icon)
        .setColor(ContextCompat.getColor(context, R.color.notification_icon_color))
        .setContentTitle(title)
        .setContentText(body)
        .setStyle(NotificationCompat.BigTextStyle().bigText(body))
        .setAutoCancel(true)
        .setContentIntent(tapPending)
        .setPriority(NotificationCompat.PRIORITY_HIGH)

      try {
        NotificationManagerCompat.from(context).notify(notifId, builder.build())
      } catch (_: SecurityException) {
        // POST_NOTIFICATIONS runtime permission revoked
      }
    }
  }
}
