/**
 * app/api/exams/[id]/study-plan/route.ts — AI-powered study plan for a specific exam.
 *
 * GET  → return any existing AI-generated sessions stored in the exam's linked tasks/calendar
 * POST → generate a new AI study plan for this exam
 * PATCH → approve sessions (create CalendarEvent + Task entries)
 */
import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { getTodayYmd, serializeDoc } from '@/lib/academic/server'
import { localDateTimeToUtc } from '@/lib/calendar/engine'
import { runCentralAiCompletion } from '@/lib/ai/ai-client'
import { AiServiceError } from '@/lib/ai/ai-errors'
import { studyPlanSchema } from '@/lib/ai/ai-schemas'
import AcademicExam from '@/models/AcademicExam'
import CalendarEvent from '@/models/CalendarEvent'
import Task from '@/models/Task'
import User from '@/models/User'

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

    // Return calendar events linked to this exam via title prefix
    const studyEvents = await CalendarEvent.find({
      userId,
      title: { $regex: `^\\[Study\\].*${exam.examName.slice(0, 20)}`, $options: 'i' },
    })
      .sort({ startAt: 1 })
      .lean()

    return NextResponse.json({
      exam: serializeDoc(exam),
      studySessions: studyEvents.map(serializeDoc),
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load study plan' }, { status: 500 })
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }

    const rate = checkAiAssistantLimit(resolveClientIp(req).ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded. Try again shortly.' }, { status: 429 })
    }

    await connectDB()
    const [exam, user] = await Promise.all([
      AcademicExam.findOne({ _id: id, userId: auth.userId }).lean(),
      User.findById(auth.userId).select('timezone').lean(),
    ])

    if (!exam) return NextResponse.json({ error: 'Exam not found' }, { status: 404 })

    const timezone = user?.timezone || 'Asia/Kolkata'
    const todayYmd = getTodayYmd(timezone)

    const incompleteSyllabus = exam.syllabusTopics.filter((t) => !t.completed)
    const completedCount = exam.syllabusTopics.filter((t) => t.completed).length
    const totalCount = exam.syllabusTopics.length

    const existingEvents = await CalendarEvent.find({
      userId: auth.userId,
      startAt: { $gte: new Date() },
    })
      .sort({ startAt: 1 })
      .limit(40)
      .select('title startAt endAt')
      .lean()

    const result = await runCentralAiCompletion({
      userId: auth.userId,
      operation: 'study_planning',
      systemPrompt:
        'You are an academic study planner. Propose a realistic study schedule for the specified exam. Focus on incomplete syllabus topics. Return valid JSON matching the studyPlanSchema.',
      userPrompt: `Today: ${todayYmd}
Exam: ${exam.examName} (${exam.examType}) on ${exam.date}${exam.startTime ? ` at ${exam.startTime}` : ''}
Syllabus progress: ${completedCount}/${totalCount} topics completed
Incomplete topics: ${incompleteSyllabus.map((t) => t.title).join(', ') || 'None listed'}`,
      schema: studyPlanSchema,
      temperature: 0.25,
    })

    const proposed = (result.structured?.sessions ?? []).map((sess) => {
      const startUtc = localDateTimeToUtc(sess.date, sess.startTime, timezone)
      const endUtc = new Date(startUtc.getTime() + sess.durationMinutes * 60_000)
      const conflictEvent = existingEvents.find((ev) => ev.startAt < endUtc && ev.endAt > startUtc)
      return {
        ...sess,
        hasCalendarConflict: Boolean(conflictEvent),
        conflictWithTitle: conflictEvent?.title ?? null,
      }
    })

    return NextResponse.json({
      requestId: result.requestId,
      model: result.model,
      plan: {
        horizon: result.structured?.horizon ?? 'exam_prep',
        rationale: result.structured?.rationale ?? '',
        sessions: proposed,
      },
    })
  } catch (err) {
    if (err instanceof AiServiceError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode })
    }
    return handleApiAuthError(err)
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!isValidObjectId(id)) {
      return NextResponse.json({ error: 'Invalid ID' }, { status: 400 })
    }

    await connectDB()
    const exam = await AcademicExam.findOne({ _id: id, userId: auth.userId }).lean()
    if (!exam) return NextResponse.json({ error: 'Exam not found' }, { status: 404 })

    const user = await User.findById(auth.userId).select('timezone').lean()
    const timezone = user?.timezone || 'Asia/Kolkata'

    const body = await req.json()
    const sessions = Array.isArray(body?.sessions) ? body.sessions : []
    if (sessions.length === 0) {
      return NextResponse.json({ error: 'Select at least one study session to add.' }, { status: 400 })
    }

    let createdCount = 0
    for (const s of sessions.slice(0, 20)) {
      const title = String(s.title ?? '').trim()
      const date = String(s.date ?? '').trim()
      const startTime = String(s.startTime ?? '18:00').trim()
      const duration = Math.min(360, Math.max(15, Number(s.durationMinutes) || 60))
      if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue

      const startUtc = localDateTimeToUtc(date, startTime, timezone)
      const endUtc = new Date(startUtc.getTime() + duration * 60_000)
      const hhmm = (mins: number) =>
        `${String(Math.floor(mins / 60) % 24).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
      const startMins = Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5))
      const endTime = hhmm(startMins + duration)

      await Promise.all([
        CalendarEvent.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          title: `[Study] ${title} — ${exam.examName}`,
          description: String(s.priorityReason ?? ''),
          category: 'class',
          startDate: date,
          endDate: date,
          startTime,
          endTime,
          startAt: startUtc,
          endAt: endUtc,
          allDay: false,
          timezone,
        }),
        Task.create({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          title: `[Study] ${title}`,
          description: String(s.priorityReason ?? ''),
          dueDate: date,
          dueTime: startTime,
          priority: 'medium',
          completed: false,
        }),
      ])
      createdCount++
    }

    return NextResponse.json({ approved: true, createdCount })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to approve study plan' }, { status: 500 })
  }
}
