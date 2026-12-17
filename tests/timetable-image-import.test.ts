import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'
import User from '@/models/User'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicTimetableEntry from '@/models/AcademicTimetableEntry'
import CalendarEvent from '@/models/CalendarEvent'

const mockState = vi.hoisted(() => ({
  headersMap: new Map<string, string>(),
  cookiesMap: new Map<string, string>(),
  aiResponseText: '',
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

vi.mock('@/lib/ai/ai-config', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/ai-config')>('@/lib/ai/ai-config')
  return {
    ...actual,
    getCentralAiConfig: () => ({
      configured: true,
      providerKind: 'nvidia',
      baseUrl: 'https://mock.ai.local',
      apiKey: 'mock-key',
      model: 'mock-vision-v1',
      configurationMessage: 'Configured',
    }),
  }
})

vi.mock('@/lib/ai/ai-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/ai-client')>('@/lib/ai/ai-client')
  return {
    ...actual,
    runCentralAiCompletion: async () => ({
      text: mockState.aiResponseText,
      model: 'mock-vision-v1',
    }),
  }
})

import { sealSessionData } from '@/lib/session'
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '@/lib/legal/documents'
import { normalizeExtractedTimetableEntry } from '@/lib/academic/timetable-ai'
import {
  GET as imageGet,
  POST as imagePost,
  DELETE as imageDelete,
} from '@/app/api/academic/timetable/image/route'
import { POST as confirmPost } from '@/app/api/academic/timetable/confirm/route'
import { GET as timetableGet } from '@/app/api/academic/timetable/route'

// Minimal valid 1x1 PNG binary
const SAMPLE_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c63000100000500010d0a2db40000000049454e44ae426082',
  'hex',
)
// Minimal valid JPEG SOI + APP0 + EOI binary
const SAMPLE_JPG = Buffer.from('ffd8ffe000104a46494600010101004800480000ffd9', 'hex')

async function asUser(user: { _id: unknown; name: string; email: string; lifeFlowId?: string }) {
  mockState.cookiesMap.clear()
  const token = await sealSessionData({
    userId: String(user._id),
    name: user.name,
    email: user.email,
    lifeFlowId: user.lifeFlowId ?? 'LF-TT-1',
    isLoggedIn: true,
    loginAt: Date.now(),
  })
  mockState.cookiesMap.set('lifeflow_session', token)
}

async function setupVerifiedStudent(email: string, name: string) {
  const user = await createUser({ email, name })
  await User.updateOne(
    { _id: user._id },
    { $set: { acceptedTermsVersion: CURRENT_TERMS_VERSION, acceptedPrivacyVersion: CURRENT_PRIVACY_VERSION } },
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
  return { user, sem }
}

function makeUploadReq(file: File, fields: Record<string, string> = {}) {
  const fd = new FormData()
  fd.append('file', file)
  for (const [k, v] of Object.entries(fields)) fd.append(k, v)
  return new NextRequest('http://localhost/api/academic/timetable/image', {
    method: 'POST',
    body: fd,
  })
}

describe('Academic Manager — AI Timetable Image Import', () => {
  beforeAll(async () => {
    await startDb()
  })

  afterAll(async () => {
    await stopDb()
  })

  beforeEach(async () => {
    await clearDb()
    mockState.cookiesMap.clear()
    mockState.aiResponseText = JSON.stringify({
      academicTerm: 'Autumn 2026',
      warnings: ['Wednesday 14:00 cell was partially cropped'],
      entries: [
        {
          day: 'Monday',
          startTime: '09:00',
          endTime: '09:50',
          subjectCode: 'CSE202',
          subjectName: 'Object Oriented Programming',
          roomNumber: '34-402',
          facultyName: 'Dr. Sharma',
          classType: 'L',
          groupCode: 'K24PG',
          confidence: 0.96,
        },
        {
          day: 'Monday',
          startTime: '10:00',
          endTime: '11:40',
          subjectCode: 'CSE205',
          subjectName: 'Data Structures Lab',
          roomNumber: '38-105',
          facultyName: 'Prof. Verma',
          classType: 'P',
          groupCode: 'K24PG',
          confidence: 0.94,
        },
        {
          day: 'Wednesday',
          startTime: '',
          endTime: '',
          subjectCode: 'MTH166',
          subjectName: '',
          roomNumber: '',
          classType: 'L',
          confidence: 0.45,
          unclearReason: 'Time and room blurry in low-res area',
        },
      ],
    })
  })

  it('1. Flags unclear/ambiguous AI entries for user review instead of guessing', () => {
    const unclear = normalizeExtractedTimetableEntry(
      {
        day: 'Wednesday',
        startTime: '',
        endTime: '',
        subjectCode: 'MTH166',
        confidence: 0.45,
        unclearReason: 'Blurry time slot',
      },
      0,
    )
    expect(unclear.needsReview).toBe(true)
    expect(unclear.reviewReason).toContain('Blurry time slot')
    expect(unclear.reviewReason).toContain('Start/end time unclear')
  })

  it('2-7. Full lifecycle: upload PNG/JPG, byte-exact original image display, duplicate guard, confirmation save, replace & user isolation', async () => {
    const { user: userA, sem: semA } = await setupVerifiedStudent('tt.a@lifeflow.test', 'Alice')
    const { user: userB } = await setupVerifiedStudent('tt.b@lifeflow.test', 'Bob')

    await asUser(userA)

    // Reject non-image upload
    const badFile = new File([Buffer.from('plain text')], 'notes.txt', { type: 'text/plain' })
    const badRes = await imagePost(makeUploadReq(badFile, { semesterId: String(semA._id) }))
    expect(badRes.status).toBe(400)

    // Upload PNG timetable image
    const pngFile = new File([SAMPLE_PNG], 'lpu-timetable.png', { type: 'image/png' })
    const upRes = await imagePost(makeUploadReq(pngFile, { semesterId: String(semA._id) }))
    expect(upRes.status).toBe(201)
    const upJson = await upRes.json()
    expect(upJson.duplicate).toBe(false)
    expect(upJson.extractedEntries).toHaveLength(3)
    expect(upJson.extractedEntries[2].needsReview).toBe(true)

    // Entries are NOT saved until user confirms
    expect(await AcademicTimetableEntry.countDocuments({ userId: userA._id })).toBe(0)

    // Original image retrieval returns byte-for-byte identical PNG
    const rawRes = await imageGet(
      new NextRequest(`http://localhost/api/academic/timetable/image?imageId=${upJson.image._id}&raw=1`),
    )
    expect(rawRes.status).toBe(200)
    expect(rawRes.headers.get('content-type')).toBe('image/png')
    const rawBuf = Buffer.from(await rawRes.arrayBuffer())
    expect(rawBuf.equals(SAMPLE_PNG)).toBe(true)

    // Duplicate upload is detected safely
    const dupRes = await imagePost(makeUploadReq(pngFile, { semesterId: String(semA._id) }))
    expect(dupRes.status).toBe(200)
    expect((await dupRes.json()).duplicate).toBe(true)

    // User edits & confirms schedule (including fixing the unclear Wednesday entry + adding an overlapping conflict)
    const confirmRes = await confirmPost(
      new NextRequest('http://localhost/api/academic/timetable/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: String(semA._id),
          imageId: upJson.image._id,
          replaceExisting: true,
          entries: [
            {
              dayOfWeek: 1,
              startTime: '09:00',
              endTime: '09:50',
              subjectCode: 'CSE202',
              subjectName: 'Object Oriented Programming',
              roomNumber: '34-402',
              facultyName: 'Dr. Sharma',
              classType: 'L',
              groupCode: 'K24PG',
              academicTerm: 'Autumn 2026',
            },
            {
              dayOfWeek: 1,
              startTime: '09:30',
              endTime: '10:30',
              subjectCode: 'CSE205',
              subjectName: 'Data Structures Lab',
              roomNumber: '38-105',
              facultyName: 'Prof. Verma',
              classType: 'P',
              groupCode: 'K24PG',
              academicTerm: 'Autumn 2026',
            },
          ],
        }),
      }),
    )
    expect(confirmRes.status).toBe(201)
    const confirmJson = await confirmRes.json()
    expect(confirmJson.createdCount).toBe(2)
    expect(confirmJson.conflicts.overlaps.length).toBe(1)

    // Calendar events created for cross-device sync (Desktop / Android / Dynamic Island)
    expect(await CalendarEvent.countDocuments({ userId: userA._id, category: 'class' })).toBe(2)

    // Replace image with a JPG timetable
    const jpgFile = new File([SAMPLE_JPG], 'updated-timetable.jpg', { type: 'image/jpeg' })
    const repRes = await imagePost(makeUploadReq(jpgFile, { semesterId: String(semA._id), replace: 'true' }))
    expect(repRes.status).toBe(201)
    const repJson = await repRes.json()
    expect(repJson.image.filename).toBe('updated-timetable.jpg')

    // Cross-user isolation: User B cannot view, download, or delete User A's image or entries
    await asUser(userB)
    const bList = await (await imageGet(new NextRequest('http://localhost/api/academic/timetable/image'))).json()
    expect(bList.images).toHaveLength(0)

    const bRaw = await imageGet(
      new NextRequest(`http://localhost/api/academic/timetable/image?imageId=${repJson.image._id}&raw=1`),
    )
    expect(bRaw.status).toBe(404)

    const bDel = await imageDelete(
      new NextRequest(`http://localhost/api/academic/timetable/image?imageId=${repJson.image._id}`, {
        method: 'DELETE',
      }),
    )
    expect(bDel.status).toBe(404)

    const bTt = await (await timetableGet(new NextRequest('http://localhost/api/academic/timetable'))).json()
    expect(bTt.entries).toHaveLength(0)
  })
})
