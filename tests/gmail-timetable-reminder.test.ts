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
import { GET as todayGet, POST as todayPost } from '@/app/api/academic/attendance/today/route'

describe('Gmail 60-Minute Timetable Reminder & Daily Timetable Link', () => {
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

  it('renders clean Gmail HTML with exact subject and ONLY the OPEN TODAYS TIMETABLE button', () => {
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
      deadlineLabel: '6:30 PM IST',
      timetableUrl: 'https://lifeflow.app/academic/attendance/today?token=daily123',
    })

    expect(email.subject).toBe('LifeFlow | Attendance Reminder — Soft Skills')
    expect(email.html).toContain('Aarav')
    expect(email.html).toContain('Soft Skills (PEPS30)')
    expect(email.html).toContain('13:30 – 14:20')
    expect(email.html).toContain('Starts in 1 hour')
    expect(email.html).toContain("OPEN TODAY'S TIMETABLE")
    expect(email.html).toContain('https://lifeflow.app/academic/attendance/today?token=daily123')
    expect(email.html).not.toContain('✓ Present')
    expect(email.html).not.toContain('✕ Absent')
  })

  it('sends 60m IST reminder, skips cancelled classes, prevents duplicates, and records daily attendance via POST', async () => {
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

    // Pin clock to 12:30 IST (07:00 UTC) on 2026-12-21 (before 6:30 PM IST)
    vi.useFakeTimers({ now: new Date('2026-12-21T07:00:00.000Z') })
    try {
      const userRecord = user.toObject() as unknown as Parameters<typeof processUpcomingClassReminders>[0]
      const first = await processUpcomingClassReminders(userRecord, new Date(), 'https://lifeflow.app')
      expect(first.sent).toBe(1)
      expect(sentPayloads).toHaveLength(1)
      expect(sentPayloads[0].subject).toBe('LifeFlow | Attendance Reminder — Soft Skills')

      const duplicate = await processUpcomingClassReminders(userRecord, new Date('2026-12-21T07:05:00.000Z'), 'https://lifeflow.app')
      expect(duplicate.sent).toBe(0)
      expect(sentPayloads).toHaveLength(1)

      const match = /\/academic\/attendance\/today\?token=([a-f0-9]{64})/.exec(sentPayloads[0].html ?? '')
      expect(match?.[1]).toBeTruthy()
      const token = match![1]

      const getRes = await todayGet(new NextRequest(`https://lifeflow.app/api/academic/attendance/today?token=${token}`))
      expect(getRes.status).toBe(200)
      const getJson = await getRes.json()
      expect(getJson.attendance.classes).toHaveLength(1)
      expect(await AttendanceSession.countDocuments({ userId: user._id })).toBe(0)

      const postRes = await todayPost(
        new NextRequest('https://lifeflow.app/api/academic/attendance/today', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, timetableEntryId: entry._id.toString(), status: 'present' }),
        }),
      )
      expect(postRes.status).toBe(200)

      const saved = await AttendanceSession.findOne({ userId: user._id }).lean()
      expect(saved?.status).toBe('present')
      expect(saved?.source).toBe('gmail_daily_attendance_page')
      expect(saved?.confirmedAt).toBeTruthy()

      const logs = await NotificationLog.countDocuments({ userId: user._id, type: 'ACADEMIC_REMINDER' })
      expect(logs).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })
})
