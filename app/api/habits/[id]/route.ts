import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { habitPatchSchema } from '@/lib/validations'
import { serializeHabit } from '@/lib/habits/server'
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid habit ID' }, { status: 400 })
    }

    const body = await req.json()
    const parsed = habitPatchSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()

    const habit = await Habit.findOneAndUpdate(
      { _id: id, userId },
      { $set: parsed.data, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' }
    )

    if (!habit) {
      return NextResponse.json({ error: 'Habit not found' }, { status: 404 })
    }

    return NextResponse.json({ habit: serializeHabit(habit) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[habit PATCH]', error)
    return NextResponse.json({ error: 'Failed to update habit' }, { status: 500 })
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
      return NextResponse.json({ error: 'Invalid habit ID' }, { status: 400 })
    }
    await connectDB()

    const habit = await Habit.findOneAndDelete({ _id: id, userId })
    if (!habit) {
      return NextResponse.json({ error: 'Habit not found' }, { status: 404 })
    }

    const logs = await HabitLog.find({ habitId: id, userId }).select('_id').lean()
    await HabitLog.deleteMany({ habitId: id, userId })
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'habit', entityId: id })
    for (const l of logs) {
      await recordTombstone({ userId, entityType: 'habitLog', entityId: l._id.toString() })
    }

    return NextResponse.json({ message: 'Habit deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[habit DELETE]', error)
    return NextResponse.json({ error: 'Failed to delete habit' }, { status: 500 })
  }
}
