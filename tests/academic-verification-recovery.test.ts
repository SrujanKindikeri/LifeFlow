import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))

const mockEmailSend = vi.fn().mockResolvedValue({ ok: true, messageId: '<msg-recovery@lifeflow.app>' })
vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn(async () => ({
    send: mockEmailSend,
  })),
}))

const mockUploadBytes = Buffer.from('%PDF-1.4\n%LifeFlow Recovery Test\n')
vi.mock('@/lib/storage', () => ({
  getStorageService: vi.fn(() => ({
    download: vi.fn(async () => ({ buffer: mockUploadBytes, mimeType: 'application/pdf', filename: 'cv-v1.pdf' })),
    upload: vi.fn(async () => 'mock/path.pdf'),
    getSignedUrl: vi.fn(async () => 'https://example.invalid/signed'),
  })),
}))

let currentStudent: { userId: string; lifeFlowId: string; email: string } | null = null
let currentAdminSession: Record<string, unknown> = {}

vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentStudent) throw new Error('Unauthorized')
      return currentStudent
    }),
  }
})

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: () => undefined, set: () => {} })),
  headers: vi.fn(async () => new Headers()),
}))

vi.mock('iron-session', async () => {
  const actual = await vi.importActual<typeof import('iron-session')>('iron-session')
  return {
    ...actual,
    getIronSession: vi.fn(async () => ({
      ...currentAdminSession,
      save: async function (this: Record<string, unknown>) {
        currentAdminSession = { ...this }
      },
      destroy: function () {
        currentAdminSession = {}
      },
    })),
  }
})

import AcademicProfile from '@/models/AcademicProfile'
import AdminUser from '@/models/AdminUser'
import AuditLog from '@/models/AuditLog'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'
import User from '@/models/User'
import VerificationRequest from '@/models/VerificationRequest'
import VerificationSubmission from '@/models/VerificationSubmission'
import VerificationUpload from '@/models/VerificationUpload'

import { GET as listAdminVerifications, PATCH as patchAdminVerification } from '@/app/api/admin/academic-verification/route'
import { GET as getAdminReview } from '@/app/api/admin/academic-verification/review/[id]/route'
import { GET as getStudentHistory } from '@/app/api/academic/verification/history/route'
import { GET as getSignedDoc } from '@/app/api/academic/documents/signed/route'

describe('Academic Verification Recovery & Document Revocation', () => {
  let mongod: MongoMemoryServer

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  }, 60000)

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      AdminUser.deleteMany({}),
      AcademicProfile.deleteMany({}),
      VerificationRequest.deleteMany({}),
      VerificationSubmission.deleteMany({}),
      VerificationUpload.deleteMany({}),
      RoleDefinition.deleteMany({}),
    ])
    await ensureDefaultRolesSeeded()
    mockEmailSend.mockClear()
    currentStudent = null
    currentAdminSession = {}
  })

  it('recovers VerificationUpload and VerificationSubmission records for verified students with v0/null submittedAt and supports document revocation', async () => {
    const admin = await AdminUser.create({
      email: 'reviewer@lifeflow.app',
      name: 'Chief Reviewer',
      passwordHash: 'hash',
      role: 'super_admin',
      status: 'active',
      isActive: true,
      sessionVersion: 1,
    })

    const studentA = await User.create({
      email: 'verified.student@lifeflow.app',
      name: 'Verified Student',
      passwordHash: 'hash',
      publicId: 'LF-VER-001',
    })
    const studentB = await User.create({
      email: 'other.student@lifeflow.app',
      name: 'Other Student',
      passwordHash: 'hash',
      publicId: 'LF-OTH-002',
    })

    // Profile was verified via legacy /verify/[token] flow (submissionVersion: 0, submittedAt: null)
    const profile = await AcademicProfile.create({
      userId: studentA._id,
      lifeFlowId: 'LF-VER-001',
      fullName: 'Verified Student',
      enrollmentNumber: 'ENR-2026-01',
      universityName: 'National Institute of Technology',
      country: 'India',
      state: 'Karnataka',
      degree: 'B.Tech',
      department: 'CSE',
      admissionYear: 2023,
      expectedGraduationYear: 2027,
      academicYear: '2026-27',
      currentSemester: 'Sem 6',
      verificationStatus: 'verified',
      submissionVersion: 0,
      submittedAt: null,
      verificationStatusUpdatedAt: new Date('2026-10-01T10:00:00Z'),
      verificationReviewedBy: String(admin._id),
      verificationNote: 'Approved via verification link',
    })

    const verReq = await VerificationRequest.create({
      profileId: profile._id,
      userId: studentA._id,
      status: 'verified',
      requiredProfileFields: ['fullName'],
      requiredDocuments: ['profile_photo', 'resume_cv'],
      adminInstructions: 'Upload photo and CV',
      createdByAdminId: String(admin._id),
    })

    const subAt = new Date('2026-09-30T09:00:00Z')
    await VerificationSubmission.create({
      requestId: verReq._id,
      userId: studentA._id,
      submittedAt: subAt,
      status: 'approved',
      reviewedAt: new Date('2026-10-01T10:00:00Z'),
      reviewedByAdminId: String(admin._id),
      reviewNote: 'Approved via verification link',
    })

    await VerificationUpload.create([
      {
        requestId: verReq._id,
        userId: studentA._id,
        documentType: 'profile_photo',
        storagePath: 'verifications/photo-v1.jpg',
        mimeType: 'image/jpeg',
        fileSize: 2048,
        uploadedAt: new Date('2026-09-30T08:50:00Z'),
        versionNumber: 1,
      },
      {
        requestId: verReq._id,
        userId: studentA._id,
        documentType: 'resume_cv',
        storagePath: 'verifications/cv-v1.pdf',
        mimeType: 'application/pdf',
        fileSize: 4096,
        uploadedAt: new Date('2026-09-30T08:55:00Z'),
        versionNumber: 1,
      },
    ])

    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId: String(admin._id),
      adminRole: admin.role,
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }

    // 1. Dashboard list must show 2 documents and submissionVersion >= 1
    const listRes = await listAdminVerifications(
      new NextRequest('http://localhost/api/admin/academic-verification?status=all'),
    )
    expect(listRes.status).toBe(200)
    const listJson = await listRes.json()
    expect(listJson.counts.verifiedCount).toBe(1)
    expect(listJson.profiles).toHaveLength(1)
    expect(listJson.profiles[0].documents).toHaveLength(2)
    expect(listJson.profiles[0].submissionVersion).toBe(1)
    expect(listJson.profiles[0].submittedAt).toBeTruthy()

    // 2. Review page API must show 2 documents & 1 submission with signed URLs
    const reviewRes = await getAdminReview(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    expect(reviewRes.status).toBe(200)
    const reviewJson = await reviewRes.json()
    expect(reviewJson.documents).toHaveLength(2)
    expect(reviewJson.submissions).toHaveLength(1)
    expect(reviewJson.student.submissionVersion).toBe(1)
    const cvDoc = reviewJson.documents.find((d: { docType: string }) => d.docType === 'resume_cv')
    expect(cvDoc).toBeTruthy()
    expect(cvDoc.signedDownloadUrl).toContain('/api/academic/documents/signed?token=')

    // 3. Admin can download the VerificationUpload via signed URL
    const dlRes = await getSignedDoc(new NextRequest(`http://localhost${cvDoc.signedDownloadUrl}`))
    expect(dlRes.status).toBe(200)
    const dlBuf = Buffer.from(await dlRes.arrayBuffer())
    expect(dlBuf.toString()).toContain('LifeFlow Recovery Test')

    // 4. Student A sees their recovered documents & submission history, and Student B cannot access Student A's signed URL
    currentStudent = {
      userId: String(studentA._id),
      lifeFlowId: 'LF-VER-001',
      email: studentA.email,
    }
    const stuHistRes = await getStudentHistory()
    expect(stuHistRes.status).toBe(200)
    const stuHistJson = await stuHistRes.json()
    expect(stuHistJson.currentDocuments).toHaveLength(2)
    expect(stuHistJson.submissions).toHaveLength(1)

    const stuCvDoc = stuHistJson.currentDocuments.find((d: { docType: string }) => d.docType === 'resume_cv')
    currentStudent = {
      userId: String(studentB._id),
      lifeFlowId: 'LF-OTH-002',
      email: studentB.email,
    }
    const unauthDlRes = await getSignedDoc(new NextRequest(`http://localhost${stuCvDoc.signedDownloadUrl}`))
    expect(unauthDlRes.status).toBe(403)

    // 5. Admin revokes a document on the verified profile with explicit confirmation & reason
    const revokeRes = await patchAdminVerification(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: String(profile._id),
          action: 'revoke_document',
          confirmRevoke: true,
          docKey: cvDoc.docKey,
          docType: cvDoc.docType,
          label: cvDoc.label,
          vaultDocumentId: cvDoc.vaultDocumentId,
          reason: 'Uploaded CV is missing graduation date and requires replacement.',
        }),
      }),
    )
    expect(revokeRes.status).toBe(200)
    const revokeJson = await revokeRes.json()
    expect(revokeJson.verificationStatus).toBe('changes_requested')

    const audit = await AuditLog.findOne({ action: 'academic_document_revoked' }).lean()
    expect(audit).toBeTruthy()

    const refreshed = await AcademicProfile.findById(profile._id).lean()
    expect(refreshed?.verificationStatus).toBe('changes_requested')
    const revokedReview = refreshed?.documentReviews?.find((r) => r.docKey === cvDoc.docKey)
    expect(revokedReview?.status).toBe('invalid')
  })
})
