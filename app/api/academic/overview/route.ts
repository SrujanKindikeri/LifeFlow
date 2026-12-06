import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import {
  calculateAttendanceSummary,
  calculateWeightedGpa,
  summarizeStudyAnalytics,
  type AttendanceRecordLike,
  type GradeRecordLike,
  type StudySessionLike,
} from '@/lib/academic/engine'
import { getTodayYmd, serializeDoc } from '@/lib/academic/server'
import AcademicInstitution from '@/models/AcademicInstitution'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AttendanceSession from '@/models/AttendanceSession'
import AcademicAssignment from '@/models/AcademicAssignment'
import AcademicExam from '@/models/AcademicExam'
import AcademicGrade from '@/models/AcademicGrade'
import StudySession from '@/models/StudySession'
import CareerItem from '@/models/CareerItem'
import FlashcardDeck from '@/models/FlashcardDeck'
import Notification from '@/models/Notification'
import Task from '@/models/Task'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
}

function getLocalWeekdayAndHm(timezone: string) {
  const now = new Date()
  const dayStr = new Intl.DateTimeFormat('en-US', { timeZone: timezone, weekday: 'short' }).format(now)
  const hmParts = new Intl.DateTimeFormat('en-GB', {
    timeZone: timezone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now)
  const hour = hmParts.find((p) => p.type === 'hour')?.value ?? '00'
  const minute = hmParts.find((p) => p.type === 'minute')?.value ?? '00'
  return {
    dayOfWeek: WEEKDAY_MAP[dayStr] ?? now.getDay(),
    currentHm: `${hour}:${minute}`,
  }
}

export async function GET(req: NextRequest) {
  try {
    const { userId } = await requireAuth()
    await connectDB()

    const user = await User.findById(userId).select('timezone').lean()
    const timezone = user?.timezone || 'Asia/Kolkata'
    const todayYmd = getTodayYmd(timezone)
    const { dayOfWeek, currentHm } = getLocalWeekdayAndHm(timezone)
    const requestedSemId = req.nextUrl.searchParams.get('semesterId')

    const [profileDoc, institutions, semesters] = await Promise.all([
      AcademicProfile.findOne({ userId }).lean(),
      AcademicInstitution.find({ userId }).sort({ isCurrent: -1, createdAt: -1 }).lean(),
      AcademicSemester.find({ userId }).sort({ isActive: -1, createdAt: -1 }).lean(),
    ])

    const currentInstitution = institutions.find((i) => i.isCurrent) ?? institutions[0] ?? null
    const activeSemester =
      (requestedSemId ? semesters.find((s) => s._id.toString() === requestedSemId) : null) ??
      semesters.find((s) => s.isActive) ??
      semesters[0] ??
      null

    const semFilter = activeSemester ? { userId, semesterId: activeSemester._id } : { userId }

    const [subjects, attendance, assignments, exams, allGrades, studySessions, careerItems, decks, openTasks, unreadNotifs] =
      await Promise.all([
        AcademicSubject.find(semFilter).sort({ createdAt: 1 }).lean(),
        AttendanceSession.find(semFilter).sort({ date: -1 }).lean(),
        AcademicAssignment.find(semFilter).sort({ dueDate: 1 }).lean(),
        AcademicExam.find(semFilter).sort({ date: 1 }).lean(),
        AcademicGrade.find({ userId }).lean(),
        StudySession.find({ userId }).sort({ date: -1 }).limit(200).lean(),
        CareerItem.find({ userId }).sort({ updatedAt: -1 }).lean(),
        FlashcardDeck.find({ userId }).sort({ updatedAt: -1 }).lean(),
        Task.find({ userId, completed: false }).sort({ dueDate: 1 }).limit(40).lean(),
        Notification.find({ userId, read: false }).sort({ createdAt: -1 }).limit(25).lean(),
      ])

    const baseTarget =
      currentInstitution?.attendanceTargetPercent ??
      profileDoc?.attendanceTargetPercent ??
      75
    const policy = {
      targetPercentage: baseTarget,
      countExcusedAsPresent: Boolean(currentInstitution?.countExcusedAsPresent),
    }

    const serializedSubjects = subjects.map(serializeDoc)
    const attendanceRecords = attendance.map(serializeDoc) as unknown as AttendanceRecordLike[]
    const attendanceBySubject = serializedSubjects.map((sub) => {
      const subTarget =
        typeof sub.attendanceTargetOverride === 'number' && sub.attendanceTargetOverride > 0
          ? sub.attendanceTargetOverride
          : policy.targetPercentage
      return calculateAttendanceSummary(String(sub._id), attendanceRecords, {
        ...policy,
        targetPercentage: subTarget,
      })
    })
    const lowAttendanceAlerts = attendanceBySubject.filter((a) => a.belowTarget)

    // Today's classes & next upcoming class from subject scheduleSlots
    const todayClasses = serializedSubjects
      .flatMap((sub) => {
        const slots = Array.isArray(sub.scheduleSlots) ? sub.scheduleSlots : []
        return slots
          .filter((sl: { dayOfWeek?: number }) => sl.dayOfWeek === dayOfWeek)
          .map((sl: { startTime: string; endTime: string; room?: string; classType?: string; section?: string }) => ({
            subjectId: String(sub._id),
            code: String(sub.code ?? ''),
            name: String(sub.name ?? ''),
            facultyName: sub.facultyName ? String(sub.facultyName) : '',
            startTime: sl.startTime,
            endTime: sl.endTime,
            room: sl.room ?? '',
            classType: sl.classType ?? 'lecture',
            section: sl.section || (sub.section ? String(sub.section) : ''),
          }))
      })
      .sort((a, b) => a.startTime.localeCompare(b.startTime))

    const nextUpcomingClass = todayClasses.find((c) => c.endTime >= currentHm) ?? null

    const overallAttended = attendanceBySubject.reduce((s, a) => s + a.attendedCount, 0)
    const overallCounted = attendanceBySubject.reduce((s, a) => s + a.totalCountedClasses, 0)
    const overallAttendancePct =
      overallCounted > 0 ? Math.round((overallAttended / overallCounted) * 10000) / 100 : 100

    const semesterGrades = activeSemester
      ? allGrades.filter((g) => g.semesterId.toString() === activeSemester._id.toString())
      : allGrades

    const semesterGpa = calculateWeightedGpa(semesterGrades.map(serializeDoc) as unknown as GradeRecordLike[])
    const overallCgpa = calculateWeightedGpa(allGrades.map(serializeDoc) as unknown as GradeRecordLike[])

    const studyAnalytics = summarizeStudyAnalytics(
      studySessions.map(serializeDoc) as unknown as StudySessionLike[],
      serializedSubjects.map((s) => ({
        _id: String(s._id),
        name: String(s.name),
        code: String(s.code ?? ''),
      })),
      todayYmd,
    )

    const upcomingAssignments = assignments
      .filter((a) => a.status !== 'submitted' && a.status !== 'evaluated')
      .slice(0, 8)
      .map(serializeDoc)

    const todayDeadlines = upcomingAssignments.filter((a) => a.dueDate === todayYmd)

    const linkedTaskIds = new Set(
      assignments
        .map((a) => (a.linkedTaskId ? String(a.linkedTaskId) : ''))
        .filter(Boolean),
    )
    const pendingAcademicTasks = openTasks
      .filter(
        (t) =>
          linkedTaskIds.has(String(t._id)) ||
          /academic|assignment|exam|study|project|revision/i.test(`${t.title} ${t.description ?? ''}`),
      )
      .slice(0, 6)
      .map(serializeDoc)

    const academicNotifications = unreadNotifs
      .filter((n) =>
        /academic|assignment|exam|attendance|study|flashcard|submission|semester/i.test(`${n.title} ${n.message}`),
      )
      .slice(0, 5)
      .map(serializeDoc)

    const upcomingExams = exams.filter((e) => e.date >= todayYmd).slice(0, 8).map(serializeDoc)

    const avgSubjectProgress =
      serializedSubjects.length > 0
        ? Math.round(
            serializedSubjects.reduce((s, sub) => s + Number(sub.progressPercent ?? 0), 0) /
              serializedSubjects.length,
          )
        : 0

    const dueFlashcardsCount = decks.reduce((sum, d) => {
      const due = (d.cards ?? []).filter((c) => c.nextReviewDate <= todayYmd).length
      return sum + due
    }, 0)

    return NextResponse.json({
      today: todayYmd,
      profile: profileDoc ? serializeDoc(profileDoc) : null,
      institutions: institutions.map(serializeDoc),
      currentInstitution: currentInstitution ? serializeDoc(currentInstitution) : null,
      semesters: semesters.map(serializeDoc),
      activeSemester: activeSemester ? serializeDoc(activeSemester) : null,
      subjects: serializedSubjects,
      attendanceSummaries: attendanceBySubject,
      overallAttendancePct,
      lowAttendanceAlerts,
      upcomingAssignments,
      todayDeadlines,
      todayClasses,
      nextUpcomingClass,
      pendingAcademicTasks,
      academicNotifications,
      upcomingExams,
      semesterGpa,
      overallCgpa,
      studyAnalytics,
      avgSubjectProgress,
      dueFlashcardsCount,
      careerCounts: {
        skills: careerItems.filter((c) => c.kind === 'skill').length,
        certifications: careerItems.filter((c) => c.kind === 'certification').length,
        resumes: careerItems.filter((c) => c.kind === 'resume').length,
        applications: careerItems.filter((c) => c.kind === 'application').length,
      },
    })
  } catch (error) {
    if (error instanceof Error && error.message === 'Unauthorized') {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
    console.error('[academic overview GET]', error)
    return NextResponse.json({ error: 'Failed to load academic overview' }, { status: 500 })
  }
}
