import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendanceSession from '@/models/AttendanceSession'
import NotificationLog from '@/models/NotificationLog'
import { buildOneHourTimetableReminderEmail } from '@/lib/academic/morning-email'

const sentPayloads: Array<{ to: string; subject: string; html?: string; text?: string }> = []

vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn(async () => ({
    send: vi.fn(async (msg: { to: string; subject: string; html?: string; text?: string }) => {
      sentPayloads.push(msg)
      return { ok: true, messageId: `<msg-${sentPayloads.length}@gmail.com>` }
    }),
  })),
}))

import { processUpcomingClassReminders } from '@/lib/notificationScheduler'
import { GET as emailActionGet, POST as emailActionPost } from '@/app/api/academic/attendance/email-action/route'

describe('Gmail 60-Minute Timetable Reminder & Email Attendance Confirmation', () => {
  beforeAll(async () => {
    await startDb()
  })

  afterAll(async () => {
    await stopDb()
  })

  beforeEach(async () => {
    sentPayloads.length = 0
    await clearDb()
  })

  it('renders clean Gmail HTML with exact subject, class details, and Present/Absent buttons', () => {
    const email = buildOneHourTimetableReminderEmail({
      studentName: 'Aarav',
      subjectCode: 'PEPS30',
      subjectName: 'Soft Skills',
      facultyName: 'Dr. Rao',
      roomNumber: '38-914',
      dateYmd: '2026-12-21',
      startTime: '13:30',
      endTime: '14:20',
      minsUntil: 60,
      deadlineLabel: '6:30 PM',
      presentUrl: 'https://lifeflow.app/academic/attendance/confirm?token=present123',
      absentUrl: 'https://lifeflow.app/academic/attendance/confirm?token=absent123',
    })

    expect(email.subject).toBe('LifeFlow | Attendance Reminder — Soft Skills')
    expect(email.html).toContain('Aarav')
    expect(email.html).toContain('Soft Skills (PEPS30)')
    expect(email.html).toContain('Dr. Rao')
    expect(email.html).toContain('38-914')
    expect(email.html).toContain('13:30 – 14:20')
    expect(email.html).toContain('Starts in 1 hour')
    expect(email.html).toContain('https://lifeflow.app/academic/attendance/confirm?token=present123')
    expect(email.html).toContain('https://lifeflow.app/academic/attendance/confirm?token=absent123')
  })

  it('sends reminder 60m before class in IST, prevents duplicates, skips cancelled classes, and confirms via POST only', async () => {
    const user = await createUser({
      name: 'IST Student',
      email: 'ist.student@gmail.com',
    })
    user.timezone = 'Asia/Kolkata'
    user.notificationPreferences = {
      taskReminders: true,
      habitReminders: true,
      spendingAlerts: true,
      dailySummary: true,
      quietHoursEnabled: false,
      academicClassReminders: true,
      academicClassReminderMinutes: 60,
    }
    user.emailNotifications = {
      enabled: true,
      taskReminders: true,
      habitReminders: true,
      spendingAlerts: true,
      dailySummary: true,
    }
    await user.save()

    // Monday (dayOfWeek=1) class at 13:30-14:20 IST
    const entry = await AcademicTimetableEntry.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      dayOfWeek: 1,
      dayName: 'Monday',
      startTime: '13:30',
      endTime: '14:20',
      subjectCode: 'PEPS30',
      subjectName: 'Soft Skills',
      facultyName: 'Dr. Rao',
      roomNumber: '38-914',
      classType: 'L',
    })

    // Cancelled class on 2026-12-21 must NOT trigger email
    await AcademicTimetableEntry.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      dayOfWeek: 1,
      dayName: 'Monday',
      startTime: '13:30',
      endTime: '14:20',
      subjectCode: 'CS999',
      subjectName: 'Cancelled Lecture',
      classType: 'L',
      cancelledDates: ['2026-12-21'],
    })

    // 2026-12-21 is Monday; 12:30 IST = 07:00 UTC (60 minutes before 13:30 IST)
    const now1230Ist = new Date('2026-12-21T07:00:00.000Z')

    const userRecord = user.toObject() as unknown as Parameters<typeof processUpcomingClassReminders>[0]
    const first = await processUpcomingClassReminders(userRecord, now1230Ist, 'https://lifeflow.app')
    expect(first.sent).toBe(1)
    expect(sentPayloads).toHaveLength(1)
    expect(sentPayloads[0].subject).toBe('LifeFlow | Attendance Reminder — Soft Skills')

    // Re-run at 12:35 IST -> idempotent, zero duplicate emails
    const duplicate = await processUpcomingClassReminders(
      userRecord,
      new Date('2026-12-21T07:05:00.000Z'),
      'https://lifeflow.app',
    )
    expect(duplicate.sent).toBe(0)
    expect(sentPayloads).toHaveLength(1)

    // Extract Present & Absent tokens from email HTML
    const presentMatch = /confirm\?token=([a-f0-9]{64})[^>]*>✓ Present/.exec(sentPayloads[0].html ?? '')
    const absentMatch = /confirm\?token=([a-f0-9]{64})[^>]*>✕ Absent/.exec(sentPayloads[0].html ?? '')
    expect(presentMatch?.[1]).toBeTruthy()
    expect(absentMatch?.[1]).toBeTruthy()
    const presentToken = presentMatch![1]
    const absentToken = absentMatch![1]

    // GET must NOT record attendance
    const getRes = await emailActionGet(
      new NextRequest(`https://lifeflow.app/api/academic/attendance/email-action?token=${presentToken}`),
    )
    expect(getRes.status).toBe(200)
    expect(await AttendanceSession.countDocuments({ userId: user._id })).toBe(0)

    // Mismatched action (trying to mark absent with present token) is rejected
    const mismatchRes = await emailActionPost(
      new NextRequest('https://lifeflow.app/api/academic/attendance/email-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: presentToken, status: 'absent' }),
      }),
    )
    expect(mismatchRes.status).toBe(403)

    // Valid POST marks Present with source = 'gmail_email_action'
    const postRes = await emailActionPost(
      new NextRequest('https://lifeflow.app/api/academic/attendance/email-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: presentToken, status: 'present' }),
      }),
    )
    expect(postRes.status).toBe(200)

    const savedSession = await AttendanceSession.findOne({ userId: user._id }).lean()
    expect(savedSession).not.toBeNull()
    expect(savedSession?.status).toBe('present')
    expect(savedSession?.source).toBe('gmail_email_action')
    expect(savedSession?.confirmedAt).toBeTruthy()
    expect(savedSession?.emailNotificationId).toContain(entry._id.toString())

    // Reusing the same token without allowCorrection is rejected (409)
    const reuseRes = await emailActionPost(
      new NextRequest('https://lifeflow.app/api/academic/attendance/email-action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: presentToken, status: 'present' }),
      }),
    )
    expect(reuseRes.status).toBe(409)

    // Reschedule class to 15:00 -> 14:00 IST (08:30 UTC) triggers new reminder
    await AcademicTimetableEntry.updateOne({ _id: entry._id }, { $set: { startTime: '15:00', endTime: '15:50' } })
    const moved = await processUpcomingClassReminders(
      userRecord,
      new Date('2026-12-21T08:30:00.000Z'),
      'https://lifeflow.app',
    )
    expect(moved.sent).toBe(1)
    expect(sentPayloads).toHaveLength(2)

    // Check NotificationLog recorded both sends
    const logs = await NotificationLog.countDocuments({ userId: user._id, type: 'ACADEMIC_REMINDER' })
    expect(logs).toBe(2)

    // Absent token sanity check (unused until deadline)
    expect(absentToken).toHaveLength(64)
  })
})
