import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import Notification from '@/models/Notification'
import PushSubscription from '@/models/PushSubscription'
import NotificationDelivery, {
  type DeliveryPlatform,
  type DeliveryProvider,
} from '@/models/NotificationDelivery'

export const dynamic = 'force-dynamic'

const VALID_ACK_EVENTS = new Set(['device_received', 'displayed', 'clicked'])

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth({ skipActivityUpdate: true })
    const body = (await req.json().catch(() => ({}))) as {
      notificationId?: string
      event?: string
      platform?: DeliveryPlatform
      provider?: DeliveryProvider
      deviceKey?: string
    }

    if (
      !body.notificationId ||
      !mongoose.Types.ObjectId.isValid(body.notificationId) ||
      !body.event ||
      !VALID_ACK_EVENTS.has(body.event)
    ) {
      return NextResponse.json({ error: 'Invalid delivery acknowledgement payload' }, { status: 400 })
    }

    await connectDB()

    // Ownership check: verify the notification belongs to the authenticated user
    const notif = await Notification.findOne({ _id: body.notificationId, userId })
      .select('_id read')
      .lean<{ _id: mongoose.Types.ObjectId; read: boolean } | null>()

    if (!notif) {
      return NextResponse.json({ error: 'Notification not found' }, { status: 404 })
    }

    const platform: DeliveryPlatform =
      body.platform === 'windows' || body.platform === 'android' ? body.platform : 'web'
    const provider: DeliveryProvider =
      body.provider ??
      (platform === 'windows'
        ? 'electron-native'
        : platform === 'android'
          ? 'android-local'
          : 'web-push')
    const deviceKey = (body.deviceKey && body.deviceKey.trim().slice(0, 140)) || `${platform}:default`
    const idempotencyKey = `${body.notificationId}:${deviceKey}`

    const now = new Date()
    const setFields: Record<string, unknown> = {
      status: body.event,
    }
    if (body.event === 'device_received') setFields.deviceReceivedAt = now
    if (body.event === 'displayed') setFields.displayedAt = now
    if (body.event === 'clicked') setFields.clickedAt = now

    await NotificationDelivery.findOneAndUpdate(
      { idempotencyKey },
      {
        $setOnInsert: {
          notificationId: notif._id,
          userId: new mongoose.Types.ObjectId(userId),
          deviceKey,
          platform,
          provider,
          idempotencyKey,
          attemptCount: 1,
        },
        $set: setFields,
      },
      { upsert: true },
    )

    if (body.event === 'clicked' && !notif.read) {
      await Notification.updateOne({ _id: notif._id, userId }, { $set: { read: true } }).catch(() => undefined)
    }

    if (body.event === 'displayed' || body.event === 'clicked') {
      await PushSubscription.updateMany(
        { userId, platform, ...(body.deviceKey ? { deviceId: body.deviceKey } : {}) },
        { $set: { lastSuccessfulDeliveryAt: now, lastSeenAt: now, failureCount: 0, lastFailureReason: null } },
      ).catch(() => undefined)
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to record delivery acknowledgement' }, { status: 500 })
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth({ skipActivityUpdate: true })
    const { searchParams } = new URL(req.url)
    const notificationId = searchParams.get('notificationId')

    if (!notificationId || !mongoose.Types.ObjectId.isValid(notificationId)) {
      return NextResponse.json({ error: 'Valid notificationId is required' }, { status: 400 })
    }

    await connectDB()
    const deliveries = await NotificationDelivery.find({ userId, notificationId })
      .select('platform provider status attemptCount lastAttemptAt providerAcceptedAt deviceReceivedAt displayedAt clickedAt failureReason')
      .lean()

    return NextResponse.json({ deliveries })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to fetch delivery status' }, { status: 500 })
  }
}
