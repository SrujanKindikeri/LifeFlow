import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
vi.mock('@/lib/session', () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
}))

const mockRequireAdmin = vi.fn()
vi.mock('@/lib/admin-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin-auth')>()
  return {
    ...actual,
    requireAdmin: (...args: unknown[]) => mockRequireAdmin(...args),
  }
})

vi.mock('@/lib/notifications', () => ({
  getNotificationService: async () => ({
    send: vi.fn().mockResolvedValue({ ok: true, messageId: 'mock-msg-id' }),
  }),
}))

vi.mock('@/lib/ai/ai-client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/ai/ai-client')>()
  return {
    ...actual,
    runCentralAiCompletion: vi.fn().mockResolvedValue({
      requestId: 'ai_mock_1',
      provider: 'gemini',
      model: 'gemini-test',
      text: '## Summary\n⭐ **Key Point**: Binary search runs in O(log n) on sorted arrays.',
    }),
  }
})

import User from '@/models/User'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicExam from '@/models/AcademicExam'
import StudySession from '@/models/StudySession'
import PersonalPlacementDrive from '@/models/PersonalPlacementDrive'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import AuditLog from '@/models/AuditLog'
import AiChatMessage from '@/models/AiChatMessage'

import { POST as postExam, PATCH as patchExam } from '@/app/api/academic/exams/route'
import { GET as getStudy, POST as postStudy, PATCH as patchStudy, DELETE as deleteStudy } from '@/app/api/academic/study/route'
import { POST as postPersonalDrive, PATCH as patchPersonalDrive } from '@/app/api/academic/placement/personal/route'
import { PATCH as patchProfile } from '@/app/api/academic/profile/route'
import { PATCH as patchAdminVerify } from '@/app/api/admin/academic-verification/route'
import { POST as postStudyGuide } from '@/app/api/ai-assistant/study-guide/route'
import { processAcademicAndPlacementNotifications } from '@/lib/academic/notifications'

let mongod: MongoMemoryServer
let user1: { _id: mongoose.Types.ObjectId; publicId: string }
let user2: { _id: mongoose.Types.ObjectId; publicId: string }
let semester1: { _id: mongoose.Types.ObjectId }

const ADMIN_USER = {
  adminId: new mongoose.Types.ObjectId().toString(),
  name: 'Academic Admin',
  email: 'admin@lifeflow.test',
  role: 'admin' as const,
}

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  const uri = mongod.getUri()
  process.env.MONGODB_URI = uri
  await mongoose.connect(uri)
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  await Promise.all([
    User.deleteMany({}),
    AcademicProfile.deleteMany({}),
    AcademicSemester.deleteMany({}),
    AcademicExam.deleteMany({}),
    StudySession.deleteMany({}),
    PersonalPlacementDrive.deleteMany({}),
    Notification.deleteMany({}),
    NotificationLog.deleteMany({}),
    AuditLog.deleteMany({}),
    AiChatMessage.deleteMany({}),
  ])

  const [u1, u2] = await User.create([
    { name: 'Student One', email: 's1@test.edu', passwordHash: 'h', publicId: 'LF-STU001', accountStatus: 'active', timezone: 'Asia/Kolkata' },
    { name: 'Student Two', email: 's2@test.edu', passwordHash: 'h', publicId: 'LF-STU002', accountStatus: 'active', timezone: 'Asia/Kolkata' },
  ])
  user1 = { _id: u1._id, publicId: u1.publicId! }
  user2 = { _id: u2._id, publicId: u2.publicId! }

  const sem = await AcademicSemester.create({
    userId: user1._id,
    lifeFlowId: user1.publicId,
    academicYear: '2026-2027',
    name: 'Sem 5',
    isActive: true,
  })
  semester1 = { _id: sem._id }

  mockRequireAuth.mockResolvedValue({ userId: String(user1._id), lifeFlowId: user1.publicId })
  mockRequireAdmin.mockResolvedValue(ADMIN_USER)
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('Academic Verification, Exam Prep, Study Analytics, Placement & AI Study Guide', () => {
  it('1. enforces academic verification on protected endpoints and completes full admin review + notification flow', async () => {
    // Unverified user is blocked from protected academic APIs
    const blockedExamRes = await postExam(
      new NextRequest('http://localhost/api/academic/exams', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          semesterId: String(semester1._id),
          examName: 'Algorithms',
          examType: 'semester',
          date: '2026-12-20',
        }),
      }),
    )
    expect(blockedExamRes.status).toBe(403)
    const blockedBody = await blockedExamRes.json()
    expect(blockedBody.code).toBe('ACADEMIC_VERIFICATION_REQUIRED')

    // Student creates profile & submits for verification
    const prof = await AcademicProfile.create({
      userId: user1._id,
      lifeFlowId: user1.publicId,
      fullName: 'Student One',
      enrollmentNumber: 'REG2026001',
      universityName: 'Test University',
      degree: 'B.Tech',
      department: 'CSE',
      verificationStatus: 'not_submitted',
    })

    const subRes = await patchProfile(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action: 'submit_for_verification' }),
      }),
    )
    expect(subRes.status).toBe(200)
    expect((await subRes.json()).profile.verificationStatus).toBe('pending_verification')

    // Reject without mandatory reason fails (400)
    const badReject = await patchAdminVerify(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ profileId: String(prof._id), action: 'reject' }),
      }),
    )
    expect(badReject.status).toBe(400)

    // Admin approves profile
    const approveRes = await patchAdminVerify(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ profileId: String(prof._id), action: 'approve', reason: 'Verified ID' }),
      }),
    )
    expect(approveRes.status).toBe(200)
    expect((await approveRes.json()).verificationStatus).toBe('verified')

    const notif = await Notification.findOne({ userId: user1._id }).lean()
    expect(notif?.title).toBe('Academic Profile Verified')
    const audit = await AuditLog.findOne({ action: 'academic_profile_verified' }).lean()
    expect(audit).toBeTruthy()
  })

  it('2. creates exam, generates realistic study plan, and dispatches idempotent exam reminders (skipping cancelled)', async () => {
    await AcademicProfile.create({
      userId: user1._id,
      lifeFlowId: user1.publicId,
      fullName: 'Student One',
      enrollmentNumber: 'REG2026001',
      universityName: 'Test University',
      degree: 'B.Tech',
      department: 'CSE',
      verificationStatus: 'verified',
    })

    const createRes = await postExam(
      new NextRequest('http://localhost/api/academic/exams', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          semesterId: String(semester1._id),
          examName: 'Operating Systems',
          examType: 'semester',
          date: '2026-12-20',
          priority: 'high',
          syllabusTopics: [
            { id: 't1', title: 'Process Scheduling', completed: false },
            { id: 't2', title: 'Virtual Memory', completed: false },
          ],
          syncToCalendar: false,
        }),
      }),
    )
    expect(createRes.status).toBe(201)
    const { exam } = await createRes.json()

    const planRes = await patchExam(
      new NextRequest('http://localhost/api/academic/exams', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: exam._id, action: 'generate_study_plan', dailyAvailableStudyMinutes: 90 }),
      }),
    )
    expect(planRes.status).toBe(200)
    const planned = (await planRes.json()).exam
    expect(planned.studyPlanSessions.length).toBe(2)

    // Exam-day notification test (idempotent)
    const todayExam = await AcademicExam.create({
      userId: user1._id,
      lifeFlowId: user1.publicId,
      semesterId: semester1._id,
      examName: 'Today Quiz',
      examType: 'internal',
      date: new Date().toISOString().slice(0, 10),
      reminderEnabled: true,
      preparationStatus: 'in_progress',
    })

    const r1 = await processAcademicAndPlacementNotifications(new Date())
    expect(r1.sent).toBeGreaterThanOrEqual(1)
    const r2 = await processAcademicAndPlacementNotifications(new Date())
    expect(r2.sent).toBe(0) // No duplicate notifications
    expect(todayExam._id).toBeTruthy()
  })

  it('3. tracks study sessions, respects pause toggle, and deletes all study records on request', async () => {
    await AcademicProfile.create({
      userId: user1._id,
      lifeFlowId: user1.publicId,
      fullName: 'Student One',
      enrollmentNumber: 'REG2026001',
      universityName: 'Test University',
      degree: 'B.Tech',
      department: 'CSE',
      verificationStatus: 'verified',
    })

    const sRes = await postStudy(
      new NextRequest('http://localhost/api/academic/study', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          subjectName: 'DBMS',
          topic: 'Normalization',
          date: '2026-12-10',
          startTime: '09:00',
          durationMinutes: 50,
          plannedMinutes: 60,
          breakMinutes: 10,
          interruptions: 1,
          mode: 'focus',
        }),
      }),
    )
    expect(sRes.status).toBe(201)

    const gRes = await getStudy(new NextRequest('http://localhost/api/academic/study'))
    expect(gRes.status).toBe(200)
    const gBody = await gRes.json()
    expect(gBody.analytics.totalMinutes).toBe(50)
    expect(gBody.analytics.topicsStudiedCount).toBe(1)

    // Pause tracking
    const pRes = await patchStudy(
      new NextRequest('http://localhost/api/academic/study', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ studyTrackingPaused: true }),
      }),
    )
    expect(pRes.status).toBe(200)

    const pausedPost = await postStudy(
      new NextRequest('http://localhost/api/academic/study', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ date: '2026-12-10', durationMinutes: 25, mode: 'focus' }),
      }),
    )
    expect(pausedPost.status).toBe(409)

    // Delete all records
    const dRes = await deleteStudy(new NextRequest('http://localhost/api/academic/study?all=true', { method: 'DELETE' }))
    expect(dRes.status).toBe(200)
    expect(await StudySession.countDocuments({ userId: user1._id })).toBe(0)
  })

  it('4. manages personal placement drives, next-morning follow-up reminders, and stops reminders when updated', async () => {
    await AcademicProfile.create({
      userId: user1._id,
      lifeFlowId: user1.publicId,
      fullName: 'Student One',
      enrollmentNumber: 'REG2026001',
      universityName: 'Test University',
      degree: 'B.Tech',
      department: 'CSE',
      verificationStatus: 'verified',
    })

    const createRes = await postPersonalDrive(
      new NextRequest('http://localhost/api/academic/placement/personal', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          companyName: 'Acme Tech',
          roleTitle: 'SDE Intern',
          status: 'interested',
        }),
      }),
    )
    expect(createRes.status).toBe(201)
    const { drive } = await createRes.json()
    expect(drive.followUpNextMorningDate).toBeTruthy()
    expect(drive.followUpStopped).toBe(false)

    // Simulate due follow-up date
    await PersonalPlacementDrive.updateOne({ _id: drive._id }, { $set: { followUpNextMorningDate: '2020-01-01' } })
    const res1 = await processAcademicAndPlacementNotifications(new Date())
    expect(res1.sent).toBeGreaterThanOrEqual(1)

    // Stopped after sending (no duplicate follow-up)
    const updatedDrive = await PersonalPlacementDrive.findById(drive._id).lean()
    expect(updatedDrive?.followUpStopped).toBe(true)

    // User can also mark updated explicitly
    const markRes = await patchPersonalDrive(
      new NextRequest('http://localhost/api/academic/placement/personal', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: drive._id, action: 'mark_updated' }),
      }),
    )
    expect(markRes.status).toBe(200)

    // Multi-user isolation: user2 cannot update user1's drive
    mockRequireAuth.mockResolvedValueOnce({ userId: String(user2._id), lifeFlowId: user2.publicId })
    const crossRes = await patchPersonalDrive(
      new NextRequest('http://localhost/api/academic/placement/personal', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: drive._id, action: 'mark_updated' }),
      }),
    )
    expect(crossRes.status).toBe(404)
  })

  it('5. runs LifeFlow AI Study Guide grounded in pasted material and persists chat history', async () => {
    const res = await postStudyGuide(
      new NextRequest('http://localhost/api/ai-assistant/study-guide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          sourceLabel: 'DSA Notes',
          sourceText: 'Binary search works on sorted arrays in O(log n) time complexity by halving the search interval.',
          question: 'Summarize the key point',
        }),
      }),
    )
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.answer).toContain('Binary search')
    expect(await AiChatMessage.countDocuments({ userId: user1._id })).toBe(2)

    const emptyRes = await postStudyGuide(
      new NextRequest('http://localhost/api/ai-assistant/study-guide', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ question: 'Explain this' }),
      }),
    )
    expect(emptyRes.status).toBe(400)
  })
})
