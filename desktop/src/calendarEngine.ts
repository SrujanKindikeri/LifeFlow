/**
 * desktop/src/calendarEngine.ts — Timezone, recurrence expansion, and offline calendar math for Electron bridge.
 */

export type DesktopCalendarCategory =
  | 'personal'
  | 'class'
  | 'meeting'
  | 'appointment'
  | 'deadline'
  | 'work'
  | 'health'
  | 'other'

export type DesktopRecurrenceFreq = 'none' | 'daily' | 'weekly' | 'monthly' | 'custom'

export const DESKTOP_CATEGORY_COLORS: Record<DesktopCalendarCategory, string> = {
  personal: '#2563eb',
  class: '#7c3aed',
  meeting: '#0891b2',
  appointment: '#db2777',
  deadline: '#dc2626',
  work: '#4f46e5',
  health: '#059669',
  other: '#64748b',
}

export function isValidYmd(ymd: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return false
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export function isValidHm(hm: string): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(hm)
}

export function isValidIanaTz(tz: string): boolean {
  if (!tz) return false
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date())
    return true
  } catch {
    return false
  }
}

export function formatYmdInTz(date: Date, timezone = 'Asia/Kolkata'): string {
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
  return date.toISOString().slice(0, 10)
}

export function localDateTimeToUtc(ymd: string, hm: string, timezone = 'Asia/Kolkata'): Date {
  const [y, m, d] = ymd.split('-').map(Number)
  const [hh, mm] = hm.split(':').map(Number)
  const naiveUtcMs = Date.UTC(y, m - 1, d, hh, mm, 0, 0)
  if (!isValidIanaTz(timezone)) return new Date(naiveUtcMs)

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
  return new Date(guess)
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

export function expandDesktopEventOccurrences(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  ev: Record<string, any>,
  rangeFrom: string,
  rangeTo: string,
) {
  const startDate = String(ev.startDate ?? '')
  const endDate = String(ev.endDate ?? startDate)
  if (!isValidYmd(startDate) || !isValidYmd(rangeFrom) || !isValidYmd(rangeTo)) return []
  const durationDays = Math.max(0, isValidYmd(endDate) && endDate >= startDate ? diffDaysYmd(startDate, endDate) : 0)
  const excluded = new Set<string>(Array.isArray(ev.excludedDates) ? ev.excludedDates : [])
  const rec = ev.recurrence ?? { frequency: 'none', interval: 1, daysOfWeek: [] }
  const frequency: DesktopRecurrenceFreq = rec.frequency ?? 'none'
  const interval = Math.max(1, Math.min(365, Number(rec.interval ?? 1) || 1))
  const maxCount = rec.count && Number(rec.count) > 0 ? Math.min(365, Number(rec.count)) : null
  const ruleEndDate = rec.endDate && isValidYmd(String(rec.endDate)) ? String(rec.endDate) : null
  const category = (ev.category ?? 'personal') as DesktopCalendarCategory
  const color = typeof ev.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(ev.color)
    ? ev.color
    : DESKTOP_CATEGORY_COLORS[category] ?? '#2563eb'

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const out: Array<Record<string, any>> = []
  const seen = new Set<string>()

  const pushIfInRange = (occStart: string) => {
    if (seen.has(occStart) || excluded.has(occStart)) return
    if (ruleEndDate && occStart > ruleEndDate) return
    const occEnd = durationDays > 0 ? addDaysYmd(occStart, durationDays) : occStart
    if (occEnd < rangeFrom || occStart > rangeTo) return
    seen.add(occStart)
    out.push({
      occurrenceId: `${ev._id}::${occStart}`,
      id: ev._id,
      date: occStart,
      endDate: occEnd,
      type: 'calendar_event',
      category,
      title: String(ev.title ?? ''),
      description: ev.description || undefined,
      location: ev.location || undefined,
      startTime: ev.allDay ? undefined : ev.startTime,
      endTime: ev.allDay ? undefined : ev.endTime,
      allDay: Boolean(ev.allDay),
      timezone: ev.timezone || 'Asia/Kolkata',
      color,
      isRecurring: frequency !== 'none',
      recurrence: rec,
      occurrenceDate: ev.occurrenceDate ?? occStart,
      seriesMasterId: ev.seriesMasterId ?? null,
      reminderMinutesBefore: Array.isArray(ev.reminderMinutesBefore) ? ev.reminderMinutesBefore : [],
      lastReminderStatus: ev.lastReminderStatus ?? null,
      attendees: Array.isArray(ev.attendees) ? ev.attendees : [],
    })
  }

  if (frequency === 'none') {
    pushIfInRange(startDate)
    return out
  }

  const limitTo = ruleEndDate && ruleEndDate < rangeTo ? ruleEndDate : rangeTo
  if (limitTo < startDate) return []
  const daysOfWeek: number[] =
    Array.isArray(rec.daysOfWeek) && rec.daysOfWeek.length > 0
      ? Array.from(
          new Set<number>(
            rec.daysOfWeek.map((x: unknown) => Number(x)).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6),
          ),
        ).sort((a, b) => a - b)
      : [getDowYmd(startDate)]

  let count = 0
  let guard = 0
  if (frequency === 'daily' || (frequency === 'custom' && (!rec.daysOfWeek || rec.daysOfWeek.length === 0))) {
    let cur = startDate
    while (cur <= limitTo && guard < 500) {
      if (maxCount && count >= maxCount) break
      pushIfInRange(cur)
      count += 1
      guard += 1
      cur = addDaysYmd(cur, interval)
    }
    return out
  }

  if (frequency === 'weekly' || frequency === 'custom') {
    const startSun = addDaysYmd(startDate, -getDowYmd(startDate))
    let weekIdx = 0
    while (guard < 500) {
      const weekSun = addDaysYmd(startSun, weekIdx * 7)
      if (weekSun > limitTo) break
      for (const dow of daysOfWeek) {
        const cand = addDaysYmd(weekSun, dow)
        if (cand < startDate) continue
        if (cand > limitTo) return out
        if (maxCount && count >= maxCount) return out
        pushIfInRange(cand)
        count += 1
      }
      weekIdx += interval
      guard += 1
    }
    return out
  }

  if (frequency === 'monthly') {
    const anchorDay = Number(startDate.split('-')[2])
    let step = 0
    while (guard < 500) {
      const cand = addMonthsYmd(startDate, step * interval, anchorDay)
      if (cand > limitTo) break
      if (maxCount && count >= maxCount) break
      pushIfInRange(cand)
      count += 1
      step += 1
      guard += 1
    }
  }
  return out
}
