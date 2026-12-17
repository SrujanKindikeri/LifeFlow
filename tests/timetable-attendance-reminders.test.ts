import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendanceSession from '@/models/AttendanceSession'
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
import { processUpcomingClassReminders, type UserRecord } from '@/lib/notificationScheduler'
import { POST as confirmPost } from '@/app/api/academic/timetable/confirm/route'
import { PATCH as timetablePatch } from '@/app/api/academic/timetable/route'
import { POST as quickMarkPost } from '@/app/api/academic/attendance/quick-mark/route'
import { GET as attendanceGet } from '@/app/api/academic/attendance/route'

async function asUser(user: { _id: unknown; name: string; email: string; lifeFlowId?: string }) {
  mockState.cookiesMap.clear()
  const token = await sealSessionData({
    userId: String(user._id),
    name: user.name,
    email: user.email,
    lifeFlowId: user.lifeFlowId ?? 'LF-TT-ATT',
    isLoggedIn: true,
    loginAt: Date.now(),
  })
  mockState.cookiesMap.set('lifeflow_session', token)
}

async function setupStudent(email: string, name: string) {
  const user = await createUser({ email, name })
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
        },
      },
    },
  )
  await AcademicProfile.create({
    userId: user._id,
    lifeFlowId: `LF-${String(user._id).slice(-6)}`,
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
    lifeFlowId: `LF-${String(user._id).slice(-6)}`,
    academicYear: '2026-27',
    name: 'Term 1',
    isActive: true,
  })
  return { user, sem }
}

describe('Academic Hub — Semester Subject Import, 30m Reminders & Attendance', () => {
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

  it('1-5. Auto-populates semester subjects without overwriting existing credits, creates recurring sessions, and prevents duplicate subjects', async () => {
    const { user, sem } = await setupStudent('att.a@lifeflow.test', 'Student A')
    await asUser(user)

    // Pre-existing manually entered subject with credits=4
    const existingSub = await AcademicSubject.create({
      userId: user._id,
      lifeFlowId: `LF-${String(user._id).slice(-6)}`,
      semesterId: sem._id,
      name: 'Data Structures (Custom)',
      code: 'CSE205',
      credits: 4,
      progressPercent: 45,
    })

    const res = await confirmPost(
      new NextRequest('http://localhost/api/academic/timetable/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: String(sem._id),
          replaceExisting: true,
          entries: [
            {
              dayOfWeek: 1,
              startTime: '10:00',
              endTime: '10:50',
              subjectCode: 'CSE205',
              subjectName: 'Data Structures',
              roomNumber: '34-201',
              facultyName: 'Dr. Rao',
              credits: 2, // Must NOT overwrite existing credits=4
            },
            {
              dayOfWeek: 1,
              startTime: '11:00',
              endTime: '11:50',
              subjectCode: 'CSE310',
              subjectName: 'Java Programming',
              roomNumber: '38-102',
              facultyName: 'Prof. Mehta',
              credits: null, // Not visible -> left 0 and flagged in subjectsNeedingCredits
            },
          ],
        }),
      }),
    )
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.createdCount).toBe(2)
    expect(json.subjectsMatchedCount).toBe(1)
    expect(json.subjectsCreatedCount).toBe(1)
    expect(json.subjectsNeedingCredits).toHaveLength(1)
    expect(json.subjectsNeedingCredits[0].code).toBe('CSE310')

    // Existing subject credits & progress preserved
    const refreshedExisting = await AcademicSubject.findById(existingSub._id).lean()
    expect(refreshedExisting?.credits).toBe(4)
    expect(refreshedExisting?.progressPercent).toBe(45)
    expect(refreshedExisting?.name).toBe('Data Structures (Custom)')

    // Timetable entries linked to subjectId
    const entries = await AcademicTimetableEntry.find({ userId: user._id }).lean()
    expect(entries.every((e) => Boolean(e.subjectId))).toBe(true)
  })

  it('6-12. Sends deduplicated 30-min reminders, skips cancelled/ended classes, marks student-confirmed attendance, and enforces isolation', async () => {
    const { user, sem } = await setupStudent('att.b@lifeflow.test', 'Student B')
    const { user: userOther } = await setupStudent('att.c@lifeflow.test', 'Student C')
    await asUser(user)

    // Pick a deterministic UTC time: Monday 2026-12-21T09:30:00Z
    const now = new Date('2026-12-21T09:30:00.000Z')
    const todayYmd = '2026-12-21'
    const dayOfWeek = 1 // Monday

    await confirmPost(
      new NextRequest('http://localhost/api/academic/timetable/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: String(sem._id),
          entries: [
            {
              dayOfWeek,
              startTime: '10:00', // 30m from 09:30 -> should fire reminder
              endTime: '10:50',
              subjectCode: 'CSE205',
              subjectName: 'Data Structures',
              roomNumber: '34-301',
              facultyName: 'Dr. Rao',
              credits: 4,
            },
            {
              dayOfWeek,
              startTime: '10:00', // Will be cancelled for todayYmd -> must NOT fire
              endTime: '10:50',
              subjectCode: 'MTH166',
              subjectName: 'Linear Algebra',
              roomNumber: '32-101',
              credits: 3,
            },
            {
              dayOfWeek,
              startTime: '08:00', // Already ended -> must NOT fire
              endTime: '08:50',
              subjectCode: 'ENG101',
              subjectName: 'English',
              roomNumber: '20-104',
              credits: 2,
            },
          ],
        }),
      }),
    )

    const mthEntry = await AcademicTimetableEntry.findOne({ userId: user._id, subjectCode: 'MTH166' })
    const dsEntry = await AcademicTimetableEntry.findOne({ userId: user._id, subjectCode: 'CSE205' })
    expect(mthEntry).toBeTruthy()
    expect(dsEntry).toBeTruthy()

    // Cancel MTH166 for todayYmd
    const cancelRes = await timetablePatch(
      new NextRequest('http://localhost/api/academic/timetable', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: String(mthEntry!._id), cancelDate: todayYmd }),
      }),
    )
    expect(cancelRes.status).toBe(200)

    const userDoc = (await User.findById(user._id).lean()) as unknown as UserRecord
    const r1 = await processUpcomingClassReminders(userDoc, now, 'https://lifeflow.test')
    expect(r1.sent).toBe(1)

    // Retry must NOT duplicate reminder
    const r2 = await processUpcomingClassReminders(userDoc, now, 'https://lifeflow.test')
    expect(r2.sent).toBe(0)

    const notifs = await Notification.find({ userId: user._id, title: { $regex: 'Upcoming Class' } }).lean()
    expect(notifs).toHaveLength(1)
    expect(notifs[0].title).toContain('Data Structures')
    expect(notifs[0].message).toContain('starts in 30 minutes')
    expect(notifs[0].message).toContain('Room 34-301')

    // Mark Present from reminder / quick-mark
    const markRes = await quickMarkPost(
      new NextRequest('http://localhost/api/academic/attendance/quick-mark', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timetableEntryId: String(dsEntry!._id), date: todayYmd, status: 'present' }),
      }),
    )
    expect(markRes.status).toBe(201)
    const markJson = await markRes.json()
    expect(markJson.record.source).toBe('timetable_prompt')
    expect(markJson.sourceLabel).toBe('Student confirmed')

    // Duplicate tap does not create duplicate record
    const dupMark = await quickMarkPost(
      new NextRequest('http://localhost/api/academic/attendance/quick-mark', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timetableEntryId: String(dsEntry!._id), date: todayYmd, status: 'present' }),
      }),
    )
    expect(dupMark.status).toBe(200)
    expect((await dupMark.json()).alreadyMarked).toBe(true)
    expect(await AttendanceSession.countDocuments({ userId: user._id, timetableEntryId: dsEntry!._id })).toBe(1)

    // Cancelled class cannot be marked present
    const cancelledMark = await quickMarkPost(
      new NextRequest('http://localhost/api/academic/attendance/quick-mark', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timetableEntryId: String(mthEntry!._id), date: todayYmd, status: 'present' }),
      }),
    )
    expect(cancelledMark.status).toBe(409)

    // Verify attendance analytics
    const attJson = await (await attendanceGet(new NextRequest('http://localhost/api/academic/attendance'))).json()
    const dsSummary = attJson.summaries.find((s: { subjectId: string }) => s.subjectId === String(dsEntry!.subjectId))
    expect(dsSummary.attendedCount).toBe(1)
    expect(dsSummary.percentage).toBe(100)

    // Cross-user isolation
    await asUser(userOther)
    const otherMark = await quickMarkPost(
      new NextRequest('http://localhost/api/academic/attendance/quick-mark', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timetableEntryId: String(dsEntry!._id), date: todayYmd, status: 'present' }),
      }),
    )
    expect(otherMark.status).toBe(404)
  })
})
