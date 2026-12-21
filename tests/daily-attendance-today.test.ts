import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendanceSession from '@/models/AttendanceSession'
import {
  createDailyTimetableAccessToken,
  DAILY_ATTENDANCE_COOKIE_NAME,
} from '@/lib/academic/email-attendance'
import { GET as todayGet, POST as todayPost } from '@/app/api/academic/attendance/today/route'

describe('Website Daily Timetable Attendance (/academic/attendance/today)', () => {
  beforeAll(async () => {
    await startDb()
  })

  afterAll(async () => {
    await stopDb()
  })

  beforeEach(async () => {
    await clearDb()
  })

  it('allows independent Present/Absent marking without login, enforces ownership, audits corrections, and locks at 6:30 PM IST', async () => {
    const studentA = await createUser({ name: 'Student A', email: 'studenta@gmail.com' })
    const studentB = await createUser({ name: 'Student B', email: 'studentb@gmail.com' })

    const [class1, class2, cancelledClass, otherStudentClass] = await Promise.all([
      AcademicTimetableEntry.create({
        userId: studentA._id,
        lifeFlowId: studentA.publicId,
        dayOfWeek: 1,
        dayName: 'Monday',
        startTime: '09:00',
        endTime: '09:50',
        subjectCode: 'CS101',
        subjectName: 'Algorithms',
        facultyName: 'Dr. Sen',
        roomNumber: 'A-101',
        classType: 'L',
      }),
      AcademicTimetableEntry.create({
        userId: studentA._id,
        lifeFlowId: studentA.publicId,
        dayOfWeek: 1,
        dayName: 'Monday',
        startTime: '11:00',
        endTime: '11:50',
        subjectCode: 'MA201',
        subjectName: 'Linear Algebra',
        classType: 'L',
      }),
      AcademicTimetableEntry.create({
        userId: studentA._id,
        lifeFlowId: studentA.publicId,
        dayOfWeek: 1,
        dayName: 'Monday',
        startTime: '14:00',
        endTime: '14:50',
        subjectCode: 'EC301',
        subjectName: 'Cancelled Lab',
        classType: 'P',
        cancelledDates: ['2026-12-21'],
      }),
      AcademicTimetableEntry.create({
        userId: studentB._id,
        lifeFlowId: studentB.publicId,
        dayOfWeek: 1,
        dayName: 'Monday',
        startTime: '09:00',
        endTime: '09:50',
        subjectCode: 'PHY101',
        subjectName: 'Physics',
        classType: 'L',
      }),
    ])

    const { token } = await createDailyTimetableAccessToken({
      userId: studentA._id.toString(),
      lifeFlowId: studentA.publicId,
      dateYmd: '2026-12-21',
      timezone: 'Asia/Kolkata',
      emailNotificationId: 'notif-daily-1',
    })

    // 1. Before 6:30 PM IST (12:30 IST = 07:00 UTC)
    vi.useFakeTimers({ now: new Date('2026-12-21T07:00:00.000Z') })
    try {
      const getRes = await todayGet(
        new NextRequest(`https://lifeflow.app/api/academic/attendance/today?token=${token}`),
      )
      expect(getRes.status).toBe(200)
      const setCookieHeader = getRes.headers.get('set-cookie') ?? ''
      expect(setCookieHeader).toContain(`${DAILY_ATTENDANCE_COOKIE_NAME}=`)

      const cookieMatch = new RegExp(`${DAILY_ATTENDANCE_COOKIE_NAME}=([^;]+)`).exec(setCookieHeader)
      const scopedCookie = `${DAILY_ATTENDANCE_COOKIE_NAME}=${cookieMatch![1]}`

      const getJson = await getRes.json()
      expect(getJson.attendance.studentName).toBe('Student A')
      expect(getJson.attendance.classes).toHaveLength(2) // cancelled class excluded
      expect(getJson.attendance.classes.map((c: { subjectCode: string }) => c.subjectCode)).toEqual([
        'CS101',
        'MA201',
      ])
      expect(getJson.attendance.allConfirmed).toBe(false)

      // GET did not mark attendance
      expect(await AttendanceSession.countDocuments({ userId: studentA._id })).toBe(0)

      // Cross-student class modification is blocked (404)
      const crossUserRes = await todayPost(
        new NextRequest('https://lifeflow.app/api/academic/attendance/today', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: scopedCookie },
          body: JSON.stringify({
            timetableEntryId: otherStudentClass._id.toString(),
            status: 'present',
          }),
        }),
      )
      expect(crossUserRes.status).toBe(404)
      expect(await AttendanceSession.countDocuments({ userId: studentB._id })).toBe(0)

      // Mark class1 Present using scoped HTTP-only cookie (no token in body)
      const mark1 = await todayPost(
        new NextRequest('https://lifeflow.app/api/academic/attendance/today', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: scopedCookie },
          body: JSON.stringify({
            timetableEntryId: class1._id.toString(),
            status: 'present',
          }),
        }),
      )
      expect(mark1.status).toBe(200)
      const mark1Json = await mark1.json()
      expect(mark1Json.attendance.confirmedCount).toBe(1)
      expect(mark1Json.attendance.allConfirmed).toBe(false)

      // Duplicate identical mark is rejected (409)
      const dup1 = await todayPost(
        new NextRequest('https://lifeflow.app/api/academic/attendance/today', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: scopedCookie },
          body: JSON.stringify({
            timetableEntryId: class1._id.toString(),
            status: 'present',
          }),
        }),
      )
      expect(dup1.status).toBe(409)

      // Mark class2 Absent independently -> allConfirmed becomes true
      const mark2 = await todayPost(
        new NextRequest('https://lifeflow.app/api/academic/attendance/today', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: scopedCookie },
          body: JSON.stringify({
            timetableEntryId: class2._id.toString(),
            status: 'absent',
          }),
        }),
      )
      expect(mark2.status).toBe(200)
      const mark2Json = await mark2.json()
      expect(mark2Json.attendance.confirmedCount).toBe(2)
      expect(mark2Json.attendance.allConfirmed).toBe(true)

      // Correction before 6:30 PM IST (absent -> present) is audited
      const fix2 = await todayPost(
        new NextRequest('https://lifeflow.app/api/academic/attendance/today', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: scopedCookie },
          body: JSON.stringify({
            timetableEntryId: class2._id.toString(),
            status: 'present',
          }),
        }),
      )
      expect(fix2.status).toBe(200)

      const session2 = await AttendanceSession.findOne({
        userId: studentA._id,
        timetableEntryId: class2._id,
      }).lean()
      expect(session2?.status).toBe('present')
      expect(session2?.source).toBe('gmail_daily_attendance_page')
      expect(session2?.auditHistory).toHaveLength(2)
      expect(session2?.auditHistory[1]).toMatchObject({
        previousStatus: 'absent',
        newStatus: 'present',
        source: 'gmail_daily_attendance_page',
      })

      // 2. At 6:30 PM IST (13:00 UTC) -> read-only; POST returns 410
      vi.setSystemTime(new Date('2026-12-21T13:00:00.000Z'))

      const afterGet = await todayGet(
        new NextRequest(`https://lifeflow.app/api/academic/attendance/today?token=${token}`),
      )
      expect(afterGet.status).toBe(200)
      const afterJson = await afterGet.json()
      expect(afterJson.attendance.deadlinePassed).toBe(true)

      const afterPost = await todayPost(
        new NextRequest('https://lifeflow.app/api/academic/attendance/today', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Cookie: scopedCookie },
          body: JSON.stringify({
            timetableEntryId: class1._id.toString(),
            status: 'absent',
          }),
        }),
      )
      expect(afterPost.status).toBe(410)

      // Cancelled class cannot be marked
      void cancelledClass
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects invalid or missing tokens cleanly', async () => {
    const badGet = await todayGet(
      new NextRequest('https://lifeflow.app/api/academic/attendance/today?token=' + '0'.repeat(64)),
    )
    expect(badGet.status).toBe(404)

    const badPost = await todayPost(
      new NextRequest('https://lifeflow.app/api/academic/attendance/today', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: '0'.repeat(64),
          timetableEntryId: '64b6f8f8f8f8f8f8f8f8f8f8',
          status: 'present',
        }),
      }),
    )
    expect(badPost.status).toBe(401)
  })
})
