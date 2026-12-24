import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import MusicTrack from '@/models/entertainment/MusicTrack'
import LikedTrack from '@/models/entertainment/LikedTrack'
import PlaylistTrack from '@/models/entertainment/PlaylistTrack'

export const dynamic = 'force-dynamic'

const patchTrackSchema = z.object({
  isLiked: z.boolean().optional(),
  recordPlay: z.boolean().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  artist: z.string().trim().max(160).optional(),
  album: z.string().trim().max(160).optional(),
  durationSeconds: z.number().min(0).max(86400).optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ trackId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { trackId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(trackId)) {
      return NextResponse.json({ error: 'Invalid trackId' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = patchTrackSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const trackObjId = new mongoose.Types.ObjectId(trackId)

    const setFields: Record<string, unknown> = {}
    if (typeof parsed.data.isLiked === 'boolean') setFields.isLiked = parsed.data.isLiked
    if (parsed.data.title) setFields.title = parsed.data.title
    if (typeof parsed.data.artist === 'string') setFields.artist = parsed.data.artist
    if (typeof parsed.data.album === 'string') setFields.album = parsed.data.album
    if (typeof parsed.data.durationSeconds === 'number') {
      setFields.durationSeconds = parsed.data.durationSeconds
    }
    if (parsed.data.recordPlay) {
      setFields.lastPlayedAt = new Date()
    }

    const updateOp: Record<string, unknown> = { $set: setFields }
    if (parsed.data.recordPlay) {
      updateOp.$inc = { playCount: 1 }
    }

    const updated = await MusicTrack.findOneAndUpdate(
      { _id: trackObjId, userId: userObjId },
      updateOp,
      { returnDocument: 'after' },
    ).lean()

    if (!updated) {
      return NextResponse.json({ error: 'Track not found' }, { status: 404 })
    }

    if (typeof parsed.data.isLiked === 'boolean') {
      if (parsed.data.isLiked) {
        await LikedTrack.findOneAndUpdate(
          { userId: userObjId, trackId: trackObjId },
          { $setOnInsert: { userId: userObjId, trackId: trackObjId, likedAt: new Date() } },
          { upsert: true },
        )
      } else {
        await LikedTrack.deleteOne({ userId: userObjId, trackId: trackObjId })
      }
    }

    return NextResponse.json({
      track: { ...updated, _id: String(updated._id), userId: String(updated.userId) },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ trackId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { trackId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(trackId)) {
      return NextResponse.json({ error: 'Invalid trackId' }, { status: 400 })
    }

    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const trackObjId = new mongoose.Types.ObjectId(trackId)

    const deleted = await MusicTrack.findOneAndDelete({
      _id: trackObjId,
      userId: userObjId,
    }).lean()

    if (!deleted) {
      return NextResponse.json({ error: 'Track not found' }, { status: 404 })
    }

    await Promise.all([
      LikedTrack.deleteMany({ userId: userObjId, trackId: trackObjId }),
      PlaylistTrack.deleteMany({ userId: userObjId, trackId: trackObjId }),
    ])

    return NextResponse.json({ ok: true, trackKey: deleted.trackKey })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
