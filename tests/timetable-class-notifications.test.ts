import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import User from '@/models/User'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendanceSession from '@/models/AttendanceSession'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import { processUpcomingClassReminders, type UserRecord } from '@/lib/notificationScheduler'

vi.mock('@/lib/pushSender', () => ({
  sendPushToUser: vi.fn(async () => ({ sent: 1, failed: 0 })),
}))

vi.mock('@/lib/notifications', () => ({
  getNotificationService: () => ({
    sendEmail: vi.fn(async () => ({ success: true, messageId: 'mock-msg-id' })),
  }),
}))

let mongoServer: MongoMemoryServer | null = null

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create()
  await mongoose.connect(mongoServer.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  if (mongoServer) await mongoServer.stop()
})

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    AcademicTimetableEntry.deleteMany({}),
    AttendanceSession.deleteMany({}),
    Notification.deleteMany({}),
    NotificationLog.deleteMany({}),
  ])
})

async function createTestStudent() {
  const user = await User.create({
    publicId: 'LF-TT-NOTIF1',
    name: 'Aarav Sharma',
    email: 'aarav-notif@example.com',
    passwordHash: '$2b$10$abcdefghijklmnopqrstuv',
    emailVerified: true,
    timezone: 'Asia/Kolkata',
    notificationPreferences: {
      taskReminders: true,
      academicClassReminders: true,
      pushAndInAppEnabled: true,
      quietHoursEnabled: false,
    },
    emailNotifications: {
      enabled: true,
      taskReminders: true,
    },
  })
  return user.toObject() as unknown as UserRecord
}

describe('Timetable-Based Class Notification System (4 Tiers)', () => {
  it('sends 1d, 1h, 20m, and 5m reminders in Asia/Kolkata with full class details and prevents duplicates', async () => {
    const user = await createTestStudent()
    // Tuesday 2026-12-22 10:00-10:50 AM IST (dayOfWeek = 2)
    await AcademicTimetableEntry.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      subjectCode: 'CS301',
      subjectName: 'Algorithms',
      facultyName: 'Dr. Rao',
      roomNumber: 'B-204',
      dayOfWeek: 2,
      dayName: 'Tuesday',
      startTime: '10:00',
      endTime: '10:50',
      classType: 'L',
    })

    const appUrl = 'https://lifeflow.example.com'

    // 1. Day-before reminder: 2026-12-21 10:00:15 IST = 2026-12-21T04:30:15Z
    const rDay = await processUpcomingClassReminders(user, new Date('2026-12-21T04:30:15.000Z'), appUrl, 90)
    expect(rDay.sent).toBe(1)

    // Duplicate check within same window
    const rDayDup = await processUpcomingClassReminders(user, new Date('2026-12-21T04:30:45.000Z'), appUrl, 90)
    expect(rDayDup.sent).toBe(0)

    // 2. Early reminder (1h before): 2026-12-22 09:00:10 IST = 2026-12-22T03:30:10Z
    const r1h = await processUpcomingClassReminders(user, new Date('2026-12-22T03:30:10.000Z'), appUrl, 90)
    expect(r1h.sent).toBe(1)

    // 3. Upcoming class (20m before): 2026-12-22 09:40:10 IST = 2026-12-22T04:10:10Z
    const r20m = await processUpcomingClassReminders(user, new Date('2026-12-22T04:10:10.000Z'), appUrl, 90)
    expect(r20m.sent).toBe(1)

    // 4. Final reminder (5m before): 2026-12-22 09:55:10 IST = 2026-12-22T04:25:10Z
    const r5m = await processUpcomingClassReminders(user, new Date('2026-12-22T04:25:10.000Z'), appUrl, 90)
    expect(r5m.sent).toBe(1)

    const notifs = await Notification.find({ userId: user._id }).sort({ createdAt: 1 }).lean()
    expect(notifs.length).toBe(4)
    expect(notifs[0].title).toContain("Tomorrow's Class")
    expect(notifs[1].title).toContain('1 Hour')
    expect(notifs[2].title).toContain('20 Min')
    expect(notifs[3].title).toContain('Final Reminder')
    expect(notifs[1].message).toContain('Algorithms')
    expect(notifs[1].message).toContain('10:00–10:50')
    expect(notifs[1].message).toContain('Dr. Rao')
    expect(notifs[1].message).toContain('Room B-204')
  })

  it('skips missed offline reminders, already-started classes, cancelled dates, and holidays, and reschedules on time change', async () => {
    const user = await createTestStudent()
    const entry = await AcademicTimetableEntry.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      subjectCode: 'CS401',
      subjectName: 'Operating Systems',
      dayOfWeek: 2,
      dayName: 'Tuesday',
      startTime: '10:00',
      endTime: '10:50',
      classType: 'L',
    })
    const appUrl = 'https://lifeflow.example.com'

    // Offline missed window (09:10 IST is 10m after 09:00 trigger, beyond 90s grace) -> NOT sent
    const missedRes = await processUpcomingClassReminders(user, new Date('2026-12-22T03:40:00.000Z'), appUrl, 90)
    expect(missedRes.sent).toBe(0)

    // Already started (10:02 IST) -> NOT sent
    const startedRes = await processUpcomingClassReminders(user, new Date('2026-12-22T04:32:00.000Z'), appUrl, 90)
    expect(startedRes.sent).toBe(0)

    // Reschedule class to 11:00 -> fires 1h reminder at 10:00 IST (04:30 UTC)
    entry.startTime = '11:00'
    entry.endTime = '11:50'
    await entry.save()

    const rescheduledRes = await processUpcomingClassReminders(user, new Date('2026-12-22T04:30:10.000Z'), appUrl, 90)
    expect(rescheduledRes.sent).toBe(1)

    // Cancel on 2026-12-22 -> 20m reminder at 10:40 IST (05:10 UTC) is skipped
    entry.cancelledDates = ['2026-12-22']
    await entry.save()
    const cancelledRes = await processUpcomingClassReminders(user, new Date('2026-12-22T05:10:10.000Z'), appUrl, 90)
    expect(cancelledRes.sent).toBe(0)

    // Uncancel date, but mark AttendanceSession as holiday -> 5m reminder at 10:55 IST (05:25 UTC) is skipped
    entry.cancelledDates = []
    await entry.save()
    await AttendanceSession.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      subjectId: new mongoose.Types.ObjectId(),
      semesterId: new mongoose.Types.ObjectId(),
      timetableEntryId: entry._id,
      date: '2026-12-22',
      sessionLabel: '11:00-11:50',
      status: 'holiday',
    })
    const holidayRes = await processUpcomingClassReminders(user, new Date('2026-12-22T05:25:10.000Z'), appUrl, 90)
    expect(holidayRes.sent).toBe(0)
  })
})
