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
import { POST as studentDocsPost } from '@/app/api/academic/profile/documents/route'
import { GET as verificationHistoryGet } from '@/app/api/academic/verification/history/route'
import { GET as signedDocGet } from '@/app/api/academic/documents/signed/route'
import { GET as adminVerifyGet, PATCH as adminVerifyPatch } from '@/app/api/admin/academic-verification/route'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import AdminUser from '@/models/AdminUser'
import AuditLog from '@/models/AuditLog'
import Notification from '@/models/Notification'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

const VALID_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('0000000dIHDRhistory-test-png', 'utf8'),
])
const VALID_PDF_V1 = Buffer.from('%PDF-1.4\n%v1-content\n%%EOF\n', 'utf8')
const VALID_PDF_V2 = Buffer.from('%PDF-1.4\n%v2-corrected-content\n%%EOF\n', 'utf8')

let mongod: MongoMemoryServer

describe('Student Academic Verification History & Document Preview E2E', () => {
  let studentAId: string
  let studentBId: string
  let adminId: string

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

    const [stuA, stuB, admin] = await Promise.all([
      User.create({
        name: 'Aarav Patel',
        email: 'aarav@university.edu',
        passwordHash: 'hash',
        publicId: 'LF-HISA01',
        emailVerified: true,
        accountStatus: 'active',
      }),
      User.create({
        name: 'Other Student',
        email: 'other@university.edu',
        passwordHash: 'hash',
        publicId: 'LF-HISB02',
        emailVerified: true,
        accountStatus: 'active',
      }),
      AdminUser.create({
        name: 'Academic Reviewer',
        email: 'reviewer@lifeflow.app',
        passwordHash: 'hash',
        role: 'academic_reviewer',
        status: 'active',
        isActive: true,
        sessionVersion: 1,
      }),
    ])

    studentAId = String(stuA._id)
    studentBId = String(stuB._id)
    adminId = String(admin._id)

    currentStudent = { userId: studentAId, lifeFlowId: 'LF-HISA01', email: 'aarav@university.edu' }
    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId,
      adminRole: 'academic_reviewer',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
  })

  it('tracks multi-version submissions, preserves original previews, syncs admin reviews, and enforces isolation', async () => {
    // Create profile
    await studentProfilePut(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PUT',
        body: JSON.stringify({
          country: 'India',
          state: 'Maharashtra',
          fullName: 'Aarav Patel',
          enrollmentNumber: '2026ME001',
          universityName: 'IIT Bombay',
          degree: 'B.Tech',
          department: 'Mechanical',
          admissionYear: 2024,
          expectedGraduationYear: 2028,
          academicYear: '2026-2027',
          currentSemester: 'Semester 5',
          onboardingCompleted: true,
        }),
      }),
    )

    // 1-3. Upload photo, CV, and marksheet
    const photoFd = new FormData()
    photoFd.append('file', new File([VALID_PNG], 'photo.png', { type: 'image/png' }))
    expect((await studentPhotoPost({ formData: async () => photoFd, headers: new Headers() } as unknown as NextRequest)).status).toBe(201)

    const cvFd1 = new FormData()
    cvFd1.append('file', new File([VALID_PDF_V1], 'cv_v1.pdf', { type: 'application/pdf' }))
    expect((await studentCvPost({ formData: async () => cvFd1, headers: new Headers() } as unknown as NextRequest)).status).toBe(201)

    const certFd1 = new FormData()
    certFd1.append('docType', 'marksheet_10th')
    certFd1.append('file', new File([VALID_PDF_V1], '10th_v1.pdf', { type: 'application/pdf' }))
    const certRes1 = await studentDocsPost({ formData: async () => certFd1, headers: new Headers() } as unknown as NextRequest)
    expect(certRes1.status).toBe(201)
    const certDocId = (await certRes1.json()).document.id as string

    // 4. Submit v1
    const sub1Res = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'submit_for_verification' }),
      }),
    )
    expect(sub1Res.status).toBe(200)

    // 5-6. Student sees all files and can preview/download each via signed URL
    const hist1Res = await verificationHistoryGet()
    expect(hist1Res.status).toBe(200)
    const hist1 = await hist1Res.json()
    expect(hist1.overview.overallStatus).toBe('pending')
    expect(hist1.overview.totalSubmissions).toBe(1)
    expect(hist1.currentDocuments).toHaveLength(3)
    expect(hist1.submissions).toHaveLength(1)
    const v1Sub = hist1.submissions[0]
    expect(v1Sub.submissionId).toMatch(/^SUB-V1-/)
    expect(v1Sub.documents).toHaveLength(3)

    for (const d of v1Sub.documents) {
      const pRes = await signedDocGet(new NextRequest(`http://localhost${d.signedPreviewUrl}`))
      expect(pRes.status).toBe(200)
      const dlRes = await signedDocGet(new NextRequest(`http://localhost${d.signedDownloadUrl}`))
      expect(dlRes.status).toBe(200)
    }

    // 7-8. Admin marks under review & requests corrections on CV
    const adminQueue = await (await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification'))).json()
    const profileId = adminQueue.profiles[0]._id as string

    await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({ profileId, action: 'mark_under_review' }),
      }),
    )
    await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({
          profileId,
          action: 'request_changes',
          reason: 'CV needs updated semester grades.',
          correctionItems: [
            {
              field: 'resume',
              label: 'Resume / CV',
              reason: 'Missing Sem 4 GPA',
              instruction: 'Upload updated CV PDF',
            },
          ],
        }),
      }),
    )

    // 9-10. Student uploads corrected CV & replacement marksheet, then resubmits (v2)
    const cvFd2 = new FormData()
    cvFd2.append('file', new File([VALID_PDF_V2], 'cv_v2.pdf', { type: 'application/pdf' }))
    await studentCvPost({ formData: async () => cvFd2, headers: new Headers() } as unknown as NextRequest)

    const certFd2 = new FormData()
    certFd2.append('docType', 'marksheet_10th')
    certFd2.append('replaceId', certDocId)
    certFd2.append('file', new File([VALID_PDF_V2], '10th_v2.pdf', { type: 'application/pdf' }))
    await studentDocsPost({ formData: async () => certFd2, headers: new Headers() } as unknown as NextRequest)

    const sub2Res = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'resubmit' }),
      }),
    )
    expect(sub2Res.status).toBe(200)

    // Student sees both v1 and v2 submissions, AND v1 original files remain downloadable!
    const hist2 = await (await verificationHistoryGet()).json()
    expect(hist2.overview.totalSubmissions).toBe(2)
    expect(hist2.submissions).toHaveLength(2)
    const oldV1Record = hist2.submissions.find((s: { submissionVersion: number }) => s.submissionVersion === 1)
    const newV2Record = hist2.submissions.find((s: { submissionVersion: number }) => s.submissionVersion === 2)
    expect(oldV1Record.currentStatus).toBe('changes_requested')
    expect(newV2Record.currentStatus).toBe('resubmitted')
    const oldV1Cv = oldV1Record.documents.find((d: { docKey: string }) => d.docKey === 'resume')
    expect(oldV1Cv.originalFilename).toBe('cv_v1.pdf')
    const oldV1Download = await signedDocGet(new NextRequest(`http://localhost${oldV1Cv.signedDownloadUrl}`))
    expect(oldV1Download.status).toBe(200)

    // Version history on current CV & marksheet preserves original version
    const currentCv = hist2.currentDocuments.find((d: { docKey: string }) => d.docKey === 'resume')
    expect(currentCv.versionHistory).toHaveLength(1)

    // 11-12. Admin verifies v2 submission
    await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({
          profileId,
          action: 'update_checklist',
          profileInfoReviewed: true,
          academicDetailsReviewed: true,
        }),
      }),
    )
    const refreshedAdmin = await (await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification'))).json()
    for (const d of refreshedAdmin.profiles[0].documents) {
      await adminVerifyPatch(
        new NextRequest('http://localhost/api/admin/academic-verification', {
          method: 'PATCH',
          body: JSON.stringify({
            profileId,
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
    const approveRes = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({ profileId, action: 'approve', reason: 'All documents verified.' }),
      }),
    )
    expect(approveRes.status).toBe(200)

    const hist3 = await (await verificationHistoryGet()).json()
    expect(hist3.overview.overallStatus).toBe('verified')
    expect(hist3.overview.verifiedDocuments).toBe(3)
    expect(hist3.overview.latestReviewDate).toBeTruthy()
    expect(hist3.submissions[0].currentStatus).toBe('verified')

    // 13. Student B cannot access Student A's history or signed document URLs
    currentStudent = { userId: studentBId, lifeFlowId: 'LF-HISB02', email: 'other@university.edu' }
    const stuBHist = await (await verificationHistoryGet()).json()
    expect(stuBHist.overview.totalSubmissions).toBe(0)
    expect(stuBHist.submissions).toHaveLength(0)

    const stuBAccess = await signedDocGet(new NextRequest(`http://localhost${oldV1Cv.signedPreviewUrl}`))
    expect(stuBAccess.status).toBe(403)
  })
})
