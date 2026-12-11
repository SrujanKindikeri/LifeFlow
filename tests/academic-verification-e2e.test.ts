import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))

const mockEmailSend = vi.fn().mockResolvedValue({ ok: true })
vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn(async () => ({
    send: mockEmailSend,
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

import { GET as studentProfileGet, PUT as studentProfilePut, PATCH as studentProfilePatch } from '@/app/api/academic/profile/route'
import { POST as studentDocsPost } from '@/app/api/academic/profile/documents/route'
import { GET as assignmentsGet } from '@/app/api/academic/assignments/route'
import { GET as gpaGet } from '@/app/api/academic/gpa/route'
import { GET as adminVerifyGet, PATCH as adminVerifyPatch } from '@/app/api/admin/academic-verification/route'
import AcademicCorrectionToken from '@/models/AcademicCorrectionToken'
import AcademicGrade from '@/models/AcademicGrade'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSemester from '@/models/AcademicSemester'
import AdminUser from '@/models/AdminUser'
import AuditLog from '@/models/AuditLog'
import CareerItem from '@/models/CareerItem'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

let mongod: MongoMemoryServer

describe('Complete Academic Profile Verification Workflow E2E', () => {
  let studentId: string
  let reviewerId: string
  let supportId: string
  let cvDocId: string

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
    process.env.SESSION_SECRET = 'test-session-secret-that-is-over-32-characters-long!'
    process.env.ADMIN_SESSION_SECRET = 'test-admin-session-secret-that-is-over-32-chars!'
    process.env.VAULT_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
  })

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    mockEmailSend.mockClear()
    vaultBlobs.clear()
    await Promise.all([
      User.deleteMany({}),
      AdminUser.deleteMany({}),
      AcademicProfile.deleteMany({}),
      AcademicSemester.deleteMany({}),
      AcademicGrade.deleteMany({}),
      CareerItem.deleteMany({}),
      VaultDocument.deleteMany({}),
      VaultFolder.deleteMany({}),
      AcademicCorrectionToken.deleteMany({}),
      Notification.deleteMany({}),
      NotificationLog.deleteMany({}),
      RoleDefinition.deleteMany({}),
      AuditLog.collection.deleteMany({}),
    ])
    await ensureDefaultRolesSeeded()

    const student = await User.create({
      name: 'Riya Sharma',
      email: 'riya@student.edu',
      passwordHash: 'hash',
      publicId: 'LF-STU001',
      emailVerified: true,
      accountStatus: 'active',
    })
    studentId = String(student._id)

    const cv = await VaultDocument.create({
      userId: student._id,
      lifeFlowId: 'LF-STU001',
      title: 'Riya CV',
      originalFilename: 'Riya_CV.pdf',
      mimeType: 'application/pdf',
      extension: 'pdf',
      sizeBytes: 1024,
      encryptedSizeBytes: 1056,
      storageKey: 'test/riya-cv.enc',
      storageProvider: 'local',
      checksumSha256: 'abc',
      wrappedDek: 'wrapped',
      deleted: false,
    })
    cvDocId = String(cv._id)

    const [reviewer, support] = await Promise.all([
      AdminUser.create({
        name: 'Dr. Mehta',
        email: 'reviewer@lifeflow.app',
        passwordHash: 'hash',
        role: 'academic_reviewer',
        status: 'active',
        isActive: true,
        sessionVersion: 1,
      }),
      AdminUser.create({
        name: 'Support Agent',
        email: 'support@lifeflow.app',
        passwordHash: 'hash',
        role: 'support',
        status: 'active',
        isActive: true,
        sessionVersion: 1,
      }),
    ])
    reviewerId = String(reviewer._id)
    supportId = String(support._id)

    currentStudent = { userId: studentId, lifeFlowId: 'LF-STU001', email: 'riya@student.edu' }
    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId: reviewerId,
      adminRole: 'academic_reviewer',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
  })

  it('runs the full student -> reviewer -> corrections -> resubmit -> verify -> access control lifecycle', async () => {
    // 1. Student creates Academic Profile
    const putRes = await studentProfilePut(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PUT',
        body: JSON.stringify({
          country: 'India',
          state: 'Delhi',
          fullName: 'Riya Sharma',
          enrollmentNumber: '2024CSE001',
          universityName: 'Delhi Technological University',
          degree: 'B.Tech',
          department: 'Computer Science',
          branch: 'CSE',
          admissionYear: 2024,
          expectedGraduationYear: 2028,
          academicYear: '2026-2027',
          currentSemester: 'Semester 5',
          onboardingCompleted: true,
        }),
      }),
    )
    expect(putRes.status).toBe(200)

    // 2. Submit without supporting doc fails validation
    const failSubmit = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'submit_for_verification' }),
      }),
    )
    expect(failSubmit.status).toBe(400)
    expect((await failSubmit.json()).missingFields).toContain('Supporting Document (Student ID Card or CV)')

    // Attach Resume, ID Front, ID Back, and upload 10th, 12th, and Semester marksheets
    const [idFront, idBack] = await Promise.all([
      VaultDocument.create({
        userId: studentId,
        lifeFlowId: 'LF-STU001',
        title: 'ID Front',
        originalFilename: 'id_front.png',
        mimeType: 'image/png',
        extension: 'png',
        sizeBytes: 512,
        encryptedSizeBytes: 544,
        storageKey: 'test/id-front.enc',
        storageProvider: 'local',
        checksumSha256: 'def',
        wrappedDek: 'wrapped',
        deleted: false,
      }),
      VaultDocument.create({
        userId: studentId,
        lifeFlowId: 'LF-STU001',
        title: 'ID Back',
        originalFilename: 'id_back.png',
        mimeType: 'image/png',
        extension: 'png',
        sizeBytes: 512,
        encryptedSizeBytes: 544,
        storageKey: 'test/id-back.enc',
        storageProvider: 'local',
        checksumSha256: 'ghi',
        wrappedDek: 'wrapped',
        deleted: false,
      }),
    ])
    await AcademicProfile.updateOne(
      { userId: studentId },
      { $set: { cvVaultDocId: cvDocId, idCardFrontDocId: idFront._id, idCardBackDocId: idBack._id } },
    )

    // Seed CareerItems & Grades to verify Complete Student Profile view
    const sem = await AcademicSemester.create({
      userId: studentId,
      lifeFlowId: 'LF-STU001',
      name: 'Semester 4',
      academicYear: '2025-2026',
      orderIndex: 4,
    })
    await Promise.all([
      AcademicGrade.create({
        userId: studentId,
        lifeFlowId: 'LF-STU001',
        semesterId: sem._id,
        subjectName: 'Operating Systems',
        credits: 4,
        gradePoints: 9,
        gradeLetter: 'A+',
        includeInGpa: true,
      }),
      CareerItem.create({ userId: studentId, lifeFlowId: 'LF-STU001', kind: 'skill', title: 'TypeScript' }),
      CareerItem.create({ userId: studentId, lifeFlowId: 'LF-STU001', kind: 'certification', title: 'AWS CCP' }),
    ])

    // Upload 10th, 12th, and Semester Marksheets via student documents endpoint
    for (const [docType, fname] of [
      ['marksheet_10th', '10th_marksheet.pdf'],
      ['marksheet_12th', '12th_marksheet.pdf'],
      ['marksheet_semester', 'sem4_marksheet.pdf'],
    ] as const) {
      const fd = new FormData()
      fd.append('docType', docType)
      fd.append('isMandatory', 'true')
      fd.append('file', new File([Buffer.from(`%PDF-1.4 ${fname}`)], fname, { type: 'application/pdf' }))
      const req = {
        formData: async () => fd,
        headers: new Headers(),
      } as unknown as NextRequest
      const upRes = await studentDocsPost(req)
      expect(upRes.status).toBe(201)
    }

    const submitRes = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'submit_for_verification' }),
      }),
    )
    expect(submitRes.status).toBe(200)
    const submitJson = await submitRes.json()
    expect(submitJson.profile.verificationStatus).toBe('pending_verification')
    expect(submitJson.profile.submissionVersion).toBe(1)

    // Duplicate submission blocked
    const dupSubmit = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'submit_for_verification' }),
      }),
    )
    expect(dupSubmit.status).toBe(409)

    // 3. Unverified student cannot bypass protected Academic APIs
    expect((await assignmentsGet(new NextRequest('http://localhost/api/academic/assignments'))).status).toBe(403)
    expect((await gpaGet(new NextRequest('http://localhost/api/academic/gpa'))).status).toBe(403)

    // 4. Support role without permission cannot access verification queue
    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId: supportId,
      adminRole: 'support',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
    expect((await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification'))).status).toBe(403)

    // 5. Academic Reviewer views queue and requests structured corrections
    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId: reviewerId,
      adminRole: 'academic_reviewer',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
    const queueRes = await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification'))
    expect(queueRes.status).toBe(200)
    const queueJson = await queueRes.json()
    expect(queueJson.counts.pendingCount).toBe(1)
    const adminRow = queueJson.profiles[0]
    const profileId = adminRow._id as string

    // Verify all 6 documents + complete profile fields are visible in one record
    expect(adminRow.email).toBe('riya@student.edu')
    expect(adminRow.cgpa).toBe(9)
    expect(adminRow.skills).toContain('TypeScript')
    expect(adminRow.certifications).toContain('AWS CCP')
    expect(adminRow.documents).toHaveLength(6)

    // Admin previews 10th marksheet -> decrypted PDF returned + AuditLog recorded
    const tenthDoc = adminRow.documents.find((d: { docType: string }) => d.docType === 'marksheet_10th')
    const previewRes = await adminVerifyGet(
      new NextRequest(`http://localhost/api/admin/academic-verification?previewDocId=${tenthDoc.vaultDocumentId}&profileId=${profileId}`),
    )
    expect(previewRes.status).toBe(200)
    expect(previewRes.headers.get('content-type')).toBe('application/pdf')
    const viewLogs = await AuditLog.find({ action: 'academic_document_viewed' }).lean()
    expect(viewLogs.length).toBeGreaterThanOrEqual(1)

    // Checklist gate blocks approval before documents & checklist are verified
    const blockedApprove = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({ profileId, action: 'approve' }),
      }),
    )
    expect(blockedApprove.status).toBe(400)
    expect((await blockedApprove.json()).error.code).toBe('CHECKLIST_INCOMPLETE')

    // Empty or meaningless (single dot) correction request rejected
    const emptyReqRes = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({ profileId, action: 'request_changes', correctionItems: [] }),
      }),
    )
    expect(emptyReqRes.status).toBe(400)

    const dotReqRes = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({
          profileId,
          action: 'request_changes',
          correctionItems: [{ field: 'enrollmentNumber', label: 'Enrollment', reason: '.', instruction: '..' }],
        }),
      }),
    )
    expect(dotReqRes.status).toBe(400)

    // Simulate temporary email delivery failure -> request is STILL preserved & logged as failed!
    mockEmailSend.mockResolvedValueOnce({ ok: false, error: 'SMTP timeout', errorCategory: 'timeout' })

    // Structured multi-item correction request (profile field + resume document)
    const changesRes = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({
          profileId,
          action: 'request_changes',
          internalAdminNotes: 'Private reviewer note: verify roll prefix',
          correctionItems: [
            {
              field: 'enrollmentNumber',
              label: 'Enrollment / Roll Number',
              reason: 'Missing university batch prefix',
              instruction: 'Enter full DTU roll number e.g. DTU/2K24/CO/001',
            },
            {
              field: 'resume',
              label: 'Document: Resume / CV',
              reason: 'Missing semester GPA section',
              instruction: 'Upload updated PDF CV including latest GPA',
            },
          ],
        }),
      }),
    )
    expect(changesRes.status).toBe(200)
    const changesJson = await changesRes.json()
    expect(changesJson.verificationStatus).toBe('changes_requested')
    expect(changesJson.emailDelivery.inAppSent).toBe(true)
    expect(changesJson.emailDelivery.emailSent).toBe(false)

    const failedLogs = await NotificationLog.find({ userId: studentId, status: 'failed' }).lean()
    expect(failedLogs.length).toBeGreaterThanOrEqual(1)
    const issuedTokens = await AcademicCorrectionToken.find({ profileId }).lean()
    expect(issuedTokens).toHaveLength(1)

    // Student sees correctionItems, NEVER sees internalAdminNotes
    const stuViewRes = await studentProfileGet()
    const stuViewJson = await stuViewRes.json()
    expect(stuViewJson.profile.correctionItems).toHaveLength(2)
    expect(stuViewJson.profile.internalAdminNotes).toBeUndefined()

    // Resubmit before replacing Resume -> rejected (400) with unaddressedItems
    await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'update_details', data: { enrollmentNumber: 'DTU/2K24/CO/001' } }),
      }),
    )
    const unaddressedResubmit = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'resubmit' }),
      }),
    )
    expect(unaddressedResubmit.status).toBe(400)
    expect((await unaddressedResubmit.json()).unaddressedItems.length).toBe(1)

    // 6. Student uploads replacement Resume version -> resubmits -> status becomes resubmitted v2
    const newCv = await VaultDocument.create({
      userId: studentId,
      lifeFlowId: 'LF-STU001',
      title: 'Riya CV v2',
      originalFilename: 'Riya_CV_v2.pdf',
      mimeType: 'application/pdf',
      extension: 'pdf',
      sizeBytes: 2048,
      encryptedSizeBytes: 2080,
      storageKey: 'test/riya-cv-v2.enc',
      storageProvider: 'local',
      checksumSha256: 'xyz',
      wrappedDek: 'wrapped',
      deleted: false,
    })
    await AcademicProfile.updateOne({ userId: studentId }, { $set: { cvVaultDocId: newCv._id } })

    const resubmitRes = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'resubmit' }),
      }),
    )
    expect(resubmitRes.status).toBe(200)
    const resubmitJson = await resubmitRes.json()
    expect(resubmitJson.profile.verificationStatus).toBe('resubmitted')
    expect(resubmitJson.profile.submissionVersion).toBe(2)

    // Admin sees old vs new values and resolved flags in queue
    const resubmittedQueue = await (await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification'))).json()
    expect(resubmittedQueue.profiles[0].lastCorrectionRequest.emailStatus).toBe('failed')
    expect(resubmittedQueue.profiles[0].lastCorrectionRequest.resubmittedAt).toBeTruthy()
    expect(resubmittedQueue.profiles[0].correctionItems.every((c: { resolved?: boolean }) => c.resolved)).toBe(true)

    // 7. Reviewer completes checklist, verifies all 6 documents, and approves -> verifiedVersion = 2!
    const chkRes = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({ profileId, action: 'update_checklist', profileInfoReviewed: true, academicDetailsReviewed: true }),
      }),
    )
    expect(chkRes.status).toBe(200)

    const refreshedQueue = await (await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification'))).json()
    for (const d of refreshedQueue.profiles[0].documents) {
      const revDocRes = await adminVerifyPatch(
        new NextRequest('http://localhost/api/admin/academic-verification', {
          method: 'PATCH',
          body: JSON.stringify({ profileId, action: 'review_document', docKey: d.docKey, status: 'verified' }),
        }),
      )
      expect(revDocRes.status).toBe(200)
    }

    const approveRes = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({ profileId, action: 'approve' }),
      }),
    )
    expect(approveRes.status).toBe(200)
    const approveJson = await approveRes.json()
    expect(approveJson.verificationStatus).toBe('verified')
    expect(approveJson.verifiedVersion).toBe(2)

    expect((await assignmentsGet(new NextRequest('http://localhost/api/academic/assignments'))).status).toBe(200)
    expect((await gpaGet(new NextRequest('http://localhost/api/academic/gpa'))).status).toBe(200)

    // 8. Harmless update keeps verified; sensitive update triggers re-verification
    await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'update_details', data: { attendanceTargetPercent: 80 } }),
      }),
    )
    expect((await assignmentsGet(new NextRequest('http://localhost/api/academic/assignments'))).status).toBe(200)

    await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'update_details', data: { enrollmentNumber: 'CHANGED-999' } }),
      }),
    )
    expect((await assignmentsGet(new NextRequest('http://localhost/api/academic/assignments'))).status).toBe(403)

    // Verify full history & audit logs recorded
    const finalProfile = await AcademicProfile.findById(profileId).lean()
    expect(finalProfile?.verificationHistory.length).toBeGreaterThanOrEqual(5)
    const audits = await AuditLog.find({ module: 'academic_verification' }).lean()
    expect(audits.length).toBeGreaterThanOrEqual(2)
  })
})
