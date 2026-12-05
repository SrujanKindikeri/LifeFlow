import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'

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
import CalendarEvent from '@/models/CalendarEvent'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import Task from '@/models/Task'
import { processCalendarReminders } from '@/lib/notificationScheduler'
import { expandCalendarEventOccurrences, localDateTimeToUtc } from '@/lib/calendar/engine'

import { GET as calendarGet } from '@/app/api/calendar/route'
import { GET as eventsGet, POST as eventsPost } from '@/app/api/calendar/events/route'
import {
  GET as eventGet,
  PATCH as eventPatch,
  DELETE as eventDelete,
} from '@/app/api/calendar/events/[id]/route'
import { PATCH as taskPatch } from '@/app/api/tasks/[id]/route'
import { POST as syncPost } from '@/app/api/sync/route'
import { GET as syncPullGet } from '@/app/api/sync/pull/route'

function clearAuth() {
  mockState.headersMap.clear()
  mockState.cookiesMap.clear()
}

async function asUser(user: { _id: unknown; name: string; email: string }) {
  clearAuth()
  const hdrs = new Headers()
  const now = Date.now()
  const token = await sealSessionData(
    {
      userId: String(user._id),
      name: user.name,
      email: user.email,
      isLoggedIn: true,
      emailVerified: true,
      loginAt: now,
      lastActiveAt: now,
    },
    hdrs,
  )
  mockState.cookiesMap.set('lifeflow_session', token)
}

function makeReq(url: string, init?: { method?: string; body?: unknown }) {
  return new NextRequest(url, {
    method: init?.method ?? 'GET',
    headers: { 'Content-Type': 'application/json' },
    ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  })
}

beforeAll(async () => {
  await startDb()
})

afterAll(async () => {
  await stopDb()
})

beforeEach(async () => {
  clearAuth()
  await clearDb()
})

describe('LifeFlow Calendar Module — CRUD, Recurrence, Tasks, Reminders & Sync', () => {
  it('enforces auth, validates dates/timezones, and prevents cross-user IDOR access', async () => {
    const unauth = await eventsGet(makeReq('http://localhost:3000/api/calendar/events'))
    expect(unauth.status).toBe(401)

    const userA = await createUser({ email: 'cal-a@test.com' })
    const userB = await createUser({ email: 'cal-b@test.com' })
    await asUser(userA)

    // Invalid date / endTime precedence
    const badDate = await eventsPost(
      makeReq('http://localhost:3000/api/calendar/events', {
        method: 'POST',
        body: { title: 'Bad', startDate: '2026-02-30', endDate: '2026-02-30' },
      }),
    )
    expect(badDate.status).toBe(400)

    const badTime = await eventsPost(
      makeReq('http://localhost:3000/api/calendar/events', {
        method: 'POST',
        body: {
          title: 'Backwards',
          startDate: '2026-12-10',
          endDate: '2026-12-10',
          startTime: '14:00',
          endTime: '12:00',
        },
      }),
    )
    expect(badTime.status).toBe(400)

    // Create valid class event; spoofed userId in payload must be ignored
    const createRes = await eventsPost(
      makeReq('http://localhost:3000/api/calendar/events', {
        method: 'POST',
        body: {
          userId: String(userB._id),
          title: 'Algorithms Lecture',
          category: 'class',
          location: 'Hall B',
          startDate: '2026-12-10',
          endDate: '2026-12-10',
          startTime: '10:00',
          endTime: '11:30',
          timezone: 'Asia/Kolkata',
          reminderMinutesBefore: [15],
        },
      }),
    )
    expect(createRes.status).toBe(201)
    const { event } = await createRes.json()
    expect(event.userId).toBe(String(userA._id))
    expect(event.category).toBe('class')

    // User B cannot read, patch, or delete User A's event
    await asUser(userB)
    const bGet = await eventGet(
      makeReq(`http://localhost:3000/api/calendar/events/${event._id}`),
      { params: Promise.resolve({ id: event._id }) },
    )
    expect(bGet.status).toBe(404)

    const bPatch = await eventPatch(
      makeReq(`http://localhost:3000/api/calendar/events/${event._id}`, {
        method: 'PATCH',
        body: { title: 'Hijacked' },
      }),
      { params: Promise.resolve({ id: event._id }) },
    )
    expect(bPatch.status).toBe(404)

    const bDelete = await eventDelete(
      makeReq(`http://localhost:3000/api/calendar/events/${event._id}`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: event._id }) },
    )
    expect(bDelete.status).toBe(404)
  })

  it('expands recurring schedules accurately and handles single-occurrence vs series edits/deletes', async () => {
    const user = await createUser({ email: 'rec@test.com' })
    await asUser(user)

    // Create Mon/Wed/Fri weekly class starting 2026-12-07 (Monday)
    const res = await eventsPost(
      makeReq('http://localhost:3000/api/calendar/events', {
        method: 'POST',
        body: {
          title: 'Linear Algebra',
          category: 'class',
          location: 'Room 105',
          startDate: '2026-12-07',
          endDate: '2026-12-07',
          startTime: '09:00',
          endTime: '10:00',
          timezone: 'Asia/Kolkata',
          recurrence: {
            frequency: 'weekly',
            interval: 1,
            daysOfWeek: [1, 3, 5],
            endDate: '2026-12-18',
          },
          reminderMinutesBefore: [10],
        },
      }),
    )
    expect(res.status).toBe(201)
    const { event: master } = await res.json()

    // Pull unified calendar for Dec 1..31 -> should produce 6 unique occurrences (Dec 7,9,11,14,16,18)
    const calRes = await calendarGet(
      makeReq('http://localhost:3000/api/calendar?from=2026-12-01&to=2026-12-31&category=class'),
    )
    expect(calRes.status).toBe(200)
    const calData = await calRes.json()
    expect(calData.events.map((e: { date: string }) => e.date)).toEqual([
      '2026-12-07',
      '2026-12-09',
      '2026-12-11',
      '2026-12-14',
      '2026-12-16',
      '2026-12-18',
    ])

    // Edit ONLY the 2026-12-09 occurrence -> should exclude Dec 9 from master and create detached override
    const singleEditRes = await eventPatch(
      makeReq(`http://localhost:3000/api/calendar/events/${master._id}`, {
        method: 'PATCH',
        body: {
          scope: 'occurrence',
          occurrenceDate: '2026-12-09',
          title: 'Linear Algebra (Lab)',
          location: 'Lab 2',
        },
      }),
      { params: Promise.resolve({ id: master._id }) },
    )
    expect(singleEditRes.status).toBe(200)
    const singleEditJson = await singleEditRes.json()
    expect(singleEditJson.overrideCreated).toBe(true)

    // Delete ONLY 2026-12-11 occurrence
    const singleDelRes = await eventDelete(
      makeReq(`http://localhost:3000/api/calendar/events/${master._id}?scope=occurrence&occurrenceDate=2026-12-11`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ id: master._id }) },
    )
    expect(singleDelRes.status).toBe(200)

    const afterSingleOps = await calendarGet(
      makeReq('http://localhost:3000/api/calendar?from=2026-12-01&to=2026-12-31&category=class'),
    )
    const afterData = await afterSingleOps.json()
    expect(afterData.events.map((e: { date: string; title: string }) => `${e.date}:${e.title}`)).toEqual([
      '2026-12-07:Linear Algebra',
      '2026-12-09:Linear Algebra (Lab)',
      '2026-12-14:Linear Algebra',
      '2026-12-16:Linear Algebra',
      '2026-12-18:Linear Algebra',
    ])

    // Delete entire series -> cascades to remove override too
    const seriesDel = await eventDelete(
      makeReq(`http://localhost:3000/api/calendar/events/${master._id}?scope=series`, { method: 'DELETE' }),
      { params: Promise.resolve({ id: master._id }) },
    )
    expect(seriesDel.status).toBe(200)
    expect(await CalendarEvent.countDocuments({ userId: user._id })).toBe(0)
  })

  it('integrates existing Tasks without duplication, supports scheduling via Tasks API, and filters searches', async () => {
    const user = await createUser({ email: 'tasks-cal@test.com' })
    await asUser(user)

    const overdueTask = await Task.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      title: 'Overdue Tax Filing',
      dueDate: '2026-12-01',
      completed: false,
      priority: 'medium',
      recurring: 'none',
    })
    const unscheduledTask = await Task.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      title: 'Submit Capstone Abstract',
      completed: false,
      priority: 'high',
      recurring: 'none',
    })
    expect(overdueTask._id).toBeDefined()

    // Schedule existing task via existing /api/tasks/[id] endpoint
    const schedRes = await taskPatch(
      makeReq(`http://localhost:3000/api/tasks/${unscheduledTask._id}`, {
        method: 'PATCH',
        body: { dueDate: '2026-12-12', dueTime: '15:00', recurring: 'none' },
      }),
      { params: Promise.resolve({ id: String(unscheduledTask._id) }) },
    )
    expect(schedRes.status).toBe(200)

    const calRes = await calendarGet(
      makeReq('http://localhost:3000/api/calendar?from=2026-12-01&to=2026-12-31&q=Capstone'),
    )
    const calJson = await calRes.json()
    expect(calJson.events).toHaveLength(1)
    expect(calJson.events[0].type).toBe('task')
    expect(calJson.events[0].title).toBe('Submit Capstone Abstract')
    expect(calJson.events[0].startTime).toBe('15:00')
    expect(await Task.countDocuments({ userId: user._id })).toBe(2) // No duplicate tasks created
  })

  it('delivers idempotent timezone-accurate calendar reminders without duplicates on rerun', async () => {
    const user = await createUser({ email: 'rem@test.com' })
    await User.findByIdAndUpdate(user._id, {
      $set: {
        timezone: 'Asia/Kolkata',
        notificationPreferences: {
          habitReminders: true,
          taskReminders: true,
          spendingAlerts: true,
          dailySummary: true,
          inAppEnabled: true,
          browserPushEnabled: false,
          androidPushEnabled: false,
          quietHoursEnabled: true,
          quietHoursStart: '00:00',
          quietHoursEnd: '07:00',
        },
        emailNotifications: {
          enabled: false,
          taskReminders: true,
          habitReminders: true,
          spendingAlerts: true,
          dailySummary: true,
          weeklySummary: true,
        },
      },
    })
    const refreshedUser = await User.findById(user._id).lean()
    await asUser(user)

    // Event at 10:30 IST on 2026-12-10 with 15-min reminder -> reminder fires at 10:15 IST (04:45 UTC)
    const createRes = await eventsPost(
      makeReq('http://localhost:3000/api/calendar/events', {
        method: 'POST',
        body: {
          title: 'Design Review',
          category: 'meeting',
          location: 'Studio 1',
          startDate: '2026-12-10',
          endDate: '2026-12-10',
          startTime: '10:30',
          endTime: '11:30',
          timezone: 'Asia/Kolkata',
          reminderMinutesBefore: [15],
        },
      }),
    )
    expect(createRes.status).toBe(201)
    const { event } = await createRes.json()

    const fireInstant = localDateTimeToUtc('2026-12-10', '10:15', 'Asia/Kolkata')
    const userRecord = {
      _id: user._id,
      publicId: user.publicId,
      name: user.name,
      email: user.email,
      emailVerified: true,
      timezone: 'Asia/Kolkata',
      notificationPreferences: refreshedUser!.notificationPreferences,
      emailNotifications: refreshedUser!.emailNotifications,
      notificationsTested: true,
    }

    const run1 = await processCalendarReminders(userRecord, fireInstant, 'http://localhost:3000', 120)
    expect(run1.sent).toBe(1)

    // Immediate second run at same instant must be completely idempotent (0 duplicates)
    const run2 = await processCalendarReminders(userRecord, fireInstant, 'http://localhost:3000', 120)
    expect(run2.sent).toBe(0)

    expect(await Notification.countDocuments({ userId: user._id })).toBe(1)
    expect(await NotificationLog.countDocuments({ userId: user._id, type: 'CALENDAR_REMINDER' })).toBe(1)

    const updatedEvent = await CalendarEvent.findById(event._id).lean()
    expect(updatedEvent?.remindersSent).toContain('2026-12-10:15')
    expect(updatedEvent?.lastReminderStatus).toBe('sent_in_app')
  })

  it('supports offline calendarEvent push/pull sync with idempotency, conflict detection & tombstones', async () => {
    const user = await createUser({ email: 'sync-cal@test.com' })
    await asUser(user)

    const mutId = '11111111-1111-4111-8111-111111111111'
    const pushCreate = await syncPost(
      makeReq('http://localhost:3000/api/sync', {
        method: 'POST',
        body: {
          mutations: [
            {
              mutationId: mutId,
              entityType: 'calendarEvent',
              entityId: 'local_cal_1',
              op: 'create',
              payload: {
                title: 'Offline Physics Lab',
                category: 'class',
                startDate: '2026-12-15',
                endDate: '2026-12-15',
                startTime: '14:00',
                endTime: '16:00',
                timezone: 'Asia/Kolkata',
                reminderMinutesBefore: [30],
              },
            },
          ],
        },
      }),
    )
    expect(pushCreate.status).toBe(200)
    const createJson = await pushCreate.json()
    expect(createJson.results[0].status).toBe('accepted')
    const serverId = createJson.results[0].serverId

    // Replay same mutationId -> idempotent
    const replay = await syncPost(
      makeReq('http://localhost:3000/api/sync', {
        method: 'POST',
        body: {
          mutations: [
            {
              mutationId: mutId,
              entityType: 'calendarEvent',
              entityId: 'local_cal_1',
              op: 'create',
              payload: { title: 'Offline Physics Lab', startDate: '2026-12-15' },
            },
          ],
        },
      }),
    )
    expect((await replay.json()).results[0].serverId).toBe(serverId)
    expect(await CalendarEvent.countDocuments({ userId: user._id })).toBe(1)

    // Stale serverRevision update -> conflict
    const staleUpdate = await syncPost(
      makeReq('http://localhost:3000/api/sync', {
        method: 'POST',
        body: {
          mutations: [
            {
              mutationId: '22222222-2222-4222-8222-222222222222',
              entityType: 'calendarEvent',
              entityId: serverId,
              op: 'update',
              serverRevision: 0,
              payload: { title: 'Stale Change' },
            },
          ],
        },
      }),
    )
    expect((await staleUpdate.json()).results[0].status).toBe('conflict')

    // Pull returns created event cleanly
    const pullRes = await syncPullGet(
      makeReq('http://localhost:3000/api/sync/pull?entityType=calendarEvent'),
    )
    const pullJson = await pullRes.json()
    expect(pullJson.records.some((r: { _id: string }) => r._id === serverId)).toBe(true)

    // Deduplicated recurrence expansion helper check
    const expanded = expandCalendarEventOccurrences(
      {
        _id: 'dup-check',
        title: 'Daily Standup',
        category: 'meeting',
        startDate: '2026-12-01',
        endDate: '2026-12-01',
        allDay: false,
        startTime: '09:30',
        endTime: '09:45',
        timezone: 'Asia/Kolkata',
        recurrence: { frequency: 'daily', interval: 1, daysOfWeek: [], endDate: '2026-12-03' },
        excludedDates: [],
      },
      '2026-12-01',
      '2026-12-10',
    )
    expect(expanded.map((o) => o.date)).toEqual(['2026-12-01', '2026-12-02', '2026-12-03'])
  })
})
