import 'server-only'
import mongoose from 'mongoose'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendancePrompt, { type IAttendancePrompt } from '@/models/AttendancePrompt'
import AttendanceSession from '@/models/AttendanceSession'
import { localDateTimeToUtc } from '@/lib/calendar/engine'

export function getLocalYmdAndWeekday(now: Date, timezone = 'Asia/Kolkata'): { ymd: string; dayOfWeek: number } {
  const tz = timezone || 'Asia/Kolkata'
  const ymdParts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now)
  const weekdayShort = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    weekday: 'short',
  }).format(now)
  const map: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }
  return {
    ymd: ymdParts,
    dayOfWeek: map[weekdayShort] ?? now.getUTCDay(),
  }
}

export async function syncTodaysAttendancePrompts(params: {
  userId: string
  lifeFlowId: string
  now?: Date
  timezone?: string
}): Promise<IAttendancePrompt[]> {
  const now = params.now ?? new Date()
  const tz = params.timezone || 'Asia/Kolkata'
  const { ymd, dayOfWeek } = getLocalYmdAndWeekday(now, tz)

  const [entries, subjects, activeSem] = await Promise.all([
    AcademicTimetableEntry.find({ userId: params.userId, dayOfWeek }).sort({ startTime: 1 }).lean(),
    AcademicSubject.find({ userId: params.userId }).select('_id code name facultyName semesterId').lean(),
    AcademicSemester.findOne({ userId: params.userId, isActive: true }).select('_id').lean(),
  ])

  const subjectByCode = new Map(subjects.map((s) => [s.code.toUpperCase(), s]))
  const activeEntryIds = new Set(entries.map((e) => String(e._id)))

  // Cancel any unresponded pending prompts whose timetable entry was deleted/moved
  await AttendancePrompt.updateMany(
    {
      userId: params.userId,
      date: ymd,
      status: { $in: ['pending', 'snoozed'] },
      timetableEntryId: { $nin: Array.from(activeEntryIds).map((id) => new mongoose.Types.ObjectId(id)) },
    },
    { $set: { status: 'cancelled' } },
  )

  for (const entry of entries) {
    const uniqueSessionKey = `${params.userId}::${String(entry._id)}::${ymd}`
    const sub = subjectByCode.get(entry.subjectCode.toUpperCase())
    const classEndUtc = localDateTimeToUtc(ymd, entry.endTime, tz)
    const scheduledNotifyAt = new Date(classEndUtc.getTime() + 2 * 60_000)

    const existing = await AttendancePrompt.findOne({ uniqueSessionKey })
    if (!existing) {
      await AttendancePrompt.create({
        userId: params.userId,
        lifeFlowId: params.lifeFlowId,
        timetableEntryId: entry._id,
        subjectId: sub?._id ?? null,
        semesterId: entry.semesterId ?? sub?.semesterId ?? activeSem?._id ?? null,
        subjectCode: entry.subjectCode.toUpperCase(),
        subjectName: entry.subjectName || sub?.name || undefined,
        date: ymd,
        startTime: entry.startTime,
        endTime: entry.endTime,
        classType: entry.classType,
        roomNumber: entry.roomNumber,
        facultyName: sub?.facultyName,
        uniqueSessionKey,
        status: 'pending',
        scheduledNotifyAt,
        snoozeCount: 0,
      }).catch(() => undefined)
    } else if (existing.status === 'pending' || existing.status === 'snoozed') {
      // Keep subject/time/room synced if user edited the timetable before responding
      let changed = false
      if (existing.startTime !== entry.startTime || existing.endTime !== entry.endTime) {
        existing.startTime = entry.startTime
        existing.endTime = entry.endTime
        if (existing.status === 'pending') existing.scheduledNotifyAt = scheduledNotifyAt
        changed = true
      }
      if (existing.subjectCode !== entry.subjectCode.toUpperCase()) {
        existing.subjectCode = entry.subjectCode.toUpperCase()
        existing.subjectId = sub?._id ?? null
        existing.subjectName = entry.subjectName || sub?.name || undefined
        changed = true
      }
      if (changed) await existing.save()
    }
  }

  return AttendancePrompt.find({ userId: params.userId, date: ymd })
    .sort({ startTime: 1 })
    .lean<IAttendancePrompt[]>()
}

export async function respondToAttendancePrompt(params: {
  userId: string
  lifeFlowId: string
  promptId: string
  action: 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday' | 'duty_leave' | 'remind_later'
  snoozeMinutes?: number
  note?: string
}): Promise<{ prompt: IAttendancePrompt; attendanceUpdated: boolean }> {
  const prompt = await AttendancePrompt.findOne({ _id: params.promptId, userId: params.userId })
  if (!prompt) {
    throw new Error('Attendance prompt not found')
  }

  if (params.action === 'remind_later') {
    const mins = Math.min(240, Math.max(5, Number(params.snoozeMinutes) || 30))
    prompt.status = 'snoozed'
    prompt.scheduledNotifyAt = new Date(Date.now() + mins * 60_000)
    prompt.notificationSentAt = null
    prompt.snoozeCount = (prompt.snoozeCount ?? 0) + 1
    await prompt.save()
    return { prompt, attendanceUpdated: false }
  }

  const mappedStatus = params.action === 'duty_leave' ? 'excused' : params.action

  // Resolve semesterId & subjectId cleanly
  let semesterId = prompt.semesterId
  if (!semesterId) {
    const activeSem = await AcademicSemester.findOne({ userId: params.userId, isActive: true }).select('_id').lean()
    if (!activeSem) throw new Error('No active semester found for recording attendance.')
    semesterId = activeSem._id
  }

  let subjectId = prompt.subjectId
  if (!subjectId) {
    let sub = await AcademicSubject.findOne({
      userId: params.userId,
      semesterId,
      code: prompt.subjectCode.toUpperCase(),
    }).select('_id')
    if (!sub) {
      sub = await AcademicSubject.create({
        userId: params.userId,
        lifeFlowId: params.lifeFlowId,
        semesterId,
        code: prompt.subjectCode.toUpperCase(),
        name: prompt.subjectName || prompt.subjectCode.toUpperCase(),
        credits: 3,
        subjectType: prompt.classType === 'P' ? 'lab' : 'core',
        status: 'active',
      })
    }
    subjectId = sub._id
    prompt.subjectId = subjectId
  }

  const sessionLabel = `${prompt.startTime}-${prompt.endTime} (${prompt.classType})`

  let session = prompt.attendanceSessionId
    ? await AttendanceSession.findOne({ _id: prompt.attendanceSessionId, userId: params.userId })
    : await AttendanceSession.findOne({
        userId: params.userId,
        subjectId,
        date: prompt.date,
        sessionLabel,
      })

  if (!session) {
    session = await AttendanceSession.create({
      userId: params.userId,
      lifeFlowId: params.lifeFlowId,
      subjectId,
      semesterId,
      timetableEntryId: prompt.timetableEntryId,
      date: prompt.date,
      sessionLabel,
      startTime: prompt.startTime,
      endTime: prompt.endTime,
      classType: prompt.classType,
      roomNumber: prompt.roomNumber,
      facultyName: prompt.facultyName,
      source: 'timetable_prompt',
      status: mappedStatus,
      note: params.note?.trim() || (params.action === 'duty_leave' ? 'Duty Leave (timetable confirmation)' : undefined),
      auditHistory: [
        {
          newStatus: mappedStatus,
          note: `Confirmed via timetable prompt (${params.action})`,
          changedAt: new Date(),
        },
      ],
    })
  } else {
    const prevStatus = session.status
    session.status = mappedStatus
    if (params.note !== undefined) session.note = params.note.trim() || undefined
    session.auditHistory.push({
      previousStatus: prevStatus,
      newStatus: mappedStatus,
      note: `Updated via timetable prompt (${params.action})`,
      changedAt: new Date(),
    })
    await session.save()
  }

  prompt.status = params.action
  prompt.respondedAt = new Date()
  prompt.attendanceSessionId = session._id
  await prompt.save()

  return { prompt, attendanceUpdated: true }
}
