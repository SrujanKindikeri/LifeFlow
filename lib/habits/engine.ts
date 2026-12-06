import {
  addDaysYmd,
  diffDaysYmd,
  formatYmdInTimezone,
  getDayOfWeekYmd,
  getWeekBoundsForDate,
  isValidHm,
  isValidIanaTimezone,
  isValidYmd,
} from '@/lib/calendar/engine'

export { addDaysYmd, formatYmdInTimezone, getDayOfWeekYmd, getWeekBoundsForDate, isValidHm, isValidIanaTimezone, isValidYmd }

export type HabitCategory =
  | 'health'
  | 'fitness'
  | 'learning'
  | 'mindfulness'
  | 'productivity'
  | 'sleep'
  | 'nutrition'
  | 'other'

export type HabitScheduleType = 'daily' | 'weekdays' | 'custom'
export type HabitLogStatus = 'completed' | 'skipped'
export type RoutineTimeOfDay = 'morning' | 'evening' | 'custom'
export type RoutineActivityStatus = 'completed' | 'skipped' | 'missed'

export const HABIT_CATEGORY_META: Record<
  HabitCategory,
  { label: string; color: string; emoji: string }
> = {
  health: { label: 'Health', color: '#10b981', emoji: '💚' },
  fitness: { label: 'Fitness', color: '#f97316', emoji: '🏃' },
  learning: { label: 'Learning', color: '#6366f1', emoji: '📚' },
  mindfulness: { label: 'Mindfulness', color: '#8b5cf6', emoji: '🧘' },
  productivity: { label: 'Productivity', color: '#2563eb', emoji: '⚡' },
  sleep: { label: 'Sleep', color: '#0ea5e9', emoji: '😴' },
  nutrition: { label: 'Nutrition', color: '#84cc16', emoji: '🥗' },
  other: { label: 'Other', color: '#64748b', emoji: '⭐' },
}

export const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

export interface HabitLike {
  _id: string
  name: string
  icon: string
  description?: string
  category?: HabitCategory | string
  frequency: 'daily' | 'weekly'
  scheduleType?: HabitScheduleType
  scheduledDays?: number[]
  intervalDays?: number
  target: number
  startDate?: string
  paused?: boolean
  preferredTime?: string
  reminderEnabled?: boolean
  reminderTime?: string
  routineId?: string | null
  createdAt?: string
}

export interface HabitLogLike {
  _id?: string
  habitId: string
  date: string
  completed: boolean
  status?: HabitLogStatus
  value?: number
  note?: string
}

export interface RoutineActivityItem {
  id: string
  title: string
  icon?: string
  durationMinutes?: number
  preferredTime?: string
  order: number
  habitId?: string
}

export interface RoutineLike {
  _id: string
  name: string
  type: RoutineTimeOfDay
  description?: string
  icon?: string
  preferredTime?: string
  reminderEnabled?: boolean
  reminderTime?: string
  scheduledDays?: number[]
  paused?: boolean
  activities: RoutineActivityItem[]
}

export interface RoutineActivityLogEntry {
  activityId: string
  status: RoutineActivityStatus
  completedAt?: string
  note?: string
}

export interface RoutineLogLike {
  _id?: string
  routineId: string
  date: string
  entries: RoutineActivityLogEntry[]
}

export interface HabitStats {
  habitId: string
  currentStreak: number
  longestStreak: number
  totalCompletedDays: number
  missedDays: number
  scheduledDaysCount: number
  completionPercentage: number
  completedToday: boolean
  skippedToday: boolean
  scheduledToday: boolean
  todayStatus: 'completed' | 'skipped' | 'pending' | 'unscheduled' | 'paused'
  todayNote?: string
  todayValue?: number
}

export interface DailyReportPoint {
  date: string
  scheduled: number
  completed: number
  skipped: number
  missed: number
  percentage: number
}

export interface WeeklyHabitReport {
  weekStart: string
  weekEnd: string
  totalScheduledOccurrences: number
  completedOccurrences: number
  skippedOccurrences: number
  missedOccurrences: number
  completionPercentage: number
  dailyBreakdown: DailyReportPoint[]
  bestPerformingHabits: Array<{
    habitId: string
    name: string
    icon: string
    completionPercentage: number
    completed: number
    scheduled: number
    currentStreak: number
  }>
  habitsNeedingAttention: Array<{
    habitId: string
    name: string
    icon: string
    completionPercentage: number
    missed: number
    scheduled: number
  }>
}

export interface RoutineDailyProgress {
  routineId: string
  date: string
  totalActivities: number
  completedCount: number
  skippedCount: number
  missedCount: number
  percentage: number
  completedToday: boolean
  activityStatuses: Record<string, RoutineActivityStatus | 'pending'>
}

export function getEffectiveStartDate(habit: HabitLike, fallbackYmd?: string): string {
  if (habit.startDate && isValidYmd(habit.startDate)) {
    return habit.startDate
  }
  if (habit.createdAt && isValidYmd(habit.createdAt.slice(0, 10))) {
    return habit.createdAt.slice(0, 10)
  }
  return fallbackYmd ?? '2026-01-01'
}

export function isHabitScheduledOnDate(habit: HabitLike, ymd: string): boolean {
  if (!isValidYmd(ymd)) return false
  const start = getEffectiveStartDate(habit, ymd)
  if (ymd < start) return false

  const sched = habit.scheduleType ?? (habit.frequency === 'weekly' ? 'custom' : 'daily')

  if (sched === 'daily') {
    return true
  }

  const dow = getDayOfWeekYmd(ymd)

  if (sched === 'weekdays') {
    const days = Array.isArray(habit.scheduledDays) ? habit.scheduledDays : [1, 2, 3, 4, 5]
    return days.includes(dow)
  }

  // 'custom'
  if (Array.isArray(habit.scheduledDays) && habit.scheduledDays.length > 0) {
    return habit.scheduledDays.includes(dow)
  }

  const interval = habit.intervalDays && habit.intervalDays > 1 ? habit.intervalDays : 0
  if (interval > 1) {
    return diffDaysYmd(start, ymd) % interval === 0
  }

  if (habit.frequency === 'weekly') {
    return dow === getDayOfWeekYmd(start)
  }

  return true
}

export function isRoutineScheduledOnDate(routine: RoutineLike, ymd: string): boolean {
  if (!isValidYmd(ymd) || routine.paused) return false
  if (!Array.isArray(routine.scheduledDays) || routine.scheduledDays.length === 0) {
    return true
  }
  return routine.scheduledDays.includes(getDayOfWeekYmd(ymd))
}

function buildNormalizedLogMap(logs: HabitLogLike[], todayYmd: string): Map<string, HabitLogLike> {
  const map = new Map<string, HabitLogLike>()
  for (const l of logs) {
    if (!isValidYmd(l.date) || l.date > todayYmd) continue // Future dates never count
    const existing = map.get(l.date)
    const isComp = l.status === 'completed' || (l.status !== 'skipped' && l.completed)
    if (!existing) {
      map.set(l.date, {
        ...l,
        completed: isComp,
        status: l.status ?? (isComp ? 'completed' : undefined),
      })
    } else if (isComp && !existing.completed) {
      map.set(l.date, {
        ...l,
        completed: true,
        status: 'completed',
      })
    }
  }
  return map
}

export function calculateHabitStats(
  habit: HabitLike,
  logsForHabit: HabitLogLike[],
  todayYmd: string,
): HabitStats {
  const logMap = buildNormalizedLogMap(logsForHabit, todayYmd)

  const todayLog = logMap.get(todayYmd)
  const completedToday = Boolean(todayLog && (todayLog.completed || todayLog.status === 'completed'))
  const skippedToday = Boolean(todayLog && todayLog.status === 'skipped' && !completedToday)
  const scheduledToday = !habit.paused && isHabitScheduledOnDate(habit, todayYmd)

  let earliestLogYmd: string | undefined
  let totalCompletedDays = 0
  for (const [d, log] of logMap.entries()) {
    if (log.completed || log.status === 'completed') {
      totalCompletedDays++
    }
    if (!earliestLogYmd || d < earliestLogYmd) {
      earliestLogYmd = d
    }
  }

  let effectiveStart = getEffectiveStartDate(habit, earliestLogYmd ?? addDaysYmd(todayYmd, -29))
  if (earliestLogYmd && earliestLogYmd < effectiveStart && !habit.startDate) {
    effectiveStart = earliestLogYmd
  }

  // Cap evaluation window at 730 days to keep CPU bounded on very old accounts
  const floorYmd = addDaysYmd(todayYmd, -730)
  if (effectiveStart < floorYmd) {
    effectiveStart = floorYmd
  }

  let runningStreak = 0
  let longestStreak = 0
  let scheduledDaysCount = 0
  let completedOnScheduled = 0
  let missedDays = 0

  if (effectiveStart <= todayYmd) {
    const span = diffDaysYmd(effectiveStart, todayYmd)
    for (let i = 0; i <= span; i++) {
      const d = addDaysYmd(effectiveStart, i)
      const scheduled = isHabitScheduledOnDate(habit, d)
      const log = logMap.get(d)
      const done = Boolean(log && (log.completed || log.status === 'completed'))

      if (!scheduled) {
        // Unscheduled days never break streaks; bonus completions still count in totalCompletedDays
        continue
      }

      if (d < todayYmd) {
        scheduledDaysCount++
        if (done) {
          completedOnScheduled++
          runningStreak++
          if (runningStreak > longestStreak) longestStreak = runningStreak
        } else {
          missedDays++
          runningStreak = 0
        }
      } else if (d === todayYmd) {
        scheduledDaysCount++
        if (done) {
          completedOnScheduled++
          runningStreak++
          if (runningStreak > longestStreak) longestStreak = runningStreak
        }
        // If today is scheduled and pending, do NOT reset runningStreak yet (day isn't over!)
      }
    }
  }

  // Current streak: if today is pending (not completed, not skipped), streak is runningStreak up to yesterday.
  // If today is skipped, streak breaks unless completed.
  const currentStreak = skippedToday && scheduledToday ? 0 : runningStreak
  const denominator = completedToday ? scheduledDaysCount : Math.max(0, scheduledDaysCount - (scheduledToday ? 1 : 0))
  const completionPercentage =
    denominator > 0 ? Math.min(100, Math.round((completedOnScheduled / denominator) * 100)) : completedToday ? 100 : 0

  let todayStatus: HabitStats['todayStatus'] = 'pending'
  if (habit.paused) {
    todayStatus = 'paused'
  } else if (completedToday) {
    todayStatus = 'completed'
  } else if (skippedToday) {
    todayStatus = 'skipped'
  } else if (!scheduledToday) {
    todayStatus = 'unscheduled'
  }

  return {
    habitId: habit._id,
    currentStreak,
    longestStreak: Math.max(longestStreak, currentStreak),
    totalCompletedDays,
    missedDays,
    scheduledDaysCount,
    completionPercentage,
    completedToday,
    skippedToday,
    scheduledToday,
    todayStatus,
    todayNote: todayLog?.note,
    todayValue: todayLog?.value,
  }
}

export function calculateWeeklyReport(
  habits: HabitLike[],
  logs: HabitLogLike[],
  todayYmd: string,
  referenceDateYmd?: string,
): WeeklyHabitReport {
  const bounds = getWeekBoundsForDate(referenceDateYmd ?? todayYmd)
  const logsByHabit = new Map<string, HabitLogLike[]>()
  for (const l of logs) {
    if (!isValidYmd(l.date) || l.date > todayYmd) continue
    const arr = logsByHabit.get(l.habitId) ?? []
    arr.push(l)
    logsByHabit.set(l.habitId, arr)
  }

  const dailyBreakdown: DailyReportPoint[] = []
  let totalScheduledOccurrences = 0
  let completedOccurrences = 0
  let skippedOccurrences = 0
  let missedOccurrences = 0

  const perHabitWeek = new Map<
    string,
    { scheduled: number; completed: number; skipped: number; missed: number }
  >()
  for (const h of habits) {
    perHabitWeek.set(h._id, { scheduled: 0, completed: 0, skipped: 0, missed: 0 })
  }

  for (const d of bounds.dates) {
    let dayScheduled = 0
    let dayCompleted = 0
    let daySkipped = 0
    let dayMissed = 0

    for (const h of habits) {
      if (h.paused) continue
      if (!isHabitScheduledOnDate(h, d)) continue

      dayScheduled++
      const hBucket = perHabitWeek.get(h._id)!
      hBucket.scheduled++

      const hLogs = logsByHabit.get(h._id) ?? []
      const match = hLogs.find((l) => l.date === d)
      if (match && (match.completed || match.status === 'completed')) {
        dayCompleted++
        hBucket.completed++
      } else if (match && match.status === 'skipped') {
        daySkipped++
        hBucket.skipped++
      } else if (d < todayYmd) {
        dayMissed++
        hBucket.missed++
      }
    }

    totalScheduledOccurrences += dayScheduled
    completedOccurrences += dayCompleted
    skippedOccurrences += daySkipped
    missedOccurrences += dayMissed

    dailyBreakdown.push({
      date: d,
      scheduled: dayScheduled,
      completed: dayCompleted,
      skipped: daySkipped,
      missed: dayMissed,
      percentage: dayScheduled > 0 ? Math.round((dayCompleted / dayScheduled) * 100) : 0,
    })
  }

  // Denominator for completion % only penalizes days <= todayYmd (past missed + today completed)
  const elapsedOccurrences = completedOccurrences + skippedOccurrences + missedOccurrences
  const completionPercentage =
    elapsedOccurrences > 0
      ? Math.round((completedOccurrences / elapsedOccurrences) * 100)
      : totalScheduledOccurrences > 0 && completedOccurrences > 0
        ? 100
        : 0

  const habitSummaries = habits
    .filter((h) => !h.paused && (perHabitWeek.get(h._id)?.scheduled ?? 0) > 0)
    .map((h) => {
      const b = perHabitWeek.get(h._id)!
      const stats = calculateHabitStats(h, logsByHabit.get(h._id) ?? [], todayYmd)
      const denom = b.completed + b.skipped + b.missed
      const pct = denom > 0 ? Math.round((b.completed / denom) * 100) : b.completed > 0 ? 100 : 0
      return {
        habitId: h._id,
        name: h.name,
        icon: h.icon,
        completionPercentage: pct,
        completed: b.completed,
        scheduled: b.scheduled,
        missed: b.missed,
        currentStreak: stats.currentStreak,
      }
    })

  const bestPerformingHabits = [...habitSummaries]
    .filter((s) => s.completed > 0)
    .sort((a, b) => b.completionPercentage - a.completionPercentage || b.completed - a.completed)
    .slice(0, 3)

  const habitsNeedingAttention = [...habitSummaries]
    .filter((s) => s.missed > 0 || s.completionPercentage < 70)
    .sort((a, b) => a.completionPercentage - b.completionPercentage || b.missed - a.missed)
    .slice(0, 3)

  return {
    weekStart: bounds.start,
    weekEnd: bounds.end,
    totalScheduledOccurrences,
    completedOccurrences,
    skippedOccurrences,
    missedOccurrences,
    completionPercentage,
    dailyBreakdown,
    bestPerformingHabits,
    habitsNeedingAttention,
  }
}

export function computeRoutineProgress(
  routine: RoutineLike,
  logForDate: RoutineLogLike | undefined,
  dateYmd: string,
  todayYmd: string,
): RoutineDailyProgress {
  const totalActivities = routine.activities.length
  const entryMap = new Map<string, RoutineActivityLogEntry>()
  for (const e of logForDate?.entries ?? []) {
    entryMap.set(e.activityId, e)
  }

  let completedCount = 0
  let skippedCount = 0
  let missedCount = 0
  const activityStatuses: Record<string, RoutineActivityStatus | 'pending'> = {}

  const isPastDay = dateYmd < todayYmd

  for (const act of routine.activities) {
    const entry = entryMap.get(act.id)
    if (entry?.status === 'completed') {
      completedCount++
      activityStatuses[act.id] = 'completed'
    } else if (entry?.status === 'skipped') {
      skippedCount++
      activityStatuses[act.id] = 'skipped'
    } else if (entry?.status === 'missed' || isPastDay) {
      missedCount++
      activityStatuses[act.id] = 'missed'
    } else {
      activityStatuses[act.id] = 'pending'
    }
  }

  const percentage =
    totalActivities > 0 ? Math.round((completedCount / totalActivities) * 100) : 0

  return {
    routineId: routine._id,
    date: dateYmd,
    totalActivities,
    completedCount,
    skippedCount,
    missedCount,
    percentage,
    completedToday: totalActivities > 0 && completedCount + skippedCount === totalActivities && completedCount > 0,
    activityStatuses,
  }
}
