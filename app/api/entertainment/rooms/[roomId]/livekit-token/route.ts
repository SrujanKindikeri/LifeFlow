import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { AccessToken } from 'livekit-server-sdk'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import WatchRoom from '@/models/entertainment/WatchRoom'
import { canAccessRoom, isRoomHost } from '@/lib/entertainment/permissions'
import { getLiveKitServerEnv } from '@/lib/entertainment/rtcConfig'

export const dynamic = 'force-dynamic'

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    const lk = getLiveKitServerEnv()
    if (!lk.configured || !lk.apiKey || !lk.apiSecret || !lk.wsUrl) {
      return NextResponse.json({
        configured: false,
        mode: 'mesh',
      })
    }

    await connectDB()
    const room = await WatchRoom.findById(roomId).lean()
    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Watch room not found or inactive' }, { status: 404 })
    }

    const allowed = await canAccessRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const host = isRoomHost(room, auth.userId)
    const token = new AccessToken(lk.apiKey, lk.apiSecret, {
      identity: auth.userId,
      name: auth.name,
      ttl: '2h',
    })
    token.addGrant({
      roomJoin: true,
      room: `lifeflow-watch-${roomId}`,
      canPublish: host,
      canSubscribe: true,
      canPublishData: false,
    })

    const jwt = await token.toJwt()

    return NextResponse.json({
      configured: true,
      mode: 'sfu',
      wsUrl: lk.wsUrl,
      token: jwt,
      isHost: host,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
