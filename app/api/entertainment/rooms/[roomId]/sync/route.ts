import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import WatchRoom from '@/models/entertainment/WatchRoom'
import { canAccessRoom, deduplicateParticipants, isRoomHost } from '@/lib/entertainment/permissions'
import { emitRoomEvent } from '@/lib/entertainment/roomEvents'

export const dynamic = 'force-dynamic'

const syncUpdateSchema = z.object({
  eventType: z
    .enum(['play', 'pause', 'seek', 'rate', 'restart', 'movie_change', 'buffering', 'heartbeat', 'sync'])
    .optional(),
  isPlaying: z.boolean().optional(),
  currentTime: z.number().min(0).optional(),
  playbackRate: z.number().min(0.25).max(2).optional(),
  micOn: z.boolean().optional(),
  camOn: z.boolean().optional(),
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

    const elapsedSec = room.playback.isPlaying
      ? Math.max(0, (Date.now() - new Date(room.playback.updatedAt).getTime()) / 1000) *
        (room.playback.playbackRate || 1)
      : 0

    return NextResponse.json({
      isActive: room.isActive,
      sourceType: room.sourceType,
      movieTitle: room.movieTitle,
      youtube: room.youtube ?? null,
      allowSharedControl: Boolean(room.allowSharedControl),
      youtubeRequests: room.youtubeRequests ?? [],
      playback: {
        seq: room.playback.seq ?? 0,
        isPlaying: room.playback.isPlaying,
        currentTime: room.playback.currentTime + elapsedSec,
        playbackRate: room.playback.playbackRate,
        updatedAt: room.playback.updatedAt,
        updatedBy: room.playback.updatedBy,
      },
      participants: deduplicateParticipants(room.participants ?? [], String(room.hostId)),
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
    const parsed = syncUpdateSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const room = await WatchRoom.findById(roomId)
    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Room not found or inactive' }, { status: 404 })
    }
    const allowed = await canAccessRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const now = new Date()
    const participant = room.participants.find((p) => p.userId === auth.userId)
    if (participant) {
      participant.lastSeenAt = now
      if (typeof parsed.data.micOn === 'boolean') participant.micOn = parsed.data.micOn
      if (typeof parsed.data.camOn === 'boolean') participant.camOn = parsed.data.camOn
    }

    const wantsPlaybackChange =
      typeof parsed.data.isPlaying === 'boolean' ||
      typeof parsed.data.currentTime === 'number' ||
      typeof parsed.data.playbackRate === 'number' ||
      Boolean(parsed.data.eventType)

    if (wantsPlaybackChange) {
      const canControl =
        isRoomHost(room, auth.userId) ||
        (Boolean(room.allowSharedControl) && room.sourceType === 'youtube')
      if (!canControl) {
        return NextResponse.json(
          { error: 'Only the room host can control synchronized playback.' },
          { status: 403 },
        )
      }
      if (room.sourceType === 'local_file' && parsed.data.isPlaying === true && !room.localFile?.fileName) {
        return NextResponse.json(
          {
            error: 'Host must select a local movie file before starting playback.',
            code: 'LOCAL_FILE_REQUIRED',
          },
          { status: 409 },
        )
      }
      room.playback.seq = (room.playback.seq ?? 0) + 1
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

    const cleanParticipants = deduplicateParticipants(room.participants, String(room.hostId))
    if (cleanParticipants.length !== room.participants.length) {
      room.participants = cleanParticipants
    }

    await room.save()

    const resolvedEventType =
      parsed.data.eventType ??
      (parsed.data.isPlaying === true
        ? 'play'
        : parsed.data.isPlaying === false
          ? 'pause'
          : 'sync')

    if (wantsPlaybackChange) {
      emitRoomEvent(roomId, 'playback', {
        roomId,
        hostId: String(room.hostId),
        eventType: resolvedEventType,
        playback: room.playback,
      })
    } else {
      emitRoomEvent(roomId, 'participants', { participants: cleanParticipants })
    }

    return NextResponse.json({
      ok: true,
      playback: room.playback,
      participants: cleanParticipants,
      serverTime: Date.now(),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
