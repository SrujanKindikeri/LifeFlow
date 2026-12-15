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
} from './types'

let vapidInitialised = false

export function resetVapidInit(): void {
  vapidInitialised = false
}

export function isWebPushConfigured(): boolean {
  return !!(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY &&
    process.env.VAPID_PRIVATE_KEY
  )
}

export function ensureVapid(): boolean {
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
    logger.error('[WebPushAdapter] Failed to initialise VAPID', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return false
  }
}

export class WebPushAdapter implements PlatformDeliveryAdapter {
  readonly platform = 'web' as const

  isConfigured(): boolean {
    return isWebPushConfigured()
  }

  async dispatch(
    userId: string,
    subscriptions: PlatformSubscriptionRecord[],
    payload: PushPayload,
  ): Promise<AdapterDispatchSummary> {
    const summary: AdapterDispatchSummary = {
      platform: 'web',
      attempted: subscriptions.length,
      sent: 0,
      queued: 0,
      failed: 0,
      removed: 0,
      configured: this.isConfigured(),
    }

    if (subscriptions.length === 0) return summary

    if (!ensureVapid()) {
      summary.lastError = 'VAPID keys not configured'
      for (const sub of subscriptions) {
        const deviceKey = sub.deviceId || `web:${sub._id.toString()}`
        await upsertDeliveryRecord({
          notificationId: payload.notificationId,
          userId,
          subscriptionId: sub._id,
          deviceKey,
          platform: 'web',
          provider: 'web-push',
          status: 'failed',
          attemptCount: 1,
          failureReason: summary.lastError,
        })
        summary.failed += 1
      }
      return summary
    }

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

    await Promise.all(
      subscriptions.map(async (sub) => {
        const deviceKey = sub.deviceId || `web:${sub._id.toString()}`
        if (!sub.keys?.p256dh || !sub.keys?.auth) {
          summary.failed += 1
          return
        }
        await upsertDeliveryRecord({
          notificationId: payload.notificationId,
          userId,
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
            userId,
            subscriptionId: sub._id,
            deviceKey,
            platform: 'web',
            provider: 'web-push',
            status: 'provider_accepted',
            attemptCount: 1,
            providerStatusCode: 201,
          })
          summary.sent += 1
        } catch (err: unknown) {
          const statusCode = (err as { statusCode?: number })?.statusCode
          const isGone = statusCode === 410 || statusCode === 404
          const errMsg = err instanceof Error ? err.message : String(err)
          summary.lastError = errMsg

          if (isGone) {
            await PushSubscription.deleteOne({ _id: sub._id }).catch(() => undefined)
            await upsertDeliveryRecord({
              notificationId: payload.notificationId,
              userId,
              subscriptionId: sub._id,
              deviceKey,
              platform: 'web',
              provider: 'web-push',
              status: 'dead_lettered',
              attemptCount: 1,
              providerStatusCode: statusCode,
              failureReason: 'Subscription expired (404/410)',
            })
            summary.removed += 1
            return
          }

          const nextRetryAt = computeNextRetryDate(1)
          await upsertDeliveryRecord({
            notificationId: payload.notificationId,
            userId,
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
          logger.warn('[WebPushAdapter] Delivery failed', {
            userId,
            statusCode,
            errorMessage: errMsg,
          })
          summary.failed += 1
        }
      }),
    )

    return summary
  }
}

export const webPushAdapter = new WebPushAdapter()
