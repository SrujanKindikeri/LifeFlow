import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import WatchRoom from '@/models/entertainment/WatchRoom'
import WatchRoomMessage from '@/models/entertainment/WatchRoomMessage'
import { canAccessRoom, deduplicateParticipants, isRoomHost } from '@/lib/entertainment/permissions'
import { emitRoomEvent } from '@/lib/entertainment/roomEvents'
import {
  fetchYouTubeOEmbedTitle,
  parseYouTubeMusicOrVideoUrl,
} from '@/lib/entertainment/youtube'

export const dynamic = 'force-dynamic'

const patchRoomSchema = z.object({
  action: z
    .enum([
      'leave',
      'close',
      'update_movie',
      'update_privacy',
      'request_youtube',
      'accept_youtube',
      'reject_youtube',
      'update_shared_control',
      'switch_to_local',
      'start_screen_share',
      'stop_screen_share',
    ])
    .optional(),
  movieId: z.string().max(120).optional(),
  movieTitle: z.string().max(200).optional(),
  streamUrl: z.string().url().max(1000).optional(),
  posterGradient: z.string().max(300).optional(),
  privacy: z.enum(['private', 'friends', 'invite_only', 'public']).optional(),
  youtubeUrl: z.string().max(500).optional(),
  videoId: z.string().regex(/^[a-zA-Z0-9_-]{11}$/).optional(),
  title: z.string().max(200).optional(),
  requestId: z.string().max(80).optional(),
  allowSharedControl: z.boolean().optional(),
})

export async function GET(
  _req: NextRequest,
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

    return NextResponse.json({
      room: {
        ...room,
        _id: String(room._id),
        hostId: String(room.hostId),
        participants: deduplicateParticipants(room.participants ?? [], String(room.hostId)),
      },
      isHost: isRoomHost(room, auth.userId),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = patchRoomSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const room = await WatchRoom.findById(roomId)
    if (!room) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }

    if (parsed.data.action === 'leave') {
      const updated = await WatchRoom.findOneAndUpdate(
        { _id: room._id },
        { $pull: { participants: { userId: auth.userId } } },
        { returnDocument: 'after' },
      ).lean()
      const cleanParticipants = deduplicateParticipants(
        updated?.participants ?? [],
        String(room.hostId),
      )
      emitRoomEvent(roomId, 'participants', { participants: cleanParticipants })
      return NextResponse.json({ ok: true })
    }

    if (parsed.data.action === 'request_youtube') {
      const allowed = await canAccessRoom(room, auth.userId)
      if (!allowed) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
      const ytFromUrl = parsed.data.youtubeUrl
        ? parseYouTubeMusicOrVideoUrl(parsed.data.youtubeUrl)
        : null
      const videoId = parsed.data.videoId ?? ytFromUrl?.videoId ?? ''
      const playlistId = ytFromUrl?.playlistId ?? ''
      if (!videoId && !playlistId) {
        return NextResponse.json({ error: 'Valid YouTube URL or videoId is required.' }, { status: 400 })
      }
      const title =
        parsed.data.title?.trim() ||
        (videoId ? await fetchYouTubeOEmbedTitle(videoId) : `YouTube Playlist (${playlistId})`)
      const thumbnailUrl = videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : ''
      const requestId = new mongoose.Types.ObjectId().toString()

      room.youtubeRequests = [
        ...(room.youtubeRequests ?? []).slice(-19),
        {
          requestId,
          videoId,
          ...(playlistId ? { playlistId } : {}),
          title,
          thumbnailUrl,
          requestedByUserId: auth.userId,
          requestedByName: auth.name,
          status: 'pending',
          createdAt: new Date(),
        },
      ]
      await room.save()
      emitRoomEvent(roomId, 'youtube-request', { youtubeRequests: room.youtubeRequests })
      return NextResponse.json({
        ok: true,
        requestId,
        youtubeRequests: room.youtubeRequests,
      })
    }

    if (!isRoomHost(room, auth.userId)) {
      return NextResponse.json({ error: 'Only the room host can modify this room.' }, { status: 403 })
    }

    if (parsed.data.action === 'accept_youtube') {
      const reqItem = parsed.data.requestId
        ? (room.youtubeRequests ?? []).find((r) => r.requestId === parsed.data.requestId)
        : undefined
      const ytFromUrl = parsed.data.youtubeUrl
        ? parseYouTubeMusicOrVideoUrl(parsed.data.youtubeUrl)
        : null
      const videoId = reqItem?.videoId ?? parsed.data.videoId ?? ytFromUrl?.videoId ?? ''
      const playlistId = reqItem?.playlistId ?? ytFromUrl?.playlistId ?? ''
      if (!videoId && !playlistId) {
        return NextResponse.json({ error: 'Valid YouTube videoId or requestId is required.' }, { status: 400 })
      }
      const title =
        reqItem?.title ??
        parsed.data.title?.trim() ??
        (videoId ? await fetchYouTubeOEmbedTitle(videoId) : `YouTube Playlist (${playlistId})`)
      const thumbnailUrl =
        reqItem?.thumbnailUrl || (videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '')

      if (reqItem) {
        reqItem.status = 'accepted'
      }
      room.sourceType = 'youtube'
      room.movieId = videoId ? `yt:${videoId}` : `yt-pl:${playlistId}`
      room.movieTitle = title
      room.youtube = {
        videoId,
        ...(playlistId ? { playlistId } : {}),
        title,
        thumbnailUrl,
        sharedByUserId: reqItem?.requestedByUserId ?? auth.userId,
        sharedByName: reqItem?.requestedByName ?? auth.name,
      }
      room.playback = {
        seq: (room.playback?.seq ?? 0) + 1,
        isPlaying: false,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: new Date(),
        updatedBy: auth.userId,
      }
      await room.save()
      emitRoomEvent(roomId, 'playback', {
        roomId,
        hostId: String(room.hostId),
        eventType: 'movie_change',
        sourceType: 'youtube',
        youtube: room.youtube,
        playback: room.playback,
      })
      return NextResponse.json({
        ok: true,
        sourceType: room.sourceType,
        youtube: room.youtube,
        playback: room.playback,
        youtubeRequests: room.youtubeRequests,
      })
    }

    if (parsed.data.action === 'reject_youtube' && parsed.data.requestId) {
      const reqItem = (room.youtubeRequests ?? []).find(
        (r) => r.requestId === parsed.data.requestId,
      )
      if (reqItem) {
        reqItem.status = 'rejected'
        await room.save()
        emitRoomEvent(roomId, 'youtube-request', { youtubeRequests: room.youtubeRequests })
      }
      return NextResponse.json({ ok: true, youtubeRequests: room.youtubeRequests })
    }

    if (parsed.data.action === 'update_shared_control') {
      room.allowSharedControl = Boolean(parsed.data.allowSharedControl)
      await room.save()
      emitRoomEvent(roomId, 'room-source', { allowSharedControl: room.allowSharedControl })
      return NextResponse.json({ ok: true, allowSharedControl: room.allowSharedControl })
    }

    if (parsed.data.action === 'switch_to_local') {
      room.sourceType = 'screen_share'
      room.movieId = `screen-${room.roomCode.toLowerCase()}`
      room.movieTitle = parsed.data.movieTitle?.trim() || 'Host Screen Share'
      room.playback = {
        seq: (room.playback?.seq ?? 0) + 1,
        isPlaying: false,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: new Date(),
        updatedBy: auth.userId,
      }
      await room.save()
      emitRoomEvent(roomId, 'playback', {
        roomId,
        hostId: String(room.hostId),
        eventType: 'movie_change',
        sourceType: 'screen_share',
        movieTitle: room.movieTitle,
        playback: room.playback,
      })
      return NextResponse.json({
        ok: true,
        sourceType: room.sourceType,
        movieTitle: room.movieTitle,
        playback: room.playback,
      })
    }

    if (parsed.data.action === 'start_screen_share') {
      room.sourceType = 'screen_share'
      room.movieId = `screen-${room.roomCode.toLowerCase()}`
      room.movieTitle = parsed.data.movieTitle?.trim() || 'Host Screen Share'
      room.playback = {
        seq: (room.playback?.seq ?? 0) + 1,
        isPlaying: true,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: new Date(),
        updatedBy: auth.userId,
      }
      await room.save()
      emitRoomEvent(roomId, 'playback', {
        roomId,
        hostId: String(room.hostId),
        eventType: 'play',
        sourceType: 'screen_share',
        movieTitle: room.movieTitle,
        playback: room.playback,
      })
      return NextResponse.json({
        ok: true,
        sourceType: room.sourceType,
        movieTitle: room.movieTitle,
        playback: room.playback,
      })
    }

    if (parsed.data.action === 'stop_screen_share') {
      room.playback = {
        seq: (room.playback?.seq ?? 0) + 1,
        isPlaying: false,
        currentTime: room.playback?.currentTime ?? 0,
        playbackRate: 1,
        updatedAt: new Date(),
        updatedBy: auth.userId,
      }
      await room.save()
      emitRoomEvent(roomId, 'playback', {
        roomId,
        hostId: String(room.hostId),
        eventType: 'screen_share_stopped',
        sourceType: room.sourceType,
        playback: room.playback,
      })
      return NextResponse.json({
        ok: true,
        playback: room.playback,
      })
    }

    if (parsed.data.action === 'close') {
      room.isActive = false
      await room.save()
      emitRoomEvent(roomId, 'room-closed', { roomId })
      await WatchRoomMessage.create({
        roomId: room._id,
        senderId: auth.userId,
        senderName: auth.name,
        type: 'system',
        content: 'Host ended the watch party.',
      })
      return NextResponse.json({ ok: true, isActive: false })
    }

    if (parsed.data.action === 'update_movie' && parsed.data.streamUrl && parsed.data.movieTitle) {
      room.movieId = parsed.data.movieId ?? room.movieId
      room.movieTitle = parsed.data.movieTitle
      room.streamUrl = parsed.data.streamUrl
      if (parsed.data.posterGradient) room.posterGradient = parsed.data.posterGradient
      room.playback = {
        seq: (room.playback?.seq ?? 0) + 1,
        isPlaying: false,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: new Date(),
        updatedBy: auth.userId,
      }
      await room.save()
      emitRoomEvent(roomId, 'playback', {
        roomId,
        hostId: String(room.hostId),
        eventType: 'movie_change',
        playback: room.playback,
      })
    }

    if (parsed.data.action === 'update_privacy' && parsed.data.privacy) {
      room.privacy = parsed.data.privacy
      await room.save()
    }

    return NextResponse.json({
      room: {
        ...room.toObject(),
        _id: String(room._id),
        hostId: String(room.hostId),
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    await connectDB()
    const room = await WatchRoom.findById(roomId)
    if (!room) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }
    if (!isRoomHost(room, auth.userId)) {
      return NextResponse.json({ error: 'Only the room host can close this room.' }, { status: 403 })
    }

    room.isActive = false
    await room.save()
    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
