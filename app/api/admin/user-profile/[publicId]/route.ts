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
import { requireAdmin, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import UserSession, { HEARTBEAT_ACTIVE_MINUTES, HEARTBEAT_RECENT_MINUTES } from '@/models/UserSession'
import { resolveSessionStatus } from '@/lib/session-tracking'
import SecurityEvent from '@/models/SecurityEvent'
import ModuleEvent from '@/models/ModuleEvent'
import AnalyticsEvent from '@/models/AnalyticsEvent'
import FeatureUsageEvent from '@/models/FeatureUsageEvent'
import NotificationLog from '@/models/NotificationLog'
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
      .select('name email publicId accountStatus createdAt')
      .lean<{ name: string; email: string; publicId: string; accountStatus?: string; createdAt: Date } | null>()

    if (!user) {
      return NextResponse.json(
        { error: { code: 'NOT_FOUND', message: 'User not found.' } },
        { status: 404 },
      )
    }

    // Record audit log for user diagnostic view
    void writeAuditLog({
      actor: admin,
      action: 'admin_user_diagnostic_viewed',
      result: 'success',
      target: { type: 'user', id: publicId },
      metadata: { source: 'user_diagnostic_profile' },
    })

    const now = new Date()
    const since30 = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)

    // ── Find user's _id for queries ──────────────────────────────────────────
    const userDoc = await User.findOne({ publicId }).select('_id').lean<{ _id: mongoose.Types.ObjectId } | null>()
    const userObjectId = userDoc!._id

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
        .select('sessionId status lastSeenAt sessionStartedAt lastModule browser browserVersion os osVersion deviceCategory ip ipSource approximateLocation revokedAt loggedOutAt')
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
    for (const n of userNotifLogs) {
      if (n.status === 'sent_to_smtp') notifDelivered++
      else if (n.status === 'failed') notifFailed++
      else if (n.status === 'dead_letter') notifDeadLetter++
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

    // ── Active sessions count ────────────────────────────────────────────────
    const activeSessionCount = sessionDisplay.filter((s) => s.status === 'active').length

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
        recentFailures: recentNotificationFailures,
        items: notificationItems,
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
