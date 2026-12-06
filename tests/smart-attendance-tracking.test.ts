import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

vi.mock('server-only', () => ({}))

import { calculateAttendanceSummary } from '@/lib/academic/engine'
import {
  getLocalYmdAndWeekday,
  respondToAttendancePrompt,
  syncTodaysAttendancePrompts,
} from '@/lib/academic/attendance-scheduler'
import { processTimetableAttendancePrompts } from '@/lib/notificationScheduler'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendancePrompt from '@/models/AttendancePrompt'
import AttendanceSession from '@/models/AttendanceSession'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import User from '@/models/User'

let mongod: MongoMemoryServer

describe('LifeFlow — Smart Daily Attendance Tracking from Timetable', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  })

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      AcademicSemester.deleteMany({}),
      AcademicSubject.deleteMany({}),
      AcademicTimetableEntry.deleteMany({}),
      AttendancePrompt.deleteMany({}),
      AttendanceSession.deleteMany({}),
      Notification.deleteMany({}),
      NotificationLog.deleteMany({}),
    ])
  })

  it('calculates deterministic attendance percentages with Duty Leave, Bonus, and Previous Bonus kept separate', () => {
    const subId = 'sub_csd401'
    const records = [
      ...Array.from({ length: 42 }, (_, i) => ({ subjectId: subId, date: '2026-12-01', sessionLabel: `P${i}`, status: 'present' as const })),
      ...Array.from({ length: 16 }, (_, i) => ({ subjectId: subId, date: '2026-12-02', sessionLabel: `A${i}`, status: 'absent' as const })),
      ...Array.from({ length: 11 }, (_, i) => ({ subjectId: subId, date: '2026-12-03', sessionLabel: `DL${i}`, status: 'excused' as const })),
    ]

    // Rule 1: Duty leave NOT counted as present
    const strict = calculateAttendanceSummary(subId, records, {
      targetPercentage: 75,
      countExcusedAsPresent: false,
      bonusCount: 0,
      previousBonus: 0,
    })
    expect(strict.attendedCount).toBe(42)
    expect(strict.absentCount).toBe(16)
    expect(strict.excusedCount).toBe(11)
    expect(strict.totalDelivered).toBe(69)
    expect(strict.percentage).toBe(72.41) // 42 / 58

    // Rule 2: Institution counts Duty Leave + 2 bonus sessions
    const withDl = calculateAttendanceSummary(subId, records, {
      targetPercentage: 75,
      countExcusedAsPresent: true,
      bonusCount: 2,
      previousBonus: 0,
    })
    expect(withDl.attendedCount).toBe(42)
    expect(withDl.excusedCount).toBe(11)
    expect(withDl.bonusCount).toBe(2)
    expect(withDl.percentage).toBe(77.46) // (42 + 11 + 2) / (53 + 16 + 2) = 55 / 71
  })

  it('schedules one notification per ended class, handles Present/Absent/Duty Leave/Remind Later, prevents duplicates, and syncs timetable edits', async () => {
    const user = await User.create({
      name: 'Kabir Verma',
      email: 'kabir@example.com',
      passwordHash: 'hash',
      publicId: 'LF-KABIR1',
      timezone: 'Asia/Kolkata',
      notificationPreferences: {
        inApp: true,
        taskReminders: true,
        quietHoursEnabled: false,
      },
    })

    const sem = await AcademicSemester.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      academicYear: '2026-27',
      name: 'Autumn 2026',
      isActive: true,
    })

    const sub = await AcademicSubject.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      semesterId: sem._id,
      code: 'CSD401',
      name: 'Big Data Tools and Techniques-II',
      credits: 4,
      subjectType: 'core',
      status: 'active',
    })

    // Pick a deterministic midday instant in Asia/Kolkata: 2026-12-07 14:00 IST (08:30 UTC) -> Monday (dayOfWeek=1)
    const now = new Date('2026-12-07T08:30:00Z')
    const { dayOfWeek } = getLocalYmdAndWeekday(now, 'Asia/Kolkata')
    expect(dayOfWeek).toBe(1)

    // Two classes for the SAME subject on the same day (09:00-09:50 & 11:00-11:50) + one future class (15:00-15:50)
    const slot1 = await AcademicTimetableEntry.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      semesterId: sem._id,
      dayOfWeek,
      dayName: 'Monday',
      startTime: '09:00',
      endTime: '09:50',
      subjectCode: 'CSD401',
      subjectName: 'Big Data Tools and Techniques-II',
      roomNumber: '34-601',
      classType: 'L',
    })
    const slot2 = await AcademicTimetableEntry.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      semesterId: sem._id,
      dayOfWeek,
      dayName: 'Monday',
      startTime: '11:00',
      endTime: '11:50',
      subjectCode: 'CSD401',
      subjectName: 'Big Data Tools and Techniques-II',
      roomNumber: '34-602',
      classType: 'P',
    })
    const slot3 = await AcademicTimetableEntry.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      semesterId: sem._id,
      dayOfWeek,
      dayName: 'Monday',
      startTime: '15:00',
      endTime: '15:50',
      subjectCode: 'INT213',
      roomNumber: '34-502',
      classType: 'L',
    })

    // Sync & dispatch notifications via scheduler (simulated at 12:05 IST = 06:35 UTC, within grace window of slot2 11:52 IST)
    const runAt = new Date('2026-12-07T06:35:00Z')
    const userRecord = {
      _id: user._id,
      publicId: user.publicId,
      name: user.name,
      email: user.email,
      emailVerified: true,
      timezone: 'Asia/Kolkata',
      notificationPreferences: {
        dailySummary: false,
        weeklySummary: false,
        monthlySummary: false,
        taskReminders: true,
        habitReminders: false,
        spendingAlerts: false,
        savingsAlerts: false,
        inApp: true,
        push: false,
        quietHoursEnabled: false,
        quietHoursStart: '00:00',
        quietHoursEnd: '07:00',
        dailySummaryTime: '23:55',
        weeklySummaryDay: 0,
        weeklySummaryTime: '22:00',
        monthlySummaryDay: 1,
        monthlySummaryTime: '22:00',
      },
      emailNotifications: {
        enabled: false,
        taskReminders: false,
        habitReminders: false,
        spendingAlerts: false,
        dailySummary: false,
        weeklySummary: false,
        monthlySummary: false,
      },
    }

    const res1 = await processTimetableAttendancePrompts(userRecord, runAt, 'http://localhost:3000', 7200)
    expect(res1.sent).toBe(1) // slot2 ended at 11:50 (11:52 notify); slot1 was >2h earlier; slot3 hasn't ended yet
    expect(await Notification.countDocuments({ userId: user._id })).toBe(1)

    // Re-running scheduler after restart must NOT duplicate notification
    const res2 = await processTimetableAttendancePrompts(userRecord, runAt, 'http://localhost:3000', 7200)
    expect(res2.sent).toBe(0)
    expect(await Notification.countDocuments({ userId: user._id })).toBe(1)

    const prompts = await AttendancePrompt.find({ userId: user._id }).sort({ startTime: 1 })
    expect(prompts).toHaveLength(3)

    // 1. Mark slot1 Present
    await respondToAttendancePrompt({
      userId: user._id.toString(),
      lifeFlowId: user.publicId,
      promptId: prompts[0]._id.toString(),
      action: 'present',
    })
    // 2. Snooze slot2 (Remind Later) -> must NOT create AttendanceSession
    await respondToAttendancePrompt({
      userId: user._id.toString(),
      lifeFlowId: user.publicId,
      promptId: prompts[1]._id.toString(),
      action: 'remind_later',
      snoozeMinutes: 30,
    })
    expect(await AttendanceSession.countDocuments({ userId: user._id, subjectId: sub._id })).toBe(1)

    // 3. Mark slot2 Duty Leave
    await respondToAttendancePrompt({
      userId: user._id.toString(),
      lifeFlowId: user.publicId,
      promptId: prompts[1]._id.toString(),
      action: 'duty_leave',
    })
    expect(await AttendanceSession.countDocuments({ userId: user._id, subjectId: sub._id })).toBe(2)

    // 4. Correct slot2 from Duty Leave -> Absent (must NOT create a 3rd session; appends auditHistory)
    await respondToAttendancePrompt({
      userId: user._id.toString(),
      lifeFlowId: user.publicId,
      promptId: prompts[1]._id.toString(),
      action: 'absent',
    })
    const sessions = await AttendanceSession.find({ userId: user._id, subjectId: sub._id }).sort({ startTime: 1 })
    expect(sessions).toHaveLength(2)
    expect(sessions[0].status).toBe('present')
    expect(sessions[1].status).toBe('absent')
    expect(sessions[1].auditHistory.length).toBe(2)

    // 5. Delete slot3 from timetable -> pending prompt for slot3 is automatically cancelled
    await AcademicTimetableEntry.deleteOne({ _id: slot3._id })
    await syncTodaysAttendancePrompts({
      userId: user._id.toString(),
      lifeFlowId: user.publicId,
      now: runAt,
      timezone: 'Asia/Kolkata',
    })
    const cancelledSlot3 = await AttendancePrompt.findOne({ timetableEntryId: slot3._id })
    expect(cancelledSlot3?.status).toBe('cancelled')
    void slot1
    void slot2
  })
})
