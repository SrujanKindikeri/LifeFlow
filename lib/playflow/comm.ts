import mongoose from 'mongoose'
import PlayFlowCommRoom, { type IPlayFlowCommRoom } from '@/models/playflow/PlayFlowCommRoom'
import PlayFlowCommSignal from '@/models/playflow/PlayFlowCommSignal'
import GameRoom, { type IGameRoom } from '@/models/playflow/GameRoom'
import { detectFeatureClientPlatform } from '@/lib/features/server'
import { emitPlayFlowEvent } from '@/lib/playflow/gameEvents'

export const COMM_PARTICIPANT_STALE_MS = 45_000

/**
 * Voice & Video rooms are supported ONLY on Web and Windows Desktop (Electron).
 * Android APK / mobile WebView clients are explicitly excluded.
 */
export function isAndroidApkRequest(headers?: Pick<Headers, 'get'>): boolean {
  if (!headers) return false
  if (detectFeatureClientPlatform(headers) === 'android') return true
  const ua = (headers.get('user-agent') ?? '').toLowerCase()
  if (ua.includes('lifeflow-android') || ua.includes('okhttp')) return true
  if (ua.includes('android') && ua.includes('; wv)')) return true
  return false
}

/**
 * PlayFlow video participant limit follows the room's configured maxPlayers (clamped 2..15).
 */
export function getPlayFlowVideoLimit(_gameType: string, roomMaxPlayers?: number): number {
  const n = typeof roomMaxPlayers === 'number' && Number.isFinite(roomMaxPlayers) ? Math.floor(roomMaxPlayers) : 4
  return Math.max(2, Math.min(15, n))
}

export async function ensureAndSyncCommRoom(
  gameRoom: Pick<IGameRoom, '_id' | 'gameType' | 'maxPlayers' | 'status' | 'players' | 'spectators'>,
): Promise<IPlayFlowCommRoom> {
  const roomObjId =
    typeof gameRoom._id === 'string'
      ? new mongoose.Types.ObjectId(gameRoom._id)
      : (gameRoom._id as mongoose.Types.ObjectId)

  const maxVideoParticipants = getPlayFlowVideoLimit(gameRoom.gameType, gameRoom.maxPlayers)
  const roomClosed = gameRoom.status === 'closed' || gameRoom.status === 'expired'

  let comm = await PlayFlowCommRoom.findOne({ roomId: roomObjId })
  if (!comm) {
    comm = await PlayFlowCommRoom.create({
      roomId: roomObjId,
      gameType: gameRoom.gameType,
      maxVideoParticipants,
      isActive: !roomClosed,
      closedReason: roomClosed ? 'Game room closed' : null,
      participants: [],
    })
    return comm
  }

  const allowedIds = new Set<string>([
    ...(gameRoom.players ?? []).filter((p) => !p.isAi).map((p) => p.userId),
    ...(gameRoom.spectators ?? []).map((s) => s.userId),
  ])
  const cutoff = Date.now() - COMM_PARTICIPANT_STALE_MS

  const filtered = roomClosed
    ? []
    : comm.participants.filter(
        (p) => allowedIds.has(p.userId) && new Date(p.lastSeenAt).getTime() >= cutoff,
      )

  let changed = false
  if (filtered.length !== comm.participants.length) {
    comm.participants = filtered
    changed = true
  }
  if (comm.maxVideoParticipants !== maxVideoParticipants) {
    comm.maxVideoParticipants = maxVideoParticipants
    changed = true
  }
  if (roomClosed && comm.isActive) {
    comm.isActive = false
    comm.closedReason = 'Game room closed'
    changed = true
  }
  if (changed) {
    await comm.save()
  }

  return comm
}

export async function removeCommParticipant(
  roomId: string | mongoose.Types.ObjectId,
  userId: string,
): Promise<void> {
  const roomObjId = typeof roomId === 'string' ? new mongoose.Types.ObjectId(roomId) : roomId
  await PlayFlowCommRoom.updateOne(
    { roomId: roomObjId },
    { $pull: { participants: { userId } } },
  ).catch(() => undefined)
}

export async function closeCommRoom(
  roomId: string | mongoose.Types.ObjectId,
  reason = 'Game room closed',
): Promise<void> {
  const roomObjId = typeof roomId === 'string' ? new mongoose.Types.ObjectId(roomId) : roomId
  await PlayFlowCommRoom.updateOne(
    { roomId: roomObjId },
    { $set: { isActive: false, closedReason: reason, participants: [] } },
  ).catch(() => undefined)
}

export async function deleteCommRoomSafely(params: {
  roomId: string | mongoose.Types.ObjectId
  actorId: string
  reason?: string
}): Promise<{ deleted: boolean; alreadyDeleted: boolean }> {
  const roomObjId =
    typeof params.roomId === 'string'
      ? new mongoose.Types.ObjectId(params.roomId)
      : params.roomId
  const roomIdStr = String(roomObjId)
  const now = new Date()
  const reason = params.reason || 'deleted_by_host'

  const claimed = await GameRoom.findOneAndUpdate(
    { _id: roomObjId, status: { $ne: 'closed' } },
    {
      $set: {
        status: 'closed',
        endedBy: params.actorId,
        endedAt: now,
        terminationReason: reason,
        pausedByHostDisconnect: false,
        autoRestartAt: null,
        autoRestartCancelled: true,
        turnDeadlineAt: null,
        expiresAt: now,
      },
      $inc: { stateVersion: 1 },
    },
    { returnDocument: 'after' },
  ).lean()

  await Promise.all([
    PlayFlowCommRoom.updateOne(
      { roomId: roomObjId },
      { $set: { isActive: false, closedReason: 'Room deleted', participants: [] } },
    ).catch(() => undefined),
    PlayFlowCommSignal.deleteMany({ roomId: roomObjId }).catch(() => undefined),
  ])

  emitPlayFlowEvent(roomIdStr, 'comm-updated', {
    commRoom: {
      roomId: roomIdStr,
      gameType: claimed?.gameType ?? 'ludo',
      maxVideoParticipants: claimed?.maxPlayers ?? 4,
      isActive: false,
      closedReason: 'Room deleted',
      participants: [],
    },
  })
  emitPlayFlowEvent(roomIdStr, 'room-closed', {
    roomId: roomIdStr,
    reason,
  })

  return {
    deleted: Boolean(claimed),
    alreadyDeleted: !claimed,
  }
}
