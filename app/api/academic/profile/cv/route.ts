import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultUploadLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import {
  decryptVaultBuffer,
  encryptVaultBuffer,
  generateDocumentDek,
  unwrapDocumentDek,
  wrapDocumentDek,
} from '@/lib/vault/crypto'
import {
  detectVaultPlatform,
  recordVaultAccess,
  serializeVaultDocument,
} from '@/lib/vault/service'
import {
  readEncryptedVaultBlob,
  writeEncryptedVaultBlob,
} from '@/lib/vault/storage'
import { assertStudentUploadAllowed } from '@/lib/academic/submission-lock'
import AcademicProfile from '@/models/AcademicProfile'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

export const dynamic = 'force-dynamic'

const MAX_CV_BYTES = 5 * 1024 * 1024 // 5 MB
const ALLOWED_CV_EXT = new Set(['pdf', 'doc', 'docx'])
const ALLOWED_CV_MIMES = new Set([
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
])

async function getOrCreateCvFolder(userId: string, lifeFlowId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  let folder = await VaultFolder.findOne({
    userId: uid,
    name: 'Academic CVs',
    deleted: false,
  })
  if (!folder) {
    folder = await VaultFolder.create({
      userId: uid,
      lifeFlowId,
      name: 'Academic CVs',
      parentId: null,
      color: '#0EA5E9',
    })
  }
  return folder
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId: auth.userId })
      .select('cvVaultDocId cvVersionHistory')
      .lean()

    if (!profile?.cvVaultDocId) {
      return NextResponse.json({ cv: null, versionHistory: [] })
    }

    const doc = await VaultDocument.findOne({
      _id: profile.cvVaultDocId,
      userId: new mongoose.Types.ObjectId(auth.userId),
      deleted: false,
    }).select('+wrappedDek')

    if (!doc || !doc.wrappedDek) {
      return NextResponse.json({ cv: null, versionHistory: profile.cvVersionHistory ?? [] })
    }

    const download = req.nextUrl.searchParams.get('download') === '1'
    const preview = req.nextUrl.searchParams.get('preview') === '1'

    if (download || preview) {
      const encryptedEnvelope = await readEncryptedVaultBlob({
        userId: auth.userId,
        storageKey: doc.storageKey,
        provider: doc.storageProvider,
      })
      const dek = unwrapDocumentDek(doc.wrappedDek)
      const plaintext = decryptVaultBuffer(encryptedEnvelope, dek)

      await recordVaultAccess({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        documentId: String(doc._id),
        action: download ? 'download' : 'preview',
        outcome: 'success',
        platform: detectVaultPlatform(req.headers),
        sizeBytes: plaintext.length,
      })

      return new NextResponse(new Uint8Array(plaintext), {
        status: 200,
        headers: {
          'Content-Type': doc.mimeType,
          'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${encodeURIComponent(doc.originalFilename)}"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    return NextResponse.json({
      cv: serializeVaultDocument(doc.toObject() as never, false),
      versionHistory: (profile.cvVersionHistory ?? []).map((v) => ({
        vaultDocumentId: String(v.vaultDocumentId),
        filename: v.filename,
        uploadedAt: v.uploadedAt instanceof Date ? v.uploadedAt.toISOString() : String(v.uploadedAt),
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const rate = checkVaultUploadLimit(resolveClientIp(req).ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Upload rate limit exceeded. Try again shortly.' }, { status: 429 })
    }

    const formData = await req.formData()
    const file = formData.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'CV file is required.' }, { status: 400 })
    }
    if (file.size <= 0 || file.size > MAX_CV_BYTES) {
      return NextResponse.json({ error: 'CV must be between 1 byte and 5 MB.' }, { status: 400 })
    }

    const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (!ALLOWED_CV_EXT.has(ext) || (file.type && !ALLOWED_CV_MIMES.has(file.type))) {
      return NextResponse.json({ error: 'Only PDF, DOC, and DOCX files are allowed for CVs.' }, { status: 400 })
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId: auth.userId })
    if (!profile) {
      return NextResponse.json({ error: 'Save your Academic Profile before uploading a CV.' }, { status: 404 })
    }
    const lock = await assertStudentUploadAllowed(profile)
    if (!lock.allowed) {
      return NextResponse.json({ error: lock.reason, code: 'SUBMISSION_LOCKED' }, { status: 403 })
    }

    const folder = await getOrCreateCvFolder(auth.userId, auth.lifeFlowId)
    const dek = generateDocumentDek()
    const encryptedEnvelope = encryptVaultBuffer(buffer, dek)
    const wrappedDek = wrapDocumentDek(dek)
    const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex')
    const storageKey = `vf_${crypto.randomBytes(18).toString('hex')}`

    const storageProvider = await writeEncryptedVaultBlob({
      userId: auth.userId,
      storageKey,
      encryptedBuffer: encryptedEnvelope,
    })

    const mimeType =
      file.type || (ext === 'pdf' ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document')

    const vaultDoc = await VaultDocument.create({
      userId: new mongoose.Types.ObjectId(auth.userId),
      lifeFlowId: auth.lifeFlowId,
      folderId: folder._id,
      title: `CV — ${profile.fullName || file.name}`,
      description: 'Academic & Placement CV (shared with Document Vault)',
      originalFilename: file.name,
      mimeType,
      extension: ext,
      sizeBytes: buffer.length,
      encryptedSizeBytes: encryptedEnvelope.length,
      checksumSha256,
      storageProvider,
      storageKey,
      wrappedDek,
      tags: ['cv', 'academic', 'placement'],
      deleted: false,
    })

    profile.cvVaultDocId = vaultDoc._id
    profile.cvVersionHistory = [
      ...(profile.cvVersionHistory ?? []),
      { vaultDocumentId: vaultDoc._id, filename: file.name, uploadedAt: new Date() },
    ].slice(-10)
    await profile.save()

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      documentId: String(vaultDoc._id),
      folderId: String(folder._id),
      action: 'upload',
      outcome: 'success',
      platform: detectVaultPlatform(req.headers),
      sizeBytes: buffer.length,
    })

    return NextResponse.json({
      cv: serializeVaultDocument(vaultDoc.toObject() as never, false),
      versionHistory: profile.cvVersionHistory.map((v) => ({
        vaultDocumentId: String(v.vaultDocumentId),
        filename: v.filename,
        uploadedAt: v.uploadedAt.toISOString(),
      })),
    }, { status: 201 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
