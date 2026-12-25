import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import Notification from '@/models/Notification'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'
import GameRoom from '@/models/playflow/GameRoom'
import GameInvitation from '@/models/playflow/GameInvitation'
import { isGameRoomHost } from '@/lib/playflow/matchService'

export const dynamic = 'force-dynamic'

const createInviteSchema = z.object({
  roomId: z.string().min(1),
  inviteeId: z.string().min(1),
})

const respondInviteSchema = z.object({
  invitationId: z.string().min(1),
  decision: z.enum(['accepted', 'declined']),
})

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const now = new Date()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)

    const invitations = await GameInvitation.find({
      inviteeId: userObjId,
      status: 'pending',
      expiresAt: { $gt: now },
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean()

    return NextResponse.json({
      invitations: invitations.map((inv) => ({
        ...inv,
        _id: String(inv._id),
        roomId: String(inv.roomId),
        inviterId: String(inv.inviterId),
        inviteeId: String(inv.inviteeId),
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = createInviteSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    if (
      !mongoose.Types.ObjectId.isValid(parsed.data.roomId) ||
      !mongoose.Types.ObjectId.isValid(parsed.data.inviteeId)
    ) {
      return NextResponse.json({ error: 'Invalid roomId or inviteeId' }, { status: 400 })
    }
    if (parsed.data.inviteeId === auth.userId) {
      return NextResponse.json({ error: 'You cannot invite yourself.' }, { status: 400 })
    }

    await connectDB()
    const room = await GameRoom.findById(parsed.data.roomId).lean()
    if (!room || room.status !== 'waiting') {
      return NextResponse.json({ error: 'Game room not found or already started.' }, { status: 404 })
    }
    if (!isGameRoomHost(room, auth.userId) && !room.players.some((p) => p.userId === auth.userId)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const inviteeObjId = new mongoose.Types.ObjectId(parsed.data.inviteeId)

    const friendship = await EntertainmentFriend.exists({
      status: 'accepted',
      $or: [
        { requesterId: userObjId, recipientId: inviteeObjId },
        { requesterId: inviteeObjId, recipientId: userObjId },
      ],
    })
    if (!friendship) {
      return NextResponse.json({ error: 'You can only invite accepted friends.' }, { status: 403 })
    }

    const existing = await GameInvitation.findOne({
      roomId: room._id,
      inviteeId: inviteeObjId,
      status: 'pending',
    }).lean()
    if (existing) {
      return NextResponse.json({ error: 'Friend already invited to this room.' }, { status: 409 })
    }

    const [inviter, inviteeUser] = await Promise.all([
      User.findById(auth.userId).select('name entertainmentProfile').lean(),
      User.findById(inviteeObjId).select('publicId').lean(),
    ])
    const inviterName = inviter?.entertainmentProfile?.displayName || inviter?.name || auth.name

    const inv = await GameInvitation.create({
      roomId: room._id,
      roomCode: room.roomCode,
      roomName: room.name,
      gameType: room.gameType,
      inviterId: userObjId,
      inviterName,
      inviteeId: inviteeObjId,
      status: 'pending',
    })

    await Notification.create({
      userId: inviteeObjId,
      lifeFlowId: inviteeUser?.publicId || 'LF-00000000',
      title: 'PlayFlow Ludo Invite',
      message: `${inviterName} invited you to ${room.name} (Code: ${room.roomCode})`,
      type: 'general',
      deepLink: `/playflow/rooms/${String(room._id)}`,
    }).catch(() => {})

    return NextResponse.json(
      {
        invitation: {
          ...inv.toObject(),
          _id: String(inv._id),
          roomId: String(inv.roomId),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = respondInviteSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }
    if (!mongoose.Types.ObjectId.isValid(parsed.data.invitationId)) {
      return NextResponse.json({ error: 'Invalid invitationId' }, { status: 400 })
    }

    await connectDB()
    const inv = await GameInvitation.findOne({
      _id: parsed.data.invitationId,
      inviteeId: new mongoose.Types.ObjectId(auth.userId),
      status: 'pending',
    })
    if (!inv) {
      return NextResponse.json({ error: 'Invitation not found or already handled.' }, { status: 404 })
    }

    inv.status = parsed.data.decision
    await inv.save()

    return NextResponse.json({
      ok: true,
      status: inv.status,
      roomId: String(inv.roomId),
      roomCode: inv.roomCode,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
