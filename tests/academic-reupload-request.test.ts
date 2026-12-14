import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
const mockRequireAdmin = vi.fn()
const mockRequirePermission = vi.fn()
const mockWriteAuditLog = vi.fn()
const mockSendEmail = vi.fn()

vi.mock('@/lib/db', () => ({
  default: async () => undefined,
  connectDB: async () => undefined,
}))

vi.mock('@/lib/session', () => ({
  requireAuth: () => mockRequireAuth(),
}))

vi.mock('@/lib/admin-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin-auth')>()
  return {
    ...actual,
    requireAdmin: (opts?: unknown) => mockRequireAdmin(opts),
    requirePermission: (mod: string, act: string, opts?: unknown) => mockRequirePermission(mod, act, opts),
    writeAuditLog: (...args: unknown[]) => mockWriteAuditLog(...args),
  }
})

vi.mock('@/lib/notifications', () => ({
  getNotificationService: async () => ({
    send: (...args: unknown[]) => mockSendEmail(...args),
  }),
}))

import { POST as requestReuploadPost } from '@/app/api/admin/academic-verification/[profileId]/request-reupload/route'
import { POST as resendEmailPost } from '@/app/api/admin/academic-verification/[profileId]/email-delivery/[deliveryId]/resend/route'
import { PATCH as studentProfilePatch } from '@/app/api/academic/profile/route'
import AcademicEmailDelivery from '@/models/AcademicEmailDelivery'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import Notification from '@/models/Notification'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'

let mongod: MongoMemoryServer

async function createMockVaultDoc(userId: mongoose.Types.ObjectId, lifeFlowId: string, filename: string, mimeType: string) {
  return VaultDocument.create({
    userId,
    lifeFlowId,
    title: filename,
    originalFilename: filename,
    extension: filename.split('.').pop() || 'pdf',
    mimeType,
    sizeBytes: 1024,
    encryptedSizeBytes: 1056,
    checksumSha256: 'abc123',
    storageKey: `key-${new mongoose.Types.ObjectId().toString()}`,
    storageProvider: 'local',
    wrappedDek: 'wrapped-dek',
  })
}

describe('Academic Verification – Request Full Document Re-upload', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  })

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    mockRequirePermission.mockResolvedValue({ adminId: 'adm-1', name: 'Verifier Admin', role: 'admin' })
    mockRequireAdmin.mockResolvedValue({ adminId: 'adm-1', name: 'Verifier Admin', role: 'admin' })
    mockSendEmail.mockResolvedValue({ ok: true, messageId: 'msg-123' })

    await Promise.all([
      User.deleteMany({}),
      AcademicProfile.deleteMany({}),
      AcademicSubmissionRecord.deleteMany({}),
      AcademicEmailDelivery.deleteMany({}),
      Notification.deleteMany({}),
      VaultDocument.deleteMany({}),
    ])
  })

  async function seedSubmittedStudent() {
    const user = await User.create({
      name: 'Kabir Verma',
      email: 'kabir@example.edu',
      passwordHash: 'hash',
      publicId: 'LF-KABIR01',
      emailVerified: true,
    })
    const [photoDoc, cvDoc, idDoc, msDoc] = await Promise.all([
      createMockVaultDoc(user._id, 'LF-KABIR01', 'photo.jpg', 'image/jpeg'),
      createMockVaultDoc(user._id, 'LF-KABIR01', 'cv-v1.pdf', 'application/pdf'),
      createMockVaultDoc(user._id, 'LF-KABIR01', 'id-front.png', 'image/png'),
      createMockVaultDoc(user._id, 'LF-KABIR01', 'sem4-marksheet.pdf', 'application/pdf'),
    ])

    const profile = await AcademicProfile.create({
      userId: user._id,
      lifeFlowId: 'LF-KABIR01',
      fullName: 'Kabir Verma',
      enrollmentNumber: 'ENR555',
      universityName: 'Delhi Tech',
      degree: 'B.Tech',
      department: 'CSE',
      branch: 'CSE',
      academicYear: '2026-2027',
      currentSemester: 6,
      admissionYear: 2023,
      expectedGraduationYear: 2027,
      country: 'India',
      state: 'Delhi',
      onboardingCompleted: true,
      verificationStatus: 'pending',
      submissionVersion: 1,
      profilePhotoDocId: photoDoc._id,
      cvVaultDocId: cvDoc._id,
      idCardFrontDocId: idDoc._id,
      supportingDocuments: [
        {
          id: 'ms-1',
          docType: 'marksheet',
          label: 'Sem 4 Marksheet',
          vaultDocumentId: msDoc._id,
          originalFilename: 'sem4-marksheet.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1024,
          uploadedAt: new Date(),
        },
      ],
    })
    return { user, profile, photoDoc, cvDoc, idDoc, msDoc }
  }

  it('requests full document re-upload, preserves old versions, sends email idempotently, and supports student resubmission v2', async () => {
    const { user, profile, photoDoc, cvDoc } = await seedSubmittedStudent()

    const idemKey = 'reupload-full-1'
    const res = await requestReuploadPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/request-reupload`, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'full',
          reason: 'All scans were blurry and cropped.',
          idempotencyKey: idemKey,
        }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.ok).toBe(true)
    expect(data.verificationStatus).toBe('changes_requested')
    expect(data.emailDelivery.status).toBe('sent')

    // Verify email template & no attachments
    expect(mockSendEmail).toHaveBeenCalledTimes(1)
    const sentMail = mockSendEmail.mock.calls[0][0] as { to: string; subject: string; text: string }
    expect(sentMail.to).toBe('kabir@example.edu')
    expect(sentMail.subject).toBe('Action Required – Re-upload Your Academic Documents')
    expect(sentMail.text).toContain('Hello Kabir Verma')
    expect(sentMail.text).toContain('All scans were blurry and cropped.')
    expect(sentMail.text).toContain('/app/academic?tab=profile#academic-verification')

    // Verify in-app notification created
    expect(await Notification.countDocuments({ userId: user._id })).toBe(1)

    // Verify active doc pointers cleared, while VaultDocuments & versionHistory remain preserved
    const updatedProfile = await AcademicProfile.findById(profile._id).lean()
    expect(updatedProfile?.profilePhotoDocId).toBeNull()
    expect(updatedProfile?.cvVaultDocId).toBeNull()
    expect(updatedProfile?.idCardFrontDocId).toBeNull()
    expect(updatedProfile?.supportingDocuments).toHaveLength(0)
    expect(updatedProfile?.profilePhotoVersionHistory?.map((v) => String(v.vaultDocumentId))).toContain(String(photoDoc._id))
    expect(updatedProfile?.cvVersionHistory?.map((v) => String(v.vaultDocumentId))).toContain(String(cvDoc._id))
    expect(await VaultDocument.countDocuments({ userId: user._id })).toBe(4)

    // Duplicate click with same idempotencyKey does NOT send a second email
    await requestReuploadPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/request-reupload`, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'full',
          reason: 'All scans were blurry and cropped.',
          idempotencyKey: idemKey,
        }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(mockSendEmail).toHaveBeenCalledTimes(1)

    // Student cannot resubmit while requested documents are missing
    mockRequireAuth.mockResolvedValue({ userId: String(user._id), lifeFlowId: 'LF-KABIR01', email: user.email })
    const blockedResub = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'submit_for_verification' }),
      }),
    )
    expect(blockedResub.status).toBe(400)

    // Student uploads replacement documents and resubmits -> creates v2 submission
    const [newPhoto, newCv, newId] = await Promise.all([
      createMockVaultDoc(user._id, 'LF-KABIR01', 'photo-v2.jpg', 'image/jpeg'),
      createMockVaultDoc(user._id, 'LF-KABIR01', 'cv-v2.pdf', 'application/pdf'),
      createMockVaultDoc(user._id, 'LF-KABIR01', 'id-v2.png', 'image/png'),
    ])
    await AcademicProfile.updateOne(
      { _id: profile._id },
      {
        $set: {
          profilePhotoDocId: newPhoto._id,
          cvVaultDocId: newCv._id,
          idCardFrontDocId: newId._id,
        },
      },
    )

    const resubRes = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'submit_for_verification' }),
      }),
    )
    expect(resubRes.status).toBe(200)
    const afterResub = await AcademicProfile.findById(profile._id).lean()
    expect(afterResub?.verificationStatus).toBe('resubmitted')
    expect(afterResub?.submissionVersion).toBe(2)
    expect(afterResub?.reuploadRequest?.fulfilledAt).toBeTruthy()
    expect(await AcademicSubmissionRecord.countDocuments({ profileId: profile._id })).toBeGreaterThanOrEqual(1)
  })

  it('supports selective document replacement and email failure + resend recovery, and blocks unauthorized access', async () => {
    const { profile, photoDoc, cvDoc } = await seedSubmittedStudent()

    // Unauthorized request rejected
    mockRequirePermission.mockRejectedValueOnce(new Error('AdminUnauthorized'))
    const unauthRes = await requestReuploadPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/request-reupload`, {
        method: 'POST',
        body: JSON.stringify({ mode: 'selected', selectedDocKeys: ['resume'], reason: 'Outdated CV' }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(unauthRes.status).toBe(401)

    // Selective re-upload with transient email failure
    mockSendEmail.mockResolvedValueOnce({ ok: false, error: 'SMTP timeout', errorCategory: 'transient' })
    const selRes = await requestReuploadPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/request-reupload`, {
        method: 'POST',
        body: JSON.stringify({
          mode: 'selected',
          selectedDocKeys: ['resume'],
          reason: 'Please upload your updated CV.',
        }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(selRes.status).toBe(200)
    const selData = await selRes.json()
    expect(selData.emailDelivery.ok).toBe(false)
    expect(selData.emailDelivery.status).toBe('retrying')

    // Only CV cleared; Photo remains intact
    const reloaded = await AcademicProfile.findById(profile._id).lean()
    expect(String(reloaded?.profilePhotoDocId)).toBe(String(photoDoc._id))
    expect(reloaded?.cvVaultDocId).toBeNull()
    expect(reloaded?.cvVersionHistory?.map((v) => String(v.vaultDocumentId))).toContain(String(cvDoc._id))

    // Admin resends failed email -> succeeds
    mockSendEmail.mockResolvedValueOnce({ ok: true, messageId: 'msg-retry-ok' })
    const resendRes = await resendEmailPost(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/${profile._id}/email-delivery/${selData.emailDelivery.deliveryId}/resend`,
        { method: 'POST' },
      ),
      { params: Promise.resolve({ profileId: String(profile._id), deliveryId: selData.emailDelivery.deliveryId }) },
    )
    expect(resendRes.status).toBe(200)
    const resendData = await resendRes.json()
    expect(resendData.ok).toBe(true)
    expect(resendData.status).toBe('sent')
  })
})
