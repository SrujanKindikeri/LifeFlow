import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import GameRoom from '@/models/playflow/GameRoom'
import PlayFlowCommSignal from '@/models/playflow/PlayFlowCommSignal'
import { canAccessGameRoom } from '@/lib/playflow/matchService'
import { isAndroidApkRequest } from '@/lib/playflow/comm'

export const dynamic = 'force-dynamic'

const signalSchema = z.object({
  toUserId: z.string().min(1),
  type: z.enum(['offer', 'answer', 'ice-candidate', 'media-state']),
  payload: z.unknown(),
})

export async function GET(
  req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  try {
    if (isAndroidApkRequest(req.headers)) {
      return NextResponse.json({ error: 'Not supported on Android APK.' }, { status: 403 })
    }

    const auth = await requireAuth({ skipActivityUpdate: true })
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    await connectDB()
    const room = await GameRoom.findById(roomId).lean()
    if (!room || room.status === 'closed' || room.status === 'expired') {
      return NextResponse.json({ error: 'Game room not found or closed' }, { status: 404 })
    }
    const allowed = await canAccessGameRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const roomObjId = new mongoose.Types.ObjectId(roomId)
    const signals = await PlayFlowCommSignal.find({
      roomId: roomObjId,
      toUserId: auth.userId,
    })
      .sort({ createdAt: 1 })
      .limit(60)
      .lean()

    if (signals.length > 0) {
      await PlayFlowCommSignal.deleteMany({
        _id: { $in: signals.map((s) => s._id) },
      })
    }

    return NextResponse.json({
      signals: signals.map((s) => ({
        _id: String(s._id),
        fromUserId: s.fromUserId,
        toUserId: s.toUserId,
        type: s.type,
        payload: s.payload,
        createdAt: s.createdAt,
      })),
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
      return NextResponse.json({ error: 'Not supported on Android APK.' }, { status: 403 })
    }

    const auth = await requireAuth({ skipActivityUpdate: true })
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = signalSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid signal payload' }, { status: 400 })
    }

    await connectDB()
    const room = await GameRoom.findById(roomId).lean()
    if (!room || room.status === 'closed' || room.status === 'expired') {
      return NextResponse.json({ error: 'Game room not found or closed' }, { status: 404 })
    }

    const allowed = await canAccessGameRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const targetValid =
      room.players.some((p) => p.userId === parsed.data.toUserId && !p.isAi) ||
      (room.spectators ?? []).some((s) => s.userId === parsed.data.toUserId)
    if (!targetValid) {
      return NextResponse.json({ error: 'Target participant is not in this room' }, { status: 404 })
    }

    await PlayFlowCommSignal.create({
      roomId: new mongoose.Types.ObjectId(roomId),
      fromUserId: auth.userId,
      toUserId: parsed.data.toUserId,
      type: parsed.data.type,
      payload: parsed.data.payload,
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
