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
  deleteEncryptedVaultBlob,
  readEncryptedVaultBlob,
  writeEncryptedVaultBlob,
} from '@/lib/vault/storage'
import { validateVaultUploadFile } from '@/lib/vault/validation'
import { assertStudentUploadAllowed, isProfileLocked } from '@/lib/academic/submission-lock'
import AcademicProfile from '@/models/AcademicProfile'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

export const dynamic = 'force-dynamic'

const ALLOWED_ID_CARD_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'pdf'])

async function getOrCreateAcademicIdFolder(userId: string, lifeFlowId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  let folder = await VaultFolder.findOne({
    userId: uid,
    name: 'Academic ID Cards',
    deleted: false,
  })
  if (!folder) {
    folder = await VaultFolder.create({
      userId: uid,
      lifeFlowId,
      name: 'Academic ID Cards',
      parentId: null,
      color: '#4F46E5',
    })
  }
  return folder
}

async function deleteVaultDocSafely(userId: string, docId: mongoose.Types.ObjectId | null | undefined) {
  if (!docId) return
  const doc = await VaultDocument.findOne({ _id: docId, userId: new mongoose.Types.ObjectId(userId), deleted: false })
  if (!doc) return
  doc.deleted = true
  doc.deletedAt = new Date()
  await doc.save()
  if (doc.storageKey) {
    await deleteEncryptedVaultBlob({
      userId,
      storageKey: doc.storageKey,
      provider: doc.storageProvider,
    }).catch(() => {})
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const side = req.nextUrl.searchParams.get('side') === 'back' ? 'back' : 'front'
    const mode = req.nextUrl.searchParams.get('mode') === 'attachment' ? 'attachment' : 'inline'

    await connectDB()
    const profile = await AcademicProfile.findOne({ userId: auth.userId }).lean()
    const docId = side === 'front' ? profile?.idCardFrontDocId : profile?.idCardBackDocId
    if (!docId) {
      return NextResponse.json({ error: 'ID card not uploaded' }, { status: 404 })
    }

    const uid = new mongoose.Types.ObjectId(auth.userId)
    const doc = await VaultDocument.findOne({
      _id: docId,
      userId: uid,
      deleted: false,
    }).select('+wrappedDek')

    if (!doc || !doc.wrappedDek) {
      return NextResponse.json({ error: 'ID card document not found' }, { status: 404 })
    }

    const dek = unwrapDocumentDek(doc.wrappedDek)
    const encryptedEnvelope = await readEncryptedVaultBlob({
      userId: auth.userId,
      storageKey: doc.storageKey,
      provider: doc.storageProvider,
    })
    const plain = decryptVaultBuffer(encryptedEnvelope, dek)

    const platform = detectVaultPlatform(req.headers)
    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      documentId: String(doc._id),
      action: mode === 'inline' ? 'preview' : 'download',
      outcome: 'success',
      platform,
      sizeBytes: plain.length,
    })

    const safeFilename = (doc.originalFilename || `student-id-${side}.${doc.extension}`).replace(/["\\\r\n]/g, '_')
    return new NextResponse(new Uint8Array(plain), {
      status: 200,
      headers: {
        'Content-Type': doc.mimeType || 'application/octet-stream',
        'Content-Disposition': `${mode}; filename="${safeFilename}"`,
        'Content-Length': String(plain.length),
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const ipResult = resolveClientIp(req)
    const rate = checkVaultUploadLimit(ipResult.ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Too many uploads. Please try again shortly.' }, { status: 429 })
    }

    const formData = await req.formData()
    const side = formData.get('side') === 'back' ? 'back' : 'front'
    const file = formData.get('file')
    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'No file selected' }, { status: 400 })
    }

    const buf = Buffer.from(await file.arrayBuffer())
    let validated
    try {
      validated = validateVaultUploadFile(file.name || `student-id-${side}`, buf, file.type)
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : 'Invalid file' }, { status: 400 })
    }

    if (!ALLOWED_ID_CARD_EXTENSIONS.has(validated.extension)) {
      return NextResponse.json(
        { error: 'Only JPG, JPEG, PNG, or PDF files are allowed for Student ID cards' },
        { status: 400 },
      )
    }

    await connectDB()
    const lockProfile = await AcademicProfile.findOne({ userId: auth.userId })
    if (lockProfile) {
      const lock = await assertStudentUploadAllowed(lockProfile)
      if (!lock.allowed) {
        return NextResponse.json({ error: lock.reason, code: 'SUBMISSION_LOCKED' }, { status: 403 })
      }
    }
    const folder = await getOrCreateAcademicIdFolder(auth.userId, auth.lifeFlowId)

    const uid = new mongoose.Types.ObjectId(auth.userId)
    const dek = generateDocumentDek()
    const wrappedDek = wrapDocumentDek(dek)
    const encryptedEnvelope = encryptVaultBuffer(buf, dek)
    const storageKey = `vf_${crypto.randomBytes(18).toString('hex')}`

    const backend = await writeEncryptedVaultBlob({
      userId: auth.userId,
      storageKey,
      encryptedBuffer: encryptedEnvelope,
    })

    const createdDoc = await VaultDocument.create({
      userId: uid,
      lifeFlowId: auth.lifeFlowId,
      folderId: folder._id,
      title: `Student ID Card (${side === 'front' ? 'Front' : 'Back'})`,
      originalFilename: validated.filename,
      description: 'Private Student ID Card uploaded via Academic Profile',
      mimeType: validated.mimeType,
      extension: validated.extension,
      sizeBytes: buf.length,
      encryptedSizeBytes: encryptedEnvelope.length,
      checksumSha256: validated.checksumSha256,
      storageProvider: backend,
      storageKey,
      wrappedDek,
      tags: ['academic', 'student-id', side],
      deleted: false,
    })

    const existingProfile = await AcademicProfile.findOne({ userId: auth.userId })
    const oldDocId = side === 'front' ? existingProfile?.idCardFrontDocId : existingProfile?.idCardBackDocId

    const fieldUpdate = side === 'front' ? { idCardFrontDocId: createdDoc._id } : { idCardBackDocId: createdDoc._id }
    await AcademicProfile.findOneAndUpdate(
      { userId: auth.userId },
      {
        $set: { ...fieldUpdate, lifeFlowId: auth.lifeFlowId },
        $inc: { serverRevision: 1 },
      },
      { upsert: true, setDefaultsOnInsert: true },
    )

    if (oldDocId && String(oldDocId) !== String(createdDoc._id)) {
      await deleteVaultDocSafely(auth.userId, oldDocId)
    }

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      documentId: String(createdDoc._id),
      folderId: String(folder._id),
      action: 'upload',
      outcome: 'success',
      platform: detectVaultPlatform(req.headers),
      sizeBytes: buf.length,
    })

    return NextResponse.json(
      {
        side,
        document: serializeVaultDocument(createdDoc.toObject() as never, false),
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const side = req.nextUrl.searchParams.get('side') === 'back' ? 'back' : 'front'

    await connectDB()
    const profile = await AcademicProfile.findOne({ userId: auth.userId })
    if (!profile) {
      return NextResponse.json({ error: 'Academic profile not found' }, { status: 404 })
    }
    if (isProfileLocked(profile)) {
      return NextResponse.json(
        { error: 'Your academic profile is locked. Changes require administrator approval.', code: 'PROFILE_LOCKED' },
        { status: 403 },
      )
    }

    const oldDocId = side === 'front' ? profile.idCardFrontDocId : profile.idCardBackDocId
    if (side === 'front') profile.idCardFrontDocId = null
    else profile.idCardBackDocId = null
    profile.serverRevision += 1
    await profile.save()

    await deleteVaultDocSafely(auth.userId, oldDocId)
    return NextResponse.json({ deleted: true, side })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
