/**
 * lib/calendar/engine.ts — Shared timezone, recurrence, and calendar aggregation helpers.
 *
 * Designed as zero-dependency isomorphic TypeScript so it runs identically on:
 *   - Next.js Node server (API routes & notificationScheduler)
 *   - Web browser / Dexie offline calendar views
 *   - Tests
 */

export type CalendarCategory =
  | 'personal'
  | 'class'
  | 'meeting'
  | 'appointment'
  | 'deadline'
  | 'work'
  | 'health'
  | 'other'

export type CalendarSourceType =
  | 'calendar_event'
  | 'task'
  | 'habit'
  | 'money'
  | 'group_bill'
  | 'subscription'
  | 'goal'
  | 'project'

export type RecurrenceFrequency = 'none' | 'daily' | 'weekly' | 'monthly' | 'custom'

export interface RecurrenceRuleInput {
  frequency: RecurrenceFrequency
  interval?: number
  daysOfWeek?: number[]
  endDate?: string | null
  count?: number | null
}

export interface CalendarAttendeeInput {
  name: string
  email?: string
  personId?: string
  lifeFlowId?: string
}

export interface CalendarEventRecordLike {
  _id: string
  userId?: string
  title: string
  description?: string
  category: CalendarCategory
  color?: string
  location?: string
  startAt?: string | Date
  endAt?: string | Date
  startDate: string
  endDate: string
  startTime?: string
  endTime?: string
  allDay: boolean
  timezone: string
  attendees?: CalendarAttendeeInput[]
  recurrence?: RecurrenceRuleInput
  excludedDates?: string[]
  seriesMasterId?: string | null
  occurrenceDate?: string | null
  reminderMinutesBefore?: number[]
  remindersSent?: string[]
  lastReminderStatus?: string | null
  lastReminderAt?: string | Date | null
  serverRevision?: number
  createdAt?: string | Date
  updatedAt?: string | Date
}

export interface UnifiedCalendarItem {
  /** Unique per rendered occurrence, e.g. "<masterId>::2026-12-08" or "task::<taskId>::2026-12-08" */
  occurrenceId: string
  /** Underlying entity ID */
  id: string
  date: string
  endDate?: string
  type: CalendarSourceType
  category: string
  title: string
  description?: string
  location?: string
  startTime?: string
  endTime?: string
  allDay?: boolean
  timezone?: string
  color: string
  status?: string
  overdue?: boolean
  isRecurring?: boolean
  recurrence?: RecurrenceRuleInput
  occurrenceDate?: string
  seriesMasterId?: string | null
  reminderMinutesBefore?: number[]
  lastReminderStatus?: string | null
  attendees?: CalendarAttendeeInput[]
  metadata?: Record<string, unknown>
}

export const CALENDAR_CATEGORY_META: Record<
  CalendarCategory,
  { label: string; color: string; bgTint: string }
> = {
  personal:    { label: 'Personal',    color: '#2563eb', bgTint: 'rgba(37, 99, 235, 0.12)' },
  class:       { label: 'Class',       color: '#7c3aed', bgTint: 'rgba(124, 58, 237, 0.12)' },
  meeting:     { label: 'Meeting',     color: '#0891b2', bgTint: 'rgba(8, 145, 178, 0.12)' },
  appointment: { label: 'Appointment', color: '#db2777', bgTint: 'rgba(219, 39, 119, 0.12)' },
  deadline:    { label: 'Deadline',    color: '#dc2626', bgTint: 'rgba(220, 38, 38, 0.12)' },
  work:        { label: 'Work',        color: '#4f46e5', bgTint: 'rgba(79, 70, 229, 0.12)' },
  health:      { label: 'Health',      color: '#059669', bgTint: 'rgba(5, 150, 105, 0.12)' },
  other:       { label: 'Other',       color: '#64748b', bgTint: 'rgba(100, 116, 139, 0.12)' },
}

export const SOURCE_COLORS: Record<CalendarSourceType, string> = {
  calendar_event: '#2563eb',
  task: '#3b82f6',
  habit: '#f97316',
  money: '#10b981',
  group_bill: '#0ea5e9',
  subscription: '#8b5cf6',
  goal: '#6366f1',
  project: '#ec4899',
}

export function resolveEventColor(category: CalendarCategory | string, customColor?: string): string {
  if (customColor && /^#[0-9a-fA-F]{6}$/.test(customColor)) {
    return customColor
  }
  return CALENDAR_CATEGORY_META[category as CalendarCategory]?.color ?? CALENDAR_CATEGORY_META.personal.color
}

// ─── Date & Timezone Helpers ──────────────────────────────────────────────────

export function isValidYmd(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  )
}

export function isValidHm(hm: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(hm)
}

export function isValidIanaTimezone(tz: string): boolean {
  if (!tz || typeof tz !== 'string') return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date())
    return true
  } catch {
    return false
  }
}

export function formatYmdInTimezone(date: Date, timezone = 'Asia/Kolkata'): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date)
    const y = parts.find((p) => p.type === 'year')?.value
    const m = parts.find((p) => p.type === 'month')?.value
    const d = parts.find((p) => p.type === 'day')?.value
    if (y && m && d) return `${y}-${m}-${d}`
  } catch {
    // Fallback below
  }
  return date.toISOString().slice(0, 10)
}

/**
 * Convert a local YYYY-MM-DD + HH:MM in a given IANA timezone to the exact UTC Date.
 * Uses iterative timezone-part correction so DST boundaries are accurate.
 */
export function localDateTimeToUtc(ymd: string, hm: string, timezone = 'Asia/Kolkata'): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  const [hh, mm] = hm.split(':').map(Number)
  const naiveUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0)
  if (!isValidIanaTimezone(timezone)) {
    return new Date(naiveUtcMs)
  }

  // Probe offset twice to converge even across DST transitions
  let guess = naiveUtcMs
  for (let i = 0; i < 2; i += 1) {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    }).formatToParts(new Date(guess))
    const py = Number(parts.find((p) => p.type === 'year')?.value ?? y)
    const pm = Number(parts.find((p) => p.type === 'month')?.value ?? m)
    const pd = Number(parts.find((p) => p.type === 'day')?.value ?? d)
    const phRaw = Number(parts.find((p) => p.type === 'hour')?.value ?? hh)
    const ph = phRaw === 24 ? 0 : phRaw
    const pmin = Number(parts.find((p) => p.type === 'minute')?.value ?? mm)
    const renderedNaiveMs = Date.UTC(py, pm - 1, pd, ph, pmin, 0, 0)
    const diffMs = naiveUtcMs - renderedNaiveMs
    guess += diffMs
    if (diffMs === 0) break
  }
  return new Date(guess)
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  const yy = dt.getUTCFullYear()
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const dd = String(dt.getUTCDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

export function addMonthsYmd(ymd: string, deltaMonths: number, anchorDay?: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const targetDay = anchorDay ?? d
  const firstOfTarget = new Date(Date.UTC(y, m - 1 + deltaMonths, 1))
  const targetYear = firstOfTarget.getUTCFullYear()
  const targetMonth = firstOfTarget.getUTCMonth()
  const maxDayInTarget = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate()
  const clampedDay = Math.min(targetDay, maxDayInTarget)
  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`
}

/** Returns 0 = Sunday .. 6 = Saturday */
export function getDayOfWeekYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function diffDaysYmd(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.split('-').map(Number)
  const [ty, tm, td] = toYmd.split('-').map(Number)
  const a = Date.UTC(fy, fm - 1, fd)
  const b = Date.UTC(ty, tm - 1, td)
  return Math.round((b - a) / 86_400_000)
}

export function getWeekBoundsForDate(ymd: string): { start: string; end: string; dates: string[] } {
  const dow = getDayOfWeekYmd(ymd) // 0=Sun..6=Sat
  const offsetFromMon = dow === 0 ? 6 : dow - 1
  const start = addDaysYmd(ymd, -offsetFromMon)
  const dates = Array.from({ length: 7 }, (_, idx) => addDaysYmd(start, idx))
  return { start, end: dates[6], dates }
}

// ─── Recurrence Expansion ─────────────────────────────────────────────────────

const MAX_OCCURRENCE_ITERATIONS = 500

export function computeEventDurationDays(startDate: string, endDate: string): number {
  return Math.max(0, diffDaysYmd(startDate, endDate))
}

/**
 * Expand a single CalendarEvent (or recurring master) into concrete occurrences
 * intersecting [rangeFrom, rangeTo] (inclusive YYYY-MM-DD bounds).
 * Excluded dates are omitted and duplicate occurrence dates are deduplicated.
 */
export function expandCalendarEventOccurrences(
  ev: CalendarEventRecordLike,
  rangeFrom: string,
  rangeTo: string,
): UnifiedCalendarItem[] {
  if (!isValidYmd(ev.startDate) || !isValidYmd(rangeFrom) || !isValidYmd(rangeTo)) {
    return []
  }
  const effectiveEndDate = isValidYmd(ev.endDate) && ev.endDate >= ev.startDate ? ev.endDate : ev.startDate
  const durationDays = computeEventDurationDays(ev.startDate, effectiveEndDate)
  const excluded = new Set(ev.excludedDates ?? [])
  const rule = ev.recurrence ?? { frequency: 'none', interval: 1, daysOfWeek: [] }
  const frequency: RecurrenceFrequency = rule.frequency ?? 'none'
  const interval = Math.max(1, Math.min(365, Math.floor(rule.interval ?? 1)))
  const maxCount = rule.count && rule.count > 0 ? Math.min(365, rule.count) : null
  const ruleEndDate = rule.endDate && isValidYmd(rule.endDate) ? rule.endDate : null

  const color = resolveEventColor(ev.category, ev.color)
  const isRecurring = frequency !== 'none'
  const results: UnifiedCalendarItem[] = []
  const seenDates = new Set<string>()

  const pushIfInRange = (occStartDate: string) => {
    if (seenDates.has(occStartDate)) return
    if (excluded.has(occStartDate)) return
    if (ruleEndDate && occStartDate > ruleEndDate) return
    const occEndDate = durationDays > 0 ? addDaysYmd(occStartDate, durationDays) : occStartDate
    if (occEndDate < rangeFrom || occStartDate > rangeTo) return

    seenDates.add(occStartDate)
    results.push({
      occurrenceId: `${ev._id}::${occStartDate}`,
      id: ev._id,
      date: occStartDate,
      endDate: occEndDate,
      type: 'calendar_event',
      category: ev.category,
      title: ev.title,
      description: ev.description || undefined,
      location: ev.location || undefined,
      startTime: ev.allDay ? undefined : ev.startTime,
      endTime: ev.allDay ? undefined : ev.endTime,
      allDay: ev.allDay,
      timezone: ev.timezone,
      color,
      isRecurring,
      recurrence: rule,
      occurrenceDate: ev.occurrenceDate ?? occStartDate,
      seriesMasterId: ev.seriesMasterId ?? null,
      reminderMinutesBefore: ev.reminderMinutesBefore ?? [],
      lastReminderStatus: ev.lastReminderStatus ?? null,
      attendees: ev.attendees ?? [],
    })
  }

  if (frequency === 'none') {
    pushIfInRange(ev.startDate)
    return results
  }

  const effectiveLimitTo = ruleEndDate && ruleEndDate < rangeTo ? ruleEndDate : rangeTo
  if (effectiveLimitTo < ev.startDate) return []

  const selectedDays =
    Array.isArray(rule.daysOfWeek) && rule.daysOfWeek.length > 0
      ? Array.from(new Set(rule.daysOfWeek.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))).sort((a, b) => a - b)
      : [getDayOfWeekYmd(ev.startDate)]

  let generatedCount = 0

  if (frequency === 'daily' || (frequency === 'custom' && (!rule.daysOfWeek || rule.daysOfWeek.length === 0))) {
    let cursor = ev.startDate
    let steps = 0
    if (cursor < rangeFrom) {
      const gap = diffDaysYmd(cursor, rangeFrom) - durationDays
      if (gap > 0) {
        const skipCycles = Math.floor(gap / interval)
        if (!maxCount || skipCycles < maxCount) {
          cursor = addDaysYmd(cursor, skipCycles * interval)
          generatedCount += skipCycles
        }
      }
    }
    while (cursor <= effectiveLimitTo && steps < MAX_OCCURRENCE_ITERATIONS) {
      if (maxCount && generatedCount >= maxCount) break
      pushIfInRange(cursor)
      generatedCount += 1
      steps += 1
      cursor = addDaysYmd(cursor, interval)
    }
    return results
  }

  if (frequency === 'weekly' || frequency === 'custom') {
    // Walk week by week from the week containing ev.startDate
    const startDow = getDayOfWeekYmd(ev.startDate)
    const anchorSunday = addDaysYmd(ev.startDate, -startDow)
    let weekIndex = 0
    let steps = 0

    if (ev.startDate < rangeFrom) {
      const weeksDiff = Math.floor(diffDaysYmd(anchorSunday, addDaysYmd(rangeFrom, -durationDays)) / 7)
      if (weeksDiff > 0 && !maxCount) {
        weekIndex = Math.max(0, Math.floor(weeksDiff / interval) * interval)
      }
    }

    while (steps < MAX_OCCURRENCE_ITERATIONS) {
      const weekSun = addDaysYmd(anchorSunday, weekIndex * 7)
      if (weekSun > effectiveLimitTo) break

      for (const dow of selectedDays) {
        const candidate = addDaysYmd(weekSun, dow)
        if (candidate < ev.startDate) continue
        if (candidate > effectiveLimitTo) return results
        if (maxCount && generatedCount >= maxCount) return results
        pushIfInRange(candidate)
        generatedCount += 1
      }

      weekIndex += interval
      steps += 1
    }
    return results
  }

  if (frequency === 'monthly') {
    const [, , anchorDayStr] = ev.startDate.split('-')
    const anchorDay = Number(anchorDayStr)
    let monthStep = 0
    let steps = 0
    while (steps < MAX_OCCURRENCE_ITERATIONS) {
      const candidate = addMonthsYmd(ev.startDate, monthStep * interval, anchorDay)
      if (candidate > effectiveLimitTo) break
      if (maxCount && generatedCount >= maxCount) break
      pushIfInRange(candidate)
      generatedCount += 1
      monthStep += 1
      steps += 1
    }
    return results
  }

  return results
}

/**
 * Compute occurrence dates around a point-in-time `now` to evaluate upcoming reminders.
 */
export function expandUpcomingOccurrenceDates(
  ev: CalendarEventRecordLike,
  rangeFrom: string,
  rangeTo: string,
): string[] {
  return expandCalendarEventOccurrences(ev, rangeFrom, rangeTo).map((item) => item.date)
}

/**
 * Expand a recurring Task (none|daily|weekly|monthly) into occurrence dates inside [rangeFrom, rangeTo]
 * without duplicating database records. Completed non-recurring or future virtual instances stay deduplicated.
 */
export function expandTaskOccurrenceDates(
  task: { _id: string; dueDate?: string; completed?: boolean; recurring?: string },
  rangeFrom: string,
  rangeTo: string,
): string[] {
  if (!task.dueDate || !isValidYmd(task.dueDate)) return []
  const recurring = task.recurring ?? 'none'
  if (recurring === 'none' || task.completed) {
    return task.dueDate >= rangeFrom && task.dueDate <= rangeTo ? [task.dueDate] : []
  }

  const fakeEvent: CalendarEventRecordLike = {
    _id: task._id,
    title: 'task',
    category: 'personal',
    startDate: task.dueDate,
    endDate: task.dueDate,
    allDay: true,
    timezone: 'UTC',
    recurrence: {
      frequency: recurring === 'daily' ? 'daily' : recurring === 'weekly' ? 'weekly' : 'monthly',
      interval: 1,
      daysOfWeek: recurring === 'weekly' ? [getDayOfWeekYmd(task.dueDate)] : [],
      endDate: null,
      count: 60,
    },
  }
  return expandCalendarEventOccurrences(fakeEvent, rangeFrom, rangeTo).map((o) => o.date)
}
