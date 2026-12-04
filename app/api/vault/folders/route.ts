import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import VaultFolder from '@/models/VaultFolder'
import { hashVaultPin, validateVaultPinFormat } from '@/lib/vault/crypto'
import { detectVaultPlatform, recordVaultAccess } from '@/lib/vault/service'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()
    const folders = await VaultFolder.find({
      userId: new mongoose.Types.ObjectId(auth.userId),
      deleted: false,
    })
      .sort({ name: 1 })
      .lean()

    return NextResponse.json({
      folders: folders.map((f) => ({
        id: String(f._id),
        name: f.name,
        parentId: f.parentId ? String(f.parentId) : null,
        color: f.color,
        pinProtected: Boolean(f.pinProtected),
        pinVersion: f.pinVersion ?? 0,
        createdAt: f.createdAt instanceof Date ? f.createdAt.toISOString() : String(f.createdAt),
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = (await req.json().catch(() => ({}))) as {
      name?: string
      parentId?: string | null
      color?: string
      pin?: string
    }

    const name = typeof body.name === 'string' ? body.name.trim() : ''
    if (!name || name.length > 120) {
      return NextResponse.json(
        { error: 'Folder name is required (max 120 characters).' },
        { status: 400 },
      )
    }

    await connectDB()
    const uid = new mongoose.Types.ObjectId(auth.userId)
    let parentId: mongoose.Types.ObjectId | null = null
    if (body.parentId && mongoose.Types.ObjectId.isValid(body.parentId)) {
      const parent = await VaultFolder.findOne({
        _id: new mongoose.Types.ObjectId(body.parentId),
        userId: uid,
        deleted: false,
      })
        .select('_id')
        .lean()
      if (!parent) {
        return NextResponse.json({ error: 'Parent folder not found.' }, { status: 404 })
      }
      parentId = new mongoose.Types.ObjectId(body.parentId)
    }

    let pinHash: string | null = null
    if (typeof body.pin === 'string' && body.pin.trim()) {
      const err = validateVaultPinFormat(body.pin.trim())
      if (err) {
        return NextResponse.json({ error: err }, { status: 400 })
      }
      pinHash = hashVaultPin(body.pin.trim())
    }

    const color =
      typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color.trim())
        ? body.color.trim()
        : '#2563EB'

    const folder = await VaultFolder.create({
      userId: uid,
      lifeFlowId: auth.lifeFlowId,
      name,
      parentId,
      color,
      pinProtected: Boolean(pinHash),
      pinHash,
      pinVersion: pinHash ? 1 : 0,
      deleted: false,
    })

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      folderId: String(folder._id),
      action: 'folder_created',
      outcome: 'success',
      platform: detectVaultPlatform(req.headers),
    })

    return NextResponse.json(
      {
        folder: {
          id: String(folder._id),
          name: folder.name,
          parentId: folder.parentId ? String(folder.parentId) : null,
          color: folder.color,
          pinProtected: folder.pinProtected,
          pinVersion: folder.pinVersion,
          createdAt: folder.createdAt.toISOString(),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
