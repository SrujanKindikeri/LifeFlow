import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { summarizeStudyAnalytics, type StudySessionLike } from '@/lib/academic/engine'
import { getTodayYmd } from '@/lib/academic/server'
import { runCentralAiCompletion } from '@/lib/ai/ai-client'
import { getAiProviderStatus } from '@/lib/ai/provider'
import AcademicAssignment from '@/models/AcademicAssignment'
import AcademicExam from '@/models/AcademicExam'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubject from '@/models/AcademicSubject'
import DesktopFocusSummary from '@/models/DesktopFocusSummary'
import StudySession from '@/models/StudySession'
import Task from '@/models/Task'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

function shiftYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const rate = checkAiAssistantLimit(resolveClientIp(req).ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Rate limit exceeded. Try again shortly.' }, { status: 429 })
    }

    const body = (await req.json().catch(() => ({}))) as {
      question?: unknown
      period?: unknown
      detailLevel?: unknown
    }
    const period =
      body.period === 'daily' || body.period === 'monthly' ? body.period : 'weekly'
    const question =
      typeof body.question === 'string' && body.question.trim()
        ? body.question.trim().slice(0, 500)
        : `Provide a ${period} study & focus analysis`

    await connectDB()
    const user = await User.findById(auth.userId).select('timezone name').lean()
    const tz = user?.timezone || 'Asia/Kolkata'
    const todayYmd = getTodayYmd(tz)
    const lookbackDays = period === 'daily' ? 1 : period === 'monthly' ? 30 : 7
    const fromYmd = shiftYmd(todayYmd, -(lookbackDays - 1))

    const [sessions, focusSummaries, subjects, assignments, exams, tasks, profile] =
      await Promise.all([
        StudySession.find({ userId: auth.userId }).sort({ date: -1 }).limit(300).lean(),
        DesktopFocusSummary.find({
          userId: auth.userId,
          date: { $gte: fromYmd, $lte: todayYmd },
        })
          .sort({ date: -1 })
          .lean(),
        AcademicSubject.find({ userId: auth.userId }).lean(),
        AcademicAssignment.find({ userId: auth.userId }).lean(),
        AcademicExam.find({ userId: auth.userId, date: { $gte: todayYmd } })
          .sort({ date: 1 })
          .limit(10)
          .lean(),
        Task.find({ userId: auth.userId, completed: false }).limit(50).lean(),
        AcademicProfile.findOne({ userId: auth.userId })
          .select('dailyStudyGoalMinutes weeklyStudyGoalMinutes desktopFocusEnabled websiteTrackingEnabled')
          .lean(),
      ])

    const studyAnalytics = summarizeStudyAnalytics(
      sessions.map((s) => ({
        subjectId: s.subjectId ? s.subjectId.toString() : null,
        subjectName: s.subjectName,
        topic: s.topic,
        date: s.date,
        startTime: s.startTime,
        durationMinutes: s.durationMinutes,
        plannedMinutes: s.plannedMinutes,
        breakMinutes: s.breakMinutes,
        completed: s.completed,
        interruptions: s.interruptions,
        mode: s.mode,
      })) as StudySessionLike[],
      subjects.map((s) => ({ _id: s._id.toString(), name: s.name, code: s.code })),
      todayYmd,
      {
        dailyGoalMinutes: Number(profile?.dailyStudyGoalMinutes ?? 120),
        weeklyGoalMinutes: Number(profile?.weeklyStudyGoalMinutes ?? 600),
      },
    )

    const focusTotals = focusSummaries.reduce(
      (acc, f) => {
        acc.activeSec += f.totalActiveSeconds || 0
        acc.studySec += f.studySeconds || 0
        acc.websiteStudySec += f.websiteStudySeconds || 0
        acc.productiveSec += f.productiveSeconds || 0
        acc.distractedSec += f.distractedSeconds || 0
        acc.idleSec += f.idleSeconds || 0
        return acc
      },
      { activeSec: 0, studySec: 0, websiteStudySec: 0, productiveSec: 0, distractedSec: 0, idleSec: 0 },
    )

    const appTotalsMap = new Map<string, { appName: string; category: string; seconds: number }>()
    for (const f of focusSummaries) {
      for (const item of f.appBreakdown ?? []) {
        const key = item.appName
        const prev = appTotalsMap.get(key) ?? { appName: item.appName, category: item.category, seconds: 0 }
        prev.seconds += item.seconds || 0
        prev.category = item.category
        appTotalsMap.set(key, prev)
      }
    }
    const topApplications = Array.from(appTotalsMap.values())
      .sort((a, b) => b.seconds - a.seconds)
      .slice(0, 8)
      .map((a) => ({ appName: a.appName, category: a.category, minutes: Math.round(a.seconds / 60) }))
    const topDistractingApps = topApplications.filter((a) => a.category === 'distracted')

    const pendingAssignments = assignments.filter(
      (a) => a.status === 'pending' || a.status === 'in_progress',
    )
    const overdueAssignments = pendingAssignments.filter(
      (a) => a.dueDate && a.dueDate < todayYmd,
    )

    const missingData: string[] = []
    if (sessions.length === 0) missingData.push('No recorded study sessions yet.')
    if (focusSummaries.length === 0) missingData.push('No desktop focus monitoring summaries in this period.')
    if (subjects.length === 0) missingData.push('No academic subjects configured.')
    if (exams.length === 0) missingData.push('No upcoming exams recorded.')

    const topSubject = studyAnalytics.subjectDistribution[0]
    const periodMinutes =
      period === 'daily'
        ? studyAnalytics.todayMinutes
        : period === 'monthly'
          ? studyAnalytics.monthMinutes
          : studyAnalytics.weekMinutes

    const facts = {
      dateRange: { from: fromYmd, to: todayYmd, period },
      studyMinutesInPeriod: periodMinutes,
      todayStudyMinutes: studyAnalytics.todayMinutes,
      weekStudyMinutes: studyAnalytics.weekMinutes,
      monthStudyMinutes: studyAnalytics.monthMinutes,
      currentStreakDays: studyAnalytics.currentStreakDays,
      focusConsistencyPercent: studyAnalytics.focusConsistencyPercent,
      desktopStudyMinutes: Math.round(focusTotals.studySec / 60),
      websiteStudyMinutes: Math.round(focusTotals.websiteStudySec / 60),
      desktopDistractedMinutes: Math.round(focusTotals.distractedSec / 60),
      desktopIdleMinutes: Math.round(focusTotals.idleSec / 60),
      topApplications,
      topDistractingApps,
      weekOverWeekDeltaPercent: studyAnalytics.weekOverWeekDeltaPercent,
      topSubject: topSubject ? { name: topSubject.name, minutes: topSubject.minutes } : null,
      lowAttentionSubjects: studyAnalytics.lowAttentionSubjects.map((s) => ({
        name: s.name,
        minutes: s.minutes,
      })),
      pendingAssignmentsCount: pendingAssignments.length,
      overdueAssignmentsCount: overdueAssignments.length,
      upcomingExams: exams.slice(0, 5).map((e) => ({
        examName: e.examName,
        date: e.date,
        preparationStatus: e.preparationStatus ?? null,
        practiceTestsCount: Array.isArray(e.practiceTests) ? e.practiceTests.length : 0,
      })),
      pendingTasksCount: tasks.length,
    }

    const compactOneLiner =
      periodMinutes > 0
        ? `${periodMinutes}m studied (${fromYmd} to ${todayYmd})${topSubject ? ` · Top: ${topSubject.name} (${topSubject.minutes}m)` : ''}`
        : `No study sessions logged between ${fromYmd} and ${todayYmd}.`

    const fallbackSuggestion =
      overdueAssignments.length > 0
        ? `Prioritize ${overdueAssignments.length} overdue assignment(s) first.`
        : studyAnalytics.lowAttentionSubjects[0]
          ? `Schedule 30m for ${studyAnalytics.lowAttentionSubjects[0].name} today.`
          : 'Start a 25m focus session to build your daily study streak.'

    let aiNarrative: string | null = null
    const providerStatus = getAiProviderStatus()
    if (providerStatus.configured) {
      try {
        const res = await runCentralAiCompletion({
          userId: auth.userId,
          operation: 'study_planning',
          systemPrompt:
            'You are LifeFlow AI Study Analyst. Answer strictly using the provided JSON facts. State the date range, separate Facts from Recommendations, never invent numbers, and note missing data clearly. Keep response concise and structured.',
          userPrompt: `Question: ${question}\n\nFacts:\n${JSON.stringify(facts, null, 2)}\n\nMissing Data:\n${missingData.join('\n') || 'None'}`,
          maxTokens: 600,
          temperature: 0.2,
        })
        aiNarrative = res.text?.trim() || null
      } catch {
        aiNarrative = null
      }
    }

    return NextResponse.json({
      dateRange: { from: fromYmd, to: todayYmd, period },
      providerConfigured: providerStatus.configured,
      compact: {
        oneLiner: compactOneLiner,
        studyMinutesToday: studyAnalytics.todayMinutes,
        desktopFocusMinutes: Math.round(focusTotals.studySec / 60),
        mainAchievement:
          studyAnalytics.currentStreakDays > 0
            ? `${studyAnalytics.currentStreakDays}-day study streak`
            : `${studyAnalytics.completedSessionsCount} completed session(s)`,
        suggestion: fallbackSuggestion,
      },
      detailed: {
        facts,
        missingData,
        recommendations: studyAnalytics.recommendations,
        aiNarrative,
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
