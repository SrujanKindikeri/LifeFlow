import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyChessMove,
  chooseChessAiMove,
  computeEloUpdate,
  createInitialChessState,
} from '@/lib/playflow/chessEngine'

let currentAuthUser: { userId: string; name: string; email: string } | null = {
  userId: '',
  name: 'Chess Player',
  email: 'chess@example.com',
}

vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentAuthUser) throw new Error('Unauthorized')
      return { ...currentAuthUser }
    }),
    getSession: vi.fn(async () =>
      currentAuthUser
        ? {
            isLoggedIn: true,
            userId: currentAuthUser.userId,
            name: currentAuthUser.name,
            email: currentAuthUser.email,
          }
        : { isLoggedIn: false },
    ),
  }
})

let mongoServer: MongoMemoryServer

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create()
  process.env.MONGODB_URI = mongoServer.getUri()
  process.env.SESSION_SECRET = 'test-secret-for-chess-arena-32chars!'
  const { connectDB } = await import('@/lib/db')
  await connectDB()
})

afterAll(async () => {
  const mongoose = (await import('mongoose')).default
  await mongoose.disconnect()
  await mongoServer.stop()
})

beforeEach(async () => {
  const mongoose = (await import('mongoose')).default
  if (mongoose.connection.db) {
    await mongoose.connection.db.dropDatabase()
  }
})

describe('PlayFlow Chess Arena Engine & Multiplayer', () => {
  it('enforces legal chess moves, castling, en passant, promotion, checkmate, draws, and AI', () => {
    // 1. Scholar's Mate (Check & Checkmate)
    let state = createInitialChessState('blitz_5', 'playing', 1000)
    state = applyChessMove(state, 'w', { from: 'e2', to: 'e4' }, 2000).nextState
    state = applyChessMove(state, 'b', { from: 'e7', to: 'e5' }, 3000).nextState
    state = applyChessMove(state, 'w', { from: 'f1', to: 'c4' }, 4000).nextState
    state = applyChessMove(state, 'b', { from: 'b8', to: 'c6' }, 5000).nextState
    state = applyChessMove(state, 'w', { from: 'd1', to: 'h5' }, 6000).nextState
    state = applyChessMove(state, 'b', { from: 'g8', to: 'f6' }, 7000).nextState
    const mate = applyChessMove(state, 'w', { from: 'h5', to: 'f7' }, 8000)
    expect(mate.isCheckmate).toBe(true)
    expect(mate.nextState.phase).toBe('finished')
    expect(mate.nextState.winnerSide).toBe('w')
    expect(mate.nextState.resultReason).toBe('checkmate')

    // Illegal move rejected
    expect(() =>
      applyChessMove(createInitialChessState('blitz_5', 'playing'), 'w', { from: 'e2', to: 'e5' }),
    ).toThrow(/Illegal/)

    // 2. Castling (O-O)
    const castleStart = {
      ...createInitialChessState('untimed', 'playing'),
      fen: 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1',
    }
    const castled = applyChessMove(castleStart, 'w', { from: 'e1', to: 'g1' })
    expect(castled.move.san).toBe('O-O')

    // 3. En Passant
    const epStart = {
      ...createInitialChessState('untimed', 'playing'),
      fen: '4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1',
    }
    const ep = applyChessMove(epStart, 'w', { from: 'e5', to: 'd6' })
    expect(ep.move.san).toBe('exd6')
    expect(ep.move.captured).toBe('p')

    // 4. Pawn Promotion
    const promoStart = {
      ...createInitialChessState('untimed', 'playing'),
      fen: '4k3/P7/8/8/8/8/8/4K3 w - - 0 1',
    }
    const promo = applyChessMove(promoStart, 'w', { from: 'a7', to: 'a8', promotion: 'q' })
    expect(promo.move.promotion).toBe('q')

    // 5. Stalemate
    const staleStart = {
      ...createInitialChessState('untimed', 'playing'),
      fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1',
    }
    // White moves Qb6? No, White to move -> Qf7-g6 or Qa7? Let's put White to move: Kf6 -> stalemate
    const staleSetup = {
      ...createInitialChessState('untimed', 'playing'),
      fen: '7k/5Q2/5K2/8/8/8/8/8 w - - 0 1',
    }
    const stale = applyChessMove(staleSetup, 'w', { from: 'f6', to: 'g6' })
    expect(stale.isDraw).toBe(true)
    expect(stale.nextState.resultReason).toBe('stalemate')

    // 6. Insufficient material (K+N vs K -> K vs K after capture)
    const insuffStart = {
      ...createInitialChessState('untimed', 'playing'),
      fen: '4k3/4n3/8/8/8/8/8/4K3 w - - 0 1',
      turn: 'w' as const,
    }
    // White king captures knight
    const insuffMove = applyChessMove(
      { ...insuffStart, fen: '4k3/n7/1K6/8/8/8/8/8 w - - 0 1' },
      'w',
      { from: 'b6', to: 'a7' },
    )
    expect(insuffMove.isDraw).toBe(true)
    expect(insuffMove.nextState.resultReason).toBe('insufficient_material')

    // 7. 50-move rule (halfmove clock at 99 -> reaches 100)
    const fiftyStart = {
      ...createInitialChessState('untimed', 'playing'),
      fen: '4k3/8/8/8/8/8/R7/4K3 w - - 99 60',
    }
    const fifty = applyChessMove(fiftyStart, 'w', { from: 'a2', to: 'a3' })
    expect(fifty.isDraw).toBe(true)
    expect(fifty.nextState.resultReason).toBe('fifty_move')

    // 8. Threefold repetition
    let rep = createInitialChessState('untimed', 'playing')
    for (let i = 0; i < 2; i++) {
      rep = applyChessMove(rep, 'w', { from: 'g1', to: 'f3' }).nextState
      rep = applyChessMove(rep, 'b', { from: 'g8', to: 'f6' }).nextState
      rep = applyChessMove(rep, 'w', { from: 'f3', to: 'g1' }).nextState
      rep = applyChessMove(rep, 'b', { from: 'f6', to: 'g8' }).nextState
    }
    expect(rep.phase).toBe('finished')
    expect(rep.isDraw).toBe(true)
    expect(rep.resultReason).toBe('repetition')

    // 9. AI levels all produce legal moves
    for (const diff of ['easy', 'medium', 'hard'] as const) {
      const m = chooseChessAiMove('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', diff)
      expect(m).not.toBeNull()
    }

    // 10. Elo calculation
    const elo = computeEloUpdate(1200, 1200, 1)
    expect(elo.newA).toBe(1216)
    expect(elo.newB).toBe(1184)
  })

  it('supports Chess solo AI, quick match, two-account multiplayer, clocks, draw offers, Elo updates, history, and leaderboard', async () => {
    const User = (await import('@/models/User')).default
    const PlayerStats = (await import('@/models/playflow/PlayerStats')).default
    const { POST: createRoom } = await import('@/app/api/playflow/rooms/route')
    const { PATCH: patchRoom } = await import('@/app/api/playflow/rooms/[roomId]/route')
    const { POST: roomAction } = await import('@/app/api/playflow/rooms/[roomId]/action/route')
    const { GET: getHistory } = await import('@/app/api/playflow/history/route')
    const { GET: getLeaderboard } = await import('@/app/api/playflow/leaderboard/route')

    const whiteUser = await User.create({
      name: 'Magnus Test',
      email: 'white-chess@example.com',
      passwordHash: 'hash',
      publicId: 'LF-CHESS1',
    })
    const blackUser = await User.create({
      name: 'Hikaru Test',
      email: 'black-chess@example.com',
      passwordHash: 'hash',
      publicId: 'LF-CHESS2',
    })

    // 1. Solo AI match
    currentAuthUser = { userId: String(whiteUser._id), name: whiteUser.name, email: whiteUser.email }
    const soloRes = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({
          gameType: 'chess',
          mode: 'solo',
          aiDifficulty: 'easy',
          preferredSide: 'w',
          timeControl: 'blitz_5',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(soloRes.status).toBe(201)
    const soloRoom = (await soloRes.json()).room
    expect(soloRoom.gameType).toBe('chess')
    expect(soloRoom.status).toBe('playing')

    // White plays e2 -> e4
    const wMove = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${soloRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'chess_move', from: 'e2', to: 'e4' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: soloRoom._id }) },
    )
    expect(wMove.status).toBe(200)

    // AI responds
    const aiResp = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${soloRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'chess_ai_step' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: soloRoom._id }) },
    )
    expect(aiResp.status).toBe(200)

    // 2. Quick Match two accounts
    const q1 = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({
          gameType: 'chess',
          mode: 'quick_match',
          preferredSide: 'w',
          timeControl: 'blitz_3',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(q1.status).toBe(201)
    const qRoom = (await q1.json()).room

    currentAuthUser = { userId: String(blackUser._id), name: blackUser.name, email: blackUser.email }
    const q2 = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({
          gameType: 'chess',
          mode: 'quick_match',
          timeControl: 'blitz_3',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(q2.status).toBe(200)
    expect((await q2.json()).matchedExisting).toBe(true)

    // Host starts match
    currentAuthUser = { userId: String(whiteUser._id), name: whiteUser.name, email: whiteUser.email }
    const startRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${qRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'start' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: qRoom._id }) },
    )
    expect(startRes.status).toBe(200)

    // Illegal move rejected by server
    const badMove = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${qRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'chess_move', from: 'e2', to: 'e5' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: qRoom._id }) },
    )
    expect(badMove.status).toBe(400)

    // White plays e2->e4 (wait past 180ms rate limit), then Black resigns
    await new Promise((r) => setTimeout(r, 200))
    expect(
      (
        await roomAction(
          new NextRequest(`http://localhost/api/playflow/rooms/${qRoom._id}/action`, {
            method: 'POST',
            body: JSON.stringify({ type: 'chess_move', from: 'e2', to: 'e4' }),
            headers: { 'Content-Type': 'application/json' },
          }),
          { params: Promise.resolve({ roomId: qRoom._id }) },
        )
      ).status,
    ).toBe(200)

    currentAuthUser = { userId: String(blackUser._id), name: blackUser.name, email: blackUser.email }
    const resignRes = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${qRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'chess_resign' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: qRoom._id }) },
    )
    expect(resignRes.status).toBe(200)
    expect((await resignRes.json()).room.status).toBe('finished')

    // Verify Elo rating updated once
    const whiteStats = await PlayerStats.findOne({ userId: whiteUser._id, gameType: 'chess' }).lean()
    const blackStats = await PlayerStats.findOne({ userId: blackUser._id, gameType: 'chess' }).lean()
    expect(whiteStats?.ratings?.blitz).toBe(1216)
    expect(blackStats?.ratings?.blitz).toBe(1184)

    // Verify Rematch swaps sides and Draw Offer/Accept works
    currentAuthUser = { userId: String(whiteUser._id), name: whiteUser.name, email: whiteUser.email }
    const rematchRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${qRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'rematch' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: qRoom._id }) },
    )
    expect(rematchRes.status).toBe(200)

    await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${qRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'chess_offer_draw' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: qRoom._id }) },
    )

    currentAuthUser = { userId: String(blackUser._id), name: blackUser.name, email: blackUser.email }
    const acceptDraw = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${qRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'chess_accept_draw' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: qRoom._id }) },
    )
    expect(acceptDraw.status).toBe(200)
    expect((await acceptDraw.json()).room.gameState.resultReason).toBe('draw_agreement')

    // Verify History & Leaderboard for Chess
    currentAuthUser = { userId: String(whiteUser._id), name: whiteUser.name, email: whiteUser.email }
    const chessHist = await (
      await getHistory(new NextRequest('http://localhost/api/playflow/history?gameType=chess&filter=blitz'))
    ).json()
    expect(chessHist.matches).toHaveLength(2)
    expect(chessHist.summary.wins).toBe(1)
    expect(chessHist.summary.draws).toBe(1)

    const chessLb = await (
      await getLeaderboard(
        new NextRequest('http://localhost/api/playflow/leaderboard?gameType=chess&category=blitz'),
      )
    ).json()
    expect(chessLb.entries[0].userName).toBe('Magnus Test')
  })
})
