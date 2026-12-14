import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
const mockRequirePermission = vi.fn()
const mockWriteAuditLog = vi.fn()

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
    requirePermission: (mod: string, act: string, opts?: unknown) => mockRequirePermission(mod, act, opts),
    writeAuditLog: (...args: unknown[]) => mockWriteAuditLog(...args),
  }
})

import { encryptVaultBuffer, generateDocumentDek, wrapDocumentDek } from '@/lib/vault/crypto'
import { writeEncryptedVaultBlob } from '@/lib/vault/storage'
import { buildSignedDocumentUrl } from '@/lib/academic/document-links'
import { normalizeAcademicMimeType } from '@/lib/academic/document-serve'
import { GET as signedDocGet } from '@/app/api/academic/documents/signed/route'
import { GET as adminDocGet } from '@/app/api/admin/academic-verification/documents/[docId]/route'
import { GET as reviewGet } from '@/app/api/admin/academic-verification/review/[id]/route'
import { POST as verifyUploadPost } from '@/app/api/verify/[token]/upload/route'
import { POST as verifySubmitPost } from '@/app/api/verify/[token]/submit/route'
import { generateVerificationRequestToken } from '@/lib/academic/verification-token'
import AcademicProfile from '@/models/AcademicProfile'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'
import VerificationRequest from '@/models/VerificationRequest'
import VerificationToken from '@/models/VerificationToken'
import VerificationUpload from '@/models/VerificationUpload'

let mongod: MongoMemoryServer
const createdUserDirs: string[] = []

async function createEncryptedVaultDoc(params: {
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  filename: string
  mimeType: string
  content: Buffer
  deleted?: boolean
}) {
  const dek = generateDocumentDek()
  const wrappedDek = wrapDocumentDek(dek)
  const encrypted = encryptVaultBuffer(params.content, dek)
  const storageKey = `test-${new mongoose.Types.ObjectId().toString()}`
  const storageProvider = await writeEncryptedVaultBlob({
    userId: String(params.userId),
    storageKey,
    encryptedBuffer: encrypted,
  })
  createdUserDirs.push(path.join(process.cwd(), 'storage', 'vault', String(params.userId)))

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
    deleted: Boolean(params.deleted),
  })
}

describe('Academic Verification Document Preview, Download, Versions & Security', () => {
  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  })

  afterAll(async () => {
    for (const dir of new Set(createdUserDirs)) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
    }
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    vi.clearAllMocks()
    mockRequirePermission.mockResolvedValue({ adminId: 'adm-1', name: 'Verifier', role: 'admin' })
    await Promise.all([
      User.deleteMany({}),
      AcademicProfile.deleteMany({}),
      VaultDocument.deleteMany({}),
    ])
  })

  it('normalizes MIME types for PDF, PNG, JPG/JPEG, and WEBP', () => {
    expect(normalizeAcademicMimeType('image/jpg', 'id.jpg')).toBe('image/jpeg')
    expect(normalizeAcademicMimeType('application/octet-stream', 'resume.pdf')).toBe('application/pdf')
    expect(normalizeAcademicMimeType('', 'marksheet.png')).toBe('image/png')
    expect(normalizeAcademicMimeType('', 'photo.webp')).toBe('image/webp')
  })

  it('serves PDF CV, PNG marksheet, JPG ID, and older replaced versions as binary with proper headers', async () => {
    const student = await User.create({
      name: 'Riya',
      email: 'riya@example.edu',
      passwordHash: 'hash',
      publicId: 'LF-RIYA01',
    })

    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n')
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    const oldPdfBytes = Buffer.from('%PDF-1.4\n%OLD_V1\n')

    const [cvV1, cvV2, marksheetPng, idJpg] = await Promise.all([
      createEncryptedVaultDoc({
        userId: student._id,
        lifeFlowId: 'LF-RIYA01',
        filename: 'riya-cv-v1.pdf',
        mimeType: 'application/pdf',
        content: oldPdfBytes,
        deleted: true, // older replaced version
      }),
      createEncryptedVaultDoc({
        userId: student._id,
        lifeFlowId: 'LF-RIYA01',
        filename: 'riya cv v2.pdf',
        mimeType: 'application/pdf',
        content: pdfBytes,
      }),
      createEncryptedVaultDoc({
        userId: student._id,
        lifeFlowId: 'LF-RIYA01',
        filename: 'marksheet.png',
        mimeType: 'image/png',
        content: pngBytes,
      }),
      createEncryptedVaultDoc({
        userId: student._id,
        lifeFlowId: 'LF-RIYA01',
        filename: 'student-id.jpg',
        mimeType: 'image/jpg',
        content: jpgBytes,
      }),
    ])

    const profile = await AcademicProfile.create({
      userId: student._id,
      lifeFlowId: 'LF-RIYA01',
      fullName: 'Riya Sharma',
      enrollmentNumber: 'ENR900',
      universityName: 'Test Uni',
      degree: 'B.Tech',
      branch: 'CSE',
      currentSemester: 6,
      expectedGraduationYear: 2027,
      onboardingCompleted: true,
      verificationStatus: 'resubmitted',
      cvVaultDocId: cvV2._id,
      cvVersionHistory: [
        { vaultDocumentId: cvV1._id, filename: 'riya-cv-v1.pdf', uploadedAt: new Date(Date.now() - 86400_000) },
      ],
      idCardFrontDocId: idJpg._id,
      supportingDocuments: [
        {
          id: 'doc_ms1',
          docType: 'marksheet',
          label: 'Sem 5 Marksheet',
          title: 'Sem 5 Marksheet',
          vaultDocumentId: marksheetPng._id,
          originalFilename: 'marksheet.png',
          mimeType: 'image/png',
          sizeBytes: pngBytes.length,
          uploadedAt: new Date(),
        },
      ],
    })

    // 1. Admin review API returns all docs + older version v1 metadata + directPreviewUrl
    const reviewRes = await reviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    expect(reviewRes.status).toBe(200)
    const reviewData = await reviewRes.json()
    const cvItem = reviewData.documents.find((d: { docType: string }) => d.docType === 'resume')
    expect(cvItem.versionHistory).toHaveLength(1)
    expect(cvItem.versionHistory[0].vaultDocumentId).toBe(String(cvV1._id))
    expect(cvItem.directPreviewUrl).toContain(`/api/admin/academic-verification/documents/${cvV2._id}`)

    // 2. Direct admin endpoint serves PDF inline & attachment with original filename
    const pdfPreviewRes = await adminDocGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/documents/${cvV2._id}?profileId=${profile._id}&mode=preview`),
      { params: Promise.resolve({ docId: String(cvV2._id) }) },
    )
    expect(pdfPreviewRes.status).toBe(200)
    expect(pdfPreviewRes.headers.get('content-type')).toBe('application/pdf')
    expect(pdfPreviewRes.headers.get('content-disposition')).toContain('inline')
    expect(Buffer.from(await pdfPreviewRes.arrayBuffer())).toEqual(pdfBytes)

    const pdfDownloadRes = await adminDocGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/documents/${cvV2._id}?profileId=${profile._id}&mode=download`),
      { params: Promise.resolve({ docId: String(cvV2._id) }) },
    )
    expect(pdfDownloadRes.status).toBe(200)
    expect(pdfDownloadRes.headers.get('content-disposition')).toContain('attachment')
    expect(pdfDownloadRes.headers.get('content-disposition')).toContain('riya cv v2.pdf')

    // 3. PNG marksheet & JPG ID (normalized to image/jpeg)
    const pngRes = await adminDocGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/documents/${marksheetPng._id}?profileId=${profile._id}&mode=preview`),
      { params: Promise.resolve({ docId: String(marksheetPng._id) }) },
    )
    expect(pngRes.status).toBe(200)
    expect(pngRes.headers.get('content-type')).toBe('image/png')

    const jpgRes = await adminDocGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/documents/${idJpg._id}?profileId=${profile._id}&mode=preview`),
      { params: Promise.resolve({ docId: String(idJpg._id) }) },
    )
    expect(jpgRes.status).toBe(200)
    expect(jpgRes.headers.get('content-type')).toBe('image/jpeg')

    // 4. Older replaced version v1 is still previewable by admin
    const oldVerRes = await adminDocGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/documents/${cvV1._id}?profileId=${profile._id}&mode=preview`),
      { params: Promise.resolve({ docId: String(cvV1._id) }) },
    )
    expect(oldVerRes.status).toBe(200)
    expect(Buffer.from(await oldVerRes.arrayBuffer())).toEqual(oldPdfBytes)

    // 5. Missing document returns 404/403, unauthorized returns 401/403
    const missingId = new mongoose.Types.ObjectId()
    const missingRes = await adminDocGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/documents/${missingId}?profileId=${profile._id}`),
      { params: Promise.resolve({ docId: String(missingId) }) },
    )
    expect(missingRes.status).toBe(403)

    mockRequirePermission.mockRejectedValueOnce(new Error('AdminUnauthorized'))
    const unauthAdminRes = await adminDocGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/documents/${cvV2._id}?profileId=${profile._id}`),
      { params: Promise.resolve({ docId: String(cvV2._id) }) },
    )
    expect(unauthAdminRes.status).toBe(401)

    // 6. Another student cannot access Riya's document via signed URL
    const otherStudentId = new mongoose.Types.ObjectId().toString()
    const riyaUrl = buildSignedDocumentUrl({
      docId: String(cvV2._id),
      profileId: String(profile._id),
      viewerRole: 'student',
      viewerId: String(student._id),
      mode: 'preview',
    })
    mockRequireAuth.mockResolvedValueOnce({ userId: otherStudentId, lifeFlowId: 'LF-OTHER' })
    const crossStudentRes = await signedDocGet(new NextRequest(`http://localhost${riyaUrl}`))
    expect(crossStudentRes.status).toBe(403)
  })

  it('persists real PNG, JPG, and PDF email uploads via storage adapter and serves previews, downloads, and older versions to admin', async () => {
    const student = await User.create({
      name: 'Email Student',
      email: 'email-upload@test.com',
      passwordHash: 'hash',
      publicId: 'LF-EMAIL01',
      emailVerified: true,
    })
    const profile = await AcademicProfile.create({
      userId: student._id,
      lifeFlowId: 'LF-EMAIL01',
      fullName: 'Email Student',
      enrollmentNumber: 'ENR-EM-1',
      universityName: 'Test Uni',
      degree: 'B.Tech',
      branch: 'CSE',
      currentSemester: 5,
      expectedGraduationYear: 2027,
      onboardingCompleted: true,
      verificationStatus: 'verified',
    })

    const { rawToken, tokenHash } = generateVerificationRequestToken()
    const verRequest = await VerificationRequest.create({
      userId: student._id,
      profileId: profile._id,
      requiredDocuments: ['profile_photo', 'student_id_front', 'resume_cv'],
      requiredProfileFields: [],
      adminInstructions: 'Upload PNG photo, JPG ID, and PDF CV',
      status: 'request_sent',
      expiresAt: new Date(Date.now() + 6 * 60 * 60 * 1000),
    })
    await VerificationToken.create({
      requestId: verRequest._id,
      userId: student._id,
      tokenHash,
      expiresAt: verRequest.expiresAt,
    })

    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02])
    const jpgBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46])
    const pdfV1Bytes = Buffer.from('%PDF-1.4\n%v1-resume\n')
    const pdfV2Bytes = Buffer.from('%PDF-1.4\n%v2-resume-updated\n')

    const uploadFile = async (docType: string, filename: string, mime: string, bytes: Buffer) => {
      const form = new FormData()
      form.append('documentType', docType)
      form.append('file', new File([new Uint8Array(bytes)], filename, { type: mime }))
      return verifyUploadPost(
        new NextRequest(`http://localhost/api/verify/${rawToken}/upload`, { method: 'POST', body: form }),
        { params: Promise.resolve({ token: rawToken }) },
      )
    }

    const resPng = await uploadFile('profile_photo', 'student-photo.png', 'image/png', pngBytes)
    expect(resPng.status).toBe(201)
    const upPng = await resPng.json()

    const resJpg = await uploadFile('student_id_front', 'college-id.jpg', 'image/jpeg', jpgBytes)
    expect(resJpg.status).toBe(201)
    const upJpg = await resJpg.json()

    const resPdf1 = await uploadFile('resume_cv', 'resume-v1.pdf', 'application/pdf', pdfV1Bytes)
    expect(resPdf1.status).toBe(201)
    const upPdf1 = await resPdf1.json()

    const resPdf2 = await uploadFile('resume_cv', 'resume-v2.pdf', 'application/pdf', pdfV2Bytes)
    expect(resPdf2.status).toBe(201)
    const upPdf2 = await resPdf2.json()
    expect(upPdf2.versionNumber).toBe(2)

    const submitRes = await verifySubmitPost(
      new NextRequest(`http://localhost/api/verify/${rawToken}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(submitRes.status).toBe(200)

    // Expired/consumed token rejects subsequent upload
    const lateForm = new FormData()
    lateForm.append('documentType', 'resume_cv')
    lateForm.append('file', new File([new Uint8Array(pdfV2Bytes)], 'late.pdf', { type: 'application/pdf' }))
    const lateRes = await verifyUploadPost(
      new NextRequest(`http://localhost/api/verify/${rawToken}/upload`, { method: 'POST', body: lateForm }),
      { params: Promise.resolve({ token: rawToken }) },
    )
    expect(lateRes.status).toBe(403)

    // Admin review returns submissions with verification_upload documents & preserved original filenames
    const reviewRes = await reviewGet(
      new NextRequest(`http://localhost/api/admin/academic-verification/review/${profile._id}`),
      { params: Promise.resolve({ id: String(profile._id) }) },
    )
    expect(reviewRes.status).toBe(200)
    const reviewData = await reviewRes.json()
    const emailSub = reviewData.submissions.find((s: { submissionId: string }) => s.submissionId.startsWith('VER-REQ-'))
    expect(emailSub).toBeTruthy()
    expect(emailSub.documents.some((d: { originalFilename: string }) => d.originalFilename === 'resume-v2.pdf')).toBe(true)

    // Admin previews PNG, JPG, PDF v2, and older PDF v1, plus downloads original
    const checkServe = async (uploadId: string, mode: 'preview' | 'download', expectedMime: string, expectedBytes: Buffer, expectedName: string) => {
      const res = await adminDocGet(
        new NextRequest(`http://localhost/api/admin/academic-verification/documents/${uploadId}?profileId=${profile._id}&source=verification_upload&mode=${mode}`),
        { params: Promise.resolve({ docId: uploadId }) },
      )
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe(expectedMime)
      expect(res.headers.get('content-disposition')).toContain(expectedName)
      expect(Buffer.from(await res.arrayBuffer())).toEqual(expectedBytes)
    }

    await checkServe(upPng.uploadId, 'preview', 'image/png', pngBytes, 'student-photo.png')
    await checkServe(upJpg.uploadId, 'preview', 'image/jpeg', jpgBytes, 'college-id.jpg')
    await checkServe(upPdf2.uploadId, 'preview', 'application/pdf', pdfV2Bytes, 'resume-v2.pdf')
    await checkServe(upPdf2.uploadId, 'download', 'application/pdf', pdfV2Bytes, 'resume-v2.pdf')
    await checkServe(upPdf1.uploadId, 'preview', 'application/pdf', pdfV1Bytes, 'resume-v1.pdf')
  })
})
