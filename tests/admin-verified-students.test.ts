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
import { GET as adminStudentsGet } from '@/app/api/admin/academic-verification/students/route'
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
  Buffer.from('0000000dIHDRadmin-verified-png', 'utf8'),
])
const VALID_PDF_V1 = Buffer.from('%PDF-1.4\n%v1\n%%EOF\n', 'utf8')
const VALID_PDF_V2 = Buffer.from('%PDF-1.4\n%v2\n%%EOF\n', 'utf8')

let mongod: MongoMemoryServer

describe('Admin Command Center: Verified Students & Complete History', () => {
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
        name: 'Meera Nair',
        email: 'meera.verified@university.edu',
        passwordHash: 'hash',
        publicId: 'LF-VER001',
        emailVerified: true,
        accountStatus: 'active',
      }),
      User.create({
        name: 'Other Student',
        email: 'other.student@university.edu',
        passwordHash: 'hash',
        publicId: 'LF-VER002',
        emailVerified: true,
        accountStatus: 'active',
      }),
      AdminUser.create({
        name: 'Dr. Kavita Rao',
        email: 'kavita@lifeflow.app',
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

    currentStudent = { userId: studentAId, lifeFlowId: 'LF-VER001', email: 'meera.verified@university.edu' }
    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId,
      adminRole: 'academic_reviewer',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
  })

  it('keeps verified students visible in All Students, searchable by email/name/ID, with all versions & submissions', async () => {
    // 1. Create profile, upload photo, CV v1, marksheet, and submit
    await studentProfilePut(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PUT',
        body: JSON.stringify({
          country: 'India',
          state: 'Kerala',
          fullName: 'Meera Nair',
          enrollmentNumber: '2026CS099',
          universityName: 'NIT Calicut',
          degree: 'B.Tech',
          department: 'CSE',
          admissionYear: 2024,
          expectedGraduationYear: 2028,
          academicYear: '2026-2027',
          currentSemester: 'Semester 5',
          onboardingCompleted: true,
        }),
      }),
    )

    const photoFd = new FormData()
    photoFd.append('file', new File([VALID_PNG], 'meera.png', { type: 'image/png' }))
    await studentPhotoPost({ formData: async () => photoFd, headers: new Headers() } as unknown as NextRequest)

    const cvFd1 = new FormData()
    cvFd1.append('file', new File([VALID_PDF_V1], 'meera_cv_v1.pdf', { type: 'application/pdf' }))
    await studentCvPost({ formData: async () => cvFd1, headers: new Headers() } as unknown as NextRequest)

    const docFd = new FormData()
    docFd.append('docType', 'marksheet_10th')
    docFd.append('file', new File([VALID_PDF_V1], 'meera_10th.pdf', { type: 'application/pdf' }))
    await studentDocsPost({ formData: async () => docFd, headers: new Headers() } as unknown as NextRequest)

    await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'submit_for_verification' }),
      }),
    )

    const initialAdmin = await (await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification'))).json()
    const profileId = initialAdmin.profiles[0]._id as string

    // 2. Request changes, student replaces CV & resubmits (v2), then Admin verifies
    await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({
          profileId,
          action: 'request_changes',
          correctionItems: [
            { field: 'resume', label: 'Resume / CV', reason: 'Old CV', instruction: 'Upload v2 CV' },
          ],
        }),
      }),
    )

    const cvFd2 = new FormData()
    cvFd2.append('file', new File([VALID_PDF_V2], 'meera_cv_v2.pdf', { type: 'application/pdf' }))
    await studentCvPost({ formData: async () => cvFd2, headers: new Headers() } as unknown as NextRequest)

    await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'resubmit' }),
      }),
    )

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
    const v2Queue = await (await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification'))).json()
    for (const d of v2Queue.profiles[0].documents) {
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

    const verifyRes = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({ profileId, action: 'approve', reason: 'Verified all records.' }),
      }),
    )
    expect(verifyRes.status).toBe(200)

    // 4. Verified student STILL appears in All Students (both Command Center and /students endpoints)
    const allRes = await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification?status=all'))
    const allJson = await allRes.json()
    expect(allJson.counts.verifiedCount).toBe(1)
    expect(allJson.profiles).toHaveLength(1)
    expect(allJson.profiles[0].verificationStatus).toBe('verified')
    expect(allJson.profiles[0].reviewedByAdminName).toBe('Dr. Kavita Rao')

    const studentsRes = await adminStudentsGet(
      new NextRequest('http://localhost/api/admin/academic-verification/students?status=all&search=LF-VER001'),
    )
    expect((await studentsRes.json()).students).toHaveLength(1)

    // 5. Admin can search for verified student by email, name, and LifeFlow ID
    for (const query of ['meera.verified@university.edu', 'Meera Nair', 'LF-VER001']) {
      const searchRes = await adminVerifyGet(
        new NextRequest(`http://localhost/api/admin/academic-verification?status=all&q=${encodeURIComponent(query)}`),
      )
      const searchJson = await searchRes.json()
      expect(searchJson.profiles).toHaveLength(1)
      expect(searchJson.profiles[0].lifeFlowId).toBe('LF-VER001')
    }

    // 6-7. Admin sees every submission (v1 + v2) and both original & replacement CV versions
    const verifiedRecord = allJson.profiles[0]
    expect(verifiedRecord.submissions).toHaveLength(2)
    const cvDoc = verifiedRecord.documents.find((d: { docKey: string }) => d.docKey === 'resume')
    expect(cvDoc.versionHistory).toHaveLength(1)

    // Admin can inspect original v1 CV & current v2 CV via signed URLs
    const origCvRes = await signedDocGet(new NextRequest(`http://localhost${cvDoc.versionHistory[0].signedPreviewUrl}`))
    expect(origCvRes.status).toBe(200)
    const curCvRes = await signedDocGet(new NextRequest(`http://localhost${cvDoc.signedPreviewUrl}`))
    expect(curCvRes.status).toBe(200)

    // Reopening the record did NOT change status
    const recheck = await AcademicProfile.findById(profileId).lean()
    expect(recheck?.verificationStatus).toBe('verified')

    // 8-9. Student A sees verified status & history; Student B is blocked
    const stuAHist = await (await verificationHistoryGet()).json()
    expect(stuAHist.overview.overallStatus).toBe('verified')
    expect(stuAHist.submissions).toHaveLength(2)

    currentStudent = { userId: studentBId, lifeFlowId: 'LF-VER002', email: 'other.student@university.edu' }
    const stuACvUrl = stuAHist.submissions[0].documents[0].signedPreviewUrl as string
    expect((await signedDocGet(new NextRequest(`http://localhost${stuACvUrl}`))).status).toBe(403)
    const savedAdmin = currentAdminSession
    currentAdminSession = {}
    expect((await signedDocGet(new NextRequest(`http://localhost${cvDoc.signedPreviewUrl}`))).status).toBe(401)
    currentAdminSession = savedAdmin

    // 10. Separate authorized re-verification action requires reason and writes audit log
    const badReverify = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({ profileId, action: 'request_reverification', reason: '' }),
      }),
    )
    expect(badReverify.status).toBe(400)

    const goodReverify = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({
          profileId,
          action: 'request_reverification',
          reason: 'Annual semester credential audit.',
        }),
      }),
    )
    expect(goodReverify.status).toBe(200)
    expect((await goodReverify.json()).verificationStatus).toBe('under_review')
  })
})
