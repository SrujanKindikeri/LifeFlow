import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
vi.mock('@/lib/session', () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
  getSession: vi.fn(),
  getIdleTimeoutMs: () => 30 * 60_000,
  getAbsoluteTimeoutMs: () => 24 * 60 * 60_000,
  isIdleExpired: () => false,
  isAbsolutelyExpired: () => false,
}))

import User from '@/models/User'
import Task from '@/models/Task'
import Expense from '@/models/Expense'
import FeatureAiPermission from '@/models/FeatureAiPermission'
import FeatureAccessAuditLog from '@/models/FeatureAccessAuditLog'
import { buildPersonalAiContext } from '@/lib/ai/context'
import { executeAgentTool } from '@/lib/ai/agent-tools'
import { resetRateLimitsForTests } from '@/lib/auth/rate-limit'
import { GET as getFeaturesRoute, PATCH as patchFeaturesRoute } from '@/app/api/profile/features/route'
import { POST as postAiPermissionRoute } from '@/app/api/profile/ai-permissions/route'
import { GET as getTasksRoute } from '@/app/api/tasks/route'
import { POST as postAiAssistantRoute } from '@/app/api/ai-assistant/route'

let mongod: MongoMemoryServer
let userA: { id: string; lifeFlowId: string; name: string; email: string }
let userB: { id: string; lifeFlowId: string; name: string; email: string }

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  resetRateLimitsForTests()
  await Promise.all([
    User.deleteMany({}),
    Task.deleteMany({}),
    Expense.deleteMany({}),
    FeatureAiPermission.deleteMany({}),
    FeatureAccessAuditLog.deleteMany({}),
  ])

  const [a, b] = await User.create([
    { name: 'Alice', email: 'alice@feat.test', passwordHash: 'h', publicId: 'LF-FEA001', emailVerified: true },
    { name: 'Bob', email: 'bob@feat.test', passwordHash: 'h', publicId: 'LF-FEA002', emailVerified: true },
  ])
  userA = { id: String(a._id), lifeFlowId: a.publicId, name: a.name, email: a.email! }
  userB = { id: String(b._id), lifeFlowId: b.publicId, name: b.name, email: b.email! }

  await Task.create({
    userId: a._id,
    lifeFlowId: a.publicId,
    title: 'Secret Passport Renewal',
    priority: 'high',
    completed: false,
  })
  await Expense.create({
    userId: a._id,
    lifeFlowId: a.publicId,
    entryType: 'expense',
    amount: 4500,
    category: 'food',
    date: new Date().toISOString().slice(0, 10),
    description: 'Confidential Dinner',
    paymentMethod: 'upi',
    serverRevision: 1,
  })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('Profile-Based Feature Selection & Strict AI Access Isolation', () => {
  it('enforces feature disable/restore on direct APIs without deleting data and isolates users', async () => {
    mockRequireAuth.mockResolvedValue({ userId: userA.id, lifeFlowId: userA.lifeFlowId, name: userA.name })

    // Initially enabled -> GET /api/tasks returns 200 with Alice's task
    const okRes = await getTasksRoute(new NextRequest('http://localhost/api/tasks'))
    expect(okRes.status).toBe(200)
    expect((await okRes.json()).tasks).toHaveLength(1)

    // Disable tasks for User A
    const disableRes = await patchFeaturesRoute(
      new NextRequest('http://localhost/api/profile/features', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ featureKey: 'tasks', enabled: false }),
      }),
    )
    expect(disableRes.status).toBe(200)
    expect((await disableRes.json()).enabledFeatures).not.toContain('tasks')

    // Direct API call to /api/tasks now returns 403 FEATURE_DISABLED
    const blockedRes = await getTasksRoute(new NextRequest('http://localhost/api/tasks'))
    expect(blockedRes.status).toBe(403)
    expect((await blockedRes.json()).code).toBe('FEATURE_DISABLED')

    // Data in MongoDB is preserved!
    expect(await Task.countDocuments({ userId: new mongoose.Types.ObjectId(userA.id) })).toBe(1)

    // User B is completely unaffected
    mockRequireAuth.mockResolvedValue({ userId: userB.id, lifeFlowId: userB.lifeFlowId, name: userB.name })
    const userBTasks = await getTasksRoute(new NextRequest('http://localhost/api/tasks'))
    expect(userBTasks.status).toBe(200)

    // Restore All Features for User A -> tasks accessible again
    mockRequireAuth.mockResolvedValue({ userId: userA.id, lifeFlowId: userA.lifeFlowId, name: userA.name })
    const restoreRes = await patchFeaturesRoute(
      new NextRequest('http://localhost/api/profile/features', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreAll: true }),
      }),
    )
    expect(restoreRes.status).toBe(200)
    const restoredTasks = await getTasksRoute(new NextRequest('http://localhost/api/tasks'))
    expect(restoredTasks.status).toBe(200)
    expect((await restoredTasks.json()).tasks).toHaveLength(1)
  })

  it('denies AI access to enabled features by default, prompts contextually, grants on approval, and revokes immediately', async () => {
    mockRequireAuth.mockResolvedValue({ userId: userA.id, lifeFlowId: userA.lifeFlowId, name: userA.name })

    // 1. Even with tasks and expenses enabled, AI context must NOT include their records without permission
    const defaultCtx = await buildPersonalAiContext({ userId: userA.id, period: 'monthly' })
    expect(defaultCtx.tasksAndHabits.pendingTasks).toBe(0)
    expect(defaultCtx.tasksAndHabits.upcomingTaskTitles).toEqual([])
    expect(defaultCtx.spending.expenseTotal).toBe(0)
    expect(defaultCtx.dataTransparency.grantedAiFeatures).toEqual([])

    // 2. Direct tool call is blocked and returns requiresFeaturePermission
    const toolBlocked = await executeAgentTool(
      'search_user_records',
      { module: 'tasks', query: 'Passport' },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId },
    )
    expect(toolBlocked.ok).toBe(false)
    expect(toolBlocked.requiresFeaturePermission).toBe(true)
    expect(toolBlocked.featurePermissionRequest?.featureKey).toBe('tasks')

    // 3. Asking AI assistant about expenses returns contextual featurePermissionRequest
    const askRes = await postAiAssistantRoute(
      new NextRequest('http://localhost/api/ai-assistant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ question: 'How much did I spend on expenses this month?' }),
      }),
    )
    expect(askRes.status).toBe(200)
    const askData = await askRes.json()
    expect(askData.featurePermissionRequest?.featureKey).toBe('expenses')

    // 4. Grant permission via Profile AI Permissions API -> AI context now includes expenses (but still NOT tasks!)
    const grantRes = await postAiPermissionRoute(
      new NextRequest('http://localhost/api/profile/ai-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'grant', featureKey: 'expenses', scope: 'persistent' }),
      }),
    )
    expect(grantRes.status).toBe(201)

    const grantedCtx = await buildPersonalAiContext({ userId: userA.id, period: 'monthly' })
    expect(grantedCtx.spending.expenseTotal).toBe(4500)
    expect(grantedCtx.tasksAndHabits.pendingTasks).toBe(0) // tasks still denied!

    // 5. Immediate revocation via Profile -> AI context drops expenses immediately
    const revokeRes = await postAiPermissionRoute(
      new NextRequest('http://localhost/api/profile/ai-permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'revoke', featureKey: 'expenses' }),
      }),
    )
    expect(revokeRes.status).toBe(200)

    const revokedCtx = await buildPersonalAiContext({ userId: userA.id, period: 'monthly' })
    expect(revokedCtx.spending.expenseTotal).toBe(0)
    expect(revokedCtx.dataTransparency.grantedAiFeatures).toEqual([])

    // Audit log captured grants, revocations, and denials
    const auditLogs = await FeatureAccessAuditLog.find({ userId: new mongoose.Types.ObjectId(userA.id) }).lean()
    expect(auditLogs.some((l) => l.action === 'ai_permission_granted')).toBe(true)
    expect(auditLogs.some((l) => l.action === 'ai_permission_revoked')).toBe(true)
    expect(auditLogs.some((l) => l.action === 'ai_access_denied')).toBe(true)

    // GET /api/profile/features reflects accurate state
    const profileFeatRes = await getFeaturesRoute()
    expect(profileFeatRes.status).toBe(200)
    const profileFeatData = await profileFeatRes.json()
    expect(profileFeatData.features.every((f: { aiAccessGranted: boolean }) => f.aiAccessGranted === false)).toBe(true)
  })

  it('includes Profile UI, Web navigation filtering, and Android mobile synchronization', () => {
    const profileSrc = fs.readFileSync(path.join(process.cwd(), 'components/profile/ProfileClient.tsx'), 'utf8')
    const sectionSrc = fs.readFileSync(path.join(process.cwd(), 'components/profile/FeaturePermissionsSection.tsx'), 'utf8')
    const sidebarSrc = fs.readFileSync(path.join(process.cwd(), 'components/layout/Sidebar.tsx'), 'utf8')
    const bottomNavSrc = fs.readFileSync(path.join(process.cwd(), 'components/layout/BottomNav.tsx'), 'utf8')
    const mobileProfileSrc = fs.readFileSync(path.join(process.cwd(), 'mobile/app/(tabs)/profile.tsx'), 'utf8')
    const mobileAppSrc = fs.readFileSync(path.join(process.cwd(), 'mobile/src/App.tsx'), 'utf8')

    expect(profileSrc).toContain('MyFeaturesSection')
    expect(profileSrc).toContain('AiPermissionsSection')
    expect(profileSrc).toContain('Privacy & Security')
    expect(profileSrc).toContain('role="tablist"')
    expect(profileSrc).toContain('role="tabpanel"')
    expect(profileSrc).toContain('Support & Desktop App')
    expect(profileSrc).toContain('hasUnsavedChanges')
    expect(sectionSrc).toContain('My Features')
    expect(sectionSrc).toContain('LifeFlow AI Permissions')
    expect(sectionSrc).toContain('Restore All Features')
    expect(sectionSrc).toContain('AI Access Granted')
    expect(sectionSrc).toContain('AI Access Denied')
    expect(sidebarSrc).toContain('lifeflow:features-updated')
    expect(bottomNavSrc).toContain('lifeflow:features-updated')
    expect(mobileProfileSrc).toContain('My Features')
    expect(mobileProfileSrc).toContain('LifeFlow AI Permissions')
    expect(mobileAppSrc).toContain('enabledFeatures')
  })
})
