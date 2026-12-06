import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import {
  addDaysYmd,
  calculateHabitStats,
  calculateWeeklyReport,
  computeRoutineProgress,
  isValidYmd,
  type HabitLike,
  type HabitLogLike,
  type RoutineLike,
  type RoutineLogLike,
} from '@/lib/habits/engine'
import {
  resolveUserTimezoneAndToday,
  serializeHabit,
  serializeHabitLog,
  serializeRoutine,
  serializeRoutineLog,
} from '@/lib/habits/server'
import Habit from '@/models/Habit'
import HabitLog from '@/models/HabitLog'
import Routine from '@/models/Routine'
import RoutineLog from '@/models/RoutineLog'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const { searchParams } = new URL(req.url)
    const tzParam = searchParams.get('tz')
    const weekDateParam = searchParams.get('weekDate')

    const { timezone, todayYmd } = await resolveUserTimezoneAndToday(userId, tzParam)
    const refWeekDate = weekDateParam && isValidYmd(weekDateParam) ? weekDateParam : todayYmd
    const floorDate = addDaysYmd(todayYmd, -365)

    const [habitDocs, habitLogDocs, routineDocs, routineLogDocs] = await Promise.all([
      Habit.find({ userId }).sort({ createdAt: 1 }).lean(),
      HabitLog.find({ userId, date: { $gte: floorDate, $lte: todayYmd } }).lean(),
      Routine.find({ userId }).sort({ createdAt: 1 }).lean(),
      RoutineLog.find({ userId, date: { $gte: addDaysYmd(todayYmd, -30), $lte: todayYmd } }).lean(),
    ])

    const habits = habitDocs.map(serializeHabit) as HabitLike[]
    const habitLogs = habitLogDocs.map(serializeHabitLog) as HabitLogLike[]
    const routines = routineDocs.map(serializeRoutine) as RoutineLike[]
    const routineLogs = routineLogDocs.map(serializeRoutineLog) as RoutineLogLike[]

    const habitStats = habits.map((h) =>
      calculateHabitStats(
        h,
        habitLogs.filter((l) => l.habitId === h._id),
        todayYmd,
      ),
    )

    const weeklyReport = calculateWeeklyReport(habits, habitLogs, todayYmd, refWeekDate)

    const routineProgress = routines.map((r) => {
      const todayLog = routineLogs.find((l) => l.routineId === r._id && l.date === todayYmd)
      return computeRoutineProgress(r, todayLog, todayYmd, todayYmd)
    })

    return NextResponse.json({
      timezone,
      today: todayYmd,
      habitStats,
      weeklyReport,
      routineProgress,
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[habits stats GET]', error)
    return NextResponse.json({ error: 'Failed to compute habit stats' }, { status: 500 })
  }
}
