import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { habitSchema } from '@/lib/validations'
import { serializeHabit, resolveUserTimezoneAndToday } from '@/lib/habits/server'
import Habit from '@/models/Habit'
import { enforceFeatureEnabled } from '@/lib/features/server'

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const { userId } = auth
    await connectDB()
    const blocked = await enforceFeatureEnabled({ userId, lifeFlowId: auth.lifeFlowId, featureKey: 'habits', headers: req.headers })
    if (blocked) return blocked

    const habits = await Habit.find({ userId }).sort({ createdAt: 1 }).lean()

    return NextResponse.json({ habits: habits.map(serializeHabit) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[habits GET]', error)
    return NextResponse.json({ error: 'Failed to fetch habits' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()

    const parsed = habitSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const { todayYmd } = await resolveUserTimezoneAndToday(userId)

    const habit = await Habit.create({
      ...parsed.data,
      startDate: parsed.data.startDate ?? todayYmd,
      userId,
      lifeFlowId,
    })

    return NextResponse.json({ habit: serializeHabit(habit) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[habits POST]', error)
    return NextResponse.json({ error: 'Failed to create habit' }, { status: 500 })
  }
}
