import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc } from '@/lib/academic/server'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import CalendarEvent from '@/models/CalendarEvent'
import {
  detectTimetableConflicts,
  isValidTimeHm,
  normalizeClassType,
  normalizeWeekday,
  timeToMinutes,
} from '@/lib/academic/timetable'
import {
  clearSemesterTimetable,
  createTimetableEntryWithCalendar,
  findAnchorDateForWeekday,
} from '@/lib/academic/timetable-server'
import { localDateTimeToUtc } from '@/lib/calendar/engine'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth()
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified
    const semesterId = req.nextUrl.searchParams.get('semesterId')
    const filter: Record<string, unknown> = { userId: auth.userId }
    if (semesterId && isValidObjectId(semesterId)) {
      filter.semesterId = semesterId
    }

    const rows = await AcademicTimetableEntry.find(filter)
      .sort({ dayOfWeek: 1, startTime: 1 })
      .lean()

    const entries = rows.map(serializeDoc)
    const conflicts = detectTimetableConflicts(
      entries.map((e) => ({
        id: String(e._id),
        dayOfWeek: Number(e.dayOfWeek),
        dayName: String(e.dayName),
        startTime: String(e.startTime),
        endTime: String(e.endTime),
        subjectCode: String(e.subjectCode),
        subjectName: e.subjectName ? String(e.subjectName) : undefined,
        roomNumber: e.roomNumber ? String(e.roomNumber) : undefined,
        classType: normalizeClassType(e.classType),
        groupCode: e.groupCode ? String(e.groupCode) : undefined,
      })),
    )

    return NextResponse.json({ entries, conflicts })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified

    if (body?.replaceExisting && body?.semesterId && isValidObjectId(body.semesterId)) {
      await clearSemesterTimetable({ userId: auth.userId, semesterId: String(body.semesterId) })
    }

    const rawSubjectName = body?.subjectName ? String(body.subjectName).trim() : undefined
    const rawSubjectCode = String(body?.subjectCode ?? '').trim().toUpperCase()
    const resolvedSubjectCode =
      rawSubjectCode ||
      (rawSubjectName ? rawSubjectName.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 8) : '') ||
      'CLASS'

    const res = await createTimetableEntryWithCalendar({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      semesterId: body?.semesterId && isValidObjectId(body.semesterId) ? String(body.semesterId) : null,
      dayOfWeek: body?.dayOfWeek,
      startTime: String(body?.startTime ?? ''),
      endTime: String(body?.endTime ?? ''),
      subjectCode: resolvedSubjectCode,
      subjectName: rawSubjectName,
      roomNumber: body?.roomNumber ? String(body.roomNumber) : undefined,
      facultyName: body?.facultyName ? String(body.facultyName) : undefined,
      subjectId: body?.subjectId && isValidObjectId(body.subjectId) ? String(body.subjectId) : undefined,
      color: body?.color ? String(body.color) : undefined,
      classType: body?.classType ? String(body.classType) : 'L',
      groupCode: body?.groupCode ? String(body.groupCode) : undefined,
    })

    if (res.skippedDuplicate || !res.entry) {
      return NextResponse.json({ error: 'Duplicate timetable slot already exists.', skippedDuplicate: true }, { status: 409 })
    }

    return NextResponse.json({ entry: serializeDoc(res.entry) }, { status: 201 })
  } catch (err) {
    if (err instanceof Error && /Invalid|Start time/.test(err.message)) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid timetable entry ID' }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified
    const entry = await AcademicTimetableEntry.findOne({ _id: id, userId: auth.userId })
    if (!entry) {
      return NextResponse.json({ error: 'Timetable entry not found' }, { status: 404 })
    }

    const wd = body?.dayOfWeek !== undefined ? normalizeWeekday(body.dayOfWeek) : { dayOfWeek: entry.dayOfWeek, dayName: entry.dayName }
    if (!wd) return NextResponse.json({ error: 'Invalid weekday' }, { status: 400 })

    const startTime = body?.startTime !== undefined ? String(body.startTime).trim() : entry.startTime
    const endTime = body?.endTime !== undefined ? String(body.endTime).trim() : entry.endTime
    if (!isValidTimeHm(startTime) || !isValidTimeHm(endTime) || timeToMinutes(startTime) >= timeToMinutes(endTime)) {
      return NextResponse.json({ error: 'Invalid start/end time range' }, { status: 400 })
    }

    entry.dayOfWeek = wd.dayOfWeek
    entry.dayName = wd.dayName
    entry.startTime = startTime
    entry.endTime = endTime
    if (body?.subjectCode !== undefined) entry.subjectCode = String(body.subjectCode).trim().toUpperCase()
    if (body?.subjectName !== undefined) entry.subjectName = String(body.subjectName).trim() || undefined
    if (body?.roomNumber !== undefined) entry.roomNumber = String(body.roomNumber).trim() || undefined
    if (body?.facultyName !== undefined) entry.facultyName = String(body.facultyName).trim() || undefined
    if (body?.color !== undefined) entry.color = String(body.color).trim() || undefined
    if (body?.activeStartDate !== undefined) entry.activeStartDate = String(body.activeStartDate).trim() || undefined
    if (body?.activeEndDate !== undefined) entry.activeEndDate = String(body.activeEndDate).trim() || undefined
    if (typeof body?.cancelDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.cancelDate)) {
      const existingCancelled = new Set(entry.cancelledDates ?? [])
      existingCancelled.add(body.cancelDate)
      entry.cancelledDates = Array.from(existingCancelled)
    }
    if (typeof body?.uncancelDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.uncancelDate)) {
      entry.cancelledDates = (entry.cancelledDates ?? []).filter((d) => d !== body.uncancelDate)
    }
    if (body?.classType !== undefined) entry.classType = normalizeClassType(body.classType)
    if (body?.groupCode !== undefined) entry.groupCode = String(body.groupCode).trim() || undefined
    await entry.save()

    if (entry.calendarEventId) {
      const cal = await CalendarEvent.findOne({ _id: entry.calendarEventId, userId: auth.userId })
      if (cal) {
        const anchorYmd = findAnchorDateForWeekday(cal.startDate, entry.dayOfWeek)
        const tz = cal.timezone || 'Asia/Kolkata'
        cal.title = `${entry.subjectCode}${entry.subjectName ? ` - ${entry.subjectName}` : ''} (${entry.classType})`.slice(0, 190)
        cal.location = entry.roomNumber || ''
        cal.startDate = anchorYmd
        cal.endDate = anchorYmd
        cal.startTime = entry.startTime
        cal.endTime = entry.endTime
        cal.startAt = localDateTimeToUtc(anchorYmd, entry.startTime, tz)
        cal.endAt = localDateTimeToUtc(anchorYmd, entry.endTime, tz)
        cal.recurrence = {
          ...cal.recurrence,
          frequency: 'weekly',
          interval: 1,
          daysOfWeek: [entry.dayOfWeek],
        }
        if (entry.cancelledDates) {
          cal.excludedDates = entry.cancelledDates
        }
        await cal.save()
      }
    }

    return NextResponse.json({ entry: serializeDoc(entry) })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const id = req.nextUrl.searchParams.get('id')
    const replaceAll = req.nextUrl.searchParams.get('replaceAll') === 'true'
    const semesterId = req.nextUrl.searchParams.get('semesterId')

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified
    if (replaceAll) {
      const deletedCount = await clearSemesterTimetable({
        userId: auth.userId,
        semesterId: semesterId && isValidObjectId(semesterId) ? semesterId : null,
      })
      return NextResponse.json({ deletedCount })
    }

    if (!id || !isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid timetable entry ID' }, { status: 400 })
    }

    const entry = await AcademicTimetableEntry.findOneAndDelete({ _id: id, userId: auth.userId })
    if (!entry) {
      return NextResponse.json({ error: 'Timetable entry not found' }, { status: 404 })
    }
    if (entry.calendarEventId) {
      await CalendarEvent.deleteOne({ _id: entry.calendarEventId, userId: auth.userId, category: 'class' })
    }

    return NextResponse.json({ deleted: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
