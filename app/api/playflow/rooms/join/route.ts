import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import GameRoom from '@/models/playflow/GameRoom'
import { getActiveColorsForCount } from '@/lib/playflow/ludoEngine'
import { emitPlayFlowEvent } from '@/lib/playflow/gameEvents'
import {
  canAccessGameRoom,
  normalizeRoomSettings,
  serializeGameRoom,
} from '@/lib/playflow/matchService'

export const dynamic = 'force-dynamic'

const joinSchema = z.object({
  roomId: z.string().optional(),
  roomCode: z.string().optional(),
  asSpectator: z.boolean().optional(),
})

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = joinSchema.safeParse(body)
    if (!parsed.success || (!parsed.data.roomId && !parsed.data.roomCode)) {
      return NextResponse.json({ error: 'Provide a roomCode or roomId.' }, { status: 400 })
    }

    await connectDB()
    const room = parsed.data.roomId
      ? mongoose.Types.ObjectId.isValid(parsed.data.roomId)
        ? await GameRoom.findById(parsed.data.roomId)
        : null
      : await GameRoom.findOne({ roomCode: parsed.data.roomCode!.trim().toUpperCase() })

    if (!room) {
      return NextResponse.json({ error: 'Game room not found. Check the room code.' }, { status: 404 })
    }
    if (room.status === 'closed') {
      return NextResponse.json({ error: 'This game room has been closed by the host.' }, { status: 410 })
    }
    if (room.status === 'expired' || room.expiresAt.getTime() <= Date.now()) {
      return NextResponse.json({ error: 'This game room has expired.' }, { status: 410 })
    }

    const alreadyInRoom = room.players.some((p) => p.userId === auth.userId)
    const wantsSpectator = Boolean(parsed.data.asSpectator) && !alreadyInRoom

    const allowed = await canAccessGameRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json(
        { error: 'You do not have permission to join this private room.' },
        { status: 403 },
      )
    }

    if (wantsSpectator) {
      const roomSettings = normalizeRoomSettings(room.settings, room.maxPlayers)
      if (!roomSettings.spectatorsEnabled) {
        return NextResponse.json(
          { error: 'Spectators are disabled for this room.' },
          { status: 403 },
        )
      }

      const alreadySpectating = (room.spectators ?? []).some((s) => s.userId === auth.userId)
      if (
        !alreadySpectating &&
        parsed.data.roomCode &&
        !parsed.data.roomId &&
        !roomSettings.allowSpectatorRoomCode &&
        String(room.hostId) !== auth.userId
      ) {
        return NextResponse.json(
          { error: 'Joining as a spectator with a room code is disabled by the host.' },
          { status: 403 },
        )
      }

      if (!alreadySpectating && (room.spectators?.length ?? 0) >= roomSettings.maxSpectators) {
        return NextResponse.json(
          { error: 'Spectator limit has been reached for this room.' },
          { status: 409 },
        )
      }

      const user = await User.findById(auth.userId)
        .select('name publicId avatar entertainmentProfile')
        .lean()
      const displayName = user?.entertainmentProfile?.displayName || user?.name || auth.name
      const now = new Date()

      if (
        !alreadySpectating &&
        roomSettings.requireSpectatorApproval &&
        String(room.hostId) !== auth.userId
      ) {
        if (!roomSettings.allowSpectatorRequests) {
          return NextResponse.json(
            { error: 'Spectator requests are disabled for this room.' },
            { status: 403 },
          )
        }
        const alreadyPending = (room.pendingSpectators ?? []).some((s) => s.userId === auth.userId)
        const pendingUpdated = alreadyPending
          ? await GameRoom.findOneAndUpdate(
              { _id: room._id, 'pendingSpectators.userId': auth.userId },
              {
                $set: {
                  'pendingSpectators.$.name': displayName,
                  'pendingSpectators.$.publicId': user?.publicId ?? '',
                  'pendingSpectators.$.avatar': user?.avatar ?? null,
                  'pendingSpectators.$.lastSeenAt': now,
                },
              },
              { returnDocument: 'after' },
            ).lean()
          : await GameRoom.findOneAndUpdate(
              { _id: room._id, 'pendingSpectators.userId': { $ne: auth.userId } },
              {
                $push: {
                  pendingSpectators: {
                    membershipId: new mongoose.Types.ObjectId().toString(),
                    userId: auth.userId,
                    name: displayName,
                    publicId: user?.publicId ?? '',
                    avatar: user?.avatar ?? null,
                    connected: true,
                    joinedAt: now,
                    lastSeenAt: now,
                  },
                },
              },
              { returnDocument: 'after' },
            ).lean()

        const serialized = serializeGameRoom(pendingUpdated ?? room)
        emitPlayFlowEvent(String(room._id), 'spectator-requested', {
          room: serialized,
          requesterId: auth.userId,
          requesterName: displayName,
        })
        return NextResponse.json({
          room: { ...serialized, gameState: null },
          isSpectator: false,
          isPendingSpectator: true,
          pendingApproval: true,
          role: 'PENDING_SPECTATOR',
        })
      }

      const updatedSpecRoom = alreadySpectating
        ? await GameRoom.findOneAndUpdate(
            { _id: room._id, 'spectators.userId': auth.userId },
            {
              $set: {
                'spectators.$.name': displayName,
                'spectators.$.publicId': user?.publicId ?? '',
                'spectators.$.avatar': user?.avatar ?? null,
                'spectators.$.connected': true,
                'spectators.$.lastSeenAt': now,
              },
            },
            { returnDocument: 'after' },
          ).lean()
        : await GameRoom.findOneAndUpdate(
            { _id: room._id, 'spectators.userId': { $ne: auth.userId } },
            {
              $pull: { pendingSpectators: { userId: auth.userId } },
              $push: {
                spectators: {
                  membershipId: new mongoose.Types.ObjectId().toString(),
                  userId: auth.userId,
                  name: displayName,
                  publicId: user?.publicId ?? '',
                  avatar: user?.avatar ?? null,
                  connected: true,
                  joinedAt: now,
                  lastSeenAt: now,
                },
              },
            },
            { returnDocument: 'after' },
          ).lean()

      const serialized = serializeGameRoom(updatedSpecRoom ?? room)
      emitPlayFlowEvent(String(room._id), 'spectator-joined', {
        room: serialized,
        spectatorCount: serialized.spectatorCount,
      })
      return NextResponse.json({ room: serialized, isSpectator: true, role: 'SPECTATOR' })
    }

    const joinRoomSettings = normalizeRoomSettings(room.settings, room.maxPlayers)
    if (!alreadyInRoom && joinRoomSettings.lockPlayerJoins) {
      return NextResponse.json(
        { error: 'The host has locked new player joins for this room. You can Watch Game as a spectator instead.' },
        { status: 403 },
      )
    }

    if (!alreadyInRoom && room.status !== 'waiting') {
      return NextResponse.json(
        { error: 'This match has already started or ended. You can Watch Game as a spectator instead.' },
        { status: 409 },
      )
    }

    if (!alreadyInRoom && room.players.length >= room.maxPlayers) {
      return NextResponse.json({ error: 'This game room is full. You can Watch Game as a spectator instead.' }, { status: 409 })
    }

    const user = await User.findById(auth.userId)
      .select('name publicId avatar entertainmentProfile')
      .lean()
    const displayName = user?.entertainmentProfile?.displayName || user?.name || auth.name
    const now = new Date()

    if (alreadyInRoom) {
      const updated = await GameRoom.findOneAndUpdate(
        { _id: room._id, 'players.userId': auth.userId },
        {
          $set: {
            'players.$.name': displayName,
            'players.$.publicId': user?.publicId ?? '',
            'players.$.avatar': user?.avatar ?? null,
            'players.$.connected': true,
            'players.$.lastSeenAt': now,
          },
        },
        { returnDocument: 'after' },
      ).lean()

      const serialized = serializeGameRoom(updated ?? room)
      emitPlayFlowEvent(String(room._id), 'player-joined', { room: serialized })
      return NextResponse.json({ room: serialized })
    }

    const usedColors = new Set(room.players.map((p) => p.color))
    const allColors = getActiveColorsForCount(Math.min(4, room.maxPlayers))
    const nextColor =
      allColors.find((c) => !usedColors.has(c)) ??
      (room.gameType === 'property_tycoon' ? allColors[room.players.length % allColors.length] : undefined)
    if (!nextColor) {
      return NextResponse.json({ error: 'This game room is full.' }, { status: 409 })
    }
    const hostSide = room.players[0]?.chessSide ?? 'w'
    const nextChessSide = hostSide === 'w' ? 'b' : 'w'
    const hostMark = room.players[0]?.xoMark ?? 'X'
    const nextXoMark = hostMark === 'X' ? 'O' : 'X'

    const updated = await GameRoom.findOneAndUpdate(
      {
        _id: room._id,
        status: 'waiting',
        'players.userId': { $ne: auth.userId },
        $expr: { $lt: [{ $size: '$players' }, '$maxPlayers'] },
      },
      {
        $push: {
          players: {
            membershipId: new mongoose.Types.ObjectId().toString(),
            userId: auth.userId,
            name: displayName,
            publicId: user?.publicId ?? '',
            avatar: user?.avatar ?? null,
            color: nextColor,
            ...(room.gameType === 'chess' ? { chessSide: nextChessSide } : {}),
            ...(room.gameType === 'tictactoe' ? { xoMark: nextXoMark } : {}),
            isAi: false,
            ready: false,
            connected: true,
            joinedAt: now,
            lastSeenAt: now,
          },
        },
      },
      { returnDocument: 'after' },
    ).lean()

    if (!updated) {
      return NextResponse.json({ error: 'Room is full or no longer waiting.' }, { status: 409 })
    }

    const serialized = serializeGameRoom(updated)
    emitPlayFlowEvent(String(room._id), 'player-joined', { room: serialized })
    return NextResponse.json({ room: serialized })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
