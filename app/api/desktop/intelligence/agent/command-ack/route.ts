import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateDesktopAgentRequest } from '@/lib/desktopIntelligenceAuth'
import { isDesktopIntelligenceEnabled } from '@/lib/settings'
import DesktopRemoteCommand from '@/models/DesktopRemoteCommand'

const ackSchema = z.object({
  commandId: z.string().trim().min(1).max(120),
  status: z.enum(['executing', 'completed', 'failed']),
  result: z.record(z.string(), z.unknown()).optional(),
  error: z.string().max(500).optional(),
})

export async function POST(req: NextRequest) {
  const authRes = await authenticateDesktopAgentRequest(req)
  if (!authRes.ok) {
    return NextResponse.json({ error: authRes.error }, { status: authRes.status })
  }
  if (!(await isDesktopIntelligenceEnabled())) {
    return NextResponse.json(
      { error: 'Desktop Intelligence has been disabled by your administrator.', code: 'FEATURE_DISABLED' },
      { status: 403 },
    )
  }

  const body = await req.json()
  const parsed = ackSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
  }

  const device = authRes.device
  const cmd = await DesktopRemoteCommand.findOne({
    commandId: parsed.data.commandId,
    userId: device.userId,
    deviceId: device.deviceId,
  })

  if (!cmd) {
    return NextResponse.json({ error: 'Command not found for this device.' }, { status: 404 })
  }
  if (cmd.status === 'expired' || cmd.expiresAt.getTime() <= Date.now()) {
    cmd.status = 'expired'
    await cmd.save()
    return NextResponse.json({ error: 'Command expired.' }, { status: 409 })
  }

  cmd.status = parsed.data.status
  if (parsed.data.result) cmd.result = parsed.data.result
  if (parsed.data.error) cmd.error = parsed.data.error
  if (parsed.data.status === 'completed' || parsed.data.status === 'failed') {
    cmd.completedAt = new Date()
  }
  await cmd.save()

  return NextResponse.json({ ok: true, status: cmd.status })
}
