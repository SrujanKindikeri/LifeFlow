import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import MusicTrack from '@/models/entertainment/MusicTrack'
import { fetchYouTubeOEmbedTitle, parseYouTubeMusicOrVideoUrl } from '@/lib/entertainment/youtube'

export const dynamic = 'force-dynamic'

const upsertTrackSchema = z.object({
  trackKey: z.string().trim().min(1).max(200).optional(),
  sourceType: z.enum(['local', 'youtube']).optional(),
  youtubeUrl: z.string().trim().max(500).optional(),
  youtubeVideoId: z.string().max(32).optional(),
  youtubePlaylistId: z.string().max(80).optional(),
  thumbnailUrl: z.string().max(500).optional(),
  title: z.string().trim().min(1).max(200).optional(),
  artist: z.string().trim().max(160).optional(),
  album: z.string().trim().max(160).optional(),
  durationSeconds: z.number().min(0).max(86400).optional(),
  mimeType: z.string().max(80).optional(),
  fileSize: z.number().min(0).optional(),
  artworkGradient: z.string().max(300).optional(),
})

const importBatchSchema = z.object({
  tracks: z.array(upsertTrackSchema).min(1).max(200),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const q = (req.nextUrl.searchParams.get('q') ?? '').trim()

    const filter: Record<string, unknown> = { userId: userObjId }
    if (q) {
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const regex = new RegExp(escaped, 'i')
      filter.$or = [{ title: regex }, { artist: regex }, { album: regex }]
    }

    const docs = await MusicTrack.find(filter).sort({ createdAt: -1 }).lean()
    const tracks = docs.map((d) => ({
      ...d,
      _id: String(d._id),
      userId: String(d.userId),
    }))

    const recentlyPlayed = [...tracks]
      .filter((t) => Boolean(t.lastPlayedAt))
      .sort(
        (a, b) =>
          new Date(b.lastPlayedAt ?? 0).getTime() - new Date(a.lastPlayedAt ?? 0).getTime(),
      )
      .slice(0, 12)

    const liked = tracks.filter((t) => t.isLiked)
    const recentlyAdded = tracks.slice(0, 12)

    return NextResponse.json({
      tracks,
      recentlyPlayed,
      liked,
      recentlyAdded,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const batchParsed = importBatchSchema.safeParse(body)
    const singleParsed = !batchParsed.success ? upsertTrackSchema.safeParse(body) : null

    if (!batchParsed.success && !singleParsed?.success) {
      return NextResponse.json(
        { error: 'Valid track metadata or tracks array is required.' },
        { status: 400 },
      )
    }

    const inputTracks = batchParsed.success
      ? batchParsed.data.tracks
      : singleParsed && singleParsed.success
        ? [singleParsed.data]
        : []

    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const saved: Array<Record<string, unknown>> = []

    for (const t of inputTracks) {
      let resolvedSourceType: 'local' | 'youtube' = t.sourceType ?? 'local'
      let resolvedKey = t.trackKey ?? ''
      let resolvedTitle = t.title ?? ''
      let resolvedArtist = t.artist || 'Unknown Artist'
      let resolvedAlbum = t.album || 'Local Library'
      let resolvedVideoId = t.youtubeVideoId ?? ''
      let resolvedPlaylistId = t.youtubePlaylistId ?? ''
      let resolvedYoutubeUrl = t.youtubeUrl ?? ''
      let resolvedThumb = t.thumbnailUrl ?? ''

      if (resolvedSourceType === 'youtube' || t.youtubeUrl) {
        resolvedSourceType = 'youtube'
        const parsedYt = t.youtubeUrl ? parseYouTubeMusicOrVideoUrl(t.youtubeUrl) : null
        if (t.youtubeUrl && !parsedYt) {
          return NextResponse.json(
            { error: 'Invalid or unsupported YouTube / YouTube Music URL.' },
            { status: 400 },
          )
        }
        if (parsedYt) {
          resolvedVideoId = parsedYt.videoId
          resolvedPlaylistId = parsedYt.playlistId ?? ''
          resolvedYoutubeUrl = parsedYt.canonicalUrl
          resolvedThumb = parsedYt.thumbnailUrl
          resolvedKey =
            parsedYt.kind === 'playlist'
              ? `yt-pl:${parsedYt.playlistId}`
              : `yt:${parsedYt.videoId}`
          if (!resolvedTitle) {
            resolvedTitle =
              parsedYt.kind === 'playlist'
                ? `YouTube Playlist (${parsedYt.playlistId})`
                : await fetchYouTubeOEmbedTitle(parsedYt.videoId)
          }
          resolvedArtist = t.artist || 'YouTube'
          resolvedAlbum = t.album || (parsedYt.kind === 'playlist' ? 'YouTube Playlist' : 'YouTube Music')
        }
      }

      if (!resolvedKey || !resolvedTitle) {
        return NextResponse.json(
          { error: 'trackKey and title are required.' },
          { status: 400 },
        )
      }

      const doc = await MusicTrack.findOneAndUpdate(
        { userId: userObjId, trackKey: resolvedKey },
        {
          $set: {
            sourceType: resolvedSourceType,
            youtubeVideoId: resolvedVideoId,
            youtubePlaylistId: resolvedPlaylistId,
            youtubeUrl: resolvedYoutubeUrl,
            thumbnailUrl: resolvedThumb,
            title: resolvedTitle,
            artist: resolvedArtist,
            album: resolvedAlbum,
            durationSeconds: t.durationSeconds ?? 0,
            mimeType: t.mimeType || (resolvedSourceType === 'youtube' ? 'video/youtube' : 'audio/mpeg'),
            fileSize: t.fileSize ?? 0,
            ...(t.artworkGradient ? { artworkGradient: t.artworkGradient } : {}),
          },
          $setOnInsert: {
            userId: userObjId,
            trackKey: resolvedKey,
            isLiked: false,
            playCount: 0,
            lastPlayedAt: null,
          },
        },
        { upsert: true, returnDocument: 'after' },
      ).lean()
      if (doc) {
        saved.push({ ...doc, _id: String(doc._id), userId: String(doc.userId) })
      }
    }

    return NextResponse.json({ tracks: saved }, { status: 201 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
