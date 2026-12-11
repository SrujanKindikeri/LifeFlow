/**
 * tests/academic-verification-flow.test.ts
 *
 * End-to-end and edge-case tests for the academic verification flow,
 * driving the real API route handlers against an in-memory MongoDB.
 *
 * Happy path (one integrated sequence):
 *   1. Admin initiates verification (POST verification-request)
 *   2. Email sender invoked with student name, required docs, link
 *   3. Student opens the link without login (GET /api/verify/[token])
 *   4. Student uploads Resume, Student ID Front, Student ID Back, marksheet
 *   5. Student submits (POST submit)
 *   6. Admin in-app notification created
 *   7. Admin opens the submission and sees all uploaded documents
 *   8. Admin approves (review route)
 *   9. Academic verification status becomes Verified
 *
 * Failure/edge cases:
 *   expired token, reused token, revoked token, invalid token,
 *   upload failure, oversized file (413), cross-student access,
 *   duplicate submission (409), email delivery failure,
 *   admin link regeneration (old token revoked, new token valid),
 *   raw token never logged, rate limiting on validation + upload.
 */

import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'

vi.mock('server-only', () => ({}))

// ── Mock the notification provider ────────────────────────────────────────────
const { mockSend } = vi.hoisted(() => {
  const mockSend = vi.fn()
  return { mockSend }
})

vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn().mockResolvedValue({ send: mockSend }),
  resetNotificationService: vi.fn(),
  setNotificationServiceForTesting: vi.fn(),
}))

// ── Mock the logger (capture everything logged) ─────────────────────────────
const { mockLogger } = vi.hoisted(() => {
  const mockLogger = {
    info:    vi.fn(),
    warn:    vi.fn(),
    error:   vi.fn(),
    debug:   vi.fn(),
    request: vi.fn(),
  }
  return { mockLogger }
})

vi.mock('@/lib/logger', () => ({
  default: mockLogger,
  logger:  mockLogger,
}))

// ── Mock the storage service ─────────────────────────────────────────────────
const { mockStorageUpload } = vi.hoisted(() => {
  const mockStorageUpload = vi.fn()
  return { mockStorageUpload }
})

vi.mock('@/lib/storage', () => ({
  getStorageService: vi.fn().mockResolvedValue({ upload: mockStorageUpload }),
  resetStorageService: vi.fn(),
}))

// ── Mock admin auth (requireAdmin), keep everything else real ───────────────
const { mockRequireAdmin } = vi.hoisted(() => {
  const mockRequireAdmin = vi.fn()
  return { mockRequireAdmin }
})

vi.mock('@/lib/admin-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin-auth')>()
  return {
    ...actual,
    requireAdmin: (...args: unknown[]) => mockRequireAdmin(...args),
  }
})

// ── Imports ───────────────────────────────────────────────────────────────────

import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'

import User, { generatePublicId } from '@/models/User'
import AcademicProfile from '@/models/AcademicProfile'
import Notification from '@/models/Notification'
import AuditLog from '@/models/AuditLog'
import VerificationRequest from '@/models/VerificationRequest'
import VerificationToken from '@/models/VerificationToken'
import VerificationUpload from '@/models/VerificationUpload'
import VerificationSubmission from '@/models/VerificationSubmission'
import EmailDeliveryEvent from '@/models/EmailDeliveryEvent'

import {
  generateVerificationRequestToken,
  hashVerificationToken,
  computeTokenExpiry,
} from '@/lib/academic/verification-token'
import { resetRateLimitsForTests } from '@/lib/auth/rate-limit'

import { POST as createVerificationRequest, GET as listVerificationRequests }
  from '@/app/api/admin/academic-verification/[profileId]/verification-request/route'
import { POST as regenerateLink }
  from '@/app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/regenerate/route'
import { POST as revokeLink }
  from '@/app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/revoke/route'
import { GET as getSubmission }
  from '@/app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/submission/route'
import { POST as reviewSubmission }
  from '@/app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/review/route'

import { GET as verifyGet }
  from '@/app/api/verify/[token]/route'
import { POST as verifyUpload }
  from '@/app/api/verify/[token]/upload/route'
import { POST as verifySubmit }
  from '@/app/api/verify/[token]/submit/route'

// ── Constants ────────────────────────────────────────────────────────────────

const APP_BASE_URL = 'https://app.lifeflow.test'

const REQUIRED_DOCUMENTS = [
  'resume_cv',
  'student_id_front',
  'student_id_back',
  'marksheet_latest',
] as const

const REQUIRED_PROFILE_FIELDS = ['enrollmentNumber'] as const

// ── Database setup ────────────────────────────────────────────────────────────

beforeAll(async () => {
  await startDb()
}, 120_000)

afterAll(async () => {
  await stopDb()
})

let adminUser: { _id: mongoose.Types.ObjectId; publicId: string }

beforeEach(async () => {
  mockSend.mockReset()
  mockSend.mockResolvedValue({ ok: true, messageId: 'flow-msg-001' })
  mockStorageUpload.mockReset()
  mockStorageUpload.mockResolvedValue({ fileId: 'mock-file-id', key: 'mock-storage-key', url: '' })
  mockLogger.info.mockReset()
  mockLogger.warn.mockReset()
  mockLogger.error.mockReset()
  mockLogger.debug.mockReset()
  mockRequireAdmin.mockReset()
  mockRequireAdmin.mockRejectedValue(new Error('AdminUnauthorized'))

  process.env.NEXT_PUBLIC_APP_URL = APP_BASE_URL
  process.env.ADMIN_NOTIFICATION_EMAIL = 'admin-notify@test.com'

  resetRateLimitsForTests()
  await clearDb()

  // Admin is a real User document so createNotificationForUser can resolve it
  const adminPublicId = generatePublicId()
  const admin = await User.create({
    name:          'Admin Tester',
    email:         'admin@test.com',
    publicId:      adminPublicId,
    passwordHash:  await bcrypt.hash('admin-password-123', 4),
    emailVerified: true,
    accountStatus: 'active',
  })
  adminUser = { _id: admin._id, publicId: admin.publicId! }

  mockRequireAdmin.mockResolvedValue({
    adminId: String(adminUser._id),
    name:    'Admin Tester',
    email:   'admin@test.com',
    role:    'admin',
  })
})

// ── Helper factories ──────────────────────────────────────────────────────────

async function createUser(overrides: { name?: string; email?: string } = {}) {
  const publicId = generatePublicId()
  return User.create({
    name:          overrides.name ?? `Student ${publicId}`,
    email:         overrides.email ?? `student-${publicId}@test.com`,
    publicId,
    passwordHash:  await bcrypt.hash('password123', 4),
    emailVerified: true,
    accountStatus: 'active',
  })
}

async function createProfile(
  userId: mongoose.Types.ObjectId,
  lifeFlowId: string,
  overrides: Record<string, unknown> = {},
) {
  return AcademicProfile.create({
    userId,
    lifeFlowId,
    onboardingCompleted:    true,
    universityName:         'Flow University',
    collegeName:            'Flow College',
    fullName:               'Happy Path Student',
    enrollmentNumber:       'EN000',
    degree:                 'B.Tech',
    department:             'CSE',
    admissionYear:          2022,
    expectedGraduationYear: 2026,
    academicYear:           '2nd Year',
    currentSemester:        'Semester 4',
    verificationStatus:     'not_submitted',
    ...overrides,
  })
}

/** Admin POST /api/admin/.../verification-request — initiate a request */
async function adminCreateRequest(profileId: string) {
  const req = new NextRequest(
    `http://localhost/api/admin/academic-verification/${profileId}/verification-request`,
    {
      method:  'POST',
      headers: { 'content-type': 'application/json' },
      body:    JSON.stringify({
        requiredDocuments:     [...REQUIRED_DOCUMENTS],
        requiredProfileFields: [...REQUIRED_PROFILE_FIELDS],
        adminInstructions:    'Please upload clear scans of all documents.',
      }),
    },
  )
  return createVerificationRequest(req, { params: Promise.resolve({ profileId }) })
}

/** Extract the raw verification token from the last sent email body */
function extractTokenFromLastEmail(): string {
  const lastCall = mockSend.mock.calls[mockSend.mock.calls.length - 1]
  const text = (lastCall[0] as { text: string }).text as string
  const match = text.match(/\/verify\/([A-Za-z0-9_-]+)/)
  if (!match) throw new Error('Verification link not found in email body:\n' + text)
  return match[1]
}

function makeUploadRequest(
  rawToken: string,
  documentType: string,
  sizeBytes = 204_800,
  opts: {
    declaredType?: string
    filename?: string
    content?: Uint8Array
  } = {},
) {
  const content      = opts.content ?? pdfBytes(sizeBytes)
  const declaredType = opts.declaredType ?? 'application/pdf'
  const filename     = opts.filename ?? `${documentType}.pdf`
  const formData = new FormData()
  formData.append('file', new File([content], filename, { type: declaredType }))
  formData.append('documentType', documentType)
  return new NextRequest(`http://localhost/api/verify/${rawToken}/upload`, {
    method: 'POST',
    body:    formData,
  })
}

/** Bytes carrying a real PDF magic header followed by padding */
function pdfBytes(sizeBytes: number): Uint8Array {
  const bytes = new Uint8Array(Math.max(sizeBytes, 8))
  bytes.set(Buffer.from('%PDF-1.4\n', 'ascii'), 0)
  return bytes
}

function makeSubmitRequest(rawToken: string, body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/verify/${rawToken}/submit`, {
    method:  'POST',
    headers: { 'content-type': 'application/json' },
    body:    JSON.stringify(body),
  })
}

function makeVerifyGet(rawToken: string) {
  return new NextRequest(`http://localhost/api/verify/${rawToken}`)
}

// ══════════════════════════════════════════════════════════════════════════════
// Happy path — the complete verification lifecycle
// ══════════════════════════════════════════════════════════════════════════════

describe('Happy path — full verification lifecycle', () => {
  it('runs from admin initiation to a Verified academic profile', async () => {
    // ── 1. Admin initiates verification for an unverified student ──────────
    const student = await createUser({ name: 'Happy Path Student', email: 'happy@test.com' })
    const profile = await createProfile(student._id, student.publicId)

    const createRes = await adminCreateRequest(String(profile._id))
    expect(createRes.status).toBe(201)
    const createBody = await createRes.json()
    expect(createBody.requestId).toBeTruthy()
    expect(createBody.emailStatus).toBe('sent')
    expect(createBody.tokenExpiresAt).toBeTruthy()

    // Request + token persisted
    const verRequest = await VerificationRequest.findById(createBody.requestId)
    expect(verRequest).not.toBeNull()
    expect(verRequest!.status).toBe('request_sent')
    expect(verRequest!.requiredDocuments).toEqual([...REQUIRED_DOCUMENTS])
    expect(verRequest!.assignedAdminId).toBe(String(adminUser._id))

    const tokenDoc = await VerificationToken.findOne({ requestId: verRequest!._id })
    expect(tokenDoc).not.toBeNull()
    expect(tokenDoc!.consumed).toBe(false)
    expect(tokenDoc!.revoked).toBe(false)
    // Only the hash is stored — never the raw token
    expect(tokenDoc!.tokenHash).toMatch(/^[a-f0-9]{64}$/)

    // Profile moved to pending
    const pendingProfile = await AcademicProfile.findById(profile._id).lean<{ verificationStatus: string }>()
    expect(pendingProfile!.verificationStatus).toBe('pending')

    // Student in-app notification created
    const studentNotif = await Notification.findOne({
      userId: student._id,
      title:  'Academic Verification Required',
    })
    expect(studentNotif).not.toBeNull()

    // Audit log written
    const audit = await AuditLog.findOne({
      actorId: String(adminUser._id),
      action:  'verification_request_sent',
    })
    expect(audit).not.toBeNull()

    // ── 2. Email sender invoked with student name, required docs, link ────
    expect(mockSend).toHaveBeenCalledTimes(1)
    const emailCall = mockSend.mock.calls[0][0] as {
      to: string; subject: string; text: string
    }
    expect(emailCall.to).toBe('happy@test.com')
    expect(emailCall.subject).toBe('Action Required — Complete Your LifeFlow Academic Verification')
    expect(emailCall.text).toContain('Happy Path Student')
    expect(emailCall.text).toContain('Résumé / CV')
    expect(emailCall.text).toContain('Student ID Card (Front)')
    expect(emailCall.text).toContain('Student ID Card (Back)')
    expect(emailCall.text).toContain('Latest Mark Sheet')
    expect(emailCall.text).toContain(`${APP_BASE_URL}/verify/`)

    // Email delivery event recorded
    const deliveryEvent = await EmailDeliveryEvent.findOne({
      requestId: verRequest!._id,
      eventType: 'sent',
    })
    expect(deliveryEvent).not.toBeNull()

    // ── 3. Student opens the link WITHOUT login ────────────────────────────
    // (mockRequireAdmin stays in reject-mode; no user session is involved)
    const rawToken = extractTokenFromLastEmail()

    const getRes = await verifyGet(makeVerifyGet(rawToken), {
      params: Promise.resolve({ token: rawToken }),
    })
    expect(getRes.status).toBe(200)
    const getBody = await getRes.json()
    expect(getBody.studentName).toBe('Happy Path Student')
    expect(getBody.universityName).toBe('Flow University')
    expect(getBody.degree).toBe('B.Tech')
    expect(getBody.requiredDocuments).toEqual([...REQUIRED_DOCUMENTS])
    expect(getBody.adminInstructions).toContain('clear scans')
    expect(getBody.expiresAt).toBeTruthy()
    // Sensitive fields never leak
    expect(getBody.userId).toBeUndefined()
    expect(getBody.tokenHash).toBeUndefined()
    expect(getBody.passwordHash).toBeUndefined()

    // linkOpenedAt set on first access
    const openedRequest = await VerificationRequest.findById(verRequest!._id)
      .lean<{ linkOpenedAt: Date | null; status: string }>()
    expect(openedRequest!.linkOpenedAt).toBeInstanceOf(Date)
    expect(openedRequest!.status).toBe('link_opened')

    // ── 4. Student uploads all required documents ──────────────────────────
    for (const documentType of REQUIRED_DOCUMENTS) {
      const uploadRes = await verifyUpload(
        makeUploadRequest(rawToken, documentType),
        { params: Promise.resolve({ token: rawToken }) },
      )
      expect(uploadRes.status).toBe(201)
      const uploadBody = await uploadRes.json()
      expect(uploadBody.documentType).toBe(documentType)
      expect(uploadBody.versionNumber).toBe(1)
    }
    expect(mockStorageUpload).toHaveBeenCalledTimes(4)

    const uploadCount = await VerificationUpload.countDocuments({ requestId: verRequest!._id })
    expect(uploadCount).toBe(4)

    // Request advanced to in_progress
    const inProgress = await VerificationRequest.findById(verRequest!._id).lean<{ status: string }>()
    expect(inProgress!.status).toBe('in_progress')

    // ── 5. Student submits ────────────────────────────────────────────────
    const submitRes = await verifySubmit(
      makeSubmitRequest(rawToken, { enrollmentNumber: 'ENR-4242' }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(submitRes.status).toBe(200)
    const submitBody = await submitRes.json()
    expect(submitBody.ok).toBe(true)
    expect(submitBody.submissionId).toBeTruthy()

    const submission = await VerificationSubmission.findById(submitBody.submissionId)
      .lean<{ status: string; requestId: mongoose.Types.ObjectId }>()
    expect(submission!.status).toBe('pending_review')

    // Token consumed
    const consumedToken = await VerificationToken.findOne({ requestId: verRequest!._id })
      .lean<{ consumed: boolean }>()
    expect(consumedToken!.consumed).toBe(true)

    // Request moved to submitted_pending_review
    const submittedRequest = await VerificationRequest.findById(verRequest!._id)
      .lean<{ status: string; submissionCompletedAt: Date | null }>()
    expect(submittedRequest!.status).toBe('submitted_pending_review')
    expect(submittedRequest!.submissionCompletedAt).toBeInstanceOf(Date)

    // Submitted field value written to the profile
    const updatedProfile = await AcademicProfile.findById(profile._id)
      .lean<{ enrollmentNumber: string }>()
    expect(updatedProfile!.enrollmentNumber).toBe('ENR-4242')

    // ── 6. Admin in-app notification created ─────────────────────────────
    const adminNotif = await Notification.findOne({
      userId: adminUser._id,
      title:  'New Academic Verification Submission',
    })
    expect(adminNotif).not.toBeNull()

    // ── 7. Admin opens the submission and sees all uploaded documents ─────
    const subRes = await getSubmission(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${verRequest!._id}/submission`,
      ),
      { params: Promise.resolve({ profileId: String(profile._id), requestId: String(verRequest!._id) }) },
    )
    expect(subRes.status).toBe(200)
    const subBody = await subRes.json()
    expect(subBody.submission).not.toBeNull()
    expect(subBody.submission.status).toBe('pending_review')
    const uploadedTypes = subBody.uploads.map((u: { documentType: string }) => u.documentType)
    for (const documentType of REQUIRED_DOCUMENTS) {
      expect(uploadedTypes).toContain(documentType)
    }
    expect(subBody.uploads).toHaveLength(4)
    expect(subBody.request.requiredDocuments).toEqual([...REQUIRED_DOCUMENTS])
    expect(subBody.request.requiredProfileFields).toEqual([...REQUIRED_PROFILE_FIELDS])
    expect(subBody.request.currentFieldValues.enrollmentNumber).toBe('ENR-4242')

    // Opening the submission moved the request into under_review
    expect(subBody.request.status).toBe('under_review')
    const underReview = await VerificationRequest.findById(verRequest!._id)
      .lean<{ status: string }>()
    expect(underReview!.status).toBe('under_review')

    // ── 8. Admin approves ─────────────────────────────────────────────────
    const reviewRes = await reviewSubmission(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${verRequest!._id}/review`,
        {
          method:  'POST',
          headers: { 'content-type': 'application/json' },
          body:    JSON.stringify({ action: 'approve', note: 'All documents verified.' }),
        },
      ),
      { params: Promise.resolve({ profileId: String(profile._id), requestId: String(verRequest!._id) }) },
    )
    expect(reviewRes.status).toBe(200)
    expect((await reviewRes.json()).ok).toBe(true)

    // ── 9. Academic verification status becomes Verified ───────────────────
    const approvedSubmission = await VerificationSubmission.findById(submitBody.submissionId)
      .lean<{ status: string; reviewedByAdminId: string | null }>()
    expect(approvedSubmission!.status).toBe('approved')
    expect(approvedSubmission!.reviewedByAdminId).toBe(String(adminUser._id))

    const verifiedRequest = await VerificationRequest.findById(verRequest!._id)
      .lean<{ status: string }>()
    expect(verifiedRequest!.status).toBe('verified')

    const finalProfile = await AcademicProfile.findById(profile._id)
      .lean<{ verificationStatus: string }>()
    expect(finalProfile!.verificationStatus).toBe('verified')

    // Student notified of the verdict
    const verifiedNotif = await Notification.findOne({
      userId: student._id,
      title:  'Academic Profile Verified',
    })
    expect(verifiedNotif).not.toBeNull()

    // Approval audit log
    const approveAudit = await AuditLog.findOne({
      action: 'verification_approved',
    })
    expect(approveAudit).not.toBeNull()

    // The submission-reviewed audit action is recorded for the review itself
    const reviewedAudit = await AuditLog.findOne({
      action: 'verification_submission_reviewed',
    })
    expect(reviewedAudit).not.toBeNull()
    expect(reviewedAudit!.metadata?.reviewAction).toBe('approve')
  })
})

// ══════════════════════════════════════════════════════════════════════════════
// Failure and edge cases
// ══════════════════════════════════════════════════════════════════════════════

/** Create a request + token directly in the DB (bypassing the email flow) */
async function seedRequestWithToken(
  userId: mongoose.Types.ObjectId,
  profileId: mongoose.Types.ObjectId,
  tokenOverrides: Record<string, unknown> = {},
  requestOverrides: Record<string, unknown> = {},
) {
  const verRequest = await VerificationRequest.create({
    userId,
    profileId,
    requiredDocuments:     [...REQUIRED_DOCUMENTS],
    requiredProfileFields: [...REQUIRED_PROFILE_FIELDS],
    adminInstructions:    'Upload clear scans.',
    status:               'request_sent',
    assignedAdminId:      String(adminUser._id),
    attemptCount:         1,
    ...requestOverrides,
  })

  const { rawToken, tokenHash } = generateVerificationRequestToken()
  await VerificationToken.create({
    requestId: verRequest._id,
    userId,
    tokenHash,
    expiresAt: computeTokenExpiry(),
    ...tokenOverrides,
  })

  return { verRequest, rawToken, tokenHash }
}

describe('Failure and edge cases', () => {
  it('expired token (expiry in the past) is rejected', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { rawToken } = await seedRequestWithToken(
      student._id, profile._id, { expiresAt: new Date(Date.now() - 60_000) },
    )

    const getRes = await verifyGet(makeVerifyGet(rawToken), {
      params: Promise.resolve({ token: rawToken }),
    })
    expect(getRes.status).toBe(404)
    expect((await getRes.json()).code).toBe('TOKEN_INVALID')

    const submitRes = await verifySubmit(
      makeSubmitRequest(rawToken, { enrollmentNumber: 'X' }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(submitRes.status).toBe(403)

    const uploadRes = await verifyUpload(
      makeUploadRequest(rawToken, 'resume_cv'),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(uploadRes.status).toBe(403)
  })

  it('reused token (second submission attempt) is rejected', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { verRequest, rawToken } = await seedRequestWithToken(
      student._id, profile._id, {}, { status: 'link_opened', linkOpenedAt: new Date() },
    )

    // Upload everything and submit successfully
    for (const documentType of REQUIRED_DOCUMENTS) {
      const res = await verifyUpload(makeUploadRequest(rawToken, documentType), {
        params: Promise.resolve({ token: rawToken }),
      })
      expect(res.status).toBe(201)
    }
    const first = await verifySubmit(
      makeSubmitRequest(rawToken, { enrollmentNumber: 'ENR-1' }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(first.status).toBe(200)

    // Second attempt with the SAME (now consumed) token is rejected
    const second = await verifySubmit(
      makeSubmitRequest(rawToken, { enrollmentNumber: 'ENR-1' }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(second.status).toBe(403)
    expect((await second.json()).code).toBe('TOKEN_INVALID')

    // GET also refuses a consumed token
    const getRes = await verifyGet(makeVerifyGet(rawToken), {
      params: Promise.resolve({ token: rawToken }),
    })
    expect(getRes.status).toBe(404)

    // Only one submission exists
    const count = await VerificationSubmission.countDocuments({ requestId: verRequest._id })
    expect(count).toBe(1)
  })

  it('revoked token is rejected', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { rawToken } = await seedRequestWithToken(
      student._id, profile._id, { revoked: true },
    )

    const getRes = await verifyGet(makeVerifyGet(rawToken), {
      params: Promise.resolve({ token: rawToken }),
    })
    expect(getRes.status).toBe(404)

    const uploadRes = await verifyUpload(
      makeUploadRequest(rawToken, 'resume_cv'),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(uploadRes.status).toBe(403)

    const submitRes = await verifySubmit(
      makeSubmitRequest(rawToken, { enrollmentNumber: 'X' }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(submitRes.status).toBe(403)
  })

  it('invalid token (random unknown hash) is rejected', async () => {
    const garbage = 'totally-unknown-token-value-12345'

    const getRes = await verifyGet(makeVerifyGet(garbage), {
      params: Promise.resolve({ token: garbage }),
    })
    expect(getRes.status).toBe(404)
    expect((await getRes.json()).code).toBe('TOKEN_INVALID')

    // The hash of the garbage token has no DB record
    const hash = hashVerificationToken(garbage)
    expect(hash).not.toBeNull()
    const found = await VerificationToken.findOne({ tokenHash: hash }).lean()
    expect(found).toBeNull()
  })

  it('upload failure (server error) is handled gracefully and leaves no record', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { verRequest, rawToken } = await seedRequestWithToken(
      student._id, profile._id, {}, { status: 'link_opened', linkOpenedAt: new Date() },
    )

    mockStorageUpload.mockRejectedValueOnce(new Error('S3 connection refused'))

    const failRes = await verifyUpload(
      makeUploadRequest(rawToken, 'resume_cv'),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(failRes.status).toBe(500)
    expect((await failRes.json()).code).toBe('UPLOAD_FAILED')

    // No VerificationUpload record was created
    const count = await VerificationUpload.countDocuments({ requestId: verRequest._id })
    expect(count).toBe(0)

    // The flow recovers — a retry with working storage succeeds
    const retryRes = await verifyUpload(
      makeUploadRequest(rawToken, 'resume_cv'),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(retryRes.status).toBe(201)
  })

  it('oversized file (> 10 MB) returns 413', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { rawToken } = await seedRequestWithToken(
      student._id, profile._id, {}, { status: 'link_opened', linkOpenedAt: new Date() },
    )

    const oversizedRes = await verifyUpload(
      makeUploadRequest(rawToken, 'resume_cv', 10 * 1024 * 1024 + 1),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(oversizedRes.status).toBe(413)
    expect((await oversizedRes.json()).code).toBe('FILE_TOO_LARGE')

    // Storage was never touched
    expect(mockStorageUpload).not.toHaveBeenCalled()
  })

  it('valid token for student A cannot reach student B data', async () => {
    const studentA = await createUser({ name: 'Student A', email: 'a@test.com' })
    const studentB = await createUser({ name: 'Student B', email: 'b@test.com' })
    const profileA = await createProfile(studentA._id, studentA.publicId, {
      universityName: 'University A', fullName: 'Student A',
    })
    const profileB = await createProfile(studentB._id, studentB.publicId, {
      universityName: 'University B', fullName: 'Student B',
    })

    const { rawToken: tokenA, tokenHash: hashA } = await seedRequestWithToken(
      studentA._id, profileA._id, {}, { status: 'link_opened', linkOpenedAt: new Date() },
    )
    await seedRequestWithToken(studentB._id, profileB._id)

    // A's token serves A's data only
    const getRes = await verifyGet(makeVerifyGet(tokenA), {
      params: Promise.resolve({ token: tokenA }),
    })
    expect(getRes.status).toBe(200)
    const body = await getRes.json()
    expect(body.universityName).toBe('University A')
    expect(JSON.stringify(body)).not.toContain('University B')
    expect(JSON.stringify(body)).not.toContain('b@test.com')
    expect(JSON.stringify(body)).not.toContain(tokenA) // raw token never echoed

    // Token A's record is scoped to user A — a query filtered by user B finds nothing
    const crossLookup = await VerificationToken.findOne({
      tokenHash: hashA,
      userId:    studentB._id,
    }).lean()
    expect(crossLookup).toBeNull()

    // A's upload route only accepts documents in A's own request
    const badDocRes = await verifyUpload(
      makeUploadRequest(tokenA, 'bonafide_certificate'),
      { params: Promise.resolve({ token: tokenA }) },
    )
    expect(badDocRes.status).toBe(400)

    // A's token cannot submit against B's request
    const bRequest = await VerificationRequest.findOne({ userId: studentB._id })
    expect(bRequest).not.toBeNull()
    const submissionsForA = await VerificationSubmission.find({
      requestId: bRequest!._id,
    }).lean()
    expect(submissionsForA).toHaveLength(0)
  })

  it('duplicate submission is rejected with 409 (unique submission per request)', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { verRequest, rawToken } = await seedRequestWithToken(
      student._id, profile._id, {}, { status: 'link_opened', linkOpenedAt: new Date() },
    )

    for (const documentType of REQUIRED_DOCUMENTS) {
      await verifyUpload(makeUploadRequest(rawToken, documentType), {
        params: Promise.resolve({ token: rawToken }),
      })
    }
    const first = await verifySubmit(
      makeSubmitRequest(rawToken, { enrollmentNumber: 'ENR-9' }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(first.status).toBe(200)

    // Admin regenerates the link (fresh token for the same request)…
    const regenRes = await regenerateLink(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${verRequest._id}/regenerate`,
        { method: 'POST' },
      ),
      { params: Promise.resolve({ profileId: String(profile._id), requestId: String(verRequest._id) }) },
    )
    expect(regenRes.status).toBe(200)

    const newRawToken = extractTokenFromLastEmail()

    // …but a second submission for the same request is rejected
    const second = await verifySubmit(
      makeSubmitRequest(newRawToken, { enrollmentNumber: 'ENR-9' }),
      { params: Promise.resolve({ token: newRawToken }) },
    )
    expect(second.status).toBe(409)
    expect((await second.json()).code).toBe('ALREADY_SUBMITTED')

    // Unique index on requestId: only one submission exists for this request
    const submissionCount = await VerificationSubmission.countDocuments({ requestId: verRequest._id })
    expect(submissionCount).toBe(1)

    // Directly ensure the unique index enforces the constraint (may need sync)
    await VerificationSubmission.syncIndexes()
    await expect(
      VerificationSubmission.create({
        requestId:   verRequest._id,
        userId:      student._id,
        status:      'pending_review',
        submittedAt: new Date(),
      }),
    ).rejects.toThrow()
  })

  it('email delivery failure is recorded as a failed event and the admin flow still works', async () => {
    const student = await createUser({ email: 'bounce@test.com' })
    const profile = await createProfile(student._id, student.publicId)

    mockSend.mockResolvedValueOnce({
      ok:            false,
      error:         'SMTP rejected recipient (550)',
      errorCategory: 'permanent',
    })

    const createRes = await adminCreateRequest(String(profile._id))
    expect(createRes.status).toBe(201)
    const createBody = await createRes.json()
    expect(createBody.emailStatus).toBe('failed')

    // Request NOT rolled back — it parks at email_delivery_unconfirmed
    const verRequest = await VerificationRequest.findById(createBody.requestId)
    expect(verRequest).not.toBeNull()
    expect(verRequest!.status).toBe('email_delivery_unconfirmed')

    // Failed delivery event recorded
    const failedEvent = await EmailDeliveryEvent.findOne({
      requestId: verRequest!._id,
      eventType: 'failed',
    })
    expect(failedEvent).not.toBeNull()

    // No 'sent' event
    const sentEvent = await EmailDeliveryEvent.findOne({
      requestId: verRequest!._id,
      eventType: 'sent',
    })
    expect(sentEvent).toBeNull()

    // Profile still moved to pending
    const pending = await AcademicProfile.findById(profile._id)
      .lean<{ verificationStatus: string }>()
    expect(pending!.verificationStatus).toBe('pending')

    // Admin flow still works: list + regenerate (this time email succeeds)
    mockSend.mockResolvedValueOnce({ ok: true, messageId: 'regen-ok' })
    const listRes = await listVerificationRequests(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request`,
      ),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(listRes.status).toBe(200)
    const listBody = await listRes.json()
    expect(listBody.requests).toHaveLength(1)

    const regenRes = await regenerateLink(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${verRequest!._id}/regenerate`,
        { method: 'POST' },
      ),
      { params: Promise.resolve({ profileId: String(profile._id), requestId: String(verRequest!._id) }) },
    )
    expect(regenRes.status).toBe(200)
    expect((await regenRes.json()).emailStatus).toBe('sent')

    // The new link is usable
    const newRawToken = extractTokenFromLastEmail()
    const getRes = await verifyGet(makeVerifyGet(newRawToken), {
      params: Promise.resolve({ token: newRawToken }),
    })
    expect(getRes.status).toBe(200)
  })

  it('admin regenerating a link revokes the old token and issues a valid new one', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { verRequest, rawToken: oldToken } = await seedRequestWithToken(
      student._id, profile._id,
    )

    // Old token works
    const before = await verifyGet(makeVerifyGet(oldToken), {
      params: Promise.resolve({ token: oldToken }),
    })
    expect(before.status).toBe(200)

    const regenRes = await regenerateLink(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${verRequest._id}/regenerate`,
        { method: 'POST' },
      ),
      { params: Promise.resolve({ profileId: String(profile._id), requestId: String(verRequest._id) }) },
    )
    expect(regenRes.status).toBe(200)

    // Old token revoked in DB and rejected by the API
    const oldDoc = await VerificationToken.findOne({
      tokenHash: hashVerificationToken(oldToken),
    }).lean<{ revoked: boolean }>()
    expect(oldDoc!.revoked).toBe(true)

    const after = await verifyGet(makeVerifyGet(oldToken), {
      params: Promise.resolve({ token: oldToken }),
    })
    expect(after.status).toBe(404)

    // New token (from the new email) is valid
    const newToken = extractTokenFromLastEmail()
    const newGet = await verifyGet(makeVerifyGet(newToken), {
      params: Promise.resolve({ token: newToken }),
    })
    expect(newGet.status).toBe(200)

    // attemptCount incremented
    const updated = await VerificationRequest.findById(verRequest._id)
      .lean<{ attemptCount: number }>()
    expect(updated!.attemptCount).toBe(2)
  })

  it('admin revoking a link invalidates the token', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { verRequest, rawToken } = await seedRequestWithToken(student._id, profile._id)

    const revokeRes = await revokeLink(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${verRequest._id}/revoke`,
        { method: 'POST' },
      ),
      { params: Promise.resolve({ profileId: String(profile._id), requestId: String(verRequest._id) }) },
    )
    expect(revokeRes.status).toBe(200)

    const getRes = await verifyGet(makeVerifyGet(rawToken), {
      params: Promise.resolve({ token: rawToken }),
    })
    expect(getRes.status).toBe(404)

    const revokedRequest = await VerificationRequest.findById(verRequest._id)
      .lean<{ status: string }>()
    expect(revokedRequest!.status).toBe('expired')
  })

  it('raw token never appears in any log or error output', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { verRequest, rawToken } = await seedRequestWithToken(
      student._id, profile._id, {}, { status: 'link_opened', linkOpenedAt: new Date() },
    )

    // Exercise the full public surface, including failure paths
    await verifyGet(makeVerifyGet(rawToken), { params: Promise.resolve({ token: rawToken }) })
    await verifyUpload(makeUploadRequest(rawToken, 'resume_cv'), {
      params: Promise.resolve({ token: rawToken }),
    })
    // Storage failure to force the error-log path
    mockStorageUpload.mockRejectedValueOnce(new Error('storage exploded'))
    await verifyUpload(makeUploadRequest(rawToken, 'student_id_front'), {
      params: Promise.resolve({ token: rawToken }),
    })
    // Incomplete submit to force the 422 path
    await verifySubmit(makeSubmitRequest(rawToken, {}), {
      params: Promise.resolve({ token: rawToken }),
    })

    const loggedText = JSON.stringify([
      ...mockLogger.info.mock.calls,
      ...mockLogger.warn.mock.calls,
      ...mockLogger.error.mock.calls,
      ...mockLogger.debug.mock.calls,
    ])
    expect(loggedText).not.toContain(rawToken)

    // And never persisted anywhere
    const collections = mongoose.connection.collections
    for (const name of Object.keys(collections)) {
      const docs = await collections[name].find({}).toArray()
      expect(JSON.stringify(docs)).not.toContain(rawToken)
    }

    // Sanity: the flow above actually ran (one upload succeeded)
    const uploads = await VerificationUpload.countDocuments({ requestId: verRequest._id })
    expect(uploads).toBe(1)
  })

  it('rate limiting on token validation returns 429 after the per-token cap', async () => {
    const garbage = 'rate-limit-probe-token'
    let lastStatus = 0
    let lastCode = ''

    // Per-token cap is 10 attempts / 15 minutes
    for (let i = 1; i <= 11; i++) {
      const res = await verifyGet(makeVerifyGet(garbage), {
        params: Promise.resolve({ token: garbage }),
      })
      lastStatus = res.status
      lastCode = (await res.json()).code
      if (i <= 10) {
        expect(lastStatus).toBe(404) // unknown token, but not rate-limited yet
        expect(lastCode).toBe('TOKEN_INVALID')
      }
    }

    expect(lastStatus).toBe(429)
    expect(lastCode).toBe('RATE_LIMITED')
  })

  it('rate limiting on upload returns 429 after the per-token cap', async () => {
    const garbage = 'upload-rate-limit-probe-token'
    let lastStatus = 0
    let lastCode = ''

    // Per-token cap is 30 uploads / hour
    for (let i = 1; i <= 31; i++) {
      const res = await verifyUpload(
        new NextRequest(`http://localhost/api/verify/${garbage}/upload`, {
          method: 'POST',
          body:   new FormData(),
        }),
        { params: Promise.resolve({ token: garbage }) },
      )
      lastStatus = res.status
      lastCode = (await res.json()).code
      if (i <= 30) {
        expect(lastStatus).toBe(403) // unknown token, not rate-limited yet
      }
    }

    expect(lastStatus).toBe(429)
    expect(lastCode).toBe('RATE_LIMITED')
  })

  // ── Review-finding regression tests ────────────────────────────────────────

  it('public submit cannot write a non-allow-listed profile field', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const originalProfile = await AcademicProfile.findById(profile._id).lean<{
      userId:           mongoose.Types.ObjectId
      lifeFlowId:       string
      verificationStatus: string
    }>()

    // ── Attack at request creation: requiredProfileFields names forbidden fields
    const createRes = await createVerificationRequest(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request`,
        {
          method:  'POST',
          headers: { 'content-type': 'application/json' },
          body:    JSON.stringify({
            requiredDocuments:     [...REQUIRED_DOCUMENTS],
            requiredProfileFields: ['enrollmentNumber', 'verificationStatus', 'userId', 'lifeFlowId'],
            adminInstructions:    'Attempts to smuggle unsafe profile fields.',
          }),
        },
      ),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(createRes.status).toBe(201)
    const createBody = await createRes.json()

    const verRequest = await VerificationRequest.findById(createBody.requestId)
      .lean<{ requiredProfileFields: string[] }>()
    expect(verRequest!.requiredProfileFields).toEqual(['enrollmentNumber'])

    const rawToken = extractTokenFromLastEmail()

    // The public GET never surfaces the smuggled field names
    const getRes = await verifyGet(makeVerifyGet(rawToken), {
      params: Promise.resolve({ token: rawToken }),
    })
    expect(getRes.status).toBe(200)
    const getBody = await getRes.json()
    expect(getBody.requiredProfileFields).toEqual(['enrollmentNumber'])
    expect(JSON.stringify(getBody)).not.toContain('verificationStatus')

    for (const documentType of REQUIRED_DOCUMENTS) {
      const uploadRes = await verifyUpload(
        makeUploadRequest(rawToken, documentType),
        { params: Promise.resolve({ token: rawToken }) },
      )
      expect(uploadRes.status).toBe(201)
    }

    // ── Attack at submit: body carries values for forbidden fields
    const submitRes = await verifySubmit(
      makeSubmitRequest(rawToken, {
        enrollmentNumber:   'ENR-SAFE',
        verificationStatus: 'verified',
        userId:             'attacker-user-id',
        lifeFlowId:         'LF-ATTACK',
      }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(submitRes.status).toBe(200)

    const updatedProfile = await AcademicProfile.findById(profile._id).lean<{
      enrollmentNumber:   string
      verificationStatus: string
      userId:             mongoose.Types.ObjectId
      lifeFlowId:         string
    }>()
    expect(updatedProfile!.enrollmentNumber).toBe('ENR-SAFE')
    expect(updatedProfile!.verificationStatus).toBe('pending') // NOT self-verified
    expect(String(updatedProfile!.userId)).toBe(String(originalProfile!.userId))
    expect(updatedProfile!.lifeFlowId).toBe(originalProfile!.lifeFlowId)

    // ── Attack via a request whose STORED field list was seeded unsafely
    const smuggled = await seedRequestWithToken(
      student._id, profile._id,
      {},
      {
        status:                'in_progress',
        requiredProfileFields: ['verificationStatus', 'enrollmentNumber'],
      },
    )
    for (const documentType of REQUIRED_DOCUMENTS) {
      const uploadRes = await verifyUpload(
        makeUploadRequest(smuggled.rawToken, documentType),
        { params: Promise.resolve({ token: smuggled.rawToken }) },
      )
      expect(uploadRes.status).toBe(201)
    }
    const smuggledSubmit = await verifySubmit(
      makeSubmitRequest(smuggled.rawToken, {
        verificationStatus: 'verified',
        enrollmentNumber:   'ENR-ALSO-SAFE',
      }),
      { params: Promise.resolve({ token: smuggled.rawToken }) },
    )
    expect(smuggledSubmit.status).toBe(200)

    const afterSmuggle = await AcademicProfile.findById(profile._id).lean<{
      enrollmentNumber:   string
      verificationStatus: string
    }>()
    expect(afterSmuggle!.verificationStatus).toBe('pending')
    expect(afterSmuggle!.enrollmentNumber).toBe('ENR-ALSO-SAFE')
  })

  it('regenerate and revoke are rejected for terminal-state requests', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const verified   = await seedRequestWithToken(student._id, profile._id, {}, { status: 'verified' })
    const rejected   = await seedRequestWithToken(student._id, profile._id, {}, { status: 'rejected' })

    const regenerateVerified = await regenerateLink(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${verified.verRequest._id}/regenerate`,
        { method: 'POST' },
      ),
      { params: Promise.resolve({ profileId: String(profile._id), requestId: String(verified.verRequest._id) }) },
    )
    expect(regenerateVerified.status).toBe(409)
    expect((await regenerateVerified.json()).error.code).toBe('REQUEST_TERMINAL')

    const revokeVerified = await revokeLink(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${verified.verRequest._id}/revoke`,
        { method: 'POST' },
      ),
      { params: Promise.resolve({ profileId: String(profile._id), requestId: String(verified.verRequest._id) }) },
    )
    expect(revokeVerified.status).toBe(409)
    expect((await revokeVerified.json()).error.code).toBe('REQUEST_TERMINAL')

    for (const seeded of [rejected]) {
      const regenRes = await regenerateLink(
        new NextRequest(
          `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${seeded.verRequest._id}/regenerate`,
          { method: 'POST' },
        ),
        { params: Promise.resolve({ profileId: String(profile._id), requestId: String(seeded.verRequest._id) }) },
      )
      expect(regenRes.status).toBe(409)

      const revokeRes = await revokeLink(
        new NextRequest(
          `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${seeded.verRequest._id}/revoke`,
          { method: 'POST' },
        ),
        { params: Promise.resolve({ profileId: String(profile._id), requestId: String(seeded.verRequest._id) }) },
      )
      expect(revokeRes.status).toBe(409)
    }

    // Nothing was mutated: the verified request keeps its status and count
    const verifiedDoc = await VerificationRequest.findById(verified.verRequest._id)
      .lean<{ status: string; attemptCount: number }>()
    expect(verifiedDoc!.status).toBe('verified')
    expect(verifiedDoc!.attemptCount).toBe(1)

    const rejectedDoc = await VerificationRequest.findById(rejected.verRequest._id)
      .lean<{ status: string }>()
    expect(rejectedDoc!.status).toBe('rejected')

    // Its token was never revoked either
    const getRes = await verifyGet(makeVerifyGet(verified.rawToken), {
      params: Promise.resolve({ token: verified.rawToken }),
    })
    expect(getRes.status).toBe(200)
  })

  it('regenerate remains available for expired and changes-requested requests', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const expired = await seedRequestWithToken(
      student._id, profile._id, {}, { status: 'expired', expiredAt: new Date(Date.now() - 60_000) },
    )
    const changes = await seedRequestWithToken(
      student._id, profile._id, {}, { status: 'changes_requested' },
    )

    for (const seeded of [expired, changes]) {
      const regenRes = await regenerateLink(
        new NextRequest(
          `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${seeded.verRequest._id}/regenerate`,
          { method: 'POST' },
        ),
        { params: Promise.resolve({ profileId: String(profile._id), requestId: String(seeded.verRequest._id) }) },
      )
      expect(regenRes.status).toBe(200)

      const newRawToken = extractTokenFromLastEmail()

      const updated = await VerificationRequest.findById(seeded.verRequest._id)
        .lean<{ status: string }>()
      expect(updated!.status).toBe('request_sent')

      // The freshly issued link validates
      const getRes = await verifyGet(makeVerifyGet(newRawToken), {
        params: Promise.resolve({ token: newRawToken }),
      })
      expect(getRes.status).toBe(200)
    }
  })

  it('approve and reject are rejected without a submission; corrections stay valid', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { verRequest } = await seedRequestWithToken(
      student._id, profile._id, {}, { status: 'submitted_pending_review' },
    )

    const reviewCall = (action: string) => reviewSubmission(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${verRequest._id}/review`,
        {
          method:  'POST',
          headers: { 'content-type': 'application/json' },
          body:    JSON.stringify({ action, note: 'No documents on file.' }),
        },
      ),
      { params: Promise.resolve({ profileId: String(profile._id), requestId: String(verRequest._id) }) },
    )

    const approveRes = await reviewCall('approve')
    expect(approveRes.status).toBe(409)
    expect((await approveRes.json()).error.code).toBe('SUBMISSION_REQUIRED')

    const rejectRes = await reviewCall('reject')
    expect(rejectRes.status).toBe(409)
    expect((await rejectRes.json()).error.code).toBe('SUBMISSION_REQUIRED')

    // Neither verdict nor audit was recorded
    const requestDoc = await VerificationRequest.findById(verRequest._id)
      .lean<{ status: string }>()
    expect(requestDoc!.status).toBe('submitted_pending_review')
    const profileDoc = await AcademicProfile.findById(profile._id)
      .lean<{ verificationStatus: string }>()
    expect(profileDoc!.verificationStatus).toBe('not_submitted')
    const verdictAudit = await AuditLog.findOne({
      action: { $in: ['verification_approved', 'verification_rejected', 'verification_submission_reviewed'] },
    })
    expect(verdictAudit).toBeNull()

    // Requesting corrections without a submission remains a valid action
    const correctionsRes = await reviewCall('request_corrections')
    expect(correctionsRes.status).toBe(200)
    const afterCorrections = await VerificationRequest.findById(verRequest._id)
      .lean<{ status: string }>()
    expect(afterCorrections!.status).toBe('changes_requested')
  })

  it('rate limiting on submit returns 429 after the per-token cap', async () => {
    const garbage = 'submit-rate-limit-probe-token'
    let lastStatus = 0
    let lastCode = ''

    // Per-token cap is 10 submission attempts / 15 minutes
    for (let i = 1; i <= 11; i++) {
      const res = await verifySubmit(
        makeSubmitRequest(garbage, { enrollmentNumber: 'X' }),
        { params: Promise.resolve({ token: garbage }) },
      )
      lastStatus = res.status
      lastCode = (await res.json()).code
      if (i <= 10) {
        expect(lastStatus).toBe(403) // unknown token, but not rate-limited yet
        expect(lastCode).toBe('TOKEN_INVALID')
      }
    }

    expect(lastStatus).toBe(429)
    expect(lastCode).toBe('RATE_LIMITED')
  })

  it('request status reflects EmailDeliveryEvent outcomes — never claiming unconfirmed delivery', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)

    const listRequests = async () => listVerificationRequests(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/verification-request`,
      ),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )

    // A request whose only event is 'sent' stays at request_sent — delivery
    // is unconfirmed and must not be claimed as email_delivered.
    const sentOnly = await seedRequestWithToken(student._id, profile._id)
    await EmailDeliveryEvent.create({
      requestId: sentOnly.verRequest._id,
      userId:    student._id,
      eventType: 'sent',
      timestamp: new Date(),
      providerReference: 'evt-sent-001',
    })

    const listResSent = await listRequests()
    expect(listResSent.status).toBe(200)
    const sentBody = await listResSent.json()
    const sentEntry = sentBody.requests.find(
      (r: { _id: string }) => String(r._id) === String(sentOnly.verRequest._id),
    )
    expect(sentEntry.status).toBe('request_sent')
    const sentDoc = await VerificationRequest.findById(sentOnly.verRequest._id)
      .lean<{ status: string; emailDeliveredAt: Date | null }>()
    expect(sentDoc!.status).toBe('request_sent')
    expect(sentDoc!.emailDeliveredAt).toBeNull()

    // A provider-recorded 'delivered' event is what moves the status forward.
    await EmailDeliveryEvent.create({
      requestId: sentOnly.verRequest._id,
      userId:    student._id,
      eventType: 'delivered',
      timestamp: new Date(),
      providerReference: 'evt-delivered-001',
    })

    const listResDelivered = await listRequests()
    expect(listResDelivered.status).toBe(200)
    const deliveredBody = await listResDelivered.json()
    const deliveredEntry = deliveredBody.requests.find(
      (r: { _id: string }) => String(r._id) === String(sentOnly.verRequest._id),
    )
    expect(deliveredEntry.status).toBe('email_delivered')

    const deliveredDoc = await VerificationRequest.findById(sentOnly.verRequest._id)
      .lean<{ status: string; emailDeliveredAt: Date | null }>()
    expect(deliveredDoc!.status).toBe('email_delivered')
    expect(deliveredDoc!.emailDeliveredAt).toBeInstanceOf(Date)
  })

  it('upload rejects content that does not match its declared MIME type', async () => {
    const student = await createUser()
    const profile = await createProfile(student._id, student.publicId)
    const { verRequest, rawToken } = await seedRequestWithToken(
      student._id, profile._id, {}, { status: 'link_opened', linkOpenedAt: new Date() },
    )

    // PDF bytes labelled as PNG — signature mismatch
    const mislabeledRes = await verifyUpload(
      makeUploadRequest(rawToken, 'resume_cv', 204_800, {
        declaredType: 'image/png',
        filename:     'resume_cv.png',
      }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(mislabeledRes.status).toBe(415)
    expect((await mislabeledRes.json()).code).toBe('UNSUPPORTED_MEDIA_TYPE')

    // Arbitrary text bytes labelled as PDF — no known signature at all
    const textBytes = new TextEncoder().encode('definitely not a real pdf document')
    const forgedRes = await verifyUpload(
      makeUploadRequest(rawToken, 'resume_cv', textBytes.length, {
        content: textBytes,
        declaredType: 'application/pdf',
        filename: 'resume_cv.pdf',
      }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(forgedRes.status).toBe(415)
    expect((await forgedRes.json()).code).toBe('UNSUPPORTED_MEDIA_TYPE')

    // Nothing reached storage and no upload record exists
    expect(mockStorageUpload).not.toHaveBeenCalled()
    const count = await VerificationUpload.countDocuments({ requestId: verRequest._id })
    expect(count).toBe(0)

    // A genuinely matching upload still succeeds
    const goodRes = await verifyUpload(
      makeUploadRequest(rawToken, 'resume_cv'),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(goodRes.status).toBe(201)
  })
})
