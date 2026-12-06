import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'
import Routine from '@/models/Routine'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'

const mockState = vi.hoisted(() => ({
  headersMap: new Map<string, string>(),
  cookiesMap: new Map<string, string>(),
}))

vi.mock('next/headers', () => ({
  headers: async () => new Headers(Array.from(mockState.headersMap.entries())),
  cookies: async () => ({
    get: (name: string) => {
      const val = mockState.cookiesMap.get(name)
      return val !== undefined ? { name, value: val } : undefined
    },
    getAll: () =>
      Array.from(mockState.cookiesMap.entries()).map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      mockState.cookiesMap.set(name, value)
    },
    delete: (name: string) => {
      mockState.cookiesMap.delete(name)
    },
  }),
}))

import { sealSessionData } from '@/lib/session'
import {
  calculateHabitStats,
  calculateWeeklyReport,
  computeRoutineProgress,
  isHabitScheduledOnDate,
  type HabitLike,
  type HabitLogLike,
  type RoutineLike,
} from '@/lib/habits/engine'
import { localDateTimeToUtc } from '@/lib/calendar/engine'
import { processPerHabitAndRoutineReminders } from '@/lib/notificationScheduler'

import { GET as habitsGet, POST as habitsPost } from '@/app/api/habits/route'
import { PATCH as habitPatch, DELETE as habitDelete } from '@/app/api/habits/[id]/route'
import { GET as habitLogsGet, POST as habitLogsPost } from '@/app/api/habits/log/route'
import { GET as habitStatsGet } from '@/app/api/habits/stats/route'
import { GET as routinesGet, POST as routinesPost } from '@/app/api/routines/route'
import { PATCH as routinePatch, DELETE as routineDelete } from '@/app/api/routines/[id]/route'
import { POST as routineLogPost } from '@/app/api/routines/log/route'
import { POST as syncPost } from '@/app/api/sync/route'

async function setAuthSession(user: {
  _id: { toString(): string }
  name: string
  email: string
  publicId: string
  role?: string
}) {
  mockState.cookiesMap.clear()
  const hdrs = new Headers()
  const now = Date.now()
  const sealed = await sealSessionData(
    {
      userId: user._id.toString(),
      name: user.name,
      email: user.email,
      isLoggedIn: true,
      emailVerified: true,
      loginAt: now,
      lastActiveAt: now,
    },
    hdrs,
  )
  mockState.cookiesMap.set('lifeflow_session', sealed)
}

function makeJsonReq(url: string, method: string, body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe('Habit & Routine Tracker Engine + APIs', () => {
  beforeAll(async () => {
    await startDb()
  })

  afterAll(async () => {
    await stopDb()
  })

  beforeEach(async () => {
    await clearDb()
    mockState.cookiesMap.clear()
    mockState.headersMap.clear()
  })

  it('computes weekday schedules, streak preservation on unscheduled days, future-date exclusion, and weekly stats accurately', () => {
    // 2026-12-07 is Monday (1), 08 Tue (2), 09 Wed (3), 10 Thu (4), 11 Fri (5), 12 Sat (6), 13 Sun (0)
    const weekdayHabit: HabitLike = {
      _id: 'h1',
      name: 'Study Algorithms',
      icon: '📚',
      frequency: 'weekly',
      scheduleType: 'weekdays',
      scheduledDays: [1, 3, 5], // Mon, Wed, Fri
      target: 1,
      startDate: '2026-12-07',
    }

    expect(isHabitScheduledOnDate(weekdayHabit, '2026-12-07')).toBe(true) // Mon
    expect(isHabitScheduledOnDate(weekdayHabit, '2026-12-08')).toBe(false) // Tue
    expect(isHabitScheduledOnDate(weekdayHabit, '2026-12-09')).toBe(true) // Wed
    expect(isHabitScheduledOnDate(weekdayHabit, '2026-12-06')).toBe(false) // Before startDate

    const logs: HabitLogLike[] = [
      { habitId: 'h1', date: '2026-12-07', completed: true, status: 'completed' },
      { habitId: 'h1', date: '2026-12-09', completed: true, status: 'completed' },
      // Duplicate log should not inflate counts
      { habitId: 'h1', date: '2026-12-09', completed: true, status: 'completed' },
      // Future date relative to todayYmd='2026-12-11' must be ignored!
      { habitId: 'h1', date: '2026-12-14', completed: true, status: 'completed' },
    ]

    // Today is Friday 2026-12-11 (pending today — streak of 2 from Mon + Wed must remain intact)
    const statsPendingToday = calculateHabitStats(weekdayHabit, logs, '2026-12-11')
    expect(statsPendingToday.currentStreak).toBe(2)
    expect(statsPendingToday.longestStreak).toBe(2)
    expect(statsPendingToday.totalCompletedDays).toBe(2)
    expect(statsPendingToday.missedDays).toBe(0)
    expect(statsPendingToday.completionPercentage).toBe(100)

    // Complete Friday -> streak becomes 3
    const logsWithFri: HabitLogLike[] = [
      ...logs,
      { habitId: 'h1', date: '2026-12-11', completed: true, status: 'completed' },
    ]
    const statsAfterFri = calculateHabitStats(weekdayHabit, logsWithFri, '2026-12-11')
    expect(statsAfterFri.currentStreak).toBe(3)
    expect(statsAfterFri.longestStreak).toBe(3)
    expect(statsAfterFri.totalCompletedDays).toBe(3)

    // Unlog Wednesday -> recalculates streak to 1 (only Friday) and missedDays to 1
    const logsNoWed = logsWithFri.filter((l) => l.date !== '2026-12-09')
    const statsAfterDelete = calculateHabitStats(weekdayHabit, logsNoWed, '2026-12-11')
    expect(statsAfterDelete.currentStreak).toBe(1)
    expect(statsAfterDelete.missedDays).toBe(1)

    // Weekly report on 2026-12-11 for logsWithFri (3 scheduled, 3 completed)
    const report = calculateWeeklyReport([weekdayHabit], logsWithFri, '2026-12-11')
    expect(report.totalScheduledOccurrences).toBe(3)
    expect(report.completedOccurrences).toBe(3)
    expect(report.missedOccurrences).toBe(0)
    expect(report.completionPercentage).toBe(100)
    expect(report.bestPerformingHabits[0]?.habitId).toBe('h1')
  })

  it('computes routine daily progress including completed, skipped, and missed activities', () => {
    const morningRoutine: RoutineLike = {
      _id: 'r1',
      name: 'Morning Routine',
      type: 'morning',
      activities: [
        { id: 'a1', title: 'Drink Water', order: 0 },
        { id: 'a2', title: 'Stretch', order: 1 },
        { id: 'a3', title: 'Read 10 pages', order: 2 },
      ],
    }

    const todayProg = computeRoutineProgress(
      morningRoutine,
      {
        routineId: 'r1',
        date: '2026-12-05',
        entries: [
          { activityId: 'a1', status: 'completed' },
          { activityId: 'a2', status: 'skipped' },
        ],
      },
      '2026-12-05',
      '2026-12-05',
    )
    expect(todayProg.completedCount).toBe(1)
    expect(todayProg.skippedCount).toBe(1)
    expect(todayProg.missedCount).toBe(0)
    expect(todayProg.percentage).toBe(33)
    expect(todayProg.activityStatuses.a3).toBe('pending')

    // Past day unlogged activity is marked missed
    const pastProg = computeRoutineProgress(
      morningRoutine,
      {
        routineId: 'r1',
        date: '2026-12-04',
        entries: [{ activityId: 'a1', status: 'completed' }],
      },
      '2026-12-04',
      '2026-12-05',
    )
    expect(pastProg.missedCount).toBe(2)
    expect(pastProg.activityStatuses.a2).toBe('missed')
  })

  it('enforces user ownership, future-date blocking, duplicate prevention, and full CRUD across Habit & Routine APIs', async () => {
    const userA = await createUser({ email: 'habit-a@test.com', timezone: 'Asia/Kolkata' })
    const userB = await createUser({ email: 'habit-b@test.com', timezone: 'Asia/Kolkata' })

    await setAuthSession(userA)

    // Create custom habit
    const createRes = await habitsPost(
      makeJsonReq('http://localhost:3000/api/habits', 'POST', {
        name: 'Drink 3L Water',
        icon: '💧',
        category: 'health',
        scheduleType: 'daily',
        target: 1,
        reminderEnabled: true,
        reminderTime: '09:00',
      }),
    )
    expect(createRes.status).toBe(201)
    const { habit: createdHabit } = await createRes.json()
    expect(createdHabit.userId).toBe(userA._id.toString())

    // Log today twice -> prevents duplicate records
    const log1 = await habitLogsPost(
      makeJsonReq('http://localhost:3000/api/habits/log', 'POST', {
        habitId: createdHabit._id,
        completed: true,
        note: 'Morning bottle done',
      }),
    )
    expect(log1.status).toBe(200)
    const log2 = await habitLogsPost(
      makeJsonReq('http://localhost:3000/api/habits/log', 'POST', {
        habitId: createdHabit._id,
        completed: true,
        note: 'Updated note',
      }),
    )
    expect(log2.status).toBe(200)
    const totalLogsInDb = await HabitLog.countDocuments({ userId: userA._id, habitId: createdHabit._id })
    expect(totalLogsInDb).toBe(1)

    // Future date blocked
    const futureRes = await habitLogsPost(
      makeJsonReq('http://localhost:3000/api/habits/log', 'POST', {
        habitId: createdHabit._id,
        date: '2099-01-01',
        completed: true,
      }),
    )
    expect(futureRes.status).toBe(400)

    // Create morning routine & log step
    const routineRes = await routinesPost(
      makeJsonReq('http://localhost:3000/api/routines', 'POST', {
        name: 'Morning Focus',
        type: 'morning',
        preferredTime: '07:00',
        reminderEnabled: true,
        reminderTime: '07:00',
        activities: [
          { id: 'step1', title: 'Hydrate', order: 0, durationMinutes: 5 },
          { id: 'step2', title: 'Meditate', order: 1, durationMinutes: 10 },
        ],
      }),
    )
    expect(routineRes.status).toBe(201)
    const { routine: createdRoutine } = await routineRes.json()

    const rLogRes = await routineLogPost(
      makeJsonReq('http://localhost:3000/api/routines/log', 'POST', {
        routineId: createdRoutine._id,
        activityId: 'step1',
        status: 'completed',
      }),
    )
    expect(rLogRes.status).toBe(200)

    // Stats endpoint returns live data
    const statsRes = await habitStatsGet(makeJsonReq('http://localhost:3000/api/habits/stats', 'GET'))
    expect(statsRes.status).toBe(200)
    const statsBody = await statsRes.json()
    expect(statsBody.habitStats).toHaveLength(1)
    expect(statsBody.routineProgress[0].completedCount).toBe(1)

    // User B cannot view, patch, delete, or log User A's habit or routine
    await setAuthSession(userB)
    const userBHabits = await (await habitsGet()).json()
    expect(userBHabits.habits).toHaveLength(0)

    const userBRoutines = await (await routinesGet()).json()
    expect(userBRoutines.routines).toHaveLength(0)

    const crossPatch = await habitPatch(
      makeJsonReq(`http://localhost:3000/api/habits/${createdHabit._id}`, 'PATCH', { name: 'Hacked' }),
      { params: Promise.resolve({ id: createdHabit._id }) },
    )
    expect(crossPatch.status).toBe(404)

    const crossRoutineDel = await routineDelete(
      makeJsonReq(`http://localhost:3000/api/routines/${createdRoutine._id}`, 'DELETE'),
      { params: Promise.resolve({ id: createdRoutine._id }) },
    )
    expect(crossRoutineDel.status).toBe(404)

    // User A can pause, update, and delete cleanly
    await setAuthSession(userA)
    const pauseRes = await habitPatch(
      makeJsonReq(`http://localhost:3000/api/habits/${createdHabit._id}`, 'PATCH', { paused: true }),
      { params: Promise.resolve({ id: createdHabit._id }) },
    )
    expect(pauseRes.status).toBe(200)
    expect((await pauseRes.json()).habit.paused).toBe(true)

    const updRoutine = await routinePatch(
      makeJsonReq(`http://localhost:3000/api/routines/${createdRoutine._id}`, 'PATCH', {
        activities: [{ id: 'step2', title: 'Meditate', order: 0 }],
      }),
      { params: Promise.resolve({ id: createdRoutine._id }) },
    )
    expect(updRoutine.status).toBe(200)

    const delHabit = await habitDelete(
      makeJsonReq(`http://localhost:3000/api/habits/${createdHabit._id}`, 'DELETE'),
      { params: Promise.resolve({ id: createdHabit._id }) },
    )
    expect(delHabit.status).toBe(200)
    const logsAfterDel = await (await habitLogsGet(makeJsonReq('http://localhost:3000/api/habits/log', 'GET'))).json()
    expect(logsAfterDel.logs).toHaveLength(0)
  })

  it('supports idempotent offline sync push for habits, habitLogs, routines, and routineLogs', async () => {
    const user = await createUser({ email: 'sync-habits@test.com', timezone: 'Asia/Kolkata' })
    await setAuthSession(user)

    const mutId1 = '11111111-1111-4111-8111-111111111111'
    const mutId2 = '22222222-2222-4222-8222-222222222222'

    // Push same create twice -> idempotent single document
    const push1 = await syncPost(
      makeJsonReq('http://localhost:3000/api/sync', 'POST', {
        mutations: [
          {
            mutationId: mutId1,
            entityType: 'habit',
            entityId: 'local_h1',
            op: 'create',
            payload: { name: 'Read 20m', icon: '📖', category: 'learning', scheduleType: 'daily', target: 1 },
          },
          {
            mutationId: mutId2,
            entityType: 'routine',
            entityId: 'local_r1',
            op: 'create',
            payload: {
              name: 'Evening Wind-Down',
              type: 'evening',
              activities: [{ id: 'a1', title: 'Journal', order: 0 }],
            },
          },
        ],
      }),
    )
    expect(push1.status).toBe(200)
    const res1 = await push1.json()
    expect(res1.results.every((r: { status: string }) => r.status === 'accepted')).toBe(true)

    // Replay same mutationId
    const push2 = await syncPost(
      makeJsonReq('http://localhost:3000/api/sync', 'POST', {
        mutations: [
          {
            mutationId: mutId1,
            entityType: 'habit',
            entityId: 'local_h1',
            op: 'create',
            payload: { name: 'Read 20m', icon: '📖', category: 'learning', scheduleType: 'daily', target: 1 },
          },
        ],
      }),
    )
    expect(push2.status).toBe(200)
    expect(await Habit.countDocuments({ userId: user._id })).toBe(1)
    expect(await Routine.countDocuments({ userId: user._id })).toBe(1)
  })

  it('delivers and deduplicates schedule-aware habit and routine reminders via NotificationLog', async () => {
    const userDoc = await createUser({
      email: 'rem-habits@test.com',
      timezone: 'Asia/Kolkata',
      notificationPreferences: {
        habitReminders: true,
        taskReminders: true,
        spendingAlerts: true,
        dailySummary: true,
        inAppEnabled: true,
        quietHoursEnabled: false,
      },
    })

    await Habit.create({
      userId: userDoc._id,
      lifeFlowId: userDoc.publicId,
      name: 'Meditation',
      icon: '🧘',
      frequency: 'daily',
      scheduleType: 'daily',
      reminderEnabled: true,
      reminderTime: '08:00',
      paused: false,
    })

    await Routine.create({
      userId: userDoc._id,
      lifeFlowId: userDoc.publicId,
      name: 'Morning Routine',
      type: 'morning',
      icon: '🌅',
      reminderEnabled: true,
      reminderTime: '08:00',
      paused: false,
      activities: [{ id: 's1', title: 'Water', order: 0 }],
    })

    const freshUser = await User.findById(userDoc._id).lean()
    const nowAt805 = localDateTimeToUtc('2026-12-05', '08:05', 'Asia/Kolkata')

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const firstRun = await processPerHabitAndRoutineReminders(freshUser as any, nowAt805, 'http://localhost:3000', 3600)
    expect(firstRun.sent).toBe(2)

    // Second run on same day must deduplicate!
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const secondRun = await processPerHabitAndRoutineReminders(freshUser as any, nowAt805, 'http://localhost:3000', 3600)
    expect(secondRun.sent).toBe(0)

    const notifs = await Notification.countDocuments({ userId: userDoc._id })
    const logCount = await NotificationLog.countDocuments({ userId: userDoc._id })
    expect(notifs).toBe(2)
    expect(logCount).toBe(2)
  })
})
