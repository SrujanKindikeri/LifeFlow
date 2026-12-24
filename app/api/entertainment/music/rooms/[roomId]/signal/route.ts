import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import ListeningRoom from '@/models/entertainment/ListeningRoom'
import RoomSignal from '@/models/entertainment/RoomSignal'
import { canAccessListeningRoom } from '@/lib/entertainment/musicPermissions'

export const dynamic = 'force-dynamic'

const signalSchema = z.object({
  toUserId: z.string().min(1),
  type: z.enum(['stream-offer', 'stream-answer', 'stream-ice', 'request-stream']),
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
    const room = await ListeningRoom.findById(roomId).lean()
    if (!room) {
      return NextResponse.json({ error: 'Listening room not found' }, { status: 404 })
    }
    const allowed = await canAccessListeningRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const signals = await RoomSignal.find({
      roomId: new mongoose.Types.ObjectId(roomId),
      toUserId: auth.userId,
    })
      .sort({ createdAt: 1 })
      .limit(100)
      .lean()

    if (signals.length > 0) {
      await RoomSignal.deleteMany({
        _id: { $in: signals.map((s) => s._id) },
      })
    }

    return NextResponse.json({
      signals: signals.map((s) => ({
        ...s,
        _id: String(s._id),
        roomId: String(s.roomId),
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
    const parsed = signalSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const room = await ListeningRoom.findById(roomId).lean()
    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Listening room not found or inactive' }, { status: 404 })
    }
    const allowed = await canAccessListeningRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const signal = await RoomSignal.create({
      roomId: new mongoose.Types.ObjectId(roomId),
      fromUserId: auth.userId,
      toUserId: parsed.data.toUserId,
      type: parsed.data.type,
      payload: parsed.data.payload,
    })

    return NextResponse.json(
      {
        signal: {
          ...signal.toObject(),
          _id: String(signal._id),
          roomId: String(signal.roomId),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
