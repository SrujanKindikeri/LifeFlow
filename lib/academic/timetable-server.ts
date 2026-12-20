import 'server-only'
import mongoose from 'mongoose'
import AcademicTimetableEntry, { type IAcademicTimetableEntry } from '@/models/AcademicTimetableEntry'
import AcademicSemester from '@/models/AcademicSemester'
import CalendarEvent from '@/models/CalendarEvent'
import {
  addDaysYmd,
  isValidYmd,
  localDateTimeToUtc,
  resolveEventColor,
} from '@/lib/calendar/engine'
import {
  isValidTimeHm,
  normalizeClassType,
  normalizeWeekday,
  timeToMinutes,
  type TimetableClassType,
} from '@/lib/academic/timetable'

export interface CreateTimetableEntryInput {
  userId: string
  lifeFlowId: string
  semesterId?: string | null
  subjectId?: string | null
  dayOfWeek: number | string
  startTime: string
  endTime: string
  subjectCode: string
  subjectName?: string
  roomNumber?: string
  facultyName?: string
  academicTerm?: string
  color?: string
  activeStartDate?: string
  activeEndDate?: string
  classType?: string
  groupCode?: string
  sourceDocumentId?: string
  sourceFilename?: string
  sourcePage?: number
  rawSourceText?: string
  extractionConfidence?: number
  timezone?: string
}

export function findAnchorDateForWeekday(baseYmd: string, targetDayOfWeek: number): string {
  const safeBase = isValidYmd(baseYmd) ? baseYmd : new Date().toISOString().slice(0, 10)
  for (let offset = 0; offset < 7; offset++) {
    const candidate = addDaysYmd(safeBase, offset)
    const wd = new Date(`${candidate}T00:00:00Z`).getUTCDay()
    if (wd === targetDayOfWeek) {
      return candidate
    }
  }
  return safeBase
}

export async function clearSemesterTimetable(params: {
  userId: string
  semesterId?: string | null
  session?: mongoose.ClientSession
}): Promise<number> {
  const filter: Record<string, unknown> = { userId: params.userId }
  if (params.semesterId) filter.semesterId = params.semesterId

  const existing = await AcademicTimetableEntry.find(filter)
    .select('_id calendarEventId')
    .session(params.session ?? null)
    .lean()

  const calIds = existing
    .map((e) => e.calendarEventId)
    .filter((id): id is mongoose.Types.ObjectId => Boolean(id))

  if (calIds.length > 0) {
    await CalendarEvent.deleteMany(
      { _id: { $in: calIds }, userId: params.userId, category: 'class' },
      { session: params.session },
    )
  }

  const res = await AcademicTimetableEntry.deleteMany(filter, { session: params.session })
  return res.deletedCount ?? 0
}

export async function findSameDayTimetableOverlap(params: {
  userId: string
  semesterId?: string | null
  dayOfWeek: number
  startTime: string
  endTime: string
  excludeEntryId?: string
}) {
  const newStart = timeToMinutes(params.startTime)
  const newEnd = timeToMinutes(params.endTime)
  const filter: Record<string, unknown> = { userId: params.userId, dayOfWeek: params.dayOfWeek }
  if (params.semesterId) filter.semesterId = params.semesterId
  const existing = await AcademicTimetableEntry.find(filter)
    .select('_id dayName startTime endTime subjectCode subjectName')
    .lean()
  return (
    existing.find((e) => {
      if (params.excludeEntryId && e._id.toString() === params.excludeEntryId) return false
      const exStart = timeToMinutes(e.startTime)
      const exEnd = timeToMinutes(e.endTime)
      return exStart < newEnd && newStart < exEnd
    }) ?? null
  )
}

export async function createTimetableEntryWithCalendar(
  input: CreateTimetableEntryInput,
  session?: mongoose.ClientSession,
): Promise<{
  created: boolean
  skippedDuplicate: boolean
  entry?: IAcademicTimetableEntry
}> {
  const wd = normalizeWeekday(input.dayOfWeek)
  if (!wd) throw new Error('Invalid weekday for timetable entry')
  const startTime = input.startTime.trim()
  const endTime = input.endTime.trim()
  if (!isValidTimeHm(startTime) || !isValidTimeHm(endTime)) {
    throw new Error('Invalid time format (expected HH:MM)')
  }
  if (timeToMinutes(startTime) >= timeToMinutes(endTime)) {
    throw new Error('Start time must be before end time')
  }

  const subjectCode = input.subjectCode.trim().toUpperCase()
  const classType: TimetableClassType = normalizeClassType(input.classType)
  const roomNumber = input.roomNumber?.trim() || undefined
  const facultyName = input.facultyName?.trim() || undefined
  const academicTerm = input.academicTerm?.trim() || undefined
  const groupCode = input.groupCode?.trim() || undefined
  const subjectName = input.subjectName?.trim() || undefined

  // Prevent duplicate entries during repeated uploads (consecutive 50-min slots have different startTime/endTime)
  const dupFilter: Record<string, unknown> = {
    userId: input.userId,
    dayOfWeek: wd.dayOfWeek,
    startTime,
    endTime,
    subjectCode,
    classType,
  }
  if (input.semesterId) dupFilter.semesterId = input.semesterId
  if (roomNumber) dupFilter.roomNumber = roomNumber
  if (groupCode) dupFilter.groupCode = groupCode

  const existing = await AcademicTimetableEntry.findOne(dupFilter).session(session ?? null)
  if (existing) {
    return { created: false, skippedDuplicate: true, entry: existing }
  }

  // Resolve anchor date & semester end date in user's timezone
  const timezone = input.timezone || 'Asia/Kolkata'
  let baseDate = new Date().toISOString().slice(0, 10)
  let seriesEndDate: string | null = null
  if (input.semesterId) {
    const sem = await AcademicSemester.findOne({ _id: input.semesterId, userId: input.userId })
      .select('startDate endDate')
      .session(session ?? null)
      .lean()
    if (sem?.startDate && isValidYmd(sem.startDate)) baseDate = sem.startDate
    if (sem?.endDate && isValidYmd(sem.endDate)) seriesEndDate = sem.endDate
  }

  const anchorYmd = findAnchorDateForWeekday(baseDate, wd.dayOfWeek)
  const startAt = localDateTimeToUtc(anchorYmd, startTime, timezone)
  const endAt = localDateTimeToUtc(anchorYmd, endTime, timezone)

  const titleParts = [subjectCode, `(${classType})`]
  if (subjectName) titleParts.splice(1, 0, `- ${subjectName}`)
  const calTitle = titleParts.join(' ')
  const descParts = [
    `Academic Timetable (${wd.dayName})`,
    groupCode ? `Group: ${groupCode}` : null,
    roomNumber ? `Room: ${roomNumber}` : null,
  ].filter(Boolean)

  const [calEvent] = await CalendarEvent.create(
    [
      {
        userId: input.userId,
        lifeFlowId: input.lifeFlowId,
        title: calTitle.slice(0, 190),
        description: descParts.join(' · ').slice(0, 500),
        category: 'class',
        color: resolveEventColor('class'),
        location: roomNumber || '',
        startAt,
        endAt,
        startDate: anchorYmd,
        endDate: anchorYmd,
        startTime,
        endTime,
        allDay: false,
        timezone,
        recurrence: {
          frequency: 'weekly',
          interval: 1,
          daysOfWeek: [wd.dayOfWeek],
          endDate: seriesEndDate,
          count: seriesEndDate ? null : 20,
        },
        excludedDates: [],
        reminderMinutesBefore: [15],
        remindersSent: [],
      },
    ],
    { session },
  )

  const [entry] = await AcademicTimetableEntry.create(
    [
      {
        userId: input.userId,
        lifeFlowId: input.lifeFlowId,
        semesterId: input.semesterId || null,
        subjectId: input.subjectId || null,
        dayOfWeek: wd.dayOfWeek,
        dayName: wd.dayName,
        startTime,
        endTime,
        subjectCode,
        ...(subjectName ? { subjectName } : {}),
        ...(roomNumber ? { roomNumber } : {}),
        ...(facultyName ? { facultyName } : {}),
        ...(academicTerm ? { academicTerm } : {}),
        ...(input.color ? { color: input.color.trim().slice(0, 20) } : {}),
        ...(input.activeStartDate ? { activeStartDate: input.activeStartDate } : {}),
        ...(input.activeEndDate ? { activeEndDate: input.activeEndDate } : {}),
        classType,
        ...(groupCode ? { groupCode } : {}),
        ...(input.sourceDocumentId ? { sourceDocumentId: input.sourceDocumentId } : {}),
        ...(input.sourceFilename ? { sourceFilename: input.sourceFilename } : {}),
        sourcePage: input.sourcePage ?? 1,
        ...(input.rawSourceText ? { rawSourceText: input.rawSourceText.slice(0, 550) } : {}),
        extractionConfidence: input.extractionConfidence ?? 1,
        calendarEventId: calEvent._id,
      },
    ],
    { session },
  )

  return { created: true, skippedDuplicate: false, entry }
}
