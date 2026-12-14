import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequirePermission = vi.fn()
const mockWriteAuditLog = vi.fn()
const mockDispatchNotifications = vi.fn()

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

vi.mock('@/lib/academic/verification-notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/academic/verification-notifications')>()
  return {
    ...actual,
    dispatchVerificationEmailAndInApp: (...args: unknown[]) => mockDispatchNotifications(...args),
  }
})

import { encryptVaultBuffer, generateDocumentDek, wrapDocumentDek } from '@/lib/vault/crypto'
import * as vaultStorage from '@/lib/vault/storage'
import { createSubmissionRecordFromProfile } from '@/lib/academic/submission-records'
import { PATCH as adminVerificationPatch } from '@/app/api/admin/academic-verification/route'
import { GET as adminDocGet } from '@/app/api/admin/academic-verification/documents/[docId]/route'
import { GET as reviewGet } from '@/app/api/admin/academic-verification/review/[id]/route'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicSubmissionRecord from '@/models/AcademicSubmissionRecord'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'

let mongod: MongoMemoryServer
const createdUserDirs: string[] = []

async function createEncryptedVaultDoc(params: {
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  filename: string
  mimeType: string
  content: Buffer
  skipWriteBlob?: boolean
}) {
  const dek = generateDocumentDek()
  const wrappedDek = wrapDocumentDek(dek)
  const encrypted = encryptVaultBuffer(params.content, dek)
  const storageKey = `del-test-${new mongoose.Types.ObjectId().toString()}`
  let storageProvider = 'local'
  if (!params.skipWriteBlob) {
    storageProvider = await vaultStorage.writeEncryptedVaultBlob({
      userId: String(params.userId),
      storageKey,
      encryptedBuffer: encrypted,
    })
    createdUserDirs.push(path.join(process.cwd(), 'storage', 'vault', String(params.userId)))
  }

  const ext = path.extname(params.filename).replace('.', '').toLowerCase() || 'bin'
  const checksumSha256 = crypto.createHash('sha256').update(params.content).digest('hex')

  return VaultDocument.create({
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    title: params.filename,
    originalFilename: params.filename,
    extension: ext,
    mimeType: params.mimeType,
    sizeBytes: params.content.length,
    encryptedSizeBytes: encrypted.length,
    checksumSha256,
    storageKey,
    storageProvider,
    wrappedDek,
    deleted: false,
  })
}

async function seedStudentWithDocs(status: 'pending' | 'verified' = 'pending') {
  const userId = new mongoose.Types.ObjectId()
  const lifeFlowId = `LF-DEL-${userId.toString().slice(-6).toUpperCase()}`
  await User.create({
    _id: userId,
    name: 'Aarav Sharma',
    email: `aarav.${userId.toString().slice(-5)}@example.com`,
    passwordHash: 'hash',
    lifeFlowId,
    role: 'user',
  })

  const cvDoc = await createEncryptedVaultDoc({
    userId,
    lifeFlowId,
    filename: 'cv-aarav.pdf',
    mimeType: 'application/pdf',
    content: Buffer.from('%PDF-1.4\n%test-cv\n'),
  })
  const marksheetDoc = await createEncryptedVaultDoc({
    userId,
    lifeFlowId,
    filename: 'marksheet-sem4.png',
    mimeType: 'image/png',
    content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  })
  const idFrontDoc = await createEncryptedVaultDoc({
    userId,
    lifeFlowId,
    filename: 'id-front.png',
    mimeType: 'image/png',
    content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x01, 0x02]),
  })
  const idBackDoc = await createEncryptedVaultDoc({
    userId,
    lifeFlowId,
    filename: 'id-back.png',
    mimeType: 'image/png',
    content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x03, 0x04]),
  })
  const webpDoc = await createEncryptedVaultDoc({
    userId,
    lifeFlowId,
    filename: 'transcript-extra.webp',
    mimeType: 'image/webp',
    content: Buffer.from('RIFF\x00\x00\x00\x00WEBP'),
  })

  const profile = await AcademicProfile.create({
    userId,
    lifeFlowId,
    fullName: 'Aarav Sharma',
    email: `aarav.${userId.toString().slice(-5)}@example.com`,
    institutionName: 'LifeFlow Tech',
    program: 'B.Tech CS',
    verificationStatus: status,
    submissionVersion: 2,
    cvVaultDocId: cvDoc._id,
    idCardFrontDocId: idFrontDoc._id,
    idCardBackDocId: idBackDoc._id,
    supportingDocuments: [
      {
        id: 'sup-marksheet',
        vaultDocumentId: marksheetDoc._id,
        docType: 'marksheet',
        label: 'Semester 4 Marksheet',
        originalFilename: 'marksheet-sem4.png',
        mimeType: 'image/png',
        sizeBytes: 8,
        uploadedAt: new Date(),
        version: 2,
      },
      {
        id: 'sup-webp',
        vaultDocumentId: webpDoc._id,
        docType: 'other',
        label: 'Extra Transcript',
        originalFilename: 'transcript-extra.webp',
        mimeType: 'image/webp',
        sizeBytes: 12,
        uploadedAt: new Date(),
        version: 1,
      },
    ],
  })

  const submission = await createSubmissionRecordFromProfile({
    profile,
    actorId: String(userId),
    statusAtSubmission: 'pending',
    now: new Date(),
  })

  return { userId, lifeFlowId, profile, submission, cvDoc, marksheetDoc, idFrontDoc, idBackDoc, webpDoc }
}

beforeAll(async () => {
  process.env.VAULT_MASTER_KEY = crypto.randomBytes(32).toString('hex')
  process.env.JWT_SECRET = 'test-jwt-secret-value-for-delete-revoke-tests-12345'
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
  for (const dir of createdUserDirs) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

beforeEach(() => {
  vi.clearAllMocks()
  mockRequirePermission.mockResolvedValue({
    adminId: new mongoose.Types.ObjectId().toString(),
    name: 'Reviewer Admin',
    email: 'admin@lifeflow.test',
    role: 'super_admin',
  })
  mockWriteAuditLog.mockResolvedValue(undefined)
  mockDispatchNotifications.mockResolvedValue({ emailSent: true, inAppCreated: true, status: 'sent' })
})

describe('Academic Verification Document Delete, Revoke & Preview', () => {
  it('serves PDF CV, PNG marksheet, WEBP doc, and returns 404 DOCUMENT_STORAGE_MISSING when blob is missing', async () => {
    const { userId, lifeFlowId, profile, cvDoc, marksheetDoc, webpDoc } = await seedStudentWithDocs()

    const pdfRes = await adminDocGet(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/documents/${cvDoc._id}?profileId=${profile._id}&mode=preview`,
      ),
      { params: Promise.resolve({ docId: String(cvDoc._id) }) },
    )
    expect(pdfRes.status).toBe(200)
    expect(pdfRes.headers.get('content-type')).toBe('application/pdf')

    const pngRes = await adminDocGet(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/documents/${marksheetDoc._id}?profileId=${profile._id}&mode=preview`,
      ),
      { params: Promise.resolve({ docId: String(marksheetDoc._id) }) },
    )
    expect(pngRes.status).toBe(200)
    expect(pngRes.headers.get('content-type')).toBe('image/png')

    const webpRes = await adminDocGet(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/documents/${webpDoc._id}?profileId=${profile._id}&mode=preview`,
      ),
      { params: Promise.resolve({ docId: String(webpDoc._id) }) },
    )
    expect(webpRes.status).toBe(200)
    expect(webpRes.headers.get('content-type')).toBe('image/webp')

    const missingBlobDoc = await createEncryptedVaultDoc({
      userId,
      lifeFlowId,
      filename: 'missing-cv.pdf',
      mimeType: 'application/pdf',
      content: Buffer.from('%PDF-missing'),
      skipWriteBlob: true,
    })
    await AcademicProfile.updateOne({ _id: profile._id }, { $set: { profilePhotoDocId: missingBlobDoc._id } })
    const missingRes = await adminDocGet(
      new NextRequest(
        `http://localhost/api/admin/academic-verification/documents/${missingBlobDoc._id}?profileId=${profile._id}&mode=preview`,
      ),
      { params: Promise.resolve({ docId: String(missingBlobDoc._id) }) },
    )
    expect(missingRes.status).toBe(404)
    const missingJson = await missingRes.json()
    expect(missingJson.error.code).toBe('DOCUMENT_STORAGE_MISSING')
  })

  it('revokes PDF CV and PNG marksheet reversibly while preserving VaultDocument, version history, and submission record', async () => {
    const { profile, submission, cvDoc, marksheetDoc } = await seedStudentWithDocs()

    const res = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: String(profile._id),
          action: 'revoke_document',
          confirmRevoke: true,
          docKey: 'resume',
          docType: 'resume',
          label: 'CV / Resume',
          vaultDocumentId: String(cvDoc._id),
          reason: 'Outdated CV missing current semester GPA',
        }),
      }),
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.revoked).toBe(true)
    expect(json.verificationStatus).toBe('changes_requested')

    const updatedProfile = await AcademicProfile.findById(profile._id).lean()
    expect(updatedProfile?.cvVaultDocId).toBeNull()
    expect(updatedProfile?.cvVersionHistory?.some((v) => String(v.vaultDocumentId) === String(cvDoc._id))).toBe(true)

    const preservedVaultDoc = await VaultDocument.findById(cvDoc._id).lean()
    expect(preservedVaultDoc?.deleted).toBe(false)

    const preservedSub = await AcademicSubmissionRecord.findById(submission._id).lean()
    expect(preservedSub).not.toBeNull()
    expect(mockWriteAuditLog).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'academic_document_revoked' }),
    )

    // Also revoke supporting PNG marksheet
    const res2 = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: String(profile._id),
          action: 'revoke_document',
          confirmRevoke: true,
          docKey: 'supporting:sup-marksheet',
          docType: 'marksheet',
          label: 'Semester 4 Marksheet',
          vaultDocumentId: String(marksheetDoc._id),
          reason: 'Blurry scan',
        }),
      }),
    )
    expect(res2.status).toBe(200)
    const afterMarksheet = await AcademicProfile.findById(profile._id).lean()
    expect(afterMarksheet?.supportingDocuments?.some((d) => d.id === 'sup-marksheet')).toBe(false)
  })

  it('permanently deletes PDF CV, PNG marksheet, PNG ID front & back, and WEBP doc while preserving submission history', async () => {
    const { profile, submission, cvDoc, marksheetDoc, idFrontDoc, idBackDoc, webpDoc } =
      await seedStudentWithDocs('pending')

    const targets = [
      { docKey: 'resume', docType: 'resume', label: 'CV / Resume', doc: cvDoc },
      { docKey: 'supporting:sup-marksheet', docType: 'marksheet', label: 'Semester 4 Marksheet', doc: marksheetDoc },
      { docKey: 'id_card_front', docType: 'id_card_front', label: 'Student ID Front', doc: idFrontDoc },
      { docKey: 'id_card_back', docType: 'id_card_back', label: 'Student ID Back', doc: idBackDoc },
      { docKey: 'supporting:sup-webp', docType: 'other', label: 'Extra Transcript', doc: webpDoc },
    ]

    for (const t of targets) {
      const res = await adminVerificationPatch(
        new NextRequest('http://localhost/api/admin/academic-verification', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            profileId: String(profile._id),
            action: 'delete_document',
            confirmDelete: true,
            docKey: t.docKey,
            docType: t.docType,
            label: t.label,
            vaultDocumentId: String(t.doc._id),
            reason: `Permanent cleanup of ${t.label}`,
          }),
        }),
      )
      expect(res.status).toBe(200)
      const json = await res.json()
      expect(json.deleted).toBe(true)

      const updatedVault = await VaultDocument.findById(t.doc._id).lean()
      expect(updatedVault?.deleted).toBe(true)
    }

    const updatedProfile = await AcademicProfile.findById(profile._id).lean()
    expect(updatedProfile?.cvVaultDocId).toBeNull()
    expect(updatedProfile?.idCardFrontDocId).toBeNull()
    expect(updatedProfile?.idCardBackDocId).toBeNull()
    expect(updatedProfile?.supportingDocuments ?? []).toHaveLength(0)

    const preservedSubmission = await AcademicSubmissionRecord.findById(submission._id).lean()
    expect(preservedSubmission).not.toBeNull()

    // Review workspace reflects 0 active documents after reload
    const reviewRes = await reviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    expect(reviewRes.status).toBe(200)
    const reviewJson = await reviewRes.json()
    expect(reviewJson.documents).toHaveLength(0)
  })

  it('blocks permanent deletion on verified profile without retention override and allows with override', async () => {
    const { profile, cvDoc } = await seedStudentWithDocs('verified')

    const blockedRes = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: String(profile._id),
          action: 'delete_document',
          confirmDelete: true,
          docKey: 'resume',
          docType: 'resume',
          label: 'CV / Resume',
          vaultDocumentId: String(cvDoc._id),
          reason: 'Should be blocked by retention policy',
        }),
      }),
    )
    expect(blockedRes.status).toBe(409)
    const blockedJson = await blockedRes.json()
    expect(blockedJson.error.code).toBe('RETENTION_POLICY_BLOCKED')

    const overrideRes = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: String(profile._id),
          action: 'delete_document',
          confirmDelete: true,
          allowVerifiedDelete: true,
          docKey: 'resume',
          docType: 'resume',
          label: 'CV / Resume',
          vaultDocumentId: String(cvDoc._id),
          reason: 'Authorized retention override deletion',
        }),
      }),
    )
    expect(overrideRes.status).toBe(200)
    const updatedVault = await VaultDocument.findById(cvDoc._id).lean()
    expect(updatedVault?.deleted).toBe(true)
  })

  it('keeps DB record recoverable on storage failure and succeeds on retry', async () => {
    const { profile, cvDoc } = await seedStudentWithDocs('pending')

    const spy = vi
      .spyOn(vaultStorage, 'deleteEncryptedVaultBlob')
      .mockRejectedValueOnce(new Error('Simulated S3/disk unlink failure'))

    const failRes = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: String(profile._id),
          action: 'delete_document',
          confirmDelete: true,
          docKey: 'resume',
          docType: 'resume',
          label: 'CV / Resume',
          vaultDocumentId: String(cvDoc._id),
          reason: 'Testing storage failure recovery',
        }),
      }),
    )
    expect(failRes.status).toBe(502)
    const failJson = await failRes.json()
    expect(failJson.error.code).toBe('STORAGE_DELETE_FAILED')
    expect(failJson.error.message).toContain('Simulated S3/disk unlink failure')

    // DB record & profile pointer must still be intact
    const stillIntactDoc = await VaultDocument.findById(cvDoc._id).lean()
    expect(stillIntactDoc?.deleted).toBe(false)
    const stillIntactProfile = await AcademicProfile.findById(profile._id).lean()
    expect(String(stillIntactProfile?.cvVaultDocId)).toBe(String(cvDoc._id))

    spy.mockRestore()

    // Safe retry succeeds
    const retryRes = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: String(profile._id),
          action: 'delete_document',
          confirmDelete: true,
          docKey: 'resume',
          docType: 'resume',
          label: 'CV / Resume',
          vaultDocumentId: String(cvDoc._id),
          reason: 'Retry after storage recovery',
        }),
      }),
    )
    expect(retryRes.status).toBe(200)
    const deletedDoc = await VaultDocument.findById(cvDoc._id).lean()
    expect(deletedDoc?.deleted).toBe(true)
  })
})
