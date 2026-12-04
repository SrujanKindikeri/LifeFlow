import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import VaultAccessLog from '@/models/VaultAccessLog'
import VaultSetting from '@/models/VaultSetting'
import {
  detectVaultPlatform,
  getUserVaultUsage,
  recordVaultAccess,
} from '@/lib/vault/service'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()
    const [usage, recentLogs] = await Promise.all([
      getUserVaultUsage(auth.userId, auth.lifeFlowId),
      VaultAccessLog.find({ userId: new mongoose.Types.ObjectId(auth.userId) })
        .sort({ createdAt: -1 })
        .limit(25)
        .select('action outcome platform reason sizeBytes createdAt documentId folderId')
        .lean(),
    ])
    return NextResponse.json({ usage, recentLogs })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = (await req.json().catch(() => ({}))) as { autoLockMinutes?: number }
    const minutes = Number(body.autoLockMinutes)
    if (!Number.isFinite(minutes) || minutes < 1 || minutes > 60) {
      return NextResponse.json(
        { error: 'Vault auto-lock must be between 1 and 60 minutes.' },
        { status: 400 },
      )
    }

    await connectDB()
    await VaultSetting.findOneAndUpdate(
      { userId: new mongoose.Types.ObjectId(auth.userId) },
      {
        $set: { autoLockMinutes: Math.round(minutes) },
        $setOnInsert: { lifeFlowId: auth.lifeFlowId },
      },
      { upsert: true },
    )

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      action: 'settings_updated',
      outcome: 'success',
      platform: detectVaultPlatform(req.headers),
    })

    const usage = await getUserVaultUsage(auth.userId, auth.lifeFlowId)
    return NextResponse.json({ usage })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
