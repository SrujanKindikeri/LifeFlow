import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'
import Task from '@/models/Task'
import CalendarEvent from '@/models/CalendarEvent'
import Note from '@/models/Note'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import AttendanceSession from '@/models/AttendanceSession'

const mockState = vi.hoisted(() => ({
  headersMap: new Map<string, string>(),
  cookiesMap: new Map<string, string>(),
}))

vi.mock('next/headers', () => ({
  headers: async () => new Headers(Array.from(mockState.headersMap.entries())),
  cookies: async () => ({
    get: (name: string) => {
      const val = mockState.cookiesMap.get(name)
      return val !== undefined ? { name, value: val } : undefined
    },
    getAll: () =>
      Array.from(mockState.cookiesMap.entries()).map(([name, value]) => ({ name, value })),
    set: (name: string, value: string) => {
      mockState.cookiesMap.set(name, value)
    },
    delete: (name: string) => {
      mockState.cookiesMap.delete(name)
    },
  }),
}))

import { sealSessionData } from '@/lib/session'
import {
  DEFAULT_GRADE_SCALE_4,
  calculateAttendanceSummary,
  calculateRequiredTargetGpa,
  calculateWeightedGpa,
  computeNextSm2Schedule,
  resolveGradeFromPercentage,
  summarizeStudyAnalytics,
} from '@/lib/academic/engine'
import { localDateTimeToUtc } from '@/lib/calendar/engine'
import { processAcademicReminders } from '@/lib/notificationScheduler'

import { GET as overviewGet } from '@/app/api/academic/overview/route'
import { POST as foundationPost } from '@/app/api/academic/foundation/route'
import { POST as attendancePost } from '@/app/api/academic/attendance/route'
import { POST as assignmentsPost } from '@/app/api/academic/assignments/route'
import { POST as examsPost } from '@/app/api/academic/exams/route'
import { POST as gpaPost, GET as gpaGet } from '@/app/api/academic/gpa/route'
import { POST as studyPost } from '@/app/api/academic/study/route'
import { POST as careerPost } from '@/app/api/academic/career/route'
import { POST as flashcardsPost, PATCH as flashcardsPatch } from '@/app/api/academic/flashcards/route'
import { POST as flashcardGenPost } from '@/app/api/academic/flashcards/generate/route'
import { POST as syncPost } from '@/app/api/sync/route'

async function asUser(user: { _id: unknown; name: string; email: string }) {
  mockState.cookiesMap.clear()
  const hdrs = new Headers()
  const now = Date.now()
  const token = await sealSessionData(
    {
      userId: String(user._id),
      name: user.name,
      email: user.email,
      isLoggedIn: true,
      emailVerified: true,
      loginAt: now,
      lastActiveAt: now,
    },
    hdrs,
  )
  mockState.cookiesMap.set('lifeflow_session', token)
}

function makeReq(url: string, method = 'GET', body?: unknown) {
  return new NextRequest(url, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
}

describe('LifeFlow Complete Academic Section (All 8 Modules)', () => {
  beforeAll(async () => {
    await startDb()
  })

  afterAll(async () => {
    await stopDb()
  })

  beforeEach(async () => {
    await clearDb()
    mockState.cookiesMap.clear()
    mockState.headersMap.clear()
  })

  it('calculates attendance %, consecutive classes needed, cancelled/holiday exclusion, and mathematical impossibility accurately', () => {
    const records = [
      { subjectId: 's1', date: '2026-12-01', status: 'present' as const },
      { subjectId: 's1', date: '2026-12-02', status: 'present' as const },
      { subjectId: 's1', date: '2026-12-03', status: 'absent' as const },
      { subjectId: 's1', date: '2026-12-04', status: 'absent' as const },
      { subjectId: 's1', date: '2026-12-05', status: 'cancelled' as const },
      { subjectId: 's1', date: '2026-12-06', status: 'holiday' as const },
    ]

    // 2 present, 2 absent => 50%. To reach 75%: (2 + x)/(4 + x) >= 0.75 => x = 4
    const s75 = calculateAttendanceSummary('s1', records, {
      targetPercentage: 75,
      countExcusedAsPresent: false,
    })
    expect(s75.attendedCount).toBe(2)
    expect(s75.totalCountedClasses).toBe(4)
    expect(s75.percentage).toBe(50)
    expect(s75.belowTarget).toBe(true)
    expect(s75.classesNeededToReachTarget).toBe(4)
    expect(s75.impossibilityReason).toBeNull()

    // 100% target with recorded absences is mathematically impossible
    const s100 = calculateAttendanceSummary('s1', records, {
      targetPercentage: 100,
      countExcusedAsPresent: false,
    })
    expect(s100.classesNeededToReachTarget).toBeNull()
    expect(s100.impossibilityReason).toContain('mathematically impossible')
  })

  it('calculates configurable GPA/CGPA, separates official vs estimated, and computes target GPA', () => {
    const resolved = resolveGradeFromPercentage(91, DEFAULT_GRADE_SCALE_4)
    expect(resolved.letter).toBe('A-')
    expect(resolved.points).toBe(3.7)

    const gpa = calculateWeightedGpa([
      { semesterId: 'sem1', subjectName: 'OS', credits: 4, gradePoints: 9, isEstimated: false },
      { semesterId: 'sem1', subjectName: 'DBMS', credits: 3, gradePoints: 8, isEstimated: true },
    ])
    // (36 + 24) / 7 = 8.57
    expect(gpa.gpa).toBe(8.57)
    expect(gpa.officialGpa).toBe(9)
    expect(gpa.estimatedIncluded).toBe(true)

    const target = calculateRequiredTargetGpa({
      completedCredits: 20,
      currentCgpa: 8.0,
      upcomingCredits: 20,
      targetCgpa: 8.5,
      maxScalePoints: 10,
    })
    expect(target.achievable).toBe(true)
    expect(target.requiredGpa).toBe(9)

    const impossible = calculateRequiredTargetGpa({
      completedCredits: 40,
      currentCgpa: 7.0,
      upcomingCredits: 10,
      targetCgpa: 9.5,
      maxScalePoints: 10,
    })
    expect(impossible.achievable).toBe(false)
  })

  it('computes SM-2 spaced repetition and real study analytics accurately', () => {
    const good1 = computeNextSm2Schedule({}, 4, '2026-12-05')
    expect(good1.repetitions).toBe(1)
    expect(good1.intervalDays).toBe(1)
    expect(good1.nextReviewDate).toBe('2026-12-06')

    const good2 = computeNextSm2Schedule(good1, 5, '2026-12-06')
    expect(good2.repetitions).toBe(2)
    expect(good2.intervalDays).toBe(6)
    expect(good2.nextReviewDate).toBe('2026-12-12')

    const reset = computeNextSm2Schedule(good2, 1, '2026-12-12')
    expect(reset.repetitions).toBe(0)
    expect(reset.intervalDays).toBe(1)

    const analytics = summarizeStudyAnalytics(
      [
        { subjectId: 's1', subjectName: 'OS', date: '2026-12-05', durationMinutes: 90, breakMinutes: 10 },
      ],
      [
        { _id: 's1', name: 'OS', code: 'CS301' },
        { _id: 's2', name: 'Math', code: 'MA201' },
      ],
      '2026-12-05',
    )
    expect(analytics.todayMinutes).toBe(90)
    expect(analytics.lowAttentionSubjects[0].subjectId).toBe('s2')
  })

  it('enforces user isolation, duplicate prevention, Task/Calendar/Note integrations, and full 8-module API flow', async () => {
    const userA = await createUser({ email: 'acad-a@test.com', timezone: 'Asia/Kolkata' })
    const userB = await createUser({ email: 'acad-b@test.com', timezone: 'Asia/Kolkata' })

    const AcademicProfile = (await import('@/models/AcademicProfile')).default
    await AcademicProfile.create({
      userId: userA._id,
      lifeFlowId: userA.publicId,
      fullName: 'User A',
      enrollmentNumber: 'ENR-A-001',
      universityName: 'NIT Test',
      degree: 'B.Tech',
      department: 'CSE',
      verificationStatus: 'verified',
    })

    await asUser(userA)

    // 1. Foundation: Institution -> Semester -> Subject (+ duplicate code rejection)
    const instRes = await foundationPost(
      makeReq('http://localhost:3000/api/academic/foundation', 'POST', {
        entity: 'institution',
        data: { name: 'NIT Test', attendanceTargetPercent: 75, maxGpaScale: 10 },
      }),
    )
    expect(instRes.status).toBe(201)
    const { institution } = await instRes.json()

    const semRes = await foundationPost(
      makeReq('http://localhost:3000/api/academic/foundation', 'POST', {
        entity: 'semester',
        data: { institutionId: institution._id, academicYear: '2026-27', name: 'Sem 5', isActive: true },
      }),
    )
    expect(semRes.status).toBe(201)
    const { semester } = await semRes.json()

    const subRes = await foundationPost(
      makeReq('http://localhost:3000/api/academic/foundation', 'POST', {
        entity: 'subject',
        data: { semesterId: semester._id, name: 'Operating Systems', code: 'CS301', credits: 4 },
      }),
    )
    expect(subRes.status).toBe(201)
    const { subject } = await subRes.json()

    const dupSubRes = await foundationPost(
      makeReq('http://localhost:3000/api/academic/foundation', 'POST', {
        entity: 'subject',
        data: { semesterId: semester._id, name: 'OS Dup', code: 'cs301', credits: 4 },
      }),
    )
    expect(dupSubRes.status).toBe(409)

    // 2. Attendance (+ duplicate session prevention)
    const att1 = await attendancePost(
      makeReq('http://localhost:3000/api/academic/attendance', 'POST', {
        subjectId: subject._id,
        semesterId: semester._id,
        date: '2026-12-05',
        sessionLabel: 'Lecture 1',
        status: 'present',
      }),
    )
    expect(att1.status).toBe(201)

    const attDup = await attendancePost(
      makeReq('http://localhost:3000/api/academic/attendance', 'POST', {
        subjectId: subject._id,
        semesterId: semester._id,
        date: '2026-12-05',
        sessionLabel: 'Lecture 1',
        status: 'absent',
      }),
    )
    expect(attDup.status).toBe(409)

    // 3. Assignment -> auto-syncs to Task + CalendarEvent
    const asgRes = await assignmentsPost(
      makeReq('http://localhost:3000/api/academic/assignments', 'POST', {
        kind: 'assignment',
        semesterId: semester._id,
        subjectId: subject._id,
        title: 'Kernel Lab 1',
        dueDate: '2026-12-10',
        syncToTasks: true,
        syncToCalendar: true,
      }),
    )
    expect(asgRes.status).toBe(201)
    expect(await Task.countDocuments({ userId: userA._id })).toBe(1)
    expect(await CalendarEvent.countDocuments({ userId: userA._id })).toBe(1)

    // 4. Exam -> auto-syncs to CalendarEvent
    const exmRes = await examsPost(
      makeReq('http://localhost:3000/api/academic/exams', 'POST', {
        semesterId: semester._id,
        subjectId: subject._id,
        examName: 'OS Midterm',
        date: '2026-12-15',
        startTime: '10:00',
        syncToCalendar: true,
      }),
    )
    expect(exmRes.status).toBe(201)
    expect(await CalendarEvent.countDocuments({ userId: userA._id })).toBe(2)

    // 5. GPA, 6. Study, 7. Career
    expect(
      (
        await gpaPost(
          makeReq('http://localhost:3000/api/academic/gpa', 'POST', {
            semesterId: semester._id,
            subjectId: subject._id,
            subjectName: 'Operating Systems',
            credits: 4,
            gradePoints: 9,
          }),
        )
      ).status,
    ).toBe(201)

    expect(
      (
        await studyPost(
          makeReq('http://localhost:3000/api/academic/study', 'POST', {
            semesterId: semester._id,
            subjectId: subject._id,
            date: '2026-12-05',
            durationMinutes: 60,
          }),
        )
      ).status,
    ).toBe(201)

    expect(
      (
        await careerPost(
          makeReq('http://localhost:3000/api/academic/career', 'POST', {
            kind: 'application',
            title: 'SWE Intern',
            issuerOrCompany: 'Acme Corp',
            status: 'interviewing',
            dateSecondary: '2026-12-20',
            syncInterviewToCalendar: true,
          }),
        )
      ).status,
    ).toBe(201)

    // 8. Flashcards + Notes-to-Flashcards generation (aiGenerated: true)
    const note = await Note.create({
      userId: userA._id,
      lifeFlowId: userA.publicId,
      title: 'OS Notes',
      content: 'Deadlock: Mutual exclusion, hold and wait, no preemption, circular wait.',
    })
    const genRes = await flashcardGenPost(
      makeReq('http://localhost:3000/api/academic/flashcards/generate', 'POST', {
        noteIds: [note._id.toString()],
      }),
    )
    expect(genRes.status).toBe(200)
    const { draftCards } = await genRes.json()
    expect(draftCards[0].aiGenerated).toBe(true)

    const deckRes = await flashcardsPost(
      makeReq('http://localhost:3000/api/academic/flashcards', 'POST', {
        title: 'OS Flashcards',
        subjectId: subject._id,
        cards: draftCards,
      }),
    )
    expect(deckRes.status).toBe(201)
    const { deck } = await deckRes.json()

    const revRes = await flashcardsPatch(
      makeReq('http://localhost:3000/api/academic/flashcards', 'PATCH', {
        id: deck._id,
        action: 'review',
        cardId: draftCards[0].id,
        quality: 4,
      }),
    )
    expect(revRes.status).toBe(200)

    // Overview returns complete live summary
    const ovRes = await overviewGet(makeReq('http://localhost:3000/api/academic/overview'))
    expect(ovRes.status).toBe(200)
    const ov = await ovRes.json()
    expect(ov.subjects).toHaveLength(1)
    expect(ov.overallCgpa.gpa).toBe(9)

    // User B cannot see User A's academic records
    await asUser(userB)
    const bOv = await (await overviewGet(makeReq('http://localhost:3000/api/academic/overview'))).json()
    expect(bOv.subjects).toHaveLength(0)
    expect(bOv.institutions).toHaveLength(0)
    const bGpa = await (await gpaGet(makeReq('http://localhost:3000/api/academic/gpa'))).json()
    expect(bGpa.grades).toHaveLength(0)

    // Cross-user subject creation attempt fails with 404
    const crossSub = await foundationPost(
      makeReq('http://localhost:3000/api/academic/foundation', 'POST', {
        entity: 'subject',
        data: { semesterId: semester._id, name: 'Hijack', code: 'CS999' },
      }),
    )
    expect(crossSub.status).toBe(404)
  })

  it('supports idempotent offline sync push and deduplicated Academic notifications', async () => {
    const userDoc = await createUser({
      email: 'acad-sync@test.com',
      timezone: 'Asia/Kolkata',
      notificationPreferences: {
        taskReminders: true,
        habitReminders: true,
        spendingAlerts: true,
        dailySummary: true,
        inAppEnabled: true,
        quietHoursEnabled: false,
      },
    })
    await asUser(userDoc)

    const semRes = await foundationPost(
      makeReq('http://localhost:3000/api/academic/foundation', 'POST', {
        entity: 'semester',
        data: { academicYear: '2026-27', name: 'Sem 6', isActive: true },
      }),
    )
    const { semester } = await semRes.json()
    const subRes = await foundationPost(
      makeReq('http://localhost:3000/api/academic/foundation', 'POST', {
        entity: 'subject',
        data: { semesterId: semester._id, name: 'Networks', code: 'CS302', credits: 4 },
      }),
    )
    const { subject } = await subRes.json()

    const mutId = '33333333-3333-4333-8333-333333333333'
    const syncPayload = {
      mutations: [
        {
          mutationId: mutId,
          entityType: 'attendanceRecord',
          entityId: 'local_att_1',
          op: 'create',
          payload: {
            subjectId: subject._id,
            semesterId: semester._id,
            date: '2026-12-05',
            sessionLabel: 'Lab 1',
            status: 'present',
          },
        },
      ],
    }
    const s1 = await syncPost(makeReq('http://localhost:3000/api/sync', 'POST', syncPayload))
    expect(s1.status).toBe(200)
    const s2 = await syncPost(makeReq('http://localhost:3000/api/sync', 'POST', syncPayload))
    expect(s2.status).toBe(200)
    expect(await AttendanceSession.countDocuments({ userId: userDoc._id })).toBe(1)

    // Create assignment due on 2026-12-05 and verify ACADEMIC_REMINDER deduplication
    await assignmentsPost(
      makeReq('http://localhost:3000/api/academic/assignments', 'POST', {
        semesterId: semester._id,
        title: 'Networks Socket Project',
        dueDate: '2026-12-05',
        syncToTasks: false,
        syncToCalendar: false,
      }),
    )
    const freshUser = await User.findById(userDoc._id).lean()
    const nowAt905 = localDateTimeToUtc('2026-12-05', '09:05', 'Asia/Kolkata')
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const run1 = await processAcademicReminders(freshUser as any, nowAt905, 'http://localhost:3000', 3600)
    expect(run1.sent).toBe(1)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const run2 = await processAcademicReminders(freshUser as any, nowAt905, 'http://localhost:3000', 3600)
    expect(run2.sent).toBe(0)
    expect(await Notification.countDocuments({ userId: userDoc._id })).toBe(1)
    expect(await NotificationLog.countDocuments({ userId: userDoc._id })).toBe(1)
  })
})
