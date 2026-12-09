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
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'
import Expense from '@/models/Expense'
import Note from '@/models/Note'
import GroupBill from '@/models/GroupBill'
import CalendarEvent from '@/models/CalendarEvent'
import Subscription from '@/models/Subscription'
import Notification from '@/models/Notification'
import DashboardPreference from '@/models/DashboardPreference'
import { ALL_FEATURE_KEYS } from '@/lib/features/catalog'
import { getDashboardData } from '@/lib/dashboard'
import { GET as getDashPrefsRoute, PUT as putDashPrefsRoute } from '@/app/api/dashboard/preferences/route'
import { GET as getScoreRoute } from '@/app/api/score/route'
import { PATCH as patchFeaturesRoute } from '@/app/api/profile/features/route'

let mongod: MongoMemoryServer
let userA: { id: string; lifeFlowId: string; name: string; email: string }

function asUser(u: typeof userA) {
  mockRequireAuth.mockResolvedValue({
    userId: u.id,
    lifeFlowId: u.lifeFlowId,
    name: u.name,
    email: u.email,
    sessionId: 'sess-dash-test',
  })
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    Task.deleteMany({}),
    Habit.deleteMany({}),
    HabitLog.deleteMany({}),
    Expense.deleteMany({}),
    Note.deleteMany({}),
    GroupBill.deleteMany({}),
    CalendarEvent.deleteMany({}),
    Subscription.deleteMany({}),
    Notification.deleteMany({}),
    DashboardPreference.deleteMany({}),
  ])

  const a = await User.create({
    name: 'Srujan',
    email: 'srujan@dash.test',
    passwordHash: 'h',
    publicId: 'LF-DSH001',
    emailVerified: true,
    currency: 'USD',
    timezone: 'UTC',
  })
  userA = { id: String(a._id), lifeFlowId: a.publicId, name: a.name, email: a.email! }
  asUser(userA)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('Premium Personal Dashboard Redesign', () => {
  it('returns clean empty state defaults for a fresh user', async () => {
    const data = await getDashboardData(userA.id, userA.name, userA.email)
    expect(data.currency).toBe('USD')
    expect(data.timezone).toBe('UTC')
    expect(data.today.tasks).toEqual([])
    expect(data.today.habits).toEqual([])
    expect(data.spending.today).toBe(0)
    expect(data.recentNotes).toEqual([])
    expect(data.attention?.totalCount).toBe(0)
    expect(data.schedule).toEqual([])
    expect(data.groupBillSummary?.pendingBillsCount).toBe(0)
    expect(data.dailyFocus).toBeNull()
  })

  it('aggregates attention, schedule, tasks, habits, spending, group bill summary (capped at 3), and non-deleted notes', async () => {
    const today = new Date().toISOString().split('T')[0]
    const yesterday = new Date(Date.now() - 86400_000).toISOString().split('T')[0]

    await Task.create([
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, title: 'Today Task 1', dueDate: today, dueTime: '14:00', priority: 'high', completed: false },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, title: 'Today Task 2', dueDate: today, priority: 'low', completed: true },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, title: 'Overdue Task', dueDate: yesterday, priority: 'high', completed: false },
    ])

    const habit = await Habit.create({ userId: userA.id, lifeFlowId: userA.lifeFlowId, name: 'Read 20m', icon: '📚' })
    await HabitLog.create({ userId: userA.id, lifeFlowId: userA.lifeFlowId, habitId: habit._id, date: today, completed: true })

    await Expense.create([
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, entryType: 'expense', amount: 120, category: 'food', date: today, description: 'Lunch', paymentMethod: 'card', serverRevision: 1 },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, entryType: 'income', amount: 5000, category: 'salary', date: today, description: 'Bonus', paymentMethod: 'upi', serverRevision: 2 },
    ])

    await Note.create([
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, title: 'Pinned Note', content: 'Keep visible', pinned: true, archived: false, deleted: false },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, title: 'Active Note', content: 'Visible', pinned: false, archived: false, deleted: false },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, title: 'Deleted Note', content: 'Must not leak', pinned: true, archived: false, deleted: true },
      { userId: userA.id, lifeFlowId: userA.lifeFlowId, title: 'Archived Note', content: 'Must not leak', pinned: false, archived: true, deleted: false },
    ])

    await CalendarEvent.create({
      userId: userA.id,
      lifeFlowId: userA.lifeFlowId,
      title: 'Team Sync',
      category: 'meeting',
      startAt: new Date(`${today}T10:00:00.000Z`),
      endAt: new Date(`${today}T10:30:00.000Z`),
      startDate: today,
      endDate: today,
      timezone: 'UTC',
    })

    await Subscription.create({
      userId: userA.id,
      lifeFlowId: userA.lifeFlowId,
      serviceName: 'Cloud Storage',
      amountMinor: 9900,
      currency: 'USD',
      billingCycle: 'monthly',
      nextBillingDate: yesterday,
      category: 'cloud',
      status: 'active',
    })

    await Notification.create({
      userId: userA.id,
      lifeFlowId: userA.lifeFlowId,
      title: 'Budget Alert',
      message: 'Food budget at 80%',
      type: 'expense',
      read: false,
    })

    // Create 4 unsettled group bills -> summary should report 4 pending, but recentPendingBills capped at 3
    for (let i = 1; i <= 4; i++) {
      await GroupBill.create({
        userId: userA.id,
        lifeFlowId: userA.lifeFlowId,
        name: `Dinner ${i}`,
        date: today,
        total: 100,
        currency: 'USD',
        people: [
          { id: 'p1', name: 'You' },
          { id: 'p2', name: 'Alex' },
        ],
        expenses: [{ title: 'Food', amount: 100, paidBy: 'p1', splitAmong: ['p1', 'p2'] }],
        settlements: [{ fromPerson: 'p2', toPerson: 'p1', amount: 50, settled: false }],
      })
    }

    const data = await getDashboardData(userA.id, userA.name, userA.email)
    expect(data.today.tasks).toHaveLength(2)
    expect(data.today.completedCount).toBe(1)
    expect(data.today.habits).toHaveLength(1)
    expect(data.today.completedHabits).toBe(1)
    expect(data.spending.today).toBe(120) // income excluded from spending

    expect(data.recentNotes.map((n) => n.title)).toEqual(['Pinned Note', 'Active Note'])
    expect(data.recentNotes[0].pinned).toBe(true)

    expect(data.attention?.overdueTasks).toHaveLength(1)
    expect(data.attention?.overdueSubscriptions).toHaveLength(1)
    expect(data.attention?.importantNotifications).toHaveLength(1)
    expect(data.attention?.totalCount).toBe(3)

    expect(data.schedule?.map((s) => s.title)).toEqual(['Team Sync', 'Today Task 1'])

    expect(data.groupBillSummary?.pendingBillsCount).toBe(4)
    expect(data.groupBillSummary?.totalOwedToMe).toBe(200)
    expect(data.groupBillSummary?.totalIOwe).toBe(0)
    expect(data.groupBillSummary?.recentPendingBills).toHaveLength(3)
  })

  it('persists dailyFocus via /api/dashboard/preferences and returns it for today only', async () => {
    const today = new Date().toISOString().split('T')[0]
    const putRes = await putDashPrefsRoute(
      new NextRequest('http://localhost/api/dashboard/preferences', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dailyFocus: { text: 'Ship v2 dashboard', date: today } }),
      }),
    )
    expect(putRes.status).toBe(200)

    const getRes = await getDashPrefsRoute()
    const getJson = await getRes.json()
    expect(getJson.dailyFocus).toMatchObject({ text: 'Ship v2 dashboard', date: today })

    const data = await getDashboardData(userA.id, userA.name, userA.email)
    expect(data.dailyFocus).toEqual({ text: 'Ship v2 dashboard', date: today })
  })

  it('respects Profile -> My Features visibility without deleting underlying records', async () => {
    const today = new Date().toISOString().split('T')[0]
    await Task.create({ userId: userA.id, lifeFlowId: userA.lifeFlowId, title: 'Hidden Task', dueDate: today, priority: 'high' })
    await Note.create({ userId: userA.id, lifeFlowId: userA.lifeFlowId, title: 'Hidden Note', content: 'Secret', archived: false, deleted: false })
    await Expense.create({ userId: userA.id, lifeFlowId: userA.lifeFlowId, entryType: 'expense', amount: 250, category: 'food', date: today, description: 'Dinner', paymentMethod: 'upi', serverRevision: 1 })

    // Disable notes, tasks, and expenses
    for (const featureKey of ['notes', 'tasks', 'expenses']) {
      const res = await patchFeaturesRoute(
        new NextRequest('http://localhost/api/profile/features', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ featureKey, enabled: false }),
        }),
      )
      expect(res.status).toBe(200)
    }

    const hiddenData = await getDashboardData(userA.id, userA.name, userA.email)
    expect(hiddenData.today.tasks).toEqual([])
    expect(hiddenData.recentNotes).toEqual([])
    expect(hiddenData.spending.today).toBe(0)
    expect(hiddenData.enabledFeatures).not.toContain('notes')
    expect(hiddenData.enabledFeatures).not.toContain('tasks')
    expect(hiddenData.enabledFeatures).not.toContain('expenses')

    // Underlying DB records must still exist
    expect(await Task.countDocuments({ userId: userA.id })).toBe(1)
    expect(await Note.countDocuments({ userId: userA.id })).toBe(1)
    expect(await Expense.countDocuments({ userId: userA.id })).toBe(1)

    // Restore all features -> dashboard shows data again
    const restoreRes = await patchFeaturesRoute(
      new NextRequest('http://localhost/api/profile/features', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restoreAll: true }),
      }),
    )
    expect(restoreRes.status).toBe(200)

    const restoredData = await getDashboardData(userA.id, userA.name, userA.email)
    expect(restoredData.enabledFeatures).toHaveLength(ALL_FEATURE_KEYS.length)
    expect(restoredData.today.tasks).toHaveLength(1)
    expect(restoredData.recentNotes).toHaveLength(1)
    expect(restoredData.spending.today).toBe(250)
  })

  it('computes LifeFlow Score from enabled categories only, provides suggestions, and updates when tasks change', async () => {
    const today = new Date().toISOString().split('T')[0]
    const yesterday = new Date(Date.now() - 86400_000).toISOString().split('T')[0]

    const overdueTask = await Task.create({
      userId: userA.id,
      lifeFlowId: userA.lifeFlowId,
      title: 'Overdue Task',
      dueDate: yesterday,
      priority: 'high',
      completed: false,
    })
    await Habit.create({ userId: userA.id, lifeFlowId: userA.lifeFlowId, name: 'Meditate', icon: '🧘' })

    const res1 = await getScoreRoute()
    expect(res1.status).toBe(200)
    const s1 = await res1.json()
    expect(s1.maxScore).toBe(100)
    expect(s1.enabledCategories).toEqual(['tasks', 'habits', 'finance', 'deadlines'])
    expect(s1.suggestions.some((msg: string) => msg.includes('overdue task'))).toBe(true)

    // Complete overdue task -> score increases
    await Task.updateOne({ _id: overdueTask._id }, { $set: { completed: true, dueDate: today } })
    const res2 = await getScoreRoute()
    const s2 = await res2.json()
    expect(s2.score).toBeGreaterThan(s1.score)

    // Disable habits & finance features -> score excludes them and redistributes weights to 100
    for (const featureKey of ['habits', 'expenses', 'budgets', 'money_records']) {
      await patchFeaturesRoute(
        new NextRequest('http://localhost/api/profile/features', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ featureKey, enabled: false }),
        }),
      )
    }

    const res3 = await getScoreRoute()
    const s3 = await res3.json()
    expect(s3.enabledCategories).toEqual(['tasks', 'deadlines'])
    expect(s3.breakdown.habits.enabled).toBe(false)
    expect(s3.breakdown.finance.enabled).toBe(false)
    expect(s3.score).toBeGreaterThanOrEqual(0)
    expect(s3.score).toBeLessThanOrEqual(100)
  })
})
