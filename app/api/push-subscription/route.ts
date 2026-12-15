/**
 * /api/push-subscription — Manage browser push subscriptions.
 *
 * POST   — Register or refresh a push subscription for the current user.
 * DELETE — Remove a push subscription (unsubscribe from this device).
 * GET    — Return whether the current user has any active push subscriptions.
 *
 * SECURITY
 * ────────
 * - All handlers require an authenticated session via requireAuth().
 * - userId is always sourced from the session — never from the request body.
 * - One user can never modify another user's subscriptions.
 * - The endpoint URL from the browser is treated as opaque — we only store
 *   and forward it; we never log it in full (it may contain encoded user info
 *   on some push services).
 */

import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import PushSubscription from '@/models/PushSubscription'
import logger from '@/lib/logger'

export const dynamic = 'force-dynamic'

// ─── Validation ───────────────────────────────────────────────────────────────

interface PushSubscriptionBody {
  endpoint: string
  expirationTime: number | null
  keys: {
    p256dh: string
    auth: string
  }
}

interface ExpoPushSubscriptionBody {
  provider: 'expo'
  token: string
  deviceId?: string
  deviceName?: string
  appVersion?: string
}

interface NativeRelayDeviceBody {
  provider: 'electron-native' | 'android-local'
  platform: 'windows' | 'android'
  deviceId: string
  deviceName?: string
  appVersion?: string
}

function isValidWebSubscription(body: unknown): body is PushSubscriptionBody {
  if (!body || typeof body !== 'object') return false
  const b = body as Record<string, unknown>
  if (typeof b.endpoint !== 'string' || !b.endpoint.startsWith('https://')) return false
  if (!b.keys || typeof b.keys !== 'object') return false
  const k = b.keys as Record<string, unknown>
  if (typeof k.p256dh !== 'string' || !k.p256dh) return false
  if (typeof k.auth !== 'string' || !k.auth) return false
  return true
}

function isValidNativeRelayDevice(body: unknown): body is NativeRelayDeviceBody {
  if (!body || typeof body !== 'object') return false
  const b = body as Record<string, unknown>
  if (b.provider !== 'electron-native' && b.provider !== 'android-local') return false
  if (b.platform !== 'windows' && b.platform !== 'android') return false
  if (typeof b.deviceId !== 'string') return false
  const id = b.deviceId.trim()
  return id.length >= 6 && id.length <= 120 && /^[a-zA-Z0-9._:-]+$/.test(id)
}

function isValidExpoSubscription(body: unknown): body is ExpoPushSubscriptionBody {
  if (!body || typeof body !== 'object') return false
  const b = body as Record<string, unknown>
  if (b.provider !== 'expo') return false
  if (typeof b.token !== 'string') return false
  const t = b.token.trim()
  return (
    t.length >= 16 &&
    t.length <= 240 &&
    /^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9._-]+\]$/.test(t)
  )
}

// ─── POST — register / refresh ────────────────────────────────────────────────

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()

    await connectDB()
    const userAgent = (req.headers.get('user-agent') ?? '').slice(0, 200)

    if (isValidNativeRelayDevice(body)) {
      const deviceId = body.deviceId.trim()
      const endpoint = `${body.platform}://${deviceId}`
      await PushSubscription.findOneAndUpdate(
        { userId, endpoint },
        {
          $set: {
            lifeFlowId,
            provider: body.provider,
            platform: body.platform,
            deviceId,
            deviceName: typeof body.deviceName === 'string' ? body.deviceName.slice(0, 120) : undefined,
            appVersion: typeof body.appVersion === 'string' ? body.appVersion.slice(0, 40) : undefined,
            status: 'active',
            failureCount: 0,
            lastSeenAt: new Date(),
            expirationTime: null,
            keys: { p256dh: body.provider, auth: body.platform },
            userAgent,
          },
        },
        { upsert: true, returnDocument: 'after' },
      )
      logger.info('[push-subscription] Native device registered', { userId, platform: body.platform })
      return NextResponse.json({ ok: true, provider: body.provider, platform: body.platform }, { status: 201 })
    }

    if (isValidExpoSubscription(body)) {
      const token = body.token.trim()
      const endpoint = `expo://${token}`
      await PushSubscription.findOneAndUpdate(
        { userId, endpoint },
        {
          $set: {
            lifeFlowId,
            provider: 'expo',
            platform: 'android',
            deviceId: typeof body.deviceId === 'string' ? body.deviceId.slice(0, 120) : undefined,
            deviceName: typeof body.deviceName === 'string' ? body.deviceName.slice(0, 120) : undefined,
            appVersion: typeof body.appVersion === 'string' ? body.appVersion.slice(0, 40) : undefined,
            status: 'active',
            failureCount: 0,
            lastSeenAt: new Date(),
            expoPushToken: token,
            expirationTime: null,
            keys: { p256dh: 'expo', auth: 'expo' },
            userAgent,
          },
        },
        { upsert: true, returnDocument: 'after' }
      )
      logger.info('[push-subscription] Expo push token registered', { userId })
      return NextResponse.json({ ok: true, provider: 'expo' }, { status: 201 })
    }

    if (!isValidWebSubscription(body)) {
      return NextResponse.json(
        { error: 'Invalid push subscription object.' },
        { status: 400 }
      )
    }

    // Upsert: if this endpoint already exists for this user, refresh its keys
    // and expiry; otherwise create a new document.
    await PushSubscription.findOneAndUpdate(
      { userId, endpoint: body.endpoint },
      {
        $set: {
          lifeFlowId,
          provider: 'web',
          platform: 'web',
          status: 'active',
          failureCount: 0,
          lastSeenAt: new Date(),
          expirationTime: body.expirationTime ?? null,
          keys:           body.keys,
          userAgent,
        },
      },
      { upsert: true, returnDocument: 'after' }
    )

    logger.info('[push-subscription] Subscription registered', { userId })

    return NextResponse.json({ ok: true }, { status: 201 })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    logger.error('[push-subscription] POST failed', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: 'Failed to save subscription.' }, { status: 500 })
  }
}

// ─── DELETE — unsubscribe from this device ────────────────────────────────────

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth()
    const body = await req.json().catch(() => ({})) as Record<string, unknown>

    await connectDB()

    if (body.provider === 'expo' && typeof body.token === 'string' && body.token.trim()) {
      await PushSubscription.deleteOne({ userId, endpoint: `expo://${body.token.trim()}` })
      logger.info('[push-subscription] Expo push token removed', { userId })
    } else if (body.endpoint && typeof body.endpoint === 'string') {
      // Remove a specific subscription (this device only).
      await PushSubscription.deleteOne({ userId, endpoint: body.endpoint })
      logger.info('[push-subscription] Subscription removed (specific endpoint)', { userId })
    } else {
      // Remove ALL subscriptions for this user (full unsubscribe).
      await PushSubscription.deleteMany({ userId })
      logger.info('[push-subscription] All subscriptions removed for user', { userId })
    }

    return NextResponse.json({ ok: true })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    logger.error('[push-subscription] DELETE failed', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: 'Failed to remove subscription.' }, { status: 500 })
  }
}

// ─── GET — check subscription status ─────────────────────────────────────────

export async function GET(_req: NextRequest): Promise<NextResponse> {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const subs = await PushSubscription.find({ userId, status: { $ne: 'revoked' } })
      .select('provider platform deviceId deviceName appVersion status lastSeenAt createdAt')
      .lean()
    const devices = subs.map((s) => ({
      id: s._id.toString(),
      provider: s.provider ?? 'web',
      platform: s.platform ?? (s.provider === 'expo' ? 'android' : 'web'),
      deviceId: s.deviceId ?? null,
      deviceName: s.deviceName ?? null,
      appVersion: s.appVersion ?? null,
      status: s.status ?? 'active',
      lastSeenAt: s.lastSeenAt ? new Date(s.lastSeenAt).toISOString() : null,
    }))
    return NextResponse.json({
      subscribed: devices.length > 0,
      count: devices.length,
      devices,
    })
  } catch (err) {
    if (err instanceof Error && err.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    logger.error('[push-subscription] GET failed', {
      errorMessage: err instanceof Error ? err.message : String(err),
    })
    return NextResponse.json({ error: 'Failed to check subscription.' }, { status: 500 })
  }
}
