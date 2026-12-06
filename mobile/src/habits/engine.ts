import {
  addDaysYmd,
  diffDaysYmd,
  formatYmdLocal,
  getDowYmd,
  isValidYmd,
  localDateTimeToUtcMs,
} from '../calendar/engine'
import type {
  HabitCategory,
  HabitLogRecord,
  HabitRecord,
  RoutineLogRecord,
  RoutineRecord,
} from '../types'

export { addDaysYmd, formatYmdLocal as formatYmdInTz }

export const MOBILE_HABIT_CATEGORIES: Array<{ key: HabitCategory; label: string; emoji: string; color: string }> = [
  { key: 'health', label: 'Health', emoji: '💚', color: '#10b981' },
  { key: 'fitness', label: 'Fitness', emoji: '🏃', color: '#f97316' },
  { key: 'learning', label: 'Learning', emoji: '📚', color: '#6366f1' },
  { key: 'mindfulness', label: 'Mindfulness', emoji: '🧘', color: '#8b5cf6' },
  { key: 'productivity', label: 'Productivity', emoji: '⚡', color: '#2563eb' },
  { key: 'sleep', label: 'Sleep', emoji: '😴', color: '#0ea5e9' },
  { key: 'nutrition', label: 'Nutrition', emoji: '🥗', color: '#84cc16' },
  { key: 'other', label: 'Other', emoji: '⭐', color: '#64748b' },
]

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const

export function isMobileHabitScheduledOnDate(habit: HabitRecord, ymd: string): boolean {
  if (!isValidYmd(ymd)) return false
  const start = habit.startDate && isValidYmd(habit.startDate)
    ? habit.startDate
    : habit.createdAt?.slice(0, 10) || ymd
  if (ymd < start) return false
  const sched = habit.scheduleType ?? (habit.frequency === 'weekly' ? 'custom' : 'daily')
  if (sched === 'daily') return true
  const dow = getDowYmd(ymd)
  if (sched === 'weekdays') {
    const days = Array.isArray(habit.scheduledDays) ? habit.scheduledDays : [1, 2, 3, 4, 5]
    return days.includes(dow)
  }
  if (Array.isArray(habit.scheduledDays) && habit.scheduledDays.length > 0) {
    return habit.scheduledDays.includes(dow)
  }
  if (habit.intervalDays && habit.intervalDays > 1) {
    return diffDaysYmd(start, ymd) % habit.intervalDays === 0
  }
  return habit.frequency === 'weekly' ? dow === getDowYmd(start) : true
}

export function calculateMobileHabitStats(habit: HabitRecord, logs: HabitLogRecord[], todayYmd: string) {
  const byDate = new Map<string, HabitLogRecord>()
  for (const l of logs) {
    if (l.habitId !== habit._id || !isValidYmd(l.date) || l.date > todayYmd) continue
    const prev = byDate.get(l.date)
    const isDone = l.status === 'completed' || (l.status !== 'skipped' && l.completed)
    if (!prev || (isDone && !prev.completed)) {
      byDate.set(l.date, { ...l, completed: isDone })
    }
  }

  let earliest: string | undefined
  let totalCompleted = 0
  for (const [d, l] of byDate.entries()) {
    if (l.completed || l.status === 'completed') totalCompleted++
    if (!earliest || d < earliest) earliest = d
  }

  let start = habit.startDate && isValidYmd(habit.startDate)
    ? habit.startDate
    : earliest || habit.createdAt?.slice(0, 10) || addDaysYmd(todayYmd, -29)
  const floor = addDaysYmd(todayYmd, -365)
  if (start < floor) start = floor

  let running = 0
  let longest = 0
  let scheduledCount = 0
  let completedScheduled = 0
  let missed = 0

  if (start <= todayYmd) {
    const span = diffDaysYmd(start, todayYmd)
    for (let i = 0; i <= span; i++) {
      const d = addDaysYmd(start, i)
      if (!isMobileHabitScheduledOnDate(habit, d)) continue
      const log = byDate.get(d)
      const done = Boolean(log && (log.completed || log.status === 'completed'))
      scheduledCount++
      if (d < todayYmd) {
        if (done) {
          completedScheduled++
          running++
          if (running > longest) longest = running
        } else {
          missed++
          running = 0
        }
      } else if (done) {
        completedScheduled++
        running++
        if (running > longest) longest = running
      }
    }
  }

  const todayLog = byDate.get(todayYmd)
  const completedToday = Boolean(todayLog && (todayLog.completed || todayLog.status === 'completed'))
  const skippedToday = Boolean(todayLog && todayLog.status === 'skipped' && !completedToday)
  const scheduledToday = !habit.paused && isMobileHabitScheduledOnDate(habit, todayYmd)
  const currentStreak = skippedToday && scheduledToday ? 0 : running
  const denom = completedToday ? scheduledCount : Math.max(0, scheduledCount - (scheduledToday ? 1 : 0))

  return {
    currentStreak,
    longestStreak: Math.max(longest, currentStreak),
    totalCompleted,
    missedDays: missed,
    completionPercentage: denom > 0 ? Math.min(100, Math.round((completedScheduled / denom) * 100)) : completedToday ? 100 : 0,
    completedToday,
    skippedToday,
    scheduledToday,
    todayNote: todayLog?.note,
  }
}

export function calculateMobileWeeklyReport(habits: HabitRecord[], logs: HabitLogRecord[], todayYmd: string) {
  const dow = getDowYmd(todayYmd)
  const offsetToMon = dow === 0 ? -6 : 1 - dow
  const weekStart = addDaysYmd(todayYmd, offsetToMon)
  let scheduled = 0
  let completed = 0
  let missed = 0

  for (let i = 0; i < 7; i++) {
    const d = addDaysYmd(weekStart, i)
    for (const h of habits) {
      if (h.paused || !isMobileHabitScheduledOnDate(h, d)) continue
      scheduled++
      const log = logs.find((l) => l.habitId === h._id && l.date === d)
      if (log && (log.completed || log.status === 'completed')) {
        completed++
      } else if (d < todayYmd && !(log && log.status === 'skipped')) {
        missed++
      }
    }
  }
  const elapsed = completed + missed
  return {
    weekStart,
    weekEnd: addDaysYmd(weekStart, 6),
    scheduled,
    completed,
    missed,
    percentage: elapsed > 0 ? Math.round((completed / elapsed) * 100) : completed > 0 ? 100 : 0,
  }
}

export function computeMobileRoutineProgress(routine: RoutineRecord, log: RoutineLogRecord | undefined) {
  const total = routine.activities.length
  const completedCount = routine.activities.filter((a) =>
    log?.entries.some((e) => e.activityId === a.id && e.status === 'completed'),
  ).length
  const percentage = total > 0 ? Math.round((completedCount / total) * 100) : 0
  return { total, completedCount, percentage }
}

export async function syncDeviceHabitAndRoutineReminders(
  habits: HabitRecord[],
  routines: RoutineRecord[],
  timezone = 'Asia/Kolkata',
): Promise<void> {
  try {
    const rn = await import('react-native')
    if (rn.Platform.OS !== 'android') return
    const { scheduleLocalAndroidReminder, cancelLocalAndroidReminder } = await import('../notifications/push')

    const nowMs = Date.now()
    const todayYmd = formatYmdLocal(new Date(), timezone)
    const tomorrowYmd = addDaysYmd(todayYmd, 1)

    for (const h of habits) {
      const alarmKey = `habit:${h._id}`
      if (h.paused || !h.reminderEnabled) {
        await cancelLocalAndroidReminder(alarmKey)
        continue
      }
      const hm = h.reminderTime || h.preferredTime || '09:00'
      let targetDate = todayYmd
      let triggerMs = localDateTimeToUtcMs(targetDate, hm, timezone)
      if (triggerMs <= nowMs + 15_000) {
        targetDate = tomorrowYmd
        triggerMs = localDateTimeToUtcMs(targetDate, hm, timezone)
      }
      if (isMobileHabitScheduledOnDate(h, targetDate)) {
        await scheduleLocalAndroidReminder({
          id: alarmKey,
          title: `Habit: ${h.icon} ${h.name}`,
          body: h.description || `Time for your habit (${hm})`,
          triggerAtMs: triggerMs,
          data: { url: '/habits' },
        })
      }
    }

    for (const r of routines) {
      const alarmKey = `routine:${r._id}`
      if (r.paused || !r.reminderEnabled) {
        await cancelLocalAndroidReminder(alarmKey)
        continue
      }
      const hm = r.reminderTime || r.preferredTime || (r.type === 'evening' ? '21:00' : '07:30')
      let targetDate = todayYmd
      let triggerMs = localDateTimeToUtcMs(targetDate, hm, timezone)
      if (triggerMs <= nowMs + 15_000) {
        targetDate = tomorrowYmd
        triggerMs = localDateTimeToUtcMs(targetDate, hm, timezone)
      }
      await scheduleLocalAndroidReminder({
        id: alarmKey,
        title: `${r.icon} ${r.name}`,
        body: `Time for your ${r.type} routine (${hm})`,
        triggerAtMs: triggerMs,
        data: { url: '/habits' },
      })
    }
  } catch {
    // Running outside React Native Android runtime (e.g. Vitest)
  }
}
