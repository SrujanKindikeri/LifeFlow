import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'
import {
  detectVaultPlatform,
  getUserVaultUsage,
  recordVaultAccess,
  serializeVaultDocument,
} from '@/lib/vault/service'
import { deleteEncryptedVaultBlob } from '@/lib/vault/storage'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }
    await connectDB()
    const doc = await VaultDocument.findOne({
      _id: new mongoose.Types.ObjectId(id),
      userId: new mongoose.Types.ObjectId(auth.userId),
      deleted: false,
    })
      .select('+textPreview')
      .lean()

    if (!doc) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    let folderPinProtected = false
    if (doc.folderId) {
      const folder = await VaultFolder.findOne({
        _id: doc.folderId,
        userId: new mongoose.Types.ObjectId(auth.userId),
        deleted: false,
      })
        .select('pinProtected')
        .lean<{ pinProtected?: boolean } | null>()
      folderPinProtected = Boolean(folder?.pinProtected)
    }

    return NextResponse.json({
      document: serializeVaultDocument(doc as never, folderPinProtected),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const body = (await req.json().catch(() => ({}))) as {
      title?: unknown
      description?: unknown
      tags?: unknown
      folderId?: unknown
      isFavorite?: unknown
    }

    await connectDB()
    const uid = new mongoose.Types.ObjectId(auth.userId)
    const doc = await VaultDocument.findOne({
      _id: new mongoose.Types.ObjectId(id),
      userId: uid,
      deleted: false,
    })

    if (!doc) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const platform = detectVaultPlatform(req.headers)
    let action: 'rename' | 'move' | 'favorite' = 'rename'

    if (typeof body.isFavorite === 'boolean') {
      doc.isFavorite = body.isFavorite
      action = 'favorite'
    }

    if (typeof body.title === 'string') {
      const clean = body.title.trim()
      if (!clean) {
        return NextResponse.json({ error: 'Document name cannot be empty.' }, { status: 400 })
      }
      doc.title = clean.slice(0, 180)
    }

    if (typeof body.description === 'string') {
      doc.description = body.description.trim().slice(0, 1000)
    }

    if (Array.isArray(body.tags)) {
      doc.tags = Array.from(
        new Set(
          body.tags
            .filter((t): t is string => typeof t === 'string')
            .map((t) => t.trim().toLowerCase())
            .filter((t) => t.length > 0 && t.length <= 32),
        ),
      ).slice(0, 12)
    }

    let folderPinProtected = false
    if (body.folderId !== undefined) {
      action = 'move'
      if (body.folderId === null || body.folderId === '' || body.folderId === 'root') {
        doc.folderId = null
      } else if (typeof body.folderId === 'string' && mongoose.Types.ObjectId.isValid(body.folderId)) {
        const folder = await VaultFolder.findOne({
          _id: new mongoose.Types.ObjectId(body.folderId),
          userId: uid,
          deleted: false,
        })
          .select('pinProtected')
          .lean<{ pinProtected?: boolean } | null>()
        if (!folder) {
          return NextResponse.json({ error: 'Destination folder not found.' }, { status: 404 })
        }
        doc.folderId = new mongoose.Types.ObjectId(body.folderId)
        folderPinProtected = Boolean(folder.pinProtected)
      } else {
        return NextResponse.json({ error: 'Invalid folder reference.' }, { status: 400 })
      }
    } else if (doc.folderId) {
      const folder = await VaultFolder.findOne({
        _id: doc.folderId,
        userId: uid,
        deleted: false,
      })
        .select('pinProtected')
        .lean<{ pinProtected?: boolean } | null>()
      folderPinProtected = Boolean(folder?.pinProtected)
    }

    await doc.save()
    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      documentId: String(doc._id),
      action,
      outcome: 'success',
      platform,
    })

    return NextResponse.json({
      document: serializeVaultDocument(doc, folderPinProtected),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const permanent = req.nextUrl.searchParams.get('permanent') === 'true'
    await connectDB()
    const doc = await VaultDocument.findOne({
      _id: new mongoose.Types.ObjectId(id),
      userId: new mongoose.Types.ObjectId(auth.userId),
      ...(permanent ? {} : { deleted: false }),
    })

    if (!doc) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    if (permanent) {
      await deleteEncryptedVaultBlob({
        userId: auth.userId,
        storageKey: doc.storageKey,
        provider: doc.storageProvider,
      })
      await VaultDocument.deleteOne({ _id: doc._id, userId: new mongoose.Types.ObjectId(auth.userId) })

      await recordVaultAccess({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        documentId: String(doc._id),
        action: 'permanent_delete',
        outcome: 'success',
        platform: detectVaultPlatform(req.headers),
        sizeBytes: doc.sizeBytes,
      })
    } else {
      // Soft delete: move to Recently Deleted while preserving encrypted blob for restore;
      // increment pinVersion so any outstanding unlock tickets fail immediately.
      doc.deleted = true
      doc.deletedAt = new Date()
      doc.pinVersion = (doc.pinVersion ?? 0) + 1
      await doc.save()

      await recordVaultAccess({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        documentId: String(doc._id),
        action: 'delete',
        outcome: 'success',
        platform: detectVaultPlatform(req.headers),
        sizeBytes: doc.sizeBytes,
      })
    }

    const usage = await getUserVaultUsage(auth.userId, auth.lifeFlowId)
    return NextResponse.json({ ok: true, usage })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
