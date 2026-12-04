import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'
import { detectVaultPlatform, recordVaultAccess } from '@/lib/vault/service'

export const dynamic = 'force-dynamic'

export async function PATCH(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Folder not found.' }, { status: 404 })
    }

    const body = (await req.json().catch(() => ({}))) as { name?: string; color?: string }
    await connectDB()

    const folder = await VaultFolder.findOne({
      _id: new mongoose.Types.ObjectId(id),
      userId: new mongoose.Types.ObjectId(auth.userId),
      deleted: false,
    })

    if (!folder) {
      return NextResponse.json({ error: 'Folder not found.' }, { status: 404 })
    }

    if (typeof body.name === 'string') {
      const clean = body.name.trim()
      if (!clean || clean.length > 120) {
        return NextResponse.json({ error: 'Invalid folder name.' }, { status: 400 })
      }
      folder.name = clean
    }

    if (typeof body.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(body.color.trim())) {
      folder.color = body.color.trim()
    }

    await folder.save()
    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      folderId: String(folder._id),
      action: 'folder_updated',
      outcome: 'success',
      platform: detectVaultPlatform(req.headers),
    })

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

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { id } = await params
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return NextResponse.json({ error: 'Folder not found.' }, { status: 404 })
    }

    await connectDB()
    const uid = new mongoose.Types.ObjectId(auth.userId)
    const fid = new mongoose.Types.ObjectId(id)

    const folder = await VaultFolder.findOne({ _id: fid, userId: uid, deleted: false })
    if (!folder) {
      return NextResponse.json({ error: 'Folder not found.' }, { status: 404 })
    }

    // Move child documents and subfolders safely back to root instead of silently destroying files
    await Promise.all([
      VaultDocument.updateMany({ userId: uid, folderId: fid, deleted: false }, { $set: { folderId: null } }),
      VaultFolder.updateMany({ userId: uid, parentId: fid, deleted: false }, { $set: { parentId: null } }),
    ])

    folder.deleted = true
    folder.pinVersion = (folder.pinVersion ?? 0) + 1
    await folder.save()

    await recordVaultAccess({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      folderId: id,
      action: 'folder_deleted',
      outcome: 'success',
      platform: detectVaultPlatform(req.headers),
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
