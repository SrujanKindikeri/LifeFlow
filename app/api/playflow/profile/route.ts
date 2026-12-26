import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB, isDatabaseUnavailableError } from '@/lib/db'
import User, { generatePublicId } from '@/models/User'
import PlayerStats from '@/models/playflow/PlayerStats'

export const dynamic = 'force-dynamic'

const updateProfileSchema = z.object({
  displayName: z.string().trim().min(2, 'Display name must be at least 2 characters').max(60).optional(),
  username: z
    .string()
    .trim()
    .min(2, 'Username must be at least 2 characters')
    .max(40)
    .regex(/^[a-zA-Z0-9._-]+$/, 'Username may only contain letters, numbers, dots, underscores, and hyphens')
    .optional(),
  bio: z.string().trim().max(240).optional(),
  favoriteGame: z.enum(['ludo', 'chess', 'none']).optional(),
  defaultGame: z.enum(['ludo', 'chess', 'none']).optional(),
  soundEnabled: z.boolean().optional(),
  theme: z.enum(['light', 'dark', 'system']).optional(),
  showOnlineStatus: z.boolean().optional(),
  profileVisibility: z.enum(['everyone', 'friends', 'private']).optional(),
  allowFriendRequests: z.boolean().optional(),
  gameInvitePreference: z.enum(['everyone', 'friends', 'none']).optional(),
  friendRequestNotifications: z.boolean().optional(),
  gameInviteNotifications: z.boolean().optional(),
  matchResultNotifications: z.boolean().optional(),
  avatar: z.string().max(1_500_000).nullable().optional(),
})

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const PROFILE_SELECT_FIELDS =
  'name publicId avatar createdAt appearancePreferences entertainmentProfile playflowProfile'

interface LeanProfileUser {
  _id: mongoose.Types.ObjectId | string
  name?: string | null
  publicId?: string | null
  avatar?: string | null
  createdAt?: Date | string | null
  appearancePreferences?: {
    theme?: 'light' | 'dark' | 'system'
  } | null
  entertainmentProfile?: {
    displayName?: string | null
    username?: string | null
    bio?: string | null
    showOnlineStatus?: boolean
    allowFriendRequests?: boolean
    notifications?: {
      friendRequests?: boolean
      roomInvitations?: boolean
    } | null
  } | null
  playflowProfile?: {
    favoriteGame?: 'ludo' | 'chess' | 'none'
    defaultGame?: 'ludo' | 'chess' | 'none'
    soundEnabled?: boolean
    profileVisibility?: 'everyone' | 'friends' | 'private'
    gameInvitePreference?: 'everyone' | 'friends' | 'none'
    matchResultNotifications?: boolean
  } | null
}

function buildSafeProfileResponse(user: LeanProfileUser, resolvedPublicId: string) {
  const displayName = user.entertainmentProfile?.displayName || user.name || 'PlayFlow Player'
  const fallbackUsername =
    (resolvedPublicId || user.name || 'player')
      .toLowerCase()
      .replace(/[^a-z0-9._-]/g, '') || 'player'
  const username = user.entertainmentProfile?.username || fallbackUsername

  let createdAtIso: string | null = null
  if (user.createdAt) {
    const dt = new Date(user.createdAt)
    if (!Number.isNaN(dt.getTime())) {
      createdAtIso = dt.toISOString()
    }
  }

  return {
    profile: {
      userId: String(user._id),
      displayName,
      username,
      publicId: resolvedPublicId,
      avatar: user.avatar ?? null,
      bio: user.entertainmentProfile?.bio ?? '',
      favoriteGame: user.playflowProfile?.favoriteGame ?? 'none',
      isOnline: user.entertainmentProfile?.showOnlineStatus !== false,
      createdAt: createdAtIso,
    },
    settings: {
      theme: user.appearancePreferences?.theme ?? 'light',
      favoriteGame: user.playflowProfile?.favoriteGame ?? 'none',
      defaultGame: user.playflowProfile?.defaultGame ?? 'none',
      soundEnabled: user.playflowProfile?.soundEnabled !== false,
      showOnlineStatus: user.entertainmentProfile?.showOnlineStatus !== false,
      profileVisibility: user.playflowProfile?.profileVisibility ?? 'friends',
      allowFriendRequests: user.entertainmentProfile?.allowFriendRequests !== false,
      gameInvitePreference: user.playflowProfile?.gameInvitePreference ?? 'friends',
      friendRequestNotifications: user.entertainmentProfile?.notifications?.friendRequests !== false,
      gameInviteNotifications: user.entertainmentProfile?.notifications?.roomInvitations !== false,
      matchResultNotifications: user.playflowProfile?.matchResultNotifications !== false,
    },
  }
}

async function ensurePublicId(user: LeanProfileUser): Promise<string> {
  if (typeof user.publicId === 'string' && user.publicId.trim().length > 0) {
    return user.publicId.trim()
  }
  const generated = generatePublicId()
  try {
    await User.updateOne(
      { _id: user._id, $or: [{ publicId: { $exists: false } }, { publicId: null }, { publicId: '' }] },
      { $set: { publicId: generated } },
    )
    return generated
  } catch {
    return generated
  }
}

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    if (!mongoose.Types.ObjectId.isValid(auth.userId)) {
      return NextResponse.json({ error: 'Session invalid' }, { status: 401 })
    }

    await connectDB()

    let user: LeanProfileUser | null = null
    try {
      user = await User.findById(auth.userId)
        .select(PROFILE_SELECT_FIELDS)
        .maxTimeMS(8_000)
        .lean<LeanProfileUser | null>()
    } catch (err) {
      if (!isDatabaseUnavailableError(err)) throw err
      // Retry once without potentially large legacy base64 avatar
      await connectDB({ verifySocket: true })
      user = await User.findById(auth.userId)
        .select(PROFILE_SELECT_FIELDS.replace(/\bavatar\b\s*/g, ''))
        .maxTimeMS(8_000)
        .lean<LeanProfileUser | null>()
    }

    if (!user) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const resolvedPublicId = await ensurePublicId(user)
    const userObjId = new mongoose.Types.ObjectId(auth.userId)

    const [ludoStats, chessStats, xoStats, tycoonStats, snakesStats, bjStats] = await Promise.all([
      PlayerStats.findOne({ userId: userObjId, gameType: 'ludo' }).maxTimeMS(8_000).lean(),
      PlayerStats.findOne({ userId: userObjId, gameType: 'chess' }).maxTimeMS(8_000).lean(),
      PlayerStats.findOne({ userId: userObjId, gameType: 'tictactoe' }).maxTimeMS(8_000).lean(),
      PlayerStats.findOne({ userId: userObjId, gameType: 'property_tycoon' }).maxTimeMS(8_000).lean(),
      PlayerStats.findOne({ userId: userObjId, gameType: 'snakes_ladders' }).maxTimeMS(8_000).lean(),
      PlayerStats.findOne({ userId: userObjId, gameType: 'blackjack' }).maxTimeMS(8_000).lean(),
    ])

    const ludoTotal = ludoStats?.totalMatches ?? 0
    const ludoWins = ludoStats?.wins ?? 0
    const ludoLosses = ludoStats?.losses ?? Math.max(0, ludoTotal - ludoWins)

    const chessTotal = chessStats?.totalMatches ?? 0
    const chessWins = chessStats?.wins ?? 0
    const chessDraws = chessStats?.draws ?? 0
    const chessLosses = chessStats?.losses ?? Math.max(0, chessTotal - chessWins - chessDraws)

    const xoTotal = xoStats?.totalMatches ?? 0
    const xoWins = xoStats?.wins ?? 0
    const xoDraws = xoStats?.draws ?? 0
    const xoLosses = xoStats?.losses ?? Math.max(0, xoTotal - xoWins - xoDraws)

    const tycoonTotal = tycoonStats?.totalMatches ?? 0
    const tycoonWins = tycoonStats?.wins ?? 0
    const tycoonLosses = tycoonStats?.losses ?? Math.max(0, tycoonTotal - tycoonWins)

    const snakesTotal = snakesStats?.totalMatches ?? 0
    const snakesWins = snakesStats?.wins ?? 0
    const snakesLosses = snakesStats?.losses ?? Math.max(0, snakesTotal - snakesWins)

    const bjTotal = bjStats?.totalMatches ?? 0
    const bjWins = bjStats?.wins ?? 0
    const bjLosses = bjStats?.losses ?? Math.max(0, bjTotal - bjWins)

    const totalMatches = ludoTotal + chessTotal + xoTotal + tycoonTotal + snakesTotal + bjTotal
    const totalWins = ludoWins + chessWins + xoWins + tycoonWins + snakesWins + bjWins
    const totalLosses = ludoLosses + chessLosses + xoLosses + tycoonLosses + snakesLosses + bjLosses
    const totalDraws = chessDraws + xoDraws
    const winPercentage = totalMatches > 0 ? Math.round((totalWins / totalMatches) * 100) : 0

    const achievements = Array.from(
      new Set([
        ...(Array.isArray(ludoStats?.achievements) ? ludoStats.achievements : []),
        ...(Array.isArray(chessStats?.achievements) ? chessStats.achievements : []),
        ...(Array.isArray(xoStats?.achievements) ? xoStats.achievements : []),
        ...(Array.isArray(tycoonStats?.achievements) ? tycoonStats.achievements : []),
        ...(Array.isArray(snakesStats?.achievements) ? snakesStats.achievements : []),
        ...(Array.isArray(bjStats?.achievements) ? bjStats.achievements : []),
      ]),
    )

    const { profile, settings } = buildSafeProfileResponse(user, resolvedPublicId)

    return NextResponse.json({
      profile,
      settings,
      stats: {
        totalMatches,
        wins: totalWins,
        losses: totalLosses,
        draws: totalDraws,
        winPercentage,
        achievements,
        ludo: {
          totalMatches: ludoTotal,
          wins: ludoWins,
          losses: ludoLosses,
          winPercentage: ludoTotal > 0 ? Math.round((ludoWins / ludoTotal) * 100) : 0,
          currentStreak: ludoStats?.currentStreak ?? 0,
          bestStreak: ludoStats?.bestStreak ?? 0,
        },
        chess: {
          totalMatches: chessTotal,
          wins: chessWins,
          losses: chessLosses,
          draws: chessDraws,
          winPercentage: chessTotal > 0 ? Math.round((chessWins / chessTotal) * 100) : 0,
          ratings: {
            bullet: chessStats?.ratings?.bullet ?? 1200,
            blitz: chessStats?.ratings?.blitz ?? 1200,
            rapid: chessStats?.ratings?.rapid ?? 1200,
          },
          currentStreak: chessStats?.currentStreak ?? 0,
          bestStreak: chessStats?.bestStreak ?? 0,
        },
        xo: {
          totalMatches: xoTotal,
          wins: xoWins,
          losses: xoLosses,
          draws: xoDraws,
          winPercentage: xoTotal > 0 ? Math.round((xoWins / xoTotal) * 100) : 0,
          currentStreak: xoStats?.currentStreak ?? 0,
          bestStreak: xoStats?.bestStreak ?? 0,
          breakdown: {
            easy: xoStats?.xoBreakdown?.easy ?? { games: 0, wins: 0, losses: 0, draws: 0 },
            medium: xoStats?.xoBreakdown?.medium ?? { games: 0, wins: 0, losses: 0, draws: 0 },
            hard: xoStats?.xoBreakdown?.hard ?? { games: 0, wins: 0, losses: 0, draws: 0 },
            multiplayer: xoStats?.xoBreakdown?.multiplayer ?? { games: 0, wins: 0, losses: 0, draws: 0 },
          },
        },
        tycoon: {
          totalMatches: tycoonTotal,
          wins: tycoonWins,
          losses: tycoonLosses,
          winPercentage: tycoonTotal > 0 ? Math.round((tycoonWins / tycoonTotal) * 100) : 0,
          currentStreak: tycoonStats?.currentStreak ?? 0,
          bestStreak: tycoonStats?.bestStreak ?? 0,
          breakdown: {
            easy: tycoonStats?.tycoonBreakdown?.easy ?? { games: 0, wins: 0, losses: 0 },
            medium: tycoonStats?.tycoonBreakdown?.medium ?? { games: 0, wins: 0, losses: 0 },
            hard: tycoonStats?.tycoonBreakdown?.hard ?? { games: 0, wins: 0, losses: 0 },
            multiplayer: tycoonStats?.tycoonBreakdown?.multiplayer ?? { games: 0, wins: 0, losses: 0 },
          },
        },
        snakes_ladders: {
          totalMatches: snakesTotal,
          wins: snakesWins,
          losses: snakesLosses,
          winPercentage: snakesTotal > 0 ? Math.round((snakesWins / snakesTotal) * 100) : 0,
          currentStreak: snakesStats?.currentStreak ?? 0,
          bestStreak: snakesStats?.bestStreak ?? 0,
        },
        blackjack: {
          totalMatches: bjTotal,
          wins: bjWins,
          losses: bjLosses,
          pushes: bjStats?.pushes ?? 0,
          blackjacks: bjStats?.blackjacks ?? 0,
          coinsWon: bjStats?.coinsWon ?? 0,
          coinsLost: bjStats?.coinsLost ?? 0,
          winPercentage: bjTotal > 0 ? Math.round((bjWins / bjTotal) * 100) : 0,
          currentStreak: bjStats?.currentStreak ?? 0,
          bestStreak: bjStats?.bestStreak ?? 0,
        },
      },
    })
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        { error: 'Database temporarily unavailable. Please try again.', code: 'DB_UNAVAILABLE' },
        { status: 503 },
      )
    }
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = updateProfileSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()

    if (parsed.data.username !== undefined) {
      const normalized = parsed.data.username.trim()
      const duplicate = await User.exists({
        _id: { $ne: new mongoose.Types.ObjectId(auth.userId) },
        'entertainmentProfile.username': {
          $regex: `^${escapeRegex(normalized)}$`,
          $options: 'i',
        },
      })
      if (duplicate) {
        return NextResponse.json(
          { error: 'This username is already taken. Please choose another.' },
          { status: 409 },
        )
      }
    }

    const updates: Record<string, unknown> = {}
    if (parsed.data.displayName !== undefined) {
      updates['entertainmentProfile.displayName'] = parsed.data.displayName
    }
    if (parsed.data.username !== undefined) {
      updates['entertainmentProfile.username'] = parsed.data.username.toLowerCase()
    }
    if (parsed.data.bio !== undefined) {
      updates['entertainmentProfile.bio'] = parsed.data.bio
    }
    if (parsed.data.favoriteGame !== undefined) {
      updates['playflowProfile.favoriteGame'] = parsed.data.favoriteGame
    }
    if (parsed.data.defaultGame !== undefined) {
      updates['playflowProfile.defaultGame'] = parsed.data.defaultGame
    }
    if (parsed.data.soundEnabled !== undefined) {
      updates['playflowProfile.soundEnabled'] = parsed.data.soundEnabled
    }
    if (parsed.data.profileVisibility !== undefined) {
      updates['playflowProfile.profileVisibility'] = parsed.data.profileVisibility
    }
    if (parsed.data.gameInvitePreference !== undefined) {
      updates['playflowProfile.gameInvitePreference'] = parsed.data.gameInvitePreference
    }
    if (parsed.data.matchResultNotifications !== undefined) {
      updates['playflowProfile.matchResultNotifications'] = parsed.data.matchResultNotifications
    }
    if (parsed.data.theme !== undefined) {
      updates['appearancePreferences.theme'] = parsed.data.theme
    }
    if (parsed.data.showOnlineStatus !== undefined) {
      updates['entertainmentProfile.showOnlineStatus'] = parsed.data.showOnlineStatus
    }
    if (parsed.data.allowFriendRequests !== undefined) {
      updates['entertainmentProfile.allowFriendRequests'] = parsed.data.allowFriendRequests
    }
    if (parsed.data.friendRequestNotifications !== undefined) {
      updates['entertainmentProfile.notifications.friendRequests'] = parsed.data.friendRequestNotifications
    }
    if (parsed.data.gameInviteNotifications !== undefined) {
      updates['entertainmentProfile.notifications.roomInvitations'] = parsed.data.gameInviteNotifications
    }
    if (parsed.data.avatar !== undefined) {
      updates.avatar = parsed.data.avatar
    }

    const updated = await User.findByIdAndUpdate(
      auth.userId,
      { $set: updates },
      { returnDocument: 'after' },
    )
      .select(PROFILE_SELECT_FIELDS)
      .maxTimeMS(8_000)
      .lean<LeanProfileUser | null>()

    if (!updated) {
      return NextResponse.json({ error: 'User not found' }, { status: 404 })
    }

    const resolvedPublicId = await ensurePublicId(updated)
    const { profile, settings } = buildSafeProfileResponse(updated, resolvedPublicId)

    return NextResponse.json({
      ok: true,
      profile,
      settings,
    })
  } catch (err) {
    if (isDatabaseUnavailableError(err)) {
      return NextResponse.json(
        { error: 'Database temporarily unavailable. Please try again.', code: 'DB_UNAVAILABLE' },
        { status: 503 },
      )
    }
    return handleApiAuthError(err)
  }
}
