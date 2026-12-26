import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import GameRoom from '@/models/playflow/GameRoom'
import GameInvitation from '@/models/playflow/GameInvitation'
import {
  createInitialLudoState,
  DEFAULT_LUDO_RULES,
  getActiveColorsForCount,
} from '@/lib/playflow/ludoEngine'
import { createInitialChessState } from '@/lib/playflow/chessEngine'
import { createInitialXoState, type XoGameState } from '@/lib/playflow/tictactoeEngine'
import {
  createInitialTycoonState,
  type TycoonGameState,
} from '@/lib/playflow/propertyTycoonEngine'
import {
  createInitialSnakesLaddersState,
  type SnakesLaddersGameState,
} from '@/lib/playflow/snakesLaddersEngine'
import {
  createInitialBlackjackState,
  type BlackjackGameState,
} from '@/lib/playflow/blackjackEngine'
import { clearPlayFlowRoomEvents, emitPlayFlowEvent } from '@/lib/playflow/gameEvents'
import {
  canAccessGameRoom,
  isGameRoomHost,
  normalizeRoomSettings,
  recordAbortedMatch,
  resolveRoomRole,
  serializeGameRoom,
} from '@/lib/playflow/matchService'
import {
  canChangeSeatsSafely,
  getAvailableSeats,
  getGameMaxPlayersCap,
  normalizePlayerSeats,
} from '@/lib/playflow/roomSeatRules'

function pushRoomEvent(
  room: { roomEvents?: Array<{ id: string; type: string; message: string; actorId: string; createdAt: Date }> },
  type: string,
  message: string,
  actorId: string,
) {
  const entry = {
    id: new mongoose.Types.ObjectId().toString(),
    type,
    message,
    actorId,
    createdAt: new Date(),
  }
  const existing = Array.isArray(room.roomEvents) ? room.roomEvents : []
  room.roomEvents = [entry, ...existing].slice(0, 40)
}

export const dynamic = 'force-dynamic'

const patchSchema = z.object({
  action: z.enum([
    'ready',
    'start',
    'rematch',
    'leave',
    'heartbeat',
    'cancel_matchmaking',
    'end_match',
    'close_room',
    'kick_player',
    'update_settings',
    'approve_spectator',
    'reject_spectator',
    'remove_spectator',
    'request_promotion',
    'approve_promotion',
    'reject_promotion',
    'switch_to_spectator',
    'move_player_seat',
    'transfer_host',
    'promote_spectator',
    'move_player_to_spectator',
  ]),
  ready: z.boolean().optional(),
  targetUserId: z.string().trim().min(1).optional(),
  targetSeat: z.number().int().min(1).max(8).optional(),
  maxPlayers: z.number().int().min(2).max(8).optional(),
  settings: z
    .object({
      minPlayers: z.number().int().min(2).max(8).optional(),
      allowFriendsToJoin: z.boolean().optional(),
      allowLateJoin: z.boolean().optional(),
      allowSeatChanges: z.boolean().optional(),
      lockPlayerJoins: z.boolean().optional(),
      spectatorsEnabled: z.boolean().optional(),
      maxSpectators: z.number().int().min(0).max(100).optional(),
      allowFriendsToSpectate: z.boolean().optional(),
      allowSpectatorRoomCode: z.boolean().optional(),
      allowSpectatorRequests: z.boolean().optional(),
      requireSpectatorApproval: z.boolean().optional(),
      allowRoleSwitching: z.boolean().optional(),
      muteSpectatorChat: z.boolean().optional(),
    })
    .optional(),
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
    const room = await GameRoom.findById(roomId).lean()
    if (!room) {
      return NextResponse.json({ error: 'Game room not found' }, { status: 404 })
    }

    const allowed = await canAccessGameRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const role = resolveRoomRole(room, auth.userId)
    const isPlayer = (room.players ?? []).some((p) => p.userId === auth.userId)
    const isSpectator = role === 'SPECTATOR'
    const isPendingSpectator = role === 'PENDING_SPECTATOR'
    const serialized = serializeGameRoom(room)
    return NextResponse.json({
      room: isPendingSpectator ? { ...serialized, gameState: null } : serialized,
      isHost: isGameRoomHost(room, auth.userId),
      isSpectator,
      isPendingSpectator,
      role,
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
    const parsed = patchSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const room = await GameRoom.findById(roomId)
    if (!room) {
      return NextResponse.json({ error: 'Game room not found' }, { status: 404 })
    }

    const role = resolveRoomRole(room, auth.userId)
    if (!role) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const now = new Date()

    if (role === 'PENDING_SPECTATOR') {
      if (parsed.data.action === 'heartbeat') {
        await GameRoom.updateOne(
          { _id: room._id, 'pendingSpectators.userId': auth.userId },
          { $set: { 'pendingSpectators.$.lastSeenAt': now } },
        )
        return NextResponse.json({ ok: true, isPendingSpectator: true, role })
      }
      if (parsed.data.action === 'leave') {
        const updated = await GameRoom.findOneAndUpdate(
          { _id: room._id },
          { $pull: { pendingSpectators: { userId: auth.userId } } },
          { returnDocument: 'after' },
        ).lean()
        const serialized = serializeGameRoom(updated ?? room)
        emitPlayFlowEvent(roomId, 'spectator-rejected', {
          room: serialized,
          targetUserId: auth.userId,
        })
        return NextResponse.json({ ok: true, leftPendingSpectator: true, room: serialized })
      }
      return NextResponse.json(
        { error: 'Pending spectators must wait for host approval.' },
        { status: 403 },
      )
    }

    if (role === 'SPECTATOR') {
      if (parsed.data.action === 'heartbeat') {
        await GameRoom.updateOne(
          { _id: room._id, 'spectators.userId': auth.userId },
          {
            $set: {
              'spectators.$.connected': true,
              'spectators.$.lastSeenAt': now,
            },
          },
        )
        return NextResponse.json({ ok: true, isSpectator: true, role })
      }

      if (parsed.data.action === 'leave') {
        const updated = await GameRoom.findOneAndUpdate(
          { _id: room._id },
          {
            $pull: {
              spectators: { userId: auth.userId },
              promotionRequests: { userId: auth.userId },
            },
          },
          { returnDocument: 'after' },
        ).lean()
        const serialized = updated ? serializeGameRoom(updated) : serializeGameRoom(room)
        emitPlayFlowEvent(roomId, 'spectator-left', {
          room: serialized,
          spectatorCount: serialized.spectatorCount,
        })
        return NextResponse.json({ ok: true, leftSpectator: true, room: serialized })
      }

      if (parsed.data.action === 'request_promotion') {
        const roomSettings = normalizeRoomSettings(room.settings, room.maxPlayers)
        if (!roomSettings.allowRoleSwitching) {
          return NextResponse.json(
            { error: 'Role switching is disabled by the host.' },
            { status: 403 },
          )
        }
        if (room.status !== 'waiting') {
          return NextResponse.json(
            { error: 'Role switching is only allowed in the waiting lobby to keep the match fair.' },
            { status: 409 },
          )
        }
        if (room.players.length >= room.maxPlayers) {
          return NextResponse.json({ error: 'No player slots available.' }, { status: 409 })
        }
        const spec = (room.spectators ?? []).find((s) => s.userId === auth.userId)
        if (!spec) {
          return NextResponse.json({ error: 'Spectator record not found.' }, { status: 404 })
        }
        const updated = await GameRoom.findOneAndUpdate(
          { _id: room._id, 'promotionRequests.userId': { $ne: auth.userId } },
          {
            $push: {
              promotionRequests: {
                membershipId: spec.membershipId,
                userId: spec.userId,
                name: spec.name,
                publicId: spec.publicId,
                avatar: spec.avatar,
                connected: true,
                joinedAt: now,
                lastSeenAt: now,
              },
            },
          },
          { returnDocument: 'after' },
        ).lean()
        const serialized = serializeGameRoom(updated ?? room)
        emitPlayFlowEvent(roomId, 'promotion-requested', {
          room: serialized,
          requesterId: auth.userId,
          requesterName: spec.name,
        })
        return NextResponse.json({ ok: true, room: serialized })
      }

      return NextResponse.json(
        { error: 'Spectators have read-only access and cannot modify the match.' },
        { status: 403 },
      )
    }

    if (parsed.data.action === 'move_player_seat') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the host can move player seats.' }, { status: 403 })
      }
      const targetId = parsed.data.targetUserId
      const targetSeat = parsed.data.targetSeat
      if (!targetId || typeof targetSeat !== 'number') {
        return NextResponse.json({ error: 'targetUserId and targetSeat are required.' }, { status: 400 })
      }
      const roomSettings = normalizeRoomSettings(room.settings, room.maxPlayers)
      if (!roomSettings.allowSeatChanges) {
        return NextResponse.json({ error: 'Seat changes are disabled by room settings.' }, { status: 403 })
      }
      if (targetSeat < 1 || targetSeat > room.maxPlayers) {
        return NextResponse.json({ error: `Seat must be between 1 and ${room.maxPlayers}.` }, { status: 400 })
      }
      const safe = canChangeSeatsSafely(room, targetId)
      if (!safe.allowed) {
        return NextResponse.json({ error: safe.reason || 'Seat change not allowed right now.' }, { status: 409 })
      }
      const normalized = normalizePlayerSeats(room.players, room.maxPlayers)
      const targetPlayer = normalized.find((p) => p.userId === targetId)
      if (!targetPlayer) {
        return NextResponse.json({ error: 'Player not found in this room.' }, { status: 404 })
      }
      const occupied = normalized.some((p) => p.userId !== targetId && p.seatNumber === targetSeat)
      if (occupied) {
        return NextResponse.json({ error: `Seat ${targetSeat} is already occupied.` }, { status: 409 })
      }
      room.players = normalized.map((p) =>
        p.userId === targetId ? { ...p, seatNumber: targetSeat } : p,
      )
      pushRoomEvent(room, 'move_player_seat', `Host moved ${targetPlayer.name} to Seat ${targetSeat}.`, auth.userId)
      room.markModified('players')
      room.markModified('roomEvents')
      await room.save()
      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, 'role-changed', { room: serialized })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'transfer_host') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the host can transfer host control.' }, { status: 403 })
      }
      const targetId = parsed.data.targetUserId
      if (!targetId || targetId === auth.userId) {
        return NextResponse.json({ error: 'Select another player to transfer host to.' }, { status: 400 })
      }
      const targetPlayer = room.players.find((p) => p.userId === targetId && !p.isAi)
      if (!targetPlayer || !mongoose.Types.ObjectId.isValid(targetId)) {
        return NextResponse.json({ error: 'Target must be a connected human player.' }, { status: 404 })
      }
      room.hostId = new mongoose.Types.ObjectId(targetId)
      pushRoomEvent(room, 'transfer_host', `Host role transferred to ${targetPlayer.name}.`, auth.userId)
      room.markModified('roomEvents')
      await room.save()
      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, 'role-changed', { room: serialized })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'promote_spectator') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the host can promote spectators.' }, { status: 403 })
      }
      const targetId = parsed.data.targetUserId
      if (!targetId) {
        return NextResponse.json({ error: 'targetUserId is required.' }, { status: 400 })
      }
      const safe = canChangeSeatsSafely(room, targetId)
      if (!safe.allowed) {
        return NextResponse.json({ error: safe.reason || 'Cannot promote spectator mid-match.' }, { status: 409 })
      }
      const spec = (room.spectators ?? []).find((s) => s.userId === targetId)
      if (!spec) {
        return NextResponse.json({ error: 'Spectator not found.' }, { status: 404 })
      }
      if (room.players.length >= room.maxPlayers) {
        return NextResponse.json({ error: 'No player seats are available.' }, { status: 409 })
      }
      const normalized = normalizePlayerSeats(room.players, room.maxPlayers)
      const openSeats = getAvailableSeats(normalized, room.maxPlayers)
      const chosenSeat =
        typeof parsed.data.targetSeat === 'number' && openSeats.includes(parsed.data.targetSeat)
          ? parsed.data.targetSeat
          : openSeats[0]
      if (!chosenSeat) {
        return NextResponse.json({ error: 'No player seats are available.' }, { status: 409 })
      }
      const usedColors = new Set(normalized.map((p) => p.color))
      const allColors = getActiveColorsForCount(Math.min(4, room.maxPlayers))
      const nextColor = allColors.find((c) => !usedColors.has(c)) ?? allColors[normalized.length % allColors.length] ?? 'blue'
      const now = new Date()
      room.spectators = (room.spectators ?? []).filter((s) => s.userId !== targetId)
      room.promotionRequests = (room.promotionRequests ?? []).filter((s) => s.userId !== targetId)
      room.players = [
        ...normalized,
        {
          membershipId: spec.membershipId || new mongoose.Types.ObjectId().toString(),
          userId: spec.userId,
          name: spec.name,
          publicId: spec.publicId ?? '',
          avatar: spec.avatar ?? null,
          seatNumber: chosenSeat,
          color: nextColor,
          isAi: false,
          ready: false,
          connected: true,
          joinedAt: now,
          lastSeenAt: now,
        },
      ]
      pushRoomEvent(room, 'promote_spectator', `Host promoted ${spec.name} to Seat ${chosenSeat}.`, auth.userId)
      room.markModified('players')
      room.markModified('spectators')
      room.markModified('promotionRequests')
      room.markModified('roomEvents')
      await room.save()
      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, 'role-changed', { room: serialized, targetUserId: targetId })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'move_player_to_spectator') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the host can move players to spectator.' }, { status: 403 })
      }
      const targetId = parsed.data.targetUserId
      if (!targetId || targetId === String(room.hostId)) {
        return NextResponse.json({ error: 'Host cannot be moved to spectator while hosting.' }, { status: 400 })
      }
      const safe = canChangeSeatsSafely(room, targetId)
      if (!safe.allowed) {
        return NextResponse.json({ error: safe.reason || 'Cannot move player during an active match.' }, { status: 409 })
      }
      const roomSettings = normalizeRoomSettings(room.settings, room.maxPlayers)
      if (!roomSettings.spectatorsEnabled) {
        return NextResponse.json({ error: 'Spectators are disabled for this room.' }, { status: 403 })
      }
      if ((room.spectators?.length ?? 0) >= roomSettings.maxSpectators) {
        return NextResponse.json({ error: 'Spectator limit reached.' }, { status: 409 })
      }
      const targetPlayer = room.players.find((p) => p.userId === targetId && !p.isAi)
      if (!targetPlayer) {
        return NextResponse.json({ error: 'Human player not found.' }, { status: 404 })
      }
      const now = new Date()
      room.players = room.players.filter((p) => p.userId !== targetId)
      room.spectators = [
        ...(room.spectators ?? []).filter((s) => s.userId !== targetId),
        {
          membershipId: targetPlayer.membershipId || new mongoose.Types.ObjectId().toString(),
          userId: targetPlayer.userId,
          name: targetPlayer.name,
          publicId: targetPlayer.publicId ?? '',
          avatar: targetPlayer.avatar ?? null,
          connected: true,
          joinedAt: now,
          lastSeenAt: now,
        },
      ]
      pushRoomEvent(room, 'move_player_to_spectator', `Host moved ${targetPlayer.name} to Spectators.`, auth.userId)
      room.markModified('players')
      room.markModified('spectators')
      room.markModified('roomEvents')
      await room.save()
      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, 'role-changed', { room: serialized, targetUserId: targetId })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'update_settings') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the host can update room settings.' }, { status: 403 })
      }
      const cap = getGameMaxPlayersCap(room.gameType)
      const nextMaxPlayers =
        room.status === 'waiting' && typeof parsed.data.maxPlayers === 'number'
          ? Math.max(room.players.length, Math.min(cap, parsed.data.maxPlayers))
          : room.maxPlayers
      const merged = normalizeRoomSettings(
        { ...normalizeRoomSettings(room.settings, nextMaxPlayers), ...(parsed.data.settings ?? {}) },
        nextMaxPlayers,
      )
      room.maxPlayers = nextMaxPlayers
      room.settings = merged
      pushRoomEvent(room, 'update_settings', 'Host updated room settings.', auth.userId)
      room.markModified('settings')
      room.markModified('roomEvents')
      await room.save()
      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, 'room-settings-updated', { room: serialized })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'approve_spectator') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the host can approve spectators.' }, { status: 403 })
      }
      const targetId = parsed.data.targetUserId
      if (!targetId) {
        return NextResponse.json({ error: 'targetUserId is required.' }, { status: 400 })
      }
      const pending = (room.pendingSpectators ?? []).find((s) => s.userId === targetId)
      if (!pending) {
        return NextResponse.json({ error: 'Spectator request not found.' }, { status: 404 })
      }
      const roomSettings = normalizeRoomSettings(room.settings, room.maxPlayers)
      if ((room.spectators?.length ?? 0) >= roomSettings.maxSpectators) {
        return NextResponse.json({ error: 'Spectator limit reached.' }, { status: 409 })
      }
      const updated = await GameRoom.findOneAndUpdate(
        { _id: room._id },
        {
          $pull: { pendingSpectators: { userId: targetId } },
          $push: {
            spectators: {
              membershipId: pending.membershipId || new mongoose.Types.ObjectId().toString(),
              userId: pending.userId,
              name: pending.name,
              publicId: pending.publicId,
              avatar: pending.avatar,
              connected: true,
              joinedAt: now,
              lastSeenAt: now,
            },
          },
        },
        { returnDocument: 'after' },
      ).lean()
      const serialized = serializeGameRoom(updated ?? room)
      emitPlayFlowEvent(roomId, 'spectator-approved', { room: serialized, targetUserId: targetId })
      emitPlayFlowEvent(roomId, 'spectator-joined', {
        room: serialized,
        spectatorCount: serialized.spectatorCount,
      })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'reject_spectator') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the host can reject spectators.' }, { status: 403 })
      }
      const targetId = parsed.data.targetUserId
      if (!targetId) {
        return NextResponse.json({ error: 'targetUserId is required.' }, { status: 400 })
      }
      const updated = await GameRoom.findOneAndUpdate(
        { _id: room._id },
        { $pull: { pendingSpectators: { userId: targetId } } },
        { returnDocument: 'after' },
      ).lean()
      const serialized = serializeGameRoom(updated ?? room)
      emitPlayFlowEvent(roomId, 'spectator-rejected', { room: serialized, targetUserId: targetId })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'remove_spectator') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the host can remove spectators.' }, { status: 403 })
      }
      const targetId = parsed.data.targetUserId
      if (!targetId) {
        return NextResponse.json({ error: 'targetUserId is required.' }, { status: 400 })
      }
      const updated = await GameRoom.findOneAndUpdate(
        { _id: room._id },
        {
          $pull: {
            spectators: { userId: targetId },
            promotionRequests: { userId: targetId },
          },
        },
        { returnDocument: 'after' },
      ).lean()
      const serialized = serializeGameRoom(updated ?? room)
      emitPlayFlowEvent(roomId, 'spectator-removed', { room: serialized, targetUserId: targetId })
      emitPlayFlowEvent(roomId, 'spectator-left', {
        room: serialized,
        spectatorCount: serialized.spectatorCount,
      })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'approve_promotion') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the host can approve role changes.' }, { status: 403 })
      }
      if (room.status !== 'waiting') {
        return NextResponse.json(
          { error: 'Players can only be promoted in the waiting lobby.' },
          { status: 409 },
        )
      }
      if (room.players.length >= room.maxPlayers) {
        return NextResponse.json({ error: 'No player slots available.' }, { status: 409 })
      }
      const targetId = parsed.data.targetUserId
      if (!targetId) {
        return NextResponse.json({ error: 'targetUserId is required.' }, { status: 400 })
      }
      const spec = (room.spectators ?? []).find((s) => s.userId === targetId)
      if (!spec) {
        return NextResponse.json({ error: 'Spectator not found.' }, { status: 404 })
      }
      const allColors = getActiveColorsForCount(4)
      const usedColors = new Set(room.players.map((p) => p.color))
      const assignedColor = allColors.find((c) => !usedColors.has(c)) ?? allColors[room.players.length % 4]

      const updated = await GameRoom.findOneAndUpdate(
        { _id: room._id, 'players.userId': { $ne: targetId } },
        {
          $pull: {
            spectators: { userId: targetId },
            promotionRequests: { userId: targetId },
          },
          $push: {
            players: {
              membershipId: new mongoose.Types.ObjectId().toString(),
              userId: spec.userId,
              name: spec.name,
              publicId: spec.publicId,
              avatar: spec.avatar,
              color: assignedColor,
              ...(room.gameType === 'chess' ? { chessSide: room.players[0]?.chessSide === 'w' ? 'b' : 'w' } : {}),
              ...(room.gameType === 'tictactoe' ? { xoMark: room.players[0]?.xoMark === 'X' ? 'O' : 'X' } : {}),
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
      const serialized = serializeGameRoom(updated ?? room)
      emitPlayFlowEvent(roomId, 'role-changed', { room: serialized, targetUserId: targetId, newRole: 'PLAYER' })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'reject_promotion') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the host can reject promotion requests.' }, { status: 403 })
      }
      const targetId = parsed.data.targetUserId
      if (!targetId) {
        return NextResponse.json({ error: 'targetUserId is required.' }, { status: 400 })
      }
      const updated = await GameRoom.findOneAndUpdate(
        { _id: room._id },
        { $pull: { promotionRequests: { userId: targetId } } },
        { returnDocument: 'after' },
      ).lean()
      const serialized = serializeGameRoom(updated ?? room)
      emitPlayFlowEvent(roomId, 'role-changed', { room: serialized, targetUserId: targetId })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'switch_to_spectator') {
      if (isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'The room host cannot switch to spectator.' }, { status: 403 })
      }
      if (room.status !== 'waiting') {
        return NextResponse.json(
          { error: 'Players cannot switch to spectator mid-match. Leave and rejoin for the next match.' },
          { status: 409 },
        )
      }
      const roomSettings = normalizeRoomSettings(room.settings, room.maxPlayers)
      if (!roomSettings.allowRoleSwitching || !roomSettings.spectatorsEnabled) {
        return NextResponse.json({ error: 'Role switching to spectator is disabled.' }, { status: 403 })
      }
      if ((room.spectators?.length ?? 0) >= roomSettings.maxSpectators) {
        return NextResponse.json({ error: 'Spectator limit reached.' }, { status: 409 })
      }
      const player = room.players.find((p) => p.userId === auth.userId)
      if (!player) {
        return NextResponse.json({ error: 'Player record not found.' }, { status: 404 })
      }
      const updated = await GameRoom.findOneAndUpdate(
        { _id: room._id },
        {
          $pull: { players: { userId: auth.userId } },
          $push: {
            spectators: {
              membershipId: new mongoose.Types.ObjectId().toString(),
              userId: player.userId,
              name: player.name,
              publicId: player.publicId,
              avatar: player.avatar,
              connected: true,
              joinedAt: now,
              lastSeenAt: now,
            },
          },
        },
        { returnDocument: 'after' },
      ).lean()
      const serialized = serializeGameRoom(updated ?? room)
      emitPlayFlowEvent(roomId, 'role-changed', { room: serialized, targetUserId: auth.userId, newRole: 'SPECTATOR' })
      return NextResponse.json({ room: serialized, isSpectator: true, role: 'SPECTATOR' })
    }

    if (parsed.data.action === 'heartbeat') {
      const setUpdate: Record<string, unknown> = {
        'players.$.connected': true,
        'players.$.lastSeenAt': now,
      }
      if (isGameRoomHost(room, auth.userId) && room.pausedByHostDisconnect) {
        setUpdate.pausedByHostDisconnect = false
      }
      await GameRoom.updateOne(
        { _id: room._id, 'players.userId': auth.userId },
        { $set: setUpdate },
      )
      if (isGameRoomHost(room, auth.userId) && room.pausedByHostDisconnect) {
        const updated = await GameRoom.findById(room._id).lean()
        if (updated) {
          emitPlayFlowEvent(roomId, 'state', { room: serializeGameRoom(updated) })
        }
      }
      return NextResponse.json({ ok: true })
    }

    if (parsed.data.action === 'leave') {
      if (room.status === 'waiting') {
        const updated = await GameRoom.findOneAndUpdate(
          { _id: room._id },
          { $pull: { players: { userId: auth.userId } } },
          { returnDocument: 'after' },
        ).lean()
        const serialized = updated ? serializeGameRoom(updated) : null
        if (serialized) {
          emitPlayFlowEvent(roomId, 'state', { room: serialized })
        }
      } else {
        const setUpdate: Record<string, unknown> = {
          'players.$.connected': false,
          'players.$.lastSeenAt': now,
        }
        if (room.status === 'playing' && isGameRoomHost(room, auth.userId)) {
          setUpdate.pausedByHostDisconnect = true
        }
        await GameRoom.updateOne(
          { _id: room._id, 'players.userId': auth.userId },
          { $set: setUpdate },
        )
        const updated = await GameRoom.findById(room._id).lean()
        if (updated) {
          emitPlayFlowEvent(roomId, 'state', { room: serializeGameRoom(updated) })
        }
      }
      return NextResponse.json({ ok: true })
    }

    if (parsed.data.action === 'end_match') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the room host can end the match.' }, { status: 403 })
      }
      if (room.status !== 'playing') {
        return NextResponse.json({ error: 'Match is not currently active.' }, { status: 409 })
      }

      const hostPlayer = room.players.find((p) => p.userId === auth.userId)
      const hostName = hostPlayer?.name || auth.name || 'Host'

      room.status = 'finished'
      room.completedAt = now
      room.endedBy = auth.userId
      room.endedAt = now
      room.terminationReason = 'ended_by_host'
      room.pausedByHostDisconnect = false
      room.turnDeadlineAt = null
      room.stateVersion += 1
      room.gameState =
        room.gameType === 'snakes_ladders'
          ? {
              ...(room.gameState as SnakesLaddersGameState),
              phase: 'finished',
              diceValue: null,
              winnerId: null,
              logs: [
                `Match ended by host (${hostName}).`,
                ...((room.gameState as SnakesLaddersGameState)?.logs ?? []),
              ],
            }
          : ({
              ...(room.gameState as unknown as Record<string, unknown>),
              phase: 'finished',
              diceValue: null,
              winner: null,
              lastEvent: `Match ended by host (${hostName}).`,
            } as typeof room.gameState)
      room.markModified('gameState')
      await room.save()

      await recordAbortedMatch(room, {
        endedBy: auth.userId,
        endedByName: hostName,
        reason: 'ended_by_host',
      })

      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, 'match-ended-by-host', {
        room: serialized,
        endedBy: auth.userId,
        endedByName: hostName,
      })
      return NextResponse.json({ ok: true, room: serialized })
    }

    if (parsed.data.action === 'close_room') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the room host can close the room.' }, { status: 403 })
      }
      if (room.status === 'closed') {
        return NextResponse.json({
          ok: true,
          alreadyClosed: true,
          message: 'Room is already closed.',
          room: serializeGameRoom(room),
        })
      }

      const hostPlayer = room.players.find((p) => p.userId === auth.userId)
      const hostName = hostPlayer?.name || auth.name || 'Host'
      const wasPlaying = room.status === 'playing'

      const setFields: Record<string, unknown> = {
        status: 'closed',
        endedBy: auth.userId,
        endedAt: now,
        terminationReason: 'closed_by_host',
        pausedByHostDisconnect: false,
        turnDeadlineAt: null,
        expiresAt: now,
      }
      if (wasPlaying) {
        setFields.completedAt = now
        setFields.gameState = {
          ...room.gameState,
          phase: 'finished',
          diceValue: null,
          winner: null,
          lastEvent: `Room closed by host (${hostName}).`,
        }
      }

      const updatedRoom = await GameRoom.findOneAndUpdate(
        { _id: room._id, status: { $ne: 'closed' } },
        { $set: setFields, $inc: { stateVersion: 1 } },
        { returnDocument: 'after' },
      )

      if (!updatedRoom) {
        const latest = await GameRoom.findById(room._id).lean()
        return NextResponse.json({
          ok: true,
          alreadyClosed: true,
          message: 'Room is already closed.',
          room: latest ? serializeGameRoom(latest) : serializeGameRoom(room),
        })
      }

      if (wasPlaying) {
        await recordAbortedMatch(updatedRoom, {
          endedBy: auth.userId,
          endedByName: hostName,
          reason: 'ended_by_host',
        })
      }

      await GameInvitation.updateMany(
        { roomId: room._id, status: 'pending' },
        { $set: { status: 'expired' } },
      )

      const serialized = serializeGameRoom(updatedRoom)
      emitPlayFlowEvent(roomId, 'room-closed', {
        room: serialized,
        endedBy: auth.userId,
        endedByName: hostName,
      })
      clearPlayFlowRoomEvents(roomId)

      return NextResponse.json({
        ok: true,
        message: 'Room closed successfully.',
        room: serialized,
      })
    }

    if (parsed.data.action === 'kick_player') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the room host can remove players.' }, { status: 403 })
      }
      if (room.status !== 'waiting') {
        return NextResponse.json({ error: 'Players can only be removed before the match starts.' }, { status: 409 })
      }
      const targetUserId = parsed.data.targetUserId
      if (!targetUserId) {
        return NextResponse.json({ error: 'targetUserId is required.' }, { status: 400 })
      }
      if (targetUserId === auth.userId) {
        return NextResponse.json({ error: 'Host cannot remove themselves from the lobby.' }, { status: 400 })
      }
      const exists = room.players.some((p) => p.userId === targetUserId)
      if (!exists) {
        return NextResponse.json({ error: 'Player not found in lobby.' }, { status: 404 })
      }

      const updated = await GameRoom.findOneAndUpdate(
        { _id: room._id },
        {
          $pull: { players: { userId: targetUserId } },
          $inc: { stateVersion: 1 },
        },
        { returnDocument: 'after' },
      ).lean()
      const serialized = serializeGameRoom(updated ?? room)
      emitPlayFlowEvent(roomId, 'player-kicked', { room: serialized, targetUserId })
      return NextResponse.json({ ok: true, room: serialized })
    }

    if (parsed.data.action === 'cancel_matchmaking') {
      if (!isGameRoomHost(room, auth.userId) || room.status !== 'waiting') {
        return NextResponse.json({ error: 'Cannot cancel matchmaking for this room.' }, { status: 400 })
      }
      room.status = 'expired'
      room.expiresAt = now
      await room.save()
      emitPlayFlowEvent(roomId, 'state', { room: serializeGameRoom(room) })
      return NextResponse.json({ ok: true, room: serializeGameRoom(room) })
    }

    if (parsed.data.action === 'ready') {
      if (room.status !== 'waiting') {
        return NextResponse.json({ error: 'Match already started.' }, { status: 409 })
      }
      const nextReady = typeof parsed.data.ready === 'boolean' ? parsed.data.ready : true
      const updated = await GameRoom.findOneAndUpdate(
        { _id: room._id, 'players.userId': auth.userId },
        {
          $set: {
            'players.$.ready': nextReady,
            'players.$.lastSeenAt': now,
          },
        },
        { returnDocument: 'after' },
      ).lean()
      const serialized = serializeGameRoom(updated ?? room)
      emitPlayFlowEvent(roomId, 'player-ready', { room: serialized })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'start') {
      if (!isGameRoomHost(room, auth.userId)) {
        return NextResponse.json({ error: 'Only the room host can start the match.' }, { status: 403 })
      }
      if (room.status !== 'waiting') {
        return NextResponse.json({ error: 'Match is not in waiting state.' }, { status: 409 })
      }
      const minReq = Math.max(2, room.settings?.minPlayers ?? 2)
      if (room.players.length < minReq) {
        return NextResponse.json(
          { error: `At least ${minReq} players are required to start.` },
          { status: 400 },
        )
      }
      const unready = room.players.filter((p) => !p.isAi && !p.ready && p.userId !== String(room.hostId))
      if (unready.length > 0) {
        return NextResponse.json(
          { error: 'All joined players must mark Ready before starting.' },
          { status: 400 },
        )
      }

      const activeColors = getActiveColorsForCount(Math.min(4, room.players.length))
      room.players.forEach((p, idx) => {
        p.color = activeColors[idx % activeColors.length]
        p.ready = true
        if (room.gameType === 'chess' && !p.chessSide) {
          p.chessSide = idx === 0 ? 'w' : 'b'
        }
        if (room.gameType === 'tictactoe' && !p.xoMark) {
          p.xoMark = idx === 0 ? 'X' : 'O'
        }
      })
      room.status = 'playing'
      room.startedAt = now
      room.completedAt = null
      room.recordedMatchId = null
      room.endedBy = null
      room.endedAt = null
      room.terminationReason = null
      room.pausedByHostDisconnect = false
      const tycoonRules =
        room.gameType === 'property_tycoon'
          ? (room.gameState as TycoonGameState)?.rules
          : undefined
      const bjRules =
        room.gameType === 'blackjack'
          ? (room.gameState as BlackjackGameState)?.rules
          : undefined
      room.turnDeadlineAt =
        room.gameType === 'chess' || room.gameType === 'tictactoe'
          ? null
          : room.gameType === 'property_tycoon'
            ? tycoonRules && tycoonRules.turnTimerSeconds > 0
              ? new Date(now.getTime() + tycoonRules.turnTimerSeconds * 1000)
              : null
            : new Date(now.getTime() + 30_000)
      room.stateVersion += 1
      room.gameState =
        room.gameType === 'chess'
          ? createInitialChessState(room.timeControl || 'blitz_5', 'playing', now.getTime())
          : room.gameType === 'tictactoe'
            ? createInitialXoState('playing')
            : room.gameType === 'property_tycoon'
              ? createInitialTycoonState(
                  room.players.map((p) => p.userId),
                  tycoonRules,
                  'playing',
                )
              : room.gameType === 'snakes_ladders'
                ? (() => {
                    const prev = room.gameState as SnakesLaddersGameState | undefined
                    const order = room.players.map((p) => p.userId)
                    if (prev?.board?.seed) {
                      const positions: Record<string, number> = {}
                      for (const id of order) positions[id] = 0
                      return {
                        ...prev,
                        phase: 'playing' as const,
                        playerOrder: order,
                        turnIndex: 0,
                        positions,
                        diceValue: null,
                        moveCount: 0,
                        winnerId: null,
                        rankings: [],
                        lastEvent: null,
                      }
                    }
                    return createInitialSnakesLaddersState(order, 'playing')
                  })()
                : room.gameType === 'blackjack'
                  ? createInitialBlackjackState(
                      room.players.map((p) => p.userId),
                      bjRules,
                      'betting',
                    )
                  : createInitialLudoState(activeColors, DEFAULT_LUDO_RULES)
      room.markModified('gameState')
      await room.save()

      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, 'match-started', { room: serialized })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.action === 'rematch') {
      if (!isGameRoomHost(room, auth.userId) && room.mode !== 'solo') {
        return NextResponse.json({ error: 'Only the room host can start a rematch.' }, { status: 403 })
      }
      if (room.status === 'closed' || room.status === 'expired') {
        return NextResponse.json({ error: 'Cannot rematch in a closed room.' }, { status: 409 })
      }
      const activeColors = room.players.map((p) => p.color)
      if (room.gameType === 'chess') {
        room.players.forEach((p) => {
          p.chessSide = p.chessSide === 'w' ? 'b' : 'w'
        })
      }
      if (room.gameType === 'tictactoe') {
        room.players.forEach((p) => {
          p.xoMark = p.xoMark === 'X' ? 'O' : 'X'
        })
      }
      const prevXoScores =
        room.gameType === 'tictactoe' ? (room.gameState as XoGameState)?.scores : undefined
      const prevTycoonRules =
        room.gameType === 'property_tycoon'
          ? (room.gameState as TycoonGameState)?.rules
          : undefined
      const prevBjRules =
        room.gameType === 'blackjack'
          ? (room.gameState as BlackjackGameState)?.rules
          : undefined
      room.status = 'playing'
      room.matchNumber = (room.matchNumber || 1) + 1
      room.startedAt = now
      room.completedAt = null
      room.recordedMatchId = null
      room.endedBy = null
      room.endedAt = null
      room.terminationReason = null
      room.pausedByHostDisconnect = false
      room.turnDeadlineAt =
        room.gameType === 'chess' || room.gameType === 'tictactoe'
          ? null
          : room.gameType === 'property_tycoon'
            ? prevTycoonRules && prevTycoonRules.turnTimerSeconds > 0
              ? new Date(now.getTime() + prevTycoonRules.turnTimerSeconds * 1000)
              : null
            : new Date(now.getTime() + 30_000)
      room.stateVersion += 1
      room.gameState =
        room.gameType === 'chess'
          ? createInitialChessState(room.timeControl || 'blitz_5', 'playing', now.getTime())
          : room.gameType === 'tictactoe'
            ? createInitialXoState('playing', prevXoScores)
            : room.gameType === 'property_tycoon'
              ? createInitialTycoonState(
                  room.players.map((p) => p.userId),
                  prevTycoonRules,
                  'playing',
                )
              : room.gameType === 'snakes_ladders'
                ? createInitialSnakesLaddersState(
                    room.players.map((p) => p.userId),
                    'playing',
                  )
                : room.gameType === 'blackjack'
                  ? createInitialBlackjackState(
                      room.players.map((p) => p.userId),
                      prevBjRules,
                      'betting',
                    )
                  : createInitialLudoState(activeColors, DEFAULT_LUDO_RULES)
      room.markModified('gameState')
      await room.save()

      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, 'rematch', { room: serialized })
      return NextResponse.json({ room: serialized })
    }

    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
