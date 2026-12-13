import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn(async () => ({
    send: vi.fn().mockResolvedValue({ ok: true, messageId: '<msg@lifeflow.app>' }),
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

const vaultBlobs = new Map<string, Buffer>()
vi.mock('@/lib/vault/storage', () => ({
  writeEncryptedVaultBlob: vi.fn(async ({ storageKey, encryptedBuffer }: { storageKey: string; encryptedBuffer: Buffer }) => {
    vaultBlobs.set(storageKey, encryptedBuffer)
    return 'local'
  }),
  readEncryptedVaultBlob: vi.fn(async ({ storageKey }: { storageKey: string }) => {
    const buf = vaultBlobs.get(storageKey)
    if (!buf) throw new Error('Blob not found')
    return buf
  }),
  deleteEncryptedVaultBlob: vi.fn(async ({ storageKey }: { storageKey: string }) => {
    vaultBlobs.delete(storageKey)
  }),
}))

import { PUT as studentProfilePut, PATCH as studentProfilePatch } from '@/app/api/academic/profile/route'
import { POST as studentPhotoPost } from '@/app/api/academic/profile/photo/route'
import { POST as studentCvPost } from '@/app/api/academic/profile/cv/route'
import { GET as verificationHistoryGet } from '@/app/api/academic/verification/history/route'
import { GET as signedDocGet } from '@/app/api/academic/documents/signed/route'
import { GET as adminVerifyGet, PATCH as adminVerifyPatch } from '@/app/api/admin/academic-verification/route'
import { GET as adminReviewGet } from '@/app/api/admin/academic-verification/review/[id]/route'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import AdminUser from '@/models/AdminUser'
import AuditLog from '@/models/AuditLog'
import Notification from '@/models/Notification'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

const VALID_PNG_V1 = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('0000000dIHDRv1', 'utf8'),
])
const VALID_PNG_V2 = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('0000000dIHDRv2', 'utf8'),
])
const VALID_PDF_V1 = Buffer.from('%PDF-1.4\n%v1\n%%EOF\n', 'utf8')
const VALID_PDF_V2 = Buffer.from('%PDF-1.4\n%v2\n%%EOF\n', 'utf8')

let mongod: MongoMemoryServer

describe('Redesigned Academic Verification Admin Workflow E2E', () => {
  let studentAId: string
  let studentBId: string
  let reviewerId: string
  let supportId: string

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
    process.env.SESSION_SECRET = 'test-session-secret-that-is-over-32-characters-long!'
    process.env.ADMIN_SESSION_SECRET = 'test-admin-session-secret-that-is-over-32-chars!'
    process.env.VAULT_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    process.env.DOCUMENT_LINK_SECRET = 'test-document-link-secret-32chars!'
  })

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    vaultBlobs.clear()
    await Promise.all([
      User.deleteMany({}),
      AdminUser.deleteMany({}),
      AcademicProfile.deleteMany({}),
      AcademicSubmissionRecord.deleteMany({}),
      VaultDocument.deleteMany({}),
      VaultFolder.deleteMany({}),
      Notification.deleteMany({}),
      RoleDefinition.deleteMany({}),
      AuditLog.collection.deleteMany({}),
    ])
    await ensureDefaultRolesSeeded()

    const [stuA, stuB, reviewer, support] = await Promise.all([
      User.create({
        name: 'Submitted Student',
        email: 'submitted@university.edu',
        passwordHash: 'hash',
        publicId: 'LF-RED001',
        emailVerified: true,
        accountStatus: 'active',
      }),
      User.create({
        name: 'Unsubmitted Student',
        email: 'unsubmitted@university.edu',
        passwordHash: 'hash',
        publicId: 'LF-RED002',
        emailVerified: true,
        accountStatus: 'active',
      }),
      AdminUser.create({
        name: 'Reviewer Admin',
        email: 'reviewer@lifeflow.app',
        passwordHash: 'hash',
        role: 'academic_reviewer',
        status: 'active',
        isActive: true,
        sessionVersion: 1,
      }),
      AdminUser.create({
        name: 'Support Staff',
        email: 'support@lifeflow.app',
        passwordHash: 'hash',
        role: 'support',
        status: 'active',
        isActive: true,
        sessionVersion: 1,
      }),
    ])

    studentAId = String(stuA._id)
    studentBId = String(stuB._id)
    reviewerId = String(reviewer._id)
    supportId = String(support._id)

    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId: reviewerId,
      adminRole: 'academic_reviewer',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
  })

  it('excludes unsubmitted students, supports dedicated review route by submissionId, and preserves full history', async () => {
    // 1. Student B creates a profile but NEVER submits verification
    currentStudent = { userId: studentBId, lifeFlowId: 'LF-RED002', email: 'unsubmitted@university.edu' }
    await studentProfilePut(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PUT',
        body: JSON.stringify({
          country: 'India',
          state: 'Delhi',
          fullName: 'Unsubmitted Student',
          enrollmentNumber: 'NO-SUB-01',
          universityName: 'DU',
          degree: 'B.Sc',
          department: 'Physics',
          admissionYear: 2024,
          expectedGraduationYear: 2027,
          academicYear: '2026-2027',
          currentSemester: 'Semester 5',
          onboardingCompleted: true,
        }),
      }),
    )

    const emptyList = await (await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification?status=all'))).json()
    expect(emptyList.counts.totalSubmitted).toBe(0)
    expect(emptyList.profiles).toHaveLength(0)

    // 2-3. Student A uploads photo & CV and submits
    currentStudent = { userId: studentAId, lifeFlowId: 'LF-RED001', email: 'submitted@university.edu' }
    await studentProfilePut(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PUT',
        body: JSON.stringify({
          country: 'India',
          state: 'Karnataka',
          fullName: 'Submitted Student',
          enrollmentNumber: 'SUB-001',
          universityName: 'RVCE',
          degree: 'B.E',
          department: 'CSE',
          admissionYear: 2024,
          expectedGraduationYear: 2028,
          academicYear: '2026-2027',
          currentSemester: 'Semester 5',
          onboardingCompleted: true,
        }),
      }),
    )

    const photoFd1 = new FormData()
    photoFd1.append('file', new File([VALID_PNG_V1], 'photo_v1.png', { type: 'image/png' }))
    await studentPhotoPost({ formData: async () => photoFd1, headers: new Headers() } as unknown as NextRequest)

    const cvFd1 = new FormData()
    cvFd1.append('file', new File([VALID_PDF_V1], 'cv_v1.pdf', { type: 'application/pdf' }))
    await studentCvPost({ formData: async () => cvFd1, headers: new Headers() } as unknown as NextRequest)

    await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'submit_for_verification' }),
      }),
    )

    const list1 = await (await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification?status=all'))).json()
    expect(list1.counts.totalSubmitted).toBe(1)
    expect(list1.counts.pendingCount).toBe(1)
    expect(list1.profiles).toHaveLength(1)
    const row = list1.profiles[0]
    expect(row.lifeFlowId).toBe('LF-RED001')
    expect(row.latestSubmissionId).toMatch(/^SUB-V1-/)

    // 4-6. Admin opens dedicated review route by submissionId (and refresh preserves it)
    const reviewRes1 = await adminReviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${row.latestSubmissionId}`),
      { params: Promise.resolve({ id: row.latestSubmissionId }) },
    )
    expect(reviewRes1.status).toBe(200)
    const rev1 = await reviewRes1.json()
    expect(rev1.student.profilePhotoSignedUrl).toBeTruthy()
    expect(rev1.documents).toHaveLength(2)
    expect(rev1.submissions).toHaveLength(1)
    expect(rev1.timeline.length).toBeGreaterThanOrEqual(1)

    // Admin previews both photo and CV via signed URLs
    for (const d of rev1.documents) {
      expect((await signedDocGet(new NextRequest(`http://localhost${d.signedPreviewUrl}`))).status).toBe(200)
    }

    // 7-9. Admin requests corrections -> Student replaces photo & CV -> Resubmits (v2)
    await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({
          profileId: row._id,
          action: 'request_changes',
          correctionItems: [
            { field: 'profile_photo', label: 'Profile Photograph', reason: 'Blurry', instruction: 'Upload clear photo' },
            { field: 'resume', label: 'Resume / CV', reason: 'Outdated', instruction: 'Upload updated CV' },
          ],
        }),
      }),
    )

    const photoFd2 = new FormData()
    photoFd2.append('file', new File([VALID_PNG_V2], 'photo_v2.png', { type: 'image/png' }))
    await studentPhotoPost({ formData: async () => photoFd2, headers: new Headers() } as unknown as NextRequest)

    const cvFd2 = new FormData()
    cvFd2.append('file', new File([VALID_PDF_V2], 'cv_v2.pdf', { type: 'application/pdf' }))
    await studentCvPost({ formData: async () => cvFd2, headers: new Headers() } as unknown as NextRequest)

    await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'resubmit' }),
      }),
    )

    const rev2 = await (
      await adminReviewGet(
        new NextRequest(`http://localhost/api/admin/academic-verification/review/${row._id}`),
        { params: Promise.resolve({ id: row._id }) },
      )
    ).json()
    expect(rev2.submissions).toHaveLength(2)
    const photoDoc = rev2.documents.find((d: { docKey: string }) => d.docKey === 'profile_photo')
    const cvDoc = rev2.documents.find((d: { docKey: string }) => d.docKey === 'resume')
    expect(photoDoc.versionHistory).toHaveLength(1)
    expect(cvDoc.versionHistory).toHaveLength(1)

    // 10-12. Admin verifies -> Verified student remains in list & review page
    await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({
          profileId: row._id,
          action: 'update_checklist',
          profileInfoReviewed: true,
          academicDetailsReviewed: true,
        }),
      }),
    )
    for (const d of rev2.documents) {
      await adminVerifyPatch(
        new NextRequest('http://localhost/api/admin/academic-verification', {
          method: 'PATCH',
          body: JSON.stringify({
            profileId: row._id,
            action: 'review_document',
            docKey: d.docKey,
            docType: d.docType,
            label: d.label,
            vaultDocumentId: d.vaultDocumentId,
            status: 'verified',
          }),
        }),
      )
    }
    await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({ profileId: row._id, action: 'approve', reason: 'Verified' }),
      }),
    )

    const afterVerifyList = await (await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification?status=all'))).json()
    expect(afterVerifyList.counts.verifiedCount).toBe(1)
    expect(afterVerifyList.profiles).toHaveLength(1)

    // Date filter test
    const futureDateList = await (
      await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification?status=all&dateFrom=2099-01-01'))
    ).json()
    expect(futureDateList.profiles).toHaveLength(0)

    // 13-14. Student A sees verified status & history; Student B & unauthorized support cannot access
    const stuAHist = await (await verificationHistoryGet()).json()
    expect(stuAHist.overview.overallStatus).toBe('verified')
    expect(stuAHist.submissions).toHaveLength(2)

    currentStudent = { userId: studentBId, lifeFlowId: 'LF-RED002', email: 'unsubmitted@university.edu' }
    const stuBHist = await (await verificationHistoryGet()).json()
    expect(stuBHist.overview.totalSubmissions).toBe(0)

    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId: supportId,
      adminRole: 'support',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
    const unauthReview = await adminReviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${row._id}`),
      { params: Promise.resolve({ id: row._id }) },
    )
    expect(unauthReview.status).toBe(403)
  })
})
