/**
 * app/api/study-analytics/route.ts — Aggregate study hours and exam readiness.
 */
import { NextRequest, NextResponse } from 'next/server'
import { isValidObjectId } from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { summarizeStudyAnalytics, type StudySessionLike } from '@/lib/academic/engine'
import { getTodayYmd, serializeDoc } from '@/lib/academic/server'
import AcademicExam from '@/models/AcademicExam'
import AcademicSubject from '@/models/AcademicSubject'
import StudySession from '@/models/StudySession'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const user = await User.findById(userId).select('timezone').lean()
    const timezone = user?.timezone || 'Asia/Kolkata'
    const todayYmd = getTodayYmd(timezone)
    const semesterId = req.nextUrl.searchParams.get('semesterId')

    const [sessions, subjects, upcomingExams] = await Promise.all([
      StudySession.find({ userId }).sort({ date: -1 }).limit(300).lean(),
      AcademicSubject.find(
        semesterId && isValidObjectId(semesterId) ? { userId, semesterId } : { userId },
      ).lean(),
      AcademicExam.find({ userId, date: { $gte: todayYmd } }).sort({ date: 1 }).limit(10).lean(),
    ])

    const serialized = sessions.map(serializeDoc)
    const analytics = summarizeStudyAnalytics(
      serialized as unknown as StudySessionLike[],
      subjects.map((s) => ({ _id: s._id.toString(), name: s.name, code: s.code })),
      todayYmd,
    )

    // Per-exam readiness: hours studied for subject vs topics completed
    const examReadiness = upcomingExams.map((exam) => {
      const examSessions = sessions.filter(
        (s) =>
          s.subjectId && exam.subjectId
            ? s.subjectId.toString() === exam.subjectId.toString()
            : s.subjectName?.toLowerCase().includes(exam.examName.toLowerCase().split(' ')[0]),
      )
      const totalMinutes = examSessions.reduce((acc, s) => acc + (s.durationMinutes ?? 0), 0)
      const completedTopics = exam.syllabusTopics.filter((t) => t.completed).length
      const totalTopics = exam.syllabusTopics.length
      const daysUntil = Math.max(
        0,
        Math.ceil((new Date(exam.date).getTime() - new Date(todayYmd).getTime()) / 86_400_000),
      )
      return {
        examId: exam._id.toString(),
        examName: exam.examName,
        examDate: exam.date,
        daysUntil,
        studiedMinutes: totalMinutes,
        syllabusProgress: totalTopics > 0 ? Math.round((completedTopics / totalTopics) * 100) : null,
        completedTopics,
        totalTopics,
      }
    })

    return NextResponse.json({ analytics, examReadiness, today: todayYmd })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    return NextResponse.json({ error: 'Failed to load study analytics' }, { status: 500 })
  }
}
