import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import PlayerStats from '@/models/playflow/PlayerStats'
import GameMatch from '@/models/playflow/GameMatch'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'

export const dynamic = 'force-dynamic'

export interface LeaderboardRow {
  rank: number
  userId: string
  userName: string
  publicId: string
  avatar: string
  wins: number
  losses: number
  draws?: number
  rating?: number
  totalMatches: number
  winPercentage: number
  currentStreak: number
  bestStreak: number
  isMe: boolean
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth()
    await connectDB()

    const { searchParams } = new URL(request.url)
    const scope = searchParams.get('scope') === 'friends' ? 'friends' : 'global'
    const period = searchParams.get('period') === 'weekly' ? 'weekly' : 'all'
    const rawGameType = searchParams.get('gameType')
    const gameType:
      | 'ludo'
      | 'chess'
      | 'tictactoe'
      | 'property_tycoon'
      | 'snakes_ladders'
      | 'blackjack' =
      rawGameType === 'chess' ||
      rawGameType === 'tictactoe' ||
      rawGameType === 'property_tycoon' ||
      rawGameType === 'snakes_ladders' ||
      rawGameType === 'blackjack'
        ? rawGameType
        : 'ludo'
    const rawCat = searchParams.get('category')
    const category: 'bullet' | 'blitz' | 'rapid' =
      rawCat === 'bullet' || rawCat === 'rapid' ? rawCat : 'blitz'
    const limit = Math.min(100, Math.max(1, Number.parseInt(searchParams.get('limit') || '50', 10) || 50))

    let friendUserIds: Set<string> | null = null
    if (scope === 'friends') {
      friendUserIds = new Set<string>([auth.userId])
      if (mongoose.Types.ObjectId.isValid(auth.userId)) {
        const userObjId = new mongoose.Types.ObjectId(auth.userId)
        const friendships = await EntertainmentFriend.find({
          status: 'accepted',
          $or: [{ requesterId: userObjId }, { recipientId: userObjId }],
        })
          .select('requesterId recipientId')
          .lean()
        for (const f of friendships) {
          friendUserIds.add(String(f.requesterId))
          friendUserIds.add(String(f.recipientId))
        }
      }
    }

    if (period === 'all') {
      const query: Record<string, unknown> & {
        gameType:
          | 'ludo'
          | 'chess'
          | 'tictactoe'
          | 'property_tycoon'
          | 'snakes_ladders'
          | 'blackjack'
      } = {
        gameType,
        totalMatches: { $gt: 0 },
      }
      if (friendUserIds) {
        query.userId = { $in: Array.from(friendUserIds) }
      }

      const sortSpec: Record<string, 1 | -1> =
        gameType === 'chess'
          ? { [`ratings.${category}`]: -1, wins: -1, totalMatches: 1 }
          : { wins: -1, bestStreak: -1, totalMatches: 1, updatedAt: 1 }

      const docs = await PlayerStats.find(query)
        .sort(sortSpec)
        .limit(limit)
        .lean()

      const entries: LeaderboardRow[] = docs.map((s, idx) => {
        const total = s.totalMatches || 0
        const wins = s.wins || 0
        const draws = s.draws || 0
        const losses = s.losses ?? Math.max(0, total - wins - draws)
        return {
          rank: idx + 1,
          userId: String(s.userId),
          userName: s.userName,
          publicId: s.publicId || '',
          avatar: s.avatar || '',
          wins,
          losses,
          draws,
          rating: gameType === 'chess' ? (s.ratings?.[category] ?? 1200) : undefined,
          totalMatches: total,
          winPercentage: total > 0 ? Math.round((wins / total) * 100) : 0,
          currentStreak: s.currentStreak || 0,
          bestStreak: s.bestStreak || 0,
          isMe: String(s.userId) === auth.userId,
        }
      })

      let myEntry = entries.find((e) => e.isMe) || null
      if (!myEntry) {
        const myStats = await PlayerStats.findOne({ userId: auth.userId, gameType }).lean()
        if (myStats && myStats.totalMatches > 0) {
          const higherCount = await PlayerStats.countDocuments({
            ...query,
            $or: [
              { wins: { $gt: myStats.wins } },
              { wins: myStats.wins, bestStreak: { $gt: myStats.bestStreak } },
            ],
          })
          const total = myStats.totalMatches || 0
          const wins = myStats.wins || 0
          myEntry = {
            rank: higherCount + 1,
            userId: String(myStats.userId),
            userName: myStats.userName,
            publicId: myStats.publicId || '',
            avatar: myStats.avatar || '',
            wins,
            losses: myStats.losses ?? Math.max(0, total - wins),
            totalMatches: total,
            winPercentage: total > 0 ? Math.round((wins / total) * 100) : 0,
            currentStreak: myStats.currentStreak || 0,
            bestStreak: myStats.bestStreak || 0,
            isMe: true,
          }
        }
      }

      return NextResponse.json({
        scope,
        period,
        gameType,
        entries,
        myEntry,
      })
    }

    // Weekly leaderboard: aggregate completed matches in the last 7 days
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)
    const weeklyMatches = await GameMatch.find({
      gameType,
      completedAt: { $gte: sevenDaysAgo },
      outcome: { $nin: ['ended_by_host', 'aborted'] },
    })
      .select('participants winnerId')
      .lean()

    const agg = new Map<
      string,
      { userId: string; userName: string; avatar: string; wins: number; losses: number; totalMatches: number }
    >()

    for (const match of weeklyMatches) {
      const participants = Array.isArray(match.participants) ? match.participants : []
      for (const p of participants) {
        const uid = String(p.userId || '')
        if (!uid || p.isAi || uid.startsWith('ai-')) continue
        if (friendUserIds && !friendUserIds.has(uid)) continue

        const existing = agg.get(uid) || {
          userId: uid,
          userName: p.name || 'Player',
          avatar: p.avatar || '',
          wins: 0,
          losses: 0,
          totalMatches: 0,
        }
        existing.totalMatches += 1
        if (String(match.winnerId || '') === uid) {
          existing.wins += 1
        } else {
          existing.losses += 1
        }
        if (p.name) existing.userName = p.name
        if (p.avatar) existing.avatar = p.avatar
        agg.set(uid, existing)
      }
    }

    const sortedAll = Array.from(agg.values()).sort((a, b) => {
      if (b.wins !== a.wins) return b.wins - a.wins
      const aPct = a.totalMatches > 0 ? a.wins / a.totalMatches : 0
      const bPct = b.totalMatches > 0 ? b.wins / b.totalMatches : 0
      if (bPct !== aPct) return bPct - aPct
      return a.totalMatches - b.totalMatches
    })

    const topIds = sortedAll.slice(0, limit).map((e) => e.userId)
    if (agg.has(auth.userId) && !topIds.includes(auth.userId)) {
      topIds.push(auth.userId)
    }

    const statsDocs = topIds.length
      ? await PlayerStats.find({ userId: { $in: topIds }, gameType })
          .select('userId publicId currentStreak bestStreak')
          .lean()
      : []
    const statsByUid = new Map(statsDocs.map((s) => [String(s.userId), s]))

    const rankedAll: LeaderboardRow[] = sortedAll.map((item, idx) => {
      const st = statsByUid.get(item.userId)
      return {
        rank: idx + 1,
        userId: item.userId,
        userName: item.userName,
        publicId: st?.publicId || '',
        avatar: item.avatar,
        wins: item.wins,
        losses: item.losses,
        totalMatches: item.totalMatches,
        winPercentage: item.totalMatches > 0 ? Math.round((item.wins / item.totalMatches) * 100) : 0,
        currentStreak: st?.currentStreak || 0,
        bestStreak: st?.bestStreak || 0,
        isMe: item.userId === auth.userId,
      }
    })

    return NextResponse.json({
      scope,
      period,
      gameType,
      entries: rankedAll.slice(0, limit),
      myEntry: rankedAll.find((e) => e.isMe) || null,
    })
  } catch (error) {
    console.error('PlayFlow Leaderboard GET error:', error)
    return handleApiAuthError(error)
  }
}
