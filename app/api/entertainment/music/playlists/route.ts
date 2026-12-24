import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import MusicPlaylist from '@/models/entertainment/MusicPlaylist'
import PlaylistTrack from '@/models/entertainment/PlaylistTrack'

export const dynamic = 'force-dynamic'

const createPlaylistSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(400).optional(),
  coverGradient: z.string().max(300).optional(),
})

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)

    const playlists = await MusicPlaylist.find({ userId: userObjId })
      .sort({ createdAt: -1 })
      .lean()

    const entries = await PlaylistTrack.find({ userId: userObjId })
      .sort({ position: 1, createdAt: 1 })
      .lean()

    const trackIdsByPlaylist = new Map<string, string[]>()
    for (const e of entries) {
      const pid = String(e.playlistId)
      const list = trackIdsByPlaylist.get(pid) ?? []
      list.push(String(e.trackId))
      trackIdsByPlaylist.set(pid, list)
    }

    return NextResponse.json({
      playlists: playlists.map((p) => ({
        ...p,
        _id: String(p._id),
        userId: String(p.userId),
        trackIds: trackIdsByPlaylist.get(String(p._id)) ?? [],
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = createPlaylistSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const doc = await MusicPlaylist.create({
      userId: new mongoose.Types.ObjectId(auth.userId),
      name: parsed.data.name,
      description: parsed.data.description ?? '',
      ...(parsed.data.coverGradient ? { coverGradient: parsed.data.coverGradient } : {}),
    })

    return NextResponse.json(
      {
        playlist: {
          ...doc.toObject(),
          _id: String(doc._id),
          userId: String(doc.userId),
          trackIds: [],
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
