import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { routinePatchSchema } from '@/lib/validations'
import { serializeRoutine } from '@/lib/habits/server'
import Routine from '@/models/Routine'
import RoutineLog from '@/models/RoutineLog'

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid routine ID' }, { status: 400 })
    }

    const body = await req.json()
    const parsed = routinePatchSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()

    const updateSet: Record<string, unknown> = { ...parsed.data }
    if (Array.isArray(parsed.data.activities)) {
      updateSet.activities = parsed.data.activities.map((a, idx) => ({
        ...a,
        order: typeof a.order === 'number' ? a.order : idx,
      }))
    }

    const routine = await Routine.findOneAndUpdate(
      { _id: id, userId },
      { $set: updateSet, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' }
    )

    if (!routine) {
      return NextResponse.json({ error: 'Routine not found' }, { status: 404 })
    }

    return NextResponse.json({ routine: serializeRoutine(routine) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[routine PATCH]', error)
    return NextResponse.json({ error: 'Failed to update routine' }, { status: 500 })
  }
}

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid routine ID' }, { status: 400 })
    }

    await connectDB()

    const routine = await Routine.findOneAndDelete({ _id: id, userId })
    if (!routine) {
      return NextResponse.json({ error: 'Routine not found' }, { status: 404 })
    }

    const logs = await RoutineLog.find({ routineId: id, userId }).select('_id').lean()
    await RoutineLog.deleteMany({ routineId: id, userId })

    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'routine', entityId: id })
    for (const l of logs) {
      await recordTombstone({ userId, entityType: 'routineLog', entityId: l._id.toString() })
    }

    return NextResponse.json({ message: 'Routine deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[routine DELETE]', error)
    return NextResponse.json({ error: 'Failed to delete routine' }, { status: 500 })
  }
}
