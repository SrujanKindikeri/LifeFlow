import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { routineSchema } from '@/lib/validations'
import { serializeRoutine } from '@/lib/habits/server'
import Routine from '@/models/Routine'

export async function GET() {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const routines = await Routine.find({ userId }).sort({ createdAt: 1 }).lean()
    return NextResponse.json({ routines: routines.map(serializeRoutine) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[routines GET]', error)
    return NextResponse.json({ error: 'Failed to fetch routines' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()

    const parsed = routineSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()

    const normalizedActivities = parsed.data.activities.map((a, idx) => ({
      ...a,
      order: typeof a.order === 'number' ? a.order : idx,
    }))

    const routine = await Routine.create({
      ...parsed.data,
      activities: normalizedActivities,
      userId,
      lifeFlowId,
    })

    return NextResponse.json({ routine: serializeRoutine(routine) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[routines POST]', error)
    return NextResponse.json({ error: 'Failed to create routine' }, { status: 500 })
  }
}
