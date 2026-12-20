/**
 * app/api/academic/ai/assistant/route.ts — Academic-scoped AI chat assistant.
 *
 * Maintains conversation history in AiChatMessage (period: 'monthly').
 * Grounds responses exclusively in the student's verified academic data.
 */
import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkAiAssistantLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { getTodayYmd } from '@/lib/academic/server'
import { runCentralAiCompletion } from '@/lib/ai/ai-client'
import { AiServiceError } from '@/lib/ai/ai-errors'
import AcademicAssignment from '@/models/AcademicAssignment'
import AcademicExam from '@/models/AcademicExam'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AiChatMessage from '@/models/AiChatMessage'
import StudySession from '@/models/StudySession'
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
    const message = String(body?.message ?? '').trim()
    if (!message || message.length > 2000) {
      return NextResponse.json({ error: 'Message must be 1–2000 characters.' }, { status: 400 })
    }

    await connectDB()

    const user = await User.findById(auth.userId).select('timezone name').lean()
    const timezone = user?.timezone || 'Asia/Kolkata'
    const todayYmd = getTodayYmd(timezone)

    const [profile, activeSemester, subjects, upcomingExams, recentSessions, pendingAssignments, history] = await Promise.all([
      AcademicProfile.findOne({ userId: auth.userId })
        .select('degree department branch specialization academicYear currentSemester universityName')
        .lean(),
      AcademicSemester.findOne({ userId: auth.userId, isActive: true })
        .select('name academicYear')
        .lean(),
      AcademicSubject.find({ userId: auth.userId, status: 'active' })
        .select('code name progressPercent credits')
        .lean(),
      AcademicExam.find({ userId: auth.userId, date: { $gte: todayYmd } })
        .sort({ date: 1 })
        .limit(5)
        .select('examName date startTime examType syllabusTopics')
        .lean(),
      StudySession.find({ userId: auth.userId })
        .sort({ date: -1 })
        .limit(10)
        .select('subjectName durationMinutes date')
        .lean(),
      AcademicAssignment.find({
        userId: auth.userId,
        status: { $nin: ['submitted', 'evaluated'] },
      })
        .sort({ dueDate: 1 })
        .limit(5)
        .select('title dueDate priority')
        .lean(),
      AiChatMessage.find({ userId: auth.userId, period: 'monthly' })
        .sort({ createdAt: 1 })
        .limit(20)
        .select('role content')
        .lean(),
    ])

    const profileSummary = profile
      ? `Degree: ${profile.degree || 'N/A'}, Branch: ${profile.branch || profile.department || 'N/A'}, Institution: ${profile.universityName || 'N/A'}`
      : 'No academic profile set up.'

    const semesterSummary = activeSemester
      ? `${activeSemester.name} (${activeSemester.academicYear})`
      : 'No active semester.'

    const subjectsList = subjects.length > 0
      ? subjects.map((s) => `${s.code} — ${s.name} (${s.progressPercent ?? 0}% coverage, ${s.credits} credits)`).join('; ')
      : 'No active subjects.'

    const examsList = upcomingExams.length > 0
      ? upcomingExams
          .map((e) => {
            const completedTopics = e.syllabusTopics.filter((t) => t.completed).length
            const totalTopics = e.syllabusTopics.length
            const progress = totalTopics > 0 ? `${completedTopics}/${totalTopics} topics done` : ''
            return `${e.examName} on ${e.date}${e.startTime ? ` at ${e.startTime}` : ''}${progress ? ` (${progress})` : ''}`
          })
          .join('; ')
      : 'No upcoming exams.'

    const studyHistory = recentSessions.length > 0
      ? recentSessions.map((s) => `${s.subjectName} ${s.durationMinutes}m on ${s.date}`).join('; ')
      : 'No recent study sessions.'

    const assignmentsList = pendingAssignments.length > 0
      ? pendingAssignments.map((a) => `"${a.title}" due ${a.dueDate} (${a.priority})`).join('; ')
      : 'No pending assignments.'

    const systemPrompt = `You are LifeFlow AI Study Guide, an academic assistant for university students.

Use ONLY the student's verified academic data provided below. Answer questions about:
1. Study schedule optimization
2. Exam preparation strategies  
3. Time management and productivity
4. Career guidance using student's degree, branch, and graduation year

NEVER fabricate exam dates, deadlines, or institutional policies. If data is not provided, say "I don't have that information in your profile."

Student Context:
- ${profileSummary}
- Semester: ${semesterSummary}
- Today: ${todayYmd}
- Active Subjects: ${subjectsList}
- Upcoming Exams: ${examsList}
- Recent Study: ${studyHistory}
- Pending Assignments: ${assignmentsList}`

    const conversationHistory = history.map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.content,
    }))
    void conversationHistory

    const result = await runCentralAiCompletion({
      userId: auth.userId,
      operation: 'study_planning',
      systemPrompt,
      userPrompt: message,
      temperature: 0.4,
    })

    const assistantReply = result.text

    // Persist both turns to chat history
    await AiChatMessage.create([
      {
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        role: 'user',
        content: message,
        period: 'monthly',
        mode: 'ai_provider',
      },
      {
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        role: 'assistant',
        content: assistantReply,
        period: 'monthly',
        mode: 'ai_provider',
      },
    ])

    return NextResponse.json({
      requestId: result.requestId,
      model: result.model,
      reply: assistantReply,
      conversationLength: history.length + 2,
    })
  } catch (err) {
    if (err instanceof AiServiceError) {
      return NextResponse.json({ error: err.message, code: err.code }, { status: err.statusCode })
    }
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()
    await AiChatMessage.deleteMany({ userId, period: 'monthly' })
    return NextResponse.json({ cleared: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
