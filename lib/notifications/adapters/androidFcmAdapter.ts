import crypto from 'node:crypto'
import PushSubscription from '@/models/PushSubscription'
import logger from '@/lib/logger'
import { resolveNotificationWebPath } from '@/lib/notifications/deep-link'
import {
  computeNextRetryDate,
  upsertDeliveryRecord,
  type AdapterDispatchSummary,
  type PlatformDeliveryAdapter,
  type PlatformSubscriptionRecord,
  type PushPayload,
  type SendResult,
} from './types'

const EXPO_PUSH_ENDPOINT = 'https://exp.push.io/api/v2/push/send'

export function isFcmConfigured(): boolean {
  return !!(
    process.env.FIREBASE_PROJECT_ID &&
    process.env.FIREBASE_CLIENT_EMAIL &&
    process.env.FIREBASE_PRIVATE_KEY
  )
}

async function getFcmAccessToken(): Promise<string | null> {
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL ?? ''
  const rawPrivateKey = process.env.FIREBASE_PRIVATE_KEY ?? ''
  if (!clientEmail || !rawPrivateKey) return null
  const privateKey = rawPrivateKey.replace(/\\n/g, '\n')
  const nowSec = Math.floor(Date.now() / 1000)
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString('base64url')
  const claim = Buffer.from(
    JSON.stringify({
      iss: clientEmail,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  ).toString('base64url')
  const signingInput = `${header}.${claim}`
  const signature = crypto.createSign('RSA-SHA256').update(signingInput).sign(privateKey, 'base64url')
  const assertion = `${signingInput}.${signature}`

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }).toString(),
    signal: AbortSignal.timeout(8000),
  })
  if (!tokenRes.ok) return null
  const data = (await tokenRes.json().catch(() => ({}))) as { access_token?: string }
  return data.access_token ?? null
}

export async function sendFcmSingle(
  userId: string,
  sub: PlatformSubscriptionRecord,
  payload: PushPayload,
  attemptCount = 1,
): Promise<SendResult> {
  const projectId = process.env.FIREBASE_PROJECT_ID ?? ''
  const deviceKey = sub.deviceId || `fcm:${sub._id.toString()}`
  if (!isFcmConfigured()) {
    const failureReason = 'FCM server credentials not configured'
    await upsertDeliveryRecord({
      notificationId: payload.notificationId,
      userId,
      subscriptionId: sub._id,
      deviceKey,
      platform: 'android',
      provider: 'fcm',
      status: 'failed',
      attemptCount,
      failureReason,
    })
    return { ok: false, error: failureReason }
  }

  const accessToken = await getFcmAccessToken().catch(() => null)
  if (!accessToken) {
    return { ok: false, error: 'Failed to mint FCM OAuth access token' }
  }

  const resolvedUrl = resolveNotificationWebPath(payload)
  const token = sub.fcmToken || sub.endpoint.replace(/^fcm:\/\//, '')
  try {
    const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: {
          token,
          notification: {
            title: payload.title.slice(0, 80),
            body: payload.body.slice(0, 180),
          },
          data: {
            url: resolvedUrl,
            deepLink: resolvedUrl,
            notificationId: payload.notificationId ?? '',
            type: payload.type ?? 'general',
          },
          android: {
            priority: payload.priority === 'urgent' || payload.priority === 'high' ? 'HIGH' : 'NORMAL',
            notification: {
              channel_id: payload.tag === 'SECURITY_ALERT' ? 'lifeflow-security' : 'lifeflow-default',
            },
          },
        },
      }),
      signal: AbortSignal.timeout(8000),
    })

    if (res.ok) {
      await upsertDeliveryRecord({
        notificationId: payload.notificationId,
        userId,
        subscriptionId: sub._id,
        deviceKey,
        platform: 'android',
        provider: 'fcm',
        status: 'provider_accepted',
        attemptCount,
        providerStatusCode: res.status,
      })
      return { ok: true }
    }

    const errBody = (await res.json().catch(() => ({}))) as { error?: { status?: string; message?: string } }
    const isUnregistered = res.status === 404 || errBody.error?.status === 'UNREGISTERED'
    const reason = errBody.error?.message || `FCM HTTP ${res.status}`
    if (isUnregistered) {
      await PushSubscription.deleteOne({ _id: sub._id }).catch(() => undefined)
    }
    const nextRetryAt = isUnregistered ? null : computeNextRetryDate(attemptCount)
    await upsertDeliveryRecord({
      notificationId: payload.notificationId,
      userId,
      subscriptionId: sub._id,
      deviceKey,
      platform: 'android',
      provider: 'fcm',
      status: nextRetryAt ? 'retrying' : 'dead_lettered',
      attemptCount,
      nextRetryAt,
      providerStatusCode: res.status,
      failureReason: reason,
    })
    return { ok: false, removed: isUnregistered, error: reason }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    const nextRetryAt = computeNextRetryDate(attemptCount)
    await upsertDeliveryRecord({
      notificationId: payload.notificationId,
      userId,
      subscriptionId: sub._id,
      deviceKey,
      platform: 'android',
      provider: 'fcm',
      status: nextRetryAt ? 'retrying' : 'dead_lettered',
      attemptCount,
      nextRetryAt,
      failureReason: reason,
    })
    return { ok: false, error: reason }
  }
}

export async function sendExpoNotifications(
  userId: string,
  expoSubs: PlatformSubscriptionRecord[],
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
      logger.warn('[AndroidFCMAdapter] Expo Push API returned non-OK', {
        userId,
        status: res.status,
      })
      return validItems.map(() => ({ ok: false, error: `Expo HTTP ${res.status}` }))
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
        results.push({ ok: false, removed: true, error: 'DeviceNotRegistered' })
      } else {
        results.push({ ok: false, error: ticket.details?.error || 'Expo push error' })
      }
    }
    return results
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    logger.warn('[AndroidFCMAdapter] Expo Push request failed', {
      userId,
      errorMessage: msg,
    })
    return validItems.map(() => ({ ok: false, error: msg }))
  }
}

export class AndroidFCMAdapter implements PlatformDeliveryAdapter {
  readonly platform = 'android' as const

  isConfigured(): boolean {
    return isFcmConfigured()
  }

  async dispatch(
    userId: string,
    subscriptions: PlatformSubscriptionRecord[],
    payload: PushPayload,
  ): Promise<AdapterDispatchSummary> {
    const summary: AdapterDispatchSummary = {
      platform: 'android',
      attempted: subscriptions.length,
      sent: 0,
      queued: 0,
      failed: 0,
      removed: 0,
      configured: this.isConfigured(),
    }

    if (subscriptions.length === 0) return summary

    const fcmSubs = subscriptions.filter(
      (s) => s.provider === 'fcm' || s.endpoint.startsWith('fcm://'),
    )
    const expoSubs = subscriptions.filter(
      (s) => s.provider === 'expo' || s.endpoint.startsWith('expo://'),
    )
    const localRelaySubs = subscriptions.filter(
      (s) => s.provider === 'android-local',
    )

    for (const fSub of fcmSubs) {
      const res = await sendFcmSingle(userId, fSub, payload, 1)
      if (res.ok) summary.sent += 1
      else if (res.removed) summary.removed += 1
      else summary.failed += 1
      if (res.error) summary.lastError = res.error
    }

    if (expoSubs.length > 0) {
      const expoResults = await sendExpoNotifications(userId, expoSubs, payload)
      for (let i = 0; i < expoSubs.length; i += 1) {
        const sub = expoSubs[i]
        const res = expoResults[i]
        const deviceKey = sub.deviceId || `expo:${sub._id.toString()}`
        const nextRetryAt = res?.ok || res?.removed ? null : computeNextRetryDate(1)
        await upsertDeliveryRecord({
          notificationId: payload.notificationId,
          userId,
          subscriptionId: sub._id,
          deviceKey,
          platform: 'android',
          provider: 'expo-push',
          status: res?.ok ? 'provider_accepted' : res?.removed ? 'dead_lettered' : nextRetryAt ? 'retrying' : 'failed',
          attemptCount: 1,
          nextRetryAt,
          failureReason: res?.error,
        })
        if (res?.ok) summary.sent += 1
        else if (res?.removed) summary.removed += 1
        else summary.failed += 1
        if (res?.error) summary.lastError = res.error
      }
    }

    for (const aSub of localRelaySubs) {
      const deviceKey = aSub.deviceId || `android:${aSub._id.toString()}`
      await upsertDeliveryRecord({
        notificationId: payload.notificationId,
        userId,
        subscriptionId: aSub._id,
        deviceKey,
        platform: 'android',
        provider: 'android-local',
        status: 'queued',
        attemptCount: 1,
      })
      summary.queued += 1
    }

    return summary
  }
}

export const androidFcmAdapter = new AndroidFCMAdapter()
