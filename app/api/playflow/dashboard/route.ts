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

    const [stats, recentMatches, activeRooms, pendingInvites, leaderboard] = await Promise.all([
      PlayerStats.findOne({ userId: userObjId, gameType: 'ludo' }).lean(),
      GameMatch.find({ 'participants.userId': auth.userId })
        .sort({ completedAt: -1 })
        .limit(20)
        .lean(),
      GameRoom.find({
        status: { $in: ['waiting', 'playing'] },
        expiresAt: { $gt: now },
        'players.userId': auth.userId,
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
    ])

    return NextResponse.json({
      stats: stats
        ? {
            ...stats,
            _id: String(stats._id),
            userId: String(stats.userId),
            winPercentage:
              stats.totalMatches > 0
                ? Math.round((stats.wins / stats.totalMatches) * 100)
                : 0,
          }
        : {
            totalMatches: 0,
            wins: 0,
            losses: 0,
            winPercentage: 0,
            friendsGames: 0,
            currentStreak: 0,
            bestStreak: 0,
            achievements: [],
          },
      recentMatches: recentMatches.map((m) => ({
        ...m,
        _id: String(m._id),
        roomId: String(m.roomId),
      })),
      activeRooms: activeRooms.map((r) => serializeGameRoom(r)),
      pendingInvites: pendingInvites.map((inv) => ({
        ...inv,
        _id: String(inv._id),
        roomId: String(inv.roomId),
        inviterId: String(inv.inviterId),
      })),
      leaderboard: leaderboard.map((entry, idx) => ({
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
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
