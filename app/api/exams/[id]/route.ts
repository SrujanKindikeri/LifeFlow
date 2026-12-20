/**
 * app/api/exams/[id]/route.ts — Single exam operations.
 */
import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { academicExamSchema } from '@/lib/academic/validations'
import { serializeDoc, syncAcademicCalendarEvent } from '@/lib/academic/server'
import AcademicExam from '@/models/AcademicExam'
import CalendarEvent from '@/models/CalendarEvent'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    await connectDB()
    const exam = await AcademicExam.findOne({ _id: id, userId }).lean()
    if (!exam) return NextResponse.json({ error: 'Exam not found' }, { status: 404 })
    return NextResponse.json({ exam: serializeDoc(exam) })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load exam' }, { status: 500 })
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId, lifeFlowId } = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }
    const body = await req.json()
    const parsed = academicExamSchema.partial().safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const existing = await AcademicExam.findOne({ _id: id, userId })
    if (!existing) return NextResponse.json({ error: 'Exam not found' }, { status: 404 })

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

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { userId } = await requireAuth()
    const { id } = await params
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
