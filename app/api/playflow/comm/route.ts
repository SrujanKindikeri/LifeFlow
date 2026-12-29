import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import UserSession from '@/models/UserSession'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'
import GameRoom from '@/models/playflow/GameRoom'
import PlayFlowCommRoom from '@/models/playflow/PlayFlowCommRoom'
import { createInitialLudoState, DEFAULT_LUDO_RULES, getActiveColorsForCount } from '@/lib/playflow/ludoEngine'
import { canAccessGameRoom, normalizeRoomSettings } from '@/lib/playflow/matchService'
import {
  COMM_PARTICIPANT_STALE_MS,
  deleteCommRoomSafely,
  ensureAndSyncCommRoom,
  isAndroidApkRequest,
} from '@/lib/playflow/comm'
import { requirePermission, writeAuditLog } from '@/lib/admin-auth'

export const dynamic = 'force-dynamic'

const createOrJoinSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create'),
    mode: z.enum(['voice', 'video']).default('voice'),
    name: z.string().trim().min(1).max(80).optional(),
    privacy: z.enum(['public', 'friends', 'private']).default('friends'),
    maxPlayers: z.number().int().min(2).max(8).default(4),
  }),
  z.object({
    action: z.literal('join_by_code'),
    roomCode: z.string().trim().min(4).max(12),
  }),
])

function generateRoomCode(): string {
  return crypto.randomBytes(3).toString('hex').toUpperCase()
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    if (isAndroidApkRequest(req.headers)) {
      return NextResponse.json(
        { error: 'Voice & Video rooms are available on Web and Windows Desktop only.' },
        { status: 403 },
      )
    }

    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    let isPlayFlowAdmin = false
    try {
      await requirePermission('playflow', 'edit', { skipActivityUpdate: true })
      isPlayFlowAdmin = true
    } catch {
      isPlayFlowAdmin = false
    }

    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const friendships = await EntertainmentFriend.find({
      status: 'accepted',
      $or: [{ requesterId: userObjId }, { recipientId: userObjId }],
    })
      .select('requesterId recipientId')
      .lean()

    const friendIds = friendships.map((f) =>
      String(f.requesterId) === auth.userId ? String(f.recipientId) : String(f.requesterId),
    )
    const friendSet = new Set(friendIds)

    // Active comm rooms (with non-stale participants or recently created)
    const cutoff = new Date(Date.now() - COMM_PARTICIPANT_STALE_MS)
    const commDocs = await PlayFlowCommRoom.find({ isActive: true }).sort({ updatedAt: -1 }).limit(40).lean()
    const roomIds = commDocs.map((c) => c.roomId)
    const gameRooms = await GameRoom.find({
      _id: { $in: roomIds },
      status: { $in: ['waiting', 'playing', 'finished'] },
    }).lean()
    const gameRoomMap = new Map(gameRooms.map((r) => [String(r._id), r]))

    const visibleRooms: Array<{
      roomId: string
      roomCode: string
      name: string
      gameType: string
      privacy: string
      hostId: string
      hostName: string
      maxVideoParticipants: number
      hasVoice: boolean
      hasVideo: boolean
      canDelete: boolean
      participants: Array<{
        userId: string
        name: string
        avatar: string | null
        mode: 'voice' | 'video'
        audioEnabled: boolean
        videoEnabled: boolean
      }>
    }> = []

    const friendCommMap = new Map<string, { roomId: string; roomName: string; mode: 'voice' | 'video' }>()

    for (const c of commDocs) {
      const gr = gameRoomMap.get(String(c.roomId))
      if (!gr) continue

      const isHostOrMember =
        String(gr.hostId) === auth.userId ||
        gr.players.some((p) => p.userId === auth.userId) ||
        (gr.spectators ?? []).some((s) => s.userId === auth.userId)
      const isFriendOfHost = friendSet.has(String(gr.hostId))
      const canSee =
        gr.privacy === 'public' ||
        isHostOrMember ||
        (gr.privacy === 'friends' && isFriendOfHost)
      if (!canSee) continue

      const activeParticipants = (c.participants ?? []).filter(
        (p) => new Date(p.lastSeenAt).getTime() >= cutoff.getTime(),
      )
      if (activeParticipants.length === 0 && !isHostOrMember) continue

      const hostPlayer = gr.players.find((p) => p.userId === String(gr.hostId))
      const hasVideo = activeParticipants.some((p) => p.mode === 'video' || p.videoEnabled)
      const hasVoice = activeParticipants.length > 0

      for (const p of activeParticipants) {
        if (friendSet.has(p.userId)) {
          friendCommMap.set(p.userId, {
            roomId: String(gr._id),
            roomName: gr.name,
            mode: p.mode === 'video' || p.videoEnabled ? 'video' : 'voice',
          })
        }
      }

      visibleRooms.push({
        roomId: String(gr._id),
        roomCode: gr.roomCode,
        name: gr.name,
        gameType: gr.gameType,
        privacy: gr.privacy,
        hostId: String(gr.hostId),
        hostName: hostPlayer?.name || 'Host',
        maxVideoParticipants: c.maxVideoParticipants,
        hasVoice,
        hasVideo,
        canDelete: String(gr.hostId) === auth.userId || isPlayFlowAdmin,
        participants: activeParticipants.map((p) => ({
          userId: p.userId,
          name: p.name,
          avatar: p.avatar ?? null,
          mode: p.mode,
          audioEnabled: p.audioEnabled,
          videoEnabled: p.videoEnabled,
        })),
      })
    }

    // Online friends via active UserSession within last 10 minutes
    const onlineCutoff = new Date(Date.now() - 10 * 60 * 1000)
    const friendObjectIds = friendIds
      .filter((id) => mongoose.Types.ObjectId.isValid(id))
      .map((id) => new mongoose.Types.ObjectId(id))

    const [friendUsers, activeSessions] = await Promise.all([
      friendObjectIds.length > 0
        ? User.find({ _id: { $in: friendObjectIds } })
            .select('name publicId avatar entertainmentProfile.showOnlineStatus')
            .lean()
        : [],
      friendObjectIds.length > 0
        ? UserSession.find({
            userId: { $in: friendObjectIds },
            revokedAt: null,
            lastActiveAt: { $gte: onlineCutoff },
          })
            .select('userId')
            .lean()
        : [],
    ])

    const onlineUserSet = new Set(activeSessions.map((s) => String(s.userId)))
    const onlineFriends = friendUsers
      .filter((u) => {
        const show = (u as { entertainmentProfile?: { showOnlineStatus?: boolean } }).entertainmentProfile?.showOnlineStatus !== false
        return show && (onlineUserSet.has(String(u._id)) || friendCommMap.has(String(u._id)))
      })
      .map((u) => {
        const commInfo = friendCommMap.get(String(u._id)) ?? null
        return {
          userId: String(u._id),
          name: u.name || 'Friend',
          publicId: u.publicId || '',
          avatar: u.avatar ?? null,
          inComm: commInfo,
        }
      })

    const activeVoiceRooms = visibleRooms.filter((r) => r.hasVoice && !r.hasVideo).length
    const activeVideoRooms = visibleRooms.filter((r) => r.hasVideo).length

    return NextResponse.json({
      overview: {
        activeVoiceRooms,
        activeVideoRooms,
        totalActiveRooms: visibleRooms.length,
        onlineFriendsCount: onlineFriends.length,
        friendsInVoiceCount: onlineFriends.filter((f) => f.inComm?.mode === 'voice').length,
        friendsInVideoCount: onlineFriends.filter((f) => f.inComm?.mode === 'video').length,
      },
      rooms: visibleRooms,
      onlineFriends,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    if (isAndroidApkRequest(req.headers)) {
      return NextResponse.json(
        { error: 'Voice & Video rooms are available on Web and Windows Desktop only.' },
        { status: 403 },
      )
    }

    const auth = await requireAuth({ skipActivityUpdate: true })
    const body = await req.json().catch(() => null)
    const parsed = createOrJoinSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid request payload' }, { status: 400 })
    }

    await connectDB()
    const user = await User.findById(auth.userId).select('name publicId avatar').lean()
    const displayName = user?.name || auth.name || 'Player'
    const now = new Date()

    if (parsed.data.action === 'join_by_code') {
      const code = parsed.data.roomCode.toUpperCase()
      const room = await GameRoom.findOne({ roomCode: code, status: { $in: ['waiting', 'playing', 'finished'] } })
      if (!room) {
        return NextResponse.json({ error: 'Communication room not found or has been deleted.' }, { status: 404 })
      }
      const existingComm = await PlayFlowCommRoom.findOne({ roomId: room._id }).select('isActive').lean()
      if (existingComm && existingComm.isActive === false) {
        return NextResponse.json({ error: 'Communication room has been deleted.' }, { status: 404 })
      }
      const allowed = await canAccessGameRoom(room, auth.userId)
      if (!allowed) {
        return NextResponse.json({ error: 'You do not have permission to join this private room.' }, { status: 403 })
      }

      const alreadyMember =
        room.players.some((p) => p.userId === auth.userId) ||
        (room.spectators ?? []).some((s) => s.userId === auth.userId)

      if (!alreadyMember) {
        if (room.players.length < room.maxPlayers) {
          const colors = getActiveColorsForCount(Math.min(4, room.maxPlayers))
          const usedColors = new Set(room.players.map((p) => p.color))
          const nextColor = colors.find((c) => !usedColors.has(c)) ?? colors[room.players.length % colors.length]
          room.players.push({
            membershipId: new mongoose.Types.ObjectId().toString(),
            userId: auth.userId,
            name: displayName,
            publicId: user?.publicId ?? '',
            avatar: user?.avatar ?? null,
            seatNumber: room.players.length + 1,
            color: nextColor,
            isAi: false,
            ready: true,
            connected: true,
            joinedAt: now,
            lastSeenAt: now,
          })
          await room.save()
        } else {
          return NextResponse.json({ error: 'Room is full.' }, { status: 409 })
        }
      }

      await ensureAndSyncCommRoom(room)
      return NextResponse.json({
        roomId: String(room._id),
        roomCode: room.roomCode,
        name: room.name,
        gameType: room.gameType,
      })
    }

    // Create a new Voice/Video room backed by a PlayFlow GameRoom + PlayFlowCommRoom
    let roomCode = generateRoomCode()
    for (let i = 0; i < 5; i++) {
      const exists = await GameRoom.exists({ roomCode })
      if (!exists) break
      roomCode = generateRoomCode()
    }

    const totalSeats = parsed.data.maxPlayers
    const activeColors = getActiveColorsForCount(Math.min(4, totalSeats))
    const room = await GameRoom.create({
      gameType: 'ludo',
      roomCode,
      name:
        parsed.data.name ||
        (parsed.data.mode === 'video' ? `${displayName}'s Video Lounge` : `${displayName}'s Voice Lounge`),
      mode: 'friends',
      privacy: parsed.data.privacy,
      hostId: new mongoose.Types.ObjectId(auth.userId),
      maxPlayers: totalSeats,
      status: 'waiting',
      matchNumber: 1,
      players: [
        {
          membershipId: new mongoose.Types.ObjectId().toString(),
          userId: auth.userId,
          name: displayName,
          publicId: user?.publicId ?? '',
          avatar: user?.avatar ?? null,
          seatNumber: 1,
          color: activeColors[0],
          isAi: false,
          ready: true,
          connected: true,
          joinedAt: now,
          lastSeenAt: now,
        },
      ],
      settings: normalizeRoomSettings({}, totalSeats),
      gameState: createInitialLudoState(activeColors, DEFAULT_LUDO_RULES),
      stateVersion: 1,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    })

    await ensureAndSyncCommRoom(room)

    return NextResponse.json(
      {
        roomId: String(room._id),
        roomCode: room.roomCode,
        name: room.name,
        gameType: room.gameType,
        mode: parsed.data.mode,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest): Promise<NextResponse> {
  try {
    if (isAndroidApkRequest(req.headers)) {
      return NextResponse.json(
        { error: 'Voice & Video rooms are available on Web and Windows Desktop only.' },
        { status: 403 },
      )
    }

    let userId: string | null = null
    try {
      const auth = await requireAuth({ skipActivityUpdate: true })
      userId = auth.userId
    } catch {
      userId = null
    }

    let adminActor: Awaited<ReturnType<typeof requirePermission>> | null = null
    try {
      adminActor = await requirePermission('playflow', 'edit', { skipActivityUpdate: true })
    } catch {
      adminActor = null
    }

    if (!userId && !adminActor) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const body = await req.json().catch(() => null)
    const rawRoomId = (body?.roomId ?? req.nextUrl.searchParams.get('roomId') ?? '').toString().trim()
    if (!mongoose.Types.ObjectId.isValid(rawRoomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    await connectDB()
    const room = await GameRoom.findById(rawRoomId).select('hostId status name roomCode').lean()
    if (!room) {
      return NextResponse.json({ ok: true, alreadyDeleted: true })
    }

    const isHost = Boolean(userId && String(room.hostId) === userId)
    if (!isHost && !adminActor) {
      return NextResponse.json(
        { error: 'Only the room host or an authorized administrator can delete this room.' },
        { status: 403 },
      )
    }

    if (room.status === 'closed' || room.status === 'expired') {
      return NextResponse.json({ ok: true, alreadyDeleted: true })
    }

    const result = await deleteCommRoomSafely({
      roomId: rawRoomId,
      actorId: adminActor ? adminActor.adminId : (userId as string),
      reason: adminActor && !isHost ? 'deleted_by_admin' : 'deleted_by_host',
    })

    if (adminActor && !isHost) {
      await writeAuditLog({
        actor: adminActor,
        action: 'playflow_room_closed',
        module: 'playflow',
        target: { type: 'GameRoom', id: rawRoomId },
        result: 'success',
        metadata: { roomCode: room.roomCode, roomName: room.name },
      })
    }

    return NextResponse.json({
      ok: true,
      deleted: result.deleted,
      alreadyDeleted: result.alreadyDeleted,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
