import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import ListeningRoom from '@/models/entertainment/ListeningRoom'
import ListeningRoomInvitation from '@/models/entertainment/ListeningRoomInvitation'
import { canAccessListeningRoom, isListeningHost } from '@/lib/entertainment/musicPermissions'
import { createNotificationForUser } from '@/lib/createNotification'

export const dynamic = 'force-dynamic'

const createInviteSchema = z.object({
  roomId: z.string().min(1),
  inviteeId: z.string().min(1),
})

const respondInviteSchema = z.object({
  invitationId: z.string().min(1),
  action: z.enum(['accept', 'decline', 'cancel']),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const now = new Date()

    await ListeningRoomInvitation.updateMany(
      {
        inviteeId: new mongoose.Types.ObjectId(auth.userId),
        status: 'pending',
        expiresAt: { $lt: now },
      },
      { $set: { status: 'expired' } },
    )

    const invitations = await ListeningRoomInvitation.find({
      inviteeId: new mongoose.Types.ObjectId(auth.userId),
      status: 'pending',
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean()

    const roomIdParam = req.nextUrl.searchParams.get('roomId')
    let sentInvitations: Array<Record<string, unknown>> = []
    if (roomIdParam && mongoose.Types.ObjectId.isValid(roomIdParam)) {
      const room = await ListeningRoom.findById(roomIdParam).lean()
      if (room && (await canAccessListeningRoom(room, auth.userId))) {
        const sent = await ListeningRoomInvitation.find({
          roomId: new mongoose.Types.ObjectId(roomIdParam),
        })
          .sort({ createdAt: -1 })
          .limit(50)
          .lean()
        sentInvitations = sent.map((d) => ({
          ...d,
          _id: String(d._id),
          roomId: String(d.roomId),
          inviterId: String(d.inviterId),
          inviteeId: String(d.inviteeId),
        }))
      }
    }

    return NextResponse.json({
      invitations: invitations.map((inv) => ({
        ...inv,
        _id: String(inv._id),
        roomId: String(inv.roomId),
        inviterId: String(inv.inviterId),
        inviteeId: String(inv.inviteeId),
      })),
      sentInvitations,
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

    await connectDB()
    const room = await ListeningRoom.findById(parsed.data.roomId)
    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Listening room not found or inactive' }, { status: 404 })
    }

    const allowed = await canAccessListeningRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const invitee = await User.findById(parsed.data.inviteeId)
      .select('entertainmentProfile accountStatus')
      .lean()
    if (!invitee || invitee.accountStatus === 'deleted' || invitee.accountStatus === 'suspended') {
      return NextResponse.json({ error: 'Invitee not found' }, { status: 404 })
    }
    if (String(invitee._id) === auth.userId) {
      return NextResponse.json({ error: 'You cannot invite yourself.' }, { status: 400 })
    }

    const existingPending = await ListeningRoomInvitation.findOne({
      roomId: room._id,
      inviteeId: invitee._id,
      status: 'pending',
    }).lean()
    if (existingPending) {
      return NextResponse.json(
        { error: 'An invitation is already pending for this user.' },
        { status: 409 },
      )
    }

    const invitation = await ListeningRoomInvitation.create({
      roomId: room._id,
      roomCode: room.roomCode,
      roomName: room.name,
      trackTitle: room.currentTrack?.title || 'Listening Session',
      inviterId: new mongoose.Types.ObjectId(auth.userId),
      inviterName: auth.name,
      inviteeId: invitee._id,
      status: 'pending',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })

    if (invitee.entertainmentProfile?.notifications?.roomInvitations !== false) {
      void createNotificationForUser({
        userId: String(invitee._id),
        title: 'Listen Together Invitation',
        message: `${auth.name} invited you to listen in "${room.name}".`,
        type: 'general',
        category: 'entertainment',
        deepLink: `/entertainment/music/rooms/${String(room._id)}`,
        relatedEntityId: String(room._id),
      })
    }

    return NextResponse.json(
      {
        invitation: {
          ...invitation.toObject(),
          _id: String(invitation._id),
          roomId: String(invitation.roomId),
          inviterId: String(invitation.inviterId),
          inviteeId: String(invitation.inviteeId),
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
    const invitation = await ListeningRoomInvitation.findById(parsed.data.invitationId)
    if (!invitation) {
      return NextResponse.json({ error: 'Invitation not found' }, { status: 404 })
    }

    if (parsed.data.action === 'cancel') {
      const room = await ListeningRoom.findById(invitation.roomId).lean()
      const canCancel =
        String(invitation.inviterId) === auth.userId ||
        (room ? isListeningHost(room, auth.userId) : false)
      if (!canCancel) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
      invitation.status = 'cancelled'
      await invitation.save()
      return NextResponse.json({ ok: true, status: invitation.status })
    }

    if (String(invitation.inviteeId) !== auth.userId) {
      return NextResponse.json({ error: 'Invitation not found' }, { status: 404 })
    }

    invitation.status = parsed.data.action === 'accept' ? 'accepted' : 'declined'
    await invitation.save()

    return NextResponse.json({
      ok: true,
      status: invitation.status,
      roomId: String(invitation.roomId),
      roomCode: invitation.roomCode,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
