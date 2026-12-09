import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultUploadLimit } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import { resolveClientIp } from '@/lib/ip'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'
import {
  encryptVaultBuffer,
  generateDocumentDek,
  hashVaultPin,
  validateVaultPinFormat,
  wrapDocumentDek,
} from '@/lib/vault/crypto'
import {
  detectVaultPlatform,
  getUserVaultUsage,
  recordVaultAccess,
  serializeVaultDocument,
} from '@/lib/vault/service'
import { deleteEncryptedVaultBlob, writeEncryptedVaultBlob } from '@/lib/vault/storage'
import { validateVaultUploadFile } from '@/lib/vault/validation'
import { enforceFeatureEnabled } from '@/lib/features/server'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()
    const blocked = await enforceFeatureEnabled({ userId: auth.userId, lifeFlowId: auth.lifeFlowId, featureKey: 'vault', headers: req.headers })
    if (blocked) return blocked

    const { searchParams } = req.nextUrl
    const q = searchParams.get('q')?.trim() ?? ''
    const folderId = searchParams.get('folderId')?.trim() ?? ''
    const tag = searchParams.get('tag')?.trim().toLowerCase() ?? ''
    const ext = searchParams.get('extension')?.trim().toLowerCase() ?? ''
    const view = searchParams.get('view')?.trim().toLowerCase() ?? ''
    const deletedParam = searchParams.get('deleted') === 'true' || view === 'trash'
    const favoriteParam = searchParams.get('favorite') === 'true' || view === 'favorites'
    const sortBy = searchParams.get('sort')?.trim().toLowerCase() ?? 'date'
    const sortOrder = searchParams.get('order')?.trim().toLowerCase() === 'asc' ? 1 : -1
    const page = Math.max(1, parseInt(searchParams.get('page') ?? '1', 10) || 1)
    const limit = Math.min(200, Math.max(1, parseInt(searchParams.get('limit') ?? '100', 10) || 100))
    const skip = (page - 1) * limit

    const uid = new mongoose.Types.ObjectId(auth.userId)
    const filter: Record<string, unknown> = { userId: uid, deleted: deletedParam }

    if (!deletedParam) {
      if (folderId === 'root') {
        filter.folderId = null
      } else if (folderId && mongoose.Types.ObjectId.isValid(folderId)) {
        filter.folderId = new mongoose.Types.ObjectId(folderId)
      }
      if (favoriteParam) {
        filter.isFavorite = true
      }
    }

    if (tag) {
      filter.tags = tag
    }
    if (ext) {
      filter.extension = ext
    }
    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      filter.$or = [
        { title: { $regex: escaped, $options: 'i' } },
        { originalFilename: { $regex: escaped, $options: 'i' } },
        { description: { $regex: escaped, $options: 'i' } },
        { tags: { $regex: escaped, $options: 'i' } },
      ]
    }

    const sortSpec: Record<string, 1 | -1> =
      sortBy === 'name'
        ? { title: sortOrder, updatedAt: -1 }
        : sortBy === 'type'
          ? { extension: sortOrder, title: 1 }
          : sortBy === 'size'
            ? { sizeBytes: sortOrder, updatedAt: -1 }
            : deletedParam
              ? { deletedAt: sortOrder, updatedAt: -1 }
              : { updatedAt: sortOrder }

    const [docs, totalCount, folders, usage] = await Promise.all([
      VaultDocument.find(filter)
        .select('+textPreview')
        .sort(sortSpec)
        .skip(skip)
        .limit(limit)
        .lean(),
      VaultDocument.countDocuments(filter),
      VaultFolder.find({ userId: uid, deleted: false }).sort({ name: 1 }).lean(),
      getUserVaultUsage(auth.userId, auth.lifeFlowId),
    ])

    const folderPinMap = new Map<string, boolean>()
    for (const f of folders) {
      folderPinMap.set(String(f._id), Boolean(f.pinProtected))
    }

    return NextResponse.json({
      documents: docs.map((d) =>
        serializeVaultDocument(
          d as never,
          d.folderId ? (folderPinMap.get(String(d.folderId)) ?? false) : false,
        ),
      ),
      folders: folders.map((f) => ({
        id: String(f._id),
        name: f.name,
        parentId: f.parentId ? String(f.parentId) : null,
        color: f.color,
        pinProtected: Boolean(f.pinProtected),
        pinVersion: f.pinVersion ?? 0,
        createdAt: f.createdAt instanceof Date ? f.createdAt.toISOString() : String(f.createdAt),
      })),
      usage,
      pagination: {
        page,
        limit,
        totalCount,
        hasMore: skip + docs.length < totalCount,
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
      return NextResponse.json(
        { error: 'Too many vault uploads. Please try again in a few minutes.' },
        { status: 429 },
      )
    }

    await connectDB()
    const platform = detectVaultPlatform(req.headers)
    const formData = await req.formData()

    const filesRaw = formData.getAll('files')
    const singleFile = formData.get('file')
    const uploadedEntries = [...filesRaw, ...(singleFile ? [singleFile] : [])].filter(
      (entry): entry is File => typeof entry === 'object' && entry !== null && 'arrayBuffer' in entry,
    )

    if (uploadedEntries.length === 0) {
      return NextResponse.json({ error: 'Select at least one file to upload.' }, { status: 400 })
    }
    if (uploadedEntries.length > 10) {
      return NextResponse.json(
        { error: 'Maximum 10 files can be uploaded per batch.' },
        { status: 400 },
      )
    }

    const folderIdRaw = formData.get('folderId')
    let targetFolderId: mongoose.Types.ObjectId | null = null
    let folderPinProtected = false
    if (typeof folderIdRaw === 'string' && folderIdRaw.trim() && folderIdRaw.trim() !== 'root') {
      if (!mongoose.Types.ObjectId.isValid(folderIdRaw.trim())) {
        return NextResponse.json({ error: 'Invalid folder reference.' }, { status: 400 })
      }
      const folder = await VaultFolder.findOne({
        _id: new mongoose.Types.ObjectId(folderIdRaw.trim()),
        userId: new mongoose.Types.ObjectId(auth.userId),
        deleted: false,
      })
        .select('pinProtected')
        .lean<{ pinProtected?: boolean } | null>()
      if (!folder) {
        return NextResponse.json({ error: 'Target folder not found.' }, { status: 404 })
      }
      targetFolderId = new mongoose.Types.ObjectId(folderIdRaw.trim())
      folderPinProtected = Boolean(folder.pinProtected)
    }

    const descriptionRaw = formData.get('description')
    const description =
      typeof descriptionRaw === 'string' ? descriptionRaw.trim().slice(0, 1000) : ''

    const tagsRaw = formData.get('tags')
    const tags =
      typeof tagsRaw === 'string'
        ? Array.from(
            new Set(
              tagsRaw
                .split(',')
                .map((t) => t.trim().toLowerCase())
                .filter((t) => t.length > 0 && t.length <= 32),
            ),
          ).slice(0, 12)
        : []

    const pinRaw = formData.get('pin')
    const optionalPin = typeof pinRaw === 'string' && pinRaw.trim() ? pinRaw.trim() : null
    if (optionalPin) {
      const pinErr = validateVaultPinFormat(optionalPin)
      if (pinErr) {
        return NextResponse.json({ error: pinErr }, { status: 400 })
      }
    }
    const pinHash = optionalPin ? hashVaultPin(optionalPin) : null

    const customTitleRaw = formData.get('title')
    const customTitle =
      typeof customTitleRaw === 'string' && customTitleRaw.trim() && uploadedEntries.length === 1
        ? customTitleRaw.trim().slice(0, 180)
        : null

    let usage = await getUserVaultUsage(auth.userId, auth.lifeFlowId)
    const createdDocs = []
    const rejectedFiles: Array<{ filename: string; reason: string }> = []

    for (const entry of uploadedEntries) {
      const buffer = Buffer.from(await entry.arrayBuffer())
      try {
        const validated = validateVaultUploadFile(entry.name || 'document', buffer, entry.type)

        if (usage.usedBytes + buffer.length > usage.quotaBytes) {
          throw new Error('Document Vault storage quota exceeded.')
        }

        const dek = generateDocumentDek()
        const wrappedDek = wrapDocumentDek(dek)
        const encryptedEnvelope = encryptVaultBuffer(buffer, dek)
        const storageKey = `vf_${crypto.randomBytes(18).toString('hex')}`

        const backend = await writeEncryptedVaultBlob({
          userId: auth.userId,
          storageKey,
          encryptedBuffer: encryptedEnvelope,
        })

        let doc
        try {
          doc = await VaultDocument.create({
            userId: new mongoose.Types.ObjectId(auth.userId),
            lifeFlowId: auth.lifeFlowId,
            folderId: targetFolderId,
            title: customTitle ?? validated.filename,
            originalFilename: validated.filename,
            extension: validated.extension,
            mimeType: validated.mimeType,
            sizeBytes: buffer.length,
            encryptedSizeBytes: encryptedEnvelope.length,
            checksumSha256: validated.checksumSha256,
            storageProvider: backend,
            storageKey,
            wrappedDek,
            tags,
            description,
            textPreview: validated.textPreview,
            pinProtected: Boolean(pinHash),
            pinHash,
            pinVersion: pinHash ? 1 : 0,
            deleted: false,
          })
        } catch (dbErr) {
          await deleteEncryptedVaultBlob({
            userId: auth.userId,
            storageKey,
            provider: backend,
          })
          throw dbErr
        }

        usage = {
          ...usage,
          usedBytes: usage.usedBytes + buffer.length,
          documentCount: usage.documentCount + 1,
        }

        await recordVaultAccess({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          documentId: String(doc._id),
          folderId: targetFolderId ? String(targetFolderId) : null,
          action: 'upload',
          outcome: 'success',
          platform,
          sizeBytes: buffer.length,
        })

        createdDocs.push(serializeVaultDocument(doc, folderPinProtected))
      } catch (fileErr) {
        const reason = fileErr instanceof Error ? fileErr.message : 'Invalid document'
        rejectedFiles.push({
          filename: entry.name || 'document',
          reason,
        })
        await recordVaultAccess({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          action: 'upload_rejected',
          outcome: 'denied',
          platform,
          reason: reason.slice(0, 180),
          sizeBytes: buffer.length,
        })
      }
    }

    if (createdDocs.length === 0) {
      return NextResponse.json(
        {
          error: rejectedFiles[0]?.reason ?? 'All files failed validation.',
          rejectedFiles,
        },
        { status: 400 },
      )
    }

    const latestUsage = await getUserVaultUsage(auth.userId, auth.lifeFlowId)
    return NextResponse.json(
      {
        documents: createdDocs,
        rejectedFiles,
        usage: latestUsage,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
