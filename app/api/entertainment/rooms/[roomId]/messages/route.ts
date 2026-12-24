import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import WatchRoom from '@/models/entertainment/WatchRoom'
import WatchRoomMessage from '@/models/entertainment/WatchRoomMessage'
import { canAccessRoom } from '@/lib/entertainment/permissions'
import { emitRoomEvent } from '@/lib/entertainment/roomEvents'
import { resolveUniversalVideoFromText } from '@/lib/entertainment/videoProviders'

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
    const room = await WatchRoom.findById(roomId).lean()
    if (!room) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }
    const allowed = await canAccessRoom(room, auth.userId)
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

    const messages = await WatchRoomMessage.find(query)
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
    const room = await WatchRoom.findById(roomId).lean()
    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Room not found or inactive' }, { status: 404 })
    }
    const allowed = await canAccessRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const user = await User.findById(auth.userId)
      .select('name avatar entertainmentProfile')
      .lean()
    const senderName = user?.entertainmentProfile?.displayName || user?.name || auth.name

    const resolvedVideo =
      parsed.data.type === 'text'
        ? await resolveUniversalVideoFromText(parsed.data.content)
        : null

    if (resolvedVideo && resolvedVideo.status === 'failed' && resolvedVideo.sourceLabel === 'Blocked URL') {
      return NextResponse.json(
        { error: resolvedVideo.errorMessage || 'Unsafe or malformed video URL.' },
        { status: 400 },
      )
    }

    const isYouTube = resolvedVideo?.provider === 'youtube' && resolvedVideo.status === 'playable'
    const msgType = resolvedVideo
      ? isYouTube
        ? 'youtube_share'
        : 'video_share'
      : parsed.data.type

    const msg = await WatchRoomMessage.create({
      roomId: new mongoose.Types.ObjectId(roomId),
      senderId: auth.userId,
      senderName: senderName.slice(0, 80),
      senderAvatar: user?.avatar ?? null,
      type: msgType,
      content: parsed.data.content,
      ...(isYouTube && resolvedVideo
        ? {
            youtube: {
              videoId: resolvedVideo.videoId || '',
              playlistId: resolvedVideo.playlistId || '',
              url: resolvedVideo.url.slice(0, 500),
              title: resolvedVideo.title.slice(0, 200),
              thumbnailUrl: resolvedVideo.thumbnailUrl || '',
            },
          }
        : {}),
      ...(resolvedVideo
        ? {
            sharedVideo: {
              provider: resolvedVideo.provider,
              videoId: resolvedVideo.videoId || '',
              playlistId: resolvedVideo.playlistId || '',
              url: resolvedVideo.url.slice(0, 1000),
              sourceLabel: resolvedVideo.sourceLabel.slice(0, 40),
              title: resolvedVideo.title.slice(0, 200),
              thumbnailUrl: (resolvedVideo.thumbnailUrl || '').slice(0, 500),
              ...(typeof resolvedVideo.durationSeconds === 'number'
                ? { durationSeconds: resolvedVideo.durationSeconds }
                : {}),
              status: resolvedVideo.status,
              ...(resolvedVideo.errorMessage
                ? { errorMessage: resolvedVideo.errorMessage.slice(0, 300) }
                : {}),
            },
          }
        : {}),
    })

    const serialized = {
      ...msg.toObject(),
      _id: String(msg._id),
      roomId: String(msg.roomId),
    }
    emitRoomEvent(roomId, 'message', { message: serialized })

    let autoLoadedRoom: Record<string, unknown> | null = null
    if (resolvedVideo && resolvedVideo.status === 'playable') {
      const nextSourceType =
        resolvedVideo.provider === 'youtube' ||
        resolvedVideo.provider === 'vimeo' ||
        resolvedVideo.provider === 'dailymotion' ||
        resolvedVideo.provider === 'hls' ||
        resolvedVideo.provider === 'dash'
          ? resolvedVideo.provider
          : 'custom_url'
      const nextPlayback = {
        seq: (room.playback?.seq ?? 0) + 1,
        isPlaying: true,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: new Date(),
        updatedBy: auth.userId,
      }
      const nextSharedVideo = {
        provider: resolvedVideo.provider,
        videoId: resolvedVideo.videoId || '',
        playlistId: resolvedVideo.playlistId || '',
        url: resolvedVideo.url.slice(0, 1000),
        title: resolvedVideo.title.slice(0, 200),
        thumbnailUrl: (resolvedVideo.thumbnailUrl || '').slice(0, 500),
        ...(typeof resolvedVideo.durationSeconds === 'number'
          ? { durationSeconds: resolvedVideo.durationSeconds }
          : {}),
        sharedByUserId: auth.userId,
        sharedByName: senderName.slice(0, 80),
      }
      const nextYoutube = isYouTube
        ? {
            videoId: resolvedVideo.videoId || '',
            ...(resolvedVideo.playlistId ? { playlistId: resolvedVideo.playlistId } : {}),
            title: resolvedVideo.title.slice(0, 200),
            thumbnailUrl: (resolvedVideo.thumbnailUrl || '').slice(0, 500),
            sharedByUserId: auth.userId,
            sharedByName: senderName.slice(0, 80),
          }
        : undefined

      await WatchRoom.updateOne(
        { _id: room._id },
        {
          $set: {
            sourceType: nextSourceType,
            movieId: `${resolvedVideo.provider}:${resolvedVideo.videoId || resolvedVideo.playlistId || 'stream'}`,
            movieTitle: resolvedVideo.title.slice(0, 200),
            streamUrl: resolvedVideo.url.slice(0, 1000),
            sharedVideo: nextSharedVideo,
            ...(nextYoutube ? { youtube: nextYoutube } : {}),
            playback: nextPlayback,
          },
        },
      )

      emitRoomEvent(roomId, 'playback', {
        roomId,
        hostId: String(room.hostId),
        eventType: 'movie_change',
        sourceType: nextSourceType,
        movieTitle: resolvedVideo.title.slice(0, 200),
        streamUrl: resolvedVideo.url.slice(0, 1000),
        sharedVideo: nextSharedVideo,
        ...(nextYoutube ? { youtube: nextYoutube } : {}),
        playback: nextPlayback,
      })

      autoLoadedRoom = {
        sourceType: nextSourceType,
        movieTitle: resolvedVideo.title.slice(0, 200),
        streamUrl: resolvedVideo.url.slice(0, 1000),
        sharedVideo: nextSharedVideo,
        ...(nextYoutube ? { youtube: nextYoutube } : {}),
        playback: nextPlayback,
      }
    }

    return NextResponse.json(
      {
        message: serialized,
        ...(autoLoadedRoom ? { autoLoadedRoom } : {}),
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
