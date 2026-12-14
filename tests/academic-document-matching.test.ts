import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequirePermission = vi.fn()
const mockWriteAuditLog = vi.fn()
const mockSendEmail = vi.fn()

vi.mock('@/lib/db', () => ({
  default: async () => undefined,
  connectDB: async () => undefined,
}))

vi.mock('@/lib/admin-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin-auth')>()
  return {
    ...actual,
    requirePermission: (mod: string, act: string, opts?: unknown) => mockRequirePermission(mod, act, opts),
    writeAuditLog: (...args: unknown[]) => mockWriteAuditLog(...args),
  }
})

vi.mock('@/lib/notifications', () => ({
  getNotificationService: async () => ({
    send: (...args: unknown[]) => mockSendEmail(...args),
  }),
}))

import { PATCH as adminVerificationPatch } from '@/app/api/admin/academic-verification/route'
import { GET as reviewGet } from '@/app/api/admin/academic-verification/review/[id]/route'
import { POST as verifyUploadPost } from '@/app/api/verify/[token]/upload/route'
import { POST as verifySubmitPost } from '@/app/api/verify/[token]/submit/route'
import { generateVerificationRequestToken } from '@/lib/academic/verification-token'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'
import VerificationRequest from '@/models/VerificationRequest'
import VerificationSubmission from '@/models/VerificationSubmission'
import VerificationToken from '@/models/VerificationToken'
import VerificationUpload from '@/models/VerificationUpload'

let mongod: MongoMemoryServer

beforeAll(async () => {
  process.env.VAULT_MASTER_KEY = crypto.randomBytes(32).toString('hex')
  process.env.JWT_SECRET = 'test-jwt-secret-document-matching-123456'
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  vi.clearAllMocks()
  mockRequirePermission.mockResolvedValue({
    adminId: new mongoose.Types.ObjectId().toString(),
    name: 'Reviewer Admin',
    email: 'reviewer@lifeflow.test',
    role: 'admin',
  })
  mockWriteAuditLog.mockResolvedValue(undefined)
  mockSendEmail.mockResolvedValue({ ok: true, messageId: 'msg-1' })

  await Promise.all([
    User.deleteMany({}),
    AcademicProfile.deleteMany({}),
    AcademicSubmissionRecord.deleteMany({}),
    VaultDocument.deleteMany({}),
    VerificationRequest.deleteMany({}),
    VerificationToken.deleteMany({}),
    VerificationUpload.deleteMany({}),
  ])
})

describe('Academic Verification — Canonical Document Matching & Approval Gate', () => {
  it('matches email-uploaded Resume/CV, ID Front/Back, Profile Photo, and Marksheet across aliases and approves cleanly', async () => {
    const student = await User.create({
      name: 'Aarav',
      email: 'aarav@test.com',
      passwordHash: 'hash',
      publicId: 'LF-AARAV1',
      emailVerified: true,
    })

    // Seed an older submission where 'resume' & 'id_card_front' had stale 'missing' reviews
    const oldCvId = new mongoose.Types.ObjectId()
    const profile = await AcademicProfile.create({
      userId: student._id,
      lifeFlowId: 'LF-AARAV1',
      fullName: 'Aarav',
      enrollmentNumber: 'ENR-101',
      universityName: 'Test Uni',
      degree: 'B.Tech',
      branch: 'CSE',
      currentSemester: 6,
      expectedGraduationYear: 2027,
      onboardingCompleted: true,
      verificationStatus: 'changes_requested',
      submissionVersion: 1,
      cvVaultDocId: oldCvId,
      verificationChecklist: { profileInfoReviewed: true, academicDetailsReviewed: true },
      documentReviews: [
        { docKey: 'resume', docType: 'resume', label: 'Resume / CV', status: 'missing', reviewedAt: new Date(Date.now() - 60_000) },
        { docKey: 'id_card_front', docType: 'id_card_front', label: 'Student ID Card (Front)', status: 'missing', reviewedAt: new Date(Date.now() - 60_000) },
      ],
    })

    const { rawToken, tokenHash } = generateVerificationRequestToken()
    const verRequest = await VerificationRequest.create({
      userId: student._id,
      profileId: profile._id,
      requiredDocuments: ['profile_photo', 'resume_cv', 'student_id_front', 'student_id_back', 'marksheet_latest'],
      requiredProfileFields: [],
      adminInstructions: 'Upload all 5 documents',
      status: 'request_sent',
      expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
    })
    await VerificationToken.create({
      requestId: verRequest._id,
      userId: student._id,
      tokenHash,
      expiresAt: verRequest.expiresAt,
    })

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01])
    const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
    const pdfBytes = Buffer.from('%PDF-1.4\n%test\n')

    const up = async (docType: string, filename: string, mime: string, bytes: Buffer) => {
      const form = new FormData()
      form.append('documentType', docType)
      form.append('file', new File([new Uint8Array(bytes)], filename, { type: mime }))
      const res = await verifyUploadPost(
        new NextRequest(`http://localhost/api/verify/${rawToken}/upload`, { method: 'POST', body: form }),
        { params: Promise.resolve({ token: rawToken }) },
      )
      expect(res.status).toBe(201)
    }

    await up('profile_photo', 'photo.png', 'image/png', pngBytes)
    await up('resume_cv', 'cv.pdf', 'application/pdf', pdfBytes)
    await up('student_id_front', 'front.jpg', 'image/jpeg', jpgBytes)
    await up('student_id_back', 'back.jpg', 'image/jpeg', jpgBytes)
    // Marksheet is NOT uploaded yet -> should report Marksheet Latest (Missing) and others Awaiting review!

    await verifySubmitPost(
      new NextRequest(`http://localhost/api/verify/${rawToken}/submit`, { method: 'POST', body: '{}' }),
      { params: Promise.resolve({ token: rawToken }) },
    )

    const beforeReview = await reviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    const beforeData = await beforeReview.json()
    expect(beforeData.approvalChecklist.canApprove).toBe(false)
    // Uploaded docs say 'Awaiting review', NOT 'Missing'; only genuinely missing marksheet says 'Missing'
    expect(beforeData.approvalChecklist.blockingItems).toContain('Resume / CV (Awaiting review)')
    expect(beforeData.approvalChecklist.blockingItems).toContain('Student ID Card (Front) (Awaiting review)')
    expect(beforeData.approvalChecklist.blockingItems).toContain('Marksheet Latest (Missing)')

    // Approve the 4 uploaded docs under their verification_upload:* keys
    for (const key of [
      'verification_upload:profile_photo',
      'verification_upload:resume_cv',
      'verification_upload:student_id_front',
      'verification_upload:student_id_back',
    ]) {
      const r = await adminVerificationPatch(
        new NextRequest('http://localhost/api/admin/academic-verification', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ profileId: String(profile._id), action: 'review_document', docKey: key, status: 'verified' }),
        }),
      )
      expect(r.status).toBe(200)
    }

    // Approval must STILL be blocked ONLY by Marksheet Latest (Missing), NOT Resume/CV or ID Front!
    const blockedApprove = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: String(profile._id), action: 'approve' }),
      }),
    )
    expect(blockedApprove.status).toBe(400)
    const blockedJson = await blockedApprove.json()
    expect(blockedJson.blockingItems).toEqual(['Marksheet Latest (Missing)'])

    // Now upload a marksheet via a new invitation and verify it
    const { rawToken: t2, tokenHash: h2 } = generateVerificationRequestToken()
    const vr2 = await VerificationRequest.create({
      userId: student._id,
      profileId: profile._id,
      requiredDocuments: ['marksheet_latest'],
      requiredProfileFields: [],
      adminInstructions: 'Upload latest marksheet',
      status: 'request_sent',
      expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
    })
    await VerificationToken.create({ requestId: vr2._id, userId: student._id, tokenHash: h2, expiresAt: vr2.expiresAt })
    const formMs = new FormData()
    formMs.append('documentType', 'marksheet_latest')
    formMs.append('file', new File([new Uint8Array(pdfBytes)], 'sem6-marksheet.pdf', { type: 'application/pdf' }))
    expect(
      (
        await verifyUploadPost(
          new NextRequest(`http://localhost/api/verify/${t2}/upload`, { method: 'POST', body: formMs }),
          { params: Promise.resolve({ token: t2 }) },
        )
      ).status,
    ).toBe(201)
    await verifySubmitPost(
      new NextRequest(`http://localhost/api/verify/${t2}/submit`, { method: 'POST', body: '{}' }),
      { params: Promise.resolve({ token: t2 }) },
    )

    // Verify marksheet_latest
    expect(
      (
        await adminVerificationPatch(
          new NextRequest('http://localhost/api/admin/academic-verification', {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              profileId: String(profile._id),
              action: 'review_document',
              docKey: 'verification_upload:marksheet_latest',
              status: 'verified',
            }),
          }),
        )
      ).status,
    ).toBe(200)

    // Final approval succeeds!
    const okApprove = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profileId: String(profile._id), action: 'approve', reason: 'All verified' }),
      }),
    )
    expect(okApprove.status).toBe(200)

    // Completed submission and all 5 uploaded documents are preserved in history
    const verSubs = await VerificationSubmission.find({ userId: student._id }).lean()
    expect(verSubs.length).toBe(1)
    const uploadCount = await VerificationUpload.countDocuments({ userId: student._id })
    expect(uploadCount).toBe(5)
  })

  it('ignores deleted VaultDocuments and revoked VerificationRequest uploads', async () => {
    const student = await User.create({
      name: 'Deleted Doc Student',
      email: 'del-match@test.com',
      passwordHash: 'hash',
      publicId: 'LF-DELM01',
      emailVerified: true,
    })

    const deletedVaultDoc = await VaultDocument.create({
      userId: student._id,
      lifeFlowId: 'LF-DELM01',
      title: 'Deleted CV',
      originalFilename: 'deleted-cv.pdf',
      mimeType: 'application/pdf',
      extension: 'pdf',
      sizeBytes: 100,
      encryptedSizeBytes: 128,
      checksumSha256: 'a'.repeat(64),
      wrappedDek: 'wrapped-dek-test',
      storageKey: 'deleted-key-1',
      storageProvider: 'mongodb-chunks',
      deleted: true,
    })

    const profile = await AcademicProfile.create({
      userId: student._id,
      lifeFlowId: 'LF-DELM01',
      fullName: 'Deleted Doc Student',
      enrollmentNumber: 'ENR-DEL',
      universityName: 'Test Uni',
      degree: 'B.Tech',
      branch: 'CSE',
      currentSemester: 4,
      expectedGraduationYear: 2028,
      onboardingCompleted: true,
      verificationStatus: 'pending',
      cvVaultDocId: deletedVaultDoc._id,
      verificationChecklist: { profileInfoReviewed: true, academicDetailsReviewed: true },
      documentReviews: [{ docKey: 'resume', docType: 'resume', label: 'Resume / CV', status: 'verified' }],
    })

    const revokedReq = await VerificationRequest.create({
      userId: student._id,
      profileId: profile._id,
      requiredDocuments: ['resume_cv'],
      requiredProfileFields: [],
      status: 'revoked',
      expiresAt: new Date(Date.now() + 3600_000),
    })
    await VerificationUpload.create({
      requestId: revokedReq._id,
      userId: student._id,
      documentType: 'resume_cv',
      storagePath: 'revoked-path',
      mimeType: 'application/pdf',
      fileSize: 100,
      versionNumber: 1,
    })

    const reviewRes = await reviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    const reviewData = await reviewRes.json()
    expect(reviewData.approvalChecklist.checklistSummary).toHaveLength(0)
  })
})
