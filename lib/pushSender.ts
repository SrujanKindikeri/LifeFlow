/**
 * lib/pushSender.ts — Unified server-side Web Push (VAPID) + Android Expo Push sender.
 *
 * Sends push notifications to all registered devices for a given user across:
 *   1. Web browsers via `web-push` (VAPID) — provider: 'web'
 *   2. Android native app via Expo Push API — provider: 'expo'
 *
 * Channel preferences (`browserPushEnabled`, `androidPushEnabled`) on the User
 * document are respected automatically when checked.
 *
 * Stale / expired subscriptions (Web 404/410, Expo DeviceNotRegistered) are
 * automatically removed from MongoDB.
 */

import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import PushSubscription from '@/models/PushSubscription'
import NotificationDelivery, {
  type DeliveryPlatform,
  type DeliveryProvider,
  type DeliveryStatus,
} from '@/models/NotificationDelivery'
import Notification from '@/models/Notification'
import User from '@/models/User'
import logger from '@/lib/logger'

import { resolveNotificationWebPath, type NotificationTarget } from '@/lib/notifications/deep-link'
import {
  isNotificationCategoryEnabled,
  isWithinQuietHours,
  type NotificationPreferencesShape,
} from '@/lib/notifications/preferences'

export interface PushPayload {
  /** Notification title — keep under ~50 chars for reliable OS display. */
  title: string
  /** Notification body — keep under ~100 chars; avoid sensitive PII. */
  body: string
  /** Relative path to open when the notification is clicked. */
  url?: string
  /** Notification tag for grouping. */
  tag?: string
  /** Database Notification ID for mark-as-read on click. */
  notificationId?: string
  /** Notification type (task, habit, expense, reminder, project, security, etc.). */
  type?: string
  /** Priority level. */
  priority?: 'low' | 'normal' | 'high' | 'urgent'
  /** Structured target payload for cross-platform deep linking. */
  target?: NotificationTarget
  /** Validated internal deep-link path. */
  deepLink?: string
  /** Optional safe metadata. */
  metadata?: Record<string, string | number | boolean>
}

let vapidInitialised = false

function ensureVapid(): boolean {
  if (vapidInitialised) return true

  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ''
  const privateKey = process.env.VAPID_PRIVATE_KEY ?? ''
  const subject =
    process.env.VAPID_SUBJECT ??
    `mailto:${process.env.EMAIL_FROM ?? 'noreply@lifeflow.app'}`

  if (!publicKey || !privateKey) {
    return false
  }

  try {
    const webpush = require('web-push') // eslint-disable-line @typescript-eslint/no-require-imports
    webpush.setVapidDetails(subject, publicKey, privateKey)
    vapidInitialised = true
    return true
  } catch (err) {
    logger.error('[pushSender] Failed to initialise VAPID', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return false
  }
}

export function resetVapidInit(): void {
  vapidInitialised = false
}

const MAX_RETRY_ATTEMPTS = 4
const RETRY_BACKOFF_MS = [30_000, 120_000, 600_000, 1_800_000]

export function computeNextRetryDate(attemptCount: number, now = new Date()): Date | null {
  if (attemptCount >= MAX_RETRY_ATTEMPTS) return null
  const delay = RETRY_BACKOFF_MS[Math.min(attemptCount, RETRY_BACKOFF_MS.length - 1)]
  return new Date(now.getTime() + delay)
}

async function upsertDeliveryRecord(params: {
  notificationId?: string
  userId: string
  subscriptionId?: mongoose.Types.ObjectId
  deviceKey: string
  platform: DeliveryPlatform
  provider: DeliveryProvider
  status: DeliveryStatus
  attemptCount?: number
  nextRetryAt?: Date | null
  providerStatusCode?: number
  failureReason?: string
}): Promise<void> {
  if (!params.notificationId || !mongoose.Types.ObjectId.isValid(params.notificationId)) return
  const idempotencyKey = `${params.notificationId}:${params.deviceKey}`
  const now = new Date()
  const updateSet: Record<string, unknown> = {
    status: params.status,
    lastAttemptAt: now,
    nextRetryAt: params.nextRetryAt ?? null,
  }
  if (typeof params.attemptCount === 'number') updateSet.attemptCount = params.attemptCount
  if (typeof params.providerStatusCode === 'number') updateSet.providerStatusCode = params.providerStatusCode
  if (params.failureReason) updateSet.failureReason = params.failureReason.slice(0, 240)
  if (params.status === 'provider_accepted') updateSet.providerAcceptedAt = now

  await NotificationDelivery.findOneAndUpdate(
    { idempotencyKey },
    {
      $setOnInsert: {
        notificationId: new mongoose.Types.ObjectId(params.notificationId),
        userId: new mongoose.Types.ObjectId(params.userId),
        subscriptionId: params.subscriptionId,
        deviceKey: params.deviceKey,
        platform: params.platform,
        provider: params.provider,
        idempotencyKey,
      },
      $set: updateSet,
    },
    { upsert: true },
  ).catch(() => undefined)
}

interface SendResult {
  ok: boolean
  removed?: boolean
}

const EXPO_PUSH_ENDPOINT = 'https://exp.push.io/api/v2/push/send'

async function sendExpoNotifications(
  userId: string,
  expoSubs: Array<{ _id: mongoose.Types.ObjectId; expoPushToken?: string; endpoint: string }>,
  payload: PushPayload,
): Promise<SendResult[]> {
  if (expoSubs.length === 0) return []

  const validItems = expoSubs
    .map((s) => ({
      sub: s,
      token: s.expoPushToken || s.endpoint.replace(/^expo:\/\//, ''),
    }))
    .filter((item) => /^(ExponentPushToken|ExpoPushToken)\[.+\]$/.test(item.token))

  if (validItems.length === 0) return []

  const resolvedUrl = resolveNotificationWebPath(payload)
  const messages = validItems.map((item) => ({
    to: item.token,
    sound: 'default',
    title: payload.title.slice(0, 80),
    body: payload.body.slice(0, 180),
    channelId: payload.tag === 'SECURITY_ALERT' ? 'lifeflow-security' : 'lifeflow-default',
    data: {
      url: resolvedUrl,
      deepLink: resolvedUrl,
      notificationId: payload.notificationId,
      type: payload.type,
      target: payload.target,
      metadata: payload.metadata,
      tag: payload.tag ?? 'lifeflow-general',
    },
  }))

  try {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      'Accept-Encoding': 'gzip, deflate',
      'Content-Type': 'application/json',
    }
    if (process.env.EXPO_ACCESS_TOKEN) {
      headers.Authorization = `Bearer ${process.env.EXPO_ACCESS_TOKEN}`
    }

    const res = await fetch(EXPO_PUSH_ENDPOINT, {
      method: 'POST',
      headers,
      body: JSON.stringify(messages),
      signal: AbortSignal.timeout(8000),
    })

    if (!res.ok) {
      logger.warn('[pushSender] Expo Push API returned non-OK', {
        userId,
        status: res.status,
      })
      return validItems.map(() => ({ ok: false }))
    }

    const body = (await res.json().catch(() => ({}))) as {
      data?: Array<{
        status?: 'ok' | 'error'
        details?: { error?: string }
      }>
    }

    const tickets = Array.isArray(body.data) ? body.data : []
    const results: SendResult[] = []

    for (let i = 0; i < validItems.length; i += 1) {
      const ticket = tickets[i]
      if (!ticket || ticket.status === 'ok') {
        results.push({ ok: true })
        continue
      }
      if (ticket.details?.error === 'DeviceNotRegistered') {
        await PushSubscription.deleteOne({ _id: validItems[i].sub._id }).catch(() => undefined)
        logger.info('[pushSender] Removed unregistered Expo token', { userId })
        results.push({ ok: false, removed: true })
      } else {
        results.push({ ok: false })
      }
    }
    return results
  } catch (err) {
    logger.warn('[pushSender] Expo Push request failed', {
      userId,
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return validItems.map(() => ({ ok: false }))
  }
}

export async function sendPushToUser(
  userId: string | mongoose.Types.ObjectId,
  payload: PushPayload,
): Promise<{ sent: number; failed: number; removed: number }> {
  const summary = { sent: 0, failed: 0, removed: 0 }
  const uidStr = userId.toString()

  try {
    await connectDB()

    const subs = await PushSubscription.find({ userId, status: { $ne: 'revoked' } })
      .sort({ _id: 1 })
      .lean()
    const userDoc = await User.findById(userId)
      .select('timezone notificationPreferences')
      .lean<{
        timezone?: string
        notificationPreferences?: NotificationPreferencesShape
      } | null>()

    if (subs.length === 0) return summary

    const prefs = userDoc?.notificationPreferences
    const isSecurityAlert = payload.tag === 'SECURITY_ALERT' || payload.type === 'security'
    const categoryAllowed = isNotificationCategoryEnabled(prefs, payload.target?.module ?? payload.type)
    const inQuietHours = isWithinQuietHours(new Date(), userDoc?.timezone, prefs)

    if (!isSecurityAlert && (!categoryAllowed || inQuietHours)) {
      return summary
    }

    const allowBrowserPush = prefs?.browserPushEnabled !== false
    const allowDesktopPush = prefs?.desktopPushEnabled !== false
    const allowAndroidPush = prefs?.androidPushEnabled !== false

    const webSubs = subs.filter(
      (s) =>
        (s.provider ?? 'web') === 'web' &&
        s.status !== 'invalid' &&
        s.endpoint.startsWith('https://') &&
        (isSecurityAlert || allowBrowserPush),
    )
    const expoSubs = subs.filter(
      (s) =>
        (s.provider === 'expo' || s.endpoint.startsWith('expo://')) &&
        s.status !== 'invalid' &&
        (isSecurityAlert || allowAndroidPush),
    ) as unknown as Array<{ _id: mongoose.Types.ObjectId; expoPushToken?: string; endpoint: string; deviceId?: string }>
    const desktopRelaySubs = subs.filter(
      (s) =>
        s.provider === 'electron-native' &&
        s.status !== 'invalid' &&
        (isSecurityAlert || allowDesktopPush),
    )
    const androidLocalSubs = subs.filter(
      (s) =>
        s.provider === 'android-local' &&
        s.status !== 'invalid' &&
        (isSecurityAlert || allowAndroidPush),
    )

    const allResults: SendResult[] = []

    // Record queued delivery entries for Windows & Android sync-relay devices
    for (const dSub of desktopRelaySubs) {
      await upsertDeliveryRecord({
        notificationId: payload.notificationId,
        userId: uidStr,
        subscriptionId: dSub._id,
        deviceKey: dSub.deviceId || `windows:${dSub._id.toString()}`,
        platform: 'windows',
        provider: 'electron-native',
        status: 'queued',
        attemptCount: 1,
      })
    }
    for (const aSub of androidLocalSubs) {
      await upsertDeliveryRecord({
        notificationId: payload.notificationId,
        userId: uidStr,
        subscriptionId: aSub._id,
        deviceKey: aSub.deviceId || `android:${aSub._id.toString()}`,
        platform: 'android',
        provider: 'android-local',
        status: 'queued',
        attemptCount: 1,
      })
    }

    if (webSubs.length > 0 && ensureVapid()) {
      const webpush = require('web-push') // eslint-disable-line @typescript-eslint/no-require-imports
      const resolvedUrl = resolveNotificationWebPath(payload)
      const payloadString = JSON.stringify({
        title: payload.title,
        body: payload.body,
        url: resolvedUrl,
        deepLink: resolvedUrl,
        notificationId: payload.notificationId,
        type: payload.type,
        priority: payload.priority ?? 'normal',
        target: payload.target,
        metadata: payload.metadata,
        tag: payload.tag ?? 'lifeflow-general',
      })

      const webResults = await Promise.all(
        webSubs.map(async (sub): Promise<SendResult> => {
          const deviceKey = sub.deviceId || `web:${sub._id.toString()}`
          await upsertDeliveryRecord({
            notificationId: payload.notificationId,
            userId: uidStr,
            subscriptionId: sub._id,
            deviceKey,
            platform: 'web',
            provider: 'web-push',
            status: 'sent_to_provider',
            attemptCount: 1,
          })
          try {
            await webpush.sendNotification(
              {
                endpoint: sub.endpoint,
                expirationTime: sub.expirationTime ?? null,
                keys: {
                  p256dh: sub.keys.p256dh,
                  auth: sub.keys.auth,
                },
              },
              payloadString,
              { timeout: 8000 },
            )
            await upsertDeliveryRecord({
              notificationId: payload.notificationId,
              userId: uidStr,
              subscriptionId: sub._id,
              deviceKey,
              platform: 'web',
              provider: 'web-push',
              status: 'provider_accepted',
              attemptCount: 1,
              providerStatusCode: 201,
            })
            return { ok: true }
          } catch (err: unknown) {
            const statusCode = (err as { statusCode?: number })?.statusCode
            const isGone = statusCode === 410 || statusCode === 404
            const errMsg = err instanceof Error ? err.message : String(err)

            if (isGone) {
              await PushSubscription.deleteOne({ _id: sub._id }).catch(() => undefined)
              await upsertDeliveryRecord({
                notificationId: payload.notificationId,
                userId: uidStr,
                subscriptionId: sub._id,
                deviceKey,
                platform: 'web',
                provider: 'web-push',
                status: 'dead_lettered',
                attemptCount: 1,
                providerStatusCode: statusCode,
                failureReason: 'Subscription expired (404/410)',
              })
              logger.info('[pushSender] Removed stale web push subscription', {
                userId: uidStr,
                statusCode,
              })
              return { ok: false, removed: true }
            }

            const nextRetryAt = computeNextRetryDate(1)
            await upsertDeliveryRecord({
              notificationId: payload.notificationId,
              userId: uidStr,
              subscriptionId: sub._id,
              deviceKey,
              platform: 'web',
              provider: 'web-push',
              status: nextRetryAt ? 'retrying' : 'dead_lettered',
              attemptCount: 1,
              nextRetryAt,
              providerStatusCode: statusCode,
              failureReason: errMsg,
            })
            logger.warn('[pushSender] Web Push delivery failed', {
              userId: uidStr,
              statusCode,
              errorMessage: errMsg,
            })
            return { ok: false }
          }
        }),
      )
      allResults.push(...webResults)
    }

    if (expoSubs.length > 0) {
      const expoResults = await sendExpoNotifications(uidStr, expoSubs, payload)
      for (let i = 0; i < expoSubs.length; i += 1) {
        const sub = expoSubs[i]
        const res = expoResults[i]
        const deviceKey = sub.deviceId || `expo:${sub._id.toString()}`
        await upsertDeliveryRecord({
          notificationId: payload.notificationId,
          userId: uidStr,
          subscriptionId: sub._id,
          deviceKey,
          platform: 'android',
          provider: 'expo-push',
          status: res?.ok ? 'provider_accepted' : res?.removed ? 'dead_lettered' : 'retrying',
          attemptCount: 1,
          nextRetryAt: res?.ok || res?.removed ? null : computeNextRetryDate(1),
          failureReason: res?.removed ? 'DeviceNotRegistered' : res?.ok ? undefined : 'Expo push delivery failed',
        })
      }
      allResults.push(...expoResults)
    }

    for (const r of allResults) {
      if (r.ok) summary.sent += 1
      else if (r.removed) summary.removed += 1
      else summary.failed += 1
    }

    if (allResults.length > 0) {
      logger.info('[pushSender] Push delivery complete', {
        userId: uidStr,
        tag: payload.tag,
        ...summary,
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
  return !!(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY &&
    process.env.VAPID_PRIVATE_KEY
  )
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
      provider: { $in: ['web-push', 'expo-push'] },
      nextRetryAt: { $lte: now },
    })
      .sort({ nextRetryAt: 1 })
      .limit(limit)

    for (const delivery of dueDeliveries) {
      stats.processed += 1
      const nextAttempt = (delivery.attemptCount ?? 1) + 1
      const [notif, sub] = await Promise.all([
        Notification.findOne({ _id: delivery.notificationId, userId: delivery.userId }).lean(),
        delivery.subscriptionId ? PushSubscription.findOne({ _id: delivery.subscriptionId, userId: delivery.userId }).lean() : null,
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
          delivery.failureReason = first?.removed ? 'DeviceNotRegistered' : 'Expo retry failed'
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
