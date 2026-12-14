/**
 * GET /api/admin/user-profile/[publicId]
 *
 * Detailed administrator-only view of a single user's activity, sessions,
 * usage, reliability, and activity timeline.
 *
 * Response sections
 * ─────────────────
 * account:     { name, email, publicId, accountStatus, createdAt }
 * sessions:    recent and active sessions with device info
 * loginHistory: login/logout/revocation events from SecurityEvent
 * usage:       { mostUsedModule, moduleVisits, moduleActiveTime,
 *               recentNavigation, dailyActiveTime, lastSeenModule }
 * reliability: { failedOps, repeatedErrors, lastError }
 * timeline:    chronological events (ModuleEvent) with module, operation, outcome
 *
 * Privacy: administrators see activity METADATA, not private user content
 * (note text, task titles, expense amounts are never included).
 */

import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, requireRole, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import UserSession, { HEARTBEAT_ACTIVE_MINUTES, HEARTBEAT_RECENT_MINUTES } from '@/models/UserSession'
import { resolveSessionStatus, revokeSession, revokeAllUserSessions } from '@/lib/session-tracking'
import SecurityEvent from '@/models/SecurityEvent'
import ModuleEvent from '@/models/ModuleEvent'
import AnalyticsEvent from '@/models/AnalyticsEvent'
import FeatureUsageEvent from '@/models/FeatureUsageEvent'
import NotificationLog from '@/models/NotificationLog'
import PushSubscription from '@/models/PushSubscription'
import SystemIssue from '@/models/SystemIssue'
import { FEATURE_USAGE_CATALOG } from '@/lib/analytics/feature-usage'
import mongoose from 'mongoose'

function sanitizeDiagText(text: string | null | undefined): string | null {
  if (!text) return null
  return text
    .replace(/(bearer\s+)[a-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*\S+/gi, '$1=[REDACTED]')
    .replace(/(mongodb(\+srv)?|smtps?|https?):\/\/[^@\s]+@/gi, '$1://[REDACTED]@')
    .slice(0, 400)
}

export const dynamic = 'force-dynamic'

const MODULE_LABELS: Record<string, string> = {
  notes: 'Notes', tasks: 'Tasks', habits: 'Habits',
  projects: 'Projects', expenses: 'Expenses', subscriptions: 'Subscriptions',
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ publicId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    await connectDB()

    const { publicId } = await params

    // ── Find user ───────────────────────────────────────────────────────────
    const user = await User.findOne({ publicId })
      .select('name email publicId accountStatus emailVerified timezone notificationsTested notificationPreferences emailNotifications createdAt')
      .lean<{
        _id: mongoose.Types.ObjectId
        name: string
        email: string
        publicId: string
        accountStatus?: string
        emailVerified?: boolean
        timezone?: string
        notificationsTested?: boolean
        notificationPreferences?: Record<string, unknown>
        emailNotifications?: Record<string, unknown>
        createdAt: Date
      } | null>()

    if (!user) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'User not found.' } },
        { status: 404 },
      )
    }

    const isSilentPoll = req.nextUrl.searchParams.get('silent') === '1'
    if (!isSilentPoll) {
      void writeAuditLog({
        actor: admin,
        action: 'admin_user_diagnostic_viewed',
        result: 'success',
        target: { type: 'user', id: publicId },
        metadata: { source: 'user_diagnostic_profile' },
      })
    }

    const now = new Date()
    const since30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

    const userObjectId = user._id

    // ── Run all queries in parallel ──────────────────────────────────────────
    const [
      // Sessions (last 24h window, TTL)
      sessions,
      // Login history (security events for this user, last 30 days)
      loginHistory,
      // Module usage: operations by module for this user
      moduleUsage,
      // Daily active time (heartbeat session durations per day)
      // (estimated from heartbeat timestamps — labeled as estimated)
      dailyActivity,
      // Recent events (timeline, last 100)
      recentEvents,
      // Reliability: failures for this user
      failureStats,
      // Last error
      lastError,
      // Section views by this user (AnalyticsEvent)
      sectionViews,
    ] = await Promise.all([

      // ── Sessions ──────────────────────────────────────────────────────────
      UserSession.find({ userId: userObjectId, lastSeenAt: { $gte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } })
        .sort({ lastSeenAt: -1 })
        .limit(50)
        .select('sessionId status lastSeenAt sessionStartedAt lastModule platform appVersion currentRoute syncStatus browser browserVersion os osVersion deviceCategory ip ipSource approximateLocation revokedAt loggedOutAt')
        .lean(),

      // ── Login history ─────────────────────────────────────────────────────
      SecurityEvent.find({
        $or: [
          { userId: userObjectId },
          { publicId },
        ],
        createdAt: { $gte: since30 },
      })
        .sort({ createdAt: -1 })
        .limit(50)
        .select('eventType outcome ip deviceCategory browser metadata createdAt')
        .lean(),

      // ── Module usage (operations by module) ────────────────────────────────
      ModuleEvent.aggregate<{
        _id: string; totalOps: number; successes: number; failures: number; lastActivity: Date
      }>([
        { $match: { userId: userObjectId, createdAt: { $gte: since30 } } },
        {
          $group: {
            _id:           '$module',
            totalOps:      { $sum: 1 },
            successes:     { $sum: { $cond: [{ $eq: ['$outcome', 'success'] }, 1, 0] } },
            failures:      { $sum: { $cond: [{ $eq: ['$outcome', 'failure'] }, 1, 0] } },
            lastActivity:  { $max: '$createdAt' },
          },
        },
        { $sort: { totalOps: -1 } },
      ]),

      // ── Daily activity (estimated from heartbeat durations) ─────────────────
      // Using ModuleEvent daily trend as a proxy for activity
      ModuleEvent.aggregate<{
        _id: string; ops: number; failures: number
      }>([
        { $match: { userId: userObjectId, createdAt: { $gte: since30 } } },
        {
          $group: {
            _id:      { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'UTC' } },
            ops:      { $sum: 1 },
            failures: { $sum: { $cond: [{ $eq: ['$outcome', 'failure'] }, 1, 0] } },
          },
        },
        { $sort: { _id: 1 } },
        { $limit: 30 },
      ]),

      // ── Recent events (timeline) ───────────────────────────────────────────
      ModuleEvent.find({ userId: userObjectId })
        .sort({ createdAt: -1 })
        .limit(100)
        .select('module operation outcome httpStatus errorCategory errorMessage source durationMs createdAt correlationId')
        .lean(),

      // ── Reliability: failure stats ─────────────────────────────────────────
      ModuleEvent.aggregate<{
        _id: string; count: number; lastOccurrence: Date
      }>([
        { $match: { userId: userObjectId, outcome: 'failure', createdAt: { $gte: since30 } } },
        {
          $group: {
            _id:            '$errorCategory',
            count:          { $sum: 1 },
            lastOccurrence: { $max: '$createdAt' },
          },
        },
        { $sort: { count: -1 } },
      ]),

      // ── Last error ─────────────────────────────────────────────────────────
      ModuleEvent.findOne({ userId: userObjectId, outcome: 'failure' })
        .sort({ createdAt: -1 })
        .select('module errorCategory errorMessage createdAt')
        .lean<{ module: string; errorCategory: string; errorMessage: string; createdAt: Date } | null>(),

      // ── Section views by this user ──────────────────────────────────────────
      AnalyticsEvent.aggregate<{
        _id: string; views: number; lastView: Date
      }>([
        { $match: { userId: userObjectId, createdAt: { $gte: since30 } } },
        {
          $group: {
            _id:       '$section',
            views:     { $sum: 1 },
            lastView:  { $max: '$createdAt' },
          },
        },
        { $sort: { views: -1 } },
      ]),
    ])

    // ── Extended Diagnostic Queries (Feature Usage, Notifications, System Issues) ─
    const [
      featureUsageAgg,
      platformAgg,
      userNotifLogs,
      userSystemIssues,
      syncFailuresCount,
      pushSubs,
      latestSchedulerLog,
    ] = await Promise.all([
      FeatureUsageEvent.aggregate<{
        _id: { category: string; featureKey: string }
        interactions: number
        lastUsedAt: Date
      }>([
        { $match: { userId: userObjectId } },
        {
          $group: {
            _id: { category: '$category', featureKey: '$featureKey' },
            interactions: { $sum: 1 },
            lastUsedAt: { $max: '$timestamp' },
          },
        },
        { $sort: { interactions: -1 } },
      ]).catch(() => []),
      FeatureUsageEvent.aggregate<{ _id: string; count: number }>([
        { $match: { userId: userObjectId } },
        { $group: { _id: '$platform', count: { $sum: 1 } } },
      ]).catch(() => []),
      NotificationLog.find({ userId: userObjectId })
        .sort({ lastAttemptAt: -1, createdAt: -1 })
        .limit(50)
        .lean()
        .catch(() => []),
      SystemIssue.find({
        $or: [{ userId: userObjectId }, { lifeFlowId: publicId }],
      })
        .sort({ timestamp: -1, createdAt: -1 })
        .limit(50)
        .lean()
        .catch(() => []),
      ModuleEvent.countDocuments({
        userId: userObjectId,
        source: 'sync',
        outcome: 'failure',
      }).catch(() => 0),
      PushSubscription.find({ userId: userObjectId })
        .select('endpoint createdAt')
        .lean()
        .catch(() => []),
      NotificationLog.findOne({})
        .sort({ updatedAt: -1 })
        .select('updatedAt')
        .lean<{ updatedAt?: Date } | null>()
        .catch(() => null),
    ])

    const catalogLabelMap = new Map(FEATURE_USAGE_CATALOG.map((c) => [c.featureKey, c.label]))
    const featureUsageList = featureUsageAgg.map((f) => ({
      category: f._id?.category || 'personal',
      featureKey: f._id?.featureKey || 'unknown',
      label: catalogLabelMap.get(f._id?.featureKey || '') || f._id?.featureKey || 'Unknown',
      interactions: Number(f.interactions || 0),
      lastUsedAt: f.lastUsedAt ? f.lastUsedAt.toISOString() : null,
    }))

    const featureByCategory = {
      personal: featureUsageList.filter((f) => f.category === 'personal'),
      expenses: featureUsageList.filter((f) => f.category === 'expenses'),
      academic: featureUsageList.filter((f) => f.category === 'academic'),
    }

    const totalFeatureInteractions = featureUsageList.reduce((acc, f) => acc + f.interactions, 0)
    const mostUsedFeature = featureUsageList[0] ?? null
    const leastUsedFeature = featureUsageList.length > 0 ? featureUsageList[featureUsageList.length - 1] : null

    const platformUsage: Record<string, number> = { web: 0, desktop: 0, android: 0, unknown: 0 }
    for (const p of platformAgg) {
      const k = p._id || 'unknown'
      platformUsage[k] = Number(p.count || 0)
    }

    let notifDelivered = 0
    let notifFailed = 0
    let notifPending = 0
    let notifDeadLetter = 0
    let notifSkipped = 0
    let lastSuccessfulEmailAt: string | null = null
    let lastSuccessfulPushAt: string | null = null
    for (const n of userNotifLogs) {
      if (n.status === 'sent_to_smtp' || n.status === 'delivered') {
        notifDelivered++
        const ts = (n.sentAt || n.createdAt)?.toISOString?.() ?? null
        if (ts) {
          if ((n.channel === 'email' || n.emailSubject) && !lastSuccessfulEmailAt) {
            lastSuccessfulEmailAt = ts
          }
          if ((n.channel === 'push_in_app' || n.channel === 'web_push' || n.channel === 'android_push') && !lastSuccessfulPushAt) {
            lastSuccessfulPushAt = ts
          }
        }
      } else if (n.status === 'failed') notifFailed++
      else if (n.status === 'dead_letter') notifDeadLetter++
      else if (n.status === 'skipped') notifSkipped++
      else if (n.status === 'pending' || n.status === 'processing') notifPending++
    }

    const recentNotificationFailures = userNotifLogs
      .filter((n) => n.status === 'failed' || n.status === 'dead_letter')
      .map((n) => ({
        notificationId: String(n._id),
        type: n.type,
        channel: n.channel || 'email',
        status: n.status,
        failureReason: sanitizeDiagText(n.errorMessage),
        errorCategory: n.errorCategory || null,
        providerResponse: sanitizeDiagText(n.providerResponse),
        attempts: n.attempts,
        maxAttempts: n.maxAttempts,
        lastAttemptAt: (n.lastAttemptAt || n.createdAt)?.toISOString?.() ?? null,
        attemptHistory: (n.attemptHistory || []).map((a) => ({
          attemptNumber: a.attemptNumber,
          attemptedAt: a.timestamp,
          status: a.status,
          errorMessage: sanitizeDiagText(a.errorMessage),
          providerResponse: sanitizeDiagText(a.providerResponse),
        })),
        retryHistory: n.retryHistory || [],
      }))

    const notificationItems = userNotifLogs.map((n) => ({
      notificationId: String(n._id),
      type: n.type,
      channel: n.channel || 'email',
      status: n.status,
      failureReason: sanitizeDiagText(n.errorMessage),
      attempts: n.attempts,
      lastAttemptAt: (n.lastAttemptAt || n.createdAt)?.toISOString?.() ?? null,
      sentAt: n.sentAt ? n.sentAt.toISOString() : null,
      retryHistory: n.retryHistory || [],
    }))

    const systemIssuesFormatted = userSystemIssues.map((iss) => ({
      issueId: String(iss._id),
      scope: iss.scope,
      category: iss.category || null,
      featureKey: iss.featureKey || null,
      issueType: iss.issueType,
      errorCategory: iss.errorCategory || null,
      correlationId: iss.correlationId || null,
      failureReason: sanitizeDiagText(iss.failureReason),
      status: iss.status,
      resolutionNote: iss.resolutionNote || null,
      reviewedAt: iss.reviewedAt ? iss.reviewedAt.toISOString() : null,
      timestamp: (iss.timestamp || iss.createdAt)?.toISOString?.() ?? null,
    }))

    // ── Compute usage summary ────────────────────────────────────────────────
    const moduleVisits = moduleUsage.map((m) => ({
      module:        m._id,
      moduleLabel:   MODULE_LABELS[m._id] ?? m._id,
      totalOps:      m.totalOps,
      successes:     m.successes,
      failures:      m.failures,
      lastActivity:  m.lastActivity.toISOString(),
    }))

    const mostUsedModule = moduleVisits[0] ?? null
    const lastSeenModule = [...moduleVisits].sort((a, b) =>
      new Date(b.lastActivity).getTime() - new Date(a.lastActivity).getTime()
    )[0]?.module ?? null

    // ── Compute reliability ──────────────────────────────────────────────────
    const totalFailures = failureStats.reduce((s, r) => s + r.count, 0)
    const repeatedErrors = failureStats.filter((r) => r.count >= 3).map((r) => ({
      errorCategory:  r._id,
      count:          r.count,
      lastOccurrence: r.lastOccurrence.toISOString(),
    }))

    // ── Build timeline ────────────────────────────────────────────────────────
    const timeline = recentEvents.map((e) => ({
      module:        e.module,
      operation:     e.operation,
      outcome:       e.outcome,
      httpStatus:    e.httpStatus ?? null,
      errorCategory:  e.errorCategory ?? null,
      errorMessage:   e.errorMessage ?? null,
      source:        e.source,
      durationMs:     e.durationMs ?? null,
      correlationId:  e.correlationId ?? null,
      timestamp:     e.createdAt.toISOString(),
    }))

    // ── Build session display ───────────────────────────────────────────────
    const sessionDisplay = sessions.map((s) => {
      const display = resolveSessionStatus(s.status, s.lastSeenAt, now)
      return {
        sessionId:          s.sessionId,
        status:             display.status,
        estimated:          display.estimated,
        sessionStartedAt:   s.sessionStartedAt?.toISOString() ?? null,
        lastSeenAt:         s.lastSeenAt?.toISOString() ?? null,
        lastModule:         s.lastModule ?? null,
        platform:           s.platform ?? (s.deviceCategory === 'mobile' ? 'android' : s.deviceCategory === 'desktop' ? 'web' : 'unknown'),
        appVersion:         s.appVersion ?? null,
        currentRoute:       s.currentRoute ?? null,
        syncStatus: s.syncStatus
          ? {
              lastSyncAt: s.syncStatus.lastSyncAt ? new Date(s.syncStatus.lastSyncAt).toISOString() : null,
              pendingCount: s.syncStatus.pendingCount ?? 0,
              failedCount: s.syncStatus.failedCount ?? 0,
              lastError: s.syncStatus.lastError ?? null,
            }
          : null,
        browser:            s.browser,
        browserVersion:     s.browserVersion,
        os:                 s.os,
        osVersion:          s.osVersion,
        deviceCategory:     s.deviceCategory,
        ip:                 s.ip,
        ipSource:           s.ipSource,
        approximateLocation: s.approximateLocation,
        revokedAt:          s.revokedAt?.toISOString() ?? null,
        loggedOutAt:        s.loggedOutAt?.toISOString() ?? null,
      }
    })

    // ── Build login history ──────────────────────────────────────────────────
    const loginHistoryDisplay = loginHistory.map((e) => ({
      eventType:       e.eventType,
      outcome:         e.outcome,
      ip:               e.ip,
      deviceCategory:   e.deviceCategory,
      browser:          e.browser,
      metadata:         e.metadata,
      timestamp:        e.createdAt.toISOString(),
    }))

    // ── Build daily activity ─────────────────────────────────────────────────
    const dailyActivityDisplay = dailyActivity.map((d) => ({
      date:     d._id,
      ops:      d.ops,
      failures: d.failures,
    }))

    // ── Active sessions count & account/sync/health derivations ──────────────
    const activeSessionCount = sessionDisplay.filter((s) => s.status === 'active').length
    const latestLoginEvent = loginHistory.find((e) => e.eventType === 'login_success' && e.outcome === 'success')
    const authErrorsCount = loginHistory.filter((e) => e.outcome === 'failure').length
    const latestSessionWithSync = sessionDisplay.find((s) => s.syncStatus?.lastSyncAt || (s.syncStatus?.pendingCount ?? 0) > 0 || (s.syncStatus?.failedCount ?? 0) > 0)
    const registeredPushDevices = (pushSubs ?? []).map((sub: { _id: unknown; endpoint?: string; createdAt?: Date }) => {
      let host = 'push-endpoint'
      try {
        if (sub.endpoint) host = new URL(sub.endpoint).hostname
      } catch { /* ignore */ }
      return {
        id: String(sub._id),
        providerHost: host,
        createdAt: sub.createdAt ? new Date(sub.createdAt).toISOString() : null,
      }
    })

    return NextResponse.json({
      generatedAt: now.toISOString(),
      thresholds: {
        activeMinutes: HEARTBEAT_ACTIVE_MINUTES,
        recentMinutes: HEARTBEAT_RECENT_MINUTES,
      },
      account: {
        name:           user.name,
        email:          user.email,
        publicId:        user.publicId,
        accountStatus:   user.accountStatus ?? 'active',
        emailVerified:   Boolean(user.emailVerified),
        timezone:        user.timezone ?? 'Asia/Kolkata',
        lastLoginAt:     latestLoginEvent?.createdAt ? new Date(latestLoginEvent.createdAt).toISOString() : null,
        lastActiveAt:    sessionDisplay[0]?.lastSeenAt ?? null,
        createdAt:       user.createdAt.toISOString(),
      },
      sessions: sessionDisplay,
      activeSessionCount,
      loginHistory: loginHistoryDisplay,
      usage: {
        mostUsedModule:  mostUsedModule?.module ?? null,
        mostUsedModuleLabel: mostUsedModule?.moduleLabel ?? null,
        moduleVisits,
        lastSeenModule,
        sectionViews: sectionViews.map((s) => ({
          section:    s._id,
          views:      s.views,
          lastView:   s.lastView.toISOString(),
        })),
        dailyActivity: dailyActivityDisplay,
      },
      reliability: {
        totalFailures,
        repeatedErrors,
        lastError: lastError ? {
          module:        lastError.module,
          errorCategory:  lastError.errorCategory,
          errorMessage:   lastError.errorMessage,
          timestamp:     lastError.createdAt.toISOString(),
        } : null,
      },
      timeline,
      featureUsage: {
        totalInteractions: totalFeatureInteractions,
        mostUsedFeature,
        leastUsedFeature,
        byCategory: featureByCategory,
        allFeatures: featureUsageList,
      },
      platformUsage,
      notifications: {
        total: userNotifLogs.length,
        delivered: notifDelivered,
        failed: notifFailed,
        pending: notifPending,
        deadLetter: notifDeadLetter,
        skipped: notifSkipped,
        lastSuccessfulEmailAt,
        lastSuccessfulPushAt,
        preferences: {
          pushAndInAppEnabled:
            (user.notificationPreferences as Record<string, unknown> | undefined)?.pushAndInAppEnabled ?? true,
          emailEnabled:
            (user.emailNotifications as Record<string, unknown> | undefined)?.enabled ?? false,
          notificationsTested: Boolean(user.notificationsTested),
          summaryDeliveryTime:
            (user.notificationPreferences as Record<string, unknown> | undefined)?.summaryDeliveryTime ?? '21:00',
          endOfDayTaskReminderEnabled:
            (user.notificationPreferences as Record<string, unknown> | undefined)?.endOfDayTaskReminderEnabled ?? true,
          endOfDayTaskReminderTime:
            (user.notificationPreferences as Record<string, unknown> | undefined)?.endOfDayTaskReminderTime ?? '20:00',
        },
        registeredPushDevices,
        recentFailures: recentNotificationFailures,
        items: notificationItems,
      },
      synchronization: {
        lastSyncAt: latestSessionWithSync?.syncStatus?.lastSyncAt ?? null,
        pendingCount: latestSessionWithSync?.syncStatus?.pendingCount ?? 0,
        failedCount: (latestSessionWithSync?.syncStatus?.failedCount ?? 0) + syncFailuresCount,
        lastError: latestSessionWithSync?.syncStatus?.lastError ?? null,
      },
      systemHealth: {
        schedulerLastRunAt: latestSchedulerLog?.updatedAt ? new Date(latestSchedulerLog.updatedAt).toISOString() : null,
        authErrorsCount,
      },
      systemIssues: {
        total: systemIssuesFormatted.length,
        syncFailuresCount,
        items: systemIssuesFormatted,
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ publicId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requireRole('admin')
    await connectDB()
    const { publicId } = await params
    const body = (await req.json().catch(() => ({}))) as {
      action?: 'revoke_session' | 'force_logout' | 'run_diagnostic_check'
      sessionId?: string
      reason?: string
    }

    const user = await User.findOne({ publicId })
      .select('_id publicId name email accountStatus emailVerified')
      .lean<{
        _id: mongoose.Types.ObjectId
        publicId: string
        name: string
        email: string
        accountStatus?: string
        emailVerified?: boolean
      } | null>()

    if (!user) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'User not found.' } },
        { status: 404 },
      )
    }

    const userId = user._id.toString()
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : 'Admin diagnostic action'

    if (body.action === 'revoke_session') {
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
      if (!sessionId) {
        return NextResponse.json(
          { error: { code: 'VALIDATION_ERROR', message: 'sessionId is required.' } },
          { status: 400 },
        )
      }
      const ok = await revokeSession({
        userId,
        sessionId,
        revokedBy: admin.adminId,
        adminName: admin.name,
        revokeReason: reason,
      })
      if (!ok) {
        return NextResponse.json(
          { error: { code: 'NOT_FOUND', message: 'Session not found or already revoked.' } },
          { status: 404 },
        )
      }
      await writeAuditLog({
        actor: admin,
        action: 'user_session_revoked',
        result: 'success',
        target: { type: 'user_session', id: sessionId },
        metadata: { publicId, reason },
      })
      return NextResponse.json({ ok: true, action: 'revoke_session', message: 'Session revoked.' })
    }

    if (body.action === 'force_logout') {
      const revokedCount = await revokeAllUserSessions({
        userId,
        revokedBy: admin.adminId,
        adminName: admin.name,
        revokeReason: reason,
      })
      await User.updateOne(
        { _id: user._id },
        { $set: { sessionsInvalidBefore: new Date() } },
      )
      await writeAuditLog({
        actor: admin,
        action: 'user_force_logout',
        result: 'success',
        target: { type: 'user', id: publicId },
        metadata: { revokedCount, reason },
      })
      return NextResponse.json({
        ok: true,
        action: 'force_logout',
        revokedCount,
        message: `Force-logged out user across ${revokedCount} tracked session(s) and invalidated active tokens.`,
      })
    }

    if (body.action === 'run_diagnostic_check') {
      const [sessionCount, openIssues, recentFailures, pushCount] = await Promise.all([
        UserSession.countDocuments({ userId: user._id, status: { $nin: ['revoked', 'logged_out'] } }),
        SystemIssue.countDocuments({ userId: user._id, status: 'open' }),
        NotificationLog.countDocuments({ userId: user._id, status: { $in: ['failed', 'dead_letter'] } }),
        PushSubscription.countDocuments({ userId: user._id }),
      ])
      await writeAuditLog({
        actor: admin,
        action: 'admin_user_diagnostic_check',
        result: 'success',
        target: { type: 'user', id: publicId },
        metadata: { sessionCount, openIssues, recentFailures, pushCount },
      })
      return NextResponse.json({
        ok: true,
        action: 'run_diagnostic_check',
        checkedAt: new Date().toISOString(),
        checks: {
          accountActive: (user.accountStatus ?? 'active') === 'active',
          emailVerified: Boolean(user.emailVerified),
          trackedSessions: sessionCount,
          registeredPushDevices: pushCount,
          openSystemIssues: openIssues,
          failedNotifications: recentFailures,
        },
        message: 'Live diagnostic check completed.',
      })
    }

    return NextResponse.json(
      { error: { code: 'VALIDATION_ERROR', message: 'Unsupported diagnostic action.' } },
      { status: 400 },
    )
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
