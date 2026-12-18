import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import { checkDeviceUpdate, parseSemver } from '@/lib/releases/updateService'
import type { ReleasePlatform } from '@/models/AppRelease'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const body = (await req.json().catch(() => ({}))) as {
      platform?: unknown
      installedVersion?: unknown
      buildNumber?: unknown
      deviceId?: unknown
      manual?: unknown
    }

    const platform = body.platform === 'windows' || body.platform === 'android' ? body.platform : null
    if (!platform) {
      return NextResponse.json({ error: 'Platform must be "windows" or "android".' }, { status: 400 })
    }

    const installedVersion =
      typeof body.installedVersion === 'string' ? body.installedVersion.trim() : ''
    if (!installedVersion || !parseSemver(installedVersion)) {
      return NextResponse.json({ error: 'Valid installedVersion is required.' }, { status: 400 })
    }

    const deviceId =
      typeof body.deviceId === 'string' && body.deviceId.trim()
        ? body.deviceId.trim().slice(0, 128)
        : ''
    if (!deviceId) {
      return NextResponse.json({ error: 'deviceId is required.' }, { status: 400 })
    }

    const buildNumber =
      typeof body.buildNumber === 'number' && Number.isFinite(body.buildNumber)
        ? Math.max(1, Math.floor(body.buildNumber))
        : 1

    await connectDB()
    const result = await checkDeviceUpdate({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      platform: platform as ReleasePlatform,
      deviceId,
      installedVersion,
      buildNumber,
      manual: body.manual === true,
    })

    return NextResponse.json(result)
  } catch (err) {
    return handleApiAuthError(err)
  }
}
