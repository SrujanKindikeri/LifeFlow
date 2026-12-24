import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import MusicPlaylist from '@/models/entertainment/MusicPlaylist'
import MusicTrack from '@/models/entertainment/MusicTrack'
import PlaylistTrack from '@/models/entertainment/PlaylistTrack'

export const dynamic = 'force-dynamic'

const patchPlaylistSchema = z.object({
  action: z.enum(['add_track', 'remove_track', 'rename']),
  trackId: z.string().optional(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(400).optional(),
})

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ playlistId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { playlistId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(playlistId)) {
      return NextResponse.json({ error: 'Invalid playlistId' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = patchPlaylistSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const playlistObjId = new mongoose.Types.ObjectId(playlistId)

    const playlist = await MusicPlaylist.findOne({ _id: playlistObjId, userId: userObjId })
    if (!playlist) {
      return NextResponse.json({ error: 'Playlist not found' }, { status: 404 })
    }

    if (parsed.data.action === 'rename') {
      if (parsed.data.name) playlist.name = parsed.data.name
      if (typeof parsed.data.description === 'string') playlist.description = parsed.data.description
      await playlist.save()
    } else if (parsed.data.action === 'add_track') {
      if (!parsed.data.trackId || !mongoose.Types.ObjectId.isValid(parsed.data.trackId)) {
        return NextResponse.json({ error: 'Valid trackId is required' }, { status: 400 })
      }
      const trackObjId = new mongoose.Types.ObjectId(parsed.data.trackId)
      const ownsTrack = await MusicTrack.exists({ _id: trackObjId, userId: userObjId })
      if (!ownsTrack) {
        return NextResponse.json({ error: 'Track not found' }, { status: 404 })
      }
      const count = await PlaylistTrack.countDocuments({ playlistId: playlistObjId })
      await PlaylistTrack.findOneAndUpdate(
        { playlistId: playlistObjId, trackId: trackObjId },
        {
          $setOnInsert: {
            playlistId: playlistObjId,
            userId: userObjId,
            trackId: trackObjId,
            position: count,
          },
        },
        { upsert: true },
      )
    } else if (parsed.data.action === 'remove_track') {
      if (!parsed.data.trackId || !mongoose.Types.ObjectId.isValid(parsed.data.trackId)) {
        return NextResponse.json({ error: 'Valid trackId is required' }, { status: 400 })
      }
      await PlaylistTrack.deleteOne({
        playlistId: playlistObjId,
        userId: userObjId,
        trackId: new mongoose.Types.ObjectId(parsed.data.trackId),
      })
    }

    const entries = await PlaylistTrack.find({ playlistId: playlistObjId })
      .sort({ position: 1, createdAt: 1 })
      .lean()

    return NextResponse.json({
      playlist: {
        ...playlist.toObject(),
        _id: String(playlist._id),
        userId: String(playlist.userId),
        trackIds: entries.map((e) => String(e.trackId)),
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ playlistId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { playlistId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(playlistId)) {
      return NextResponse.json({ error: 'Invalid playlistId' }, { status: 400 })
    }

    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const playlistObjId = new mongoose.Types.ObjectId(playlistId)

    const deleted = await MusicPlaylist.findOneAndDelete({
      _id: playlistObjId,
      userId: userObjId,
    }).lean()
    if (!deleted) {
      return NextResponse.json({ error: 'Playlist not found' }, { status: 404 })
    }

    await PlaylistTrack.deleteMany({ playlistId: playlistObjId, userId: userObjId })
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
