import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import WatchRoom from '@/models/entertainment/WatchRoom'
import { canAccessRoom, isRoomHost } from '@/lib/entertainment/permissions'
import { emitRoomEvent } from '@/lib/entertainment/roomEvents'

export const dynamic = 'force-dynamic'

const localFileSchema = z.object({
  fileName: z.string().trim().min(1).max(260),
  fileSize: z.number().int().positive(),
  sha256: z.string().trim().max(128).optional(),
})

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
    const parsed = localFileSchema.safeParse(body)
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

    const safeFileName = parsed.data.fileName.split(/[\\/]/).pop() || 'local-movie'
    const normalizedHash = (parsed.data.sha256 ?? '').toLowerCase()
    const host = isRoomHost(room, auth.userId)

    if (!host) {
      return NextResponse.json(
        { error: 'Only the room host can select and stream a local movie.' },
        { status: 403 },
      )
    }

    room.sourceType = 'local_file'
    room.localFile = {
      fileName: safeFileName,
      fileSize: parsed.data.fileSize,
      sha256: normalizedHash,
    }
    room.movieTitle = safeFileName
    room.playback = {
      seq: (room.playback?.seq ?? 0) + 1,
      isPlaying: false,
      currentTime: 0,
      playbackRate: 1,
      updatedAt: new Date(),
      updatedBy: auth.userId,
    }

    for (const p of room.participants) {
      if (p.userId === auth.userId) {
        p.localFileName = safeFileName
        p.localFileSize = parsed.data.fileSize
        p.localFileHash = normalizedHash
        p.localFileStatus = 'matched'
      }
    }

    await room.save()

    emitRoomEvent(roomId, 'local-file', {
      localFile: room.localFile,
      movieTitle: room.movieTitle,
      participants: room.participants,
    })
    emitRoomEvent(roomId, 'playback', {
      roomId,
      hostId: String(room.hostId),
      eventType: 'movie_change',
      playback: room.playback,
    })

    return NextResponse.json({
      ok: true,
      status: 'matched',
      localFile: room.localFile,
      participants: room.participants,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
