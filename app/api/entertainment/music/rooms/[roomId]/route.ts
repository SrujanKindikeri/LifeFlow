import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import ListeningRoom from '@/models/entertainment/ListeningRoom'
import ListeningRoomMessage from '@/models/entertainment/ListeningRoomMessage'
import {
  canAccessListeningRoom,
  deduplicateListeningParticipants,
  isListeningHost,
} from '@/lib/entertainment/musicPermissions'
import { emitListeningRoomEvent } from '@/lib/entertainment/musicEvents'

export const dynamic = 'force-dynamic'

const trackSchema = z.object({
  trackKey: z.string().trim().min(1).max(200),
  sourceType: z.enum(['local', 'youtube']).optional(),
  youtubeVideoId: z.string().max(32).optional(),
  youtubePlaylistId: z.string().max(80).optional(),
  youtubeUrl: z.string().max(500).optional(),
  thumbnailUrl: z.string().max(500).optional(),
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().max(160).optional(),
  album: z.string().trim().max(160).optional(),
  durationSeconds: z.number().min(0).max(86400).optional(),
  artworkGradient: z.string().max(300).optional(),
})

const patchRoomSchema = z.object({
  action: z.enum([
    'leave',
    'close',
    'update_track',
    'update_queue',
    'add_youtube_to_queue',
    'play_youtube_track',
    'transfer_host',
    'update_privacy',
  ]),
  track: trackSchema.nullable().optional(),
  queue: z.array(trackSchema).max(100).optional(),
  newHostId: z.string().optional(),
  privacy: z.enum(['private', 'friends', 'public']).optional(),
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
    const room = await ListeningRoom.findById(roomId).lean()
    if (!room) {
      return NextResponse.json({ error: 'Listening room not found' }, { status: 404 })
    }

    const allowed = await canAccessListeningRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    return NextResponse.json({
      room: {
        ...room,
        _id: String(room._id),
        hostId: String(room.hostId),
        participants: deduplicateListeningParticipants(
          room.participants ?? [],
          String(room.hostId),
        ),
      },
      isHost: isListeningHost(room, auth.userId),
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
    const room = await ListeningRoom.findById(roomId)
    if (!room) {
      return NextResponse.json({ error: 'Listening room not found' }, { status: 404 })
    }

    if (parsed.data.action === 'leave') {
      const updated = await ListeningRoom.findOneAndUpdate(
        { _id: room._id },
        { $pull: { participants: { userId: auth.userId } } },
        { returnDocument: 'after' },
      ).lean()
      const cleanParticipants = deduplicateListeningParticipants(
        updated?.participants ?? [],
        String(room.hostId),
      )
      emitListeningRoomEvent(roomId, 'participants', { participants: cleanParticipants })
      return NextResponse.json({ ok: true })
    }

    if (parsed.data.action === 'play_youtube_track' && parsed.data.track) {
      const allowed = await canAccessListeningRoom(room, auth.userId)
      if (!allowed) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
      const incoming = parsed.data.track
      const nextTrack = {
        trackKey: incoming.trackKey,
        sourceType: 'youtube' as const,
        youtubeVideoId: incoming.youtubeVideoId ?? '',
        youtubePlaylistId: incoming.youtubePlaylistId ?? '',
        youtubeUrl: incoming.youtubeUrl ?? '',
        thumbnailUrl: incoming.thumbnailUrl ?? '',
        title: incoming.title,
        artist: incoming.artist ?? 'YouTube',
        album: incoming.album ?? 'YouTube Music',
        durationSeconds: incoming.durationSeconds ?? 0,
        artworkGradient:
          incoming.artworkGradient ?? 'linear-gradient(135deg, #2563EB 0%, #7C3AED 100%)',
      }
      room.currentTrack = nextTrack
      if (!(room.queue ?? []).some((q) => q.trackKey === nextTrack.trackKey)) {
        room.queue = [...(room.queue ?? []), nextTrack]
      }
      const now = new Date()
      room.playback = {
        seq: (room.playback?.seq ?? 0) + 1,
        isPlaying: true,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: now,
        updatedBy: auth.userId,
      }
      await room.save()
      emitListeningRoomEvent(roomId, 'track-change', {
        roomId,
        videoId: nextTrack.youtubeVideoId,
        currentTrack: room.currentTrack,
        queue: room.queue,
        playback: room.playback,
      })
      emitListeningRoomEvent(roomId, 'music:track-changed', {
        roomId,
        videoId: nextTrack.youtubeVideoId,
        currentTrack: room.currentTrack,
        queue: room.queue,
        playback: room.playback,
      })
      emitListeningRoomEvent(roomId, 'playback', {
        roomId,
        videoId: nextTrack.youtubeVideoId,
        hostId: String(room.hostId),
        eventType: 'play',
        playback: room.playback,
      })
      emitListeningRoomEvent(roomId, 'music:play', {
        roomId,
        videoId: nextTrack.youtubeVideoId,
        playback: room.playback,
      })
      emitListeningRoomEvent(roomId, 'music:playback-state', {
        roomId,
        videoId: nextTrack.youtubeVideoId,
        playback: room.playback,
      })
      return NextResponse.json({
        room: {
          ...room.toObject(),
          _id: String(room._id),
          hostId: String(room.hostId),
          participants: deduplicateListeningParticipants(
            room.participants ?? [],
            String(room.hostId),
          ),
        },
      })
    }

    if (!isListeningHost(room, auth.userId)) {
      return NextResponse.json(
        { error: 'Only the listening room host can perform this action.' },
        { status: 403 },
      )
    }

    if (parsed.data.action === 'close') {
      room.isActive = false
      await room.save()
      emitListeningRoomEvent(roomId, 'room-closed', { roomId })
      await ListeningRoomMessage.create({
        roomId: room._id,
        senderId: auth.userId,
        senderName: auth.name,
        type: 'system',
        content: 'Host ended the listening session.',
      })
      return NextResponse.json({ ok: true, isActive: false })
    }

    if (parsed.data.action === 'update_track') {
      room.currentTrack = parsed.data.track
        ? {
            trackKey: parsed.data.track.trackKey,
            sourceType: parsed.data.track.sourceType ?? 'local',
            youtubeVideoId: parsed.data.track.youtubeVideoId ?? '',
            youtubePlaylistId: parsed.data.track.youtubePlaylistId ?? '',
            youtubeUrl: parsed.data.track.youtubeUrl ?? '',
            thumbnailUrl: parsed.data.track.thumbnailUrl ?? '',
            title: parsed.data.track.title,
            artist: parsed.data.track.artist ?? 'Unknown Artist',
            album: parsed.data.track.album ?? 'Local Library',
            durationSeconds: parsed.data.track.durationSeconds ?? 0,
            artworkGradient:
              parsed.data.track.artworkGradient ??
              'linear-gradient(135deg, #2563EB 0%, #7C3AED 100%)',
          }
        : null
      room.playback = {
        seq: (room.playback?.seq ?? 0) + 1,
        isPlaying: false,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: new Date(),
        updatedBy: auth.userId,
      }
      await room.save()
      emitListeningRoomEvent(roomId, 'track-change', {
        currentTrack: room.currentTrack,
        playback: room.playback,
      })
      emitListeningRoomEvent(roomId, 'music:track-changed', {
        roomId,
        videoId: room.currentTrack?.youtubeVideoId ?? '',
        currentTrack: room.currentTrack,
        playback: room.playback,
      })
      emitListeningRoomEvent(roomId, 'music:playback-state', {
        roomId,
        videoId: room.currentTrack?.youtubeVideoId ?? '',
        playback: room.playback,
      })
    }

    if (parsed.data.action === 'add_youtube_to_queue' && parsed.data.track) {
      const incoming = parsed.data.track
      const alreadyQueued = (room.queue ?? []).some((q) => q.trackKey === incoming.trackKey)
      if (alreadyQueued) {
        return NextResponse.json(
          { error: 'This track is already in the room queue.' },
          { status: 409 },
        )
      }
      const nextTrack = {
        trackKey: incoming.trackKey,
        sourceType: 'youtube' as const,
        youtubeVideoId: incoming.youtubeVideoId ?? '',
        youtubePlaylistId: incoming.youtubePlaylistId ?? '',
        youtubeUrl: incoming.youtubeUrl ?? '',
        thumbnailUrl: incoming.thumbnailUrl ?? '',
        title: incoming.title,
        artist: incoming.artist ?? 'YouTube',
        album: incoming.album ?? 'YouTube Music',
        durationSeconds: incoming.durationSeconds ?? 0,
        artworkGradient:
          incoming.artworkGradient ?? 'linear-gradient(135deg, #2563EB 0%, #7C3AED 100%)',
      }
      room.queue = [...(room.queue ?? []), nextTrack]
      let trackInitialized = false
      if (!room.currentTrack) {
        room.currentTrack = nextTrack
        room.playback = {
          seq: (room.playback?.seq ?? 0) + 1,
          isPlaying: false,
          currentTime: 0,
          playbackRate: 1,
          updatedAt: new Date(),
          updatedBy: auth.userId,
        }
        trackInitialized = true
      }
      await room.save()
      emitListeningRoomEvent(roomId, 'queue-update', { queue: room.queue })
      if (trackInitialized) {
        emitListeningRoomEvent(roomId, 'track-change', {
          currentTrack: room.currentTrack,
          playback: room.playback,
        })
      }
    }

    if (parsed.data.action === 'update_queue' && parsed.data.queue) {
      room.queue = parsed.data.queue.map((t) => ({
        trackKey: t.trackKey,
        sourceType: t.sourceType ?? 'local',
        youtubeVideoId: t.youtubeVideoId ?? '',
        youtubePlaylistId: t.youtubePlaylistId ?? '',
        youtubeUrl: t.youtubeUrl ?? '',
        thumbnailUrl: t.thumbnailUrl ?? '',
        title: t.title,
        artist: t.artist ?? 'Unknown Artist',
        album: t.album ?? 'Local Library',
        durationSeconds: t.durationSeconds ?? 0,
        artworkGradient:
          t.artworkGradient ?? 'linear-gradient(135deg, #2563EB 0%, #7C3AED 100%)',
      }))
      await room.save()
      emitListeningRoomEvent(roomId, 'queue-update', { queue: room.queue })
    }

    if (parsed.data.action === 'transfer_host' && parsed.data.newHostId) {
      if (!mongoose.Types.ObjectId.isValid(parsed.data.newHostId)) {
        return NextResponse.json({ error: 'Invalid newHostId' }, { status: 400 })
      }
      const targetParticipant = room.participants.find(
        (p) => p.userId === parsed.data.newHostId,
      )
      if (!targetParticipant) {
        return NextResponse.json(
          { error: 'New host must be an active participant in the room.' },
          { status: 400 },
        )
      }
      room.hostId = new mongoose.Types.ObjectId(parsed.data.newHostId)
      room.participants = deduplicateListeningParticipants(
        room.participants,
        parsed.data.newHostId,
      )
      await room.save()
      emitListeningRoomEvent(roomId, 'participants', {
        hostId: String(room.hostId),
        participants: room.participants,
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
        participants: deduplicateListeningParticipants(
          room.participants ?? [],
          String(room.hostId),
        ),
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
