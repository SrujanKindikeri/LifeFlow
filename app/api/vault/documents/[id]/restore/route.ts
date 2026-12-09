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

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    await connectDB()
    const uid = new mongoose.Types.ObjectId(auth.userId)
    const doc = await VaultDocument.findOne({
      _id: new mongoose.Types.ObjectId(id),
      userId: uid,
      deleted: true,
    })

    if (!doc) {
      return NextResponse.json({ error: 'Deleted document not found.' }, { status: 404 })
    }

    let folderPinProtected = false
    if (doc.folderId) {
      const folder = await VaultFolder.findOne({
        _id: doc.folderId,
        userId: uid,
        deleted: false,
      })
        .select('pinProtected')
        .lean<{ pinProtected?: boolean } | null>()
      if (!folder) {
        doc.folderId = null
      } else {
        folderPinProtected = Boolean(folder.pinProtected)
      }
    }

    doc.deleted = false
    doc.deletedAt = null
    await doc.save()

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      documentId: String(doc._id),
      action: 'restore',
      outcome: 'success',
      platform: detectVaultPlatform(req.headers),
      sizeBytes: doc.sizeBytes,
    })

    const usage = await getUserVaultUsage(auth.userId, auth.lifeFlowId)
    return NextResponse.json({
      document: serializeVaultDocument(doc, folderPinProtected),
      usage,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
