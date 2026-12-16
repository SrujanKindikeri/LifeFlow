import { NextRequest, NextResponse } from 'next/server'
import { authenticateDesktopAgentRequest } from '@/lib/desktopIntelligenceAuth'
import { isDesktopIntelligenceEnabled, isDynamicIslandEnabled } from '@/lib/settings'
import DesktopRemoteCommand, { type DesktopRemoteCommandType } from '@/models/DesktopRemoteCommand'

const MONITORING_COMMANDS: DesktopRemoteCommandType[] = [
  'pause_monitoring',
  'resume_monitoring',
  'refresh_analytics',
]

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const authRes = await authenticateDesktopAgentRequest(req)
  if (!authRes.ok) {
    return NextResponse.json({ error: authRes.error }, { status: authRes.status })
  }

  const device = authRes.device
  const now = new Date()
  const [desktopIntelligenceEnabled, dynamicIslandEnabled] = await Promise.all([
    isDesktopIntelligenceEnabled(),
    isDynamicIslandEnabled(),
  ])

  const body = (await req.json().catch(() => ({}))) as {
    agentVersion?: string
    lastSyncAt?: string | null
    islandState?: Record<string, unknown>
    monitoringState?: Record<string, unknown>
    systemHealth?: Record<string, unknown> | null
  }

  device.lastHeartbeatAt = now
  if (typeof body.agentVersion === 'string' && body.agentVersion.trim()) {
    device.agentVersion = body.agentVersion.trim().slice(0, 32)
  }
  if (typeof body.lastSyncAt === 'string' && body.lastSyncAt) {
    const dt = new Date(body.lastSyncAt)
    if (!Number.isNaN(dt.getTime())) device.lastSyncAt = dt
  }
  if (body.islandState && typeof body.islandState === 'object') {
    device.islandState = { ...device.islandState, ...body.islandState }
  }

  if (!desktopIntelligenceEnabled) {
    // Only disable desktop monitoring & system health; keep Dynamic Island state & timer active
    device.monitoringState = {
      ...device.monitoringState,
      desktopFocusEnabled: false,
      trackingPaused: true,
      currentApp: null,
      currentCategory: null,
      isIdle: false,
    }
    device.systemHealth = null
    await DesktopRemoteCommand.updateMany(
      {
        userId: device.userId,
        deviceId: device.deviceId,
        status: 'pending',
        commandType: { $in: MONITORING_COMMANDS },
      },
      { $set: { status: 'expired', error: 'Desktop Intelligence disabled by administrator.' } },
    )
  } else {
    if (body.monitoringState && typeof body.monitoringState === 'object') {
      device.monitoringState = { ...device.monitoringState, ...body.monitoringState }
    }
    if (body.systemHealth !== undefined) {
      device.systemHealth = body.systemHealth as typeof device.systemHealth
    }
  }
  await device.save()

  // Expire stale commands first
  await DesktopRemoteCommand.updateMany(
    {
      userId: device.userId,
      deviceId: device.deviceId,
      status: 'pending',
      expiresAt: { $lte: now },
    },
    { $set: { status: 'expired' } },
  )

  // Fetch non-expired pending commands and mark them acknowledged
  const pending = await DesktopRemoteCommand.find({
    userId: device.userId,
    deviceId: device.deviceId,
    status: 'pending',
    expiresAt: { $gt: now },
  }).sort({ createdAt: 1 })

  const outCommands = []
  for (const cmd of pending) {
    cmd.status = 'acknowledged'
    cmd.acknowledgedAt = now
    await cmd.save()
    outCommands.push({
      commandId: cmd.commandId,
      commandType: cmd.commandType,
      params: cmd.params,
      expiresAt: cmd.expiresAt.toISOString(),
    })
  }

  return NextResponse.json({
    ok: true,
    globalEnabled: desktopIntelligenceEnabled,
    desktopIntelligenceEnabled,
    dynamicIslandEnabled,
    disabledByAdmin: !desktopIntelligenceEnabled,
    serverTime: now.toISOString(),
    commands: outCommands,
  })
}
