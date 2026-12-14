import crypto from 'node:crypto'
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

import { GET as reviewGet } from '@/app/api/admin/academic-verification/review/[id]/route'
import { PATCH as adminVerificationPatch } from '@/app/api/admin/academic-verification/route'
import AcademicProfile from '@/models/AcademicProfile'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'

let mongod: MongoMemoryServer

async function createVaultMeta(userId: mongoose.Types.ObjectId, lifeFlowId: string, filename: string, mimeType: string) {
  return VaultDocument.create({
    userId,
    lifeFlowId,
    title: filename,
    originalFilename: filename,
    extension: filename.split('.').pop() || 'pdf',
    mimeType,
    sizeBytes: 1024,
    encryptedSizeBytes: 1052,
    checksumSha256: crypto.createHash('sha256').update(filename).digest('hex'),
    storageKey: `dd-${new mongoose.Types.ObjectId().toString()}`,
    storageProvider: 'local',
    wrappedDek: 'wrapped-dek',
    deleted: false,
  })
}

async function createStudent() {
  const userId = new mongoose.Types.ObjectId()
  const lifeFlowId = `LF-DD-${userId.toString().slice(-6).toUpperCase()}`
  await User.create({
    _id: userId,
    name: 'Test Student',
    email: `student.${userId.toString().slice(-5)}@example.com`,
    passwordHash: 'hash',
    lifeFlowId,
    role: 'user',
  })
  return { userId, lifeFlowId, email: `student.${userId.toString().slice(-5)}@example.com` }
}

beforeAll(async () => {
  process.env.JWT_SECRET = 'test-jwt-secret-value-for-dropdown-tests-12345'
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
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
  mockDispatchNotifications.mockResolvedValue({ emailSent: true, inAppSent: true })
})

describe('Academic Verification Correction Document Dropdown Data Flow', () => {
  it('returns only the single uploaded document (not hardcoded Resume / CV)', async () => {
    const { userId, lifeFlowId, email } = await createStudent()
    const idFront = await createVaultMeta(userId, lifeFlowId, 'college-id-front.png', 'image/png')

    const profile = await AcademicProfile.create({
      userId,
      lifeFlowId,
      fullName: 'Single Doc Student',
      email,
      verificationStatus: 'pending',
      idCardFrontDocId: idFront._id,
    })

    const res = await reviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.documents).toHaveLength(1)
    expect(json.documents[0].docKey).toBe('id_card_front')
    expect(json.documents[0].vaultDocumentId).toBe(String(idFront._id))
    expect(json.documents[0].originalFilename).toBe('college-id-front.png')
  })

  it('returns all four different document types when uploaded', async () => {
    const { userId, lifeFlowId, email } = await createStudent()
    const photo = await createVaultMeta(userId, lifeFlowId, 'avatar.jpg', 'image/jpeg')
    const cv = await createVaultMeta(userId, lifeFlowId, 'resume.pdf', 'application/pdf')
    const idFront = await createVaultMeta(userId, lifeFlowId, 'id-front.png', 'image/png')
    const idBack = await createVaultMeta(userId, lifeFlowId, 'id-back.png', 'image/png')

    const profile = await AcademicProfile.create({
      userId,
      lifeFlowId,
      fullName: 'Four Docs Student',
      email,
      verificationStatus: 'pending',
      profilePhotoDocId: photo._id,
      cvVaultDocId: cv._id,
      idCardFrontDocId: idFront._id,
      idCardBackDocId: idBack._id,
    })

    const res = await reviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    const json = await res.json()
    expect(json.documents).toHaveLength(4)
    expect(json.documents.map((d: { docKey: string }) => d.docKey)).toEqual([
      'profile_photo',
      'resume',
      'id_card_front',
      'id_card_back',
    ])
  })

  it('returns multiple documents of the same type (multiple marksheets & certificates)', async () => {
    const { userId, lifeFlowId, email } = await createStudent()
    const m1 = await createVaultMeta(userId, lifeFlowId, 'sem1-marksheet.pdf', 'application/pdf')
    const m2 = await createVaultMeta(userId, lifeFlowId, 'sem2-marksheet.pdf', 'application/pdf')
    const cert = await createVaultMeta(userId, lifeFlowId, 'merit-cert.png', 'image/png')

    const profile = await AcademicProfile.create({
      userId,
      lifeFlowId,
      fullName: 'Multi Supporting Student',
      email,
      verificationStatus: 'pending',
      supportingDocuments: [
        {
          id: 'ms-1',
          vaultDocumentId: m1._id,
          docType: 'marksheet',
          label: 'Marksheet',
          originalFilename: 'sem1-marksheet.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1024,
          uploadedAt: new Date(),
          version: 1,
        },
        {
          id: 'ms-2',
          vaultDocumentId: m2._id,
          docType: 'marksheet',
          label: 'Marksheet',
          originalFilename: 'sem2-marksheet.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 1024,
          uploadedAt: new Date(),
          version: 1,
        },
        {
          id: 'cert-1',
          vaultDocumentId: cert._id,
          docType: 'certificate',
          label: 'Certificate',
          originalFilename: 'merit-cert.png',
          mimeType: 'image/png',
          sizeBytes: 1024,
          uploadedAt: new Date(),
          version: 1,
        },
      ],
    })

    const res = await reviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    const json = await res.json()
    expect(json.documents).toHaveLength(3)
    expect(json.documents.map((d: { docKey: string }) => d.docKey)).toEqual([
      'supporting:ms-1',
      'supporting:ms-2',
      'supporting:cert-1',
    ])
    expect(json.documents.map((d: { originalFilename: string }) => d.originalFilename)).toEqual([
      'sem1-marksheet.pdf',
      'sem2-marksheet.pdf',
      'merit-cert.png',
    ])
  })

  it('uses active version for correction requests while preserving prior versions', async () => {
    const { userId, lifeFlowId, email } = await createStudent()
    const cvV1 = await createVaultMeta(userId, lifeFlowId, 'cv-v1.pdf', 'application/pdf')
    const cvV2 = await createVaultMeta(userId, lifeFlowId, 'cv-v2.pdf', 'application/pdf')

    const profile = await AcademicProfile.create({
      userId,
      lifeFlowId,
      fullName: 'Versioned Student',
      email,
      verificationStatus: 'resubmitted',
      submissionVersion: 2,
      cvVaultDocId: cvV2._id,
      cvVersionHistory: [
        { vaultDocumentId: cvV1._id, filename: 'cv-v1.pdf', uploadedAt: new Date(Date.now() - 86_400_000) },
      ],
    })

    const res = await reviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    const json = await res.json()
    expect(json.documents).toHaveLength(1)
    expect(json.documents[0].vaultDocumentId).toBe(String(cvV2._id))
    expect(json.documents[0].originalFilename).toBe('cv-v2.pdf')
    expect(json.documents[0].version).toBe(2)
    expect(json.documents[0].versionHistory).toHaveLength(1)
    expect(json.documents[0].versionHistory[0].vaultDocumentId).toBe(String(cvV1._id))

    const patchRes = await adminVerificationPatch(
      new NextRequest('http://localhost/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: String(profile._id),
          action: 'request_changes',
          correctionsRequired: 'Include GPA on page 1',
          correctionItems: [
            {
              field: 'resume',
              label: 'Resume / CV',
              vaultDocumentId: String(cvV2._id),
              docType: 'resume',
              reason: 'Include GPA on page 1',
              instruction: 'Include GPA on page 1',
            },
          ],
        }),
      }),
    )
    expect(patchRes.status).toBe(200)
    const updated = await AcademicProfile.findById(profile._id).lean()
    const rev = updated?.documentReviews?.find((r) => r.docKey === 'resume')
    expect(rev?.vaultDocumentId).toBe(String(cvV2._id))
    expect(rev?.status).toBe('correction_required')
  })

  it('returns an empty documents array when no documents exist', async () => {
    const { userId, lifeFlowId, email } = await createStudent()
    const profile = await AcademicProfile.create({
      userId,
      lifeFlowId,
      fullName: 'Empty Docs Student',
      email,
      verificationStatus: 'pending',
    })

    const res = await reviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.documents).toEqual([])
  })
})
