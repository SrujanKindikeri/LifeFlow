import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'
import WatchRoom from '@/models/entertainment/WatchRoom'
import WatchRoomMessage from '@/models/entertainment/WatchRoomMessage'
import { getMovieById } from '@/lib/entertainment/catalog'
import { deduplicateParticipants, generateRoomCode } from '@/lib/entertainment/permissions'

export const dynamic = 'force-dynamic'

const createRoomSchema = z.object({
  name: z.string().trim().min(2).max(100),
  sourceType: z.enum(['catalog', 'custom_url', 'local_file', 'screen_share']).default('catalog'),
  movieId: z.string().trim().min(1).max(120).default('local-file'),
  movieTitle: z.string().trim().min(1).max(200).optional(),
  streamUrl: z.string().url().max(1000).optional(),
  posterGradient: z.string().max(300).optional(),
  privacy: z.enum(['private', 'friends', 'invite_only', 'public']).default('friends'),
})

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

    const rooms = await WatchRoom.find({
      isActive: true,
      $or: [
        { hostId: userObjId },
        { 'participants.userId': auth.userId },
        { privacy: 'public' as const },
        ...(friendIds.length > 0
          ? [{ privacy: 'friends' as const, hostId: { $in: friendIds } }]
          : []),
      ],
    })
      .sort({ updatedAt: -1 })
      .limit(40)
      .lean()

    return NextResponse.json({
      rooms: rooms.map((r) => ({
        ...r,
        _id: String(r._id),
        hostId: String(r.hostId),
        participants: deduplicateParticipants(r.participants ?? [], String(r.hostId)),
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

    const isLocalFile =
      parsed.data.sourceType === 'local_file' || parsed.data.sourceType === 'screen_share'
    const isScreenShare = parsed.data.sourceType === 'screen_share'
    const catalogMovie = isLocalFile ? undefined : getMovieById(parsed.data.movieId)
    const movieTitle =
      parsed.data.movieTitle ??
      catalogMovie?.title ??
      (isLocalFile ? 'Local Movie Watch Party' : undefined)
    const streamUrl = isLocalFile ? '' : (parsed.data.streamUrl ?? catalogMovie?.streamUrl)

    if (!movieTitle || (!isLocalFile && !streamUrl)) {
      return NextResponse.json(
        { error: 'Valid movieId or custom movieTitle + streamUrl is required.' },
        { status: 400 },
      )
    }

    let roomCode = generateRoomCode()
    for (let i = 0; i < 5; i++) {
      const exists = await WatchRoom.findOne({ roomCode }).select('_id').lean()
      if (!exists) break
      roomCode = generateRoomCode()
    }

    const displayName = user?.entertainmentProfile?.displayName || user?.name || auth.name
    const now = new Date()

    const room = await WatchRoom.create({
      roomCode,
      name: parsed.data.name,
      hostId: new mongoose.Types.ObjectId(auth.userId),
      sourceType: parsed.data.sourceType,
      movieId: isScreenShare ? 'screen-share' : isLocalFile ? 'local-file' : parsed.data.movieId,
      movieTitle: isScreenShare && movieTitle === 'Watch Together' ? 'Host Screen Share' : movieTitle,
      streamUrl: streamUrl ?? '',
      posterGradient:
        parsed.data.posterGradient ??
        catalogMovie?.posterGradient ??
        'linear-gradient(135deg, #2563EB 0%, #4F46E5 100%)',
      privacy: parsed.data.privacy,
      isActive: true,
      participants: [
        {
          userId: auth.userId,
          name: displayName,
          publicId: user?.publicId ?? '',
          avatar: user?.avatar ?? null,
          role: 'host',
          joinedAt: now,
          lastSeenAt: now,
          micOn: user?.entertainmentProfile?.preferredMicEnabled ?? false,
          camOn: user?.entertainmentProfile?.preferredCameraEnabled ?? false,
          localFileStatus: 'none',
        },
      ],
      playback: {
        isPlaying: false,
        currentTime: 0,
        playbackRate: 1,
        updatedAt: now,
        updatedBy: auth.userId,
      },
    })

    await WatchRoomMessage.create({
      roomId: room._id,
      senderId: auth.userId,
      senderName: displayName,
      senderAvatar: user?.avatar ?? null,
      type: 'system',
      content: `${displayName} created the Watch Together room.`,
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
