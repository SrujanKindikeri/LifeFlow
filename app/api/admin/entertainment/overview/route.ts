import { NextRequest, NextResponse } from 'next/server'
import { requirePermission, handleAdminAuthError } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess } from '@/lib/api-response'
import WatchRoom from '@/models/entertainment/WatchRoom'
import WatchHistory from '@/models/entertainment/WatchHistory'
import WatchlistItem from '@/models/entertainment/WatchlistItem'
import ListeningRoom from '@/models/entertainment/ListeningRoom'
import EntertainmentContent from '@/models/entertainment/EntertainmentContent'
import ModerationRecord from '@/models/ModerationRecord'
import SupportTicket from '@/models/SupportTicket'

export const dynamic = 'force-dynamic'

export async function GET(_req: NextRequest): Promise<NextResponse> {
  try {
    await requirePermission('entertainment', 'view', { skipActivityUpdate: true })
    await connectDB()

    const activeCutoff = new Date(Date.now() - 15 * 60 * 1000)
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)

    const [
      historyUsers,
      watchlistUsers,
      totalContentItems,
      activeWatchRooms,
      totalWatchRooms,
      completedWatchSessions,
      activeListeningRooms,
      openReports,
      pendingTickets,
      recentReports,
      recentRooms,
      recentModeration,
      dailyRooms,
    ] = await Promise.all([
      WatchHistory.distinct('userId'),
      WatchlistItem.distinct('userId'),
      EntertainmentContent.countDocuments({}),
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
      WatchRoom.find({})
        .sort({ createdAt: -1 })
        .limit(6)
        .select('roomCode name movieTitle privacy isActive participants createdAt')
        .lean(),
      ModerationRecord.find({ module: 'entertainment' })
        .sort({ createdAt: -1 })
        .limit(6)
        .select('actionType userName lifeFlowId reason actorName createdAt')
        .lean(),
      WatchRoom.aggregate([
        { $match: { createdAt: { $gte: sevenDaysAgo } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
            rooms: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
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
        totalContentItems,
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
      recentRooms: recentRooms.map((r) => ({
        _id: String(r._id),
        roomCode: r.roomCode,
        name: r.name,
        movieTitle: r.movieTitle,
        privacy: r.privacy,
        isActive: r.isActive,
        participantCount: (r.participants ?? []).length,
        createdAt: r.createdAt.toISOString(),
      })),
      recentModeration: recentModeration.map((m) => ({
        _id: String(m._id),
        actionType: m.actionType,
        userName: m.userName,
        lifeFlowId: m.lifeFlowId,
        reason: m.reason,
        actorName: m.actorName,
        createdAt: m.createdAt.toISOString(),
      })),
      activityTrend: dailyRooms.map((d: { _id: string; rooms: number }) => ({
        date: d._id,
        rooms: d.rooms,
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
