import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'
import {
  decryptVaultBuffer,
  unwrapDocumentDek,
  verifyVaultAccessTicket,
} from '@/lib/vault/crypto'
import { detectVaultPlatform, recordVaultAccess } from '@/lib/vault/service'
import { readEncryptedVaultBlob } from '@/lib/vault/storage'

export const dynamic = 'force-dynamic'

export async function GET(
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
      deleted: false,
    }).select('+wrappedDek')

    if (!doc || !doc.wrappedDek) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const platform = detectVaultPlatform(req.headers)
    const mode = req.nextUrl.searchParams.get('mode') === 'inline' ? 'inline' : 'attachment'

    if (doc.pinProtected) {
      const ticket =
        req.headers.get('x-vault-ticket')?.trim() ||
        req.nextUrl.searchParams.get('ticket')?.trim() ||
        ''
      const ok = verifyVaultAccessTicket(ticket, {
        userId: auth.userId,
        docId: String(doc._id),
        pinVersion: doc.pinVersion ?? 0,
      })
      if (!ok) {
        await recordVaultAccess({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          documentId: String(doc._id),
          action: mode === 'inline' ? 'preview' : 'download',
          outcome: 'denied',
          platform,
          reason: 'pin_unlock_required',
        })
        return NextResponse.json(
          { error: 'Document PIN verification required.', code: 'VAULT_PIN_REQUIRED' },
          { status: 403 },
        )
      }
    }

    if (doc.folderId) {
      const folder = await VaultFolder.findOne({
        _id: doc.folderId,
        userId: uid,
        deleted: false,
      })
        .select('pinProtected pinVersion')
        .lean<{ pinProtected?: boolean; pinVersion?: number } | null>()

      if (folder?.pinProtected) {
        const folderTicket =
          req.headers.get('x-vault-folder-ticket')?.trim() ||
          req.nextUrl.searchParams.get('folderTicket')?.trim() ||
          ''
        const folderOk = verifyVaultAccessTicket(folderTicket, {
          userId: auth.userId,
          folderId: String(doc.folderId),
          pinVersion: folder.pinVersion ?? 0,
        })
        if (!folderOk) {
          await recordVaultAccess({
            userId: auth.userId,
            lifeFlowId: auth.lifeFlowId,
            documentId: String(doc._id),
            folderId: String(doc.folderId),
            action: mode === 'inline' ? 'preview' : 'download',
            outcome: 'denied',
            platform,
            reason: 'folder_pin_unlock_required',
          })
          return NextResponse.json(
            { error: 'Parent folder PIN verification required.', code: 'VAULT_FOLDER_PIN_REQUIRED' },
            { status: 403 },
          )
        }
      }
    }

    const dek = unwrapDocumentDek(doc.wrappedDek)
    const encryptedEnvelope = await readEncryptedVaultBlob({
      userId: auth.userId,
      storageKey: doc.storageKey,
      provider: doc.storageProvider,
    })
    const plaintext = decryptVaultBuffer(encryptedEnvelope, dek)

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      documentId: String(doc._id),
      action: mode === 'inline' ? 'preview' : 'download',
      outcome: 'success',
      platform,
      sizeBytes: plaintext.length,
    })

    const safeDownloadName = doc.originalFilename.replace(/["\\\r\n]/g, '_')
    return new NextResponse(new Uint8Array(plaintext), {
      status: 200,
      headers: {
        'Content-Type': doc.mimeType || 'application/octet-stream',
        'Content-Length': String(plaintext.length),
        'Content-Disposition': `${mode}; filename="${safeDownloadName}"`,
        'Cache-Control': 'private, no-store, no-cache, must-revalidate',
        Pragma: 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Content-Security-Policy': "sandbox; default-src 'none'",
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
