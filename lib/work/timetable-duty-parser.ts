import mongoose from 'mongoose'
import WorkUpcomingDuty, { type IWorkUpcomingDuty } from '@/models/WorkUpcomingDuty'

export function getTodayDateInTimezone(now: Date = new Date(), timezone = 'UTC'): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(now)
  } catch {
    return now.toISOString().slice(0, 10)
  }
}

export function addDaysToYmd(ymd: string, days: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y || 2027, (m || 1) - 1, (d || 1) + days))
  return dt.toISOString().slice(0, 10)
}

export interface ParsedTimetableDuty {
  scheduledDate: string // YYYY-MM-DD
  displayDate: string // e.g. 2 January 2027
  dayOfWeek: string
  startTime: string // HH:mm
  endTime: string // HH:mm
  displayTime: string // e.g. 2:00 PM – 4:00 PM
  location: string
  title: string
  description: string
}

export interface TimetableParseResult {
  isTimetable: boolean
  needsClarification: boolean
  clarificationQuestion: string | null
  duties: ParsedTimetableDuty[]
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
}

const MONTH_NAMES = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

const WEEKDAY_NAMES = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
]

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

export function formatDisplayDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return ymd
  const year = Number(m[1])
  const monthIdx = Number(m[2]) - 1
  const day = Number(m[3])
  return `${pad2(day)} ${MONTH_NAMES[monthIdx] ?? m[2]} ${year}`
}

export function normalizeLegacyDutyFields(params: {
  title: string
  location?: string
  description?: string
}): { title: string; location: string; description: string } {
  let title = (params.title || '').trim()
  let location = (params.location || '').trim().replace(/^room\s+/i, '').trim()
  let description = (params.description || '').trim()

  // Extract trailing "(Room X)" or "(X)" if location is empty or matches
  const suffixMatch = /\s*\((?:Room\s+)?([^)]+)\)\s*$/i.exec(title)
  if (suffixMatch) {
    const inside = suffixMatch[1].trim()
    if (!location) {
      location = inside
      title = title.slice(0, suffixMatch.index).trim()
    } else if (inside.toLowerCase() === location.toLowerCase()) {
      title = title.slice(0, suffixMatch.index).trim()
    }
  }

  if (/^scheduled duty$/i.test(title) && location) {
    title = 'Proctor Duty'
  }

  if (
    description &&
    /^(?:Day:\s*[^•]+)?(?:\s*•\s*)?(?:Room:\s*[^•]+)?(?:\s*•\s*)?(?:Duty:\s*[^•]+)?$/i.test(
      description,
    )
  ) {
    description = ''
  }

  return { title: title || 'Proctor Duty', location, description }
}

export function formatDisplayTime12(hhmm: string): string {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm)
  if (!m) return hhmm
  const h24 = Number(m[1])
  const min = Number(m[2])
  const suffix = h24 >= 12 ? 'PM' : 'AM'
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12
  return `${h12}:${pad2(min)} ${suffix}`
}

function to24Hour(hour: number, minute: number, meridiem: 'AM' | 'PM'): string | null {
  if (hour < 1 || hour > 12 || minute < 0 || minute > 59) return null
  let h = hour % 12
  if (meridiem === 'PM') h += 12
  return `${pad2(h)}:${pad2(minute)}`
}

/**
 * Parses a time range like "2–4 PM", "2:00 PM - 4:00 PM", "14:00 - 16:00", "11 AM - 1 PM".
 * Returns null if missing or ambiguous (e.g. "2-4" without AM/PM).
 */
export function parseTimeRange(raw: string): {
  startTime: string
  endTime: string
  displayTime: string
} | null {
  const cleaned = raw.replace(/[–—−]/g, '-').replace(/\bto\b/gi, '-').trim()
  if (!cleaned) return null

  // Match "start - end" with optional AM/PM on either or both sides
  const rangeRe =
    /(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?\s*-\s*(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?/i
  const m = rangeRe.exec(cleaned)
  if (m) {
    const sh = Number(m[1])
    const sm = Number(m[2] ?? '0')
    const sMer = m[3]?.toUpperCase() as 'AM' | 'PM' | undefined
    const eh = Number(m[4])
    const em = Number(m[5] ?? '0')
    const eMer = m[6]?.toUpperCase() as 'AM' | 'PM' | undefined

    // 24-hour explicit format (e.g. 14:00 - 16:00 or 09:00 - 11:30 with no AM/PM and >= 13 or leading zero)
    if (!sMer && !eMer) {
      const hasMinutes = m[2] !== undefined && m[5] !== undefined
      const clearly24h = (sh >= 13 || eh >= 13 || (m[1].length === 2 && m[1].startsWith('0'))) && hasMinutes
      if (!clearly24h) {
        return null // Ambiguous AM/PM (e.g. "2-4")
      }
      if (sh > 23 || eh > 23 || sm > 59 || em > 59) return null
      const startTime = `${pad2(sh)}:${pad2(sm)}`
      const endTime = `${pad2(eh)}:${pad2(em)}`
      return {
        startTime,
        endTime,
        displayTime: `${formatDisplayTime12(startTime)} – ${formatDisplayTime12(endTime)}`,
      }
    }

    const resolvedEndMer: 'AM' | 'PM' = eMer ?? sMer!
    let resolvedStartMer: 'AM' | 'PM' = sMer ?? resolvedEndMer
    // Handle wrap like "11 - 1 PM" -> 11 AM to 1 PM
    if (!sMer && resolvedEndMer === 'PM' && sh > eh && sh < 12) {
      resolvedStartMer = 'AM'
    }

    const startTime = to24Hour(sh, sm, resolvedStartMer)
    const endTime = to24Hour(eh, em, resolvedEndMer)
    if (!startTime || !endTime) return null
    return {
      startTime,
      endTime,
      displayTime: `${formatDisplayTime12(startTime)} – ${formatDisplayTime12(endTime)}`,
    }
  }

  return null
}

/**
 * Parses a calendar date like "02 Jan", "2 January 2027", "2027-01-02", "Jan 2".
 * Returns null if missing or ambiguous (e.g. weekday name only).
 */
export function parseCalendarDate(
  raw: string,
  todayYmd: string,
): { ymd: string; displayDate: string } | null {
  const cleaned = raw.trim()
  if (!cleaned) return null

  const currentYear = Number(todayYmd.slice(0, 4))

  // ISO YYYY-MM-DD
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(cleaned)
  if (iso) {
    const ymd = `${iso[1]}-${pad2(Number(iso[2]))}-${pad2(Number(iso[3]))}`
    return { ymd, displayDate: formatDisplayDate(ymd) }
  }

  // DD Mon [YYYY] (e.g. "02 Jan", "2 January 2027")
  const dmy = /^(\d{1,2})\s+([A-Za-z]{3,9})(?:\s*,?\s*(\d{4}))?$/i.exec(cleaned)
  if (dmy) {
    const day = Number(dmy[1])
    const month = MONTH_MAP[dmy[2].toLowerCase()]
    const year = dmy[3] ? Number(dmy[3]) : currentYear
    if (!month || day < 1 || day > 31) return null
    const ymd = `${year}-${pad2(month)}-${pad2(day)}`
    return { ymd, displayDate: formatDisplayDate(ymd) }
  }

  // Mon DD [YYYY] (e.g. "Jan 02", "January 2, 2027")
  const mdy = /^([A-Za-z]{3,9})\s+(\d{1,2})(?:\s*,?\s*(\d{4}))?$/i.exec(cleaned)
  if (mdy) {
    const month = MONTH_MAP[mdy[1].toLowerCase()]
    const day = Number(mdy[2])
    const year = mdy[3] ? Number(mdy[3]) : currentYear
    if (!month || day < 1 || day > 31) return null
    const ymd = `${year}-${pad2(month)}-${pad2(day)}`
    return { ymd, displayDate: formatDisplayDate(ymd) }
  }

  return null
}

function splitRowCells(line: string): string[] {
  if (line.includes('|')) {
    return line
      .split('|')
      .map((c) => c.trim())
      .filter((c, idx, arr) => {
        // drop leading/trailing empty cells from "| a | b |"
        if (idx === 0 && c === '') return false
        if (idx === arr.length - 1 && c === '') return false
        return true
      })
  }
  if (line.includes('\t')) {
    return line.split('\t').map((c) => c.trim())
  }
  return line.split(',').map((c) => c.trim())
}

function isMarkdownSeparatorRow(cells: string[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c))
}

export function looksLikeTimetableSchedule(input: string): boolean {
  const text = input.trim()
  if (!text) return false

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  // Markdown or pipe table with schedule keywords or date/time patterns
  const hasPipeTable = lines.some((l) => l.includes('|')) && lines.length >= 2
  const hasScheduleHeader = /\b(date|day|time|room|location|duty|schedule|timetable|slot)\b/i.test(text)
  const hasTimePattern =
    /\b\d{1,2}(?::\d{2})?\s*(?:AM|PM)?\s*[-–—]\s*\d{1,2}(?::\d{2})?\s*(?:AM|PM)\b/i.test(text) ||
    /\b\d{2}:\d{2}\s*[-–—]\s*\d{2}:\d{2}\b/.test(text)
  const hasDatePattern =
    /\b\d{1,2}\s+(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\b/i.test(text) ||
    /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\s+\d{1,2}\b/i.test(text) ||
    /\b\d{4}-\d{2}-\d{2}\b/.test(text)

  if (hasPipeTable && (hasScheduleHeader || hasTimePattern || hasDatePattern)) {
    return true
  }

  // Plain-text schedule line(s) containing room/duty + date or time
  if ((hasDatePattern && hasTimePattern) || (/\broom\b/i.test(text) && (hasDatePattern || hasTimePattern))) {
    return true
  }

  return false
}

export function parseTimetableDuties(
  input: string,
  timezone = 'UTC',
  now: Date = new Date(),
): TimetableParseResult {
  if (!looksLikeTimetableSchedule(input)) {
    return {
      isTimetable: false,
      needsClarification: false,
      clarificationQuestion: null,
      duties: [],
    }
  }

  const todayYmd = getTodayDateInTimezone(now, timezone)
  const lines = input
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  const colMap: {
    date?: number
    day?: number
    time?: number
    room?: number
    title?: number
  } = {}

  const dataRows: string[][] = []
  for (const line of lines) {
    const cells = splitRowCells(line)
    if (cells.length < 2) continue
    if (isMarkdownSeparatorRow(cells)) continue

    // Check if header row
    const lowerCells = cells.map((c) => c.toLowerCase())
    const looksLikeHeader =
      lowerCells.some((c) => /^(date|day|time|room|location|title|duty|subject|event)$/.test(c)) ||
      (lowerCells.some((c) => c.includes('date')) && lowerCells.some((c) => c.includes('time') || c.includes('room')))

    if (looksLikeHeader && Object.keys(colMap).length === 0) {
      lowerCells.forEach((h, idx) => {
        if (h.includes('date')) colMap.date = idx
        else if (h === 'day' || h.includes('weekday')) colMap.day = idx
        else if (h.includes('time') || h.includes('slot')) colMap.time = idx
        else if (h.includes('room') || h.includes('location') || h.includes('venue') || h.includes('hall')) colMap.room = idx
        else if (h.includes('title') || h.includes('duty') || h.includes('subject') || h.includes('event') || h.includes('description')) {
          colMap.title = idx
        }
      })
      continue
    }

    dataRows.push(cells)
  }

  if (dataRows.length === 0) {
    return {
      isTimetable: true,
      needsClarification: true,
      clarificationQuestion:
        'I detected a timetable header, but no schedule rows. Please include at least one row with date, time, and room/location.',
      duties: [],
    }
  }

  const duties: ParsedTimetableDuty[] = []
  for (const cells of dataRows) {
    let dateCell = colMap.date !== undefined ? cells[colMap.date] ?? '' : ''
    let dayCell = colMap.day !== undefined ? cells[colMap.day] ?? '' : ''
    let timeCell = colMap.time !== undefined ? cells[colMap.time] ?? '' : ''
    let roomCell = colMap.room !== undefined ? cells[colMap.room] ?? '' : ''
    let titleCell = colMap.title !== undefined ? cells[colMap.title] ?? '' : ''

    // Heuristic fallback if there was no explicit header row
    if (Object.keys(colMap).length === 0) {
      for (const cell of cells) {
        if (!dateCell && parseCalendarDate(cell, todayYmd)) {
          dateCell = cell
        } else if (!timeCell && /\d{1,2}(?::\d{2})?\s*[-–—]/.test(cell)) {
          timeCell = cell
        } else if (!dayCell && WEEKDAY_NAMES.includes(cell.toLowerCase())) {
          dayCell = cell
        } else if (!roomCell) {
          roomCell = cell.replace(/^room\s+/i, '').trim()
        } else if (!titleCell) {
          titleCell = cell
        }
      }
    }

    const parsedDate = parseCalendarDate(dateCell, todayYmd)
    const parsedTime = parseTimeRange(timeCell)
    const cleanRoom = roomCell.replace(/^room\s+/i, '').trim()

    let cleanTitle = titleCell.trim()
    if (cleanRoom) {
      const escapedRoom = cleanRoom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      cleanTitle = cleanTitle
        .replace(new RegExp(`\\s*\\((?:Room\\s+)?${escapedRoom}\\)\\s*$`, 'i'), '')
        .trim()
    }
    if (!cleanTitle) {
      const isProctorOrExam = /\b(proctor|exam|examination|invigilat|room)\b/i.test(input) || Boolean(cleanRoom)
      cleanTitle = isProctorOrExam ? 'Proctor Duty' : 'Work Duty'
    } else if (/^(?:proctor|proctoring|invigilation)(?:\s+duty)?$/i.test(cleanTitle)) {
      cleanTitle = 'Proctor Duty'
    }

    if (!parsedDate) {
      return {
        isTimetable: true,
        needsClarification: true,
        clarificationQuestion: `Which exact calendar date is this duty on${dayCell ? ` (${dayCell})` : ''}${cleanRoom ? ` in Room ${cleanRoom}` : ''}? (e.g., 02 Jan 2027)`,
        duties: [],
      }
    }

    if (!parsedTime) {
      return {
        isTimetable: true,
        needsClarification: true,
        clarificationQuestion: `What start and end time (including AM/PM) is the duty on ${parsedDate.displayDate}${cleanRoom ? ` in Room ${cleanRoom}` : ''}?`,
        duties: [],
      }
    }

    const weekdayLabel =
      dayCell.trim() ||
      new Date(`${parsedDate.ymd}T00:00:00Z`).toLocaleDateString('en-US', {
        weekday: 'long',
        timeZone: 'UTC',
      })

    duties.push({
      scheduledDate: parsedDate.ymd,
      displayDate: parsedDate.displayDate,
      dayOfWeek: weekdayLabel,
      startTime: parsedTime.startTime,
      endTime: parsedTime.endTime,
      displayTime: parsedTime.displayTime,
      location: cleanRoom,
      title: cleanTitle,
      description: '',
    })
  }

  return {
    isTimetable: true,
    needsClarification: false,
    clarificationQuestion: null,
    duties,
  }
}

export async function saveUpcomingDutiesForUser(params: {
  userId: string
  lifeFlowId: string
  duties: ParsedTimetableDuty[]
}): Promise<{
  created: Array<IWorkUpcomingDuty & { _id: mongoose.Types.ObjectId }>
  duplicates: ParsedTimetableDuty[]
}> {
  const created: Array<IWorkUpcomingDuty & { _id: mongoose.Types.ObjectId }> = []
  const duplicates: ParsedTimetableDuty[] = []

  for (const duty of params.duties) {
    const existing = await WorkUpcomingDuty.findOne({
      userId: params.userId,
      scheduledDate: duty.scheduledDate,
      startTime: duty.startTime,
      endTime: duty.endTime,
      location: duty.location,
      status: { $ne: 'cancelled' },
    }).lean()

    if (existing) {
      duplicates.push(duty)
      continue
    }

    const doc = await WorkUpcomingDuty.create({
      userId: params.userId,
      lifeFlowId: params.lifeFlowId,
      title: duty.title,
      description: duty.description,
      scheduledDate: duty.scheduledDate,
      startTime: duty.startTime,
      endTime: duty.endTime,
      location: duty.location,
      priority: 'medium',
      status: 'pending',
      recurrence: 'none',
      reminderTiming: '1_hour_before',
      clientUpdatedAt: new Date(),
    })

    created.push(doc)
  }

  return { created, duplicates }
}
