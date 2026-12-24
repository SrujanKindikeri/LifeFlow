import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import SecurityEvent from '@/models/SecurityEvent'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'

export const dynamic = 'force-dynamic'

const entertainmentSettingsSchema = z.object({
  fullName: z.string().trim().min(2).max(80).optional(),
  avatar: z.string().max(1_500_000).nullable().optional(),
  displayName: z.string().trim().max(60).optional(),
  username: z.string().trim().max(40).optional(),
  bio: z.string().trim().max(240).optional(),
  coverImage: z.string().trim().max(500).optional(),
  favoriteGenres: z.array(z.string().max(40)).max(20).optional(),
  preferredLanguages: z.array(z.string().max(40)).max(15).optional(),
  subtitlesEnabled: z.boolean().optional(),
  preferredSubtitleLanguage: z.string().trim().max(40).optional(),
  defaultQuality: z.enum(['auto', '1080p', '720p', '480p']).optional(),
  autoplayNext: z.boolean().optional(),
  contentPreference: z.enum(['all', 'family_friendly', 'mature']).optional(),
  defaultRoomPrivacy: z.enum(['private', 'friends', 'public']).optional(),
  allowFriendRequests: z.boolean().optional(),
  allowRoomInvites: z.enum(['everyone', 'friends', 'none']).optional(),
  allowRoomChat: z.boolean().optional(),
  preferredMicEnabled: z.boolean().optional(),
  preferredCameraEnabled: z.boolean().optional(),
  watchTogetherNotifications: z.boolean().optional(),
  autoSyncPlayback: z.boolean().optional(),
  showOnlineStatus: z.boolean().optional(),
  notifications: z
    .object({
      friendRequests: z.boolean().optional(),
      roomInvitations: z.boolean().optional(),
      watchPartyActivity: z.boolean().optional(),
      friendActivity: z.boolean().optional(),
      productUpdates: z.boolean().optional(),
    })
    .optional(),
  appearance: z
    .object({
      theme: z.enum(['light', 'dark', 'system']).optional(),
      accentColor: z.string().max(20).optional(),
      compactMode: z.boolean().optional(),
      reducedMotion: z.boolean().optional(),
    })
    .optional(),
})

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const user = await User.findById(auth.userId)
      .select(
        'name email publicId avatar createdAt twoFactorEnabled emailOtpEnabled lastExperience entertainmentProfile',
      )
      .lean()
    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const userObjId = new mongoose.Types.ObjectId(auth.userId)

    const [loginEvents, blockedRelations] = await Promise.all([
      SecurityEvent.find({
        userId: auth.userId,
        eventType: { $in: ['login_success', 'login_failure'] },
      })
        .sort({ createdAt: -1 })
        .limit(10)
        .select('eventType outcome deviceCategory browser createdAt')
        .lean()
        .catch(() => []),
      EntertainmentFriend.find({
        requesterId: userObjId,
        status: 'blocked',
      })
        .select('recipientId createdAt')
        .lean()
        .catch(() => []),
    ])

    let blockedUsers: Array<{ friendshipId: string; userId: string; name: string; publicId: string }> = []
    if (blockedRelations.length > 0) {
      const targetIds = blockedRelations.map((b) => b.recipientId)
      const targets = await User.find({ _id: { $in: targetIds } })
        .select('name publicId')
        .lean()
      const map = new Map(targets.map((t) => [String(t._id), t]))
      blockedUsers = blockedRelations.map((b) => {
        const u = map.get(String(b.recipientId))
        return {
          friendshipId: String(b._id),
          userId: String(b.recipientId),
          name: u?.name ?? 'User',
          publicId: u?.publicId ?? '',
        }
      })
    }

    const ep = user.entertainmentProfile ?? {}

    return NextResponse.json({
      user: {
        id: auth.userId,
        name: user.name,
        email: user.email,
        publicId: user.publicId,
        avatar: user.avatar ?? null,
        createdAt: user.createdAt ? new Date(user.createdAt).toISOString() : null,
        twoFactorEnabled: Boolean(user.twoFactorEnabled),
        emailOtpEnabled: Boolean(user.emailOtpEnabled),
        lastExperience: user.lastExperience ?? 'personal',
      },
      settings: {
        displayName: ep.displayName ?? user.name,
        username: ep.username ?? user.publicId.toLowerCase(),
        bio: ep.bio ?? '',
        coverImage:
          ep.coverImage ?? 'linear-gradient(135deg, #2563EB 0%, #4F46E5 55%, #0EA5E9 100%)',
        favoriteGenres: ep.favoriteGenres ?? [],
        preferredLanguages: ep.preferredLanguages ?? ['English'],
        subtitlesEnabled: ep.subtitlesEnabled ?? true,
        preferredSubtitleLanguage: ep.preferredSubtitleLanguage ?? 'English',
        defaultQuality: ep.defaultQuality ?? 'auto',
        autoplayNext: ep.autoplayNext ?? true,
        contentPreference: ep.contentPreference ?? 'all',
        defaultRoomPrivacy: ep.defaultRoomPrivacy ?? 'friends',
        allowFriendRequests: ep.allowFriendRequests ?? true,
        allowRoomInvites: ep.allowRoomInvites ?? 'friends',
        allowRoomChat: ep.allowRoomChat ?? true,
        preferredMicEnabled: ep.preferredMicEnabled ?? true,
        preferredCameraEnabled: ep.preferredCameraEnabled ?? false,
        watchTogetherNotifications: ep.watchTogetherNotifications ?? true,
        autoSyncPlayback: ep.autoSyncPlayback ?? true,
        showOnlineStatus: ep.showOnlineStatus ?? true,
        notifications: {
          friendRequests: ep.notifications?.friendRequests ?? true,
          roomInvitations: ep.notifications?.roomInvitations ?? true,
          watchPartyActivity: ep.notifications?.watchPartyActivity ?? true,
          friendActivity: ep.notifications?.friendActivity ?? true,
          productUpdates: ep.notifications?.productUpdates ?? false,
        },
        appearance: {
          theme: ep.appearance?.theme ?? 'light',
          accentColor: ep.appearance?.accentColor ?? '#2563EB',
          compactMode: ep.appearance?.compactMode ?? false,
          reducedMotion: ep.appearance?.reducedMotion ?? false,
        },
      },
      loginHistory: loginEvents.map((e) => ({
        id: String(e._id),
        eventType: e.eventType,
        outcome: e.outcome,
        deviceCategory: e.deviceCategory ?? 'desktop',
        browser: e.browser ?? 'Browser',
        createdAt: e.createdAt ? new Date(e.createdAt).toISOString() : null,
      })),
      blockedUsers,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = entertainmentSettingsSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()
    const updates: Record<string, unknown> = {}

    if (parsed.data.fullName !== undefined) {
      updates.name = parsed.data.fullName
    }
    if (parsed.data.avatar !== undefined) {
      updates.avatar = parsed.data.avatar
    }

    const nestedFields = [
      'displayName',
      'username',
      'bio',
      'coverImage',
      'favoriteGenres',
      'preferredLanguages',
      'subtitlesEnabled',
      'preferredSubtitleLanguage',
      'defaultQuality',
      'autoplayNext',
      'contentPreference',
      'defaultRoomPrivacy',
      'allowFriendRequests',
      'allowRoomInvites',
      'allowRoomChat',
      'preferredMicEnabled',
      'preferredCameraEnabled',
      'watchTogetherNotifications',
      'autoSyncPlayback',
      'showOnlineStatus',
    ] as const

    for (const key of nestedFields) {
      const val = parsed.data[key]
      if (val !== undefined) {
        updates[`entertainmentProfile.${key}`] = val
      }
    }

    if (parsed.data.notifications) {
      for (const [k, v] of Object.entries(parsed.data.notifications)) {
        if (v !== undefined) {
          updates[`entertainmentProfile.notifications.${k}`] = v
        }
      }
    }

    if (parsed.data.appearance) {
      for (const [k, v] of Object.entries(parsed.data.appearance)) {
        if (v !== undefined) {
          updates[`entertainmentProfile.appearance.${k}`] = v
        }
      }
    }

    const updated = await User.findByIdAndUpdate(
      auth.userId,
      { $set: updates },
      { returnDocument: 'after' },
    )
      .select('name avatar entertainmentProfile')
      .lean()

    return NextResponse.json({
      ok: true,
      name: updated?.name,
      avatar: updated?.avatar ?? null,
      settings: updated?.entertainmentProfile ?? parsed.data,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
