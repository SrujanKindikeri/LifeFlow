import crypto from 'node:crypto'
import mongoose from 'mongoose'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'
import WatchRoomInvitation from '@/models/entertainment/WatchRoomInvitation'
import type { IWatchRoom } from '@/models/entertainment/WatchRoom'

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

export function generateRoomCode(length = 6): string {
  const bytes = crypto.randomBytes(length)
  let out = ''
  for (let i = 0; i < length; i++) {
    out += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length]
  }
  return out
}

export function isRoomHost(room: Pick<IWatchRoom, 'hostId'>, userId: string): boolean {
  return String(room.hostId) === userId
}

export function isRoomParticipant(
  room: Pick<IWatchRoom, 'participants'>,
  userId: string,
): boolean {
  return room.participants.some((p) => p.userId === userId)
}

export async function canAccessRoom(
  room: Pick<IWatchRoom, '_id' | 'hostId' | 'privacy' | 'participants'>,
  userId: string,
): Promise<boolean> {
  if (isRoomHost(room, userId)) return true
  if (isRoomParticipant(room, userId)) return true
  if (room.privacy === 'public') return true

  const hostObjectId = new mongoose.Types.ObjectId(String(room.hostId))
  const userObjectId = new mongoose.Types.ObjectId(userId)

  const invitation = await WatchRoomInvitation.findOne({
    roomId: room._id,
    inviteeId: userObjectId,
    status: { $in: ['pending', 'accepted'] },
  })
    .select('_id')
    .lean()
  if (invitation) return true

  if (room.privacy === 'friends') {
    const friendship = await EntertainmentFriend.findOne({
      status: 'accepted',
      $or: [
        { requesterId: hostObjectId, recipientId: userObjectId },
        { requesterId: userObjectId, recipientId: hostObjectId },
      ],
    })
      .select('_id')
      .lean()
    if (friendship) return true
  }

  return false
}

export function deduplicateParticipants<
  T extends { userId: string; role?: string; lastSeenAt?: Date | string },
>(participants: T[], hostId?: string): T[] {
  const byUser = new Map<string, T>()
  for (const p of participants) {
    if (!p?.userId) continue
    const existing = byUser.get(p.userId)
    if (!existing) {
      byUser.set(p.userId, {
        ...p,
        ...(hostId && p.userId === hostId ? { role: 'host' } : {}),
      })
      continue
    }
    const existingTime = existing.lastSeenAt ? new Date(existing.lastSeenAt).getTime() : 0
    const nextTime = p.lastSeenAt ? new Date(p.lastSeenAt).getTime() : 0
    const mergedRole =
      (hostId && p.userId === hostId) || existing.role === 'host' || p.role === 'host'
        ? 'host'
        : (p.role ?? existing.role)
    byUser.set(p.userId, {
      ...(nextTime >= existingTime ? p : existing),
      role: mergedRole,
    })
  }
  return Array.from(byUser.values())
}

