/**
 * app/api/exams/route.ts — Public-facing exam list and create endpoints.
 *
 * These are thin delegates to the existing /api/academic/exams logic, exposed
 * at the top-level /api/exams path as specified by the feature plan.
 */
import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { academicExamSchema } from '@/lib/academic/validations'
import { serializeDoc, syncAcademicCalendarEvent } from '@/lib/academic/server'
import AcademicExam from '@/models/AcademicExam'
import AcademicSemester from '@/models/AcademicSemester'
import CalendarEvent from '@/models/CalendarEvent'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const semesterId = req.nextUrl.searchParams.get('semesterId')
    const query: Record<string, unknown> = { userId }
    if (semesterId && isValidObjectId(semesterId)) query.semesterId = semesterId

    const exams = await AcademicExam.find(query).sort({ date: 1 }).lean()
    return NextResponse.json({ exams: exams.map(serializeDoc) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load exams' }, { status: 500 })
  }
}

export async function POST(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const parsed = academicExamSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const { syncToCalendar, ...rest } = parsed.data
    if (!isValidObjectId(rest.semesterId)) {
      return NextResponse.json({ error: 'Invalid semesterId' }, { status: 400 })
    }

    await connectDB()
    const sem = await AcademicSemester.findOne({ _id: rest.semesterId, userId })
    if (!sem) {
      return NextResponse.json({ error: 'Semester not found' }, { status: 404 })
    }

    let linkedCalendarEventId: string | null = null
    if (syncToCalendar) {
      linkedCalendarEventId = await syncAcademicCalendarEvent({
        userId,
        lifeFlowId,
        title: `Exam: ${rest.examName}`,
        description: `${rest.examType.toUpperCase()} (${rest.mode})`,
        category: 'deadline',
        date: rest.date,
        startTime: rest.startTime || undefined,
        durationMinutes: rest.durationMinutes,
        location: rest.location,
      })
    }

    const created = await AcademicExam.create({
      ...rest,
      subjectId: rest.subjectId && isValidObjectId(rest.subjectId) ? rest.subjectId : null,
      linkedCalendarEventId,
      userId,
      lifeFlowId,
    })

    return NextResponse.json({ exam: serializeDoc(created) }, { status: 201 })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to create exam' }, { status: 500 })
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const body = await req.json()
    const id = String(body?.id ?? '')
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    const parsed = academicExamSchema.partial().safeParse(body.data ?? body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const existing = await AcademicExam.findOne({ _id: id, userId })
    if (!existing) {
      return NextResponse.json({ error: 'Exam not found' }, { status: 404 })
    }

    const { syncToCalendar: _sc, ...rest } = parsed.data
    if (existing.linkedCalendarEventId && (rest.date || rest.examName || rest.startTime)) {
      await syncAcademicCalendarEvent({
        existingEventId: existing.linkedCalendarEventId,
        userId,
        lifeFlowId,
        title: `Exam: ${rest.examName ?? existing.examName}`,
        category: 'deadline',
        date: rest.date ?? existing.date,
        startTime: (rest.startTime ?? existing.startTime) || undefined,
        durationMinutes: rest.durationMinutes ?? existing.durationMinutes,
        location: rest.location ?? existing.location,
      })
    }

    const updated = await AcademicExam.findOneAndUpdate(
      { _id: id, userId },
      { $set: rest, $inc: { serverRevision: 1 } },
      { returnDocument: 'after' },
    )
    return NextResponse.json({ exam: serializeDoc(updated!) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to update exam' }, { status: 500 })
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
    const removed = await AcademicExam.findOneAndDelete({ _id: id, userId })
    if (!removed) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    if (removed.linkedCalendarEventId && isValidObjectId(removed.linkedCalendarEventId)) {
      await CalendarEvent.findOneAndDelete({ _id: removed.linkedCalendarEventId, userId }).catch(() => undefined)
    }
    return NextResponse.json({ message: 'Deleted' })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to delete exam' }, { status: 500 })
  }
}
