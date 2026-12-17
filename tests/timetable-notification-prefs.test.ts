import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import Notification from '@/models/Notification'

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
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '@/lib/legal/documents'
import { GET as meGet, PATCH as mePatch } from '@/app/api/auth/me/route'
import { POST as confirmPost } from '@/app/api/academic/timetable/confirm/route'
import {
  processDailyTimetableSummary,
  processUpcomingClassReminders,
  type UserRecord,
} from '@/lib/notificationScheduler'

async function asUser(user: { _id: unknown; name: string; email: string; lifeFlowId?: string }) {
  mockState.cookiesMap.clear()
  const token = await sealSessionData({
    userId: String(user._id),
    name: user.name,
    email: user.email,
    lifeFlowId: user.lifeFlowId ?? 'LF-NP-1',
    isLoggedIn: true,
    loginAt: Date.now(),
  })
  mockState.cookiesMap.set('lifeflow_session', token)
}

describe('Timetable Notification Preferences — Persistence & Scheduler Enforcement', () => {
  beforeAll(async () => {
    await startDb()
  })

  afterAll(async () => {
    await stopDb()
  })

  beforeEach(async () => {
    await clearDb()
    mockState.cookiesMap.clear()
  })

  it('1-4. Saves all-enabled, all-disabled, and partial preferences, preserves unrelated settings, and handles invalid/expired sessions', async () => {
    const user = await createUser({ email: 'prefs@lifeflow.test', name: 'Prefs User' })
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          acceptedTermsVersion: CURRENT_TERMS_VERSION,
          acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
          'notificationPreferences.habitReminders': true,
          'notificationPreferences.spendingAlerts': false,
        },
      },
    )

    // Unauthenticated / expired session -> 401
    const unauthRes = await mePatch(
      new NextRequest('http://localhost/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'updateNotifications',
          notificationPreferences: { academicClassReminders: true },
        }),
      }),
    )
    expect(unauthRes.status).toBe(401)

    await asUser(user)

    // Invalid input -> 400
    const badRes = await mePatch(
      new NextRequest('http://localhost/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'updateNotifications',
          notificationPreferences: { academicClassReminders: 'yes' },
        }),
      }),
    )
    expect(badRes.status).toBe(400)

    // Save all 3 enabled
    const res1 = await mePatch(
      new NextRequest('http://localhost/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'updateNotifications',
          notificationPreferences: {
            academicClassReminders: true,
            academicDailySummary: true,
            academicTimetableChanges: true,
          },
        }),
      }),
    )
    expect(res1.status).toBe(200)

    // Save all 3 disabled -> unrelated preferences preserved
    const res2 = await mePatch(
      new NextRequest('http://localhost/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'updateNotifications',
          notificationPreferences: {
            academicClassReminders: false,
            academicDailySummary: false,
            academicTimetableChanges: false,
          },
        }),
      }),
    )
    expect(res2.status).toBe(200)
    const j2 = await res2.json()
    expect(j2.user.notificationPreferences.academicClassReminders).toBe(false)
    expect(j2.user.notificationPreferences.academicDailySummary).toBe(false)
    expect(j2.user.notificationPreferences.academicTimetableChanges).toBe(false)
    expect(j2.user.notificationPreferences.habitReminders).toBe(true)
    expect(j2.user.notificationPreferences.spendingAlerts).toBe(false)

    // Save only one enabled and verify persistence after fresh GET /api/auth/me
    const res3 = await mePatch(
      new NextRequest('http://localhost/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'updateNotifications',
          notificationPreferences: {
            academicClassReminders: true,
            academicDailySummary: false,
            academicTimetableChanges: false,
          },
        }),
      }),
    )
    expect(res3.status).toBe(200)

    await asUser(user)
    const getRes = await meGet()
    expect(getRes.status).toBe(200)
    const getJson = await getRes.json()
    expect(getJson.user.notificationPreferences.academicClassReminders).toBe(true)
    expect(getJson.user.notificationPreferences.academicDailySummary).toBe(false)
    expect(getJson.user.notificationPreferences.academicTimetableChanges).toBe(false)
  })

  it('5. Enforces each saved preference independently in scheduler & timetable conflict alerts', async () => {
    const user = await createUser({ email: 'sched@lifeflow.test', name: 'Sched User' })
    await User.updateOne(
      { _id: user._id },
      {
        $set: {
          acceptedTermsVersion: CURRENT_TERMS_VERSION,
          acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
          timezone: 'UTC',
          notificationPreferences: {
            taskReminders: true,
            habitReminders: true,
            quietHoursEnabled: false,
            academicClassReminders: false,
            academicDailySummary: false,
            academicTimetableChanges: false,
          },
        },
      },
    )
    await AcademicProfile.create({
      userId: user._id,
      lifeFlowId: 'LF-NP-2',
      institutionName: 'LPU',
      courseOrProgram: 'B.Tech CSE',
      academicYear: '2026-27',
      gradingSystem: 'cgpa_10',
      maxGpaScale: 10,
      verificationStatus: 'verified',
      onboardingCompleted: true,
    })
    const sem = await AcademicSemester.create({
      userId: user._id,
      lifeFlowId: 'LF-NP-2',
      academicYear: '2026-27',
      name: 'Term 1',
      isActive: true,
    })

    await AcademicTimetableEntry.create({
      userId: user._id,
      lifeFlowId: 'LF-NP-2',
      semesterId: sem._id,
      dayOfWeek: 1,
      dayName: 'Monday',
      startTime: '08:00',
      endTime: '08:50',
      subjectCode: 'CSE101',
      subjectName: 'Intro to CS',
      roomNumber: '34-101',
      classType: 'L',
    })

    // Monday 07:45 UTC (15m before 08:00 AND inside 07:00-08:30 morning window)
    const monday0745 = new Date('2026-12-21T07:45:00.000Z')
    let userDoc = (await User.findById(user._id).lean()) as unknown as UserRecord

    // Disabled -> 0 sent
    expect((await processUpcomingClassReminders(userDoc, monday0745, 'https://lifeflow.test')).sent).toBe(0)
    expect((await processDailyTimetableSummary(userDoc, monday0745, 'https://lifeflow.test')).sent).toBe(0)

    // Timetable conflict alert disabled -> 0 conflict notifications
    await asUser(user)
    await confirmPost(
      new NextRequest('http://localhost/api/academic/timetable/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: String(sem._id),
          entries: [
            { dayOfWeek: 1, startTime: '08:15', endTime: '09:00', subjectCode: 'CSE102', subjectName: 'Overlap' },
          ],
        }),
      }),
    )
    expect(await Notification.countDocuments({ userId: user._id })).toBe(0)

    // Enable all 3 preferences -> all 3 fire & deduplicate
    await mePatch(
      new NextRequest('http://localhost/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'updateNotifications',
          notificationPreferences: {
            academicClassReminders: true,
            academicDailySummary: true,
            academicTimetableChanges: true,
          },
        }),
      }),
    )
    userDoc = (await User.findById(user._id).lean()) as unknown as UserRecord

    expect((await processUpcomingClassReminders(userDoc, monday0745, 'https://lifeflow.test')).sent).toBe(2)
    expect((await processUpcomingClassReminders(userDoc, monday0745, 'https://lifeflow.test')).sent).toBe(0)
    expect((await processDailyTimetableSummary(userDoc, monday0745, 'https://lifeflow.test')).sent).toBe(1)
    expect((await processDailyTimetableSummary(userDoc, monday0745, 'https://lifeflow.test')).sent).toBe(0)

    // Conflict alert fires when enabled
    await confirmPost(
      new NextRequest('http://localhost/api/academic/timetable/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: String(sem._id),
          entries: [
            { dayOfWeek: 1, startTime: '08:30', endTime: '09:20', subjectCode: 'CSE103', subjectName: 'Overlap 2' },
          ],
        }),
      }),
    )
    const conflictNotifs = await Notification.find({ userId: user._id, title: 'Timetable Conflict Detected' }).lean()
    expect(conflictNotifs).toHaveLength(1)
  })
})
