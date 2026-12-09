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
import FeatureUsageEvent from '@/models/FeatureUsageEvent'
import ModuleEvent from '@/models/ModuleEvent'
import NotificationLog from '@/models/NotificationLog'
import SystemIssue from '@/models/SystemIssue'
import { GET as getCategoryAnalytics } from '@/app/api/admin/analytics/category/[category]/route'

let mongod: MongoMemoryServer
let user1: { _id: mongoose.Types.ObjectId; publicId: string }
let user2: { _id: mongoose.Types.ObjectId; publicId: string }

const ADMIN_USER = {
  adminId: new mongoose.Types.ObjectId().toString(),
  name: 'Admin Tester',
  email: 'admin@lifeflow.test',
  role: 'admin' as const,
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
    FeatureUsageEvent.deleteMany({}),
    ModuleEvent.deleteMany({}),
    NotificationLog.deleteMany({}),
    SystemIssue.deleteMany({}),
  ])

  const [u1, u2] = await User.create([
    { name: 'Alice Cat', email: 'alice@cat.test', passwordHash: 'h', publicId: 'LF-CAT001', accountStatus: 'active' },
    { name: 'Bob Cat', email: 'bob@cat.test', passwordHash: 'h', publicId: 'LF-CAT002', accountStatus: 'active' },
  ])
  user1 = { _id: u1._id, publicId: u1.publicId! }
  user2 = { _id: u2._id, publicId: u2.publicId! }

  mockRequireAdmin.mockResolvedValue(ADMIN_USER)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('Admin Category-Based Analytics (Personal, Expenses, Academic)', () => {
  it('1. aggregates Personal analytics with feature stats, user search by LF ID, and issue detection', async () => {
    await FeatureUsageEvent.create([
      { userId: user1._id, category: 'personal', featureKey: 'tasks', action: 'create', platform: 'web' },
      { userId: user1._id, category: 'personal', featureKey: 'tasks', action: 'complete', platform: 'web' },
      { userId: user2._id, category: 'personal', featureKey: 'notes', action: 'create', platform: 'web' },
    ])
    await SystemIssue.create({
      scope: 'user',
      userId: user1._id,
      lifeFlowId: user1.publicId,
      category: 'personal',
      featureKey: 'tasks',
      issueType: 'api_error',
      failureReason: 'Task validation error',
      status: 'open',
    })

    const res = await getCategoryAnalytics(
      new NextRequest('http://localhost/api/admin/analytics/category/personal?preset=30d&search=LF-CAT001'),
      { params: Promise.resolve({ category: 'personal' }) }
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.category).toBe('personal')
    expect(body.overview.totalUsers).toBe(2)
    expect(body.overview.activeUsers).toBe(2)
    expect(body.overview.totalInteractions).toBe(3)
    expect(body.overview.usersExperiencingIssues).toBe(1)

    const tasksRow = body.features.find((f: { featureKey: string }) => f.featureKey === 'tasks')
    expect(tasksRow).toBeTruthy()
    expect(tasksRow.createdCount).toBe(1)
    expect(tasksRow.completedCount).toBe(1)
    expect(tasksRow.failedOps).toBe(1)

    expect(body.users).toHaveLength(1)
    expect(body.users[0].lifeFlowId).toBe('LF-CAT001')
    expect(body.users[0].issuesDetected).toBe(1)
    expect(body.issues).toHaveLength(1)
  })

  it('2. aggregates Expenses analytics with sync & notification failures without exposing financial amounts', async () => {
    await FeatureUsageEvent.create([
      { userId: user1._id, category: 'expenses', featureKey: 'expenses', action: 'create', platform: 'web' },
      { userId: user1._id, category: 'expenses', featureKey: 'subscriptions', action: 'open', platform: 'web' },
    ])
    await ModuleEvent.create({
      userId: user1._id,
      publicId: user1.publicId,
      module: 'expenses',
      operation: 'sync_failed',
      outcome: 'failure',
      source: 'sync',
      errorCategory: 'sync',
      errorMessage: 'Offline sync failed',
    })
    await NotificationLog.create({
      key: 'exp-sub-1',
      userId: user1._id,
      type: 'SUBSCRIPTION_RENEWAL',
      channel: 'email',
      forDate: '2026-12-08',
      scheduledAt: new Date(),
      status: 'failed',
      attempts: 1,
      maxAttempts: 3,
      errorMessage: 'SMTP timeout',
    })

    const res = await getCategoryAnalytics(
      new NextRequest('http://localhost/api/admin/analytics/category/expenses?preset=30d'),
      { params: Promise.resolve({ category: 'expenses' }) }
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.category).toBe('expenses')
    expect(body.overview.totalInteractions).toBe(2)

    const expRow = body.features.find((f: { featureKey: string }) => f.featureKey === 'expenses')
    expect(expRow.syncFailures).toBe(1)
    const subRow = body.features.find((f: { featureKey: string }) => f.featureKey === 'subscriptions')
    expect(subRow.notificationFailures).toBe(1)
  })

  it('3. aggregates Academic analytics across real academic features', async () => {
    await FeatureUsageEvent.create([
      { userId: user2._id, category: 'academic', featureKey: 'academic_assignments', action: 'create', platform: 'web' },
      { userId: user2._id, category: 'academic', featureKey: 'academic_exams', action: 'open', platform: 'web' },
    ])

    const res = await getCategoryAnalytics(
      new NextRequest('http://localhost/api/admin/analytics/category/academic?preset=30d'),
      { params: Promise.resolve({ category: 'academic' }) }
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.category).toBe('academic')
    expect(body.overview.activeUsers).toBe(1)
    expect(body.overview.mostUsedFeature).toBeTruthy()
    expect(body.features.some((f: { featureKey: string }) => f.featureKey === 'academic_assignments')).toBe(true)
  })

  it('4. validates category parameter and enforces admin authentication', async () => {
    const badRes = await getCategoryAnalytics(
      new NextRequest('http://localhost/api/admin/analytics/category/unknown'),
      { params: Promise.resolve({ category: 'unknown' }) }
    )
    expect(badRes.status).toBe(400)

    mockRequireAdmin.mockRejectedValueOnce(new Error('AdminUnauthorized'))
    const unauthRes = await getCategoryAnalytics(
      new NextRequest('http://localhost/api/admin/analytics/category/personal'),
      { params: Promise.resolve({ category: 'personal' }) }
    )
    expect(unauthRes.status).toBe(401)
  })

  it('5. syncs live MongoDB collection records even when FeatureUsageEvent is empty', async () => {
    const db = mongoose.connection.db!
    await db.collection('notes').deleteMany({})
    await db.collection('tasks').deleteMany({})
    await db.collection('notes').insertOne({
      userId: user1._id,
      title: 'Live Note',
      deleted: false,
      createdAt: new Date(),
    })
    await db.collection('tasks').insertOne({
      userId: user1._id,
      title: 'Live Task',
      status: 'completed',
      createdAt: new Date(),
    })

    const res = await getCategoryAnalytics(
      new NextRequest('http://localhost/api/admin/analytics/category/personal?preset=30d'),
      { params: Promise.resolve({ category: 'personal' }) }
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.overview.activeUsers).toBe(1)
    expect(body.overview.totalInteractions).toBeGreaterThanOrEqual(2)
    expect(body.users).toHaveLength(1)
    expect(body.users[0].lifeFlowId).toBe('LF-CAT001')
    expect(body.users[0].totalInteractions).toBe(2)
    expect(body.trend.length).toBeGreaterThanOrEqual(1)
  })
})
