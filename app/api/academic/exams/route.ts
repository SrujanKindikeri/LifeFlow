import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { academicExamSchema } from '@/lib/academic/validations'
import { getTodayYmd, serializeDoc, syncAcademicCalendarEvent } from '@/lib/academic/server'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import AcademicExam from '@/models/AcademicExam'
import AcademicSemester from '@/models/AcademicSemester'
import CalendarEvent from '@/models/CalendarEvent'
import User from '@/models/User'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified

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
    const unverified = await requireVerifiedAcademicProfile(userId)
    if (unverified) return unverified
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

    if (body?.action === 'generate_study_plan') {
      const user = await User.findById(userId).select('timezone').lean()
      const todayYmd = getTodayYmd(user?.timezone || 'Asia/Kolkata')
      const dailyBudget = Math.min(480, Math.max(15, Number(body?.dailyAvailableStudyMinutes ?? existing.dailyAvailableStudyMinutes ?? 90)))
      const pendingTopics = (existing.syllabusTopics || []).filter((t) => !t.completed)
      const completedSessions = (existing.studyPlanSessions || []).filter((s) => s.completed)

      const startDt = new Date(`${todayYmd}T00:00:00.000Z`)
      const examDt = new Date(`${existing.date}T00:00:00.000Z`)
      const dayCount = Math.max(1, Math.min(60, Math.floor((examDt.getTime() - startDt.getTime()) / 86400_000)))

      const existingEvents = await CalendarEvent.find({
        userId,
        deletedAt: null,
        startAt: { $gte: startDt, $lte: examDt },
      })
        .select('startAt endAt')
        .lean()

      const busyMinutesByDay = new Map<string, number>()
      for (const ev of existingEvents) {
        const ymd = new Date(ev.startAt).toISOString().slice(0, 10)
        const dur = Math.max(15, Math.round((new Date(ev.endAt).getTime() - new Date(ev.startAt).getTime()) / 60_000))
        busyMinutesByDay.set(ymd, (busyMinutesByDay.get(ymd) ?? 0) + dur)
      }

      const topicsToSchedule =
        pendingTopics.length > 0
          ? pendingTopics
          : [{ id: `rev-${Date.now()}`, title: `${existing.examName} — Final Revision`, completed: false }]

      const sessionLen = Math.min(dailyBudget, 45)
      const generated: Array<{
        id: string
        topicId?: string
        topicTitle: string
        date: string
        startTime?: string
        durationMinutes: number
        completed: boolean
      }> = [...completedSessions]

      let dayOffset = 0
      let usedOnDay = 0
      for (let i = 0; i < topicsToSchedule.length; i++) {
        const topic = topicsToSchedule[i]
        // Skip overloaded days (> 6h existing commitments) when possible
        while (dayOffset < dayCount - 1) {
          const candDt = new Date(startDt.getTime() + dayOffset * 86400_000)
          const candYmd = candDt.toISOString().slice(0, 10)
          const busy = busyMinutesByDay.get(candYmd) ?? 0
          if (usedOnDay + sessionLen <= dailyBudget && busy < 360) break
          dayOffset++
          usedOnDay = 0
        }
        const assignDt = new Date(startDt.getTime() + Math.min(dayOffset, dayCount - 1) * 86400_000)
        const assignYmd = assignDt.toISOString().slice(0, 10)
        generated.push({
          id: `sp-${Date.now()}-${i}`,
          topicId: topic.id,
          topicTitle: topic.title,
          date: assignYmd,
          startTime: '18:00',
          durationMinutes: sessionLen,
          completed: false,
        })
        usedOnDay += sessionLen
      }

      const updated = await AcademicExam.findOneAndUpdate(
        { _id: id, userId },
        {
          $set: {
            studyPlanSessions: generated,
            dailyAvailableStudyMinutes: dailyBudget,
            preparationStatus: existing.preparationStatus === 'not_started' ? 'in_progress' : existing.preparationStatus,
          },
          $inc: { serverRevision: 1 },
        },
        { returnDocument: 'after' },
      )
      return NextResponse.json({ exam: serializeDoc(updated!) })
    }

    const { syncToCalendar: _sc, ...rest } = parsed.data
    if (rest.preparationStatus === 'cancelled' && existing.linkedCalendarEventId && isValidObjectId(existing.linkedCalendarEventId)) {
      await CalendarEvent.findOneAndDelete({ _id: existing.linkedCalendarEventId, userId }).catch(() => undefined)
      ;(rest as Record<string, unknown>).linkedCalendarEventId = null
    } else if (existing.linkedCalendarEventId && (rest.date || rest.examName || rest.startTime)) {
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
