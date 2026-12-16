import { NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { handleApiAuthError } from '@/lib/auth/errors'
import { isDeviceOnline } from '@/lib/desktopIntelligenceAuth'
import { isDesktopIntelligenceEnabled, isDynamicIslandEnabled } from '@/lib/settings'
import { requireAuth } from '@/lib/session'
import DesktopAgentDevice from '@/models/DesktopAgentDevice'
import DesktopDailyReportConfig from '@/models/DesktopDailyReportConfig'
import DesktopDailyReportLog from '@/models/DesktopDailyReportLog'
import DesktopRemoteCommand from '@/models/DesktopRemoteCommand'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const auth = await requireAuth()
    const [desktopIntelligenceEnabled, dynamicIslandEnabled] = await Promise.all([
      isDesktopIntelligenceEnabled(),
      isDynamicIslandEnabled(),
    ])
    if (!desktopIntelligenceEnabled) {
      return NextResponse.json(
        { error: 'Desktop Intelligence is unavailable.', code: 'FEATURE_DISABLED' },
        { status: 404 },
      )
    }

    await connectDB()

    // Expire any stale pending commands before returning state
    await DesktopRemoteCommand.updateMany(
      { userId: auth.userId, status: 'pending', expiresAt: { $lte: new Date() } },
      { $set: { status: 'expired' } },
    )

    const [devices, recentCommands, reportConfig, reportLogs, user] = await Promise.all([
      DesktopAgentDevice.find({ userId: auth.userId }).sort({ lastHeartbeatAt: -1 }).lean(),
      DesktopRemoteCommand.find({ userId: auth.userId }).sort({ createdAt: -1 }).limit(20).lean(),
      DesktopDailyReportConfig.findOne({ userId: auth.userId }).lean(),
      DesktopDailyReportLog.find({ userId: auth.userId }).sort({ reportDate: -1 }).limit(14).lean(),
      User.findById(auth.userId).select('email timezone').lean(),
    ])

    return NextResponse.json({
      globalEnabled: desktopIntelligenceEnabled,
      desktopIntelligenceEnabled,
      dynamicIslandEnabled,
      disabledMessage: desktopIntelligenceEnabled
        ? null
        : 'Desktop Intelligence has been disabled by your administrator.',
      devices: devices.map((d) => ({
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        platform: d.platform,
        agentVersion: d.agentVersion,
        revoked: Boolean(d.revoked),
        connected: isDeviceOnline(d),
        lastHeartbeatAt: d.lastHeartbeatAt ? d.lastHeartbeatAt.toISOString() : null,
        lastSyncAt: d.lastSyncAt ? d.lastSyncAt.toISOString() : null,
        islandState: d.islandState,
        monitoringState: desktopIntelligenceEnabled
          ? d.monitoringState
          : {
              ...d.monitoringState,
              desktopFocusEnabled: false,
              trackingPaused: true,
              currentApp: null,
              currentCategory: null,
              isIdle: false,
            },
        systemHealth: desktopIntelligenceEnabled ? d.systemHealth ?? null : null,
      })),
      recentCommands: recentCommands.map((c) => ({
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
      reportConfig: reportConfig
        ? {
            enabled: reportConfig.enabled,
            deliveryEmail: reportConfig.deliveryEmail,
            deliveryTime: reportConfig.deliveryTime,
            timezone: reportConfig.timezone,
            sections: reportConfig.sections,
          }
        : {
            enabled: false,
            deliveryEmail: user?.email ?? '',
            deliveryTime: '08:00',
            timezone: user?.timezone ?? 'Asia/Kolkata',
            sections: {
              desktopUsage: true,
              studyAnalytics: true,
              tasksAndHabits: true,
              academicPerformance: true,
              aiRecommendations: true,
              systemHealthWarnings: false,
            },
          },
      reportLogs: reportLogs.map((l) => ({
        reportDate: l.reportDate,
        deliveryEmail: l.deliveryEmail,
        status: l.status,
        smtpAcceptedAt: l.smtpAcceptedAt ? l.smtpAcceptedAt.toISOString() : null,
        smtpMessageId: l.smtpMessageId ?? null,
        lastError: l.lastError ?? null,
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
