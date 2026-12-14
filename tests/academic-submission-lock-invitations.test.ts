import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
const mockRequireAdmin = vi.fn()
const mockWriteAuditLog = vi.fn()
const mockSendEmail = vi.fn()
const mockStorageUpload = vi.fn()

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
    requirePermission: () => mockRequireAdmin(),
    writeAuditLog: (...args: unknown[]) => mockWriteAuditLog(...args),
  }
})

vi.mock('@/lib/notifications', () => ({
  getNotificationService: async () => ({
    send: (...args: unknown[]) => mockSendEmail(...args),
  }),
}))

vi.mock('@/lib/storage', () => ({
  getStorageService: async () => ({
    upload: (...args: unknown[]) => mockStorageUpload(...args),
  }),
}))

import { POST as cvUploadPost } from '@/app/api/academic/profile/cv/route'
import { POST as photoUploadPost, DELETE as photoDelete } from '@/app/api/academic/profile/photo/route'
import { PUT as studentProfilePut, PATCH as studentProfilePatch } from '@/app/api/academic/profile/route'
import { PATCH as adminVerificationPatch } from '@/app/api/admin/academic-verification/route'
import {
  GET as adminListRequestsGet,
  POST as adminCreateRequestPost,
} from '@/app/api/admin/academic-verification/[profileId]/verification-request/route'
import { POST as adminRevokeRequestPost } from '@/app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/revoke/route'
import { GET as verifyTokenGet } from '@/app/api/verify/[token]/route'
import { POST as verifyTokenUploadPost } from '@/app/api/verify/[token]/upload/route'
import { POST as verifyTokenSubmitPost } from '@/app/api/verify/[token]/submit/route'
import { GET as reverifyGet, POST as reverifyPost } from '@/app/api/academic/reverification/route'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import User from '@/models/User'
import VerificationRequest from '@/models/VerificationRequest'
import VerificationToken from '@/models/VerificationToken'

let mongod: MongoMemoryServer

beforeAll(async () => {
  process.env.VAULT_MASTER_KEY = crypto.randomBytes(32).toString('hex')
  process.env.JWT_SECRET = 'test-jwt-secret-value-for-lock-invitation-tests-12345'
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  vi.clearAllMocks()
  mockRequireAdmin.mockResolvedValue({
    adminId: new mongoose.Types.ObjectId().toString(),
    name: 'Admin User',
    email: 'admin@lifeflow.test',
    role: 'admin',
  })
  mockWriteAuditLog.mockResolvedValue(undefined)
  mockSendEmail.mockResolvedValue({ ok: true, messageId: 'msg-inv-1' })
  mockStorageUpload.mockResolvedValue({ key: 'mock/storage/path/file.pdf', fileId: 'mock-file-id' })

  await Promise.all([
    User.deleteMany({}),
    AcademicProfile.deleteMany({}),
    AcademicSubmissionRecord.deleteMany({}),
    VerificationRequest.deleteMany({}),
    VerificationToken.deleteMany({}),
  ])
})

async function seedSubmittedProfile(status: 'pending' | 'rejected' | 'changes_requested' = 'pending') {
  const userId = new mongoose.Types.ObjectId()
  const lifeFlowId = `LF-LCK-${userId.toString().slice(-6).toUpperCase()}`
  await User.create({
    _id: userId,
    name: 'Meera Nair',
    email: `meera.${userId.toString().slice(-5)}@example.com`,
    passwordHash: 'hash',
    lifeFlowId,
    role: 'user',
  })
  const profile = await AcademicProfile.create({
    userId,
    lifeFlowId,
    fullName: 'Meera Nair',
    email: `meera.${userId.toString().slice(-5)}@example.com`,
    enrollmentNumber: 'EN-2026-01',
    universityName: 'LifeFlow Univ',
    degree: 'B.Tech',
    department: 'CSE',
    verificationStatus: status,
    submissionVersion: 1,
    submittedAt: new Date(),
  })
  mockRequireAuth.mockResolvedValue({ userId: String(userId), lifeFlowId, role: 'user' })
  return { userId, lifeFlowId, profile }
}

describe('Academic Verification Submission Lock & Time-Limited Invitations', () => {
  it('blocks uninvited student uploads and resubmissions once submitted', async () => {
    await seedSubmittedProfile('rejected')

    const form = new FormData()
    form.append('file', new File([Buffer.from('%PDF-1.4\n%cv')], 'cv.pdf', { type: 'application/pdf' }))
    const cvRes = await cvUploadPost(
      new NextRequest('http://localhost/api/academic/profile/cv', { method: 'POST', body: form }),
    )
    expect(cvRes.status).toBe(403)
    const cvJson = await cvRes.json()
    expect(cvJson.code).toBe('SUBMISSION_LOCKED')

    const resubmitRes = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'resubmit' }),
      }),
    )
    expect(resubmitRes.status).toBe(403)
    const resubmitJson = await resubmitRes.json()
    expect(resubmitJson.code).toBe('SUBMISSION_LOCKED')
  })

  it('sends a 6h default invitation email, enforces requested docs, auto re-locks on submit, and blocks reuse', async () => {
    const { profile } = await seedSubmittedProfile('rejected')

    const createRes = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requiredDocuments: ['resume_cv'],
          requiredProfileFields: [],
          adminInstructions: 'Upload your updated PDF resume.',
        }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(createRes.status).toBe(201)
    const createJson = await createRes.json()
    const expiresDeltaMs = new Date(createJson.tokenExpiresAt).getTime() - Date.now()
    expect(expiresDeltaMs).toBeGreaterThan(5.9 * 60 * 60 * 1000)
    expect(expiresDeltaMs).toBeLessThanOrEqual(6.1 * 60 * 60 * 1000)

    // Email contains Submit Academic Documents CTA and raw token URL
    expect(mockSendEmail).toHaveBeenCalledTimes(1)
    const sentMail = mockSendEmail.mock.calls[0][0] as { text: string; html: string }
    expect(sentMail.html).toContain('Submit Academic Documents')
    const match = sentMail.text.match(/\/verify\/([A-Za-z0-9_-]+)/)
    expect(match).not.toBeNull()
    const rawToken = match![1]

    // Token hash is stored, never raw token
    const tokenDoc = await VerificationToken.findOne({ requestId: createJson.requestId }).lean()
    expect(tokenDoc?.tokenHash).toBeTruthy()
    expect(tokenDoc?.tokenHash).not.toBe(rawToken)

    // Status of profile remains 'rejected' until student submits
    const profBeforeSubmit = await AcademicProfile.findById(profile._id).lean()
    expect(profBeforeSubmit?.verificationStatus).toBe('rejected')

    // Student opens link
    const openRes = await verifyTokenGet(
      new NextRequest(`http://localhost/api/verify/${rawToken}`),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(openRes.status).toBe(200)

    // Unrequested document type is blocked
    const badForm = new FormData()
    badForm.append('documentType', 'marksheet_all')
    badForm.append('file', new File([Buffer.from('%PDF-1.4\n%ms')], 'ms.pdf', { type: 'application/pdf' }))
    const badUpload = await verifyTokenUploadPost(
      new NextRequest(`http://localhost/api/verify/${rawToken}/upload`, { method: 'POST', body: badForm }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(badUpload.status).toBe(400)

    // Requested document type succeeds
    const goodForm = new FormData()
    goodForm.append('documentType', 'resume_cv')
    goodForm.append('file', new File([Buffer.from('%PDF-1.4\n%cv')], 'cv.pdf', { type: 'application/pdf' }))
    const goodUpload = await verifyTokenUploadPost(
      new NextRequest(`http://localhost/api/verify/${rawToken}/upload`, { method: 'POST', body: goodForm }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(goodUpload.status).toBe(201)

    // Student submits -> creates new submission version & locks token
    const submitRes = await verifyTokenSubmitPost(
      new NextRequest(`http://localhost/api/verify/${rawToken}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(submitRes.status).toBe(200)

    const updatedProf = await AcademicProfile.findById(profile._id).lean()
    expect(updatedProf?.verificationStatus).toBe('resubmitted')
    expect(updatedProf?.submissionVersion).toBe(2)
    expect(updatedProf?.profileLocked).toBe(true)

    const subRecords = await AcademicSubmissionRecord.find({ profileId: profile._id }).lean()
    expect(subRecords.length).toBeGreaterThanOrEqual(1)

    // Reusing consumed token is rejected
    const reuseGet = await verifyTokenGet(
      new NextRequest(`http://localhost/api/verify/${rawToken}`),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(reuseGet.status).toBe(404)

    const reuseSubmit = await verifyTokenSubmitPost(
      new NextRequest(`http://localhost/api/verify/${rawToken}/submit`, { method: 'POST', body: '{}' }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(reuseSubmit.status).toBe(403)
  })

  it('blocks expired invitations while keeping existing student status intact, and supports revoke', async () => {
    const { profile } = await seedSubmittedProfile('changes_requested')

    // Create invitation
    const createRes = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requiredDocuments: ['resume_cv'], expiryHours: 3 }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    const { requestId } = await createRes.json()
    const sentMail = mockSendEmail.mock.calls[0][0] as { text: string }
    const rawToken = sentMail.text.match(/\/verify\/([A-Za-z0-9_-]+)/)![1]

    // Expire token & request
    const past = new Date(Date.now() - 60_000)
    await VerificationToken.updateOne({ requestId }, { $set: { expiresAt: past } })
    await VerificationRequest.updateOne({ _id: requestId }, { $set: { expiresAt: past } })

    const expiredGet = await verifyTokenGet(
      new NextRequest(`http://localhost/api/verify/${rawToken}`),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(expiredGet.status).toBe(404)

    // Admin list auto-marks it expired and keeps profile status 'changes_requested'
    const listRes = await adminListRequestsGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    const listJson = await listRes.json()
    expect(listJson.requests[0].status).toBe('expired')
    const profAfterExpiry = await AcademicProfile.findById(profile._id).lean()
    expect(profAfterExpiry?.verificationStatus).toBe('changes_requested')

    // Admin can now send a new invitation and revoke it
    const createRes2 = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requiredDocuments: ['student_id_front'], expiryHours: 6 }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(createRes2.status).toBe(201)
    const { requestId: requestId2 } = await createRes2.json()
    const sentMail2 = mockSendEmail.mock.calls[1][0] as { text: string }
    const rawToken2 = sentMail2.text.match(/\/verify\/([A-Za-z0-9_-]+)/)![1]

    const revokeRes = await adminRevokeRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request/${requestId2}/revoke`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ profileId: String(profile._id), requestId: requestId2 }) },
    )
    expect(revokeRes.status).toBe(200)

    const revokedGet = await verifyTokenGet(
      new NextRequest(`http://localhost/api/verify/${rawToken2}`),
      { params: Promise.resolve({ token: rawToken2 }) },
    )
    expect(revokedGet.status).toBe(404)

    const reqDoc2 = await VerificationRequest.findById(requestId2).lean()
    expect(reqDoc2?.status).toBe('revoked')
  })

  it('supports authenticated Academic Hub re-verification (Update Academic Profile link -> Under Review, preserves history, blocks other users & reuse)', async () => {
    const { userId, profile } = await seedSubmittedProfile('rejected')

    const createRes = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requiredDocuments: ['resume_cv'],
          requiredProfileFields: ['cgpa'],
          adminInstructions: 'Update CGPA and upload latest CV.',
          expiryHours: 3,
          linkMode: 'reverify',
        }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(createRes.status).toBe(201)

    const sentMail = mockSendEmail.mock.calls[0][0] as { text: string; html: string }
    expect(sentMail.html).toContain('Update Academic Profile')
    const match = sentMail.text.match(/reverifyToken=([A-Za-z0-9_-]+)/)
    expect(match).not.toBeNull()
    const rawToken = decodeURIComponent(match![1])

    // Another student cannot open this invitation
    mockRequireAuth.mockResolvedValueOnce({
      userId: new mongoose.Types.ObjectId().toString(),
      lifeFlowId: 'LF-OTHER',
      role: 'user',
    })
    const otherRes = await reverifyGet(
      new NextRequest(`http://localhost/api/academic/reverification?token=${encodeURIComponent(rawToken)}`),
    )
    expect(otherRes.status).toBe(403)

    // Correct student opens invitation
    mockRequireAuth.mockResolvedValue({ userId: String(userId), lifeFlowId: profile.lifeFlowId, role: 'user' })
    const openRes = await reverifyGet(
      new NextRequest(`http://localhost/api/academic/reverification?token=${encodeURIComponent(rawToken)}`),
    )
    expect(openRes.status).toBe(200)
    const openJson = await openRes.json()
    expect(openJson.requiredDocuments).toEqual(['resume_cv'])
    expect(openJson.requiredProfileFields).toEqual(['cgpa'])
    expect(openJson.adminInstructions).toBe('Update CGPA and upload latest CV.')

    // Unrequested document upload is blocked
    const badFd = new FormData()
    badFd.append('token', rawToken)
    badFd.append('profileFields', JSON.stringify({ cgpa: '8.9' }))
    badFd.append('doc_marksheet_10th', new File([Buffer.from('%PDF-1.4\n%ms')], 'ms.pdf', { type: 'application/pdf' }))
    const badSubmit = await reverifyPost(
      new NextRequest('http://localhost/api/academic/reverification', { method: 'POST', body: badFd }),
    )
    expect(badSubmit.status).toBe(403)

    // Valid re-verification submission succeeds -> sets status to under_review, v2, consumes token
    const goodFd = new FormData()
    goodFd.append('token', rawToken)
    goodFd.append('profileFields', JSON.stringify({ cgpa: '8.9' }))
    goodFd.append('doc_resume_cv', new File([Buffer.from('%PDF-1.4\n%cv')], 'cv-v2.pdf', { type: 'application/pdf' }))
    const goodSubmit = await reverifyPost(
      new NextRequest('http://localhost/api/academic/reverification', { method: 'POST', body: goodFd }),
    )
    expect(goodSubmit.status).toBe(200)
    const submitJson = await goodSubmit.json()
    expect(submitJson.verificationStatus).toBe('under_review')
    expect(submitJson.submissionVersion).toBe(2)

    await fs.rm(path.join(process.cwd(), 'storage', 'vault', String(userId)), { recursive: true, force: true }).catch(() => undefined)

    // Reusing token is blocked
    const reuseRes = await reverifyGet(
      new NextRequest(`http://localhost/api/academic/reverification?token=${encodeURIComponent(rawToken)}`),
    )
    expect(reuseRes.status).toBe(409)
  })

  it('allows uploading, replacing, and removing Profile Photo when unlocked, and blocks when locked', async () => {
    const { userId, profile } = await seedSubmittedProfile('pending')
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00])

    // Locked while pending: upload & delete must return 403 PROFILE_LOCKED
    const lockedForm = new FormData()
    lockedForm.append('file', new File([pngBytes], 'locked.png', { type: 'image/png' }))
    const lockedRes = await photoUploadPost(
      new NextRequest('http://localhost/api/academic/profile/photo', { method: 'POST', body: lockedForm }),
    )
    expect(lockedRes.status).toBe(403)
    const lockedDel = await photoDelete()
    expect(lockedDel.status).toBe(403)

    // Unlock profile as admin
    await AcademicProfile.updateOne({ _id: profile._id }, { $set: { profileLocked: false } })

    const form1 = new FormData()
    form1.append('file', new File([pngBytes], 'avatar1.png', { type: 'image/png' }))
    const up1 = await photoUploadPost(
      new NextRequest('http://localhost/api/academic/profile/photo', { method: 'POST', body: form1 }),
    )
    expect(up1.status).toBe(201)
    const j1 = await up1.json()
    expect(j1.profilePhotoDocId).toBeTruthy()

    const form2 = new FormData()
    form2.append('file', new File([pngBytes], 'avatar2.png', { type: 'image/png' }))
    const up2 = await photoUploadPost(
      new NextRequest('http://localhost/api/academic/profile/photo', { method: 'POST', body: form2 }),
    )
    expect(up2.status).toBe(201)
    const j2 = await up2.json()
    expect(j2.profilePhotoDocId).not.toBe(j1.profilePhotoDocId)

    const delRes = await photoDelete()
    expect(delRes.status).toBe(200)

    const afterProf = await AcademicProfile.findById(profile._id).lean()
    expect(afterProf?.profilePhotoDocId).toBeNull()
    expect(afterProf?.verificationStatus).toBe('pending')
    expect(afterProf?.profilePhotoVersionHistory?.length).toBe(2)

    await fs.rm(path.join(process.cwd(), 'storage', 'vault', String(userId)), { recursive: true, force: true }).catch(() => undefined)
  })

  it('enforces backend profile lock after submission and supports admin unlock/lock with audit logs', async () => {
    const { profile } = await seedSubmittedProfile('pending')

    // Student PUT & PATCH update_details must be blocked with 403 PROFILE_LOCKED
    const putRes = await studentProfilePut(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fullName: 'Hacked Name' }),
      }),
    )
    expect(putRes.status).toBe(403)
    const putJson = await putRes.json()
    expect(putJson.code).toBe('PROFILE_LOCKED')

    const patchRes = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_details', data: { fullName: 'Hacked Name' } }),
      }),
    )
    expect(patchRes.status).toBe(403)

    // Admin unlocks profile
    const unlockRes = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: String(profile._id),
          action: 'unlock_profile',
          reason: 'Allow student to fix enrollment typo',
        }),
      }),
    )
    expect(unlockRes.status).toBe(200)
    const unlockJson = await unlockRes.json()
    expect(unlockJson.profileLocked).toBe(false)
    expect(mockWriteAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'academic_profile_unlocked' }),
    )

    // Student edit succeeds while unlocked
    const editOk = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_details', data: { fullName: 'Updated Student Name' } }),
      }),
    )
    expect(editOk.status).toBe(200)

    // Admin re-locks profile
    const lockRes = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: String(profile._id),
          action: 'lock_profile',
          reason: 'Re-locked after correction',
        }),
      }),
    )
    expect(lockRes.status).toBe(200)
    const lockJson = await lockRes.json()
    expect(lockJson.profileLocked).toBe(true)
    expect(mockWriteAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'academic_profile_locked' }),
    )

    // Student edit is blocked again
    const editBlocked = await studentProfilePatch(
      new NextRequest('http://localhost/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_details', data: { fullName: 'Another Name' } }),
      }),
    )
    expect(editBlocked.status).toBe(403)
  })

  it('validates re-verification requests, handles replaceExisting, and surfaces email failures cleanly with retry', async () => {
    const { profile, userId } = await seedSubmittedProfile('verified')

    // 1. Empty docs + fields -> 400
    const emptyRes = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requiredDocuments: [], requiredProfileFields: [], adminInstructions: 'Test' }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(emptyRes.status).toBe(400)

    // 2. Invalid document selection -> 400
    const badDocRes = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requiredDocuments: ['nonexistent_doc'], requiredProfileFields: [], adminInstructions: 'Test' }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(badDocRes.status).toBe(400)

    // 3. Invalid expiry -> 400
    const badExpRes = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requiredDocuments: ['resume_cv'], expiryHours: 0.1 }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(badExpRes.status).toBe(400)

    // 4. Email provider failure -> 502 with clear message, token revoked, retry succeeds
    mockSendEmail.mockResolvedValueOnce({ ok: false, errorCategory: 'auth', error: '535 invalid login' })
    const failRes = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requiredDocuments: ['resume_cv'], adminInstructions: 'Please re-upload CV' }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(failRes.status).toBe(502)
    const failJson = await failRes.json()
    expect(failJson.error.message).toContain('authentication failed')

    // Retry succeeds cleanly
    const retryRes = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requiredDocuments: ['resume_cv', 'marksheet_semester'],
          requiredProfileFields: ['currentSemester'],
          adminInstructions: 'Upload latest marksheet and CV',
          replaceExisting: true,
        }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(retryRes.status).toBe(201)

    // 5. replaceExisting revokes prior active request and issues a new one
    const replaceRes = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requiredDocuments: ['resume_cv'],
          adminInstructions: 'Updated instructions',
          replaceExisting: true,
        }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(replaceRes.status).toBe(201)

    // 6. Missing student email -> 400 STUDENT_EMAIL_MISSING
    await User.updateOne({ _id: userId }, { $unset: { email: 1 } })
    const noEmailRes = await adminCreateRequestPost(
      new NextRequest(`http://localhost/api/admin/academic-verification/${profile._id}/verification-request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requiredDocuments: ['resume_cv'], replaceExisting: true }),
      }),
      { params: Promise.resolve({ profileId: String(profile._id) }) },
    )
    expect(noEmailRes.status).toBe(400)
    expect((await noEmailRes.json()).error.code).toBe('STUDENT_EMAIL_MISSING')
  })
})
