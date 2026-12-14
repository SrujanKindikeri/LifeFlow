import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))

let currentAuth: { userId: string; lifeFlowId: string; email: string } | null = null
vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentAuth) throw new Error('Unauthorized')
      return currentAuth
    }),
  }
})

let currentAdmin: { adminId: string; name: string; email: string; role: string } | null = null
vi.mock('@/lib/admin-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/admin-auth')>('@/lib/admin-auth')
  return {
    ...actual,
    requireAdmin: vi.fn(async () => {
      if (!currentAdmin) throw new Error('AdminUnauthorized')
      return currentAdmin
    }),
    requireRole: vi.fn(async () => {
      if (!currentAdmin) throw new Error('AdminUnauthorized')
      if (currentAdmin.role !== 'admin' && currentAdmin.role !== 'super_admin') {
        throw new Error('AdminForbidden')
      }
      return currentAdmin
    }),
  }
})

import User from '@/models/User'
import UserSession from '@/models/UserSession'
import PushSubscription from '@/models/PushSubscription'
import NotificationLog from '@/models/NotificationLog'
import AuditLog from '@/models/AuditLog'
import { POST as heartbeatPost } from '@/app/api/module-heartbeat/route'
import { GET as getDiagnosticsList } from '@/app/api/admin/user-diagnostics/route'
import { GET as getUserDiagProfile, POST as postUserDiagAction } from '@/app/api/admin/user-profile/[publicId]/route'

describe('LifeFlow Live User Diagnostics, Heartbeat & Admin Actions', () => {
  let mongod: MongoMemoryServer

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  }, 60000)

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      UserSession.deleteMany({}),
      PushSubscription.deleteMany({}),
      NotificationLog.deleteMany({}),
    ])
    currentAuth = null
    currentAdmin = {
      adminId: new mongoose.Types.ObjectId().toString(),
      name: 'Super Admin',
      email: 'admin@lifeflow.app',
      role: 'super_admin',
    }
  })

  it('tracks live heartbeats across Web, Windows Desktop, and Android with sync telemetry', async () => {
    const user = await User.create({
      name: 'Diag User',
      email: 'diag@example.com',
      passwordHash: 'hash',
      publicId: 'LF-DIAG1234',
      emailVerified: true,
      accountStatus: 'active',
    })
    currentAuth = { userId: user._id.toString(), lifeFlowId: user.publicId, email: user.email }

    const sessionId = '11111111-1111-4111-8111-111111111111'
    const hbRes = await heartbeatPost(
      new NextRequest('http://localhost/api/module-heartbeat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 LifeFlowDesktop/0.2.0',
        },
        body: JSON.stringify({
          module: 'general',
          currentRoute: '/app/dashboard',
          sessionId,
          userActive: true,
          platform: 'desktop',
          appVersion: '0.2.0',
          syncStatus: {
            lastSyncAt: '2026-12-14T07:30:00.000Z',
            pendingCount: 2,
            failedCount: 0,
            lastError: null,
          },
        }),
      }),
    )
    expect(hbRes.status).toBe(204)

    await PushSubscription.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      endpoint: 'https://fcm.googleapis.com/fcm/send/example',
      keys: { p256dh: 'secret-key', auth: 'secret-auth' },
    })

    const listRes = await getDiagnosticsList(new NextRequest('http://localhost/api/admin/user-diagnostics?status=active'))
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    expect(listJson.systemOverview.activeUsers).toBe(1)
    expect(listJson.users).toHaveLength(1)
    expect(listJson.users[0].presenceStatus).toBe('active')
    expect(listJson.users[0].platforms).toContain('desktop')
    expect(listJson.users[0].syncHealth.pendingCount).toBe(2)
    expect(listJson.users[0].notificationHealth.pushDevices).toBe(1)

    const detailRes = await getUserDiagProfile(
      new NextRequest(`http://localhost/api/admin/user-profile/${user.publicId}?silent=1`),
      { params: Promise.resolve({ publicId: user.publicId }) },
    )
    expect(detailRes.status).toBe(200)
    const detailJson = await detailRes.json()
    expect(detailJson.account.emailVerified).toBe(true)
    expect(detailJson.synchronization.pendingCount).toBe(2)
    expect(detailJson.notifications.registeredPushDevices[0].providerHost).toBe('fcm.googleapis.com')
    // Never expose push keys or secrets
    expect(JSON.stringify(detailJson)).not.toContain('secret-key')
  })

  it('executes real admin diagnostic actions, enforces role permissions, and signals 410 on revoked heartbeats', async () => {
    const user = await User.create({
      name: 'Target User',
      email: 'target@example.com',
      passwordHash: 'hash',
      publicId: 'LF-TARG1234',
      emailVerified: true,
      accountStatus: 'active',
    })
    currentAuth = { userId: user._id.toString(), lifeFlowId: user.publicId, email: user.email }
    const sessionId = '22222222-2222-4222-8222-222222222222'

    await heartbeatPost(
      new NextRequest('http://localhost/api/module-heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-LifeFlow-Client': 'mobile' },
        body: JSON.stringify({ module: 'general', sessionId, userActive: true, platform: 'android', appVersion: '1.0.0' }),
      }),
    )

    // Non-admin (auditor) cannot execute force_logout
    currentAdmin = { adminId: 'aud1', name: 'Auditor', email: 'aud@lifeflow.app', role: 'auditor' }
    const forbiddenRes = await postUserDiagAction(
      new NextRequest(`http://localhost/api/admin/user-profile/${user.publicId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'force_logout' }),
      }),
      { params: Promise.resolve({ publicId: user.publicId }) },
    )
    expect(forbiddenRes.status).toBe(403)

    // Super admin runs diagnostic check and force logout
    currentAdmin = { adminId: 'adm1', name: 'Admin', email: 'admin@lifeflow.app', role: 'super_admin' }
    const checkRes = await postUserDiagAction(
      new NextRequest(`http://localhost/api/admin/user-profile/${user.publicId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run_diagnostic_check' }),
      }),
      { params: Promise.resolve({ publicId: user.publicId }) },
    )
    expect(checkRes.status).toBe(200)
    const checkJson = await checkRes.json()
    expect(checkJson.checks.trackedSessions).toBe(1)

    const logoutRes = await postUserDiagAction(
      new NextRequest(`http://localhost/api/admin/user-profile/${user.publicId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'force_logout', reason: 'Security check' }),
      }),
      { params: Promise.resolve({ publicId: user.publicId }) },
    )
    expect(logoutRes.status).toBe(200)

    const updatedUser = await User.findById(user._id).lean()
    expect(updatedUser?.sessionsInvalidBefore).toBeTruthy()

    // Subsequent heartbeat on revoked session returns 410
    const revokedHb = await heartbeatPost(
      new NextRequest('http://localhost/api/module-heartbeat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ module: 'general', sessionId, userActive: true }),
      }),
    )
    expect(revokedHb.status).toBe(410)
    expect(await AuditLog.countDocuments({ action: 'user_force_logout', 'target.id': user.publicId })).toBe(1)
  })
})
