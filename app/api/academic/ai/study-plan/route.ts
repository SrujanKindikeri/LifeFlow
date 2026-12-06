import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { getTodayYmd } from '@/lib/academic/server'
import { localDateTimeToUtc } from '@/lib/calendar/engine'
import { runCentralAiCompletion } from '@/lib/ai/ai-client'
import { AiServiceError } from '@/lib/ai/ai-errors'
import { studyPlanSchema } from '@/lib/ai/ai-schemas'
import AcademicAssignment from '@/models/AcademicAssignment'
import AcademicExam from '@/models/AcademicExam'
import AcademicSubject from '@/models/AcademicSubject'
import CalendarEvent from '@/models/CalendarEvent'
import Task from '@/models/Task'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const rate = checkAiAssistantLimit(resolveClientIp(req).ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded. Try again shortly.' }, { status: 429 })
    }

    const body = await req.json()
    const action = body?.action === 'approve' ? 'approve' : 'propose'
    await connectDB()

    const user = await User.findById(auth.userId).select('timezone').lean()
    const timezone = user?.timezone || 'Asia/Kolkata'
    const todayYmd = getTodayYmd(timezone)

    if (action === 'approve') {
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
        const endHm = `${String(Math.floor((Number(startTime.slice(0, 2)) * 60 + Number(startTime.slice(3, 5)) + duration) / 60) % 24).padStart(2, '0')}:${String((Number(startTime.slice(3, 5)) + duration) % 60).padStart(2, '0')}`

        await Promise.all([
          CalendarEvent.create({
            userId: auth.userId,
            lifeFlowId: auth.lifeFlowId,
            title: `[Study] ${title}`,
            description: String(s.priorityReason ?? ''),
            category: 'class',
            startDate: date,
            endDate: date,
            startTime,
            endTime: endHm,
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
    }

    const horizon = body?.horizon === 'daily' || body?.horizon === 'exam_prep' ? body.horizon : 'weekly'
    const [subjects, exams, assignments, existingEvents] = await Promise.all([
      AcademicSubject.find({ userId: auth.userId, status: 'active' }).select('code name progressPercent credits').lean(),
      AcademicExam.find({ userId: auth.userId, date: { $gte: todayYmd } }).sort({ date: 1 }).limit(10).select('examName date').lean(),
      AcademicAssignment.find({ userId: auth.userId, status: { $nin: ['submitted', 'evaluated'] } }).sort({ dueDate: 1 }).limit(10).select('title dueDate priority').lean(),
      CalendarEvent.find({ userId: auth.userId, startAt: { $gte: new Date() } }).sort({ startAt: 1 }).limit(40).select('title startAt endAt').lean(),
    ])

    const result = await runCentralAiCompletion({
      userId: auth.userId,
      operation: 'study_planning',
      systemPrompt:
        'You are an academic study planner. Propose a realistic study schedule starting from today using ONLY the provided student subjects, exams, and deadlines. Never invent exams or deadlines. Return valid JSON matching: { "horizon": "daily|weekly|exam_prep", "rationale": "...", "sessions": [{ "title": "...", "subjectCode": "...", "date": "YYYY-MM-DD", "startTime": "HH:MM", "durationMinutes": 60, "priorityReason": "..." }] }.',
      userPrompt: `Today: ${todayYmd}\nHorizon: ${horizon}\nSubjects: ${JSON.stringify(subjects)}\nUpcoming Exams: ${JSON.stringify(exams)}\nPending Assignments: ${JSON.stringify(assignments)}`,
      schema: studyPlanSchema,
      temperature: 0.25,
    })

    // Deterministic backend overlap check against existing CalendarEvents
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
        horizon: result.structured?.horizon ?? horizon,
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
