import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import WatchRoom from '@/models/entertainment/WatchRoom'
import RoomSignal from '@/models/entertainment/RoomSignal'
import { canAccessRoom } from '@/lib/entertainment/permissions'

export const dynamic = 'force-dynamic'

const sendSignalSchema = z.object({
  toUserId: z.string().min(1),
  type: z.enum([
    'offer',
    'answer',
    'ice-candidate',
    'media-state',
    'stream-offer',
    'stream-answer',
    'stream-ice',
    'request-stream',
  ]),
  payload: z.unknown(),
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
    const room = await WatchRoom.findById(roomId).lean()
    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }
    const allowed = await canAccessRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const roomObjId = new mongoose.Types.ObjectId(roomId)
    const signals = await RoomSignal.find({
      roomId: roomObjId,
      toUserId: auth.userId,
    })
      .sort({ createdAt: 1 })
      .limit(50)
      .lean()

    if (signals.length > 0) {
      await RoomSignal.deleteMany({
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
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = sendSignalSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const room = await WatchRoom.findById(roomId).lean()
    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Room not found' }, { status: 404 })
    }
    const allowed = await canAccessRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    if (parsed.data.toUserId === auth.userId) {
      return NextResponse.json({ error: 'Cannot signal self' }, { status: 400 })
    }

    const isTargetMember =
      parsed.data.toUserId === String(room.hostId) ||
      (room.participants ?? []).some((p) => p.userId === parsed.data.toUserId)
    if (!isTargetMember) {
      return NextResponse.json(
        { error: 'Target user is not a member of this room' },
        { status: 403 },
      )
    }

    await RoomSignal.create({
      roomId: new mongoose.Types.ObjectId(roomId),
      fromUserId: auth.userId,
      toUserId: parsed.data.toUserId,
      type: parsed.data.type,
      payload: parsed.data.payload,
    })

    return NextResponse.json({ ok: true }, { status: 201 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
