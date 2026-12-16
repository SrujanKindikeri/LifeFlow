import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { handleApiAuthError } from '@/lib/auth/errors'
import { DEVICE_TOKEN_TTL_MS, hashDeviceToken } from '@/lib/desktopIntelligenceAuth'
import { isDesktopIntelligenceEnabled } from '@/lib/settings'
import { requireAuth } from '@/lib/session'
import DesktopAgentDevice from '@/models/DesktopAgentDevice'

const registerSchema = z.object({
  deviceId: z.string().trim().min(4).max(120),
  deviceName: z.string().trim().min(1).max(120),
  platform: z.string().trim().max(32).default('win32'),
  agentVersion: z.string().trim().max(32).default('0.2.0'),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    if (!(await isDesktopIntelligenceEnabled())) {
      return NextResponse.json(
        {
          error: 'Desktop Intelligence has been disabled by your administrator.',
          code: 'FEATURE_DISABLED',
        },
        { status: 403 },
      )
    }
    const body = await req.json()
    const parsed = registerSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const existing = await DesktopAgentDevice.findOne({
      userId: auth.userId,
      deviceId: parsed.data.deviceId,
    })

    if (existing?.revoked) {
      return NextResponse.json(
        { error: 'This device was revoked. Re-enable or remove it from Settings → Desktop Intelligence.' },
        { status: 403 },
      )
    }

    const rawToken = crypto.randomBytes(32).toString('hex')
    const tokenExpiresAt = new Date(Date.now() + DEVICE_TOKEN_TTL_MS)

    const device = await DesktopAgentDevice.findOneAndUpdate(
      { userId: auth.userId, deviceId: parsed.data.deviceId },
      {
        $set: {
          lifeFlowId: auth.lifeFlowId,
          deviceName: parsed.data.deviceName,
          platform: parsed.data.platform,
          agentVersion: parsed.data.agentVersion,
          deviceTokenHash: hashDeviceToken(rawToken),
          tokenExpiresAt,
          revoked: false,
          revokedAt: null,
          lastHeartbeatAt: new Date(),
        },
      },
      { upsert: true, new: true },
    ).lean()

    return NextResponse.json({
      ok: true,
      deviceId: device.deviceId,
      deviceToken: rawToken,
      tokenExpiresAt: tokenExpiresAt.toISOString(),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
