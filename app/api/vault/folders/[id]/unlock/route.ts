import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { checkVaultPinLimit } from '@/lib/auth/rate-limit'
import { connectDB } from '@/lib/db'
import { resolveClientIp } from '@/lib/ip'
import VaultFolder from '@/models/VaultFolder'
import { signVaultAccessTicket, verifyVaultPin } from '@/lib/vault/crypto'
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

    const body = (await req.json().catch(() => ({}))) as { pin?: string }
    const pin = typeof body.pin === 'string' ? body.pin : ''

    await connectDB()
    const folder = await VaultFolder.findOne({
      _id: new mongoose.Types.ObjectId(id),
      userId: new mongoose.Types.ObjectId(auth.userId),
      deleted: false,
    }).select('+pinHash pinProtected pinVersion')

    if (!folder) {
      return NextResponse.json({ error: 'Folder not found.' }, { status: 404 })
    }

    const platform = detectVaultPlatform(req.headers)
    if (folder.pinProtected) {
      const ok = Boolean(folder.pinHash && verifyVaultPin(pin, folder.pinHash))
      if (!ok) {
        await recordVaultAccess({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          folderId: String(folder._id),
          action: 'unlock_failed',
          outcome: 'denied',
          platform,
          reason: 'invalid_folder_pin',
        })
        return NextResponse.json({ error: 'Incorrect folder PIN.' }, { status: 403 })
      }
    }

    const settings = await getUserVaultSettings(auth.userId, auth.lifeFlowId)
    const ttlSeconds = Math.min(Math.max(settings.autoLockMinutes * 60, 60), 3600)
    const folderTicket = signVaultAccessTicket({
      userId: auth.userId,
      folderId: String(folder._id),
      pinVersion: folder.pinVersion ?? 0,
      ttlSeconds,
    })

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      folderId: String(folder._id),
      action: 'unlock_success',
      outcome: 'success',
      platform,
    })

    return NextResponse.json({
      unlocked: true,
      folderTicket,
      expiresInSeconds: ttlSeconds,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
