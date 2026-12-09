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
import Note from '@/models/Note'
import Task from '@/models/Task'
import Expense from '@/models/Expense'
import AcademicAssignment from '@/models/AcademicAssignment'
import FeatureUsageEvent from '@/models/FeatureUsageEvent'
import AuditLog from '@/models/AuditLog'
import { recordFeatureUsage } from '@/lib/analytics/feature-usage'
import { GET as getFeatureUsageRoute } from '@/app/api/admin/analytics/feature-usage/route'
import { GET as getUsersAnalyticsRoute } from '@/app/api/admin/analytics/feature-usage/users/route'
import { GET as getUserProfileAnalyticsRoute } from '@/app/api/admin/analytics/feature-usage/users/[userId]/route'

let mongod: MongoMemoryServer
let user1: { _id: mongoose.Types.ObjectId; email: string }
let user2: { _id: mongoose.Types.ObjectId; email: string }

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
    Note.deleteMany({}),
    Task.deleteMany({}),
    Expense.deleteMany({}),
    AcademicAssignment.deleteMany({}),
    FeatureUsageEvent.deleteMany({}),
    AuditLog.deleteMany({}),
  ])

  const [u1, u2] = await User.create([
    { name: 'Alice Active', email: 'alice@usage.test', passwordHash: 'h', publicId: 'LF-USG001', accountStatus: 'active' },
    { name: 'Bob Light', email: 'bob@usage.test', passwordHash: 'h', publicId: 'LF-USG002', accountStatus: 'active' },
  ])
  user1 = { _id: u1._id, email: u1.email }
  user2 = { _id: u2._id, email: u2.email }

  mockRequireAdmin.mockResolvedValue({
    adminId: new mongoose.Types.ObjectId().toString(),
    name: 'Super Admin',
    email: 'super@lifeflow.test',
    role: 'super_admin',
  })
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('Admin Feature Usage Analytics', () => {
  it('enforces admin authorization and rejects unauthorized callers', async () => {
    mockRequireAdmin.mockRejectedValueOnce(new Error('AdminUnauthorized'))
    const res = await getFeatureUsageRoute(
      new NextRequest('http://localhost/api/admin/analytics/feature-usage?preset=30d'),
    )
    expect(res.status).toBe(401)
  })

  it('prevents duplicate events with dedupKey and aggregates Personal, Expenses, and Academic accurately', async () => {
    const uid1 = user1._id.toString()
    const uid2 = user2._id.toString()

    // Duplicate dedupKey should only store once
    await recordFeatureUsage({ userId: uid1, featureKey: 'notes', action: 'open', platform: 'web', dedupKey: 'dup-1' })
    await recordFeatureUsage({ userId: uid1, featureKey: 'notes', action: 'open', platform: 'web', dedupKey: 'dup-1' })
    await recordFeatureUsage({ userId: uid1, featureKey: 'tasks', action: 'create', platform: 'desktop' })
    await recordFeatureUsage({ userId: uid1, featureKey: 'expenses', action: 'create', platform: 'android' })
    await recordFeatureUsage({ userId: uid2, featureKey: 'academic_assignments', action: 'create', platform: 'web' })

    expect(await FeatureUsageEvent.countDocuments({ userId: user1._id, featureKey: 'notes' })).toBe(1)

    await Note.create({ userId: user1._id, lifeFlowId: 'LF-USG001', title: 'Secret Note', content: 'Private content' })
    await Task.create({ userId: user1._id, lifeFlowId: 'LF-USG001', title: 'Secret Task', completed: true })
    await Expense.create({
      userId: user1._id,
      lifeFlowId: 'LF-USG001',
      entryType: 'expense',
      amount: 9999,
      category: 'food',
      date: new Date().toISOString().slice(0, 10),
      description: 'Private restaurant name',
      paymentMethod: 'upi',
      serverRevision: 1,
    })

    const res = await getFeatureUsageRoute(
      new NextRequest('http://localhost/api/admin/analytics/feature-usage?preset=30d'),
    )
    expect(res.status).toBe(200)
    const json = await res.json()

    expect(json.overview.totalRegisteredUsers).toBe(2)
    expect(json.overview.dau).toBe(2)
    expect(json.overview.totalInteractions).toBeGreaterThanOrEqual(4)
    expect(json.categories.personal.notesCreated).toBe(1)
    expect(json.categories.personal.tasksCompleted).toBe(1)
    expect(json.categories.expenses.expenseRecordsCreated).toBe(1)
    expect(json.categories.academic.activeUsers).toBe(1)

    // Privacy check: never expose private titles, descriptions, or amounts
    const serialized = JSON.stringify(json)
    expect(serialized).not.toContain('Private content')
    expect(serialized).not.toContain('Private restaurant name')
    expect(serialized).not.toContain('9999')
  })

  it('supports user analytics search, sorting, role-based email masking, user profile drilldown, and audit logging', async () => {
    const uid1 = user1._id.toString()
    await recordFeatureUsage({ userId: uid1, featureKey: 'notes', action: 'create', platform: 'web' })
    await recordFeatureUsage({ userId: uid1, featureKey: 'expenses', action: 'create', platform: 'web' })

    // Auditor sees masked email
    mockRequireAdmin.mockResolvedValueOnce({
      adminId: new mongoose.Types.ObjectId().toString(),
      name: 'Auditor',
      email: 'audit@lifeflow.test',
      role: 'auditor',
    })
    const listRes = await getUsersAnalyticsRoute(
      new NextRequest('http://localhost/api/admin/analytics/feature-usage/users?q=Alice&sort=most_active'),
    )
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    expect(listJson.users).toHaveLength(1)
    expect(listJson.users[0].name).toBe('Alice Active')
    expect(listJson.users[0].email).not.toBe('alice@usage.test')
    expect(listJson.users[0].totalInteractions).toBe(2)
    expect(listJson.users[0].totalFeaturesUsed).toBe(2)

    // User profile drilldown + AuditLog check
    const profileRes = await getUserProfileAnalyticsRoute(
      new NextRequest(`http://localhost/api/admin/analytics/feature-usage/users/${uid1}?preset=30d`),
      { params: Promise.resolve({ userId: uid1 }) },
    )
    expect(profileRes.status).toBe(200)
    const profileJson = await profileRes.json()
    expect(profileJson.totalInteractions).toBe(2)
    expect(profileJson.categoryTotals.personal).toBe(1)
    expect(profileJson.categoryTotals.expenses).toBe(1)

    const auditCount = await AuditLog.countDocuments({ action: 'admin_analytics_user_profile_view' })
    expect(auditCount).toBe(1)
  })
})
