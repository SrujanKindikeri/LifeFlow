import { NextRequest, NextResponse } from 'next/server'
import bcrypt from 'bcryptjs'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultPinLimit } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import { resolveClientIp } from '@/lib/ip'
import User from '@/models/User'
import VaultFolder from '@/models/VaultFolder'
import { hashVaultPin, validateVaultPinFormat, verifyVaultPin } from '@/lib/vault/crypto'
import { detectVaultPlatform, recordVaultAccess } from '@/lib/vault/service'

export const dynamic = 'force-dynamic'

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Folder not found.' }, { status: 404 })
    }

    const ip = resolveClientIp(req).ip
    const limit = checkVaultPinLimit(ip, auth.userId, `folder:${id}`)
    if (!limit.allowed) {
      return NextResponse.json(
        { error: 'Too many folder PIN attempts. Please wait 15 minutes.' },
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
      return NextResponse.json({ error: 'Invalid folder PIN action.' }, { status: 400 })
    }

    await connectDB()
    const folder = await VaultFolder.findOne({
      _id: new mongoose.Types.ObjectId(id),
      userId: new mongoose.Types.ObjectId(auth.userId),
      deleted: false,
    }).select('+pinHash')

    if (!folder) {
      return NextResponse.json({ error: 'Folder not found.' }, { status: 404 })
    }

    const platform = detectVaultPlatform(req.headers)
    if (folder.pinProtected) {
      let authorized = false
      if (typeof body.currentPin === 'string' && folder.pinHash) {
        authorized = verifyVaultPin(body.currentPin, folder.pinHash)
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
          folderId: String(folder._id),
          action: 'unlock_failed',
          outcome: 'denied',
          platform,
          reason: 'invalid_folder_pin_on_modify',
        })
        return NextResponse.json(
          { error: 'Current folder PIN or account password is incorrect.' },
          { status: 403 },
        )
      }
    }

    if (action === 'set' || action === 'change') {
      const pinErr = validateVaultPinFormat(body.newPin ?? '')
      if (pinErr) {
        return NextResponse.json({ error: pinErr }, { status: 400 })
      }
      folder.pinHash = hashVaultPin(body.newPin!)
      folder.pinProtected = true
      folder.pinVersion = (folder.pinVersion ?? 0) + 1
      await folder.save()

      await recordVaultAccess({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        folderId: String(folder._id),
        action: action === 'set' ? 'pin_set' : 'pin_changed',
        outcome: 'success',
        platform,
      })
    } else {
      folder.pinHash = null
      folder.pinProtected = false
      folder.pinVersion = (folder.pinVersion ?? 0) + 1
      await folder.save()

      await recordVaultAccess({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        folderId: String(folder._id),
        action: 'pin_removed',
        outcome: 'success',
        platform,
      })
    }

    return NextResponse.json({
      folder: {
        id: String(folder._id),
        name: folder.name,
        parentId: folder.parentId ? String(folder.parentId) : null,
        color: folder.color,
        pinProtected: folder.pinProtected,
        pinVersion: folder.pinVersion,
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
