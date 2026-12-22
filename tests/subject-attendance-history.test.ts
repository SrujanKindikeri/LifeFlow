import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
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
import AttendanceSession from '@/models/AttendanceSession'
import { GET as getAttendanceRoute } from '@/app/api/academic/attendance/route'

let mongod: MongoMemoryServer
let userAId: string
let userBId: string
let semesterId: string
let subjectAId: string
let emptySubjectId: string

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  vi.clearAllMocks()
  await Promise.all([
    User.deleteMany({}),
    AcademicInstitution.deleteMany({}),
    AcademicSemester.deleteMany({}),
    AcademicSubject.deleteMany({}),
    AttendanceSession.deleteMany({}),
  ])

  const userA = await User.create({
    publicId: 'LF-STU-ATT-01',
    name: 'Student A',
    email: 'stua@lifeflow.local',
    passwordHash: 'hashed',
    role: 'user',
    accountStatus: 'active',
  })
  const userB = await User.create({
    publicId: 'LF-STU-ATT-02',
    name: 'Student B',
    email: 'stub@lifeflow.local',
    passwordHash: 'hashed',
    role: 'user',
    accountStatus: 'active',
  })
  userAId = userA._id.toString()
  userBId = userB._id.toString()

  await AcademicInstitution.create({
    userId: userA._id,
    lifeFlowId: userA.publicId,
    name: 'Test University',
    isCurrent: true,
    attendanceTargetPercent: 75,
    countExcusedAsPresent: false,
  })

  const semester = await AcademicSemester.create({
    userId: userA._id,
    lifeFlowId: userA.publicId,
    academicYear: '2026-27',
    name: 'Semester 5',
    status: 'active',
    isActive: true,
  })
  semesterId = semester._id.toString()

  const subjectA = await AcademicSubject.create({
    userId: userA._id,
    lifeFlowId: userA.publicId,
    semesterId: semester._id,
    name: 'Operating System',
    code: 'PETS65',
    facultyName: 'Dr. Rao',
  })
  subjectAId = subjectA._id.toString()

  const emptySub = await AcademicSubject.create({
    userId: userA._id,
    lifeFlowId: userA.publicId,
    semesterId: semester._id,
    name: 'Company Prep Classes',
    code: 'PEPS30',
  })
  emptySubjectId = emptySub._id.toString()

  await AttendanceSession.create([
    {
      userId: userA._id,
      lifeFlowId: userA.publicId,
      subjectId: subjectA._id,
      semesterId: semester._id,
      date: '2026-12-20',
      startTime: '14:20',
      endTime: '15:10',
      sessionLabel: 'Lecture 1',
      status: 'present',
      source: 'manual',
    },
    {
      userId: userA._id,
      lifeFlowId: userA.publicId,
      subjectId: subjectA._id,
      semesterId: semester._id,
      date: '2026-12-19',
      startTime: '14:20',
      endTime: '15:10',
      sessionLabel: 'Lecture 2',
      status: 'absent',
      source: 'manual',
    },
    {
      userId: userA._id,
      lifeFlowId: userA.publicId,
      subjectId: subjectA._id,
      semesterId: semester._id,
      date: '2026-12-18',
      startTime: '14:20',
      endTime: '15:10',
      sessionLabel: 'Lecture 3',
      status: 'excused',
      source: 'manual',
    },
    {
      userId: userA._id,
      lifeFlowId: userA.publicId,
      subjectId: subjectA._id,
      semesterId: semester._id,
      date: '2026-12-17',
      startTime: '14:20',
      endTime: '15:10',
      sessionLabel: 'Lecture 4',
      status: 'cancelled',
      source: 'manual',
    },
  ])

  mockRequireAuth.mockResolvedValue({ userId: userAId, lifeFlowId: userA.publicId })
})

describe('Academic Hub Subject-wise Attendance History API', () => {
  it('returns subject attendance history sorted newest first and excludes cancelled/excused from denominator per policy', async () => {
    const req = new NextRequest(
      `http://localhost/api/academic/attendance?subjectId=${subjectAId}&semesterId=${semesterId}`,
    )
    const res = await getAttendanceRoute(req)
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.records).toHaveLength(4)
    expect(body.records.map((r: { date: string }) => r.date)).toEqual([
      '2026-12-20',
      '2026-12-19',
      '2026-12-18',
      '2026-12-17',
    ])

    const subSummary = body.summaries.find((s: { subjectId: string }) => s.subjectId === subjectAId)
    expect(subSummary).toBeDefined()
    expect(subSummary.attendedCount).toBe(1)
    expect(subSummary.absentCount).toBe(1)
    expect(subSummary.excusedCount).toBe(1)
    expect(subSummary.cancelledCount).toBe(1)
    expect(subSummary.totalCountedClasses).toBe(2)
    expect(subSummary.percentage).toBe(50)
  })

  it('filters records by status and date range without distorting the subject summary', async () => {
    const req = new NextRequest(
      `http://localhost/api/academic/attendance?subjectId=${subjectAId}&semesterId=${semesterId}&status=present&from=2026-12-19&to=2026-12-21`,
    )
    const res = await getAttendanceRoute(req)
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.records).toHaveLength(1)
    expect(body.records[0].status).toBe('present')
    expect(body.records[0].date).toBe('2026-12-20')

    const subSummary = body.summaries.find((s: { subjectId: string }) => s.subjectId === subjectAId)
    expect(subSummary.totalCountedClasses).toBe(2)
    expect(subSummary.percentage).toBe(50)
  })

  it('handles subjects with no attendance records gracefully', async () => {
    const req = new NextRequest(
      `http://localhost/api/academic/attendance?subjectId=${emptySubjectId}&semesterId=${semesterId}`,
    )
    const res = await getAttendanceRoute(req)
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.records).toEqual([])
    const emptySummary = body.summaries.find((s: { subjectId: string }) => s.subjectId === emptySubjectId)
    expect(emptySummary.totalCountedClasses).toBe(0)
    expect(emptySummary.percentage).toBe(100)
  })

  it('isolates attendance records per authenticated student', async () => {
    mockRequireAuth.mockResolvedValueOnce({ userId: userBId, lifeFlowId: 'LF-STU-ATT-02' })
    const req = new NextRequest(
      `http://localhost/api/academic/attendance?subjectId=${subjectAId}&semesterId=${semesterId}`,
    )
    const res = await getAttendanceRoute(req)
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.records).toEqual([])
  })
})
