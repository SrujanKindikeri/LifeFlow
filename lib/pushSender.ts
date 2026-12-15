/**
 * lib/pushSender.ts — Unified server-side Native OS Push coordinator.
 *
 * Delegates delivery to platform-specific adapters:
 *   1. WebPushAdapter              — Browser/OS notifications via `web-push` (VAPID)
 *   2. ElectronNotificationAdapter — Windows Notification Center queue & telemetry
 *   3. AndroidFCMAdapter           — Android Firebase Cloud Messaging (HTTP v1) / Expo / local sync relay
 */

import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import PushSubscription from '@/models/PushSubscription'
import NotificationDelivery from '@/models/NotificationDelivery'
import Notification from '@/models/Notification'
import User from '@/models/User'
import logger from '@/lib/logger'
import { resolveNotificationWebPath, type NotificationTarget } from '@/lib/notifications/deep-link'
import {
  isNotificationCategoryEnabled,
  isWithinQuietHours,
  type NotificationPreferencesShape,
} from '@/lib/notifications/preferences'
import {
  androidFcmAdapter,
  computeNextRetryDate,
  electronNotificationAdapter,
  ensureVapid,
  isFcmConfigured,
  isWebPushConfigured,
  resetVapidInit,
  sendExpoNotifications,
  sendFcmSingle,
  webPushAdapter,
  type AdapterDispatchSummary,
  type PlatformSubscriptionRecord,
  type PushPayload,
} from '@/lib/notifications/adapters'

export { computeNextRetryDate, isFcmConfigured, resetVapidInit, type AdapterDispatchSummary, type PushPayload }

export interface PushDispatchResult {
  sent: number
  queued: number
  failed: number
  removed: number
  adapters: {
    web?: AdapterDispatchSummary
    windows?: AdapterDispatchSummary
    android?: AdapterDispatchSummary
  }
}

export async function sendPushToUser(
  userId: string | mongoose.Types.ObjectId,
  payload: PushPayload,
): Promise<PushDispatchResult> {
  const summary: PushDispatchResult = {
    sent: 0,
    queued: 0,
    failed: 0,
    removed: 0,
    adapters: {},
  }
  const uidStr = userId.toString()

  try {
    await connectDB()

    const [subs, userDoc] = await Promise.all([
      PushSubscription.find({ userId, status: { $ne: 'revoked' } })
        .sort({ _id: 1 })
        .lean(),
      User.findById(userId)
        .select('timezone notificationPreferences')
        .lean<{
          timezone?: string
          notificationPreferences?: NotificationPreferencesShape
        } | null>(),
    ])

    if (subs.length === 0) return summary

    const prefs = userDoc?.notificationPreferences
    const isSecurityAlert = payload.tag === 'SECURITY_ALERT' || payload.type === 'security'
    const isTestNotification = payload.metadata?.isTest === true
    const categoryAllowed = isNotificationCategoryEnabled(prefs, payload.target?.module ?? payload.type)
    const inQuietHours = isWithinQuietHours(new Date(), userDoc?.timezone, prefs)

    if (!isSecurityAlert && !isTestNotification && (!categoryAllowed || inQuietHours)) {
      return summary
    }

    const targetPlatform = payload.targetPlatform ?? 'all'
    const allowBrowserPush = prefs?.browserPushEnabled !== false
    const allowDesktopPush = prefs?.desktopPushEnabled !== false
    const allowAndroidPush = prefs?.androidPushEnabled !== false

    const typedSubs = subs as unknown as PlatformSubscriptionRecord[]

    if (targetPlatform === 'all' || targetPlatform === 'web') {
      const webSubs = typedSubs.filter(
        (s) =>
          (s.provider ?? 'web') === 'web' &&
          s.status !== 'invalid' &&
          s.endpoint.startsWith('https://') &&
          (isSecurityAlert || allowBrowserPush),
      )
      if (webSubs.length > 0) {
        const res = await webPushAdapter.dispatch(uidStr, webSubs, payload)
        summary.adapters.web = res
        summary.sent += res.sent
        summary.queued += res.queued
        summary.failed += res.failed
        summary.removed += res.removed
      }
    }

    if (targetPlatform === 'all' || targetPlatform === 'windows') {
      const desktopSubs = typedSubs.filter(
        (s) =>
          s.provider === 'electron-native' &&
          s.status !== 'invalid' &&
          (isSecurityAlert || allowDesktopPush),
      )
      if (desktopSubs.length > 0) {
        const res = await electronNotificationAdapter.dispatch(uidStr, desktopSubs, payload)
        summary.adapters.windows = res
        summary.sent += res.sent
        summary.queued += res.queued
        summary.failed += res.failed
        summary.removed += res.removed
      }
    }

    if (targetPlatform === 'all' || targetPlatform === 'android') {
      const androidSubs = typedSubs.filter(
        (s) =>
          (s.provider === 'fcm' ||
            s.provider === 'expo' ||
            s.provider === 'android-local' ||
            s.endpoint.startsWith('fcm://') ||
            s.endpoint.startsWith('expo://')) &&
          s.status !== 'invalid' &&
          (isSecurityAlert || allowAndroidPush),
      )
      if (androidSubs.length > 0) {
        const res = await androidFcmAdapter.dispatch(uidStr, androidSubs, payload)
        summary.adapters.android = res
        summary.sent += res.sent
        summary.queued += res.queued
        summary.failed += res.failed
        summary.removed += res.removed
      }
    }

    if (summary.sent + summary.queued + summary.failed + summary.removed > 0) {
      logger.info('[pushSender] Push dispatch complete', {
        userId: uidStr,
        tag: payload.tag,
        targetPlatform,
        sent: summary.sent,
        queued: summary.queued,
        failed: summary.failed,
        removed: summary.removed,
      })
    }
  } catch (err) {
    logger.error('[pushSender] Unexpected error', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
  }

  return summary
}

export function isPushConfigured(): boolean {
  return isWebPushConfigured()
}

/**
 * Process due push retries with exponential backoff (called by the existing scheduler).
 */
export async function processPendingPushRetries(limit = 50): Promise<{
  processed: number
  succeeded: number
  deadLettered: number
}> {
  const stats = { processed: 0, succeeded: 0, deadLettered: 0 }
  try {
    await connectDB()
    const now = new Date()
    const dueDeliveries = await NotificationDelivery.find({
      status: 'retrying',
      provider: { $in: ['web-push', 'expo-push', 'fcm'] },
      nextRetryAt: { $lte: now },
    })
      .sort({ nextRetryAt: 1 })
      .limit(limit)

    for (const delivery of dueDeliveries) {
      stats.processed += 1
      const nextAttempt = (delivery.attemptCount ?? 1) + 1
      const [notif, sub] = await Promise.all([
        Notification.findOne({ _id: delivery.notificationId, userId: delivery.userId }).lean(),
        delivery.subscriptionId
          ? PushSubscription.findOne({ _id: delivery.subscriptionId, userId: delivery.userId }).lean()
          : null,
      ])

      if (!notif || !sub || sub.status === 'invalid' || sub.status === 'revoked') {
        delivery.status = 'dead_lettered'
        delivery.nextRetryAt = null
        delivery.failureReason = !notif ? 'Notification deleted' : 'Subscription unavailable'
        await delivery.save().catch(() => undefined)
        stats.deadLettered += 1
        continue
      }

      const payload: PushPayload = {
        notificationId: notif._id.toString(),
        type: notif.type,
        priority: notif.priority ?? 'normal',
        title: notif.title,
        body: notif.message,
        target: notif.target as NotificationTarget | undefined,
        deepLink: notif.deepLink,
        metadata: notif.metadata,
        tag: notif.type === 'security' ? 'SECURITY_ALERT' : `lifeflow-${notif.type ?? 'general'}`,
      }

      if (delivery.provider === 'web-push') {
        if (!ensureVapid()) continue
        const webpush = require('web-push') // eslint-disable-line @typescript-eslint/no-require-imports
        const resolvedUrl = resolveNotificationWebPath(payload)
        try {
          await webpush.sendNotification(
            {
              endpoint: sub.endpoint,
              expirationTime: sub.expirationTime ?? null,
              keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
            },
            JSON.stringify({ ...payload, url: resolvedUrl, deepLink: resolvedUrl }),
            { timeout: 8000 },
          )
          delivery.status = 'provider_accepted'
          delivery.attemptCount = nextAttempt
          delivery.lastAttemptAt = now
          delivery.providerAcceptedAt = now
          delivery.nextRetryAt = null
          delivery.failureReason = undefined
          await delivery.save().catch(() => undefined)
          stats.succeeded += 1
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode
          const isGone = statusCode === 410 || statusCode === 404
          const nextRetryAt = isGone ? null : computeNextRetryDate(nextAttempt, now)
          delivery.attemptCount = nextAttempt
          delivery.lastAttemptAt = now
          delivery.providerStatusCode = statusCode
          delivery.failureReason = err instanceof Error ? err.message.slice(0, 240) : String(err).slice(0, 240)
          delivery.nextRetryAt = nextRetryAt
          delivery.status = nextRetryAt ? 'retrying' : 'dead_lettered'
          await delivery.save().catch(() => undefined)
          if (isGone) {
            await PushSubscription.deleteOne({ _id: sub._id }).catch(() => undefined)
          }
          if (delivery.status === 'dead_lettered') stats.deadLettered += 1
        }
      } else if (delivery.provider === 'fcm') {
        const res = await sendFcmSingle(
          delivery.userId.toString(),
          sub as unknown as PlatformSubscriptionRecord,
          payload,
          nextAttempt,
        )
        if (res.ok) stats.succeeded += 1
        else if (res.removed) stats.deadLettered += 1
      } else if (delivery.provider === 'expo-push') {
        const res = await sendExpoNotifications(
          delivery.userId.toString(),
          [{ _id: sub._id, expoPushToken: sub.expoPushToken, endpoint: sub.endpoint }],
          payload,
        )
        const first = res[0]
        if (first?.ok) {
          delivery.status = 'provider_accepted'
          delivery.attemptCount = nextAttempt
          delivery.lastAttemptAt = now
          delivery.providerAcceptedAt = now
          delivery.nextRetryAt = null
          delivery.failureReason = undefined
          await delivery.save().catch(() => undefined)
          stats.succeeded += 1
        } else {
          const nextRetryAt = first?.removed ? null : computeNextRetryDate(nextAttempt, now)
          delivery.attemptCount = nextAttempt
          delivery.lastAttemptAt = now
          delivery.nextRetryAt = nextRetryAt
          delivery.status = nextRetryAt ? 'retrying' : 'dead_lettered'
          delivery.failureReason = first?.removed ? 'DeviceNotRegistered' : first?.error || 'Expo retry failed'
          await delivery.save().catch(() => undefined)
          if (delivery.status === 'dead_lettered') stats.deadLettered += 1
        }
      }
    }
  } catch (err) {
    logger.error('[pushSender] processPendingPushRetries failed', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
  }
  return stats
}
