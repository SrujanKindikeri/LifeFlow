import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import ListeningRoom from '@/models/entertainment/ListeningRoom'
import {
  canAccessListeningRoom,
  deduplicateListeningParticipants,
  isListeningHost,
} from '@/lib/entertainment/musicPermissions'
import { emitListeningRoomEvent } from '@/lib/entertainment/musicEvents'

export const dynamic = 'force-dynamic'

const syncSchema = z.object({
  eventType: z.enum(['play', 'pause', 'seek', 'rate', 'buffering', 'sync']).optional(),
  isPlaying: z.boolean().optional(),
  currentTime: z.number().min(0).optional(),
  playbackRate: z.number().min(0.5).max(2).optional(),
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

    const elapsedSec = room.playback.isPlaying
      ? Math.max(0, (Date.now() - new Date(room.playback.updatedAt).getTime()) / 1000) *
        (room.playback.playbackRate || 1)
      : 0

    const hostParticipant = (room.participants ?? []).find(
      (p) => p.userId === String(room.hostId),
    )
    const hostOnline = hostParticipant
      ? Date.now() - new Date(hostParticipant.lastSeenAt).getTime() < 20_000
      : false

    return NextResponse.json({
      isActive: room.isActive,
      roomId,
      videoId: room.currentTrack?.youtubeVideoId ?? '',
      hostId: String(room.hostId),
      hostOnline,
      currentTrack: room.currentTrack ?? null,
      queue: room.queue ?? [],
      playback: {
        seq: room.playback.seq ?? 0,
        isPlaying: room.playback.isPlaying,
        currentTime: room.playback.currentTime + elapsedSec,
        playbackRate: room.playback.playbackRate,
        updatedAt: room.playback.updatedAt,
        updatedBy: room.playback.updatedBy,
      },
      participants: deduplicateListeningParticipants(
        room.participants ?? [],
        String(room.hostId),
      ),
      serverTime: Date.now(),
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
    const parsed = syncSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const room = await ListeningRoom.findById(roomId)
    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Listening room not found or inactive' }, { status: 404 })
    }

    const allowed = await canAccessListeningRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const now = new Date()
    const participant = room.participants.find((p) => p.userId === auth.userId)
    if (participant) {
      participant.lastSeenAt = now
    }

    const wantsPlaybackChange =
      typeof parsed.data.isPlaying === 'boolean' ||
      typeof parsed.data.currentTime === 'number' ||
      typeof parsed.data.playbackRate === 'number' ||
      (parsed.data.eventType && parsed.data.eventType !== 'sync')

    if (wantsPlaybackChange) {
      const canControl =
        isListeningHost(room, auth.userId) || room.currentTrack?.sourceType === 'youtube'
      if (!canControl) {
        return NextResponse.json(
          { error: 'Only the listening room host can control synchronized playback.' },
          { status: 403 },
        )
      }
      room.playback.seq = (room.playback?.seq ?? 0) + 1
      if (typeof parsed.data.isPlaying === 'boolean') {
        room.playback.isPlaying = parsed.data.isPlaying
      }
      if (typeof parsed.data.currentTime === 'number') {
        room.playback.currentTime = parsed.data.currentTime
      }
      if (typeof parsed.data.playbackRate === 'number') {
        room.playback.playbackRate = parsed.data.playbackRate
      }
      room.playback.updatedAt = now
      room.playback.updatedBy = auth.userId
    }

    await room.save()

    if (wantsPlaybackChange) {
      const evType = parsed.data.eventType ?? 'sync'
      const videoId = room.currentTrack?.youtubeVideoId ?? ''
      emitListeningRoomEvent(roomId, 'playback', {
        roomId,
        videoId,
        hostId: String(room.hostId),
        eventType: evType,
        playback: room.playback,
      })
      if (evType === 'play') {
        emitListeningRoomEvent(roomId, 'music:play', { roomId, videoId, playback: room.playback })
        emitListeningRoomEvent(roomId, 'music:resume', { roomId, videoId, playback: room.playback })
      } else if (evType === 'pause') {
        emitListeningRoomEvent(roomId, 'music:pause', { roomId, videoId, playback: room.playback })
      } else if (evType === 'seek') {
        emitListeningRoomEvent(roomId, 'music:seek', { roomId, videoId, playback: room.playback })
      }
      emitListeningRoomEvent(roomId, 'music:playback-state', {
        roomId,
        videoId,
        playback: room.playback,
      })
    }

    return NextResponse.json({
      ok: true,
      playback: room.playback,
      participants: deduplicateListeningParticipants(
        room.participants ?? [],
        String(room.hostId),
      ),
      serverTime: Date.now(),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
