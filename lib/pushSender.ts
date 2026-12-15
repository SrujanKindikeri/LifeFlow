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

    const [subs, userDoc] = await Promise.all([
      PushSubscription.find({ userId }).sort({ _id: 1 }).lean(),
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
    const categoryAllowed = isNotificationCategoryEnabled(prefs, payload.target?.module ?? payload.type)
    const inQuietHours = isWithinQuietHours(new Date(), userDoc?.timezone, prefs)

    if (!isSecurityAlert && (!categoryAllowed || inQuietHours)) {
      return summary
    }

    const allowBrowserPush = prefs?.browserPushEnabled !== false
    const allowAndroidPush = prefs?.androidPushEnabled !== false

    const webSubs = subs.filter(
      (s) =>
        (s.provider ?? 'web') !== 'expo' &&
        s.endpoint.startsWith('https://') &&
        (isSecurityAlert || allowBrowserPush),
    )
    const expoSubs = subs.filter(
      (s) =>
        (s.provider === 'expo' || s.endpoint.startsWith('expo://')) &&
        (isSecurityAlert || allowAndroidPush),
    ) as unknown as Array<{ _id: mongoose.Types.ObjectId; expoPushToken?: string; endpoint: string }>

    const allResults: SendResult[] = []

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
        target: payload.target,
        metadata: payload.metadata,
        tag: payload.tag ?? 'lifeflow-general',
      })

      const webResults = await Promise.all(
        webSubs.map(async (sub): Promise<SendResult> => {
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
            )
            return { ok: true }
          } catch (err: unknown) {
            const statusCode = (err as { statusCode?: number })?.statusCode
            const isGone = statusCode === 410 || statusCode === 404

            if (isGone) {
              await PushSubscription.deleteOne({ _id: sub._id }).catch(() => undefined)
              logger.info('[pushSender] Removed stale web push subscription', {
                userId: uidStr,
                statusCode,
              })
              return { ok: false, removed: true }
            }

            logger.warn('[pushSender] Web Push delivery failed', {
              userId: uidStr,
              statusCode,
              errorMessage: err instanceof Error ? err.message : String(err),
            })
            return { ok: false }
          }
        }),
      )
      allResults.push(...webResults)
    }

    if (expoSubs.length > 0) {
      const expoResults = await sendExpoNotifications(uidStr, expoSubs, payload)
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
