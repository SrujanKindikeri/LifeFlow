import mongoose from 'mongoose'
import type { IListeningRoom, IListeningRoomParticipant } from '@/models/entertainment/ListeningRoom'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'
import ListeningRoomInvitation from '@/models/entertainment/ListeningRoomInvitation'

export function isListeningHost(
  room: Pick<IListeningRoom, 'hostId'>,
  userId: string,
): boolean {
  return String(room.hostId) === userId
}

export function deduplicateListeningParticipants(
  participants: IListeningRoomParticipant[],
  hostId: string,
): IListeningRoomParticipant[] {
  const normalizedHostId = String(hostId).trim()
  const map = new Map<string, IListeningRoomParticipant>()
  for (const p of participants) {
    if (!p?.userId) continue
    const uid = String(p.userId).trim()
    if (!uid) continue
    const existing = map.get(uid)
    const normalizedRole = uid === normalizedHostId ? 'host' : 'listener'
    const membershipId = p.membershipId || existing?.membershipId || `${normalizedHostId}:${uid}`
    if (!existing) {
      map.set(uid, { ...p, userId: uid, membershipId, role: normalizedRole })
    } else {
      const existingSeen = new Date(existing.lastSeenAt || 0).getTime()
      const currentSeen = new Date(p.lastSeenAt || 0).getTime()
      if (currentSeen >= existingSeen) {
        map.set(uid, { ...p, userId: uid, membershipId, role: normalizedRole })
      }
    }
  }
  return Array.from(map.values())
}

export async function canAccessListeningRoom(
  room: Pick<IListeningRoom, '_id' | 'hostId' | 'privacy' | 'participants'>,
  userId: string,
): Promise<boolean> {
  if (String(room.hostId) === userId) return true
  if (room.privacy === 'public') return true
  if (room.participants.some((p) => p.userId === userId)) return true

  const userObjId = new mongoose.Types.ObjectId(userId)
  const invited = await ListeningRoomInvitation.exists({
    roomId: room._id,
    inviteeId: userObjId,
    status: { $in: ['pending', 'accepted'] },
  })
  if (invited) return true

  if (room.privacy === 'friends') {
    const friendship = await EntertainmentFriend.exists({
      status: 'accepted',
      $or: [
        { requesterId: room.hostId, recipientId: userObjId },
        { requesterId: userObjId, recipientId: room.hostId },
      ],
    })
    return Boolean(friendship)
  }

  return false
}
