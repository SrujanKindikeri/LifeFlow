import crypto from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))

const mockEmailSend = vi.fn().mockResolvedValue({ ok: true, messageId: '<msg-outbound-1@lifeflow.app>' })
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
import { POST as studentPhotoPost, GET as studentPhotoGet } from '@/app/api/academic/profile/photo/route'
import { POST as studentCvPost, GET as studentCvGet } from '@/app/api/academic/profile/cv/route'
import { POST as studentDocsPost, GET as studentDocsGet } from '@/app/api/academic/profile/documents/route'
import { GET as studentMessagesGet, POST as studentMessagesPost } from '@/app/api/academic/profile/messages/route'
import { GET as adminVerifyGet, PATCH as adminVerifyPatch } from '@/app/api/admin/academic-verification/route'
import { GET as adminMessagesGet, POST as adminMessagesPost } from '@/app/api/admin/academic-verification/[profileId]/messages/route'
import { GET as signedDocGet } from '@/app/api/academic/documents/signed/route'
import { POST as inboundWebhookPost } from '@/app/api/webhooks/academic-verification/inbound/route'
import { createEmailReplyToken } from '@/lib/academic/verification-messages'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicVerificationMessage from '@/models/AcademicVerificationMessage'
import AdminUser from '@/models/AdminUser'
import AuditLog from '@/models/AuditLog'
import Notification from '@/models/Notification'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'
import User from '@/models/User'
import VaultAccessLog from '@/models/VaultAccessLog'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

// Valid minimal PNG (8-byte magic + IHDR)
const VALID_PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('0000000dIHDRtest-png-data', 'utf8'),
])
const VALID_PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n', 'utf8')

let mongod: MongoMemoryServer

function signWebhook(body: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(body, 'utf8').digest('hex')
}

describe('Academic Verification Complete Workflow & Security', () => {
  let studentAId: string
  let studentBId: string
  let adminId: string
  let supportId: string

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
    process.env.SESSION_SECRET = 'test-session-secret-that-is-over-32-characters-long!'
    process.env.ADMIN_SESSION_SECRET = 'test-admin-session-secret-that-is-over-32-chars!'
    process.env.VAULT_MASTER_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    process.env.ACADEMIC_INBOUND_WEBHOOK_SECRET = 'test-inbound-webhook-secret-32chars!'
    process.env.ACADEMIC_REPLY_TOKEN_SECRET = 'test-reply-token-secret-32chars!'
    process.env.DOCUMENT_LINK_SECRET = 'test-document-link-secret-32chars!'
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
      AcademicVerificationMessage.deleteMany({}),
      VaultDocument.deleteMany({}),
      VaultFolder.deleteMany({}),
      VaultAccessLog.deleteMany({}),
      Notification.deleteMany({}),
      RoleDefinition.deleteMany({}),
      AuditLog.collection.deleteMany({}),
    ])
    await ensureDefaultRolesSeeded()

    const [stuA, stuB, admin, support] = await Promise.all([
      User.create({
        name: 'Student A',
        email: 'student.a@university.edu',
        passwordHash: 'hash',
        publicId: 'LF-STUA01',
        emailVerified: true,
        accountStatus: 'active',
      }),
      User.create({
        name: 'Student B',
        email: 'student.b@university.edu',
        passwordHash: 'hash',
        publicId: 'LF-STUB02',
        emailVerified: true,
        accountStatus: 'active',
      }),
      AdminUser.create({
        name: 'Admin Reviewer',
        email: 'admin@lifeflow.app',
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

    studentAId = String(stuA._id)
    studentBId = String(stuB._id)
    adminId = String(admin._id)
    supportId = String(support._id)

    currentStudent = { userId: studentAId, lifeFlowId: 'LF-STUA01', email: 'student.a@university.edu' }
    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId,
      adminRole: 'academic_reviewer',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
  })

  it('executes full end-to-end verification, two-way email/webhook, isolation, and audit logging', async () => {
    // 1. Student A creates profile, uploads profile photo, CV, and supporting doc
    const putRes = await studentProfilePut(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PUT',
        body: JSON.stringify({
          country: 'India',
          state: 'Karnataka',
          fullName: 'Student A',
          enrollmentNumber: 'ENG2026001',
          universityName: 'IISc Bangalore',
          degree: 'B.Tech',
          department: 'Computer Science',
          admissionYear: 2024,
          expectedGraduationYear: 2028,
          academicYear: '2026-2027',
          currentSemester: 'Semester 5',
          onboardingCompleted: true,
        }),
      }),
    )
    expect(putRes.status).toBe(200)

    const photoFd = new FormData()
    photoFd.append('file', new File([VALID_PNG], 'avatar.png', { type: 'image/png' }))
    const photoRes = await studentPhotoPost({
      formData: async () => photoFd,
      headers: new Headers(),
    } as unknown as NextRequest)
    expect(photoRes.status).toBe(201)
    const photoJson = await photoRes.json()
    expect(photoJson.profilePhotoDocId).toBeTruthy()

    // Student A can preview their uploaded photo before submission
    const photoPreview = await studentPhotoGet(new NextRequest('http://localhost/api/academic/profile/photo?preview=1'))
    expect(photoPreview.status).toBe(200)
    expect(photoPreview.headers.get('content-type')).toBe('image/png')

    const cvFd = new FormData()
    cvFd.append('file', new File([VALID_PDF], 'resume.pdf', { type: 'application/pdf' }))
    const cvRes = await studentCvPost({
      formData: async () => cvFd,
      headers: new Headers(),
    } as unknown as NextRequest)
    expect(cvRes.status).toBe(201)
    const cvPreview = await studentCvGet(new NextRequest('http://localhost/api/academic/profile/cv?preview=1'))
    expect(cvPreview.status).toBe(200)

    // Upload marksheet & replace it to verify audit/version history
    const docFd1 = new FormData()
    docFd1.append('docType', 'marksheet_10th')
    docFd1.append('file', new File([VALID_PDF], 'marksheet_v1.pdf', { type: 'application/pdf' }))
    const docRes1 = await studentDocsPost({
      formData: async () => docFd1,
      headers: new Headers(),
    } as unknown as NextRequest)
    expect(docRes1.status).toBe(201)
    const doc1Json = await docRes1.json()
    const supId = doc1Json.document.id as string

    const docFd2 = new FormData()
    docFd2.append('docType', 'marksheet_10th')
    docFd2.append('replaceId', supId)
    docFd2.append('file', new File([VALID_PDF], 'marksheet_v2.pdf', { type: 'application/pdf' }))
    const docRes2 = await studentDocsPost({
      formData: async () => docFd2,
      headers: new Headers(),
    } as unknown as NextRequest)
    expect(docRes2.status).toBe(201)
    const doc2Json = await docRes2.json()
    expect(doc2Json.document.version).toBe(2)
    expect(doc2Json.document.versionHistory).toHaveLength(1)

    // Submit for verification
    const submitRes = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'submit_for_verification' }),
      }),
    )
    expect(submitRes.status).toBe(200)

    // 2. Admin sees Student A's photo, CV, and marksheet with signed URLs
    const adminQueueRes = await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification'))
    expect(adminQueueRes.status).toBe(200)
    const adminQueue = await adminQueueRes.json()
    expect(adminQueue.profiles).toHaveLength(1)
    const row = adminQueue.profiles[0]
    const profileId = row._id as string
    expect(row.email).toBe('student.a@university.edu')
    const photoEntry = row.documents.find((d: { docType: string }) => d.docType === 'profile_photo')
    const cvEntry = row.documents.find((d: { docType: string }) => d.docType === 'resume')
    expect(photoEntry).toBeTruthy()
    expect(cvEntry).toBeTruthy()

    // Admin previews via signed time-limited URL
    const signedRes = await signedDocGet(new NextRequest(`http://localhost${photoEntry.signedPreviewUrl}`))
    expect(signedRes.status).toBe(200)
    expect(signedRes.headers.get('content-type')).toBe('image/png')

    // 3. Student B cannot access Student A's documents or signed URLs
    currentStudent = { userId: studentBId, lifeFlowId: 'LF-STUB02', email: 'student.b@university.edu' }
    expect((await studentPhotoGet(new NextRequest('http://localhost/api/academic/profile/photo?preview=1'))).status).toBe(200)
    const stuBPhotoJson = await (await studentPhotoGet(new NextRequest('http://localhost/api/academic/profile/photo'))).json()
    expect(stuBPhotoJson.photo).toBeNull()
    expect((await studentDocsGet(new NextRequest(`http://localhost/api/academic/profile/documents?docId=${doc2Json.document.vaultDocumentId}`))).status).toBe(404)
    // Student B cannot use Admin's signed URL (admin session check fails if not admin, or viewerId mismatch)
    currentAdminSession = {}
    expect((await signedDocGet(new NextRequest(`http://localhost${photoEntry.signedPreviewUrl}`))).status).toBe(401)

    // Restore Admin session
    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId,
      adminRole: 'academic_reviewer',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }

    // 4. Admin requests additional documents & sends email
    const reqChangesRes = await adminVerifyPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        body: JSON.stringify({
          profileId,
          action: 'request_changes',
          correctionItems: [
            {
              field: 'resume',
              label: 'Resume / CV',
              reason: 'Missing GPA details',
              instruction: 'Please reply with updated CV or upload below.',
            },
          ],
        }),
      }),
    )
    expect(reqChangesRes.status).toBe(200)
    expect(mockEmailSend).toHaveBeenCalled()

    // 5. Student A receives notification & sees outbound message
    currentStudent = { userId: studentAId, lifeFlowId: 'LF-STUA01', email: 'student.a@university.edu' }
    const notifs = await Notification.find({ userId: studentAId }).lean()
    expect(notifs.length).toBeGreaterThanOrEqual(1)
    const stuMsgs = await (await studentMessagesGet()).json()
    expect(stuMsgs.messages.length).toBeGreaterThanOrEqual(1)

    // 6. Student replies with attachment via secure inbound email webhook
    const replyToken = createEmailReplyToken({ userId: studentAId, profileId })
    const inboundPayload = JSON.stringify({
      eventId: 'evt-inbound-001',
      from: 'Student A <student.a@university.edu>',
      to: [`verify+${replyToken}@inbound.lifeflow.app`],
      subject: 'Re: Action Required: Corrections Needed',
      text: 'Attached is my updated academic certificate.',
      attachments: [
        {
          filename: 'updated_cert.pdf',
          mimeType: 'application/pdf',
          content: VALID_PDF.toString('base64'),
        },
      ],
    })

    // Invalid signature rejected
    const badSigRes = await inboundWebhookPost(
      new NextRequest('http://localhost/api/webhooks/academic-verification/inbound', {
        method: 'POST',
        headers: { 'x-lifeflow-signature': 'sha256=deadbeef' },
        body: inboundPayload,
      }),
    )
    expect(badSigRes.status).toBe(403)

    // Sender email mismatch rejected even with valid signature and token
    const spoofedSenderPayload = JSON.stringify({
      eventId: 'evt-inbound-spoof',
      from: 'attacker@evil.com',
      to: [`verify+${replyToken}@inbound.lifeflow.app`],
      text: 'Spoofed reply',
    })
    const spoofRes = await inboundWebhookPost(
      new NextRequest('http://localhost/api/webhooks/academic-verification/inbound', {
        method: 'POST',
        headers: { 'x-lifeflow-signature': signWebhook(spoofedSenderPayload, process.env.ACADEMIC_INBOUND_WEBHOOK_SECRET!) },
        body: spoofedSenderPayload,
      }),
    )
    expect(spoofRes.status).toBe(403)

    // Valid inbound webhook succeeds
    const goodWebhookRes = await inboundWebhookPost(
      new NextRequest('http://localhost/api/webhooks/academic-verification/inbound', {
        method: 'POST',
        headers: { 'x-lifeflow-signature': signWebhook(inboundPayload, process.env.ACADEMIC_INBOUND_WEBHOOK_SECRET!) },
        body: inboundPayload,
      }),
    )
    expect(goodWebhookRes.status).toBe(200)
    const goodWebhookJson = await goodWebhookRes.json()
    expect(goodWebhookJson.storedAttachments).toBe(1)

    // Retried webhook with same eventId is deduplicated
    const retryRes = await inboundWebhookPost(
      new NextRequest('http://localhost/api/webhooks/academic-verification/inbound', {
        method: 'POST',
        headers: { 'x-lifeflow-signature': signWebhook(inboundPayload, process.env.ACADEMIC_INBOUND_WEBHOOK_SECRET!) },
        body: inboundPayload,
      }),
    )
    expect(retryRes.status).toBe(200)
    expect((await retryRes.json()).deduplicated).toBe(true)

    // Student also tests in-app reply
    const inAppFd = new FormData()
    inAppFd.append('bodyText', 'Also uploaded via in-app channel.')
    inAppFd.append('files', new File([VALID_PNG], 'extra_proof.png', { type: 'image/png' }))
    const inAppRes = await studentMessagesPost({
      formData: async () => inAppFd,
      headers: new Headers({ 'content-type': 'multipart/form-data' }),
    } as unknown as NextRequest)
    expect(inAppRes.status).toBe(201)

    // 7. Admin sees both replies and attachments
    const adminMsgsRes = await adminMessagesGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profileId}/messages`),
      { params: Promise.resolve({ profileId }) },
    )
    expect(adminMsgsRes.status).toBe(200)
    const adminMsgsJson = await adminMsgsRes.json()
    const inboundMsgs = adminMsgsJson.messages.filter((m: { direction: string }) => m.direction === 'inbound')
    expect(inboundMsgs).toHaveLength(2)
    expect(inboundMsgs[0].attachments).toHaveLength(1)

    // Admin can also send a direct email message
    const adminSendRes = await adminMessagesPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profileId}/messages`, {
        method: 'POST',
        body: JSON.stringify({ subject: 'Received', message: 'Thanks, reviewing now.' }),
      }),
      { params: Promise.resolve({ profileId }) },
    )
    expect(adminSendRes.status).toBe(201)

    // 8. Unauthorized support user cannot approve
    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId: supportId,
      adminRole: 'support',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
    expect(
      (
        await adminVerifyPatch(
          new NextRequest('http://localhost/api/admin/academic-verification', {
            method: 'PATCH',
            body: JSON.stringify({ profileId, action: 'approve' }),
          }),
        )
      ).status,
    ).toBe(403)

    // Restore reviewer, student replaces CV & resubmits, admin verifies
    currentAdminSession = {
      isAdminLoggedIn: true,
      adminId,
      adminRole: 'academic_reviewer',
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
      sessionVersion: 1,
    }
    const cvFd2 = new FormData()
    cvFd2.append('file', new File([VALID_PDF], 'resume_v2.pdf', { type: 'application/pdf' }))
    await studentCvPost({ formData: async () => cvFd2, headers: new Headers() } as unknown as NextRequest)

    const resubmitRes = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'resubmit' }),
      }),
    )
    expect(resubmitRes.status).toBe(200)
    expect((await resubmitRes.json()).profile.verificationStatus).toBe('resubmitted')

    // Complete checklist & review docs, then approve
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
    const refreshedQueue = await (await adminVerifyGet(new NextRequest('http://localhost/api/admin/academic-verification'))).json()
    for (const d of refreshedQueue.profiles[0].documents) {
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
    expect((await approveRes.json()).verificationStatus).toBe('verified')

    // 9. Student A sees Verified status & documents; Student B still isolated
    const stuAProfile = await (await studentProfileGet()).json()
    expect(stuAProfile.profile.verificationStatus).toBe('verified')
    expect(stuAProfile.profile.profilePhotoDocId).toBeTruthy()
    expect(stuAProfile.profile.cvVaultDocId).toBeTruthy()

    currentStudent = { userId: studentBId, lifeFlowId: 'LF-STUB02', email: 'student.b@university.edu' }
    const stuBMessages = await (await studentMessagesGet()).json()
    expect(stuBMessages.messages).toHaveLength(0)

    // Audit trail recorded
    const audits = await AuditLog.find({ action: { $in: ['academic_document_viewed', 'academic_inbound_email_received', 'academic_profile_verified'] } }).lean()
    expect(audits.length).toBeGreaterThanOrEqual(2)
  })
})
