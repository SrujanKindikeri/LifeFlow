import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import PlayerStats from '@/models/playflow/PlayerStats'
import GameMatch from '@/models/playflow/GameMatch'
import GameRoom from '@/models/playflow/GameRoom'
import GameInvitation from '@/models/playflow/GameInvitation'
import { serializeGameRoom } from '@/lib/playflow/matchService'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const now = new Date()

    const [allUserStats, recentMatches, activeRooms, pendingInvites, leaderboard, openRoomCounts] = await Promise.all([
      PlayerStats.find({ userId: userObjId }).lean(),
      GameMatch.find({ 'participants.userId': auth.userId })
        .sort({ completedAt: -1 })
        .limit(20)
        .lean(),
      GameRoom.find({
        status: { $in: ['waiting', 'playing'] },
        expiresAt: { $gt: now },
        $or: [{ 'players.userId': auth.userId }, { 'spectators.userId': auth.userId }],
      })
        .sort({ updatedAt: -1 })
        .limit(10)
        .lean(),
      GameInvitation.find({
        inviteeId: userObjId,
        status: 'pending',
        expiresAt: { $gt: now },
      })
        .sort({ createdAt: -1 })
        .limit(10)
        .lean(),
      PlayerStats.find({ gameType: 'ludo', totalMatches: { $gt: 0 } })
        .sort({ wins: -1, bestStreak: -1, totalMatches: 1 })
        .limit(25)
        .lean(),
      GameRoom.aggregate<{ _id: string; count: number }>([
        {
          $match: {
            status: { $in: ['waiting', 'playing'] },
            expiresAt: { $gt: now },
            privacy: { $in: ['public', 'friends'] },
          },
        },
        { $group: { _id: '$gameType', count: { $sum: 1 } } },
      ]),
    ])

    const statsByGame: Record<
      string,
      {
        totalMatches: number
        wins: number
        losses: number
        winPercentage: number
        friendsGames: number
        currentStreak: number
        bestStreak: number
        achievements: string[]
      }
    > = {}

    let totalMatches = 0
    let wins = 0
    let losses = 0
    let draws = 0
    let friendsGames = 0
    let currentStreak = 0
    let bestStreak = 0
    const achievementSet = new Set<string>()

    for (const row of allUserStats) {
      const m = row.totalMatches ?? 0
      const w = row.wins ?? 0
      const l = row.losses ?? 0
      const d = (row as { draws?: number; pushes?: number }).draws ?? (row as { pushes?: number }).pushes ?? 0
      const fg = row.friendsGames ?? 0
      const cs = row.currentStreak ?? 0
      const bs = row.bestStreak ?? 0
      const ach = Array.isArray(row.achievements) ? row.achievements : []

      totalMatches += m
      wins += w
      losses += l
      draws += d
      friendsGames += fg
      if (cs > currentStreak) currentStreak = cs
      if (bs > bestStreak) bestStreak = bs
      for (const badge of ach) achievementSet.add(badge)

      statsByGame[row.gameType] = {
        totalMatches: m,
        wins: w,
        losses: l,
        winPercentage: m > 0 ? Math.round((w / m) * 100) : 0,
        friendsGames: fg,
        currentStreak: cs,
        bestStreak: bs,
        achievements: ach,
      }
    }

    const activeRoomCountsByGame: Record<string, number> = {}
    for (const bucket of openRoomCounts) {
      if (bucket._id) activeRoomCountsByGame[bucket._id] = bucket.count
    }

    const mappedLeaderboard = leaderboard.map((entry, idx) => ({
      rank: idx + 1,
      userId: String(entry.userId),
      userName: entry.userName,
      publicId: entry.publicId,
      avatar: entry.avatar,
      wins: entry.wins,
      totalMatches: entry.totalMatches,
      winPercentage:
        entry.totalMatches > 0 ? Math.round((entry.wins / entry.totalMatches) * 100) : 0,
      bestStreak: entry.bestStreak,
    }))

    const currentUserRank =
      mappedLeaderboard.find((entry) => entry.userId === auth.userId)?.rank ?? null

    return NextResponse.json({
      stats: {
        totalMatches,
        wins,
        losses,
        draws,
        winPercentage: totalMatches > 0 ? Math.round((wins / totalMatches) * 100) : 0,
        friendsGames,
        currentStreak,
        bestStreak,
        achievements: Array.from(achievementSet),
      },
      statsByGame,
      activeRoomCountsByGame,
      recentMatches: recentMatches.map((m) => ({
        ...m,
        _id: String(m._id),
        roomId: String(m.roomId),
        isWinner: m.winnerId === auth.userId,
      })),
      activeRooms: activeRooms.map((r) => {
        const serialized = serializeGameRoom(r)
        const isPlayer = serialized.players.some((p) => p.userId === auth.userId)
        const hostName =
          serialized.players.find((p) => p.userId === serialized.hostId)?.name ?? 'Host'
        return {
          ...serialized,
          hostName,
          myRole: isPlayer ? ('player' as const) : ('spectator' as const),
        }
      }),
      pendingInvites: pendingInvites.map((inv) => ({
        ...inv,
        _id: String(inv._id),
        roomId: String(inv.roomId),
        inviterId: String(inv.inviterId),
      })),
      leaderboard: mappedLeaderboard,
      currentUserRank,
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
