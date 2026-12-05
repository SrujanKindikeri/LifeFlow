import type { CalendarCategory, CalendarEventRecord, RecurrenceFrequency, TaskRecord, UnifiedMobileCalendarItem } from '../types'
import type { MobileOfflineDatabase } from '../db/sqlite'

export const MOBILE_CATEGORY_META: Record<CalendarCategory, { label: string; color: string }> = {
  personal:    { label: 'Personal',    color: '#2563eb' },
  class:       { label: 'Class',       color: '#7c3aed' },
  meeting:     { label: 'Meeting',     color: '#0891b2' },
  appointment: { label: 'Appointment', color: '#db2777' },
  deadline:    { label: 'Deadline',    color: '#dc2626' },
  work:        { label: 'Work',        color: '#4f46e5' },
  health:      { label: 'Health',      color: '#059669' },
  other:       { label: 'Other',       color: '#64748b' },
}

export function isValidYmd(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export function formatYmdLocal(date: Date, timezone?: string): string {
  if (timezone) {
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
      // Fallback
    }
  }
  const yy = date.getFullYear()
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  const dd = String(date.getDate()).padStart(2, '0')
  return `${yy}-${mm}-${dd}`
}

export function addDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

export function addMonthsYmd(ymd: string, deltaMonths: number, anchorDay?: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const targetDay = anchorDay ?? d
  const first = new Date(Date.UTC(y, m - 1 + deltaMonths, 1))
  const ty = first.getUTCFullYear()
  const tm = first.getUTCMonth()
  const maxDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate()
  return `${ty}-${String(tm + 1).padStart(2, '0')}-${String(Math.min(targetDay, maxDay)).padStart(2, '0')}`
}

export function diffDaysYmd(fromYmd: string, toYmd: string): number {
  const [fy, fm, fd] = fromYmd.split('-').map(Number)
  const [ty, tm, td] = toYmd.split('-').map(Number)
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000)
}

export function getDowYmd(ymd: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function getWeekDatesForYmd(ymd: string): string[] {
  const dow = getDowYmd(ymd)
  const offset = dow === 0 ? 6 : dow - 1
  const mon = addDaysYmd(ymd, -offset)
  return Array.from({ length: 7 }, (_, i) => addDaysYmd(mon, i))
}

export function localDateTimeToUtcMs(ymd: string, hm: string, timezone?: string): number {
  const [y, m, d] = ymd.split('-').map(Number)
  const [hh, mm] = hm.split(':').map(Number)
  if (!timezone) {
    return new Date(y, m - 1, d, hh, mm, 0, 0).getTime()
  }
  try {
    const naiveUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0)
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
      const diffMs = naiveUtcMs - Date.UTC(py, pm - 1, pd, ph, pmin, 0, 0)
      guess += diffMs
      if (diffMs === 0) break
    }
    return guess
  } catch {
    return new Date(y, m - 1, d, hh, mm, 0, 0).getTime()
  }
}

export function expandMobileEventOccurrences(
  ev: CalendarEventRecord,
  rangeFrom: string,
  rangeTo: string,
): UnifiedMobileCalendarItem[] {
  if (!isValidYmd(ev.startDate) || !isValidYmd(rangeFrom) || !isValidYmd(rangeTo)) return []
  const endDate = isValidYmd(ev.endDate) && ev.endDate >= ev.startDate ? ev.endDate : ev.startDate
  const durationDays = Math.max(0, diffDaysYmd(ev.startDate, endDate))
  const excluded = new Set(ev.excludedDates ?? [])
  const rule = ev.recurrence ?? { frequency: 'none' as RecurrenceFrequency, interval: 1, daysOfWeek: [] }
  const frequency = rule.frequency ?? 'none'
  const interval = Math.max(1, Math.min(365, rule.interval ?? 1))
  const maxCount = rule.count && rule.count > 0 ? Math.min(365, rule.count) : null
  const ruleEnd = rule.endDate && isValidYmd(rule.endDate) ? rule.endDate : null
  const color = ev.color || MOBILE_CATEGORY_META[ev.category]?.color || '#2563eb'
  const items: UnifiedMobileCalendarItem[] = []
  const seen = new Set<string>()

  const pushIfInRange = (occDate: string) => {
    if (seen.has(occDate) || excluded.has(occDate)) return
    if (ruleEnd && occDate > ruleEnd) return
    const occEnd = durationDays > 0 ? addDaysYmd(occDate, durationDays) : occDate
    if (occEnd < rangeFrom || occDate > rangeTo) return
    seen.add(occDate)
    items.push({
      occurrenceId: `${ev._id}::${occDate}`,
      id: ev._id,
      date: occDate,
      endDate: occEnd,
      type: 'calendar_event',
      category: ev.category,
      title: ev.title,
      description: ev.description,
      location: ev.location,
      startTime: ev.allDay ? undefined : ev.startTime,
      endTime: ev.allDay ? undefined : ev.endTime,
      allDay: ev.allDay,
      timezone: ev.timezone,
      color,
      isRecurring: frequency !== 'none',
      recurrence: rule,
      occurrenceDate: ev.occurrenceDate ?? occDate,
      seriesMasterId: ev.seriesMasterId ?? null,
      reminderMinutesBefore: ev.reminderMinutesBefore ?? [],
      lastReminderStatus: ev.lastReminderStatus ?? null,
      attendees: ev.attendees ?? [],
    })
  }

  if (frequency === 'none') {
    pushIfInRange(ev.startDate)
    return items
  }

  const limitTo = ruleEnd && ruleEnd < rangeTo ? ruleEnd : rangeTo
  if (limitTo < ev.startDate) return []
  const daysOfWeek =
    Array.isArray(rule.daysOfWeek) && rule.daysOfWeek.length > 0
      ? Array.from(new Set(rule.daysOfWeek)).sort((a, b) => a - b)
      : [getDowYmd(ev.startDate)]

  let count = 0
  let guard = 0
  if (frequency === 'daily' || (frequency === 'custom' && (!rule.daysOfWeek || rule.daysOfWeek.length === 0))) {
    let cur = ev.startDate
    while (cur <= limitTo && guard < 500) {
      if (maxCount && count >= maxCount) break
      pushIfInRange(cur)
      count += 1
      guard += 1
      cur = addDaysYmd(cur, interval)
    }
    return items
  }

  if (frequency === 'weekly' || frequency === 'custom') {
    const startSun = addDaysYmd(ev.startDate, -getDowYmd(ev.startDate))
    let weekIdx = 0
    while (guard < 500) {
      const weekSun = addDaysYmd(startSun, weekIdx * 7)
      if (weekSun > limitTo) break
      for (const dow of daysOfWeek) {
        const cand = addDaysYmd(weekSun, dow)
        if (cand < ev.startDate) continue
        if (cand > limitTo) return items
        if (maxCount && count >= maxCount) return items
        pushIfInRange(cand)
        count += 1
      }
      weekIdx += interval
      guard += 1
    }
    return items
  }

  if (frequency === 'monthly') {
    const anchorDay = Number(ev.startDate.split('-')[2])
    let step = 0
    while (guard < 500) {
      const cand = addMonthsYmd(ev.startDate, step * interval, anchorDay)
      if (cand > limitTo) break
      if (maxCount && count >= maxCount) break
      pushIfInRange(cand)
      count += 1
      step += 1
      guard += 1
    }
  }

  return items
}

export function buildMobileOfflineCalendar(
  db: MobileOfflineDatabase,
  userId: string,
  from: string,
  to: string,
  todayStr: string,
  searchQuery = '',
  categoryFilter = 'all',
): {
  events: UnifiedMobileCalendarItem[]
  byDate: Record<string, UnifiedMobileCalendarItem[]>
  overdueTasks: TaskRecord[]
  unscheduledTasks: TaskRecord[]
} {
  const calEvents = db.listCalendarEvents(userId)
  const tasks = db.listTasks(userId)
  const list: UnifiedMobileCalendarItem[] = []
  const seen = new Set<string>()
  const push = (it: UnifiedMobileCalendarItem) => {
    if (seen.has(it.occurrenceId)) return
    seen.add(it.occurrenceId)
    list.push(it)
  }

  for (const ev of calEvents) {
    for (const occ of expandMobileEventOccurrences(ev, from, to)) {
      push(occ)
    }
  }

  for (const t of tasks) {
    if (!t.dueDate || !isValidYmd(t.dueDate)) continue
    const occs =
      t.recurring !== 'none' && !t.completed
        ? expandMobileEventOccurrences(
            {
              _id: t._id,
              userId: t.userId,
              title: t.title,
              category: 'personal',
              startAt: t.createdAt,
              endAt: t.createdAt,
              startDate: t.dueDate,
              endDate: t.dueDate,
              allDay: true,
              timezone: 'UTC',
              recurrence: { frequency: t.recurring, interval: 1, daysOfWeek: [], count: 60 },
              excludedDates: [],
              reminderMinutesBefore: [],
              serverRevision: t.serverRevision ?? 0,
              createdAt: t.createdAt,
              updatedAt: t.updatedAt,
            },
            from,
            to,
          ).map((o) => o.date)
        : t.dueDate >= from && t.dueDate <= to
          ? [t.dueDate]
          : []

    for (const d of occs) {
      const overdue = !t.completed && d < todayStr
      push({
        occurrenceId: `task::${t._id}::${d}`,
        id: t._id,
        date: d,
        endDate: d,
        type: 'task',
        category: 'task',
        title: t.title,
        description: t.description,
        startTime: t.dueTime || undefined,
        allDay: !t.dueTime,
        color: overdue ? '#dc2626' : '#3b82f6',
        status: t.completed ? 'completed' : overdue ? 'overdue' : 'pending',
        overdue,
        isRecurring: t.recurring !== 'none',
        metadata: { priority: t.priority, completed: t.completed },
      })
    }
  }

  const qLower = searchQuery.trim().toLowerCase()
  const filtered = list.filter((e) => {
    if (categoryFilter && categoryFilter !== 'all') {
      if (e.type !== categoryFilter && (e.category ?? '') !== categoryFilter) return false
    }
    if (qLower) {
      const hay = `${e.title} ${e.description ?? ''} ${e.location ?? ''}`.toLowerCase()
      if (!hay.includes(qLower)) return false
    }
    return true
  })

  filtered.sort((a, b) => a.date.localeCompare(b.date) || (a.startTime ?? '').localeCompare(b.startTime ?? ''))
  const byDate: Record<string, UnifiedMobileCalendarItem[]> = {}
  for (const item of filtered) {
    if (!byDate[item.date]) byDate[item.date] = []
    byDate[item.date].push(item)
  }

  return {
    events: filtered,
    byDate,
    overdueTasks: tasks.filter((t) => !t.completed && Boolean(t.dueDate) && t.dueDate! < todayStr),
    unscheduledTasks: tasks.filter((t) => !t.completed && !t.dueDate),
  }
}

export async function syncDeviceCalendarReminders(
  db: MobileOfflineDatabase,
  userId: string,
  timezone?: string,
): Promise<void> {
  const nav = (globalThis as { navigator?: { product?: string } }).navigator
  if (!nav || nav.product !== 'ReactNative') return
  const { scheduleLocalAndroidReminder } = await import('../notifications/push')
  const nowMs = Date.now()
  const today = formatYmdLocal(new Date(nowMs), timezone)
  const horizonEnd = addDaysYmd(today, 7)
  const events = db.listCalendarEvents(userId)

  for (const ev of events) {
    const offsets = ev.reminderMinutesBefore ?? []
    if (offsets.length === 0) continue
    const occs = expandMobileEventOccurrences(ev, today, horizonEnd)
    const startHm = ev.allDay ? '09:00' : ev.startTime || '09:00'
    for (const occ of occs) {
      const startMs = localDateTimeToUtcMs(occ.date, startHm, ev.timezone || timezone)
      for (const mins of offsets) {
        const triggerAtMs = startMs - mins * 60_000
        if (triggerAtMs <= nowMs) continue
        await scheduleLocalAndroidReminder({
          id: `cal_${ev._id}_${occ.date}_${mins}`,
          triggerAtMs,
          title: `${MOBILE_CATEGORY_META[ev.category]?.label ?? 'Event'}: ${ev.title}`,
          body: `${occ.date}${ev.allDay ? ' (All day)' : ev.startTime ? ` at ${ev.startTime}` : ''}${ev.location ? ` · ${ev.location}` : ''}`,
          data: { url: '/app/calendar', eventId: ev._id, occurrenceDate: occ.date },
        }).catch(() => false)
      }
    }
  }
}
