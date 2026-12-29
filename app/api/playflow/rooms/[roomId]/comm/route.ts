import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { AccessToken } from 'livekit-server-sdk'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import GameRoom from '@/models/playflow/GameRoom'
import PlayFlowCommRoom from '@/models/playflow/PlayFlowCommRoom'
import { canAccessGameRoom } from '@/lib/playflow/matchService'
import { emitPlayFlowEvent } from '@/lib/playflow/gameEvents'
import { getLiveKitServerEnv, resolveServerRtcConfig } from '@/lib/entertainment/rtcConfig'
import {
  ensureAndSyncCommRoom,
  isAndroidApkRequest,
  removeCommParticipant,
} from '@/lib/playflow/comm'

export const dynamic = 'force-dynamic'

const commActionSchema = z.object({
  action: z.enum(['join', 'update_media', 'heartbeat', 'leave']),
  mode: z.enum(['voice', 'video']).optional(),
  audioEnabled: z.boolean().optional(),
  videoEnabled: z.boolean().optional(),
})

function serializeCommRoom(comm: {
  roomId: unknown
  gameType: string
  maxVideoParticipants: number
  isActive: boolean
  closedReason: string | null
  participants: Array<{
    userId: string
    name: string
    avatar?: string | null
    mode: 'voice' | 'video'
    audioEnabled: boolean
    videoEnabled: boolean
    joinedAt: Date
    lastSeenAt: Date
  }>
}) {
  return {
    roomId: String(comm.roomId),
    gameType: comm.gameType,
    maxVideoParticipants: comm.maxVideoParticipants,
    isActive: comm.isActive,
    closedReason: comm.closedReason,
    participants: comm.participants.map((p) => ({
      userId: p.userId,
      name: p.name,
      avatar: p.avatar ?? null,
      mode: p.mode,
      audioEnabled: p.audioEnabled,
      videoEnabled: p.videoEnabled,
      joinedAt: new Date(p.joinedAt).toISOString(),
      lastSeenAt: new Date(p.lastSeenAt).toISOString(),
    })),
  }
}

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  try {
    if (isAndroidApkRequest(req.headers)) {
      return NextResponse.json(
        { error: 'Voice & Video communication rooms are available on Web and Windows Desktop only.' },
        { status: 403 },
      )
    }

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

    const comm = await ensureAndSyncCommRoom(room)
    const rtc = await resolveServerRtcConfig(auth.userId)

    return NextResponse.json({
      commRoom: serializeCommRoom(comm),
      rtcConfig: {
        mode: rtc.mode,
        iceServers: rtc.iceServers,
        hasTurn: rtc.hasTurn,
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  try {
    if (isAndroidApkRequest(req.headers)) {
      return NextResponse.json(
        { error: 'Voice & Video communication rooms are available on Web and Windows Desktop only.' },
        { status: 403 },
      )
    }

    const auth = await requireAuth({ skipActivityUpdate: true })
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = commActionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid communication request' }, { status: 400 })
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

    const isMember =
      room.players.some((p) => p.userId === auth.userId && !p.isAi) ||
      (room.spectators ?? []).some((s) => s.userId === auth.userId)
    if (!isMember) {
      return NextResponse.json(
        { error: 'You must be an active member of this game room to join communication.' },
        { status: 403 },
      )
    }

    if (parsed.data.action === 'leave') {
      await removeCommParticipant(room._id, auth.userId)
      const comm = await ensureAndSyncCommRoom(room)
      const serialized = serializeCommRoom(comm)
      emitPlayFlowEvent(roomId, 'comm-updated', { commRoom: serialized })
      return NextResponse.json({ commRoom: serialized })
    }

    if (room.status === 'closed' || room.status === 'expired') {
      return NextResponse.json({ error: 'Game room is closed.' }, { status: 409 })
    }

    const comm = await ensureAndSyncCommRoom(room)
    const now = new Date()
    const existingIdx = comm.participants.findIndex((p) => p.userId === auth.userId)
    const profile =
      room.players.find((p) => p.userId === auth.userId) ??
      (room.spectators ?? []).find((s) => s.userId === auth.userId)

    if (parsed.data.action === 'heartbeat') {
      if (existingIdx >= 0) {
        comm.participants[existingIdx].lastSeenAt = now
        await comm.save()
      }
      return NextResponse.json({ commRoom: serializeCommRoom(comm) })
    }

    const targetMode = parsed.data.mode ?? (existingIdx >= 0 ? comm.participants[existingIdx].mode : 'voice')
    const wantVideo =
      parsed.data.videoEnabled ??
      (existingIdx >= 0 ? comm.participants[existingIdx].videoEnabled : targetMode === 'video')
    const wantAudio =
      parsed.data.audioEnabled ??
      (existingIdx >= 0 ? comm.participants[existingIdx].audioEnabled : true)

    if (wantVideo || targetMode === 'video') {
      const otherVideoCount = comm.participants.filter(
        (p) => p.userId !== auth.userId && (p.videoEnabled || p.mode === 'video'),
      ).length
      if (otherVideoCount >= comm.maxVideoParticipants) {
        return NextResponse.json(
          {
            error: `Video room limit reached (${comm.maxVideoParticipants} participants max). You can still join Voice Room.`,
          },
          { status: 409 },
        )
      }
    }

    if (existingIdx >= 0) {
      comm.participants[existingIdx].mode = targetMode
      comm.participants[existingIdx].audioEnabled = wantAudio
      comm.participants[existingIdx].videoEnabled = wantVideo
      comm.participants[existingIdx].lastSeenAt = now
    } else {
      comm.participants.push({
        userId: auth.userId,
        name: profile?.name || auth.name,
        avatar: profile?.avatar ?? null,
        mode: targetMode,
        audioEnabled: wantAudio,
        videoEnabled: wantVideo,
        joinedAt: now,
        lastSeenAt: now,
      })
    }

    await PlayFlowCommRoom.updateOne(
      { _id: comm._id },
      { $set: { participants: comm.participants, isActive: true } },
    )

    const serialized = serializeCommRoom(comm)
    emitPlayFlowEvent(roomId, 'comm-updated', { commRoom: serialized })

    // Only issue short-lived LiveKit / RTC access tokens on explicit 'join'
    if (parsed.data.action === 'join') {
      const lk = getLiveKitServerEnv()
      const rtc = await resolveServerRtcConfig(auth.userId)
      if (lk.configured && lk.apiKey && lk.apiSecret && lk.wsUrl) {
        const token = new AccessToken(lk.apiKey, lk.apiSecret, {
          identity: auth.userId,
          name: profile?.name || auth.name,
          ttl: '15m',
        })
        token.addGrant({
          roomJoin: true,
          room: `lifeflow-playflow-${roomId}`,
          canPublish: true,
          canSubscribe: true,
          canPublishData: true,
        })
        const jwt = await token.toJwt()
        return NextResponse.json({
          commRoom: serialized,
          rtc: {
            mode: 'sfu' as const,
            wsUrl: lk.wsUrl,
            token: jwt,
            iceServers: rtc.iceServers,
          },
        })
      }

      return NextResponse.json({
        commRoom: serialized,
        rtc: {
          mode: 'mesh' as const,
          iceServers: rtc.iceServers,
          hasTurn: rtc.hasTurn,
        },
      })
    }

    return NextResponse.json({ commRoom: serialized })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
