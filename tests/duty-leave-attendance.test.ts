import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import * as dbModule from '@/lib/db'
import User from '@/models/User'
import AcademicInstitution from '@/models/AcademicInstitution'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AttendanceSession from '@/models/AttendanceSession'
import { calculateAttendanceSummary, type AttendanceRecordLike } from '@/lib/academic/engine'

let currentAuthUser: { userId: string; lifeFlowId: string; name: string; email: string } | null = null

vi.mock('server-only', () => ({}))

vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentAuthUser) throw new Error('Unauthorized')
      return {
        ...currentAuthUser,
        isLoggedIn: true,
      }
    }),
  }
})

vi.mock('@/lib/academic/verification', () => ({
  requireVerifiedAcademicProfile: vi.fn(async () => null),
}))

describe('Academic Hub Duty Leave (DL)', () => {
  let mongod: MongoMemoryServer | null = null
  const origMongoUri = process.env.MONGODB_URI

  beforeAll(async () => {
    await dbModule.invalidateDBCache()
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect()
    }
    mongod = await MongoMemoryServer.create({ instance: { launchTimeout: 30_000 } })
    process.env.MONGODB_URI = mongod.getUri()
    await dbModule.connectDB()
  }, 30_000)

  afterAll(async () => {
    await dbModule.invalidateDBCache()
    await dbModule.closeDB().catch(() => {})
    if (mongod) await mongod.stop().catch(() => {})
    if (origMongoUri === undefined) delete process.env.MONGODB_URI
    else process.env.MONGODB_URI = origMongoUri
  })

  beforeEach(async () => {
    currentAuthUser = null
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        User.deleteMany({}),
        AcademicInstitution.deleteMany({}),
        AcademicSemester.deleteMany({}),
        AcademicSubject.deleteMany({}),
        AttendanceSession.deleteMany({}),
      ])
    }
  })

  it('credits only approved DL, keeps physical Present separate, and excludes cancelled/holiday', () => {
    const subId = 'sub_dl_calc'
    const records: AttendanceRecordLike[] = [
      { subjectId: subId, date: '2026-12-01', status: 'present' },
      { subjectId: subId, date: '2026-12-02', status: 'present' },
      { subjectId: subId, date: '2026-12-03', status: 'absent' },
      { subjectId: subId, date: '2026-12-04', status: 'duty_leave', dutyLeaveStatus: 'approved' },
      { subjectId: subId, date: '2026-12-05', status: 'duty_leave', dutyLeaveStatus: 'pending' },
      { subjectId: subId, date: '2026-12-06', status: 'duty_leave', dutyLeaveStatus: 'rejected' },
      { subjectId: subId, date: '2026-12-07', status: 'cancelled' },
      { subjectId: subId, date: '2026-12-08', status: 'holiday' },
    ]

    const summary = calculateAttendanceSummary(subId, records, {
      targetPercentage: 75,
      countExcusedAsPresent: false,
    })

    // Conducted = 2 present + 1 absent + 3 DL (approved + pending + rejected) = 6
    // Credited = 2 present + 1 approved DL = 3 -> 50%
    expect(summary.physicallyAttendedCount).toBe(2)
    expect(summary.attendedCount).toBe(2)
    expect(summary.dutyLeaveCount).toBe(3)
    expect(summary.dutyLeaveApprovedCount).toBe(1)
    expect(summary.dutyLeavePendingCount).toBe(1)
    expect(summary.dutyLeaveRejectedCount).toBe(1)
    expect(summary.absentCount).toBe(1)
    expect(summary.cancelledCount).toBe(1)
    expect(summary.holidayCount).toBe(1)
    expect(summary.creditedCount).toBe(3)
    expect(summary.totalCountedClasses).toBe(6)
    expect(summary.percentage).toBe(50)
  })

  it('records DL, prevents duplicates, preserves existing Absent records, and credits only when Approved', async () => {
    const user = await User.create({
      name: 'DL Student',
      email: 'dl-student@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
      acceptedTermsVersion: '2.0.0',
      acceptedPrivacyVersion: '2.0.0',
    })
    currentAuthUser = {
      userId: String(user._id),
      lifeFlowId: user.publicId || 'LF-DLTEST01',
      name: user.name,
      email: user.email,
    }

    const inst = await AcademicInstitution.create({
      userId: user._id,
      lifeFlowId: currentAuthUser.lifeFlowId,
      name: 'Test University',
      isCurrent: true,
      attendanceTargetPercent: 75,
      countExcusedAsPresent: false,
    })
    const semester = await AcademicSemester.create({
      userId: user._id,
      lifeFlowId: currentAuthUser.lifeFlowId,
      institutionId: inst._id,
      name: 'Sem 1',
      academicYear: '2026-2027',
      isActive: true,
    })
    const subject = await AcademicSubject.create({
      userId: user._id,
      lifeFlowId: currentAuthUser.lifeFlowId,
      semesterId: semester._id,
      code: 'CS301',
      name: 'Algorithms',
    })

    // Seed 1 Present and 1 Absent record that must remain untouched
    await AttendanceSession.create({
      userId: user._id,
      lifeFlowId: currentAuthUser.lifeFlowId,
      subjectId: subject._id,
      semesterId: semester._id,
      date: '2026-12-10',
      sessionLabel: 'Session 1',
      status: 'present',
    })
    await AttendanceSession.create({
      userId: user._id,
      lifeFlowId: currentAuthUser.lifeFlowId,
      subjectId: subject._id,
      semesterId: semester._id,
      date: '2026-12-11',
      sessionLabel: 'Session 1',
      status: 'absent',
    })

    const { GET, POST, PATCH } = await import('@/app/api/academic/attendance/route')

    // Create Pending DL
    const postRes = await POST(
      new NextRequest('http://localhost/api/academic/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectId: String(subject._id),
          semesterId: String(semester._id),
          date: '2026-12-12',
          sessionLabel: 'Session 1',
          status: 'duty_leave',
          dutyLeaveStatus: 'pending',
          dutyLeaveReason: 'National Robotics Hackathon',
          dutyLeaveDocumentName: 'Hackathon_Letter.pdf',
        }),
      }),
    )
    expect(postRes.status).toBe(201)
    const createdJson = await postRes.json()
    expect(createdJson.record.status).toBe('duty_leave')
    expect(createdJson.record.dutyLeaveStatus).toBe('pending')
    expect(createdJson.record.dutyLeaveReason).toBe('National Robotics Hackathon')
    expect(createdJson.record.dutyLeaveDocumentName).toBe('Hackathon_Letter.pdf')

    // Duplicate DL entry on same subject/date/sessionLabel must be rejected (409)
    const dupRes = await POST(
      new NextRequest('http://localhost/api/academic/attendance', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subjectId: String(subject._id),
          semesterId: String(semester._id),
          date: '2026-12-12',
          sessionLabel: 'Session 1',
          status: 'duty_leave',
          dutyLeaveReason: 'Duplicate attempt',
        }),
      }),
    )
    expect(dupRes.status).toBe(409)

    // Pending DL does not increase attendance credit: 1 present / 3 conducted = 33.33%
    const getPending = await GET(new NextRequest(`http://localhost/api/academic/attendance?subjectId=${subject._id}`))
    const pendingData = await getPending.json()
    expect(pendingData.summaries[0].physicallyAttendedCount).toBe(1)
    expect(pendingData.summaries[0].absentCount).toBe(1)
    expect(pendingData.summaries[0].dutyLeavePendingCount).toBe(1)
    expect(pendingData.summaries[0].creditedCount).toBe(1)
    expect(pendingData.summaries[0].totalCountedClasses).toBe(3)
    expect(pendingData.summaries[0].percentage).toBe(33.33)

    // Approve DL -> credited becomes 2 / 3 = 66.67%, existing Absent preserved
    const patchRes = await PATCH(
      new NextRequest('http://localhost/api/academic/attendance', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: createdJson.record._id,
          data: { dutyLeaveStatus: 'approved' },
        }),
      }),
    )
    expect(patchRes.status).toBe(200)

    const getApproved = await GET(new NextRequest(`http://localhost/api/academic/attendance?subjectId=${subject._id}`))
    const approvedData = await getApproved.json()
    expect(approvedData.summaries[0].physicallyAttendedCount).toBe(1)
    expect(approvedData.summaries[0].absentCount).toBe(1)
    expect(approvedData.summaries[0].dutyLeaveApprovedCount).toBe(1)
    expect(approvedData.summaries[0].creditedCount).toBe(2)
    expect(approvedData.summaries[0].totalCountedClasses).toBe(3)
    expect(approvedData.summaries[0].percentage).toBe(66.67)
  })
})
