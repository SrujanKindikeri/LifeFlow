import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { checkPushTestLimit, getClientIp } from '@/lib/auth/rate-limit'
import Notification from '@/models/Notification'
import PushSubscription from '@/models/PushSubscription'
import { isFcmConfigured, isPushConfigured, sendPushToUser } from '@/lib/pushSender'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const ip = getClientIp(req)
    const rate = checkPushTestLimit(ip, userId)
    if (!rate.allowed) {
      const retryAfterSeconds = Math.max(1, Math.ceil((rate.resetAt - Date.now()) / 1000))
      return NextResponse.json(
        {
          error: `Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} before sending another test notification.`,
          code: 'RATE_LIMITED',
          retryAfterSeconds,
        },
        {
          status: 429,
          headers: { 'Retry-After': String(retryAfterSeconds) },
        },
      )
    }

    const body = (await req.json().catch(() => ({}))) as { platform?: 'all' | 'web' | 'windows' | 'android' }
    const targetPlatform =
      body.platform === 'web' || body.platform === 'windows' || body.platform === 'android'
        ? body.platform
        : 'all'

    await connectDB()
    const notification = await Notification.create({
      userId,
      lifeFlowId,
      title: targetPlatform === 'all'
        ? 'LifeFlow Test Notification'
        : `LifeFlow ${targetPlatform.toUpperCase()} Test Notification`,
      message: 'Real-time native notification delivery test from LifeFlow.',
      type: 'general',
      priority: 'normal',
      category: 'system',
      target: { module: 'profile', action: 'view' },
      deepLink: '/app/profile',
      metadata: { isTest: true },
    })

    const pushSummary = await sendPushToUser(userId, {
      notificationId: notification._id.toString(),
      type: 'general',
      priority: 'normal',
      title: notification.title,
      body: notification.message,
      target: { module: 'profile', action: 'view' },
      deepLink: '/app/profile',
      metadata: { isTest: true },
      tag: `lifeflow-test-${notification._id.toString()}`,
      targetPlatform,
    })

    const subs = await PushSubscription.find({ userId, status: { $ne: 'revoked' } })
      .select('platform provider')
      .lean()

    const byPlatform = {
      web: subs.filter((s) => (s.platform ?? 'web') === 'web').length,
      windows: subs.filter((s) => s.platform === 'windows').length,
      android: subs.filter((s) => s.platform === 'android').length,
    }

    return NextResponse.json({
      ok: true,
      targetPlatform,
      notificationId: notification._id.toString(),
      registeredDevices: subs.length,
      byPlatform,
      pushSummary,
      vapidConfigured: isPushConfigured(),
      fcmConfigured: isFcmConfigured(),
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to dispatch test notification' }, { status: 500 })
  }
}
