import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import ListeningRoom from '@/models/entertainment/ListeningRoom'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'
import ListeningRoomInvitation from '@/models/entertainment/ListeningRoomInvitation'
import { deduplicateListeningParticipants } from '@/lib/entertainment/musicPermissions'

export const dynamic = 'force-dynamic'

const trackSchema = z.object({
  trackKey: z.string().trim().min(1).max(200),
  sourceType: z.enum(['local', 'youtube']).optional(),
  youtubeVideoId: z.string().max(32).optional(),
  youtubePlaylistId: z.string().max(80).optional(),
  youtubeUrl: z.string().max(500).optional(),
  thumbnailUrl: z.string().max(500).optional(),
  title: z.string().trim().min(1).max(200),
  artist: z.string().trim().max(160).optional(),
  album: z.string().trim().max(160).optional(),
  durationSeconds: z.number().min(0).max(86400).optional(),
  artworkGradient: z.string().max(300).optional(),
})

const createRoomSchema = z.object({
  name: z.string().trim().min(1).max(100),
  privacy: z.enum(['private', 'friends', 'public']).optional(),
  currentTrack: trackSchema.nullable().optional(),
  queue: z.array(trackSchema).max(100).optional(),
})

function generateRoomCode(): string {
  return crypto.randomBytes(3).toString('hex').toUpperCase()
}

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)

    const friendships = await EntertainmentFriend.find({
      status: 'accepted',
      $or: [{ requesterId: userObjId }, { recipientId: userObjId }],
    })
      .select('requesterId recipientId')
      .lean()

    const friendIds = friendships.map((f) =>
      String(f.requesterId) === auth.userId ? f.recipientId : f.requesterId,
    )

    const invites = await ListeningRoomInvitation.find({
      inviteeId: userObjId,
      status: { $in: ['pending', 'accepted'] },
    })
      .select('roomId')
      .lean()
    const invitedRoomIds = invites.map((i) => i.roomId)

    const rooms = await ListeningRoom.find({
      isActive: true,
      $or: [
        { hostId: userObjId },
        { privacy: 'public' },
        { privacy: 'friends', hostId: { $in: friendIds } },
        { _id: { $in: invitedRoomIds } },
        { 'participants.userId': auth.userId },
      ],
    })
      .sort({ updatedAt: -1 })
      .limit(30)
      .lean()

    return NextResponse.json({
      rooms: rooms.map((r) => ({
        ...r,
        _id: String(r._id),
        hostId: String(r.hostId),
        participants: deduplicateListeningParticipants(
          r.participants ?? [],
          String(r.hostId),
        ),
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
    const parsed = createRoomSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const user = await User.findById(auth.userId)
      .select('name publicId avatar entertainmentProfile')
      .lean()

    const displayName = user?.entertainmentProfile?.displayName || user?.name || auth.name
    let roomCode = generateRoomCode()
    for (let i = 0; i < 4; i++) {
      const exists = await ListeningRoom.exists({ roomCode })
      if (!exists) break
      roomCode = generateRoomCode()
    }

    const now = new Date()
    const currentTrack = parsed.data.currentTrack
      ? {
          trackKey: parsed.data.currentTrack.trackKey,
          sourceType: parsed.data.currentTrack.sourceType ?? 'local',
          youtubeVideoId: parsed.data.currentTrack.youtubeVideoId ?? '',
          youtubePlaylistId: parsed.data.currentTrack.youtubePlaylistId ?? '',
          youtubeUrl: parsed.data.currentTrack.youtubeUrl ?? '',
          thumbnailUrl: parsed.data.currentTrack.thumbnailUrl ?? '',
          title: parsed.data.currentTrack.title,
          artist: parsed.data.currentTrack.artist ?? 'Unknown Artist',
          album: parsed.data.currentTrack.album ?? 'Local Library',
          durationSeconds: parsed.data.currentTrack.durationSeconds ?? 0,
          artworkGradient:
            parsed.data.currentTrack.artworkGradient ??
            'linear-gradient(135deg, #2563EB 0%, #7C3AED 100%)',
        }
      : null

    const queue = (parsed.data.queue ?? []).map((t) => ({
      trackKey: t.trackKey,
      sourceType: t.sourceType ?? 'local',
      youtubeVideoId: t.youtubeVideoId ?? '',
      youtubePlaylistId: t.youtubePlaylistId ?? '',
      youtubeUrl: t.youtubeUrl ?? '',
      thumbnailUrl: t.thumbnailUrl ?? '',
      title: t.title,
      artist: t.artist ?? 'Unknown Artist',
      album: t.album ?? 'Local Library',
      durationSeconds: t.durationSeconds ?? 0,
      artworkGradient:
        t.artworkGradient ?? 'linear-gradient(135deg, #2563EB 0%, #7C3AED 100%)',
    }))

    const room = await ListeningRoom.create({
      roomCode,
      name: parsed.data.name,
      hostId: new mongoose.Types.ObjectId(auth.userId),
      privacy: parsed.data.privacy ?? 'friends',
      isActive: true,
      currentTrack,
      queue,
      participants: [
        {
          membershipId: new mongoose.Types.ObjectId().toString(),
          userId: auth.userId,
          name: displayName,
          publicId: user?.publicId ?? '',
          avatar: user?.avatar ?? null,
          role: 'host',
          joinedAt: now,
          lastSeenAt: now,
        },
      ],
      playback: {
        seq: 1,
        isPlaying: false,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: now,
        updatedBy: auth.userId,
      },
    })

    return NextResponse.json(
      {
        room: {
          ...room.toObject(),
          _id: String(room._id),
          hostId: String(room.hostId),
        },
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
