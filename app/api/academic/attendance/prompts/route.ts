import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc } from '@/lib/academic/server'
import {
  getLocalYmdAndWeekday,
  respondToAttendancePrompt,
  syncTodaysAttendancePrompts,
} from '@/lib/academic/attendance-scheduler'
import { isBeforeAttendanceDeadline } from '@/lib/academic/email-attendance'
import { computeDailyAttendanceSummary } from '@/lib/academic/daily-attendance-summary'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendancePrompt from '@/models/AttendancePrompt'
import AttendanceSession from '@/models/AttendanceSession'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const auth = await requireAuth()
    await connectDB()
    const now = new Date()
    const tz = 'Asia/Kolkata'

    await syncTodaysAttendancePrompts({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      now,
      timezone: tz,
    })

    const { ymd, dayOfWeek } = getLocalYmdAndWeekday(now, tz)
    const [pendingPrompts, todaysClasses, todaysSessions, deadline] = await Promise.all([
      AttendancePrompt.find({
        userId: auth.userId,
        status: { $in: ['pending', 'snoozed'] },
        scheduledNotifyAt: { $lte: now },
      })
        .sort({ date: -1, startTime: 1 })
        .limit(25)
        .lean(),
      AcademicTimetableEntry.find({ userId: auth.userId, dayOfWeek })
        .sort({ startTime: 1 })
        .lean(),
      AttendanceSession.find({ userId: auth.userId, date: ymd }).lean(),
      isBeforeAttendanceDeadline(ymd, tz, now),
    ])

    const sessionByEntryId = new Map<string, (typeof todaysSessions)[number]>()
    const sessionBySubjectAndTime = new Map<string, (typeof todaysSessions)[number]>()
    for (const s of todaysSessions) {
      if (s.timetableEntryId) {
        sessionByEntryId.set(s.timetableEntryId.toString(), s)
      }
      if (s.subjectId && s.startTime) {
        const key = `${s.subjectId.toString()}:${s.startTime}`
        if (!sessionBySubjectAndTime.has(key)) {
          sessionBySubjectAndTime.set(key, s)
        }
      }
    }

    const enrichedClasses = todaysClasses.map((entry) => {
      const base = serializeDoc(entry) as Record<string, unknown>
      const timeKey = entry.subjectId && entry.startTime
        ? `${entry.subjectId.toString()}:${entry.startTime}`
        : ''
      const matched =
        sessionByEntryId.get(entry._id.toString()) ??
        (timeKey ? sessionBySubjectAndTime.get(timeKey) : undefined)
      return {
        ...base,
        timetableEntryId: entry._id.toString(),
        status: matched?.status ?? 'pending',
        confirmedAt: matched?.confirmedAt ?? null,
      }
    })

    const deadlinePassed = !deadline.allowed || now.getTime() >= deadline.deadlineAt.getTime()
    const remainingMs = Math.max(0, deadline.deadlineAt.getTime() - now.getTime())
    const summary = computeDailyAttendanceSummary(enrichedClasses)

    return NextResponse.json({
      date: ymd,
      timezone: tz,
      deadlineAt: deadline.deadlineAt.toISOString(),
      deadlineLabel: `${deadline.deadlineLabel} IST`,
      deadlinePassed,
      remainingMs,
      summary,
      pendingPrompts: deadlinePassed ? [] : pendingPrompts.map(serializeDoc),
      todaysClasses: enrichedClasses,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const promptId = String(body?.promptId ?? '')
    const action = String(body?.action ?? '') as
      | 'present'
      | 'absent'
      | 'excused'
      | 'cancelled'
      | 'holiday'
      | 'duty_leave'
      | 'remind_later'

    if (!isValidObjectId(promptId)) {
      return NextResponse.json({ error: 'Invalid promptId' }, { status: 400 })
    }
    if (!['present', 'absent', 'excused', 'cancelled', 'holiday', 'duty_leave', 'remind_later'].includes(action)) {
      return NextResponse.json({ error: 'Invalid attendance action' }, { status: 400 })
    }

    await connectDB()
    const now = new Date()
    const tz = 'Asia/Kolkata'
    const { ymd } = getLocalYmdAndWeekday(now, tz)
    const deadline = await isBeforeAttendanceDeadline(ymd, tz, now)
    if (!deadline.allowed || now.getTime() >= deadline.deadlineAt.getTime()) {
      return NextResponse.json(
        {
          error: `Daily attendance confirmation closed at ${deadline.deadlineLabel} IST.`,
          code: 'ATTENDANCE_DEADLINE_PASSED',
          deadlinePassed: true,
        },
        { status: 403 },
      )
    }

    const res = await respondToAttendancePrompt({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      promptId,
      action,
      snoozeMinutes: body?.snoozeMinutes ? Number(body.snoozeMinutes) : undefined,
      note: body?.note ? String(body.note) : undefined,
    })

    return NextResponse.json({
      prompt: serializeDoc(res.prompt),
      attendanceUpdated: res.attendanceUpdated,
    })
  } catch (err) {
    if (err instanceof Error && /not found|No active semester/i.test(err.message)) {
      return NextResponse.json({ error: err.message }, { status: 404 })
    }
    return handleApiAuthError(err)
  }
}
