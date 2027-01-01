import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAdmin = vi.fn()
vi.mock('@/lib/admin-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin-auth')>()
  return {
    ...actual,
    requireAdmin: (...args: unknown[]) => mockRequireAdmin(...args),
  }
})

import User from '@/models/User'
import NotificationLog from '@/models/NotificationLog'
import SystemIssue from '@/models/SystemIssue'
import ModuleEvent from '@/models/ModuleEvent'
import FeatureUsageEvent from '@/models/FeatureUsageEvent'
import AuditLog from '@/models/AuditLog'
import { GET as getNotificationMonitoring } from '@/app/api/admin/notifications/monitoring/route'
import { POST as postNotificationRetry } from '@/app/api/admin/notifications/route'
import { GET as getSystemIssues, PATCH as patchSystemIssue } from '@/app/api/admin/system-health/issues/route'
import { GET as getUserProfile } from '@/app/api/admin/user-profile/[publicId]/route'
import { GET as getFeatureUsage } from '@/app/api/admin/analytics/feature-usage/route'

let mongod: MongoMemoryServer
let user1: { _id: mongoose.Types.ObjectId; publicId: string; email: string }
let user2: { _id: mongoose.Types.ObjectId; publicId: string; email: string }

const ADMIN_USER = {
  adminId: new mongoose.Types.ObjectId().toString(),
  name: 'Super Admin',
  email: 'admin@lifeflow.test',
  role: 'admin' as const,
}

const VIEWER_USER = {
  adminId: new mongoose.Types.ObjectId().toString(),
  name: 'Read Only Viewer',
  email: 'viewer@lifeflow.test',
  role: 'viewer' as const,
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  const uri = mongod.getUri()
  process.env.MONGODB_URI = uri
  await mongoose.connect(uri)
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    NotificationLog.deleteMany({}),
    SystemIssue.deleteMany({}),
    ModuleEvent.deleteMany({}),
    FeatureUsageEvent.deleteMany({}),
    AuditLog.collection.deleteMany({}),
  ])

  const [u1, u2] = await User.create([
    { name: 'Alice Diag', email: 'alice@diag.test', passwordHash: 'h', publicId: 'LF-DIAG001', accountStatus: 'active' },
    { name: 'Bob Diag', email: 'bob@diag.test', passwordHash: 'h', publicId: 'LF-DIAG002', accountStatus: 'active' },
  ])
  user1 = { _id: u1._id, publicId: u1.publicId!, email: u1.email }
  user2 = { _id: u2._id, publicId: u2.publicId!, email: u2.email }

  mockRequireAdmin.mockResolvedValue(ADMIN_USER)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('Admin User Diagnostics, Notification Monitoring & System Health', () => {
  it('1. identifies single-user notification failure with sanitized error and user LF ID', async () => {
    await NotificationLog.create({
      key: `k1-${Date.now()}`,
      userId: user1._id,
      type: 'PROJECT_DEADLINE',
      channel: 'email',
      forDate: '2026-12-08',
      scheduledAt: new Date(),
      status: 'failed',
      attempts: 2,
      maxAttempts: 3,
      lastAttemptAt: new Date(),
      errorMessage: 'SMTP auth failed password=supersecretvalue',
      errorCategory: 'auth',
      providerResponse: '535 Authentication failed',
      attemptHistory: [
        { attemptNumber: 1, timestamp: new Date(), status: 'failed', errorMessage: 'Timeout' },
        { attemptNumber: 2, timestamp: new Date(), status: 'failed', errorMessage: 'password=secret' },
      ],
    })

    const res = await getNotificationMonitoring(
      new NextRequest('http://localhost/api/admin/notifications/monitoring?status=failed')
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.summary.failed).toBe(1)
    expect(body.notifications).toHaveLength(1)
    expect(body.notifications[0].lifeFlowId).toBe('LF-DIAG001')
    expect(body.notifications[0].failureReason).toContain('[REDACTED]')
    expect(body.notifications[0].failureReason).not.toContain('supersecretvalue')
    expect(body.notifications[0].attemptHistory).toHaveLength(2)
  })

  it('2 & 4 & 5. tracks multi-user email, web_push, and android_push failures and filters by channel', async () => {
    await NotificationLog.create([
      {
        key: 'e1',
        userId: user1._id,
        type: 'MORNING_INTELLIGENCE',
        channel: 'email',
        forDate: '2026-12-08',
        scheduledAt: new Date(),
        status: 'sent_to_smtp',
        attempts: 1,
        maxAttempts: 3,
      },
      {
        key: 'w1',
        userId: user1._id,
        type: 'EVENING_INTELLIGENCE',
        channel: 'web_push',
        forDate: '2026-12-08',
        scheduledAt: new Date(),
        status: 'failed',
        attempts: 1,
        maxAttempts: 3,
        errorMessage: '410 Gone: Push subscription expired',
      },
      {
        key: 'a1',
        userId: user2._id,
        type: 'SUBSCRIPTION_RENEWAL',
        channel: 'android_push',
        forDate: '2026-12-08',
        scheduledAt: new Date(),
        status: 'dead_letter',
        attempts: 3,
        maxAttempts: 3,
        errorMessage: 'FCM UNREGISTERED token',
      },
    ])

    const allRes = await getNotificationMonitoring(
      new NextRequest('http://localhost/api/admin/notifications/monitoring?status=all')
    )
    const allBody = await allRes.json()
    expect(allBody.summary.total).toBe(3)
    expect(allBody.summary.acceptedByProvider).toBe(1)
    expect(allBody.summary.failed).toBe(1)
    expect(allBody.summary.deadLetter).toBe(1)

    const androidRes = await getNotificationMonitoring(
      new NextRequest('http://localhost/api/admin/notifications/monitoring?channel=android_push')
    )
    const androidBody = await androidRes.json()
    expect(androidBody.notifications).toHaveLength(1)
    expect(androidBody.notifications[0].lifeFlowId).toBe('LF-DIAG002')
    expect(androidBody.notifications[0].channel).toBe('android_push')

    const webRes = await getNotificationMonitoring(
      new NextRequest('http://localhost/api/admin/notifications/monitoring?channel=web_push')
    )
    const webBody = await webRes.json()
    expect(webBody.notifications).toHaveLength(1)
    expect(webBody.notifications[0].lifeFlowId).toBe('LF-DIAG001')
    expect(webBody.notifications[0].channel).toBe('web_push')
  })

  it('3. distinguishes global SMTP outage from user-specific issues and supports review/resolve', async () => {
    const [globalIssue, userIssue] = await SystemIssue.create([
      {
        scope: 'global',
        category: 'system',
        featureKey: 'smtp_worker',
        issueType: 'notification_worker_failure',
        errorCategory: 'smtp_connection',
        failureReason: 'Global SMTP relay connection timeout',
        status: 'open',
      },
      {
        scope: 'user',
        userId: user1._id,
        lifeFlowId: user1.publicId,
        category: 'expenses',
        featureKey: 'subscriptions',
        issueType: 'sync_failure',
        errorCategory: 'sync',
        failureReason: 'Offline sync conflict on subscription renewal',
        status: 'open',
      },
    ])

    const globalRes = await getSystemIssues(
      new NextRequest('http://localhost/api/admin/system-health/issues?scope=global')
    )
    const globalBody = await globalRes.json()
    expect(globalBody.summary.globalCount).toBe(1)
    expect(globalBody.summary.userCount).toBe(1)
    expect(globalBody.issues).toHaveLength(1)
    expect(globalBody.issues[0].scope).toBe('global')
    expect(globalBody.issues[0].lifeFlowId).toBeNull()

    const patchRes = await patchSystemIssue(
      new NextRequest('http://localhost/api/admin/system-health/issues', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          issueId: String(userIssue._id),
          status: 'resolved',
          resolutionNote: 'User offline queue resynchronized',
        }),
      })
    )
    expect(patchRes.status).toBe(200)
    const patchBody = await patchRes.json()
    expect(patchBody.status).toBe('resolved')
    expect(patchBody.resolutionNote).toBe('User offline queue resynchronized')

    const audit = await AuditLog.findOne({ action: 'admin_issue_reviewed' }).lean()
    expect(audit).toBeTruthy()
    expect(audit?.target?.id).toBe(String(userIssue._id))

    const resolvedRes = await getSystemIssues(
      new NextRequest('http://localhost/api/admin/system-health/issues?status=resolved')
    )
    const resolvedBody = await resolvedRes.json()
    expect(resolvedBody.issues).toHaveLength(1)
    expect(resolvedBody.issues[0].issueId).toBe(String(userIssue._id))
    expect(String(globalIssue._id)).not.toBe(resolvedBody.issues[0].issueId)
  })

  it('6. retries failed notifications atomically, prevents duplicate retries, and logs audit event', async () => {
    const log = await NotificationLog.create({
      key: 'retry-me',
      userId: user1._id,
      type: 'PROJECT_DEADLINE',
      channel: 'email',
      forDate: '2026-12-08',
      scheduledAt: new Date(),
      status: 'dead_letter',
      attempts: 3,
      maxAttempts: 3,
      errorMessage: 'Temporary DNS failure',
    })

    const firstRes = await postNotificationRetry(
      new NextRequest('http://localhost/api/admin/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry', logId: String(log._id), note: 'DNS recovered' }),
      })
    )
    expect(firstRes.status).toBe(200)
    const firstBody = await firstRes.json()
    expect(firstBody.status).toBe('pending')
    expect(firstBody.retryHistory).toHaveLength(1)

    const duplicateRes = await postNotificationRetry(
      new NextRequest('http://localhost/api/admin/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry', logId: String(log._id) }),
      })
    )
    expect(duplicateRes.status).toBe(409)

    const audit = await AuditLog.findOne({ action: 'admin_notification_retried' }).lean()
    expect(audit).toBeTruthy()
    expect(audit?.target?.id).toBe(String(log._id))
  })

  it('7. filters notifications and system issues by LifeFlow User ID (LF-XXXXXXXX)', async () => {
    await NotificationLog.create([
      {
        key: 'lf-1',
        userId: user1._id,
        type: 'PROJECT_DEADLINE',
        channel: 'email',
        forDate: '2026-12-08',
        scheduledAt: new Date(),
        status: 'failed',
        attempts: 1,
        maxAttempts: 3,
      },
      {
        key: 'lf-2',
        userId: user2._id,
        type: 'PROJECT_DEADLINE',
        channel: 'email',
        forDate: '2026-12-08',
        scheduledAt: new Date(),
        status: 'failed',
        attempts: 1,
        maxAttempts: 3,
      },
    ])

    const res = await getNotificationMonitoring(
      new NextRequest('http://localhost/api/admin/notifications/monitoring?userId=LF-DIAG002')
    )
    const body = await res.json()
    expect(body.notifications).toHaveLength(1)
    expect(body.notifications[0].lifeFlowId).toBe('LF-DIAG002')
  })

  it('8. returns consolidated user diagnostic profile and writes admin_user_diagnostic_viewed audit log', async () => {
    await FeatureUsageEvent.create([
      { userId: user1._id, category: 'personal', featureKey: 'tasks', action: 'create', platform: 'web' },
      { userId: user1._id, category: 'personal', featureKey: 'tasks', action: 'complete', platform: 'web' },
      { userId: user1._id, category: 'expenses', featureKey: 'expenses', action: 'create', platform: 'android' },
    ])
    await NotificationLog.create({
      key: 'u1-fail',
      userId: user1._id,
      type: 'EVENING_INTELLIGENCE',
      channel: 'web_push',
      forDate: '2026-12-08',
      scheduledAt: new Date(),
      status: 'failed',
      attempts: 1,
      maxAttempts: 3,
      errorMessage: 'Push failed',
    })
    await SystemIssue.create({
      scope: 'user',
      userId: user1._id,
      lifeFlowId: user1.publicId,
      category: 'personal',
      featureKey: 'tasks',
      issueType: 'api_error',
      failureReason: 'Validation mismatch',
      status: 'open',
    })

    const res = await getUserProfile(
      new NextRequest(`http://localhost/api/admin/user-profile/${user1.publicId}`),
      { params: Promise.resolve({ publicId: user1.publicId }) }
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.account.publicId).toBe('LF-DIAG001')
    expect(body.featureUsage.totalInteractions).toBe(3)
    expect(body.featureUsage.mostUsedFeature.featureKey).toBe('tasks')
    expect(body.platformUsage.web).toBe(2)
    expect(body.platformUsage.android).toBe(1)
    expect(body.notifications.failed).toBe(1)
    expect(body.systemIssues.total).toBe(1)

    // wait briefly for void writeAuditLog promise to settle
    await new Promise((r) => setTimeout(r, 50))
    const audit = await AuditLog.findOne({ action: 'admin_user_diagnostic_viewed' }).lean()
    expect(audit).toBeTruthy()
    expect(audit?.target?.id).toBe('LF-DIAG001')
  })

  it('9. enforces admin authorization and rejects viewer role for mutating diagnostics actions', async () => {
    mockRequireAdmin.mockRejectedValueOnce(new Error('AdminUnauthorized'))
    const unauthRes = await getNotificationMonitoring(
      new NextRequest('http://localhost/api/admin/notifications/monitoring')
    )
    expect(unauthRes.status).toBe(401)

    mockRequireAdmin.mockResolvedValue(VIEWER_USER)
    const retryRes = await postNotificationRetry(
      new NextRequest('http://localhost/api/admin/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry', logId: new mongoose.Types.ObjectId().toString() }),
      })
    )
    expect(retryRes.status).toBe(403)

    const issueRes = await patchSystemIssue(
      new NextRequest('http://localhost/api/admin/system-health/issues', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ issueId: new mongoose.Types.ObjectId().toString(), status: 'resolved' }),
      })
    )
    expect(issueRes.status).toBe(403)
  })

  it('10. includes category-level error counts, sync failures, notification failures, and active/least-active LF users', async () => {
    await FeatureUsageEvent.create([
      { userId: user1._id, category: 'personal', featureKey: 'notes', action: 'create', platform: 'web' },
      { userId: user1._id, category: 'personal', featureKey: 'tasks', action: 'create', platform: 'web' },
      { userId: user2._id, category: 'personal', featureKey: 'notes', action: 'open', platform: 'web' },
    ])
    await ModuleEvent.create({
      userId: user1._id,
      publicId: user1.publicId,
      module: 'expenses',
      operation: 'sync_failed',
      outcome: 'failure',
      source: 'sync',
      errorCategory: 'sync',
      errorMessage: 'Sync timeout',
    })
    await NotificationLog.create({
      key: 'sub-fail',
      userId: user1._id,
      type: 'SUBSCRIPTION_RENEWAL',
      channel: 'email',
      forDate: '2026-12-08',
      scheduledAt: new Date(),
      status: 'failed',
      attempts: 1,
      maxAttempts: 3,
    })

    const res = await getFeatureUsage(
      new NextRequest('http://localhost/api/admin/analytics/feature-usage?preset=30d')
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.categories.expenses.errorCount).toBeGreaterThanOrEqual(1)
    expect(body.categories.expenses.syncFailures).toBeGreaterThanOrEqual(1)
    expect(body.categories.expenses.notificationFailures).toBeGreaterThanOrEqual(1)
    expect(body.categories.personal.mostActiveUsers[0].lifeFlowId).toBe('LF-DIAG001')
    expect(body.categories.personal.leastActiveUsers[0].lifeFlowId).toBe('LF-DIAG002')
  })
})
