import mongoose from 'mongoose'
import GameMatch from '@/models/playflow/GameMatch'
import PlayerStats from '@/models/playflow/PlayerStats'
import GameInvitation from '@/models/playflow/GameInvitation'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'
import type { IGameRoom, IGameRoomPlayer } from '@/models/playflow/GameRoom'
import type { LudoColor, LudoGameState } from '@/lib/playflow/ludoEngine'
import {
  computeEloUpdate,
  getTimeControlConfig,
  type ChessGameState,
  type ChessRatingCategory,
} from '@/lib/playflow/chessEngine'
import type { XoGameState } from '@/lib/playflow/tictactoeEngine'
import type { TycoonGameState } from '@/lib/playflow/propertyTycoonEngine'

export function isGameRoomHost(room: Pick<IGameRoom, 'hostId'>, userId: string): boolean {
  return String(room.hostId) === userId
}

export function deduplicateGamePlayers(players: IGameRoomPlayer[]): IGameRoomPlayer[] {
  const map = new Map<string, IGameRoomPlayer>()
  for (const raw of players) {
    const p =
      typeof (raw as unknown as { toObject?: () => IGameRoomPlayer }).toObject === 'function'
        ? (raw as unknown as { toObject: () => IGameRoomPlayer }).toObject()
        : raw
    if (!p?.userId) continue
    const uid = String(p.userId).trim()
    if (!uid) continue
    const existing = map.get(uid)
    if (!existing || new Date(p.lastSeenAt || 0).getTime() >= new Date(existing.lastSeenAt || 0).getTime()) {
      map.set(uid, {
        ...p,
        userId: uid,
        membershipId: p.membershipId || existing?.membershipId || `${uid}-${p.color}`,
      })
    }
  }
  return Array.from(map.values())
}

export async function canAccessGameRoom(
  room: Pick<IGameRoom, '_id' | 'hostId' | 'privacy' | 'mode' | 'players'>,
  userId: string,
): Promise<boolean> {
  if (String(room.hostId) === userId) return true
  if (room.privacy === 'public' || room.mode === 'quick_match') return true
  if ((room.players ?? []).some((p) => p.userId === userId)) return true

  const userObjId = new mongoose.Types.ObjectId(userId)
  const invited = await GameInvitation.exists({
    roomId: room._id,
    inviteeId: userObjId,
    status: { $in: ['pending', 'accepted'] },
  })
  if (invited) return true

  if (room.privacy === 'friends') {
    const friendship = await EntertainmentFriend.exists({
      status: 'accepted',
      $or: [
        { requesterId: room.hostId, recipientId: userObjId },
        { requesterId: userObjId, recipientId: room.hostId },
      ],
    })
    return Boolean(friendship)
  }

  return false
}

export function serializeGameRoom(room: IGameRoom | Record<string, unknown>) {
  const plain =
    typeof (room as { toObject?: () => Record<string, unknown> }).toObject === 'function'
      ? (room as { toObject: () => Record<string, unknown> }).toObject()
      : (room as Record<string, unknown>)
  const r = plain as unknown as IGameRoom & { _id: unknown }
  return {
    ...r,
    _id: String(r._id),
    hostId: String(r.hostId),
    players: deduplicateGamePlayers(r.players ?? []),
  }
}

function computeAchievements(stats: {
  totalMatches: number
  wins: number
  bestStreak: number
  friendsGames: number
}): string[] {
  const badges: string[] = []
  if (stats.totalMatches >= 1) badges.push('First Roll')
  if (stats.wins >= 1) badges.push('First Victory')
  if (stats.wins >= 5) badges.push('Ludo Strategist')
  if (stats.wins >= 15) badges.push('Ludo Champion')
  if (stats.bestStreak >= 3) badges.push('Hot Streak (3+)')
  if (stats.friendsGames >= 3) badges.push('Party Host')
  return badges
}

export async function recordCompletedMatch(room: IGameRoom): Promise<string | null> {
  if (room.gameType === 'chess') {
    return recordCompletedChessMatch(room)
  }
  if (room.gameType === 'tictactoe') {
    return recordCompletedXoMatch(room)
  }
  if (room.gameType === 'property_tycoon') {
    return recordCompletedTycoonMatch(room)
  }
  const ludoState = room.gameState as LudoGameState
  if (room.recordedMatchId) return room.recordedMatchId
  if (ludoState?.phase !== 'finished' || !ludoState?.winner) return null

  const completedAt = room.completedAt ?? new Date()
  const startedAt = room.startedAt ?? room.createdAt ?? completedAt
  const durationSeconds = Math.max(
    1,
    Math.round((completedAt.getTime() - startedAt.getTime()) / 1000),
  )

  const rankings: LudoColor[] =
    ludoState.rankings.length > 0
      ? ludoState.rankings
      : [ludoState.winner]

  const players = deduplicateGamePlayers(room.players ?? [])
  const winnerPlayer = players.find((p) => p.color === ludoState.winner)

  const participants = players.map((p) => {
    const rankIdx = rankings.indexOf(p.color)
    return {
      userId: p.userId,
      name: p.name,
      avatar: p.avatar ?? null,
      color: p.color,
      isAi: Boolean(p.isAi),
      rank: rankIdx >= 0 ? rankIdx + 1 : rankings.length + 1,
    }
  })

  try {
    const created = await GameMatch.create({
      roomId: room._id,
      roomCode: room.roomCode,
      matchNumber: room.matchNumber || 1,
      gameType: room.gameType,
      mode: room.mode,
      participants,
      winnerId: winnerPlayer && !winnerPlayer.isAi ? winnerPlayer.userId : null,
      winnerName: winnerPlayer?.name || ludoState.winner.toUpperCase(),
      winnerColor: ludoState.winner,
      rankings,
      durationSeconds,
      startedAt,
      completedAt,
    })

    const matchIdStr = String(created._id)
    room.recordedMatchId = matchIdStr
    room.completedAt = completedAt
    await room.save()

    // Update PlayerStats for all human players
    for (const p of players) {
      if (p.isAi || !mongoose.Types.ObjectId.isValid(p.userId)) continue
      const isWinner = p.color === ludoState.winner
      const userObjId = new mongoose.Types.ObjectId(p.userId)
      const existing = await PlayerStats.findOne({
        userId: userObjId,
        gameType: room.gameType,
      })

      if (!existing) {
        const totalMatches = 1
        const wins = isWinner ? 1 : 0
        const losses = isWinner ? 0 : 1
        const friendsGames = room.mode === 'friends' ? 1 : 0
        const currentStreak = isWinner ? 1 : 0
        const bestStreak = isWinner ? 1 : 0
        await PlayerStats.create({
          userId: userObjId,
          userName: p.name,
          publicId: p.publicId ?? '',
          avatar: p.avatar ?? null,
          gameType: room.gameType,
          totalMatches,
          wins,
          losses,
          friendsGames,
          currentStreak,
          bestStreak,
          achievements: computeAchievements({
            totalMatches,
            wins,
            bestStreak,
            friendsGames,
          }),
          lastPlayedAt: completedAt,
        })
      } else {
        existing.userName = p.name
        if (p.publicId) existing.publicId = p.publicId
        existing.avatar = p.avatar ?? existing.avatar
        existing.totalMatches += 1
        if (isWinner) {
          existing.wins += 1
          existing.currentStreak += 1
          existing.bestStreak = Math.max(existing.bestStreak, existing.currentStreak)
        } else {
          existing.losses += 1
          existing.currentStreak = 0
        }
        if (room.mode === 'friends') existing.friendsGames += 1
        existing.achievements = computeAchievements({
          totalMatches: existing.totalMatches,
          wins: existing.wins,
          bestStreak: existing.bestStreak,
          friendsGames: existing.friendsGames,
        })
        existing.lastPlayedAt = completedAt
        await existing.save()
      }
    }

    return matchIdStr
  } catch (err) {
    // Handle duplicate key gracefully if two requests raced to record match completion
    const existingMatch = await GameMatch.findOne({
      roomId: room._id,
      matchNumber: room.matchNumber || 1,
    }).lean()
    if (existingMatch) {
      return String(existingMatch._id)
    }
    throw err
  }
}

export async function recordAbortedMatch(
  room: IGameRoom,
  params: {
    endedBy: string
    endedByName: string
    reason: 'ended_by_host' | 'aborted'
  },
): Promise<string | null> {
  if (room.recordedMatchId) return room.recordedMatchId

  const completedAt = room.completedAt ?? room.endedAt ?? new Date()
  const startedAt = room.startedAt ?? room.createdAt ?? completedAt
  const durationSeconds = Math.max(
    1,
    Math.round((completedAt.getTime() - startedAt.getTime()) / 1000),
  )

  const players = deduplicateGamePlayers(room.players ?? [])
  const participants = players.map((p, idx) => ({
    userId: p.userId,
    name: p.name,
    avatar: p.avatar ?? null,
    color: p.color,
    isAi: Boolean(p.isAi),
    rank: idx + 1,
  }))

  try {
    const created = await GameMatch.create({
      roomId: room._id,
      roomCode: room.roomCode,
      matchNumber: room.matchNumber || 1,
      gameType: room.gameType,
      mode: room.mode,
      outcome: params.reason,
      terminationReason: params.reason,
      endedBy: params.endedBy,
      endedByName: params.endedByName,
      terminatedAt: completedAt,
      participants,
      winnerId: null,
      winnerName: '',
      winnerColor: null,
      rankings: [],
      durationSeconds,
      startedAt,
      completedAt,
    })

    const matchIdStr = String(created._id)
    room.recordedMatchId = matchIdStr
    room.completedAt = completedAt
    await room.save()
    return matchIdStr
  } catch (err) {
    const existingMatch = await GameMatch.findOne({
      roomId: room._id,
      matchNumber: room.matchNumber || 1,
    }).lean()
    if (existingMatch) {
      return String(existingMatch._id)
    }
    throw err
  }
}

export async function recordCompletedChessMatch(room: IGameRoom): Promise<string | null> {
  if (room.recordedMatchId) return room.recordedMatchId
  const chessState = room.gameState as ChessGameState
  if (chessState?.phase !== 'finished') return null
  if (!chessState.isDraw && !chessState.winnerSide) return null

  const completedAt = room.completedAt ?? new Date()
  const startedAt = room.startedAt ?? room.createdAt ?? completedAt
  const durationSeconds = Math.max(
    1,
    Math.round((completedAt.getTime() - startedAt.getTime()) / 1000),
  )

  const tc = getTimeControlConfig(chessState.timeControl || room.timeControl || 'blitz_5')
  const category: ChessRatingCategory = tc.category
  const players = deduplicateGamePlayers(room.players ?? [])
  const winnerPlayer = chessState.winnerSide
    ? players.find((p) => (p.chessSide ?? (p.color === 'red' ? 'w' : 'b')) === chessState.winnerSide)
    : null

  const participants = players.map((p) => {
    const side = p.chessSide ?? (p.color === 'red' ? 'w' : 'b')
    const rank = chessState.isDraw ? 1 : side === chessState.winnerSide ? 1 : 2
    return {
      userId: p.userId,
      name: p.name,
      avatar: p.avatar ?? null,
      color: p.color,
      chessSide: side,
      isAi: Boolean(p.isAi),
      rank,
    }
  })

  // Compute Elo updates for human-vs-human rated matches
  const humanPlayers = players.filter((p) => !p.isAi && mongoose.Types.ObjectId.isValid(p.userId))
  const isRated = room.mode !== 'solo' && humanPlayers.length === 2
  const ratingChanges: Record<string, { before: number; after: number; delta: number }> = {}

  const statsMap = new Map<string, Awaited<ReturnType<typeof PlayerStats.findOne>>>()
  for (const p of humanPlayers) {
    const st = await PlayerStats.findOne({
      userId: new mongoose.Types.ObjectId(p.userId),
      gameType: 'chess',
    })
    statsMap.set(p.userId, st)
  }

  if (isRated) {
    const [pA, pB] = humanPlayers
    const stA = statsMap.get(pA.userId)
    const stB = statsMap.get(pB.userId)
    const rA = stA?.ratings?.[category] ?? 1200
    const rB = stB?.ratings?.[category] ?? 1200
    const sideA = pA.chessSide ?? (pA.color === 'red' ? 'w' : 'b')
    const scoreA: 0 | 0.5 | 1 = chessState.isDraw
      ? 0.5
      : sideA === chessState.winnerSide
        ? 1
        : 0
    const elo = computeEloUpdate(rA, rB, scoreA)
    ratingChanges[pA.userId] = { before: rA, after: elo.newA, delta: elo.deltaA }
    ratingChanges[pB.userId] = { before: rB, after: elo.newB, delta: elo.deltaB }
  }

  try {
    const created = await GameMatch.create({
      roomId: room._id,
      roomCode: room.roomCode,
      matchNumber: room.matchNumber || 1,
      gameType: 'chess',
      mode: room.mode,
      outcome: 'completed',
      timeControl: tc.key,
      ratingCategory: category,
      resultReason: chessState.resultReason || (chessState.isDraw ? 'draw_agreement' : 'checkmate'),
      isDraw: Boolean(chessState.isDraw),
      moveCount: chessState.moves?.length ?? 0,
      moves: chessState.moves ?? [],
      ratingChanges,
      participants,
      winnerId: !chessState.isDraw && winnerPlayer && !winnerPlayer.isAi ? winnerPlayer.userId : null,
      winnerName: chessState.isDraw ? 'Draw' : winnerPlayer?.name || (chessState.winnerSide === 'w' ? 'White' : 'Black'),
      winnerColor: winnerPlayer?.color ?? null,
      rankings: [],
      durationSeconds,
      startedAt,
      completedAt,
    })

    const matchIdStr = String(created._id)
    room.recordedMatchId = matchIdStr
    room.completedAt = completedAt
    await room.save()

    for (const p of humanPlayers) {
      const side = p.chessSide ?? (p.color === 'red' ? 'w' : 'b')
      const isWinner = !chessState.isDraw && side === chessState.winnerSide
      const isDraw = Boolean(chessState.isDraw)
      const userObjId = new mongoose.Types.ObjectId(p.userId)
      const existing = statsMap.get(p.userId)
      const rc = ratingChanges[p.userId]

      if (!existing) {
        const ratings = { bullet: 1200, blitz: 1200, rapid: 1200 }
        const highestRatings = { bullet: 1200, blitz: 1200, rapid: 1200 }
        const ratingStats = {
          bullet: { games: 0, wins: 0, losses: 0, draws: 0 },
          blitz: { games: 0, wins: 0, losses: 0, draws: 0 },
          rapid: { games: 0, wins: 0, losses: 0, draws: 0 },
        }
        if (rc) {
          ratings[category] = rc.after
          highestRatings[category] = Math.max(1200, rc.after)
        }
        ratingStats[category] = {
          games: 1,
          wins: isWinner ? 1 : 0,
          losses: !isWinner && !isDraw ? 1 : 0,
          draws: isDraw ? 1 : 0,
        }
        await PlayerStats.create({
          userId: userObjId,
          userName: p.name,
          publicId: p.publicId ?? '',
          avatar: p.avatar ?? null,
          gameType: 'chess',
          totalMatches: 1,
          wins: isWinner ? 1 : 0,
          losses: !isWinner && !isDraw ? 1 : 0,
          draws: isDraw ? 1 : 0,
          friendsGames: room.mode === 'friends' ? 1 : 0,
          currentStreak: isWinner ? 1 : 0,
          bestStreak: isWinner ? 1 : 0,
          ratings,
          highestRatings,
          ratingStats,
          achievements: isWinner ? ['First Checkmate'] : ['First Chess Match'],
          lastPlayedAt: completedAt,
        })
      } else {
        existing.userName = p.name
        if (p.publicId) existing.publicId = p.publicId
        existing.avatar = p.avatar ?? existing.avatar
        existing.totalMatches += 1
        if (isWinner) {
          existing.wins += 1
          existing.currentStreak += 1
          existing.bestStreak = Math.max(existing.bestStreak, existing.currentStreak)
        } else if (isDraw) {
          existing.draws = (existing.draws || 0) + 1
          existing.currentStreak = 0
        } else {
          existing.losses += 1
          existing.currentStreak = 0
        }
        if (room.mode === 'friends') existing.friendsGames += 1

        if (!existing.ratings) existing.ratings = { bullet: 1200, blitz: 1200, rapid: 1200 }
        if (!existing.highestRatings) existing.highestRatings = { bullet: 1200, blitz: 1200, rapid: 1200 }
        if (!existing.ratingStats) {
          existing.ratingStats = {
            bullet: { games: 0, wins: 0, losses: 0, draws: 0 },
            blitz: { games: 0, wins: 0, losses: 0, draws: 0 },
            rapid: { games: 0, wins: 0, losses: 0, draws: 0 },
          }
        }
        if (rc) {
          existing.ratings[category] = rc.after
          existing.highestRatings[category] = Math.max(existing.highestRatings[category] || 1200, rc.after)
        }
        existing.ratingStats[category].games += 1
        if (isWinner) existing.ratingStats[category].wins += 1
        else if (isDraw) existing.ratingStats[category].draws += 1
        else existing.ratingStats[category].losses += 1
        existing.lastPlayedAt = completedAt
        await existing.save()
      }
    }

    return matchIdStr
  } catch (err) {
    const existingMatch = await GameMatch.findOne({
      roomId: room._id,
      matchNumber: room.matchNumber || 1,
    }).lean()
    if (existingMatch) {
      return String(existingMatch._id)
    }
    throw err
  }
}

export async function recordCompletedXoMatch(room: IGameRoom): Promise<string | null> {
  if (room.recordedMatchId) return room.recordedMatchId
  const xoState = room.gameState as XoGameState
  if (xoState?.phase !== 'finished') return null
  if (!xoState.isDraw && !xoState.winnerMark) return null

  const completedAt = room.completedAt ?? new Date()
  const startedAt = room.startedAt ?? room.createdAt ?? completedAt
  const durationSeconds = Math.max(
    1,
    Math.round((completedAt.getTime() - startedAt.getTime()) / 1000),
  )

  const players = deduplicateGamePlayers(room.players ?? [])
  const winnerPlayer = xoState.winnerMark
    ? players.find((p) => (p.xoMark ?? (p.color === 'red' ? 'X' : 'O')) === xoState.winnerMark)
    : null

  const participants = players.map((p) => {
    const mark = p.xoMark ?? (p.color === 'red' ? 'X' : 'O')
    const rank = xoState.isDraw ? 1 : mark === xoState.winnerMark ? 1 : 2
    return {
      userId: p.userId,
      name: p.name,
      avatar: p.avatar ?? null,
      color: p.color,
      xoMark: mark,
      isAi: Boolean(p.isAi),
      rank,
    }
  })

  const aiPlayer = players.find((p) => p.isAi)
  const bucket: 'easy' | 'medium' | 'hard' | 'multiplayer' =
    room.mode === 'solo' ? (aiPlayer?.aiDifficulty ?? 'medium') : 'multiplayer'

  try {
    const created = await GameMatch.create({
      roomId: room._id,
      roomCode: room.roomCode,
      matchNumber: room.matchNumber || 1,
      gameType: 'tictactoe',
      mode: room.mode,
      outcome: 'completed',
      isDraw: Boolean(xoState.isDraw),
      moveCount: xoState.moveCount ?? 0,
      participants,
      winnerId: !xoState.isDraw && winnerPlayer && !winnerPlayer.isAi ? winnerPlayer.userId : null,
      winnerName: xoState.isDraw ? 'Draw' : winnerPlayer?.name || `Player ${xoState.winnerMark}`,
      winnerColor: winnerPlayer?.color ?? null,
      rankings: [],
      durationSeconds,
      startedAt,
      completedAt,
    })

    const matchIdStr = String(created._id)
    room.recordedMatchId = matchIdStr
    room.completedAt = completedAt
    await room.save()

    for (const p of players) {
      if (p.isAi || !mongoose.Types.ObjectId.isValid(p.userId)) continue
      const mark = p.xoMark ?? (p.color === 'red' ? 'X' : 'O')
      const isWinner = !xoState.isDraw && mark === xoState.winnerMark
      const isDraw = Boolean(xoState.isDraw)
      const userObjId = new mongoose.Types.ObjectId(p.userId)
      const existing = await PlayerStats.findOne({
        userId: userObjId,
        gameType: 'tictactoe',
      })

      if (!existing) {
        const xoBreakdown = {
          easy: { games: 0, wins: 0, losses: 0, draws: 0 },
          medium: { games: 0, wins: 0, losses: 0, draws: 0 },
          hard: { games: 0, wins: 0, losses: 0, draws: 0 },
          multiplayer: { games: 0, wins: 0, losses: 0, draws: 0 },
        }
        xoBreakdown[bucket] = {
          games: 1,
          wins: isWinner ? 1 : 0,
          losses: !isWinner && !isDraw ? 1 : 0,
          draws: isDraw ? 1 : 0,
        }
        await PlayerStats.create({
          userId: userObjId,
          userName: p.name,
          publicId: p.publicId ?? '',
          avatar: p.avatar ?? null,
          gameType: 'tictactoe',
          totalMatches: 1,
          wins: isWinner ? 1 : 0,
          losses: !isWinner && !isDraw ? 1 : 0,
          draws: isDraw ? 1 : 0,
          friendsGames: room.mode === 'friends' ? 1 : 0,
          currentStreak: isWinner ? 1 : 0,
          bestStreak: isWinner ? 1 : 0,
          xoBreakdown,
          achievements: isWinner ? ['First X & O Win'] : ['First X & O Match'],
          lastPlayedAt: completedAt,
        })
      } else {
        existing.userName = p.name
        if (p.publicId) existing.publicId = p.publicId
        existing.avatar = p.avatar ?? existing.avatar
        existing.totalMatches += 1
        if (isWinner) {
          existing.wins += 1
          existing.currentStreak += 1
          existing.bestStreak = Math.max(existing.bestStreak, existing.currentStreak)
        } else if (isDraw) {
          existing.draws = (existing.draws || 0) + 1
          existing.currentStreak = 0
        } else {
          existing.losses += 1
          existing.currentStreak = 0
        }
        if (room.mode === 'friends') existing.friendsGames += 1
        if (!existing.xoBreakdown) {
          existing.xoBreakdown = {
            easy: { games: 0, wins: 0, losses: 0, draws: 0 },
            medium: { games: 0, wins: 0, losses: 0, draws: 0 },
            hard: { games: 0, wins: 0, losses: 0, draws: 0 },
            multiplayer: { games: 0, wins: 0, losses: 0, draws: 0 },
          }
        }
        existing.xoBreakdown[bucket].games += 1
        if (isWinner) existing.xoBreakdown[bucket].wins += 1
        else if (isDraw) existing.xoBreakdown[bucket].draws += 1
        else existing.xoBreakdown[bucket].losses += 1
        existing.lastPlayedAt = completedAt
        await existing.save()
      }
    }

    return matchIdStr
  } catch (err) {
    const existingMatch = await GameMatch.findOne({
      roomId: room._id,
      matchNumber: room.matchNumber || 1,
    }).lean()
    if (existingMatch) {
      return String(existingMatch._id)
    }
    throw err
  }
}

export async function recordCompletedTycoonMatch(room: IGameRoom): Promise<string | null> {
  if (room.recordedMatchId) return room.recordedMatchId
  const tycoonState = room.gameState as TycoonGameState
  if (tycoonState?.phase !== 'finished' || !tycoonState.winnerId) return null

  const completedAt = room.completedAt ?? new Date()
  const startedAt = room.startedAt ?? room.createdAt ?? completedAt
  const durationSeconds = Math.max(
    1,
    Math.round((completedAt.getTime() - startedAt.getTime()) / 1000),
  )

  const players = deduplicateGamePlayers(room.players ?? [])
  const rankings = [
    tycoonState.winnerId,
    ...[...(tycoonState.eliminatedOrder ?? [])].reverse(),
  ]
  const winnerPlayer = players.find((p) => p.userId === tycoonState.winnerId) ?? null
  const participants = players.map((p) => {
    const rankIdx = rankings.indexOf(p.userId)
    return {
      userId: p.userId,
      name: p.name,
      avatar: p.avatar ?? null,
      color: p.color,
      isAi: Boolean(p.isAi),
      rank: rankIdx >= 0 ? rankIdx + 1 : players.length,
    }
  })

  const aiPlayer = players.find((p) => p.isAi)
  const bucket: 'easy' | 'medium' | 'hard' | 'multiplayer' =
    room.mode === 'solo' ? (aiPlayer?.aiDifficulty ?? 'medium') : 'multiplayer'

  try {
    const created = await GameMatch.create({
      roomId: room._id,
      roomCode: room.roomCode,
      matchNumber: room.matchNumber || 1,
      gameType: 'property_tycoon',
      mode: room.mode,
      outcome: 'completed',
      isDraw: false,
      moveCount: tycoonState.moveCount ?? 0,
      participants,
      winnerId: winnerPlayer && !winnerPlayer.isAi ? winnerPlayer.userId : null,
      winnerName: winnerPlayer?.name || 'Tycoon Winner',
      winnerColor: winnerPlayer?.color ?? null,
      rankings: [],
      durationSeconds,
      startedAt,
      completedAt,
    })

    const matchIdStr = String(created._id)
    room.recordedMatchId = matchIdStr
    room.completedAt = completedAt
    await room.save()

    for (const p of players) {
      if (p.isAi || !mongoose.Types.ObjectId.isValid(p.userId)) continue
      const isWinner = p.userId === tycoonState.winnerId
      const userObjId = new mongoose.Types.ObjectId(p.userId)
      const existing = await PlayerStats.findOne({
        userId: userObjId,
        gameType: 'property_tycoon',
      })

      if (!existing) {
        const tycoonBreakdown = {
          easy: { games: 0, wins: 0, losses: 0 },
          medium: { games: 0, wins: 0, losses: 0 },
          hard: { games: 0, wins: 0, losses: 0 },
          multiplayer: { games: 0, wins: 0, losses: 0 },
        }
        tycoonBreakdown[bucket] = {
          games: 1,
          wins: isWinner ? 1 : 0,
          losses: isWinner ? 0 : 1,
        }
        await PlayerStats.create({
          userId: userObjId,
          userName: p.name,
          publicId: p.publicId ?? '',
          avatar: p.avatar ?? null,
          gameType: 'property_tycoon',
          totalMatches: 1,
          wins: isWinner ? 1 : 0,
          losses: isWinner ? 0 : 1,
          draws: 0,
          friendsGames: room.mode === 'friends' ? 1 : 0,
          currentStreak: isWinner ? 1 : 0,
          bestStreak: isWinner ? 1 : 0,
          tycoonBreakdown,
          achievements: isWinner ? ['First Property Tycoon Win'] : ['First Property Tycoon Match'],
          lastPlayedAt: completedAt,
        })
      } else {
        existing.userName = p.name
        if (p.publicId) existing.publicId = p.publicId
        existing.avatar = p.avatar ?? existing.avatar
        existing.totalMatches += 1
        if (isWinner) {
          existing.wins += 1
          existing.currentStreak += 1
          existing.bestStreak = Math.max(existing.bestStreak, existing.currentStreak)
        } else {
          existing.losses += 1
          existing.currentStreak = 0
        }
        if (room.mode === 'friends') existing.friendsGames += 1
        if (!existing.tycoonBreakdown) {
          existing.tycoonBreakdown = {
            easy: { games: 0, wins: 0, losses: 0 },
            medium: { games: 0, wins: 0, losses: 0 },
            hard: { games: 0, wins: 0, losses: 0 },
            multiplayer: { games: 0, wins: 0, losses: 0 },
          }
        }
        existing.tycoonBreakdown[bucket].games += 1
        if (isWinner) existing.tycoonBreakdown[bucket].wins += 1
        else existing.tycoonBreakdown[bucket].losses += 1
        existing.lastPlayedAt = completedAt
        await existing.save()
      }
    }

    return matchIdStr
  } catch (err) {
    const existingMatch = await GameMatch.findOne({
      roomId: room._id,
      matchNumber: room.matchNumber || 1,
    }).lean()
    if (existingMatch) {
      return String(existingMatch._id)
    }
    throw err
  }
}
