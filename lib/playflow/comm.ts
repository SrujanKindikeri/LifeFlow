import mongoose from 'mongoose'
import PlayFlowCommRoom, { type IPlayFlowCommRoom } from '@/models/playflow/PlayFlowCommRoom'
import type { IGameRoom } from '@/models/playflow/GameRoom'
import { detectFeatureClientPlatform } from '@/lib/features/server'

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
