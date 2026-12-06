import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { routineLogSchema } from '@/lib/validations'
import { addDaysYmd } from '@/lib/habits/engine'
import { resolveUserTimezoneAndToday, serializeRoutineLog } from '@/lib/habits/server'
import Routine from '@/models/Routine'
import RoutineLog from '@/models/RoutineLog'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const { searchParams } = new URL(req.url)
    const rangeDays = Math.min(365, Math.max(1, parseInt(searchParams.get('range') || '30', 10) || 30))
    const routineId = searchParams.get('routineId')
    const tz = searchParams.get('tz')

    const { todayYmd } = await resolveUserTimezoneAndToday(userId, tz)
    const startStr = addDaysYmd(todayYmd, -rangeDays)

    const query: Record<string, unknown> = {
      userId,
      date: { $gte: startStr, $lte: todayYmd },
    }
    if (routineId) {
      if (!isValidObjectId(routineId)) {
        return NextResponse.json({ error: 'Invalid routineId' }, { status: 400 })
      }
      query.routineId = routineId
    }

    const logs = await RoutineLog.find(query).sort({ date: -1 }).lean()

    return NextResponse.json({
      logs: logs.map(serializeRoutineLog),
      today: todayYmd,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[routine log GET]', error)
    return NextResponse.json({ error: 'Failed to fetch routine logs' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const parsed = routineLogSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const { routineId, date, activityId, status, note, entries: bulkEntries, timezone } = parsed.data
    if (!isValidObjectId(routineId)) {
      return NextResponse.json({ error: 'Invalid routineId' }, { status: 400 })
    }

    await connectDB()

    const routine = await Routine.findOne({ _id: routineId, userId })
    if (!routine) {
      return NextResponse.json({ error: 'Routine not found' }, { status: 404 })
    }

    const { todayYmd } = await resolveUserTimezoneAndToday(userId, timezone)
    const logDate = date || todayYmd

    if (logDate > todayYmd) {
      return NextResponse.json(
        { error: 'Future routine dates cannot be logged' },
        { status: 400 }
      )
    }

    const existing = await RoutineLog.findOne({ userId, routineId, date: logDate })
    let nextEntries = existing ? existing.entries.map((e) => ({
      activityId: e.activityId,
      status: e.status,
      completedAt: e.completedAt,
      note: e.note,
    })) : []

    if (Array.isArray(bulkEntries)) {
      nextEntries = bulkEntries.map((e) => ({
        activityId: e.activityId,
        status: e.status,
        completedAt: e.completedAt ?? (e.status === 'completed' ? new Date().toISOString() : undefined),
        note: e.note,
      }))
    } else if (activityId) {
      nextEntries = nextEntries.filter((e) => e.activityId !== activityId)
      if (status && status !== 'pending') {
        nextEntries.push({
          activityId,
          status,
          completedAt: status === 'completed' ? new Date().toISOString() : undefined,
          note,
        })
      }
    }

    const updated = await RoutineLog.findOneAndUpdate(
      { userId, routineId, date: logDate },
      {
        $set: { entries: nextEntries },
        $inc: { serverRevision: 1 },
        $setOnInsert: { lifeFlowId },
      },
      { upsert: true, returnDocument: 'after' }
    )

    return NextResponse.json({ log: serializeRoutineLog(updated) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[routine log POST]', error)
    return NextResponse.json({ error: 'Failed to log routine activity' }, { status: 500 })
  }
}
