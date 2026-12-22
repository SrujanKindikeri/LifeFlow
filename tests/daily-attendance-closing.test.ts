import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
vi.mock('@/lib/session', () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
}))

vi.mock('@/lib/academic/verification', () => ({
  requireVerifiedAcademicProfile: vi.fn().mockResolvedValue(null),
}))

import User from '@/models/User'
import AcademicInstitution from '@/models/AcademicInstitution'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendanceSession from '@/models/AttendanceSession'
import AttendancePrompt from '@/models/AttendancePrompt'
import { computeDailyAttendanceSummary } from '@/lib/academic/daily-attendance-summary'
import {
  GET as getPromptsRoute,
  POST as postPromptsRoute,
} from '@/app/api/academic/attendance/prompts/route'
import { POST as postAttendanceRoute } from '@/app/api/academic/attendance/route'

let mongod: MongoMemoryServer
let userId: string
let lifeFlowId: string
let semesterId: string
let subjectId: string
let entry1Id: string
let entry2Id: string
let promptId: string

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

afterEach(() => {
  vi.useRealTimers()
})

beforeEach(async () => {
  vi.useRealTimers()
  vi.clearAllMocks()
  await Promise.all([
    User.deleteMany({}),
    AcademicInstitution.deleteMany({}),
    AcademicSemester.deleteMany({}),
    AcademicSubject.deleteMany({}),
    AcademicTimetableEntry.deleteMany({}),
    AttendanceSession.deleteMany({}),
    AttendancePrompt.deleteMany({}),
  ])

  const user = await User.create({
    publicId: 'LF-DAILY-ATT-01',
    name: 'Daily Student',
    email: 'daily@lifeflow.local',
    passwordHash: 'hashed',
    role: 'user',
    accountStatus: 'active',
  })
  userId = user._id.toString()
  lifeFlowId = user.publicId

  await AcademicInstitution.create({
    userId: user._id,
    lifeFlowId,
    name: 'IST University',
    isCurrent: true,
    attendanceTargetPercent: 75,
    countExcusedAsPresent: false,
  })

  const semester = await AcademicSemester.create({
    userId: user._id,
    lifeFlowId,
    academicYear: '2026-27',
    name: 'Sem 6',
    status: 'active',
    isActive: true,
  })
  semesterId = semester._id.toString()

  const subject = await AcademicSubject.create({
    userId: user._id,
    lifeFlowId,
    semesterId: semester._id,
    name: 'Operating System',
    code: 'PETS65',
    facultyName: 'Dr. Rao',
  })
  subjectId = subject._id.toString()

  // 2026-12-22 is a Tuesday (dayOfWeek = 2)
  const [entry1, entry2] = await AcademicTimetableEntry.create([
    {
      userId: user._id,
      lifeFlowId,
      semesterId: semester._id,
      subjectId: subject._id,
      subjectCode: 'PETS65',
      subjectName: 'Operating System',
      facultyName: 'Dr. Rao',
      roomNumber: '9W056',
      dayOfWeek: 2,
      dayName: 'Tuesday',
      startTime: '10:00',
      endTime: '10:50',
      classType: 'L',
    },
    {
      userId: user._id,
      lifeFlowId,
      semesterId: semester._id,
      subjectId: subject._id,
      subjectCode: 'PECS30',
      subjectName: 'Programming',
      facultyName: 'Prof. Mehta',
      roomNumber: '9W057',
      dayOfWeek: 2,
      dayName: 'Tuesday',
      startTime: '11:00',
      endTime: '11:50',
      classType: 'L',
    },
  ])
  entry1Id = entry1._id.toString()
  entry2Id = entry2._id.toString()

  await AttendanceSession.create({
    userId: user._id,
    lifeFlowId,
    subjectId: subject._id,
    semesterId: semester._id,
    timetableEntryId: entry1._id,
    date: '2026-12-22',
    startTime: '10:00',
    endTime: '10:50',
    sessionLabel: '10:00-10:50 (L)',
    status: 'present',
    source: 'manual',
  })

  const prompt = await AttendancePrompt.create({
    userId: user._id,
    lifeFlowId,
    subjectId: subject._id,
    semesterId: semester._id,
    timetableEntryId: entry2._id,
    uniqueSessionKey: `${user._id.toString()}:2026-12-22:${entry2._id.toString()}`,
    subjectCode: 'PECS30',
    subjectName: 'Programming',
    date: '2026-12-22',
    startTime: '11:00',
    endTime: '11:50',
    classType: 'L',
    scheduledNotifyAt: new Date('2026-12-22T06:30:00Z'),
    status: 'pending',
  })
  promptId = prompt._id.toString()

  mockRequireAuth.mockResolvedValue({ userId, lifeFlowId })
})

describe('Daily Attendance Confirmation — 6:30 PM IST Closing & Summary', () => {
  it('computes daily summary accurately without auto-marking pending classes as present', () => {
    const summary = computeDailyAttendanceSummary([
      { status: 'present' },
      { status: 'absent' },
      { status: 'excused' },
      { status: 'cancelled' },
      { status: 'holiday' },
      { status: 'pending' },
    ])

    expect(summary).toEqual({
      totalCount: 6,
      presentCount: 1,
      absentCount: 1,
      excusedCount: 1,
      cancelledCount: 1,
      holidayCount: 1,
      pendingCount: 1,
      confirmedCount: 5,
      confirmationPct: 83,
    })
  })

  it('remains open before 6:30 PM IST (5:00 PM IST = 11:30 UTC) and returns remaining time and summary', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-22T11:30:00Z'))

    const res = await getPromptsRoute()
    expect(res.status).toBe(200)
    const body = await res.json()

    expect(body.date).toBe('2026-12-22')
    expect(body.deadlinePassed).toBe(false)
    expect(body.remainingMs).toBe(90 * 60_000)
    expect(body.todaysClasses).toHaveLength(2)
    expect(body.todaysClasses[0].status).toBe('present')
    expect(body.todaysClasses[1].status).toBe('pending')
    expect(body.summary).toEqual({
      totalCount: 2,
      presentCount: 1,
      absentCount: 0,
      excusedCount: 0,
      cancelledCount: 0,
      holidayCount: 0,
      pendingCount: 1,
      confirmedCount: 1,
      confirmationPct: 50,
    })
  })

  it('automatically closes at 6:30 PM IST (13:00 UTC) and blocks attendance mutations afterwards', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-22T13:01:00Z'))

    const getRes = await getPromptsRoute()
    expect(getRes.status).toBe(200)
    const getBody = await getRes.json()
    expect(getBody.deadlinePassed).toBe(true)
    expect(getBody.remainingMs).toBe(0)
    expect(getBody.pendingPrompts).toEqual([])
    expect(getBody.todaysClasses[1].status).toBe('pending')

    const promptPostReq = new NextRequest('http://localhost/api/academic/attendance/prompts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ promptId, action: 'present' }),
    })
    const promptPostRes = await postPromptsRoute(promptPostReq)
    expect(promptPostRes.status).toBe(403)
    const promptPostBody = await promptPostRes.json()
    expect(promptPostBody.code).toBe('ATTENDANCE_DEADLINE_PASSED')
    expect(promptPostBody.deadlinePassed).toBe(true)

    const attPostReq = new NextRequest('http://localhost/api/academic/attendance', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        subjectId,
        semesterId,
        timetableEntryId: entry2Id,
        date: '2026-12-22',
        sessionLabel: '11:00-11:50 (L)',
        status: 'present',
      }),
    })
    const attPostRes = await postAttendanceRoute(attPostReq)
    expect(attPostRes.status).toBe(403)
    const attPostBody = await attPostRes.json()
    expect(attPostBody.code).toBe('ATTENDANCE_DEADLINE_PASSED')
    expect(entry1Id).toBeTruthy()
  })
})
