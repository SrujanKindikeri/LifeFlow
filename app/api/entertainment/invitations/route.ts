import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import WatchRoom from '@/models/entertainment/WatchRoom'
import WatchRoomInvitation from '@/models/entertainment/WatchRoomInvitation'
import { canAccessRoom, isRoomHost } from '@/lib/entertainment/permissions'
import { createNotificationForUser } from '@/lib/createNotification'

export const dynamic = 'force-dynamic'

const LIFEFLOW_ID_REGEX = /^LF-[A-Z0-9]{4,12}$/i
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

const createInviteSchema = z.object({
  roomId: z.string().min(1),
  inviteeId: z.string().min(1).optional(),
  identifier: z.string().trim().min(2).max(150).optional(),
})

const respondInviteSchema = z.object({
  invitationId: z.string().min(1),
  action: z.enum(['accept', 'decline', 'cancel']),
})

function serializeInvitation(inv: Record<string, unknown>) {
  return {
    ...inv,
    _id: String(inv._id),
    roomId: String(inv.roomId),
    inviterId: String(inv.inviterId),
    inviteeId: String(inv.inviteeId),
  }
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const now = new Date()

    // Expire any stale pending invitations for this user
    await WatchRoomInvitation.updateMany(
      {
        inviteeId: new mongoose.Types.ObjectId(auth.userId),
        status: 'pending',
        expiresAt: { $lt: now },
      },
      { $set: { status: 'expired' } },
    )

    const invitations = await WatchRoomInvitation.find({
      inviteeId: new mongoose.Types.ObjectId(auth.userId),
      status: 'pending',
    })
      .sort({ createdAt: -1 })
      .limit(30)
      .lean()

    const roomIdParam = req.nextUrl.searchParams.get('roomId')
    let sentInvitations: Array<Record<string, unknown>> = []
    if (roomIdParam && mongoose.Types.ObjectId.isValid(roomIdParam)) {
      const room = await WatchRoom.findById(roomIdParam).lean()
      if (room && (await canAccessRoom(room, auth.userId))) {
        await WatchRoomInvitation.updateMany(
          {
            roomId: new mongoose.Types.ObjectId(roomIdParam),
            status: 'pending',
            expiresAt: { $lt: now },
          },
          { $set: { status: 'expired' } },
        )
        const sentDocs = await WatchRoomInvitation.find({
          roomId: new mongoose.Types.ObjectId(roomIdParam),
        })
          .sort({ createdAt: -1 })
          .limit(50)
          .lean()
        sentInvitations = sentDocs.map((d) =>
          serializeInvitation(d as unknown as Record<string, unknown>),
        )
      }
    }

    return NextResponse.json({
      invitations: invitations.map((inv) =>
        serializeInvitation(inv as unknown as Record<string, unknown>),
      ),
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

    if (!mongoose.Types.ObjectId.isValid(parsed.data.roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    const rawTarget = (parsed.data.inviteeId ?? parsed.data.identifier ?? '').trim()
    if (!rawTarget) {
      return NextResponse.json({ error: 'inviteeId or identifier is required' }, { status: 400 })
    }

    await connectDB()
    const room = await WatchRoom.findById(parsed.data.roomId)
    if (!room || !room.isActive) {
      return NextResponse.json({ error: 'Watch room not found or inactive' }, { status: 404 })
    }

    const allowed = await canAccessRoom(room, auth.userId)
    if (!allowed) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    // Resolve invitee by ObjectId, normalized LifeFlow ID (publicId), normalized email, or username
    let inviteeQuery: Record<string, unknown>
    if (mongoose.Types.ObjectId.isValid(rawTarget)) {
      inviteeQuery = { _id: new mongoose.Types.ObjectId(rawTarget) }
    } else if (LIFEFLOW_ID_REGEX.test(rawTarget)) {
      inviteeQuery = { publicId: rawTarget.toUpperCase() }
    } else if (EMAIL_REGEX.test(rawTarget)) {
      inviteeQuery = { email: rawTarget.toLowerCase() }
    } else {
      inviteeQuery = { 'entertainmentProfile.username': rawTarget.toLowerCase() }
    }

    const invitee = await User.findOne(inviteeQuery)
      .select('name publicId entertainmentProfile accountStatus')
      .lean()

    if (!invitee || invitee.accountStatus === 'deleted' || invitee.accountStatus === 'suspended') {
      return NextResponse.json({ error: 'Invitee not found' }, { status: 404 })
    }

    const inviteeIdStr = String(invitee._id)
    if (inviteeIdStr === auth.userId) {
      return NextResponse.json({ error: 'You cannot invite yourself.' }, { status: 400 })
    }

    if (invitee.entertainmentProfile?.allowRoomInvites === 'none') {
      return NextResponse.json(
        { error: 'This user has disabled room invitations.' },
        { status: 403 },
      )
    }

    const now = new Date()
    const existingPending = await WatchRoomInvitation.findOne({
      roomId: room._id,
      inviteeId: invitee._id,
      status: 'pending',
    }).lean()

    if (existingPending) {
      if (existingPending.expiresAt && new Date(existingPending.expiresAt) < now) {
        await WatchRoomInvitation.updateOne(
          { _id: existingPending._id },
          { $set: { status: 'expired' } },
        )
      } else {
        return NextResponse.json(
          { error: 'An invitation is already pending for this user.' },
          { status: 409 },
        )
      }
    }

    const invitation = await WatchRoomInvitation.create({
      roomId: room._id,
      roomCode: room.roomCode,
      roomName: room.name,
      movieTitle: room.movieTitle,
      inviterId: new mongoose.Types.ObjectId(auth.userId),
      inviterName: auth.name,
      inviteeId: invitee._id,
      status: 'pending',
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    })

    if (invitee.entertainmentProfile?.notifications?.roomInvitations !== false) {
      void createNotificationForUser({
        userId: inviteeIdStr,
        title: 'Watch Together Invitation',
        message: `${auth.name} invited you to watch "${room.movieTitle}" in ${room.name}.`,
        type: 'general',
        category: 'entertainment',
        deepLink: `/entertainment/rooms/${String(room._id)}`,
        relatedEntityId: String(room._id),
      })
    }

    return NextResponse.json(
      {
        invitation: serializeInvitation(
          invitation.toObject() as unknown as Record<string, unknown>,
        ),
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
    const invitation = await WatchRoomInvitation.findById(parsed.data.invitationId)
    if (!invitation) {
      return NextResponse.json({ error: 'Invitation not found' }, { status: 404 })
    }

    if (parsed.data.action === 'cancel') {
      const room = await WatchRoom.findById(invitation.roomId).lean()
      const canCancel =
        String(invitation.inviterId) === auth.userId ||
        (room ? isRoomHost(room, auth.userId) : false)
      if (!canCancel) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
      }
      invitation.status = 'cancelled'
      await invitation.save()
      return NextResponse.json({
        ok: true,
        status: invitation.status,
        invitationId: String(invitation._id),
      })
    }

    if (String(invitation.inviteeId) !== auth.userId) {
      return NextResponse.json({ error: 'Invitation not found' }, { status: 404 })
    }

    if (invitation.expiresAt && invitation.expiresAt.getTime() < Date.now()) {
      invitation.status = 'expired'
      await invitation.save()
      return NextResponse.json({ error: 'Invitation has expired.' }, { status: 410 })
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
