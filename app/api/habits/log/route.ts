import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { habitLogSchema } from '@/lib/validations'
import { addDaysYmd } from '@/lib/habits/engine'
import { resolveUserTimezoneAndToday, serializeHabitLog } from '@/lib/habits/server'
import HabitLog from '@/models/HabitLog'
import Habit from '@/models/Habit'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const { searchParams } = new URL(req.url)
    const rangeDays = Math.min(730, Math.max(1, parseInt(searchParams.get('range') || '90', 10) || 90))
    const habitId = searchParams.get('habitId')
    const tz = searchParams.get('tz')
    const includeSkipped = searchParams.get('includeSkipped') !== 'false'

    const { todayYmd } = await resolveUserTimezoneAndToday(userId, tz)
    const startStr = addDaysYmd(todayYmd, -rangeDays)

    const query: Record<string, unknown> = {
      userId,
      date: { $gte: startStr, $lte: todayYmd },
    }
    if (!includeSkipped) {
      query.completed = true
    }
    if (habitId) {
      if (!isValidObjectId(habitId)) {
        return NextResponse.json({ error: 'Invalid habitId' }, { status: 400 })
      }
      query.habitId = habitId
    }

    const logs = await HabitLog.find(query).sort({ date: -1 }).lean()

    return NextResponse.json({
      logs: logs.map(serializeHabitLog),
      today: todayYmd,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[habit log GET]', error)
    return NextResponse.json({ error: 'Failed to fetch habit logs' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const parsed = habitLogSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const { habitId, completed, status, date, value, note, timezone } = parsed.data
    if (!isValidObjectId(habitId)) {
      return NextResponse.json({ error: 'Invalid habitId' }, { status: 400 })
    }

    await connectDB()

    const habit = await Habit.findOne({ _id: habitId, userId })
    if (!habit) {
      return NextResponse.json({ error: 'Habit not found' }, { status: 404 })
    }

    const { todayYmd } = await resolveUserTimezoneAndToday(userId, timezone)
    const logDate = date || todayYmd

    if (logDate > todayYmd) {
      return NextResponse.json(
        { error: 'Future dates cannot be marked completed or skipped' },
        { status: 400 }
      )
    }

    const effectiveStatus = status ?? (completed ? 'completed' : undefined)

    if (!completed && effectiveStatus !== 'skipped') {
      const removed = await HabitLog.findOneAndDelete({ userId, habitId, date: logDate })
      if (removed) {
        const { recordTombstone } = await import('@/lib/sync/tombstones')
        await recordTombstone({ userId, entityType: 'habitLog', entityId: removed._id.toString() })
      }
      return NextResponse.json({ message: 'Habit log removed' })
    }

    const isCompleted = effectiveStatus === 'completed'
    const log = await HabitLog.findOneAndUpdate(
      { userId, habitId, date: logDate },
      {
        $set: {
          completed: isCompleted,
          status: effectiveStatus ?? 'completed',
          ...(value !== undefined ? { value } : {}),
          ...(note !== undefined ? { note } : {}),
        },
        $inc: { serverRevision: 1 },
        $setOnInsert: { lifeFlowId },
      },
      { upsert: true, returnDocument: 'after' }
    )

    return NextResponse.json({ log: serializeHabitLog(log) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[habit log POST]', error)
    return NextResponse.json({ error: 'Failed to log habit' }, { status: 500 })
  }
}
