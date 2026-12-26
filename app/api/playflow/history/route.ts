import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import GameMatch from '@/models/playflow/GameMatch'

export const dynamic = 'force-dynamic'

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function serializeMatch(
  m: {
    _id: unknown
    roomId: unknown
    roomCode?: string
    matchNumber?: number
    gameType: string
    mode: string
    outcome?: string | null
    terminationReason?: string | null
    endedBy?: string | null
    endedByName?: string | null
    terminatedAt?: Date | string | null
    timeControl?: string | null
    ratingCategory?: string | null
    resultReason?: string | null
    isDraw?: boolean | null
    moveCount?: number | null
    moves?: unknown[]
    ratingChanges?: Record<string, { before: number; after: number; delta: number }> | null
    participants?: Array<{
      userId: string
      name: string
      avatar?: string | null
      color: string
      chessSide?: 'w' | 'b'
      isAi?: boolean
      rank?: number
    }>
    winnerId?: string | null
    winnerName?: string | null
    winnerColor?: string | null
    rankings?: Array<string | { userId?: string; name?: string; color?: string; rank?: number }>
    durationSeconds?: number
    startedAt?: Date | string
    completedAt?: Date | string
  },
  viewerUserId: string,
) {
  const participants = Array.isArray(m.participants) ? m.participants : []
  const me = participants.find((p) => String(p.userId) === viewerUserId)
  const rawRankings = Array.isArray(m.rankings) ? m.rankings : []
  const rankings = rawRankings.map((r, idx) => {
    if (typeof r === 'string') {
      const p = participants.find((part) => part.color === r)
      return {
        userId: p ? String(p.userId) : '',
        name: p ? p.name : r,
        color: r,
        rank: p?.rank ?? idx + 1,
      }
    }
    return {
      userId: String(r.userId || ''),
      name: r.name || '',
      color: r.color || '',
      rank: r.rank ?? idx + 1,
    }
  })
  const myRankRecord = rankings.find((r) => String(r.userId) === viewerUserId)

  const outcome = m.outcome || 'completed'
  const isAborted = outcome === 'ended_by_host' || outcome === 'aborted'

  return {
    id: String(m._id),
    roomId: String(m.roomId),
    roomCode: m.roomCode || '',
    matchNumber: m.matchNumber ?? 1,
    gameType: m.gameType,
    gameName:
      m.gameType === 'ludo'
        ? 'Ludo Party'
        : m.gameType === 'chess'
          ? 'Chess Arena'
          : m.gameType === 'tictactoe'
            ? 'X & O'
            : m.gameType === 'property_tycoon'
              ? 'Property Tycoon'
              : m.gameType === 'snakes_ladders'
                ? 'Snakes & Ladders'
                : m.gameType === 'blackjack'
                  ? 'Blackjack'
                  : m.gameType,
    mode: m.mode,
    outcome,
    terminationReason: m.terminationReason || null,
    endedBy: m.endedBy || null,
    endedByName: m.endedByName || null,
    terminatedAt: m.terminatedAt || null,
    timeControl: m.timeControl || null,
    ratingCategory: m.ratingCategory || null,
    resultReason: m.resultReason || null,
    isDraw: Boolean(m.isDraw),
    moveCount: m.moveCount ?? 0,
    moves: Array.isArray(m.moves) ? m.moves : [],
    myRatingChange:
      m.ratingChanges && typeof m.ratingChanges === 'object' && m.ratingChanges[viewerUserId]
        ? m.ratingChanges[viewerUserId]
        : null,
    participants: participants.map((p) => ({
      userId: String(p.userId),
      name: p.name,
      avatar: p.avatar || '',
      color: p.color,
      chessSide: p.chessSide,
      isAi: Boolean(p.isAi),
      rank: p.rank ?? 0,
    })),
    winnerId: m.winnerId || '',
    winnerName: m.winnerName || '',
    winnerColor: m.winnerColor || '',
    rankings,
    durationSeconds: m.durationSeconds ?? 0,
    startedAt: m.startedAt,
    completedAt: m.completedAt,
    didWin: !isAborted && !m.isDraw && String(m.winnerId || '') === viewerUserId,
    myColor: me?.color || '',
    mySide: me?.chessSide || null,
    myRank: isAborted ? 0 : (myRankRecord?.rank ?? me?.rank ?? 0),
  }
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth()
    await connectDB()

    const { searchParams } = new URL(request.url)
    const matchId = searchParams.get('matchId')?.trim()

    if (matchId) {
      if (!mongoose.Types.ObjectId.isValid(matchId)) {
        return NextResponse.json({ error: 'Invalid match ID' }, { status: 400 })
      }
      const match = await GameMatch.findOne({
        _id: matchId,
        'participants.userId': auth.userId,
      }).lean()

      if (!match) {
        return NextResponse.json({ error: 'Match not found' }, { status: 404 })
      }

      return NextResponse.json({
        match: serializeMatch(match, auth.userId),
      })
    }

    const filter = searchParams.get('filter') || 'all'
    const gameTypeParam = searchParams.get('gameType') || 'all'
    const q = (searchParams.get('q') || '').trim()
    const dateFrom = searchParams.get('dateFrom')?.trim()
    const dateTo = searchParams.get('dateTo')?.trim()
    const sort = searchParams.get('sort') === 'oldest' ? 'oldest' : 'newest'
    const page = Math.max(1, Number.parseInt(searchParams.get('page') || '1', 10) || 1)
    const limit = Math.min(50, Math.max(1, Number.parseInt(searchParams.get('limit') || '10', 10) || 10))

    const baseOwnership: Record<string, unknown> = { 'participants.userId': auth.userId }
    if (gameTypeParam === 'ludo' || gameTypeParam === 'chess' || gameTypeParam === 'tictactoe') {
      baseOwnership.gameType = gameTypeParam
    }
    const completedFilter = {
      ...baseOwnership,
      outcome: { $nin: ['ended_by_host', 'aborted'] as const },
    }
    const [totalMatches, wins, draws] = await Promise.all([
      GameMatch.countDocuments(completedFilter),
      GameMatch.countDocuments({ ...completedFilter, isDraw: { $ne: true }, winnerId: auth.userId }),
      GameMatch.countDocuments({ ...completedFilter, isDraw: true }),
    ])
    const losses = Math.max(0, totalMatches - wins - draws)
    const winPercentage = totalMatches > 0 ? Math.round((wins / totalMatches) * 100) : 0

    const matchQuery: Record<string, unknown> = { ...baseOwnership }

    if (filter === 'wins') {
      matchQuery.winnerId = auth.userId
      matchQuery.isDraw = { $ne: true }
      matchQuery.outcome = { $nin: ['ended_by_host', 'aborted'] }
    } else if (filter === 'losses') {
      matchQuery.winnerId = { $ne: auth.userId }
      matchQuery.isDraw = { $ne: true }
      matchQuery.outcome = { $nin: ['ended_by_host', 'aborted'] }
    } else if (filter === 'draws') {
      matchQuery.isDraw = true
      matchQuery.outcome = { $nin: ['ended_by_host', 'aborted'] }
    } else if (filter === 'bullet' || filter === 'blitz' || filter === 'rapid') {
      matchQuery.gameType = 'chess'
      matchQuery.ratingCategory = filter
    } else if (filter === 'solo') {
      matchQuery.mode = 'solo'
    } else if (filter === 'multiplayer') {
      matchQuery.mode = { $in: ['friends', 'quick_match'] }
    }

    if (q) {
      matchQuery['participants.name'] = { $regex: escapeRegex(q), $options: 'i' }
    }

    if (dateFrom || dateTo) {
      const completedRange: Record<string, Date> = {}
      if (dateFrom) {
        const start = new Date(`${dateFrom}T00:00:00.000Z`)
        if (!Number.isNaN(start.getTime())) {
          completedRange.$gte = start
        }
      }
      if (dateTo) {
        const end = new Date(`${dateTo}T23:59:59.999Z`)
        if (!Number.isNaN(end.getTime())) {
          completedRange.$lte = end
        }
      }
      if (Object.keys(completedRange).length > 0) {
        matchQuery.completedAt = completedRange
      }
    }

    const skip = (page - 1) * limit
    const sortDir = sort === 'oldest' ? 1 : -1

    const [totalFiltered, matches] = await Promise.all([
      GameMatch.countDocuments(matchQuery),
      GameMatch.find(matchQuery)
        .sort({ completedAt: sortDir, _id: sortDir })
        .skip(skip)
        .limit(limit)
        .lean(),
    ])

    return NextResponse.json({
      summary: {
        totalMatches,
        wins,
        losses,
        draws,
        winPercentage,
      },
      matches: matches.map((m) => serializeMatch(m, auth.userId)),
      pagination: {
        page,
        limit,
        total: totalFiltered,
        hasMore: skip + matches.length < totalFiltered,
      },
    })
  } catch (error) {
    console.error('PlayFlow Match History GET error:', error)
    return handleApiAuthError(error)
  }
}
