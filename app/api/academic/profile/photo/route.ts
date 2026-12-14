import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultUploadLimit } from '@/lib/auth/rate-limit'
import { resolveClientIp } from '@/lib/ip'
import { sniffVerificationMimeType } from '@/lib/academic/verification-file-sniff'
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
import { isProfileLocked } from '@/lib/academic/submission-lock'
import AcademicProfile from '@/models/AcademicProfile'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

export const dynamic = 'force-dynamic'

const MAX_PHOTO_BYTES = 5 * 1024 * 1024 // 5 MB
const ALLOWED_PHOTO_EXT = new Set(['jpg', 'jpeg', 'png'])
const ALLOWED_PHOTO_MIMES = new Set(['image/jpeg', 'image/png'])

async function getOrCreatePhotoFolder(userId: string, lifeFlowId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  let folder = await VaultFolder.findOne({
    userId: uid,
    name: 'Academic Profile Photos',
    deleted: false,
  })
  if (!folder) {
    folder = await VaultFolder.create({
      userId: uid,
      lifeFlowId,
      name: 'Academic Profile Photos',
      parentId: null,
      color: '#10B981',
    })
  }
  return folder
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId: auth.userId })
      .select('profilePhotoDocId profilePhotoVersionHistory')
      .lean()

    if (!profile?.profilePhotoDocId) {
      return NextResponse.json({ photo: null, versionHistory: [] })
    }

    const doc = await VaultDocument.findOne({
      _id: profile.profilePhotoDocId,
      userId: new mongoose.Types.ObjectId(auth.userId),
      deleted: false,
    }).select('+wrappedDek')

    if (!doc || !doc.wrappedDek) {
      return NextResponse.json({ photo: null, versionHistory: profile.profilePhotoVersionHistory ?? [] })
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
          'Cache-Control': 'private, no-store, no-cache, must-revalidate',
          'X-Content-Type-Options': 'nosniff',
        },
      })
    }

    return NextResponse.json({
      photo: serializeVaultDocument(doc.toObject() as never, false),
      versionHistory: (profile.profilePhotoVersionHistory ?? []).map((v) => ({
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
      return NextResponse.json({ error: 'Profile photograph file is required.' }, { status: 400 })
    }
    if (file.size <= 0 || file.size > MAX_PHOTO_BYTES) {
      return NextResponse.json({ error: 'Profile photograph must be between 1 byte and 5 MB.' }, { status: 400 })
    }

    const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (!ALLOWED_PHOTO_EXT.has(ext) || (file.type && !ALLOWED_PHOTO_MIMES.has(file.type))) {
      return NextResponse.json({ error: 'Only JPG, JPEG, and PNG images are allowed for profile photographs.' }, { status: 400 })
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    const sniffed = sniffVerificationMimeType(buffer)
    if (!sniffed || !ALLOWED_PHOTO_MIMES.has(sniffed)) {
      return NextResponse.json(
        { error: 'File content does not match a valid JPG or PNG image.' },
        { status: 400 },
      )
    }

    await connectDB()
    const profile = await AcademicProfile.findOne({ userId: auth.userId })
    if (!profile) {
      return NextResponse.json({ error: 'Academic profile not found.' }, { status: 404 })
    }
    if (isProfileLocked(profile)) {
      return NextResponse.json(
        { error: 'Your academic profile is locked. Changes require administrator approval.', code: 'PROFILE_LOCKED' },
        { status: 403 },
      )
    }

    const folder = await getOrCreatePhotoFolder(auth.userId, auth.lifeFlowId)
    const dek = generateDocumentDek()
    const encryptedEnvelope = encryptVaultBuffer(buffer, dek)
    const wrappedDek = wrapDocumentDek(dek)
    const checksumSha256 = crypto.createHash('sha256').update(buffer).digest('hex')
    const storageKey = `academic-photo-${crypto.randomUUID()}`

    const storageProvider = await writeEncryptedVaultBlob({
      userId: auth.userId,
      storageKey,
      encryptedBuffer: encryptedEnvelope,
    })

    const safeFilename = (file.name || `profile-photo.${ext}`).replace(/["\\\r\n]/g, '_').slice(0, 200)

    const vaultDoc = await VaultDocument.create({
      userId: new mongoose.Types.ObjectId(auth.userId),
      lifeFlowId: auth.lifeFlowId,
      folderId: folder._id,
      title: `Academic Profile Photo - ${profile.fullName || auth.lifeFlowId}`,
      originalFilename: safeFilename,
      mimeType: sniffed,
      extension: ext,
      sizeBytes: buffer.length,
      encryptedSizeBytes: encryptedEnvelope.length,
      storageKey,
      storageProvider,
      checksumSha256,
      wrappedDek,
      tags: ['academic', 'profile-photo', 'verification'],
      deleted: false,
    })

    const now = new Date()
    profile.profilePhotoDocId = vaultDoc._id
    profile.profilePhotoVersionHistory = [
      ...(profile.profilePhotoVersionHistory ?? []),
      {
        vaultDocumentId: vaultDoc._id,
        filename: safeFilename,
        uploadedAt: now,
      },
    ]

    profile.serverRevision += 1
    await profile.save()

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      documentId: String(vaultDoc._id),
      action: 'upload',
      outcome: 'success',
      platform: detectVaultPlatform(req.headers),
      sizeBytes: buffer.length,
    })

    return NextResponse.json(
      {
        photo: serializeVaultDocument(vaultDoc.toObject() as never, false),
        profilePhotoDocId: String(vaultDoc._id),
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId: auth.userId })
    if (!profile) {
      return NextResponse.json({ error: 'Academic profile not found.' }, { status: 404 })
    }
    if (isProfileLocked(profile)) {
      return NextResponse.json(
        { error: 'Your academic profile is locked. Changes require administrator approval.', code: 'PROFILE_LOCKED' },
        { status: 403 },
      )
    }

    profile.profilePhotoDocId = null
    profile.serverRevision += 1
    await profile.save()

    return NextResponse.json({ ok: true, profilePhotoDocId: null })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
