import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import User from '@/models/User'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendanceSession from '@/models/AttendanceSession'
import { createTimetableEntryWithCalendar } from '@/lib/academic/timetable-server'
import { detectTimetableConflicts } from '@/lib/academic/timetable'
import { sendMorningTimetableEmailForUser, type MorningEmailSendPayload } from '@/lib/academic/morning-email'
import {
  confirmAttendanceEmailToken,
  inspectAttendanceEmailToken,
} from '@/lib/academic/email-attendance'
import { calculateAttendanceSummary, type AttendanceRecordLike } from '@/lib/academic/engine'

let mongoServer: MongoMemoryServer | null = null

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create()
  await mongoose.connect(mongoServer.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  if (mongoServer) await mongoServer.stop()
})

describe('LifeFlow — Academic Timetable & Secure Email Attendance', () => {
  it('supports manual timetable creation, overlap detection, morning email delivery, scanner-safe confirm, reuse/deadline blocks, and Attendance Tracker sync', async () => {
    const user = await User.create({
      publicId: 'LF-ACAD1',
      name: 'Academic Student',
      email: 'student@example.com',
      passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
      emailVerified: true,
      timezone: 'Asia/Kolkata',
      notificationPreferences: { email: true, academic: true },
    })
    const userId = user._id.toString()

    // Use a fixed Monday morning in IST: 2026-12-21 08:00 IST = 2026-12-21T02:30:00Z
    const morningNow = new Date('2026-12-21T02:30:00.000Z')

    // Student with no classes on Monday -> morning email is skipped (no empty email)
    const sentEmails: MorningEmailSendPayload[] = []
    const mockSender = vi.fn(async (p: MorningEmailSendPayload) => {
      sentEmails.push(p)
      return { ok: true }
    })

    const emptyRes = await sendMorningTimetableEmailForUser({
      userId,
      now: morningNow,
      emailSender: mockSender,
    })
    expect(emptyRes.sent).toBe(false)
    expect(emptyRes.reason).toBe('no_classes_today')
    expect(sentEmails).toHaveLength(0)

    // Invalid time range rejected
    await expect(
      createTimetableEntryWithCalendar({
        userId,
        lifeFlowId: user.publicId,
        dayOfWeek: 1,
        startTime: '11:00',
        endTime: '10:00',
        subjectCode: 'CS101',
      }),
    ).rejects.toThrow(/Start time must be before end time/)

    // Create two Monday classes (including faculty, room, color) and verify overlap detection
    const c1 = await createTimetableEntryWithCalendar({
      userId,
      lifeFlowId: user.publicId,
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '10:00',
      subjectCode: 'CS201',
      subjectName: 'Data Structures',
      facultyName: 'Dr. Rao',
      roomNumber: 'B-204',
      color: '#4f46e5',
    })
    expect(c1.created).toBe(true)

    const c2 = await createTimetableEntryWithCalendar({
      userId,
      lifeFlowId: user.publicId,
      dayOfWeek: 1,
      startTime: '09:30',
      endTime: '10:30',
      subjectCode: 'MA201',
      subjectName: 'Linear Algebra',
      roomNumber: 'A-101',
    })
    expect(c2.created).toBe(true)

    const allEntries = await AcademicTimetableEntry.find({ userId }).lean()
    const conflicts = detectTimetableConflicts(
      allEntries.map((e) => ({
        id: e._id.toString(),
        dayOfWeek: e.dayOfWeek,
        dayName: e.dayName,
        startTime: e.startTime,
        endTime: e.endTime,
        subjectCode: e.subjectCode,
        subjectName: e.subjectName,
        roomNumber: e.roomNumber,
        classType: e.classType,
      })),
    )
    expect(conflicts.overlaps).toHaveLength(1)

    // Send morning email -> 1 email containing both classes and Present/Absent links
    const sendRes = await sendMorningTimetableEmailForUser({
      userId,
      now: morningNow,
      emailSender: mockSender,
    })
    expect(sendRes.sent).toBe(true)
    expect(sendRes.classCount).toBe(2)
    expect(sentEmails).toHaveLength(1)
    expect(sentEmails[0].subject).toBe('Good Morning! Your LifeFlow Class Timetable for Today')
    expect(sentEmails[0].html).toContain('Data Structures')
    expect(sentEmails[0].html).toContain('Dr. Rao')
    expect(sentEmails[0].html).toContain('✓ Present')
    expect(sentEmails[0].html).toContain('✕ Absent')

    // Duplicate send on the same day is prevented
    const secondSend = await sendMorningTimetableEmailForUser({
      userId,
      now: morningNow,
      emailSender: mockSender,
    })
    expect(secondSend.sent).toBe(false)
    expect(secondSend.reason).toBe('already_sent_today')
    expect(sentEmails).toHaveLength(1)

    // Extract tokens from email HTML
    const tokenMatches = Array.from(sentEmails[0].html.matchAll(/confirm\?token=([a-f0-9]+)/g)).map(
      (m) => m[1],
    )
    expect(tokenMatches.length).toBeGreaterThanOrEqual(4)
    const firstPresentToken = tokenMatches[0]
    const secondAbsentToken = tokenMatches[3]

    // 1) Scanner-safe GET inspection does NOT mark attendance, returns dailyTimetable
    const inspected = await inspectAttendanceEmailToken(firstPresentToken, morningNow)
    expect(inspected.valid).toBe(true)
    if (inspected.valid) {
      expect(inspected.subjectCode).toBe('CS201')
      expect(inspected.alreadyUsed).toBe(false)
      expect(inspected.deadlinePassed).toBe(false)
      expect(inspected.permittedAction).toBe('present')
      expect(inspected.dailyTimetable).toHaveLength(2)
      expect(inspected.dailyTimetable[0].status).toBe('not_marked')
    }
    expect(await AttendanceSession.countDocuments({ userId })).toBe(0)

    // 2) Attempting wrong action for bound token is rejected
    const wrongAction = await confirmAttendanceEmailToken({
      rawToken: firstPresentToken,
      chosenStatus: 'absent',
      now: morningNow,
    })
    expect(wrongAction.ok).toBe(false)
    if (!wrongAction.ok) expect(wrongAction.statusCode).toBe(403)

    // 3) Confirming Present before 5:30 PM updates AttendanceSession with source='email'
    const confirmed = await confirmAttendanceEmailToken({
      rawToken: firstPresentToken,
      chosenStatus: 'present',
      ip: '127.0.0.1',
      userAgent: 'Vitest',
      now: morningNow,
    })
    expect(confirmed.ok).toBe(true)

    const sessions = await AttendanceSession.find({ userId }).lean()
    expect(sessions).toHaveLength(1)
    expect(sessions[0].source).toBe('gmail_email_action')
    expect(sessions[0].status).toBe('present')
    expect(sessions[0].auditHistory).toHaveLength(1)

    const summary = calculateAttendanceSummary(
      sessions[0].subjectId.toString(),
      sessions.map((s) => ({
        _id: s._id.toString(),
        subjectId: s.subjectId.toString(),
        date: s.date,
        status: s.status,
      })) as AttendanceRecordLike[],
      { targetPercentage: 75, countExcusedAsPresent: false },
    )
    expect(summary.attendedCount).toBe(1)
    expect(summary.percentage).toBe(100)

    // 4) Reusing the same token without correction is rejected with 409
    const reused = await confirmAttendanceEmailToken({
      rawToken: firstPresentToken,
      chosenStatus: 'present',
      now: morningNow,
    })
    expect(reused.ok).toBe(false)
    if (!reused.ok) expect(reused.statusCode).toBe(409)

    // 4b) Correction before 6:30 PM IST (18:29 IST = 12:59Z) updates AttendanceSession + auditHistory
    const before630 = new Date('2026-12-21T12:59:00.000Z')
    const corrected = await confirmAttendanceEmailToken({
      rawToken: firstPresentToken,
      chosenStatus: 'absent',
      allowCorrection: true,
      now: before630,
    })
    expect(corrected.ok).toBe(true)
    const afterCorrection = await AttendanceSession.findOne({ userId }).lean()
    expect(afterCorrection?.status).toBe('absent')
    expect(afterCorrection?.auditHistory.length).toBeGreaterThanOrEqual(2)

    // 5) Submission at/after 6:30 PM IST (2026-12-21 18:30 IST = 2026-12-21T13:00:00Z) is rejected with 410
    const atDeadline = new Date('2026-12-21T13:00:00.000Z')
    const lateRes = await confirmAttendanceEmailToken({
      rawToken: secondAbsentToken,
      chosenStatus: 'absent',
      now: atDeadline,
    })
    expect(lateRes.ok).toBe(false)
    if (!lateRes.ok) {
      expect(lateRes.statusCode).toBe(410)
      expect(lateRes.error).toContain('6:30 PM')
    }

    // 6) Configurable admin deadline (7:00 PM) allows the 18:30 submission
    const customDeadlineRes = await confirmAttendanceEmailToken({
      rawToken: secondAbsentToken,
      chosenStatus: 'absent',
      now: atDeadline,
      overrideConfig: { hour: 19, minute: 0, label: '7:00 PM' },
    })
    expect(customDeadlineRes.ok).toBe(true)
    expect(await AttendanceSession.countDocuments({ userId })).toBe(2)
  })
})
