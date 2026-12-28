import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess } from '@/lib/api-response'
import WatchRoom from '@/models/entertainment/WatchRoom'
import WatchHistory from '@/models/entertainment/WatchHistory'
import WatchlistItem from '@/models/entertainment/WatchlistItem'
import ListeningRoom from '@/models/entertainment/ListeningRoom'
import SupportTicket from '@/models/SupportTicket'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const activeCutoff = new Date(Date.now() - 15 * 60 * 1000)

    const [
      historyUsers,
      watchlistUsers,
      activeWatchRooms,
      totalWatchRooms,
      completedWatchSessions,
      activeListeningRooms,
      openReports,
      pendingTickets,
      recentReports,
    ] = await Promise.all([
      WatchHistory.distinct('userId'),
      WatchlistItem.distinct('userId'),
      WatchRoom.countDocuments({ isActive: true }),
      WatchRoom.countDocuments({}),
      WatchHistory.countDocuments({ status: 'watched' }),
      ListeningRoom.countDocuments({ isActive: true }),
      SupportTicket.countDocuments({
        module: 'entertainment',
        status: { $in: ['open', 'under_review', 'waiting_for_admin', 'escalated'] },
      }),
      SupportTicket.countDocuments({
        module: 'entertainment',
        status: { $in: ['open', 'waiting_for_admin'] },
      }),
      SupportTicket.find({ module: 'entertainment' })
        .sort({ createdAt: -1 })
        .limit(8)
        .select('subject category priority status userName lifeFlowId targetType targetId targetLabel createdAt')
        .lean(),
    ])

    const activeRooms = await WatchRoom.find({ isActive: true })
      .select('participants')
      .lean()
    const activeParticipantIds = new Set<string>()
    for (const room of activeRooms) {
      for (const p of room.participants ?? []) {
        if (p.lastSeenAt && new Date(p.lastSeenAt) >= activeCutoff) {
          activeParticipantIds.add(p.userId)
        }
      }
    }

    const totalEntertainmentUsers = new Set([
      ...historyUsers.map(String),
      ...watchlistUsers.map(String),
    ]).size

    return apiSuccess({
      metrics: {
        totalEntertainmentUsers,
        activeUsers: activeParticipantIds.size,
        activeWatchRooms,
        totalWatchRooms,
        activeListeningRooms,
        completedWatchSessions,
        openReports,
        pendingTickets,
      },
      recentReports: recentReports.map((r) => ({
        ...r,
        _id: String(r._id),
        createdAt: r.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
