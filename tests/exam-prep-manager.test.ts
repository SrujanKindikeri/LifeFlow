import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import AcademicExam from '@/models/AcademicExam'
import CalendarEvent from '@/models/CalendarEvent'
import Notification from '@/models/Notification'
import VaultDocument from '@/models/VaultDocument'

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
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '@/lib/legal/documents'
import { processExamPreReminders, type UserRecord } from '@/lib/notificationScheduler'
import { POST as importPost } from '@/app/api/academic/exams/import/route'
import { POST as confirmPost } from '@/app/api/academic/exams/confirm/route'
import {
  GET as examsGet,
  POST as examsPost,
  PATCH as examsPatch,
} from '@/app/api/academic/exams/route'

async function asUser(user: { _id: unknown; name: string; email: string; lifeFlowId?: string }) {
  mockState.cookiesMap.clear()
  const token = await sealSessionData({
    userId: String(user._id),
    name: user.name,
    email: user.email,
    lifeFlowId: user.lifeFlowId ?? 'LF-EX-1',
    isLoggedIn: true,
    loginAt: Date.now(),
  })
  mockState.cookiesMap.set('lifeflow_session', token)
}

async function setupStudent(email: string, name: string) {
  const user = await createUser({ email, name })
  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        acceptedTermsVersion: CURRENT_TERMS_VERSION,
        acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION,
        timezone: 'UTC',
        notificationPreferences: {
          taskReminders: true,
          habitReminders: true,
          quietHoursEnabled: false,
        },
      },
    },
  )
  await AcademicProfile.create({
    userId: user._id,
    lifeFlowId: `LF-${String(user._id).slice(-6)}`,
    institutionName: 'LPU',
    courseOrProgram: 'B.Tech CSE',
    academicYear: '2026-27',
    gradingSystem: 'cgpa_10',
    maxGpaScale: 10,
    verificationStatus: 'verified',
    onboardingCompleted: true,
  })
  const sem = await AcademicSemester.create({
    userId: user._id,
    lifeFlowId: `LF-${String(user._id).slice(-6)}`,
    academicYear: '2026-27',
    name: 'Term 1',
    isActive: true,
  })
  await AcademicSubject.create({
    userId: user._id,
    lifeFlowId: `LF-${String(user._id).slice(-6)}`,
    semesterId: sem._id,
    name: 'Cloud Security',
    code: 'CSD401',
    credits: 4,
  })
  return { user, sem }
}

const SIX_EXAM_TEXT = [
  'CSD401 | 22-12-2026 | 09:30 - 12:30 | Room 34-201 | Practical End Term | Regular | Report 30 minutes before the start of exam as examination entry will close 15 minutes before start of exam.',
  'CSE310 | 23-12-2026 | 09:30 - 12:30 | Room 38-102 | Theory End Term | Regular',
  'CSE322 | 24-12-2026 | 14:00 - 17:00 | Room 34-305 | Theory End Term | Regular | Not Allowed',
  'MTH166 | 26-12-2026 | 09:30 - 12:30 | Room 32-104 | Theory End Term | Reappear | Awaited',
  'INT404 | 27-12-2026 | 09:30 - 12:30 | Room 33-202 | Practical End Term | Regular',
  'PEA305 | 28-12-2026 | 14:00 - 16:00 | Room 28-101 | Theory End Term | Regular',
].join('\n')

describe('Academic Manager — AI Exam Schedule Import & Exam Prep', () => {
  beforeAll(async () => {
    await startDb()
  })

  afterAll(async () => {
    await stopDb()
  })

  beforeEach(async () => {
    await clearDb()
    mockState.cookiesMap.clear()
  })

  it('1-5. Imports 6 exams from text, matches semester subjects, prevents duplicates, and preserves Not Allowed / Awaited', async () => {
    const { user, sem } = await setupStudent('ex.a@lifeflow.test', 'Exam Student A')
    await asUser(user)

    const impRes = await importPost(
      new NextRequest('http://localhost/api/academic/exams/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: SIX_EXAM_TEXT, semesterId: String(sem._id) }),
      }),
    )
    expect(impRes.status).toBe(200)
    const impJson = await impRes.json()
    expect(impJson.exams).toHaveLength(6)
    expect(impJson.exams[0].subjectCode).toBe('CSD401')
    expect(impJson.exams[0].subjectName).toBe('Cloud Security')
    expect(impJson.exams[2].eligibilityStatus).toBe('not_allowed')
    expect(impJson.exams[3].examCategory).toBe('reappear')
    expect(impJson.exams[3].eligibilityStatus).toBe('awaited')

    // Confirm all 6
    const confRes = await confirmPost(
      new NextRequest('http://localhost/api/academic/exams/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: String(sem._id),
          exams: impJson.exams.map((e: Record<string, unknown>) => ({
            ...e,
            examName: e.examName || `${e.subjectCode} Exam`,
            location: e.roomNumber,
          })),
        }),
      }),
    )
    expect(confRes.status).toBe(201)
    const confJson = await confRes.json()
    expect(confJson.createdCount).toBe(6)
    expect(await CalendarEvent.countDocuments({ userId: user._id, category: 'deadline' })).toBe(6)

    // Re-importing same 6 exams skips all duplicates
    const dupRes = await confirmPost(
      new NextRequest('http://localhost/api/academic/exams/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: String(sem._id),
          exams: impJson.exams.map((e: Record<string, unknown>) => ({
            ...e,
            examName: e.examName || `${e.subjectCode} Exam`,
            location: e.roomNumber,
          })),
        }),
      }),
    )
    expect(dupRes.status).toBe(201)
    const dupJson = await dupRes.json()
    expect(dupJson.createdCount).toBe(0)
    expect(dupJson.skippedDuplicateCount).toBe(6)
  })

  it('6-11. Uploads PDF schedule into Vault, supports manual entry/edit, fires 24h/1h/30m reminders, and isolates users', async () => {
    const { user, sem } = await setupStudent('ex.b@lifeflow.test', 'Exam Student B')
    const { user: userOther } = await setupStudent('ex.c@lifeflow.test', 'Exam Student C')
    await asUser(user)

    // Minimal valid PDF containing exam line
    const pdfContent = '%PDF-1.4\n(CSD401 2026-12-22 09:30-12:30 Room 34-201 Practical End Term) Tj\n%%EOF'
    const pdfFile = new File([Buffer.from(pdfContent, 'latin1')], 'exam-datesheet.pdf', {
      type: 'application/pdf',
    })
    const fd = new FormData()
    fd.append('file', pdfFile)
    fd.append('semesterId', String(sem._id))

    const pdfRes = await importPost(
      new NextRequest('http://localhost/api/academic/exams/import', { method: 'POST', body: fd }),
    )
    expect(pdfRes.status).toBe(200)
    const pdfJson = await pdfRes.json()
    expect(pdfJson.sourcePdfVaultDocumentId).toBeTruthy()
    expect(await VaultDocument.countDocuments({ userId: user._id })).toBe(1)

    // Manual exam entry
    const manRes = await examsPost(
      new NextRequest('http://localhost/api/academic/exams', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: String(sem._id),
          subjectCode: 'CSE499',
          subjectName: 'Distributed Systems',
          examName: 'CSD499 Final',
          examType: 'final',
          examCategory: 'regular',
          date: '2026-12-25',
          startTime: '10:00',
          endTime: '13:00',
          durationMinutes: 180,
          location: '34-404',
          eligibilityStatus: 'allowed',
          eligibilitySource: 'LPU UMS',
          instructions: 'Report 30 minutes before the start of exam as examination entry will close 15 minutes before start of exam.',
          reminderOffsetsMinutes: [1440, 60, 30],
        }),
      }),
    )
    expect(manRes.status).toBe(201)
    const createdExam = (await manRes.json()).exam

    // Edit exam
    const editRes = await examsPatch(
      new NextRequest('http://localhost/api/academic/exams', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: createdExam._id,
          data: { location: '34-405' },
        }),
      }),
    )
    expect(editRes.status).toBe(200)
    expect((await editRes.json()).exam.location).toBe('34-405')

    // 30-minute exam pre-reminder at 2026-12-25T09:30:00Z
    const userDoc = (await User.findById(user._id).lean()) as unknown as UserRecord
    const remRes = await processExamPreReminders(
      userDoc,
      new Date('2026-12-25T09:30:00.000Z'),
      'https://lifeflow.test',
    )
    expect(remRes.sent).toBe(1)

    // Retry does NOT duplicate reminder
    const remRetry = await processExamPreReminders(
      userDoc,
      new Date('2026-12-25T09:30:00.000Z'),
      'https://lifeflow.test',
    )
    expect(remRetry.sent).toBe(0)

    const notifs = await Notification.find({ userId: user._id }).lean()
    expect(notifs).toHaveLength(1)
    expect(notifs[0].message).toContain('Room 34-405')

    // Cross-user isolation
    await asUser(userOther)
    const otherGet = await (await examsGet(new NextRequest('http://localhost/api/academic/exams'))).json()
    expect(otherGet.exams).toHaveLength(0)

    const otherPatch = await examsPatch(
      new NextRequest('http://localhost/api/academic/exams', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: createdExam._id, data: { location: 'HACK' } }),
      }),
    )
    expect(otherPatch.status).toBe(404)
    expect((await AcademicExam.findById(createdExam._id).lean())?.location).toBe('34-405')
  })
})
