import mongoose from 'mongoose'
import PushSubscription from '@/models/PushSubscription'
import NotificationDelivery, {
  type DeliveryPlatform,
  type DeliveryProvider,
  type DeliveryStatus,
} from '@/models/NotificationDelivery'
import { type NotificationTarget } from '@/lib/notifications/deep-link'

export interface PushPayload {
  title: string
  body: string
  url?: string
  tag?: string
  notificationId?: string
  type?: string
  priority?: 'low' | 'normal' | 'high' | 'urgent'
  target?: NotificationTarget
  deepLink?: string
  metadata?: Record<string, string | number | boolean>
  targetPlatform?: 'all' | 'web' | 'windows' | 'android'
}

export interface SendResult {
  ok: boolean
  removed?: boolean
  queued?: boolean
  error?: string
}

export interface AdapterDispatchSummary {
  platform: DeliveryPlatform
  attempted: number
  sent: number
  queued: number
  failed: number
  removed: number
  configured: boolean
  lastError?: string
}

export interface PlatformSubscriptionRecord {
  _id: mongoose.Types.ObjectId
  provider?: string
  platform?: string
  deviceId?: string
  endpoint: string
  expirationTime?: number | null
  keys?: { p256dh: string; auth: string }
  expoPushToken?: string
  fcmToken?: string
  status?: string
}

export interface PlatformDeliveryAdapter {
  readonly platform: DeliveryPlatform
  isConfigured(): boolean
  dispatch(
    userId: string,
    subscriptions: PlatformSubscriptionRecord[],
    payload: PushPayload,
  ): Promise<AdapterDispatchSummary>
}

const MAX_RETRY_ATTEMPTS = 4
const RETRY_BACKOFF_MS = [30_000, 120_000, 600_000, 1_800_000]

export function computeNextRetryDate(attemptCount: number, now = new Date()): Date | null {
  if (attemptCount >= MAX_RETRY_ATTEMPTS) return null
  const delay = RETRY_BACKOFF_MS[Math.min(attemptCount, RETRY_BACKOFF_MS.length - 1)]
  return new Date(now.getTime() + delay)
}

export async function upsertDeliveryRecord(params: {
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
  if (params.status === 'provider_accepted') {
    updateSet.providerAcceptedAt = now
    if (params.subscriptionId) {
      await PushSubscription.updateOne(
        { _id: params.subscriptionId, userId: params.userId },
        { $set: { lastSuccessfulDeliveryAt: now, failureCount: 0, lastFailureReason: null } },
      ).catch(() => undefined)
    }
  } else if (params.status === 'retrying' || params.status === 'failed' || params.status === 'dead_lettered') {
    if (params.subscriptionId && params.failureReason) {
      await PushSubscription.updateOne(
        { _id: params.subscriptionId, userId: params.userId },
        { $inc: { failureCount: 1 }, $set: { lastFailureReason: params.failureReason.slice(0, 240) } },
      ).catch(() => undefined)
    }
  }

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
