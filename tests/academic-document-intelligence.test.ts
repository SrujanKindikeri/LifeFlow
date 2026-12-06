import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser } from './helpers/factories'

vi.mock('server-only', () => ({}))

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
import AcademicExam from '@/models/AcademicExam'
import AcademicGrade from '@/models/AcademicGrade'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AcademicSubject from '@/models/AcademicSubject'
import VaultDocument from '@/models/VaultDocument'

import { GET as listBatchesGet, POST as uploadBatchPost } from '@/app/api/academic/document-intelligence/route'
import { GET as getBatchGet, PATCH as patchBatchPatch } from '@/app/api/academic/document-intelligence/[batchId]/route'
import { POST as approveBatchPost } from '@/app/api/academic/document-intelligence/[batchId]/approve/route'

function clearAuth() {
  mockState.headersMap.clear()
  mockState.cookiesMap.clear()
}

async function setAuthUser(user: { _id: { toString(): string }; publicId: string; name: string; email: string; sessionVersion: number }) {
  clearAuth()
  const sealed = await sealSessionData({
    userId: user._id.toString(),
    lifeFlowId: user.publicId,
    name: user.name,
    email: user.email,
    sessionVersion: user.sessionVersion,
    isLoggedIn: true,
    loginAt: Date.now(),
    lastActiveAt: Date.now(),
  })
  mockState.cookiesMap.set('lifeflow_session', sealed)
  mockState.headersMap.set('x-lifeflow-platform', 'web')
}

function makePdfBuffer(lines: string[], encrypted = false): Buffer {
  const body = lines.map((l) => `(${l.replace(/[()\\]/g, '')}) Tj`).join('\n')
  const pdf = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n2 0 obj\n<< /Type /Page ${encrypted ? '/Encrypt 99 0 R ' : ''}>>\nstream\nBT\n${body}\nET\nendstream\nendobj\n%%EOF`
  return Buffer.from(pdf, 'latin1')
}

describe('LifeFlow Batch Academic Document Intelligence Agent', () => {
  beforeAll(async () => {
    await startDb()
    process.env.VAULT_MASTER_KEY = Buffer.alloc(32, 9).toString('base64')
  })
  afterAll(async () => {
    await stopDb()
  })
  beforeEach(async () => {
    await clearDb()
    clearAuth()
  })

  it('enforces authentication and cross-user isolation', async () => {
    const rUnauth = await listBatchesGet()
    expect(rUnauth.status).toBe(401)

    const userA = await createUser({ email: 'a@lpu.in' })
    const userB = await createUser({ email: 'b@lpu.in' })
    await setAuthUser(userA)

    const fd = new FormData()
    fd.append('files', new File([makePdfBuffer(['Grade Card', 'Registration No: 12204567', 'CSE316 - Operating Systems 4 Credits Grade: A+'])], 'grade-card.pdf', { type: 'application/pdf' }))
    const upRes = await uploadBatchPost(new NextRequest('http://localhost:3000/api/academic/document-intelligence', { method: 'POST', body: fd }))
    expect(upRes.status).toBe(201)
    const batchId = (await upRes.json()).batch._id

    // User B cannot read or modify User A's batch
    await setAuthUser(userB)
    const rCross = await getBatchGet(new NextRequest(`http://localhost:3000/api/academic/document-intelligence/${batchId}`), {
      params: Promise.resolve({ batchId }),
    })
    expect(rCross.status).toBe(404)
  })

  it('rejects unsupported/empty files and preserves password-protected PDFs safely as failed', async () => {
    const user = await createUser({ email: 'sec@lpu.in' })
    await setAuthUser(user)

    const fd = new FormData()
    fd.append('files', new File([Buffer.alloc(0)], 'empty.pdf', { type: 'application/pdf' }))
    fd.append('files', new File([Buffer.from('plain text')], 'notes.txt', { type: 'text/plain' }))
    fd.append('files', new File([makePdfBuffer(['Secret Grade Card'], true)], 'locked-grade.pdf', { type: 'application/pdf' }))

    const res = await uploadBatchPost(new NextRequest('http://localhost:3000/api/academic/document-intelligence', { method: 'POST', body: fd }))
    expect(res.status).toBe(201)
    const json = await res.json()
    expect(json.rejectedFiles).toHaveLength(2)
    expect(json.batch.documents).toHaveLength(1)
    expect(json.batch.documents[0].status).toBe('failed')
    expect(json.batch.documents[0].errorMessage).toMatch(/Password-protected/i)
    // Vault document is preserved even though extraction failed
    expect(await VaultDocument.countDocuments({ userId: user._id, deleted: false })).toBe(1)
  })

  it('detects cross-document conflicts, blocks invalid commits, and supports idempotent approval', async () => {
    const user = await createUser({ email: 'student@lpu.in' })
    await setAuthUser(user)

    const sem = await AcademicSemester.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      academicYear: '2026-27',
      name: 'Semester 5',
      isActive: true,
      status: 'active',
    })
    await AcademicProfile.create({
      userId: user._id,
      lifeFlowId: user.publicId,
      onboardingCompleted: true,
      country: 'India',
      state: 'Punjab',
      universityName: 'Lovely Professional University',
      fullName: 'Student',
      enrollmentNumber: '12204567',
      degree: 'B.Tech',
      department: 'CSE',
      academicYear: '2026-27',
      currentSemester: 'Semester 5',
      maxGpaScale: 10,
      attendanceTargetPercent: 75,
    })

    // Upload 2 conflicting docs (different enrollmentNumber) + exam schedule
    const fd = new FormData()
    fd.append('semesterId', String(sem._id))
    fd.append(
      'files',
      new File(
        [makePdfBuffer(['Grade Card', 'Registration No: 12204567', 'CSE316 - Operating Systems 4 Credits Grade: A+', 'SGPA: 8.85'])],
        'lpu-grade-card.pdf',
        { type: 'application/pdf' },
      ),
    )
    fd.append(
      'files',
      new File(
        [makePdfBuffer(['Exam Date Sheet', 'Registration No: 99999999', '2026-12-20 Operating Systems ETE'])],
        'exam-schedule.pdf',
        { type: 'application/pdf' },
      ),
    )

    const upRes = await uploadBatchPost(new NextRequest('http://localhost:3000/api/academic/document-intelligence', { method: 'POST', body: fd }))
    expect(upRes.status).toBe(201)
    const upJson = await upRes.json()
    expect(upJson.batch.conflicts.length).toBeGreaterThanOrEqual(1)

    // Measure ground-truth extraction accuracy on the grade card & exam schedule
    const fields = upJson.batch.fields as Array<{ fieldName: string; originalValue: unknown; targetModule: string }>
    const foundCode = fields.some((f) => f.fieldName === 'subjectCode' && f.originalValue === 'CSE316')
    const foundGrade = fields.some((f) => f.fieldName === 'gradeLetter' && f.originalValue === 'A+')
    const foundSgpa = fields.some((f) => f.fieldName === 'SGPA' && f.originalValue === 8.85)
    const foundExamDate = fields.some((f) => f.fieldName === 'examDate' && f.originalValue === '2026-12-20')
    expect(foundCode && foundGrade && foundSgpa && foundExamDate).toBe(true)

    // Commit should be blocked while unresolved conflict exists
    const blocked = await approveBatchPost(
      new NextRequest(`http://localhost:3000/api/academic/document-intelligence/${upJson.batch._id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: 'idem_1' }),
      }),
      { params: Promise.resolve({ batchId: upJson.batch._id }) },
    )
    expect(blocked.status).toBe(422)

    // Reject the conflicting enrollment field from exam-schedule.pdf
    const conflictField = fields.find((f) => f.fieldName === 'enrollmentNumber' && f.originalValue === '99999999') as unknown as { fieldId: string }
    await patchBatchPatch(
      new NextRequest(`http://localhost:3000/api/academic/document-intelligence/${upJson.batch._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set_field_status', fieldId: conflictField.fieldId, approvalStatus: 'rejected' }),
      }),
      { params: Promise.resolve({ batchId: upJson.batch._id }) },
    )

    // Commit now succeeds and is idempotent on replay
    const commit1 = await approveBatchPost(
      new NextRequest(`http://localhost:3000/api/academic/document-intelligence/${upJson.batch._id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: 'idem_2' }),
      }),
      { params: Promise.resolve({ batchId: upJson.batch._id }) },
    )
    expect(commit1.status).toBe(200)
    const c1Json = await commit1.json()
    expect(c1Json.idempotentReplay).toBe(false)
    expect(await AcademicSubject.countDocuments({ userId: user._id })).toBe(1)
    expect(await AcademicGrade.countDocuments({ userId: user._id })).toBe(1)
    expect(await AcademicExam.countDocuments({ userId: user._id })).toBe(1)

    // Replay with same idempotencyKey does NOT duplicate records
    const commit2 = await approveBatchPost(
      new NextRequest(`http://localhost:3000/api/academic/document-intelligence/${upJson.batch._id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey: 'idem_2' }),
      }),
      { params: Promise.resolve({ batchId: upJson.batch._id }) },
    )
    expect(commit2.status).toBe(200)
    expect((await commit2.json()).idempotentReplay).toBe(true)
    expect(await AcademicSubject.countDocuments({ userId: user._id })).toBe(1)
  })

  it('integrates with PaddleOCR service response, separates OCR confidence from LLM extraction, and supports safe cancellation', async () => {
    const user = await createUser({ email: 'paddle@lpu.in' })
    await setAuthUser(user)

    process.env.PADDLE_OCR_SERVICE_URL = 'http://127.0.0.1:8099'
    process.env.PADDLE_OCR_SERVICE_TOKEN = 'test-ocr-secret'
    const origFetch = globalThis.fetch

    globalThis.fetch = vi.fn(async () => {
      return new Response(
        JSON.stringify({
          processingId: 'ocr_123',
          documentId: 'doc_1',
          status: 'completed',
          engine: 'paddleocr',
          pageCount: 2,
          pages: [
            { pageNumber: 1, text: 'Attendance Report\nCSE316 - Operating Systems 82.5%', regions: [{ text: 'CSE316', bbox: [], confidence: 0.96 }], averageConfidence: 0.96, warnings: [] },
            { pageNumber: 2, text: 'Registration No: 12204567', regions: [{ text: '12204567', bbox: [], confidence: 0.92 }], averageConfidence: 0.92, warnings: [] },
          ],
          fullText: 'Attendance Report\nCSE316 - Operating Systems 82.5%\nRegistration No: 12204567',
          averageConfidence: 0.94,
          warnings: [],
          elapsedMs: 120,
        }),
        { status: 200 },
      )
    }) as unknown as typeof fetch

    try {
      const fd = new FormData()
      fd.append('files', new File([makePdfBuffer(['scanned pdf'])], 'attendance-scan.pdf', { type: 'application/pdf' }))
      const upRes = await uploadBatchPost(new NextRequest('http://localhost:3000/api/academic/document-intelligence', { method: 'POST', body: fd }))
      expect(upRes.status).toBe(201)
      const upJson = await upRes.json()
      expect(upJson.batch.documents[0].ocrEngine).toBe('paddleocr')
      expect(upJson.batch.documents[0].ocrConfidenceAvg).toBe(0.94)
      expect(upJson.batch.documents[0].ocrRegionsCount).toBe(2)
      expect(upJson.batch.documents[0].pageCount).toBe(2)

      // Safe cancellation preserves Vault files and marks batch cancelled
      const cancelRes = await patchBatchPatch(
        new NextRequest(`http://localhost:3000/api/academic/document-intelligence/${upJson.batch._id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'cancel_batch' }),
        }),
        { params: Promise.resolve({ batchId: upJson.batch._id }) },
      )
      expect(cancelRes.status).toBe(200)
      expect((await cancelRes.json()).batch.status).toBe('cancelled')
      expect(await VaultDocument.countDocuments({ userId: user._id, deleted: false })).toBe(1)
    } finally {
      globalThis.fetch = origFetch
      delete process.env.PADDLE_OCR_SERVICE_URL
      delete process.env.PADDLE_OCR_SERVICE_TOKEN
    }
  })
})
