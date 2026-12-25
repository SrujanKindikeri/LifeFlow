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
import { clearPlayFlowRoomEvents, emitPlayFlowEvent } from '@/lib/playflow/gameEvents'
import {
  canAccessGameRoom,
  isGameRoomHost,
  recordAbortedMatch,
  serializeGameRoom,
} from '@/lib/playflow/matchService'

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
  ]),
  ready: z.boolean().optional(),
  targetUserId: z.string().trim().min(1).optional(),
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

    return NextResponse.json({
      room: serializeGameRoom(room),
      isHost: isGameRoomHost(room, auth.userId),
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

    const isMember = room.players.some((p) => p.userId === auth.userId)
    if (!isMember && !isGameRoomHost(room, auth.userId)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const now = new Date()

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
      room.gameState = {
        ...room.gameState,
        phase: 'finished',
        diceValue: null,
        winner: null,
        lastEvent: `Match ended by host (${hostName}).`,
      }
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
      if (room.players.length < 2) {
        return NextResponse.json({ error: 'At least 2 players are required to start.' }, { status: 400 })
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
