import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { attendanceRecordSchema } from '@/lib/academic/validations'
import { calculateAttendanceSummary, type AttendanceRecordLike } from '@/lib/academic/engine'
import { getLocalYmdAndWeekday } from '@/lib/academic/attendance-scheduler'
import { isBeforeAttendanceDeadline } from '@/lib/academic/email-attendance'
import { serializeDoc } from '@/lib/academic/server'
import AcademicInstitution from '@/models/AcademicInstitution'
import AcademicSubject from '@/models/AcademicSubject'
import AttendanceSession from '@/models/AttendanceSession'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified

    const semesterId = req.nextUrl.searchParams.get('semesterId')
    const subjectId = req.nextUrl.searchParams.get('subjectId')
    const statusFilter = req.nextUrl.searchParams.get('status')
    const fromDate = req.nextUrl.searchParams.get('from')
    const toDate = req.nextUrl.searchParams.get('to')
    const query: Record<string, unknown> = { userId }
    if (semesterId && isValidObjectId(semesterId)) query.semesterId = semesterId
    if (subjectId && isValidObjectId(subjectId)) query.subjectId = subjectId

    const [records, subjects, inst] = await Promise.all([
      AttendanceSession.find(query).sort({ date: -1, createdAt: -1 }).lean(),
      AcademicSubject.find(semesterId && isValidObjectId(semesterId) ? { userId, semesterId } : { userId }).lean(),
      AcademicInstitution.findOne({ userId, isCurrent: true }).lean(),
    ])

    const policy = {
      targetPercentage: inst?.attendanceTargetPercent ?? 75,
      countExcusedAsPresent: Boolean(inst?.countExcusedAsPresent),
    }

    const serialized = records.map(serializeDoc)
    const summaries = subjects.map((sub) =>
      calculateAttendanceSummary(
        sub._id.toString(),
        serialized as unknown as AttendanceRecordLike[],
        policy,
      ),
    )

    const filteredRecords = serialized.filter((rec) => {
      const r = rec as { status?: string; date?: string }
      if (statusFilter && statusFilter !== 'all' && r.status !== statusFilter) return false
      if (fromDate && r.date && r.date < fromDate) return false
      if (toDate && r.date && r.date > toDate) return false
      return true
    })

    return NextResponse.json({ records: filteredRecords, summaries, policy })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load attendance' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const parsed = attendanceRecordSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const {
      subjectId,
      semesterId,
      date,
      sessionLabel,
      status,
      dutyLeaveStatus,
      dutyLeaveReason,
      dutyLeaveDocumentUrl,
      dutyLeaveDocumentName,
      note,
    } = parsed.data
    if (!isValidObjectId(subjectId) || !isValidObjectId(semesterId)) {
      return NextResponse.json({ error: 'Invalid subjectId or semesterId' }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified

    // Enforce 6:30 PM IST closing deadline for today's daily timetable confirmations
    if (body?.timetableEntryId) {
      const now = new Date()
      const tz = 'Asia/Kolkata'
      const { ymd } = getLocalYmdAndWeekday(now, tz)
      if (date === ymd) {
        const deadline = await isBeforeAttendanceDeadline(ymd, tz, now)
        if (!deadline.allowed || now.getTime() >= deadline.deadlineAt.getTime()) {
          return NextResponse.json(
            {
              error: `Daily attendance confirmation closed at ${deadline.deadlineLabel} IST.`,
              code: 'ATTENDANCE_DEADLINE_PASSED',
              deadlinePassed: true,
            },
            { status: 403 },
          )
        }
      }
    }
    const subject = await AcademicSubject.findOne({ _id: subjectId, userId })
    if (!subject) {
      return NextResponse.json({ error: 'Subject not found' }, { status: 404 })
    }

    const label = sessionLabel.trim() || 'Session 1'
    const dup = await AttendanceSession.findOne({ userId, subjectId, date, sessionLabel: label })
    if (dup) {
      return NextResponse.json(
        { error: `Attendance for "${label}" on ${date} already exists. Use edit to correct it.` },
        { status: 409 },
      )
    }

    const created = await AttendanceSession.create({
      userId,
      lifeFlowId,
      subjectId,
      semesterId,
      date,
      sessionLabel: label,
      status,
      dutyLeaveStatus: status === 'duty_leave' ? (dutyLeaveStatus ?? 'pending') : null,
      dutyLeaveReason: status === 'duty_leave' ? dutyLeaveReason : undefined,
      dutyLeaveDocumentUrl: status === 'duty_leave' ? dutyLeaveDocumentUrl : undefined,
      dutyLeaveDocumentName: status === 'duty_leave' ? dutyLeaveDocumentName : undefined,
      note,
    })

    return NextResponse.json({ record: serializeDoc(created) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to record attendance' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const body = await req.json()
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid attendance record ID' }, { status: 400 })
    }
    const parsed = attendanceRecordSchema.partial().safeParse(body.data ?? body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified

    const existing = await AttendanceSession.findOne({ _id: id, userId })
    if (!existing) {
      return NextResponse.json({ error: 'Attendance record not found' }, { status: 404 })
    }
    const prevStatus = existing.status
    const prevDlStatus = existing.dutyLeaveStatus
    Object.assign(existing, parsed.data)
    if (existing.status === 'duty_leave' && !existing.dutyLeaveStatus) {
      existing.dutyLeaveStatus = 'pending'
    } else if (existing.status !== 'duty_leave') {
      existing.dutyLeaveStatus = null
    }
    existing.serverRevision = (existing.serverRevision ?? 0) + 1
    if (
      (parsed.data.status && parsed.data.status !== prevStatus) ||
      (parsed.data.dutyLeaveStatus && parsed.data.dutyLeaveStatus !== prevDlStatus)
    ) {
      existing.auditHistory.push({
        previousStatus: prevStatus,
        newStatus: existing.status,
        note: parsed.data.note || (parsed.data.dutyLeaveStatus ? `DL ${parsed.data.dutyLeaveStatus}` : 'Corrected by student'),
        changedAt: new Date(),
      })
    }
    await existing.save()
    return NextResponse.json({ record: serializeDoc(existing) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to update attendance record' }, { status: 500 })
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    const id = req.nextUrl.searchParams.get('id') ?? ''
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
    const removed = await AttendanceSession.findOneAndDelete({ _id: id, userId })
    if (!removed) {
      return NextResponse.json({ error: 'Attendance record not found' }, { status: 404 })
    }
    const { recordTombstone } = await import('@/lib/sync/tombstones')
    await recordTombstone({ userId, entityType: 'attendanceRecord', entityId: id })
    return NextResponse.json({ message: 'Attendance record deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to delete attendance record' }, { status: 500 })
  }
}
