import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import { parseSemver, recordDeviceUpdateAction } from '@/lib/releases/updateService'
import type { ReleasePlatform } from '@/models/AppRelease'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const body = (await req.json().catch(() => ({}))) as {
      platform?: unknown
      deviceId?: unknown
      action?: unknown
      version?: unknown
      error?: unknown
    }

    const platform = body.platform === 'windows' || body.platform === 'android' ? body.platform : null
    const action =
      body.action === 'dismiss' ||
      body.action === 'download_started' ||
      body.action === 'download_succeeded' ||
      body.action === 'download_failed'
        ? body.action
        : null
    const deviceId =
      typeof body.deviceId === 'string' && body.deviceId.trim()
        ? body.deviceId.trim().slice(0, 128)
        : ''
    const version = typeof body.version === 'string' ? body.version.trim() : ''

    if (!platform || !action || !deviceId || !parseSemver(version)) {
      return NextResponse.json(
        {
          error:
            'platform, deviceId, action (dismiss|download_started|download_succeeded|download_failed), and version are required.',
        },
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
      error: typeof body.error === 'string' ? body.error : undefined,
    })

    return NextResponse.json(res)
  } catch (err) {
    return handleApiAuthError(err)
  }
}
