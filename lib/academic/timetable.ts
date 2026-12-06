export type TimetableClassType = 'L' | 'P' | 'T'

export interface TimetableSlotLike {
  id?: string
  dayOfWeek: number // 0=Sunday .. 6=Saturday
  dayName: string
  startTime: string // HH:MM
  endTime: string // HH:MM
  subjectCode: string
  subjectName?: string
  roomNumber?: string
  classType: TimetableClassType
  groupCode?: string
}

export const ORDERED_WEEKDAYS: Array<{ dayOfWeek: number; dayName: string; short: string }> = [
  { dayOfWeek: 1, dayName: 'Monday', short: 'Mon' },
  { dayOfWeek: 2, dayName: 'Tuesday', short: 'Tue' },
  { dayOfWeek: 3, dayName: 'Wednesday', short: 'Wed' },
  { dayOfWeek: 4, dayName: 'Thursday', short: 'Thu' },
  { dayOfWeek: 5, dayName: 'Friday', short: 'Fri' },
  { dayOfWeek: 6, dayName: 'Saturday', short: 'Sat' },
  { dayOfWeek: 0, dayName: 'Sunday', short: 'Sun' },
]

export function normalizeWeekday(raw: unknown): { dayOfWeek: number; dayName: string } | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0 && raw <= 6) {
    const found = ORDERED_WEEKDAYS.find((d) => d.dayOfWeek === raw)
    return found ? { dayOfWeek: found.dayOfWeek, dayName: found.dayName } : null
  }
  const s = String(raw ?? '').trim().toLowerCase()
  if (!s) return null
  if (/^(mon|monday)$/.test(s)) return { dayOfWeek: 1, dayName: 'Monday' }
  if (/^(tue|tues|tuesday)$/.test(s)) return { dayOfWeek: 2, dayName: 'Tuesday' }
  if (/^(wed|wednesday)$/.test(s)) return { dayOfWeek: 3, dayName: 'Wednesday' }
  if (/^(thu|thur|thurs|thursday)$/.test(s)) return { dayOfWeek: 4, dayName: 'Thursday' }
  if (/^(fri|friday)$/.test(s)) return { dayOfWeek: 5, dayName: 'Friday' }
  if (/^(sat|saturday)$/.test(s)) return { dayOfWeek: 6, dayName: 'Saturday' }
  if (/^(sun|sunday)$/.test(s)) return { dayOfWeek: 0, dayName: 'Sunday' }
  return null
}

export function timeToMinutes(hm: string): number {
  const m = hm.match(/^(\d{2}):(\d{2})$/)
  if (!m) return NaN
  const h = Number(m[1])
  const min = Number(m[2])
  if (h < 0 || h > 23 || min < 0 || min > 59) return NaN
  return h * 60 + min
}

export function isValidTimeHm(hm: string): boolean {
  return Number.isFinite(timeToMinutes(hm))
}

export function normalizeSingleTime(raw: string, fallbackMeridiem?: 'AM' | 'PM'): string | null {
  const clean = raw.trim().toUpperCase().replace(/\./g, ':')
  const m = clean.match(/^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?$/)
  if (!m) return null
  let hour = Number(m[1])
  const min = m[2] ? Number(m[2]) : 0
  const meridiem = (m[3] as 'AM' | 'PM' | undefined) ?? fallbackMeridiem
  if (!Number.isInteger(hour) || !Number.isInteger(min) || min < 0 || min > 59) return null

  if (meridiem) {
    if (hour < 1 || hour > 12) return null
    if (meridiem === 'AM') {
      if (hour === 12) hour = 0
    } else if (meridiem === 'PM') {
      if (hour !== 12) hour += 12
    }
  } else if (hour > 23) {
    return null
  }

  return `${String(hour).padStart(2, '0')}:${String(min).padStart(2, '0')}`
}

/**
 * Parses LPU & standard timetable time ranges such as:
 * - "09:00 - 09:50"
 * - "09:00 AM - 09:50 AM"
 * - "09-10 AM"
 * - "12-01 PM"
 * - "01-02 PM"
 */
export function parseTimeRange(raw: string): { startTime: string; endTime: string } | null {
  const clean = raw
    .trim()
    .replace(/[–—]/g, '-')
    .replace(/\bto\b/gi, '-')
  const parts = clean.split('-').map((p) => p.trim()).filter(Boolean)
  if (parts.length !== 2) return null

  const endMerMatch = parts[1].toUpperCase().match(/\b(AM|PM)\b/)
  const startMerMatch = parts[0].toUpperCase().match(/\b(AM|PM)\b/)
  const endMer = endMerMatch?.[1] as 'AM' | 'PM' | undefined
  let startMer = startMerMatch?.[1] as 'AM' | 'PM' | undefined

  if (!startMer && endMer) {
    // Handle "11-12 PM" (11 AM to 12 PM) vs "12-01 PM" (12 PM to 1 PM) vs "01-02 PM"
    const startHourNum = Number(parts[0].match(/^(\d{1,2})/)?.[1] ?? NaN)
    const endHourNum = Number(parts[1].match(/^(\d{1,2})/)?.[1] ?? NaN)
    if (endMer === 'PM' && startHourNum >= 8 && startHourNum <= 11 && (endHourNum === 12 || endHourNum < startHourNum)) {
      startMer = 'AM'
    } else {
      startMer = endMer
    }
  }

  const startTime = normalizeSingleTime(parts[0], startMer)
  const endTime = normalizeSingleTime(parts[1], endMer)
  if (!startTime || !endTime) return null
  if (timeToMinutes(startTime) >= timeToMinutes(endTime)) return null
  return { startTime, endTime }
}

export function normalizeClassType(raw: unknown): TimetableClassType {
  const s = String(raw ?? '').trim().toUpperCase()
  if (s === 'P' || s.startsWith('PRAC') || s === 'LAB') return 'P'
  if (s === 'T' || s.startsWith('TUT')) return 'T'
  return 'L'
}

export interface ParsedLpuCell {
  classType: TimetableClassType
  groupCode?: string
  subjectCode: string
  roomNumber?: string
}

/**
 * Parses LPU timetable cell text such as:
 *   "Lecture / G:All C:CSE316 / R: 34-601"
 *   "Practical / G:1 C:CSE316 / R: 34-602"
 */
export function parseLpuTimetableCell(cellText: string): ParsedLpuCell | null {
  const clean = cellText.replace(/\s+/g, ' ').trim()
  if (!clean) return null

  const codeMatch =
    clean.match(/\bC\s*:\s*([A-Z]{2,6}\s*-?\d{2,4})\b/i) ??
    clean.match(/\b([A-Z]{2,5}\d{3,4})\b/)
  if (!codeMatch) return null

  const subjectCode = codeMatch[1].replace(/\s+/g, '').toUpperCase()
  const roomMatch = clean.match(/\bR\s*:\s*([A-Z0-9-]+(?:\s+[A-Z0-9-]+)?)/i)
  const groupMatch = clean.match(/\bG\s*:\s*([A-Za-z0-9_-]+)/i)

  let classType: TimetableClassType = 'L'
  if (/\b(practical|lab|p)\b/i.test(clean.split('/')[0] ?? clean) || /^\s*P\s*\//i.test(clean)) {
    classType = 'P'
  } else if (/\b(tutorial|tut|t)\b/i.test(clean.split('/')[0] ?? clean) || /^\s*T\s*\//i.test(clean)) {
    classType = 'T'
  }

  return {
    classType,
    ...(groupMatch ? { groupCode: groupMatch[1].trim() } : {}),
    subjectCode,
    ...(roomMatch ? { roomNumber: roomMatch[1].trim() } : {}),
  }
}

export function buildTimetableDuplicateKey(slot: {
  dayOfWeek: number
  startTime: string
  endTime: string
  subjectCode: string
  roomNumber?: string
  classType?: string
  groupCode?: string
}): string {
  return [
    slot.dayOfWeek,
    slot.startTime.trim(),
    slot.endTime.trim(),
    slot.subjectCode.trim().toUpperCase(),
    (slot.roomNumber ?? '').trim().toUpperCase(),
    (slot.classType ?? 'L').trim().toUpperCase(),
    (slot.groupCode ?? '').trim().toUpperCase(),
  ].join('|')
}

export function detectTimetableConflicts<T extends TimetableSlotLike>(entries: T[]): {
  duplicates: Array<{ aIndex: number; bIndex: number; key: string }>
  overlaps: Array<{ aIndex: number; bIndex: number; dayName: string }>
} {
  const duplicates: Array<{ aIndex: number; bIndex: number; key: string }> = []
  const overlaps: Array<{ aIndex: number; bIndex: number; dayName: string }> = []
  const seenKeys = new Map<string, number>()

  for (let i = 0; i < entries.length; i++) {
    const cur = entries[i]
    const key = buildTimetableDuplicateKey(cur)
    const prevIdx = seenKeys.get(key)
    if (prevIdx !== undefined) {
      duplicates.push({ aIndex: prevIdx, bIndex: i, key })
    } else {
      seenKeys.set(key, i)
    }

    const startA = timeToMinutes(cur.startTime)
    const endA = timeToMinutes(cur.endTime)
    if (!Number.isFinite(startA) || !Number.isFinite(endA)) continue

    for (let j = i + 1; j < entries.length; j++) {
      const other = entries[j]
      if (other.dayOfWeek !== cur.dayOfWeek) continue
      const startB = timeToMinutes(other.startTime)
      const endB = timeToMinutes(other.endTime)
      if (!Number.isFinite(startB) || !Number.isFinite(endB)) continue
      // Strictly overlapping (consecutive 09:00-09:50 & 09:50-10:40 do NOT overlap!)
      if (startA < endB && startB < endA) {
        overlaps.push({ aIndex: i, bIndex: j, dayName: cur.dayName })
      }
    }
  }

  return { duplicates, overlaps }
}
