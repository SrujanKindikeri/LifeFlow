import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import ListeningRoom from '@/models/entertainment/ListeningRoom'
import ListeningRoomMessage from '@/models/entertainment/ListeningRoomMessage'
import { canAccessListeningRoom } from '@/lib/entertainment/musicPermissions'
import { emitListeningRoomEvent } from '@/lib/entertainment/musicEvents'
import {
  extractFirstYouTubeMusicOrVideoUrl,
  fetchYouTubeOEmbedTitle,
  hasUnsupportedYouTubeDomainUrl,
} from '@/lib/entertainment/youtube'

export const dynamic = 'force-dynamic'

const messageSchema = z.object({
  content: z.string().trim().min(1).max(1000),
  type: z.enum(['text', 'reaction']).default('text'),
})

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    await connectDB()
    const room = await ListeningRoom.findById(roomId).lean()
    if (!room) {
      return NextResponse.json({ error: 'Listening room not found' }, { status: 404 })
    }
    const allowed = await canAccessListeningRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const since = req.nextUrl.searchParams.get('since')
    const query: Record<string, unknown> = { roomId: new mongoose.Types.ObjectId(roomId) }
    if (since) {
      const sinceDate = new Date(since)
      if (!Number.isNaN(sinceDate.getTime())) {
        query.createdAt = { $gt: sinceDate }
      }
    }

    const messages = await ListeningRoomMessage.find(query)
      .sort({ createdAt: 1 })
      .limit(100)
      .lean()

    return NextResponse.json({
      messages: messages.map((m) => ({
        ...m,
        _id: String(m._id),
        roomId: String(m.roomId),
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = messageSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const room = await ListeningRoom.findById(roomId).lean()
    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Listening room not found or inactive' }, { status: 404 })
    }
    const allowed = await canAccessListeningRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const user = await User.findById(auth.userId)
      .select('name entertainmentProfile.displayName')
      .lean()
    const senderName = (user?.entertainmentProfile?.displayName || user?.name || auth.name || 'Listener').slice(0, 80)

    if (parsed.data.type === 'text' && hasUnsupportedYouTubeDomainUrl(parsed.data.content)) {
      return NextResponse.json(
        { error: 'Unsupported or invalid YouTube / YouTube Music link.' },
        { status: 400 },
      )
    }

    const ytParsed =
      parsed.data.type === 'text'
        ? extractFirstYouTubeMusicOrVideoUrl(parsed.data.content)
        : null
    const ytTitle = ytParsed
      ? ytParsed.kind === 'playlist'
        ? `YouTube Playlist (${ytParsed.playlistId})`
        : await fetchYouTubeOEmbedTitle(ytParsed.videoId)
      : null

    const msg = await ListeningRoomMessage.create({
      roomId: new mongoose.Types.ObjectId(roomId),
      senderId: auth.userId,
      senderName,
      type: ytParsed ? 'youtube_share' : parsed.data.type,
      content: parsed.data.content,
      ...(ytParsed
        ? {
            youtube: {
              videoId: ytParsed.videoId || '',
              playlistId: ytParsed.playlistId || '',
              url: ytParsed.canonicalUrl.slice(0, 500),
              title: (ytTitle || 'YouTube Track').slice(0, 200),
              thumbnailUrl: (ytParsed.thumbnailUrl || '').slice(0, 500),
              sourceLabel: ytParsed.sourceLabel,
            },
          }
        : {}),
    })

    const serialized = {
      ...msg.toObject(),
      _id: String(msg._id),
      roomId: String(msg.roomId),
    }
    emitListeningRoomEvent(roomId, 'message', { message: serialized })
    if (ytParsed) {
      emitListeningRoomEvent(roomId, 'music:link-added', {
        roomId,
        message: serialized,
        youtube: serialized.youtube,
      })
    }

    return NextResponse.json({ message: serialized }, { status: 201 })
  } catch (err) {
    if (err instanceof mongoose.Error.ValidationError) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return handleApiAuthError(err)
  }
}
