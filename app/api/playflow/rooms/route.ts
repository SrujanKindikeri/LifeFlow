import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import GameRoom from '@/models/playflow/GameRoom'
import GameConfig from '@/models/playflow/GameConfig'
import ModerationRecord from '@/models/ModerationRecord'
import GameInvitation from '@/models/playflow/GameInvitation'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'
import {
  createInitialLudoState,
  DEFAULT_LUDO_RULES,
  getActiveColorsForCount,
  type AiDifficulty,
} from '@/lib/playflow/ludoEngine'
import {
  createInitialChessState,
  type ChessSide,
  type ChessTimeControlKey,
} from '@/lib/playflow/chessEngine'
import { createInitialXoState, type XoMark } from '@/lib/playflow/tictactoeEngine'
import {
  createInitialTycoonState,
  normalizeTycoonRules,
} from '@/lib/playflow/propertyTycoonEngine'
import { createInitialSnakesLaddersState } from '@/lib/playflow/snakesLaddersEngine'
import {
  createInitialBlackjackState,
  normalizeBlackjackRules,
} from '@/lib/playflow/blackjackEngine'
import { emitPlayFlowEvent } from '@/lib/playflow/gameEvents'
import { normalizeRoomSettings, serializeGameRoom } from '@/lib/playflow/matchService'

export const dynamic = 'force-dynamic'

const createRoomSchema = z.object({
  gameType: z
    .enum(['ludo', 'chess', 'tictactoe', 'property_tycoon', 'snakes_ladders', 'blackjack'])
    .default('ludo'),
  name: z.string().trim().min(1).max(100).optional(),
  mode: z.enum(['solo', 'friends', 'quick_match']).default('friends'),
  privacy: z.enum(['private', 'friends', 'public']).default('friends'),
  maxPlayers: z.number().int().min(2).max(15).default(4),
  aiCount: z.number().int().min(1).max(7).default(3),
  aiDifficulty: z.enum(['easy', 'medium', 'hard']).default('medium'),
  timeControl: z
    .enum(['bullet_1', 'blitz_3', 'blitz_5', 'rapid_10', 'rapid_15', 'untimed'])
    .default('blitz_5'),
  preferredSide: z.enum(['w', 'b', 'random']).default('random'),
  preferredMark: z.enum(['X', 'O', 'random']).default('X'),
  tycoonRules: z
    .object({
      startingCash: z.number().int().optional(),
      goSalary: z.number().int().optional(),
      freeParkingJackpot: z.boolean().optional(),
      doubleOnGo: z.boolean().optional(),
      auctionsEnabled: z.boolean().optional(),
      turnTimerSeconds: z.number().int().optional(),
    })
    .optional(),
  blackjackRules: z
    .object({
      startingBalance: z.number().int().optional(),
      minBet: z.number().int().optional(),
      maxBet: z.number().int().optional(),
      deckCount: z.number().int().optional(),
      dealerHitsSoft17: z.boolean().optional(),
      blackjackPayout: z.enum(['3:2', '6:5']).optional(),
    })
    .optional(),
  settings: z
    .object({
      minPlayers: z.number().int().min(2).max(15).optional(),
      allowFriendsToJoin: z.boolean().optional(),
      allowLateJoin: z.boolean().optional(),
      spectatorsEnabled: z.boolean().optional(),
      maxSpectators: z.number().int().min(0).max(100).optional(),
      allowFriendsToSpectate: z.boolean().optional(),
      allowSpectatorRoomCode: z.boolean().optional(),
      allowSpectatorRequests: z.boolean().optional(),
      requireSpectatorApproval: z.boolean().optional(),
      allowRoleSwitching: z.boolean().optional(),
      muteSpectatorChat: z.boolean().optional(),
    })
    .optional(),
})

function generateRoomCode(): string {
  return crypto.randomBytes(3).toString('hex').toUpperCase()
}

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()
    const userObjId = new mongoose.Types.ObjectId(auth.userId)
    const now = new Date()

    const friendships = await EntertainmentFriend.find({
      status: 'accepted',
      $or: [{ requesterId: userObjId }, { recipientId: userObjId }],
    })
      .select('requesterId recipientId')
      .lean()
    const friendIds = friendships.map((f) =>
      String(f.requesterId) === auth.userId ? f.recipientId : f.requesterId,
    )

    const invites = await GameInvitation.find({
      inviteeId: userObjId,
      status: { $in: ['pending', 'accepted'] },
      expiresAt: { $gt: now },
    })
      .select('roomId')
      .lean()
    const invitedRoomIds = invites.map((i) => i.roomId)

    const rooms = await GameRoom.find({
      status: { $in: ['waiting', 'playing'] },
      expiresAt: { $gt: now },
      $or: [
        { hostId: userObjId },
        { 'players.userId': auth.userId },
        { privacy: 'public' },
        { privacy: 'friends', hostId: { $in: friendIds } },
        { _id: { $in: invitedRoomIds } },
      ],
    })
      .sort({ updatedAt: -1 })
      .limit(30)
      .lean()

    return NextResponse.json({
      rooms: rooms.map((r) => serializeGameRoom(r)),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = await req.json().catch(() => null)
    const parsed = createRoomSchema.safeParse(body ?? {})
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    await connectDB()

    // Enforce admin game configuration & player game restrictions
    const [gameConfig, activeRestriction] = await Promise.all([
      GameConfig.findOne({ gameType: parsed.data.gameType }).lean(),
      ModerationRecord.findOne({
        userId: new mongoose.Types.ObjectId(auth.userId),
        module: 'playflow',
        actionType: 'game_restriction',
        gameType: parsed.data.gameType,
        isActive: true,
        $or: [{ expiresAt: null }, { expiresAt: { $gt: new Date() } }],
      }).lean(),
    ])
    if (gameConfig && !gameConfig.enabled) {
      return NextResponse.json(
        { error: `${gameConfig.label} is currently disabled by an administrator.` },
        { status: 403 },
      )
    }
    if (gameConfig && parsed.data.mode === 'quick_match' && !gameConfig.allowQuickMatch) {
      return NextResponse.json(
        { error: `Quick Match is currently disabled for ${gameConfig.label}.` },
        { status: 403 },
      )
    }
    if (gameConfig && parsed.data.maxPlayers > gameConfig.maxPlayers) {
      parsed.data.maxPlayers = gameConfig.maxPlayers
    }
    if (activeRestriction) {
      return NextResponse.json(
        { error: `Your access to ${parsed.data.gameType} is restricted: ${activeRestriction.reason}` },
        { status: 403 },
      )
    }

    const user = await User.findById(auth.userId)
      .select('name publicId avatar entertainmentProfile')
      .lean()
    const displayName = user?.entertainmentProfile?.displayName || user?.name || auth.name
    const now = new Date()

    // Quick Match: prevent duplicate open matchmaking room for same user, or match into existing open room
    if (parsed.data.mode === 'quick_match') {
      const existingOwnQuick = await GameRoom.findOne({
        gameType: parsed.data.gameType,
        mode: 'quick_match',
        status: 'waiting',
        expiresAt: { $gt: now },
        hostId: new mongoose.Types.ObjectId(auth.userId),
      })
      if (existingOwnQuick) {
        return NextResponse.json(
          { room: serializeGameRoom(existingOwnQuick), matchedExisting: true },
          { status: 200 },
        )
      }

      const quickQuery: Record<string, unknown> = {
        gameType: parsed.data.gameType,
        mode: 'quick_match',
        status: 'waiting',
        expiresAt: { $gt: now },
        'players.userId': { $ne: auth.userId },
        $expr: { $lt: [{ $size: '$players' }, '$maxPlayers'] },
      }
      if (parsed.data.gameType === 'chess') {
        quickQuery.timeControl = parsed.data.timeControl
      }

      const openQuickRoom = await GameRoom.findOne(quickQuery).sort({ createdAt: 1 })

      if (openQuickRoom) {
        const usedColors = new Set(openQuickRoom.players.map((p) => p.color))
        const allColors = getActiveColorsForCount(openQuickRoom.maxPlayers)
        const nextColor = allColors.find((c) => !usedColors.has(c)) ?? 'blue'
        const hostSide: ChessSide = openQuickRoom.players[0]?.chessSide ?? 'w'
        const nextChessSide: ChessSide = hostSide === 'w' ? 'b' : 'w'
        const hostMark: XoMark = openQuickRoom.players[0]?.xoMark ?? 'X'
        const nextXoMark: XoMark = hostMark === 'X' ? 'O' : 'X'

        const updated = await GameRoom.findOneAndUpdate(
          {
            _id: openQuickRoom._id,
            status: 'waiting',
            'players.userId': { $ne: auth.userId },
          },
          {
            $push: {
              players: {
                membershipId: new mongoose.Types.ObjectId().toString(),
                userId: auth.userId,
                name: displayName,
                publicId: user?.publicId ?? '',
                avatar: user?.avatar ?? null,
                color: nextColor,
                ...(parsed.data.gameType === 'chess' ? { chessSide: nextChessSide } : {}),
                ...(parsed.data.gameType === 'tictactoe' ? { xoMark: nextXoMark } : {}),
                isAi: false,
                ready: true,
                connected: true,
                joinedAt: now,
                lastSeenAt: now,
              },
            },
          },
          { returnDocument: 'after' },
        )

        if (updated) {
          emitPlayFlowEvent(String(updated._id), 'player-joined', {
            room: serializeGameRoom(updated),
          })
          return NextResponse.json(
            { room: serializeGameRoom(updated), matchedExisting: true },
            { status: 200 },
          )
        }
      }
    }

    let roomCode = generateRoomCode()
    for (let i = 0; i < 5; i++) {
      const exists = await GameRoom.exists({ roomCode })
      if (!exists) break
      roomCode = generateRoomCode()
    }

    const isChess = parsed.data.gameType === 'chess'
    const isXo = parsed.data.gameType === 'tictactoe'
    const isTycoon = parsed.data.gameType === 'property_tycoon'
    const isSnakes = parsed.data.gameType === 'snakes_ladders'
    const isBlackjack = parsed.data.gameType === 'blackjack'
    const isSolo = parsed.data.mode === 'solo'
    const maxCap = isTycoon ? 8 : isBlackjack ? 6 : 4
    const totalSeats =
      isChess || isXo
        ? 2
        : isBlackjack && isSolo
          ? 2
          : isSolo
            ? Math.min(maxCap, Math.max(2, 1 + parsed.data.aiCount))
            : Math.min(maxCap, parsed.data.maxPlayers)
    const activeColors = getActiveColorsForCount(Math.min(4, totalSeats))
    const aiDifficulty: AiDifficulty = parsed.data.aiDifficulty
    const timeControl: ChessTimeControlKey = parsed.data.timeControl
    const hostChessSide: ChessSide =
      parsed.data.preferredSide === 'random'
        ? crypto.randomInt(0, 2) === 0
          ? 'w'
          : 'b'
        : parsed.data.preferredSide
    const oppChessSide: ChessSide = hostChessSide === 'w' ? 'b' : 'w'
    const hostXoMark: XoMark =
      parsed.data.preferredMark === 'random'
        ? crypto.randomInt(0, 2) === 0
          ? 'X'
          : 'O'
        : parsed.data.preferredMark
    const oppXoMark: XoMark = hostXoMark === 'X' ? 'O' : 'X'

    const players = [
      {
        membershipId: new mongoose.Types.ObjectId().toString(),
        userId: auth.userId,
        name: displayName,
        publicId: user?.publicId ?? '',
        avatar: user?.avatar ?? null,
        color: activeColors[0],
        ...(isChess ? { chessSide: hostChessSide } : {}),
        ...(isXo ? { xoMark: hostXoMark } : {}),
        isAi: false,
        ready: true,
        connected: true,
        joinedAt: now,
        lastSeenAt: now,
      },
      ...(isSolo && !isBlackjack
        ? Array.from({ length: totalSeats - 1 }, (_, idx) => {
            const color = activeColors[(idx + 1) % activeColors.length]
            return {
              membershipId: new mongoose.Types.ObjectId().toString(),
              userId: `ai:${color}:${idx + 1}`,
              name: isChess
                ? `Chess Engine (${aiDifficulty})`
                : isXo
                  ? `X & O Bot (${aiDifficulty})`
                  : isTycoon
                    ? `Tycoon Bot ${idx + 1} (${aiDifficulty})`
                    : isSnakes
                      ? `Snakes Bot ${idx + 1} (${aiDifficulty})`
                      : `Bot ${color.charAt(0).toUpperCase() + color.slice(1)} (${aiDifficulty})`,
              publicId: 'AI',
              avatar: null,
              color,
              ...(isChess ? { chessSide: oppChessSide } : {}),
              ...(isXo ? { xoMark: oppXoMark } : {}),
              isAi: true,
              aiDifficulty,
              ready: true,
              connected: true,
              joinedAt: now,
              lastSeenAt: now,
            }
          })
        : []),
    ]

    const tycoonRules = normalizeTycoonRules(parsed.data.tycoonRules)
    const blackjackRules = normalizeBlackjackRules(parsed.data.blackjackRules)
    const gameState = isChess
      ? createInitialChessState(timeControl, isSolo ? 'playing' : 'waiting', now.getTime())
      : isXo
        ? createInitialXoState(isSolo ? 'playing' : 'waiting')
        : isTycoon
          ? createInitialTycoonState(
              players.map((p) => p.userId),
              tycoonRules,
              isSolo ? 'playing' : 'waiting',
            )
          : isSnakes
            ? createInitialSnakesLaddersState(
                players.map((p) => p.userId),
                isSolo ? 'playing' : 'waiting',
              )
            : isBlackjack
              ? createInitialBlackjackState(
                  players.map((p) => p.userId),
                  blackjackRules,
                  isSolo ? 'betting' : 'waiting',
                )
              : createInitialLudoState(activeColors, DEFAULT_LUDO_RULES)
    const room = await GameRoom.create({
      gameType: parsed.data.gameType,
      roomCode,
      name:
        parsed.data.name ||
        (isChess
          ? isSolo
            ? 'Chess vs AI'
            : parsed.data.mode === 'quick_match'
              ? 'Chess Quick Match'
              : 'Chess Arena Room'
          : isXo
            ? isSolo
              ? 'X & O Solo'
              : parsed.data.mode === 'quick_match'
                ? 'X & O Quick Match'
                : 'X & O Room'
            : isTycoon
              ? isSolo
                ? 'Property Tycoon Solo'
                : parsed.data.mode === 'quick_match'
                  ? 'Property Tycoon Quick Match'
                  : 'Property Tycoon Room'
              : isSnakes
                ? isSolo
                  ? 'Snakes & Ladders Solo'
                  : parsed.data.mode === 'quick_match'
                    ? 'Snakes & Ladders Quick Match'
                    : 'Snakes & Ladders Room'
                : isBlackjack
                  ? isSolo
                    ? 'Blackjack Solo'
                    : parsed.data.mode === 'quick_match'
                      ? 'Blackjack Quick Match'
                      : 'Blackjack Table'
                  : isSolo
                ? 'Ludo Solo Match'
                : parsed.data.mode === 'quick_match'
                  ? 'Ludo Quick Match'
                  : 'Ludo Party Room'),
      mode: parsed.data.mode,
      privacy: isSolo ? 'private' : parsed.data.mode === 'quick_match' ? 'public' : parsed.data.privacy,
      hostId: new mongoose.Types.ObjectId(auth.userId),
      maxPlayers: totalSeats,
      status: isSolo ? 'playing' : 'waiting',
      matchNumber: 1,
      timeControl,
      players,
      settings: normalizeRoomSettings(parsed.data.settings, totalSeats),
      gameState,
      stateVersion: 1,
      startedAt: isSolo ? now : null,
      turnDeadlineAt:
        isSolo && isTycoon
          ? tycoonRules.turnTimerSeconds > 0
            ? new Date(now.getTime() + tycoonRules.turnTimerSeconds * 1000)
            : null
          : isSolo && !isChess && !isXo
            ? new Date(now.getTime() + 30_000)
            : null,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
    })

    return NextResponse.json({ room: serializeGameRoom(room), matchedExisting: false }, { status: 201 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
