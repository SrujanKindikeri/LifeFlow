import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess } from '@/lib/api-response'
import { PLAYFLOW_GAMES } from '@/lib/playflow/games'
import GameRoom from '@/models/playflow/GameRoom'
import GameMatch from '@/models/playflow/GameMatch'
import PlayerStats from '@/models/playflow/PlayerStats'
import SupportTicket from '@/models/SupportTicket'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('playflow', 'view', { skipActivityUpdate: true })
    await connectDB()

    const [
      registeredPlayers,
      activeRoomsList,
      matchesInProgress,
      completedMatches,
      openCheatingReports,
      pendingComplaints,
      recentReports,
      recentMatches,
      gameMatchStats,
    ] = await Promise.all([
      PlayerStats.distinct('userId'),
      GameRoom.find({ status: { $in: ['waiting', 'playing'] } })
        .select('players status')
        .lean(),
      GameRoom.countDocuments({ status: 'playing' }),
      GameMatch.countDocuments({ outcome: 'completed' }),
      SupportTicket.countDocuments({
        module: 'playflow',
        category: 'cheating_report',
        status: { $in: ['open', 'under_review', 'waiting_for_admin', 'escalated'] },
      }),
      SupportTicket.countDocuments({
        module: 'playflow',
        status: { $in: ['open', 'under_review', 'waiting_for_admin', 'escalated'] },
      }),
      SupportTicket.find({ module: 'playflow' })
        .sort({ createdAt: -1 })
        .limit(8)
        .select('subject category priority status userName lifeFlowId targetType targetId targetLabel createdAt')
        .lean(),
      GameMatch.find({})
        .sort({ completedAt: -1 })
        .limit(6)
        .select('roomCode gameType mode outcome winnerName durationSeconds completedAt')
        .lean(),
      GameMatch.aggregate([
        { $group: { _id: '$gameType', matches: { $sum: 1 } } },
        { $sort: { matches: -1 } },
      ]),
    ])

    const activePlayerIds = new Set<string>()
    for (const room of activeRoomsList) {
      for (const p of room.players ?? []) {
        if (!p.isAi && p.connected) {
          activePlayerIds.add(p.userId)
        }
      }
    }

    const matchMap = new Map<string, number>(
      gameMatchStats.map((g: { _id: string; matches: number }) => [g._id, g.matches]),
    )

    return apiSuccess({
      metrics: {
        totalRegisteredPlayers: registeredPlayers.length,
        activePlayers: activePlayerIds.size,
        totalGames: PLAYFLOW_GAMES.length,
        activeGameRooms: activeRoomsList.length,
        matchesInProgress,
        completedMatches,
        openCheatingReports,
        pendingComplaints,
      },
      recentReports: recentReports.map((r) => ({
        ...r,
        _id: String(r._id),
        createdAt: r.createdAt.toISOString(),
      })),
      recentMatches: recentMatches.map((m) => ({
        _id: String(m._id),
        roomCode: m.roomCode,
        gameType: m.gameType,
        mode: m.mode,
        outcome: m.outcome,
        winnerName: m.winnerName || 'Draw',
        durationSeconds: m.durationSeconds,
        completedAt: m.completedAt.toISOString(),
      })),
      gameUsage: PLAYFLOW_GAMES.map((g) => ({
        gameType: g.label,
        matches: matchMap.get(g.id) ?? 0,
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
