import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import { parseSemver, recordDeviceUpdateAction, type DeviceUpdateAction } from '@/lib/releases/updateService'
import type { ReleasePlatform } from '@/models/AppRelease'

export const dynamic = 'force-dynamic'

const ALLOWED_ACTIONS = new Set<DeviceUpdateAction>([
  'dismiss',
  'notification_delivered',
  'notification_opened',
  'download_started',
  'download_succeeded',
  'download_failed',
  'install_started',
  'install_succeeded',
  'install_failed',
])

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const body = (await req.json().catch(() => ({}))) as {
      platform?: unknown
      deviceId?: unknown
      action?: unknown
      version?: unknown
      installedVersion?: unknown
      error?: unknown
    }

    const platform = body.platform === 'windows' || body.platform === 'android' ? body.platform : null
    const action =
      typeof body.action === 'string' && ALLOWED_ACTIONS.has(body.action as DeviceUpdateAction)
        ? (body.action as DeviceUpdateAction)
        : null
    const deviceId =
      typeof body.deviceId === 'string' && body.deviceId.trim()
        ? body.deviceId.trim().slice(0, 128)
        : ''
    const version = typeof body.version === 'string' ? body.version.trim() : ''

    if (!platform || !action || !deviceId || !parseSemver(version)) {
      return NextResponse.json(
        { error: 'Valid platform, deviceId, action, and version are required.' },
        { status: 400 },
      )
    }

    await connectDB()
    const res = await recordDeviceUpdateAction({
      userId: auth.userId,
      platform: platform as ReleasePlatform,
      deviceId,
      action,
      version,
      installedVersion: typeof body.installedVersion === 'string' ? body.installedVersion : undefined,
      error: typeof body.error === 'string' ? body.error : undefined,
    })

    return NextResponse.json(res)
  } catch (err) {
    return handleApiAuthError(err)
  }
}
