import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'
import { createNotificationForUser } from '@/lib/createNotification'

export const dynamic = 'force-dynamic'

const LIFEFLOW_ID_REGEX = /^LF-[A-Z0-9]{4,12}$/i
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

// Per-user sliding-window rate limiter for friend requests (20 requests / 15 min)
const friendRequestRateMap = new Map<string, number[]>()
const RATE_WINDOW_MS = 15 * 60 * 1000
const RATE_MAX_REQUESTS = 20

function checkFriendRequestRateLimit(userId: string): boolean {
  const now = Date.now()
  const timestamps = (friendRequestRateMap.get(userId) ?? []).filter((t) => now - t < RATE_WINDOW_MS)
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    friendRequestRateMap.set(userId, timestamps)
    return false
  }
  timestamps.push(now)
  friendRequestRateMap.set(userId, timestamps)
  return true
}

const requestFriendSchema = z.object({
  identifier: z.string().trim().min(2).max(150),
  source: z.enum(['entertainment', 'playflow']).optional(),
})

const respondFriendSchema = z.object({
  friendshipId: z.string().min(1),
  action: z.enum(['accept', 'decline', 'remove', 'block']),
  source: z.enum(['entertainment', 'playflow']).optional(),
})

type RelationStatus = 'none' | 'friends' | 'incoming_pending' | 'outgoing_pending' | 'blocked'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)

    const relations = await EntertainmentFriend.find({
      $or: [{ requesterId: userObjId }, { recipientId: userObjId }],
    })
      .sort({ updatedAt: -1 })
      .lean()

    // Build lookup map of existing relations by otherUserId
    const relationByOtherId = new Map<
      string,
      { friendshipId: string; status: RelationStatus }
    >()
    for (const r of relations) {
      const isRequester = String(r.requesterId) === auth.userId
      const otherId = isRequester ? String(r.recipientId) : String(r.requesterId)
      let relStatus: RelationStatus = 'none'
      if (r.status === 'accepted') relStatus = 'friends'
      else if (r.status === 'pending') relStatus = isRequester ? 'outgoing_pending' : 'incoming_pending'
      else if (r.status === 'blocked') relStatus = 'blocked'
      relationByOtherId.set(otherId, { friendshipId: String(r._id), status: relStatus })
    }

    const q = (req.nextUrl.searchParams.get('q') ?? '').trim()
    const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') ?? '1') || 1)
    const limit = Math.min(20, Math.max(1, Number(req.nextUrl.searchParams.get('limit') ?? '10') || 10))
    const skip = (page - 1) * limit

    let searchResults: Array<{
      id: string
      displayName: string
      username: string
      publicId: string
      avatar: string | null
      friendshipStatus: RelationStatus
      friendshipId: string | null
    }> = []
    let searchTotal = 0
    let searchHasMore = false

    if (q.length >= 2) {
      const isExactId = LIFEFLOW_ID_REGEX.test(q)
      const isExactEmail = EMAIL_REGEX.test(q)
      const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const regex = new RegExp(escaped, 'i')

      const searchFilter: Record<string, unknown> = {
        _id: { $ne: userObjId },
        accountStatus: { $nin: ['deleted', 'suspended'] },
        'entertainmentProfile.allowFriendRequests': { $ne: false },
      }

      if (isExactId) {
        searchFilter.publicId = q.toUpperCase()
      } else if (isExactEmail) {
        searchFilter.email = q.toLowerCase()
      } else {
        searchFilter.$or = [
          { name: regex },
          { 'entertainmentProfile.displayName': regex },
          { 'entertainmentProfile.username': regex },
          { publicId: regex },
        ]
      }

      const [users, total] = await Promise.all([
        User.find(searchFilter)
          .select('name publicId avatar entertainmentProfile.displayName entertainmentProfile.username')
          .skip(skip)
          .limit(limit)
          .lean(),
        User.countDocuments(searchFilter),
      ])

      searchTotal = total
      searchHasMore = skip + users.length < total
      searchResults = users.map((u) => {
        const uid = String(u._id)
        const rel = relationByOtherId.get(uid)
        return {
          id: uid,
          displayName: u.entertainmentProfile?.displayName || u.name,
          username: u.entertainmentProfile?.username || u.publicId.toLowerCase(),
          publicId: u.publicId,
          avatar: u.avatar ?? null,
          friendshipStatus: rel?.status ?? 'none',
          friendshipId: rel?.friendshipId ?? null,
        }
      })
    }

    const otherUserIds = Array.from(
      new Set(
        relations.map((r) =>
          String(r.requesterId) === auth.userId ? String(r.recipientId) : String(r.requesterId),
        ),
      ),
    )

    const usersMap = new Map<
      string,
      { name: string; username: string; publicId: string; avatar: string | null; isOnline: boolean }
    >()
    const onlineCutoff = Date.now() - 5 * 60 * 1000
    if (otherUserIds.length > 0) {
      const otherUsers = await User.find({
        _id: { $in: otherUserIds.map((id) => new mongoose.Types.ObjectId(id)) },
      })
        .select('name publicId avatar lastActiveAt updatedAt entertainmentProfile.displayName entertainmentProfile.username')
        .lean()
      for (const u of otherUsers) {
        const tsSource = (u as unknown as { lastActiveAt?: Date; updatedAt?: Date }).lastActiveAt
          ?? (u as unknown as { updatedAt?: Date }).updatedAt
        const lastActiveMs = tsSource ? new Date(tsSource).getTime() : 0
        usersMap.set(String(u._id), {
          name: u.entertainmentProfile?.displayName || u.name,
          username: u.entertainmentProfile?.username || u.publicId.toLowerCase(),
          publicId: u.publicId,
          avatar: u.avatar ?? null,
          isOnline: lastActiveMs >= onlineCutoff,
        })
      }
    }

    const friends: Array<Record<string, unknown>> = []
    const incoming: Array<Record<string, unknown>> = []
    const outgoing: Array<Record<string, unknown>> = []

    for (const r of relations) {
      const isRequester = String(r.requesterId) === auth.userId
      const otherId = isRequester ? String(r.recipientId) : String(r.requesterId)
      const profile = usersMap.get(otherId) ?? {
        name: 'LifeFlow User',
        username: '',
        publicId: '',
        avatar: null,
        isOnline: false,
      }

      const item = {
        friendshipId: String(r._id),
        userId: otherId,
        status: r.status,
        ...profile,
        createdAt: r.createdAt,
      }

      if (r.status === 'accepted') {
        friends.push(item)
      } else if (r.status === 'pending') {
        if (isRequester) outgoing.push(item)
        else incoming.push(item)
      }
    }

    return NextResponse.json({
      friends,
      incoming,
      outgoing,
      searchResults,
      pagination: {
        page,
        limit,
        total: searchTotal,
        hasMore: searchHasMore,
      },
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    if (!checkFriendRequestRateLimit(auth.userId)) {
      return NextResponse.json(
        { error: 'Too many friend requests sent. Please wait a few minutes.' },
        { status: 429 },
      )
    }

    const body = await req.json().catch(() => null)
    const parsed = requestFriendSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Please enter a valid email address or LifeFlow ID.' },
        { status: 400 },
      )
    }

    const identifier = parsed.data.identifier
    const isLifeFlowId = LIFEFLOW_ID_REGEX.test(identifier)
    const isEmail = EMAIL_REGEX.test(identifier)

    if (!isLifeFlowId && !isEmail) {
      return NextResponse.json(
        { error: 'Enter a valid email address or LifeFlow ID (e.g. LF-12345678).' },
        { status: 400 },
      )
    }

    await connectDB()

    const target = await User.findOne(
      isLifeFlowId
        ? { accountStatus: { $nin: ['deleted', 'suspended'] }, publicId: identifier.toUpperCase() }
        : { accountStatus: { $nin: ['deleted', 'suspended'] }, email: identifier.toLowerCase() },
    )
      .select('name publicId entertainmentProfile')
      .lean()

    if (!target) {
      return NextResponse.json(
        {
          error: isLifeFlowId
            ? `No active LifeFlow account found with ID "${identifier.toUpperCase()}".`
            : 'No active LifeFlow account found with that email address.',
        },
        { status: 404 },
      )
    }

    if (String(target._id) === auth.userId) {
      return NextResponse.json(
        { error: 'You cannot send a friend request to yourself.' },
        { status: 400 },
      )
    }
    if (target.entertainmentProfile?.allowFriendRequests === false) {
      return NextResponse.json(
        { error: 'This user is not accepting friend requests.' },
        { status: 403 },
      )
    }

    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const targetObjId = new mongoose.Types.ObjectId(String(target._id))

    const existing = await EntertainmentFriend.findOne({
      $or: [
        { requesterId: userObjId, recipientId: targetObjId },
        { requesterId: targetObjId, recipientId: userObjId },
      ],
    })

    if (existing) {
      if (existing.status === 'accepted') {
        return NextResponse.json({ error: 'You are already friends.' }, { status: 409 })
      }
      if (existing.status === 'blocked') {
        return NextResponse.json({ error: 'Unable to send friend request.' }, { status: 403 })
      }
      if (existing.status === 'pending') {
        const msg =
          String(existing.requesterId) === auth.userId
            ? 'A friend request to this user is already pending.'
            : 'This user already sent you a friend request. Check Incoming Requests to accept.'
        return NextResponse.json({ error: msg }, { status: 409 })
      }
      existing.requesterId = userObjId
      existing.recipientId = targetObjId
      existing.status = 'pending'
      await existing.save()

      if (target.entertainmentProfile?.notifications?.friendRequests !== false) {
        const isPlayFlow = parsed.data.source === 'playflow'
        void createNotificationForUser({
          userId: String(target._id),
          title: 'New Friend Request',
          message: `${auth.name} sent you a friend request${isPlayFlow ? ' in PlayFlow' : ' in LifeFlow Entertainment'}.`,
          type: 'general',
          category: isPlayFlow ? 'system' : 'entertainment',
          deepLink: isPlayFlow ? '/playflow/friends' : '/entertainment/friends',
          relatedEntityId: String(existing._id),
        })
      }

      return NextResponse.json({ ok: true, friendshipId: String(existing._id) }, { status: 201 })
    }

    const created = await EntertainmentFriend.create({
      requesterId: userObjId,
      recipientId: targetObjId,
      status: 'pending',
    })

    if (target.entertainmentProfile?.notifications?.friendRequests !== false) {
      const isPlayFlow = parsed.data.source === 'playflow'
      void createNotificationForUser({
        userId: String(target._id),
        title: 'New Friend Request',
        message: `${auth.name} sent you a friend request${isPlayFlow ? ' in PlayFlow' : ' in LifeFlow Entertainment'}.`,
        type: 'general',
        category: isPlayFlow ? 'system' : 'entertainment',
        deepLink: isPlayFlow ? '/playflow/friends' : '/entertainment/friends',
        relatedEntityId: String(created._id),
      })
    }

    return NextResponse.json({ ok: true, friendshipId: String(created._id) }, { status: 201 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = respondFriendSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    if (!mongoose.Types.ObjectId.isValid(parsed.data.friendshipId)) {
      return NextResponse.json({ error: 'Invalid friendshipId' }, { status: 400 })
    }

    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const friendshipObjId = new mongoose.Types.ObjectId(parsed.data.friendshipId)

    if (parsed.data.action === 'remove') {
      const deleted = await EntertainmentFriend.findOneAndDelete({
        _id: friendshipObjId,
        $or: [{ requesterId: userObjId }, { recipientId: userObjId }],
      })
      if (!deleted) {
        return NextResponse.json({ error: 'Friendship or request not found' }, { status: 404 })
      }
      return NextResponse.json({ ok: true })
    }

    if (parsed.data.action === 'block') {
      const blocked = await EntertainmentFriend.findOneAndUpdate(
        {
          _id: friendshipObjId,
          $or: [{ requesterId: userObjId }, { recipientId: userObjId }],
        },
        { $set: { status: 'blocked' } },
        { returnDocument: 'after' },
      )
      if (!blocked) {
        return NextResponse.json({ error: 'Friendship or request not found' }, { status: 404 })
      }
      return NextResponse.json({ ok: true, status: blocked.status })
    }

    const nextStatus = parsed.data.action === 'accept' ? 'accepted' : 'declined'
    const updated = await EntertainmentFriend.findOneAndUpdate(
      {
        _id: friendshipObjId,
        recipientId: userObjId,
        status: 'pending',
      },
      { $set: { status: nextStatus } },
      { returnDocument: 'after' },
    )

    if (!updated) {
      return NextResponse.json(
        { error: 'Pending friend request not found or not authorized.' },
        { status: 404 },
      )
    }

    if (nextStatus === 'accepted') {
      const isPlayFlow = parsed.data.source === 'playflow'
      void createNotificationForUser({
        userId: String(updated.requesterId),
        title: 'Friend Request Accepted',
        message: `${auth.name} accepted your friend request${isPlayFlow ? ' in PlayFlow' : ' in LifeFlow Entertainment'}.`,
        type: 'general',
        category: isPlayFlow ? 'system' : 'entertainment',
        deepLink: isPlayFlow ? '/playflow/friends' : '/entertainment/friends',
        relatedEntityId: String(updated._id),
      })
    }

    return NextResponse.json({ ok: true, status: updated.status })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
