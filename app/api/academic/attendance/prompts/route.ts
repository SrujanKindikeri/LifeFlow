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
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AttendancePrompt from '@/models/AttendancePrompt'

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
    const [pendingPrompts, todaysClasses] = await Promise.all([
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
    ])

    return NextResponse.json({
      date: ymd,
      pendingPrompts: pendingPrompts.map(serializeDoc),
      todaysClasses: todaysClasses.map(serializeDoc),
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
