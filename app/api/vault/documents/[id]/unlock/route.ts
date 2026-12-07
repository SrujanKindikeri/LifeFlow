import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultPinLimit } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import { resolveClientIp } from '@/lib/ip'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'
import { signVaultAccessTicket, verifyVaultAccessTicket, verifyVaultPin } from '@/lib/vault/crypto'
import {
  detectVaultPlatform,
  getUserVaultSettings,
  recordVaultAccess,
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

    const ip = resolveClientIp(req).ip
    const limit = checkVaultPinLimit(ip, auth.userId, id)
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Too many incorrect PIN attempts. Please wait 15 minutes.' },
        { status: 429 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as { pin?: string }
    const pin = typeof body.pin === 'string' ? body.pin : ''

    await connectDB()
    const doc = await VaultDocument.findOne({
      _id: new mongoose.Types.ObjectId(id),
      userId: new mongoose.Types.ObjectId(auth.userId),
      deleted: false,
    }).select('+pinHash +textPreview pinProtected pinVersion folderId')

    if (!doc) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const platform = detectVaultPlatform(req.headers)
    if (doc.folderId) {
      const folder = await VaultFolder.findOne({
        _id: doc.folderId,
        userId: new mongoose.Types.ObjectId(auth.userId),
        deleted: false,
      })
        .select('pinProtected pinVersion')
        .lean<{ pinProtected?: boolean; pinVersion?: number } | null>()

      if (folder?.pinProtected) {
        const folderTicket = req.headers.get('x-vault-folder-ticket')?.trim() || ''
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
            action: 'unlock_failed',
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

    if (doc.pinProtected) {
      const ok = Boolean(doc.pinHash && verifyVaultPin(pin, doc.pinHash))
      if (!ok) {
        await recordVaultAccess({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          documentId: String(doc._id),
          action: 'unlock_failed',
          outcome: 'denied',
          platform,
          reason: 'invalid_pin',
        })
        return NextResponse.json(
          { error: 'Incorrect document PIN.', remainingAttempts: limit.remaining },
          { status: 403 },
        )
      }
    }

    const settings = await getUserVaultSettings(auth.userId, auth.lifeFlowId)
    const ttlSeconds = Math.min(Math.max(settings.autoLockMinutes * 60, 60), 3600)
    const ticket = signVaultAccessTicket({
      userId: auth.userId,
      docId: String(doc._id),
      pinVersion: doc.pinVersion ?? 0,
      ttlSeconds,
    })

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      documentId: String(doc._id),
      action: 'unlock_success',
      outcome: 'success',
      platform,
    })

    return NextResponse.json({
      unlocked: true,
      ticket,
      expiresInSeconds: ttlSeconds,
      textPreview: doc.textPreview ?? null,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
