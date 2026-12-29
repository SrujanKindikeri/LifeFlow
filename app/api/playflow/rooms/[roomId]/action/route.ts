import crypto from 'node:crypto'
import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import GameRoom from '@/models/playflow/GameRoom'
import {
  applyDiceRoll,
  applyTokenMove,
  chooseAiMove,
  getCurrentTurnColor,
  type LudoGameState,
} from '@/lib/playflow/ludoEngine'
import {
  applyChessMove,
  chooseChessAiMove,
  computeChessClockSnapshot,
  type ChessGameState,
  type ChessSide,
} from '@/lib/playflow/chessEngine'
import {
  applyXoMove,
  chooseXoAiMove,
  type XoGameState,
  type XoMark,
} from '@/lib/playflow/tictactoeEngine'
import {
  applyTycoonAuctionBid,
  applyTycoonAuctionPass,
  applyTycoonBuild,
  applyTycoonBuyProperty,
  applyTycoonDeclareBankruptcy,
  applyTycoonDeclineProperty,
  applyTycoonEndTurn,
  applyTycoonJailPay,
  applyTycoonJailUseCard,
  applyTycoonMortgage,
  applyTycoonPayDebt,
  applyTycoonProposeTrade,
  applyTycoonRespondTrade,
  applyTycoonRoll,
  applyTycoonSellBuilding,
  applyTycoonUnmortgage,
  chooseTycoonAiStep,
  type TycoonGameState,
} from '@/lib/playflow/propertyTycoonEngine'
import {
  applySnakesLaddersRoll,
  type SnakesLaddersGameState,
} from '@/lib/playflow/snakesLaddersEngine'
import {
  applyBlackjackAction,
  applyBlackjackInsurance,
  finishBlackjackMatch,
  placeBlackjackBet,
  startNextBlackjackRound,
  type BlackjackGameState,
} from '@/lib/playflow/blackjackEngine'
import { emitPlayFlowEvent } from '@/lib/playflow/gameEvents'
import { finalizeCompletedRound, serializeGameRoom } from '@/lib/playflow/matchService'

export const dynamic = 'force-dynamic'

const actionSchema = z.object({
  type: z.enum([
    'roll',
    'move',
    'ai_step',
    'timeout_skip',
    'forfeit',
    'chess_move',
    'chess_ai_step',
    'chess_resign',
    'chess_offer_draw',
    'chess_accept_draw',
    'chess_decline_draw',
    'chess_claim_timeout',
    'xo_move',
    'xo_ai_step',
    'tycoon_roll',
    'tycoon_jail_pay',
    'tycoon_jail_use_card',
    'tycoon_buy',
    'tycoon_decline',
    'tycoon_auction_bid',
    'tycoon_auction_pass',
    'tycoon_build',
    'tycoon_sell_building',
    'tycoon_mortgage',
    'tycoon_unmortgage',
    'tycoon_pay_debt',
    'tycoon_declare_bankruptcy',
    'tycoon_trade_propose',
    'tycoon_trade_respond',
    'tycoon_end_turn',
    'tycoon_ai_step',
    'sl_roll',
    'sl_ai_step',
    'bj_bet',
    'bj_hit',
    'bj_stand',
    'bj_double',
    'bj_split',
    'bj_insurance',
    'bj_decline_insurance',
    'bj_next_round',
    'bj_finish_match',
  ]),
  betAmount: z.number().int().min(1).optional(),
  tokenIndex: z.number().int().min(0).max(3).optional(),
  cellIndex: z.number().int().min(0).max(8).optional(),
  spaceIndex: z.number().int().min(0).max(39).optional(),
  amount: z.number().int().min(1).optional(),
  tradeId: z.string().trim().min(1).optional(),
  tradeDecision: z.enum(['accept', 'reject', 'cancel']).optional(),
  trade: z
    .object({
      toUserId: z.string().trim().min(1),
      offerCash: z.number().int().min(0).default(0),
      offerProperties: z.array(z.number().int().min(0).max(39)).default([]),
      offerJailCards: z.number().int().min(0).default(0),
      requestCash: z.number().int().min(0).default(0),
      requestProperties: z.array(z.number().int().min(0).max(39)).default([]),
      requestJailCards: z.number().int().min(0).default(0),
    })
    .optional(),
  from: z.string().trim().min(2).max(2).optional(),
  to: z.string().trim().min(2).max(2).optional(),
  promotion: z.enum(['q', 'r', 'b', 'n']).optional(),
  expectedVersion: z.number().int().min(1).optional(),
})

const rateLimiter = new Map<string, number>()

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ roomId: string }> },
): Promise<NextResponse> {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    const { roomId } = await context.params
    if (!mongoose.Types.ObjectId.isValid(roomId)) {
      return NextResponse.json({ error: 'Invalid roomId' }, { status: 400 })
    }

    const body = await req.json().catch(() => null)
    const parsed = actionSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 400 })
    }

    const rlKey = `${auth.userId}:${roomId}:${parsed.data.type}`
    const nowMs = Date.now()
    const lastAction = rateLimiter.get(rlKey) ?? 0
    if (nowMs - lastAction < 180) {
      return NextResponse.json({ error: 'Action rate limit exceeded. Slow down.' }, { status: 429 })
    }
    rateLimiter.set(rlKey, nowMs)

    await connectDB()
    const room = await GameRoom.findById(roomId)
    if (!room) {
      return NextResponse.json({ error: 'Game room not found' }, { status: 404 })
    }

    const player = room.players.find((p) => p.userId === auth.userId)
    if (!player) {
      const isSpectator = (room.spectators ?? []).some((s) => s.userId === auth.userId)
      return NextResponse.json(
        {
          error: isSpectator
            ? 'Spectators have read-only access and cannot perform game actions.'
            : 'You are not a participant in this room.',
        },
        { status: 403 },
      )
    }

    if (room.status !== 'playing' || room.gameState.phase === 'finished') {
      return NextResponse.json({ error: 'Match is not currently active.' }, { status: 409 })
    }
    if (room.pausedByHostDisconnect) {
      return NextResponse.json(
        { error: 'Match is paused while waiting for the host to reconnect.' },
        { status: 409 },
      )
    }

    if (
      typeof parsed.data.expectedVersion === 'number' &&
      parsed.data.expectedVersion !== room.stateVersion
    ) {
      return NextResponse.json(
        { error: 'Game state updated. Syncing latest state.', room: serializeGameRoom(room) },
        { status: 409 },
      )
    }

    const now = new Date()

    // Handle Chess Arena actions
    if (room.gameType === 'chess') {
      const chessState = room.gameState as ChessGameState
      const mySide: ChessSide = player.chessSide ?? (player.color === 'red' ? 'w' : 'b')
      const oppPlayer = room.players.find((p) => p.userId !== auth.userId)
      const oppSide: ChessSide = mySide === 'w' ? 'b' : 'w'

      if (parsed.data.type === 'chess_move') {
        if (!parsed.data.from || !parsed.data.to) {
          return NextResponse.json({ error: 'from and to squares are required.' }, { status: 400 })
        }
        let result
        try {
          result = applyChessMove(
            chessState,
            mySide,
            { from: parsed.data.from, to: parsed.data.to, promotion: parsed.data.promotion },
            nowMs,
          )
        } catch (err) {
          return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Illegal chess move.' },
            { status: 400 },
          )
        }

        room.gameState = result.nextState
        room.stateVersion += 1
        player.lastSeenAt = now
        if (result.nextState.phase === 'finished') {
          room.status = 'finished'
          room.completedAt = now
        }
        room.markModified('gameState')
        await room.save()

        if (result.nextState.phase === 'finished') {
          await finalizeCompletedRound(room)
        }

        const serialized = serializeGameRoom(room)
        emitPlayFlowEvent(roomId, result.nextState.phase === 'finished' ? 'match-finished' : 'move', {
          room: serialized,
          move: result.move,
          isCheck: result.isCheck,
        })
        return NextResponse.json({ room: serialized, move: result.move, isCheck: result.isCheck })
      }

      if (parsed.data.type === 'chess_ai_step') {
        if (!oppPlayer?.isAi) {
          return NextResponse.json({ error: 'No AI opponent in this room.' }, { status: 400 })
        }
        const aiSide: ChessSide = oppPlayer.chessSide ?? (oppPlayer.color === 'red' ? 'w' : 'b')
        if (chessState.turn !== aiSide) {
          return NextResponse.json({ error: 'It is not the AI turn.' }, { status: 400 })
        }
        const aiMove = chooseChessAiMove(chessState.fen, oppPlayer.aiDifficulty ?? 'medium')
        if (!aiMove) {
          return NextResponse.json({ error: 'No legal moves available.' }, { status: 409 })
        }
        const result = applyChessMove(chessState, aiSide, aiMove, nowMs)
        room.gameState = result.nextState
        room.stateVersion += 1
        if (result.nextState.phase === 'finished') {
          room.status = 'finished'
          room.completedAt = now
        }
        room.markModified('gameState')
        await room.save()

        if (result.nextState.phase === 'finished') {
          await finalizeCompletedRound(room)
        }

        const serialized = serializeGameRoom(room)
        emitPlayFlowEvent(roomId, result.nextState.phase === 'finished' ? 'match-finished' : 'move', {
          room: serialized,
          move: result.move,
          isCheck: result.isCheck,
        })
        return NextResponse.json({ room: serialized, move: result.move, isCheck: result.isCheck })
      }

      if (parsed.data.type === 'chess_resign') {
        room.gameState = {
          ...chessState,
          phase: 'finished',
          winnerSide: oppSide,
          isDraw: false,
          resultReason: 'resignation',
          drawOfferBy: null,
          lastEvent: `${player.name} resigned. ${oppPlayer?.name || (oppSide === 'w' ? 'White' : 'Black')} wins!`,
        }
        room.status = 'finished'
        room.completedAt = now
        room.stateVersion += 1
        room.markModified('gameState')
        await room.save()
        await finalizeCompletedRound(room)
        const serialized = serializeGameRoom(room)
        emitPlayFlowEvent(roomId, 'match-finished', { room: serialized })
        return NextResponse.json({ room: serialized })
      }

      if (parsed.data.type === 'chess_offer_draw') {
        room.gameState = {
          ...chessState,
          drawOfferBy: mySide,
          lastEvent: `${player.name} offered a draw.`,
        }
        room.stateVersion += 1
        room.markModified('gameState')
        await room.save()
        const serialized = serializeGameRoom(room)
        emitPlayFlowEvent(roomId, 'state', { room: serialized })
        return NextResponse.json({ room: serialized })
      }

      if (parsed.data.type === 'chess_accept_draw') {
        if (!chessState.drawOfferBy || chessState.drawOfferBy === mySide) {
          return NextResponse.json({ error: 'No incoming draw offer to accept.' }, { status: 400 })
        }
        room.gameState = {
          ...chessState,
          phase: 'finished',
          winnerSide: null,
          isDraw: true,
          resultReason: 'draw_agreement',
          drawOfferBy: null,
          lastEvent: 'Draw agreed by both players.',
        }
        room.status = 'finished'
        room.completedAt = now
        room.stateVersion += 1
        room.markModified('gameState')
        await room.save()
        await finalizeCompletedRound(room)
        const serialized = serializeGameRoom(room)
        emitPlayFlowEvent(roomId, 'match-finished', { room: serialized })
        return NextResponse.json({ room: serialized })
      }

      if (parsed.data.type === 'chess_decline_draw') {
        room.gameState = {
          ...chessState,
          drawOfferBy: null,
          lastEvent: `${player.name} declined the draw offer.`,
        }
        room.stateVersion += 1
        room.markModified('gameState')
        await room.save()
        const serialized = serializeGameRoom(room)
        emitPlayFlowEvent(roomId, 'state', { room: serialized })
        return NextResponse.json({ room: serialized })
      }

      if (parsed.data.type === 'chess_claim_timeout') {
        const snap = computeChessClockSnapshot(chessState, nowMs)
        if (!snap.expiredSide) {
          return NextResponse.json({ error: 'No player clock has expired yet.' }, { status: 400 })
        }
        const winnerSide: ChessSide = snap.expiredSide === 'w' ? 'b' : 'w'
        room.gameState = {
          ...chessState,
          phase: 'finished',
          clocks: { w: snap.w, b: snap.b },
          winnerSide,
          isDraw: false,
          resultReason: 'timeout',
          drawOfferBy: null,
          lastEvent: `${snap.expiredSide === 'w' ? 'White' : 'Black'} ran out of time!`,
        }
        room.status = 'finished'
        room.completedAt = now
        room.stateVersion += 1
        room.markModified('gameState')
        await room.save()
        await finalizeCompletedRound(room)
        const serialized = serializeGameRoom(room)
        emitPlayFlowEvent(roomId, 'match-finished', { room: serialized })
        return NextResponse.json({ room: serialized })
      }

      return NextResponse.json({ error: 'Unsupported chess action.' }, { status: 400 })
    }

    if (room.gameType === 'blackjack') {
      const bjState = room.gameState as BlackjackGameState
      let nextState: BlackjackGameState
      try {
        switch (parsed.data.type) {
          case 'bj_bet':
            nextState = placeBlackjackBet(
              bjState,
              auth.userId,
              parsed.data.betAmount ?? bjState.rules.minBet,
              player.name,
            )
            break
          case 'bj_hit':
            nextState = applyBlackjackAction(bjState, auth.userId, 'hit', player.name)
            break
          case 'bj_stand':
            nextState = applyBlackjackAction(bjState, auth.userId, 'stand', player.name)
            break
          case 'bj_double':
            nextState = applyBlackjackAction(bjState, auth.userId, 'double', player.name)
            break
          case 'bj_split':
            nextState = applyBlackjackAction(bjState, auth.userId, 'split', player.name)
            break
          case 'bj_insurance':
            nextState = applyBlackjackInsurance(bjState, auth.userId, true, player.name)
            break
          case 'bj_decline_insurance':
            nextState = applyBlackjackInsurance(bjState, auth.userId, false, player.name)
            break
          case 'bj_next_round':
            if (String(room.hostId) !== auth.userId && room.mode !== 'solo') {
              return NextResponse.json({ error: 'Only the host can start the next round.' }, { status: 403 })
            }
            nextState = startNextBlackjackRound(bjState)
            break
          case 'bj_finish_match':
            if (String(room.hostId) !== auth.userId && room.mode !== 'solo') {
              return NextResponse.json({ error: 'Only the host can finish the Blackjack session.' }, { status: 403 })
            }
            nextState = finishBlackjackMatch(bjState)
            break
          default:
            return NextResponse.json({ error: 'Unsupported Blackjack action.' }, { status: 400 })
        }
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : 'Invalid Blackjack action.' },
          { status: 400 },
        )
      }

      room.gameState = nextState
      room.stateVersion += 1
      player.lastSeenAt = now
      if (nextState.phase === 'finished') {
        room.status = 'finished'
        room.completedAt = now
        room.turnDeadlineAt = null
      }
      room.markModified('gameState')
      await room.save()

      if (nextState.phase === 'finished') {
        await finalizeCompletedRound(room)
      }

      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, nextState.phase === 'finished' ? 'match-finished' : 'move', {
        room: serialized,
      })
      return NextResponse.json({ room: serialized })
    }

    if (room.gameType === 'snakes_ladders') {
      const slState = room.gameState as SnakesLaddersGameState
      const dice = crypto.randomInt(1, 7)
      let result: { nextState: SnakesLaddersGameState; won: boolean }

      try {
        if (parsed.data.type === 'sl_roll') {
          result = applySnakesLaddersRoll(slState, auth.userId, dice, player.name)
        } else if (parsed.data.type === 'sl_ai_step') {
          const currentId = slState.playerOrder[slState.turnIndex]
          const aiPlayer = room.players.find((p) => p.userId === currentId && p.isAi)
          if (!aiPlayer) {
            return NextResponse.json({ error: 'It is not an AI turn.' }, { status: 400 })
          }
          result = applySnakesLaddersRoll(slState, aiPlayer.userId, dice, aiPlayer.name)
        } else {
          return NextResponse.json({ error: 'Unsupported Snakes & Ladders action.' }, { status: 400 })
        }
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : 'Invalid Snakes & Ladders action.' },
          { status: 400 },
        )
      }

      room.gameState = result.nextState
      room.stateVersion += 1
      player.lastSeenAt = now
      if (result.nextState.phase === 'finished') {
        room.status = 'finished'
        room.completedAt = now
        room.turnDeadlineAt = null
      } else {
        room.turnDeadlineAt = new Date(now.getTime() + 30_000)
      }
      room.markModified('gameState')
      await room.save()

      if (result.nextState.phase === 'finished') {
        await finalizeCompletedRound(room)
      }

      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, result.nextState.phase === 'finished' ? 'match-finished' : 'move', {
        room: serialized,
        lastEvent: result.nextState.lastEvent,
      })
      return NextResponse.json({ room: serialized })
    }

    if (room.gameType === 'property_tycoon') {
      const tycoonState = room.gameState as TycoonGameState
      const timerSec = tycoonState.rules?.turnTimerSeconds ?? 60
      let nextState: TycoonGameState
      try {
        switch (parsed.data.type) {
          case 'tycoon_roll':
            nextState = applyTycoonRoll(tycoonState, auth.userId)
            break
          case 'tycoon_jail_pay':
            nextState = applyTycoonJailPay(tycoonState, auth.userId)
            break
          case 'tycoon_jail_use_card':
            nextState = applyTycoonJailUseCard(tycoonState, auth.userId)
            break
          case 'tycoon_buy':
            nextState = applyTycoonBuyProperty(tycoonState, auth.userId)
            break
          case 'tycoon_decline':
            nextState = applyTycoonDeclineProperty(tycoonState, auth.userId)
            break
          case 'tycoon_auction_bid':
            if (typeof parsed.data.amount !== 'number') {
              return NextResponse.json({ error: 'Bid amount is required.' }, { status: 400 })
            }
            nextState = applyTycoonAuctionBid(tycoonState, auth.userId, parsed.data.amount)
            break
          case 'tycoon_auction_pass':
            nextState = applyTycoonAuctionPass(tycoonState, auth.userId)
            break
          case 'tycoon_build':
            if (typeof parsed.data.spaceIndex !== 'number') {
              return NextResponse.json({ error: 'spaceIndex is required.' }, { status: 400 })
            }
            nextState = applyTycoonBuild(tycoonState, auth.userId, parsed.data.spaceIndex)
            break
          case 'tycoon_sell_building':
            if (typeof parsed.data.spaceIndex !== 'number') {
              return NextResponse.json({ error: 'spaceIndex is required.' }, { status: 400 })
            }
            nextState = applyTycoonSellBuilding(tycoonState, auth.userId, parsed.data.spaceIndex)
            break
          case 'tycoon_mortgage':
            if (typeof parsed.data.spaceIndex !== 'number') {
              return NextResponse.json({ error: 'spaceIndex is required.' }, { status: 400 })
            }
            nextState = applyTycoonMortgage(tycoonState, auth.userId, parsed.data.spaceIndex)
            break
          case 'tycoon_unmortgage':
            if (typeof parsed.data.spaceIndex !== 'number') {
              return NextResponse.json({ error: 'spaceIndex is required.' }, { status: 400 })
            }
            nextState = applyTycoonUnmortgage(tycoonState, auth.userId, parsed.data.spaceIndex)
            break
          case 'tycoon_pay_debt':
            nextState = applyTycoonPayDebt(tycoonState, auth.userId)
            break
          case 'tycoon_declare_bankruptcy':
            nextState = applyTycoonDeclareBankruptcy(tycoonState, auth.userId)
            break
          case 'tycoon_trade_propose':
            if (!parsed.data.trade) {
              return NextResponse.json({ error: 'Trade details are required.' }, { status: 400 })
            }
            nextState = applyTycoonProposeTrade(tycoonState, auth.userId, parsed.data.trade)
            break
          case 'tycoon_trade_respond':
            if (!parsed.data.tradeId || !parsed.data.tradeDecision) {
              return NextResponse.json({ error: 'tradeId and tradeDecision are required.' }, { status: 400 })
            }
            nextState = applyTycoonRespondTrade(
              tycoonState,
              auth.userId,
              parsed.data.tradeId,
              parsed.data.tradeDecision,
            )
            break
          case 'tycoon_end_turn':
            nextState = applyTycoonEndTurn(tycoonState, auth.userId)
            break
          case 'tycoon_ai_step': {
            const currentId = tycoonState.playerOrder[tycoonState.turnIndex]
            const aiPlayer = room.players.find((p) => p.userId === currentId && p.isAi)
            if (!aiPlayer) {
              // Also allow AI to bid/pass during an active auction
              if (tycoonState.turnPhase === 'awaiting_auction' && tycoonState.auction) {
                const pendingAi = room.players.find(
                  (p) =>
                    p.isAi &&
                    !tycoonState.players[p.userId]?.bankrupt &&
                    !tycoonState.auction!.passedUserIds.includes(p.userId) &&
                    tycoonState.auction!.highestBidderId !== p.userId,
                )
                if (pendingAi) {
                  nextState = chooseTycoonAiStep(
                    tycoonState,
                    pendingAi.userId,
                    pendingAi.aiDifficulty ?? 'medium',
                  )
                  break
                }
              }
              return NextResponse.json({ error: 'It is not an AI turn.' }, { status: 400 })
            }
            nextState = chooseTycoonAiStep(
              tycoonState,
              aiPlayer.userId,
              aiPlayer.aiDifficulty ?? 'medium',
            )
            break
          }
          default:
            return NextResponse.json({ error: 'Unsupported Tycoon action.' }, { status: 400 })
        }
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : 'Invalid Property Tycoon action.' },
          { status: 400 },
        )
      }

      room.gameState = nextState
      room.stateVersion += 1
      player.lastSeenAt = now
      if (nextState.phase === 'finished') {
        room.status = 'finished'
        room.completedAt = now
        room.turnDeadlineAt = null
      } else {
        room.turnDeadlineAt = timerSec > 0 ? new Date(now.getTime() + timerSec * 1000) : null
      }
      room.markModified('gameState')
      await room.save()

      if (nextState.phase === 'finished') {
        await finalizeCompletedRound(room)
      }

      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, nextState.phase === 'finished' ? 'match-finished' : 'move', {
        room: serialized,
      })
      return NextResponse.json({ room: serialized })
    }

    if (room.gameType === 'tictactoe') {
      const xoState = room.gameState as XoGameState
      const myMark: XoMark = player.xoMark ?? (player.color === 'red' ? 'X' : 'O')
      const oppPlayer = room.players.find((p) => p.userId !== auth.userId)

      if (parsed.data.type === 'xo_move') {
        if (typeof parsed.data.cellIndex !== 'number') {
          return NextResponse.json({ error: 'cellIndex (0..8) is required.' }, { status: 400 })
        }
        let result
        try {
          result = applyXoMove(xoState, myMark, parsed.data.cellIndex)
        } catch (err) {
          return NextResponse.json(
            { error: err instanceof Error ? err.message : 'Illegal X & O move.' },
            { status: 400 },
          )
        }

        room.gameState = result.nextState
        room.stateVersion += 1
        player.lastSeenAt = now
        if (result.nextState.phase === 'finished') {
          room.status = 'finished'
          room.completedAt = now
        }
        room.markModified('gameState')
        await room.save()

        if (result.nextState.phase === 'finished') {
          await finalizeCompletedRound(room)
        }

        const serialized = serializeGameRoom(room)
        emitPlayFlowEvent(roomId, result.nextState.phase === 'finished' ? 'match-finished' : 'move', {
          room: serialized,
          cellIndex: parsed.data.cellIndex,
          mark: myMark,
        })
        return NextResponse.json({ room: serialized })
      }

      if (parsed.data.type === 'xo_ai_step') {
        if (!oppPlayer?.isAi) {
          return NextResponse.json({ error: 'No AI opponent in this room.' }, { status: 400 })
        }
        const aiMark: XoMark = oppPlayer.xoMark ?? (oppPlayer.color === 'red' ? 'X' : 'O')
        if (xoState.turn !== aiMark) {
          return NextResponse.json({ error: 'It is not the AI turn.' }, { status: 400 })
        }
        const cell = chooseXoAiMove(xoState.board, aiMark, oppPlayer.aiDifficulty ?? 'medium')
        if (cell === null) {
          return NextResponse.json({ error: 'No empty cells available.' }, { status: 409 })
        }

        const result = applyXoMove(xoState, aiMark, cell)
        room.gameState = result.nextState
        room.stateVersion += 1
        if (result.nextState.phase === 'finished') {
          room.status = 'finished'
          room.completedAt = now
        }
        room.markModified('gameState')
        await room.save()

        if (result.nextState.phase === 'finished') {
          await finalizeCompletedRound(room)
        }

        const serialized = serializeGameRoom(room)
        emitPlayFlowEvent(roomId, result.nextState.phase === 'finished' ? 'match-finished' : 'move', {
          room: serialized,
          cellIndex: cell,
          mark: aiMark,
        })
        return NextResponse.json({ room: serialized, cellIndex: cell })
      }

      return NextResponse.json({ error: 'Unsupported X & O action.' }, { status: 400 })
    }

    const ludoState = room.gameState as LudoGameState
    const turnColor = getCurrentTurnColor(ludoState)
    const turnPlayer = room.players.find((p) => p.color === turnColor)

    if (parsed.data.type === 'roll') {
      if (!turnPlayer || turnPlayer.userId !== auth.userId) {
        return NextResponse.json({ error: 'It is not your turn to roll.' }, { status: 403 })
      }
      const diceValue = crypto.randomInt(1, 7)
      const { nextState, legalMoves, forfeitedByThreeSixes } = applyDiceRoll(
        ludoState,
        player.color,
        diceValue,
      )
      room.gameState = nextState
      room.stateVersion += 1
      room.turnDeadlineAt = new Date(now.getTime() + 30_000)
      player.lastSeenAt = now
      room.markModified('gameState')
      await room.save()

      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, 'dice', {
        room: serialized,
        diceValue,
        color: player.color,
        legalMoves,
        forfeitedByThreeSixes,
      })
      return NextResponse.json({
        room: serialized,
        diceValue,
        legalMoves,
        forfeitedByThreeSixes,
      })
    }

    if (parsed.data.type === 'move') {
      if (!turnPlayer || turnPlayer.userId !== auth.userId) {
        return NextResponse.json({ error: 'It is not your turn to move.' }, { status: 403 })
      }
      if (typeof parsed.data.tokenIndex !== 'number') {
        return NextResponse.json({ error: 'tokenIndex (0..3) is required.' }, { status: 400 })
      }
      let outcome
      try {
        outcome = applyTokenMove(ludoState, player.color, parsed.data.tokenIndex)
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : 'Illegal move' },
          { status: 400 },
        )
      }

      room.gameState = outcome.nextState
      room.stateVersion += 1
      player.lastSeenAt = now
      if (outcome.nextState.phase === 'finished') {
        room.status = 'finished'
        room.completedAt = now
        room.turnDeadlineAt = null
      } else {
        room.turnDeadlineAt = new Date(now.getTime() + 30_000)
      }
      room.markModified('gameState')
      await room.save()

      if (outcome.nextState.phase === 'finished') {
        await finalizeCompletedRound(room)
      }

      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, outcome.nextState.phase === 'finished' ? 'match-finished' : 'move', {
        room: serialized,
        captured: outcome.captured,
        enteredHome: outcome.enteredHome,
        bonusTurn: outcome.bonusTurn,
      })
      return NextResponse.json({
        room: serialized,
        captured: outcome.captured,
        enteredHome: outcome.enteredHome,
        bonusTurn: outcome.bonusTurn,
      })
    }

    if (parsed.data.type === 'ai_step') {
      if (!turnPlayer || !turnPlayer.isAi) {
        return NextResponse.json({ error: 'Current turn does not belong to an AI bot.' }, { status: 400 })
      }

      let diceValue: number | null = ludoState.diceValue
      let captured: Array<{ color: string; tokenIndex: number }> = []
      let enteredHome = false
      let bonusTurn = false

      if (ludoState.phase === 'roll') {
        diceValue = crypto.randomInt(1, 7)
        const rolled = applyDiceRoll(ludoState, turnPlayer.color, diceValue)
        room.gameState = rolled.nextState
      }

      const activeLudo = room.gameState as LudoGameState
      if (activeLudo.phase === 'move' && activeLudo.diceValue !== null) {
        const chosen = chooseAiMove(
          activeLudo,
          turnPlayer.color,
          activeLudo.diceValue,
          turnPlayer.aiDifficulty ?? 'medium',
        )
        if (chosen !== null) {
          const outcome = applyTokenMove(activeLudo, turnPlayer.color, chosen)
          room.gameState = outcome.nextState
          captured = outcome.captured
          enteredHome = outcome.enteredHome
          bonusTurn = outcome.bonusTurn
        }
      }

      room.stateVersion += 1
      if (room.gameState.phase === 'finished') {
        room.status = 'finished'
        room.completedAt = now
        room.turnDeadlineAt = null
      } else {
        room.turnDeadlineAt = new Date(now.getTime() + 30_000)
      }
      room.markModified('gameState')
      await room.save()

      if (room.gameState.phase === 'finished') {
        await finalizeCompletedRound(room)
      }

      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, room.gameState.phase === 'finished' ? 'match-finished' : 'move', {
        room: serialized,
        diceValue,
        captured,
        enteredHome,
        bonusTurn,
      })
      return NextResponse.json({ room: serialized, diceValue, captured, enteredHome, bonusTurn })
    }

    if (parsed.data.type === 'timeout_skip') {
      if (!room.turnDeadlineAt || room.turnDeadlineAt.getTime() > nowMs) {
        return NextResponse.json({ error: 'Turn timer has not expired yet.' }, { status: 400 })
      }
      const active = ludoState.activeColors
      const n = active.length
      let nextTurn = ludoState.turnIndex
      for (let s = 1; s <= n; s++) {
        const cand = (ludoState.turnIndex + s) % n
        if (!ludoState.rankings.includes(active[cand])) {
          nextTurn = cand
          break
        }
      }
      const nextColor = active[nextTurn]
      room.gameState = {
        ...ludoState,
        turnIndex: nextTurn,
        phase: 'roll',
        diceValue: null,
        consecutiveSixes: 0,
        lastEvent: `${turnColor.toUpperCase()} timed out. ${nextColor.toUpperCase()} rolls next.`,
      }
      room.stateVersion += 1
      room.turnDeadlineAt = new Date(now.getTime() + 30_000)
      room.markModified('gameState')
      await room.save()

      const serialized = serializeGameRoom(room)
      emitPlayFlowEvent(roomId, 'state', { room: serialized })
      return NextResponse.json({ room: serialized })
    }

    if (parsed.data.type === 'forfeit') {
      const remaining = room.players.filter(
        (p) => p.userId !== auth.userId && !ludoState.rankings.includes(p.color),
      )
      if (remaining.length >= 1) {
        const winnerColor = remaining[0].color
        room.gameState = {
          ...ludoState,
          phase: 'finished',
          diceValue: null,
          winner: winnerColor,
          rankings: [winnerColor, ...ludoState.rankings, player.color].filter(
            (v, i, a) => a.indexOf(v) === i,
          ),
          lastEvent: `${player.name} forfeited. ${remaining[0].name} wins!`,
        }
        room.status = 'finished'
        room.completedAt = now
        room.turnDeadlineAt = null
        room.stateVersion += 1
        room.markModified('gameState')
        await room.save()
        await finalizeCompletedRound(room)
        const serialized = serializeGameRoom(room)
        emitPlayFlowEvent(roomId, 'match-finished', { room: serialized })
        return NextResponse.json({ room: serialized })
      }
    }


    return NextResponse.json({ error: 'Unsupported action' }, { status: 400 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
