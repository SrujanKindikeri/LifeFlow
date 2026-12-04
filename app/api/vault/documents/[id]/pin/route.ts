import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultPinLimit } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import { resolveClientIp } from '@/lib/ip'
import User from '@/models/User'
import VaultDocument from '@/models/VaultDocument'
import { hashVaultPin, validateVaultPinFormat, verifyVaultPin } from '@/lib/vault/crypto'
import { detectVaultPlatform, recordVaultAccess, serializeVaultDocument } from '@/lib/vault/service'

export const dynamic = 'force-dynamic'

/**
 * POST /api/vault/documents/[id]/pin
 * Actions:
 *   { action: 'set', newPin }                        — requires accountPassword or non-protected doc
 *   { action: 'change', currentPin?, accountPassword?, newPin }
 *   { action: 'remove', currentPin?, accountPassword? }
 */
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
        { error: 'Too many PIN verification attempts. Please wait 15 minutes.' },
        { status: 429 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: string
      currentPin?: string
      newPin?: string
      accountPassword?: string
    }

    const action = body.action
    if (!action || !['set', 'change', 'remove'].includes(action)) {
      return NextResponse.json({ error: 'Invalid PIN action.' }, { status: 400 })
    }

    await connectDB()
    const doc = await VaultDocument.findOne({
      _id: new mongoose.Types.ObjectId(id),
      userId: new mongoose.Types.ObjectId(auth.userId),
      deleted: false,
    }).select('+pinHash +textPreview')

    if (!doc) {
      return NextResponse.json({ error: 'Document not found.' }, { status: 404 })
    }

    const platform = detectVaultPlatform(req.headers)

    // Verify authorization when doc already has a PIN OR when setting with accountPassword
    if (doc.pinProtected) {
      let authorized = false
      if (typeof body.currentPin === 'string' && doc.pinHash) {
        authorized = verifyVaultPin(body.currentPin, doc.pinHash)
      }
      if (!authorized && typeof body.accountPassword === 'string' && body.accountPassword) {
        const user = await User.findById(auth.userId)
          .select('passwordHash')
          .lean<{ passwordHash?: string } | null>()
        if (user?.passwordHash) {
          authorized = await bcrypt.compare(body.accountPassword, user.passwordHash)
        }
      }
      if (!authorized) {
        await recordVaultAccess({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          documentId: String(doc._id),
          action: 'unlock_failed',
          outcome: 'denied',
          platform,
          reason: 'invalid_pin_on_modify',
        })
        return NextResponse.json(
          { error: 'Current document PIN or account password is incorrect.' },
          { status: 403 },
        )
      }
    }

    if (action === 'set' || action === 'change') {
      const pinErr = validateVaultPinFormat(body.newPin ?? '')
      if (pinErr) {
        return NextResponse.json({ error: pinErr }, { status: 400 })
      }
      doc.pinHash = hashVaultPin(body.newPin!)
      doc.pinProtected = true
      doc.pinVersion = (doc.pinVersion ?? 0) + 1
      await doc.save()

      await recordVaultAccess({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        documentId: String(doc._id),
        action: action === 'set' ? 'pin_set' : 'pin_changed',
        outcome: 'success',
        platform,
      })
    } else {
      doc.pinHash = null
      doc.pinProtected = false
      doc.pinVersion = (doc.pinVersion ?? 0) + 1
      await doc.save()

      await recordVaultAccess({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        documentId: String(doc._id),
        action: 'pin_removed',
        outcome: 'success',
        platform,
      })
    }

    return NextResponse.json({
      document: serializeVaultDocument(doc),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
