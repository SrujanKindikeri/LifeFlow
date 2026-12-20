import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { requireVerifiedAcademicProfile } from '@/lib/academic/verification'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultUploadLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { serializeDoc } from '@/lib/academic/server'
import {
  decryptVaultBuffer,
  encryptVaultBuffer,
  generateDocumentDek,
  unwrapDocumentDek,
  wrapDocumentDek,
} from '@/lib/vault/crypto'
import { detectVaultPlatform, getUserVaultUsage, recordVaultAccess } from '@/lib/vault/service'
import { readEncryptedVaultBlob, writeEncryptedVaultBlob } from '@/lib/vault/storage'
import { validateVaultUploadFile } from '@/lib/vault/validation'
import { extractTimetableFromImage } from '@/lib/academic/timetable-ai'
import AcademicTimetableImage from '@/models/AcademicTimetableImage'
import AcademicSemester from '@/models/AcademicSemester'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

export const dynamic = 'force-dynamic'

const ALLOWED_IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'webp', 'pdf'])

async function getOrCreateTimetableFolder(userId: string, lifeFlowId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  let folder = await VaultFolder.findOne({ userId: uid, name: 'Academic Timetable Images', deleted: false })
  if (!folder) {
    folder = await VaultFolder.create({
      userId: uid,
      lifeFlowId,
      name: 'Academic Timetable Images',
      parentId: null,
      color: '#2563EB',
    })
  }
  return folder
}

export async function GET(req: NextRequest) {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified

    const rawMode = req.nextUrl.searchParams.get('raw') === '1' || req.nextUrl.searchParams.get('download') === '1'
    const downloadMode = req.nextUrl.searchParams.get('download') === '1'
    const imageId = req.nextUrl.searchParams.get('imageId')
    const semesterId = req.nextUrl.searchParams.get('semesterId')

    const filter: Record<string, unknown> = { userId: auth.userId }
    if (imageId && mongoose.isValidObjectId(imageId)) {
      filter._id = imageId
    } else if (semesterId && mongoose.isValidObjectId(semesterId)) {
      filter.semesterId = semesterId
    }

    if (rawMode) {
      const img = await AcademicTimetableImage.findOne(filter).sort({ createdAt: -1 }).lean()
      if (!img) {
        return NextResponse.json({ error: 'Timetable image not found' }, { status: 404 })
      }
      const doc = await VaultDocument.findOne({
        _id: img.vaultDocumentId,
        userId: new mongoose.Types.ObjectId(auth.userId),
        deleted: false,
      }).select('+wrappedDek')

      if (!doc || !doc.wrappedDek) {
        return NextResponse.json({ error: 'Stored image file not found' }, { status: 404 })
      }

      const unwrappedDek = unwrapDocumentDek(doc.wrappedDek)
      const cipherBuf = await readEncryptedVaultBlob({
        userId: auth.userId,
        storageKey: doc.storageKey,
        provider: doc.storageProvider,
      })
      const plainBuf = decryptVaultBuffer(cipherBuf, unwrappedDek)

      return new NextResponse(new Uint8Array(plainBuf), {
        status: 200,
        headers: {
          'Content-Type': img.mimeType || 'image/png',
          'Content-Length': String(plainBuf.length),
          'Cache-Control': 'private, no-store',
          'Content-Disposition': `${downloadMode ? 'attachment' : 'inline'}; filename="${encodeURIComponent(img.filename)}"`,
        },
      })
    }

    const images = await AcademicTimetableImage.find(filter).sort({ createdAt: -1 }).limit(10).lean()
    const serialized = images.map(serializeDoc)
    return NextResponse.json({
      image: serialized[0] ?? null,
      images: serialized,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const rate = checkVaultUploadLimit(resolveClientIp(req).ip, auth.userId)
    if (!rate.allowed) {
      return NextResponse.json({ error: 'Too many uploads. Please try again shortly.' }, { status: 429 })
    }

    const formData = await req.formData()
    const file = formData.get('file')
    if (!(file instanceof File) || file.size <= 0) {
      return NextResponse.json({ error: 'Please select a PNG, JPG, or JPEG timetable image.' }, { status: 400 })
    }

    const semesterIdRaw = String(formData.get('semesterId') ?? '').trim()
    const replace = String(formData.get('replace') ?? 'false') === 'true'
    const skipAi = String(formData.get('skipAi') ?? 'false') === 'true'

    const buf = Buffer.from(await file.arrayBuffer())
    let validated
    try {
      validated = validateVaultUploadFile(file.name || 'timetable.png', buf, file.type)
    } catch (e) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : 'Invalid timetable image' },
        { status: 400 },
      )
    }

    if (!ALLOWED_IMAGE_EXTS.has(validated.extension)) {
      return NextResponse.json(
        { error: 'Unsupported format. Please upload a PNG, JPG, JPEG, or PDF file.' },
        { status: 400 },
      )
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified

    const uid = new mongoose.Types.ObjectId(auth.userId)
    let resolvedSemesterId: mongoose.Types.ObjectId | null = null
    if (semesterIdRaw && mongoose.isValidObjectId(semesterIdRaw)) {
      const sem = await AcademicSemester.findOne({ _id: semesterIdRaw, userId: auth.userId }).lean()
      if (!sem) return NextResponse.json({ error: 'Semester not found' }, { status: 404 })
      resolvedSemesterId = new mongoose.Types.ObjectId(semesterIdRaw)
    }

    // Duplicate upload detection
    const existingDup = await AcademicTimetableImage.findOne({
      userId: auth.userId,
      semesterId: resolvedSemesterId,
      sha256: validated.checksumSha256,
    }).lean()

    if (existingDup && !replace) {
      return NextResponse.json({
        image: serializeDoc(existingDup),
        duplicate: true,
        extractedEntries: [],
        warnings: ['This exact timetable image is already uploaded. Use Replace Image to re-upload or re-extract.'],
        aiStatus: existingDup.aiStatus,
        aiProvider: existingDup.aiProvider,
        academicTerm: existingDup.academicTerm ?? '',
      })
    }

    const usage = await getUserVaultUsage(auth.userId, auth.lifeFlowId)
    if (usage.usedBytes + buf.length > usage.quotaBytes) {
      return NextResponse.json({ error: 'Document Vault storage quota exceeded.' }, { status: 400 })
    }

    if (replace) {
      const oldImages = await AcademicTimetableImage.find({
        userId: auth.userId,
        semesterId: resolvedSemesterId,
      }).lean()
      if (oldImages.length > 0) {
        const oldDocIds = oldImages.map((img) => img.vaultDocumentId)
        await VaultDocument.updateMany(
          { _id: { $in: oldDocIds }, userId: uid },
          { $set: { deleted: true } },
        )
        await AcademicTimetableImage.deleteMany({
          _id: { $in: oldImages.map((i) => i._id) },
          userId: auth.userId,
        })
      }
    }

    const folder = await getOrCreateTimetableFolder(auth.userId, auth.lifeFlowId)
    const dek = generateDocumentDek()
    const encryptedEnvelope = encryptVaultBuffer(buf, dek)
    const wrappedDek = wrapDocumentDek(dek)
    const storageKey = `vf_${crypto.randomBytes(18).toString('hex')}`

    const backend = await writeEncryptedVaultBlob({
      userId: auth.userId,
      storageKey,
      encryptedBuffer: encryptedEnvelope,
    })

    const vaultDoc = await VaultDocument.create({
      userId: uid,
      lifeFlowId: auth.lifeFlowId,
      folderId: folder._id,
      title: `Timetable: ${validated.filename}`,
      originalFilename: validated.filename,
      mimeType: validated.mimeType,
      extension: validated.extension,
      sizeBytes: buf.length,
      encryptedSizeBytes: encryptedEnvelope.length,
      checksumSha256: validated.checksumSha256,
      storageProvider: backend,
      storageKey,
      wrappedDek,
      tags: ['timetable-image', 'academic-manager'],
      deleted: false,
    })

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      documentId: String(vaultDoc._id),
      action: 'upload',
      outcome: 'success',
      platform: detectVaultPlatform(req.headers),
    })

    const extraction = skipAi
      ? {
          aiProvider: 'manual',
          aiStatus: 'needs_review' as const,
          academicTerm: '',
          entries: [],
          warnings: [],
          ocrTextPreview: '',
        }
      : await extractTimetableFromImage({
          userId: auth.userId,
          filename: validated.filename,
          mimeType: validated.mimeType,
          buffer: buf,
        })

    const savedImage = await AcademicTimetableImage.create({
      userId: uid,
      lifeFlowId: auth.lifeFlowId,
      semesterId: resolvedSemesterId,
      vaultDocumentId: vaultDoc._id,
      filename: validated.filename,
      mimeType: validated.mimeType,
      sizeBytes: buf.length,
      sha256: validated.checksumSha256,
      academicTerm: extraction.academicTerm,
      aiProvider: extraction.aiProvider,
      aiStatus: extraction.aiStatus,
      aiWarnings: extraction.warnings,
      extractedCount: extraction.entries.length,
    })

    return NextResponse.json(
      {
        image: serializeDoc(savedImage),
        duplicate: false,
        extractedEntries: extraction.entries,
        warnings: extraction.warnings,
        aiStatus: extraction.aiStatus,
        aiProvider: extraction.aiProvider,
        academicTerm: extraction.academicTerm,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const imageId = req.nextUrl.searchParams.get('imageId') ?? ''
    if (!mongoose.isValidObjectId(imageId)) {
      return NextResponse.json({ error: 'Invalid imageId' }, { status: 400 })
    }

    await connectDB()
    const unverified = await requireVerifiedAcademicProfile(auth.userId)
    if (unverified) return unverified

    const img = await AcademicTimetableImage.findOneAndDelete({ _id: imageId, userId: auth.userId })
    if (!img) return NextResponse.json({ error: 'Timetable image not found' }, { status: 404 })

    await VaultDocument.updateOne(
      { _id: img.vaultDocumentId, userId: new mongoose.Types.ObjectId(auth.userId) },
      { $set: { deleted: true } },
    )

    return NextResponse.json({ message: 'Timetable image deleted' })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
