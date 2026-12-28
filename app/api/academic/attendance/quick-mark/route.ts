import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { z } from 'zod'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { handleApiAuthError } from '@/lib/auth/errors'
import { serializeDoc } from '@/lib/academic/server'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import AcademicSubject from '@/models/AcademicSubject'
import AcademicSemester from '@/models/AcademicSemester'
import AttendanceSession from '@/models/AttendanceSession'

export const dynamic = 'force-dynamic'

const quickMarkSchema = z.object({
  timetableEntryId: z.string().min(1, 'timetableEntryId is required'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date (YYYY-MM-DD)').optional(),
  status: z.enum(['present', 'absent', 'excused', 'cancelled', 'holiday', 'duty_leave']).optional().default('present'),
  note: z.string().max(300).optional(),
  allowUpdate: z.boolean().optional().default(false),
})

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const parsed = quickMarkSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const { timetableEntryId, status, note, allowUpdate } = parsed.data
    if (!isValidObjectId(timetableEntryId)) {
      return NextResponse.json({ error: 'Invalid timetableEntryId' }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified

    const entry = await AcademicTimetableEntry.findOne({
      _id: timetableEntryId,
      userId: auth.userId,
    }).lean()
    if (!entry) {
      return NextResponse.json({ error: 'Timetable class not found' }, { status: 404 })
    }

    const ymd = parsed.data.date || new Date().toISOString().slice(0, 10)
    if (entry.cancelledDates?.includes(ymd) && status !== 'cancelled') {
      return NextResponse.json({ error: 'This class session is marked cancelled for this date.' }, { status: 409 })
    }

    // Resolve subjectId & semesterId safely
    let subjectId = entry.subjectId ? String(entry.subjectId) : null
    let semesterId = entry.semesterId ? String(entry.semesterId) : null

    if (!semesterId) {
      const activeSem = await AcademicSemester.findOne({ userId: auth.userId, isActive: true }).lean()
      if (activeSem) semesterId = String(activeSem._id)
    }
    if (!subjectId && semesterId) {
      const sub = await AcademicSubject.findOne({
        userId: auth.userId,
        semesterId,
        code: entry.subjectCode.toUpperCase(),
      }).lean()
      if (sub) subjectId = String(sub._id)
    }

    if (!subjectId || !semesterId) {
      return NextResponse.json(
        { error: 'Subject is not linked to a semester yet. Confirm your timetable subjects first.' },
        { status: 400 },
      )
    }

    const existing = await AttendanceSession.findOne({
      userId: auth.userId,
      timetableEntryId: entry._id,
      date: ymd,
    })

    if (existing) {
      if (!allowUpdate) {
        return NextResponse.json({
          record: serializeDoc(existing),
          alreadyMarked: true,
          sourceLabel: 'Student confirmed',
        })
      }

      const prevStatus = existing.status
      existing.status = status
      if (note) existing.note = note
      existing.auditHistory.push({
        previousStatus: prevStatus,
        newStatus: status,
        note: note || 'Updated by student',
        changedAt: new Date(),
      })
      existing.serverRevision = (existing.serverRevision ?? 0) + 1
      await existing.save()

      return NextResponse.json({
        record: serializeDoc(existing),
        updated: true,
        alreadyMarked: false,
        sourceLabel: 'Student confirmed',
      })
    }

    const sessionLabel = `${entry.startTime}-${entry.endTime} (${entry.classType})`
    const created = await AttendanceSession.create({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      subjectId,
      semesterId,
      timetableEntryId: entry._id,
      date: ymd,
      sessionLabel,
      startTime: entry.startTime,
      endTime: entry.endTime,
      classType: entry.classType,
      roomNumber: entry.roomNumber,
      facultyName: entry.facultyName,
      source: 'timetable_prompt',
      status,
      dutyLeaveStatus: status === 'duty_leave' ? 'pending' : null,
      note,
      auditHistory: [
        {
          newStatus: status,
          note: note || 'Student-confirmed via class reminder / quick mark',
          changedAt: new Date(),
        },
      ],
      serverRevision: 1,
    })

    return NextResponse.json(
      {
        record: serializeDoc(created),
        alreadyMarked: false,
        sourceLabel: 'Student confirmed',
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
