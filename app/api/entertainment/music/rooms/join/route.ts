import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import ListeningRoom from '@/models/entertainment/ListeningRoom'
import {
  canAccessListeningRoom,
  deduplicateListeningParticipants,
} from '@/lib/entertainment/musicPermissions'
import { emitListeningRoomEvent } from '@/lib/entertainment/musicEvents'

export const dynamic = 'force-dynamic'

const joinSchema = z.object({
  roomId: z.string().optional(),
  roomCode: z.string().optional(),
})

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = joinSchema.safeParse(body)
    if (!parsed.success || (!parsed.data.roomId && !parsed.data.roomCode)) {
      return NextResponse.json({ error: 'roomId or roomCode is required' }, { status: 400 })
    }

    await connectDB()
    const room = parsed.data.roomId
      ? mongoose.Types.ObjectId.isValid(parsed.data.roomId)
        ? await ListeningRoom.findById(parsed.data.roomId)
        : null
      : await ListeningRoom.findOne({ roomCode: parsed.data.roomCode!.trim().toUpperCase() })

    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Listening room not found or inactive' }, { status: 404 })
    }

    const allowed = await canAccessListeningRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json(
        { error: 'You do not have permission to join this listening room.' },
        { status: 403 },
      )
    }

    const user = await User.findById(auth.userId)
      .select('name publicId avatar entertainmentProfile')
      .lean()
    const displayName = user?.entertainmentProfile?.displayName || user?.name || auth.name
    const isHost = String(room.hostId) === auth.userId
    const role = isHost ? 'host' : 'listener'
    const now = new Date()
    const staleCutoff = Date.now() - 10 * 60 * 1000

    // Repair any legacy duplicate entries, missing membershipIds, and stale disconnected listeners
    const cleanedExisting = deduplicateListeningParticipants(
      room.participants ?? [],
      String(room.hostId),
    )
      .filter(
        (p) =>
          p.userId === String(room.hostId) ||
          p.userId === auth.userId ||
          new Date(p.lastSeenAt || 0).getTime() >= staleCutoff,
      )
      .map((p) => ({
        ...p,
        membershipId: p.membershipId || new mongoose.Types.ObjectId().toString(),
      }))

    if (
      cleanedExisting.length !== (room.participants ?? []).length ||
      (room.participants ?? []).some((p) => !p.membershipId)
    ) {
      await ListeningRoom.updateOne(
        { _id: room._id },
        { $set: { participants: cleanedExisting } },
      )
    }

    // 1. Atomic update if participant already exists (refresh / reconnect)
    let updated = await ListeningRoom.findOneAndUpdate(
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

    // 2. Atomic push only if userId is still absent (prevents concurrent duplicate push)
    if (!updated) {
      updated = await ListeningRoom.findOneAndUpdate(
        { _id: room._id, 'participants.userId': { $ne: auth.userId } },
        {
          $push: {
            participants: {
              membershipId: new mongoose.Types.ObjectId().toString(),
              userId: auth.userId,
              name: displayName,
              publicId: user?.publicId ?? '',
              avatar: user?.avatar ?? null,
              role,
              joinedAt: now,
              lastSeenAt: now,
            },
          },
        },
        { returnDocument: 'after' },
      ).lean()

      if (!updated) {
        // Concurrent request won the insert race — update existing record
        updated = await ListeningRoom.findOneAndUpdate(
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
      }
    }

    const cleanParticipants = deduplicateListeningParticipants(
      updated?.participants ?? [],
      String(room.hostId),
    )

    emitListeningRoomEvent(String(room._id), 'participants', {
      participants: cleanParticipants,
    })

    return NextResponse.json({
      room: updated
        ? {
            ...updated,
            _id: String(updated._id),
            hostId: String(updated.hostId),
            participants: cleanParticipants,
          }
        : null,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
