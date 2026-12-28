import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import { apiSuccess, badRequest, notFound } from '@/lib/api-response'
import { createNotificationForUser } from '@/lib/createNotification'
import GameMatch from '@/models/playflow/GameMatch'
import GameRoom from '@/models/playflow/GameRoom'
import PlayerStats from '@/models/playflow/PlayerStats'
import ModerationRecord from '@/models/ModerationRecord'
import SupportTicket from '@/models/SupportTicket'

export const dynamic = 'force-dynamic'

const adjustLeaderboardSchema = z.object({
  playerStatsId: z.string().min(1),
  winsDelta: z.number().int().min(-1000).max(1000).default(0),
  lossesDelta: z.number().int().min(-1000).max(1000).default(0),
  blitzRating: z.number().int().min(100).max(4000).optional(),
  rapidRating: z.number().int().min(100).max(4000).optional(),
  bulletRating: z.number().int().min(100).max(4000).optional(),
  reason: z.string().trim().min(5).max(500),
  ticketId: z.string().optional(),
})

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('playflow', 'view', { skipActivityUpdate: true })
    await connectDB()

    const gameType = req.nextUrl.searchParams.get('gameType') ?? 'all'
    const matchFilter: Record<string, unknown> = {}
    const statsFilter: Record<string, unknown> = {}
    if (gameType !== 'all') {
      matchFilter.gameType = gameType
      statsFilter.gameType = gameType
    }

    const ongoingFilter: Record<string, unknown> = { status: 'playing' }
    if (gameType !== 'all') ongoingFilter.gameType = gameType

    const [matches, ongoingRooms, leaderboard, cheatingTickets] = await Promise.all([
      GameMatch.find(matchFilter)
        .sort({ completedAt: -1 })
        .limit(30)
        .select('roomCode matchNumber gameType mode outcome winnerId winnerName durationSeconds moveCount startedAt completedAt participants')
        .lean(),
      GameRoom.find(ongoingFilter)
        .sort({ startedAt: -1 })
        .limit(20)
        .select('roomCode name gameType mode players startedAt')
        .lean(),
      PlayerStats.find(statsFilter)
        .sort({ wins: -1, totalMatches: -1 })
        .limit(30)
        .lean(),
      SupportTicket.find({
        module: 'playflow',
        category: { $in: ['cheating_report', 'leaderboard_dispute', 'match_issues'] },
      })
        .sort({ createdAt: -1 })
        .limit(20)
        .select('subject category status priority targetType targetId targetLabel userName lifeFlowId createdAt')
        .lean(),
    ])

    void writeAuditLog({
      actor: admin,
      action: 'playflow_match_inspected',
      module: 'playflow',
      result: 'success',
      metadata: { gameType, matchCount: matches.length },
    })

    return apiSuccess({
      matches: matches.map((m) => ({
        ...m,
        _id: String(m._id),
        startedAt: m.startedAt.toISOString(),
        completedAt: m.completedAt.toISOString(),
      })),
      ongoingRooms: ongoingRooms.map((r) => ({
        ...r,
        _id: String(r._id),
        startedAt: r.startedAt ? r.startedAt.toISOString() : null,
      })),
      leaderboard: leaderboard.map((s) => ({
        ...s,
        _id: String(s._id),
        userId: String(s.userId),
      })),
      cheatingTickets: cheatingTickets.map((t) => ({
        ...t,
        _id: String(t._id),
        createdAt: t.createdAt.toISOString(),
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

/**
 * POST /api/admin/playflow/matches — Authorized, auditable leaderboard adjustment.
 * Never alters original GameMatch records. Preserves previous & new state in AuditLog & ModerationRecord.
 */
export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requirePermission('playflow', 'edit')
    const body = await req.json().catch(() => null)
    const parsed = adjustLeaderboardSchema.safeParse(body)
    if (!parsed.success) {
      return badRequest(parsed.error.issues[0]?.message ?? 'Invalid leaderboard adjustment payload')
    }

    const { playerStatsId, winsDelta, lossesDelta, blitzRating, rapidRating, bulletRating, reason, ticketId } = parsed.data
    if (!mongoose.Types.ObjectId.isValid(playerStatsId)) {
      return notFound('Player stats record not found')
    }

    await connectDB()
    const stats = await PlayerStats.findById(playerStatsId)
    if (!stats) return notFound('Player stats record not found')

    const prevState = {
      wins: stats.wins,
      losses: stats.losses,
      ratings: stats.ratings ? { ...stats.ratings } : null,
    }

    stats.wins = Math.max(0, stats.wins + winsDelta)
    stats.losses = Math.max(0, stats.losses + lossesDelta)
    if (stats.ratings) {
      if (typeof blitzRating === 'number') stats.ratings.blitz = blitzRating
      if (typeof rapidRating === 'number') stats.ratings.rapid = rapidRating
      if (typeof bulletRating === 'number') stats.ratings.bullet = bulletRating
    }
    await stats.save()

    const newState = {
      wins: stats.wins,
      losses: stats.losses,
      ratings: stats.ratings ? { ...stats.ratings } : null,
    }

    await ModerationRecord.create({
      userId: stats.userId,
      lifeFlowId: stats.publicId || String(stats.userId),
      userName: stats.userName,
      module: 'playflow',
      actionType: 'leaderboard_adjustment',
      targetType: 'leaderboard',
      targetId: playerStatsId,
      gameType: stats.gameType,
      reason,
      previousState: prevState,
      newState,
      isActive: false,
      ticketId: ticketId && mongoose.Types.ObjectId.isValid(ticketId) ? new mongoose.Types.ObjectId(ticketId) : null,
      actorId: admin.adminId,
      actorName: admin.name,
      actorRole: admin.role,
    })

    await writeAuditLog({
      actor: admin,
      action: 'playflow_leaderboard_adjusted',
      module: 'playflow',
      result: 'success',
      target: { type: 'leaderboard', id: playerStatsId },
      metadata: {
        userId: String(stats.userId),
        gameType: stats.gameType,
        previousState: prevState,
        newState,
        reason,
        ticketId,
      },
    })

    void createNotificationForUser({
      userId: String(stats.userId),
      title: 'Leaderboard Standing Updated',
      message: `Your ${stats.gameType} leaderboard record was adjusted by moderation: ${reason}`,
      type: 'security',
      priority: 'normal',
      relatedEntityId: playerStatsId,
    })

    return apiSuccess({ ok: true, previousState: prevState, newState })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
