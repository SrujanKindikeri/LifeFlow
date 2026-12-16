import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { handleApiAuthError } from '@/lib/auth/errors'
import { isDeviceOnline } from '@/lib/desktopIntelligenceAuth'
import { isDesktopIntelligenceEnabled } from '@/lib/settings'
import { requireAuth } from '@/lib/session'
import DesktopAgentDevice from '@/models/DesktopAgentDevice'
import DesktopRemoteCommand from '@/models/DesktopRemoteCommand'

const createCommandSchema = z.object({
  deviceId: z.string().trim().min(4).max(120),
  commandType: z.enum([
    'show_island',
    'hide_island',
    'expand_island',
    'collapse_island',
    'move_island',
    'reset_island_position',
    'change_appearance',
    'change_sections',
    'start_focus',
    'pause_focus',
    'resume_focus',
    'stop_focus',
    'pause_monitoring',
    'resume_monitoring',
    'update_preferences',
    'refresh_analytics',
  ]),
  params: z.record(z.string(), z.unknown()).default({}),
})

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth()
    await connectDB()

    await DesktopRemoteCommand.updateMany(
      { userId: auth.userId, status: 'pending', expiresAt: { $lte: new Date() } },
      { $set: { status: 'expired' } },
    )

    const deviceId = req.nextUrl.searchParams.get('deviceId')
    const query: Record<string, unknown> = { userId: auth.userId }
    if (deviceId) query.deviceId = deviceId

    const commands = await DesktopRemoteCommand.find(query).sort({ createdAt: -1 }).limit(20).lean()
    return NextResponse.json({
      commands: commands.map((c) => ({
        commandId: c.commandId,
        deviceId: c.deviceId,
        commandType: c.commandType,
        params: c.params,
        status: c.status,
        error: c.error ?? null,
        createdAt: c.createdAt.toISOString(),
        expiresAt: c.expiresAt.toISOString(),
        completedAt: c.completedAt ? c.completedAt.toISOString() : null,
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

const MONITORING_COMMANDS = new Set(['pause_monitoring', 'resume_monitoring', 'refresh_analytics'])

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const parsed = createCommandSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    if (MONITORING_COMMANDS.has(parsed.data.commandType) && !(await isDesktopIntelligenceEnabled())) {
      return NextResponse.json(
        { error: 'Desktop Intelligence has been disabled by your administrator.', code: 'FEATURE_DISABLED' },
        { status: 403 },
      )
    }

    await connectDB()
    const device = await DesktopAgentDevice.findOne({
      userId: auth.userId,
      deviceId: parsed.data.deviceId,
    }).lean()

    if (!device) {
      return NextResponse.json({ error: 'Desktop device not found.' }, { status: 404 })
    }
    if (device.revoked) {
      return NextResponse.json({ error: 'Desktop device is revoked.' }, { status: 403 })
    }
    if (!isDeviceOnline(device)) {
      return NextResponse.json(
        { error: 'Desktop PC is offline or disconnected. Remote commands require an active connection.' },
        { status: 409 },
      )
    }

    const commandId = crypto.randomUUID()
    const expiresAt = new Date(Date.now() + 60_000)

    const cmd = await DesktopRemoteCommand.create({
      commandId,
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      deviceId: parsed.data.deviceId,
      commandType: parsed.data.commandType,
      params: parsed.data.params,
      status: 'pending',
      expiresAt,
    })

    return NextResponse.json(
      {
        command: {
          commandId: cmd.commandId,
          deviceId: cmd.deviceId,
          commandType: cmd.commandType,
          params: cmd.params,
          status: cmd.status,
          createdAt: cmd.createdAt.toISOString(),
          expiresAt: cmd.expiresAt.toISOString(),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
