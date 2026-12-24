import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import WatchRoom from '@/models/entertainment/WatchRoom'
import WatchRoomMessage from '@/models/entertainment/WatchRoomMessage'
import { canAccessRoom, deduplicateParticipants } from '@/lib/entertainment/permissions'
import { emitRoomEvent } from '@/lib/entertainment/roomEvents'

export const dynamic = 'force-dynamic'

const joinSchema = z.object({
  roomCode: z.string().trim().min(4).max(12).optional(),
  roomId: z.string().trim().min(1).optional(),
})

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = joinSchema.safeParse(body)
    if (!parsed.success || (!parsed.data.roomCode && !parsed.data.roomId)) {
      return NextResponse.json(
        { error: 'Provide either a roomCode or roomId.' },
        { status: 400 },
      )
    }

    await connectDB()
    const room = parsed.data.roomCode
      ? await WatchRoom.findOne({ roomCode: parsed.data.roomCode.toUpperCase(), isActive: true })
      : mongoose.Types.ObjectId.isValid(parsed.data.roomId!)
        ? await WatchRoom.findOne({ _id: parsed.data.roomId, isActive: true })
        : null

    if (!room) {
      return NextResponse.json({ error: 'Watch room not found or ended.' }, { status: 404 })
    }

    const allowed = await canAccessRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json(
        { error: 'You do not have permission to join this private room.' },
        { status: 403 },
      )
    }

    const user = await User.findById(auth.userId)
      .select('name publicId avatar entertainmentProfile')
      .lean()
    const displayName = user?.entertainmentProfile?.displayName || user?.name || auth.name
    const now = new Date()
    const isHost = String(room.hostId) === auth.userId
    const role = isHost ? 'host' : 'guest'

    // Repair any legacy duplicate entries in-place before atomic join
    const deduped = deduplicateParticipants(room.participants, String(room.hostId))
    if (deduped.length !== room.participants.length) {
      await WatchRoom.updateOne(
        { _id: room._id },
        { $set: { participants: deduped } },
      )
    }

    // 1. Try atomic update if participant is already in the room (refresh / reconnect)
    let updatedRoom = await WatchRoom.findOneAndUpdate(
      { _id: room._id, 'participants.userId': auth.userId },
      {
        $set: {
          'participants.$.name': displayName,
          'participants.$.publicId': user?.publicId ?? '',
          'participants.$.avatar': user?.avatar ?? null,
          'participants.$.role': role,
          'participants.$.lastSeenAt': now,
        },
      },
      { returnDocument: 'after' },
    ).lean()

    let isNewJoin = false

    // 2. Otherwise atomically push only if userId is still absent (prevents concurrent duplicate push)
    if (!updatedRoom) {
      updatedRoom = await WatchRoom.findOneAndUpdate(
        { _id: room._id, 'participants.userId': { $ne: auth.userId } },
        {
          $push: {
            participants: {
              userId: auth.userId,
              name: displayName,
              publicId: user?.publicId ?? '',
              avatar: user?.avatar ?? null,
              role,
              joinedAt: now,
              lastSeenAt: now,
              micOn: false,
              camOn: false,
            },
          },
        },
        { returnDocument: 'after' },
      ).lean()

      if (updatedRoom) {
        isNewJoin = true
      } else {
        // Concurrent request won the insert race — update the existing record
        updatedRoom = await WatchRoom.findOneAndUpdate(
          { _id: room._id, 'participants.userId': auth.userId },
          {
            $set: {
              'participants.$.name': displayName,
              'participants.$.lastSeenAt': now,
              'participants.$.role': role,
            },
          },
          { returnDocument: 'after' },
        ).lean()
      }
    }

    const finalRoom = updatedRoom ?? room.toObject()
    const cleanParticipants = deduplicateParticipants(
      finalRoom.participants ?? [],
      String(finalRoom.hostId),
    )

    if (isNewJoin) {
      await WatchRoomMessage.create({
        roomId: room._id,
        senderId: auth.userId,
        senderName: displayName,
        senderAvatar: user?.avatar ?? null,
        type: 'system',
        content: `${displayName} joined the room.`,
      })
    }

    emitRoomEvent(String(room._id), 'participants', {
      participants: cleanParticipants,
    })

    return NextResponse.json({
      room: {
        ...finalRoom,
        _id: String(finalRoom._id),
        hostId: String(finalRoom.hostId),
        participants: cleanParticipants,
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
