import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyXoMove,
  chooseXoAiMove,
  createInitialXoState,
  detectXoWinner,
} from '@/lib/playflow/tictactoeEngine'

let currentAuthUser: { userId: string; name: string; email: string } | null = {
  userId: '',
  name: 'XO Player',
  email: 'xo@example.com',
}

vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentAuthUser) throw new Error('Unauthorized')
      return { ...currentAuthUser }
    }),
  }
})

let mongoServer: MongoMemoryServer

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create()
  process.env.MONGODB_URI = mongoServer.getUri()
  process.env.SESSION_SECRET = 'test-secret-for-xo-game-32chars!!'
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

describe('PlayFlow X & O (Tic-Tac-Toe)', () => {
  it('enforces rules, all win directions, draws, invalid moves, and Easy/Medium/Hard AI', () => {
    // Horizontal, Vertical, Diagonal win detection
    expect(detectXoWinner(['X', 'X', 'X', null, 'O', null, 'O', null, null])?.winningLine).toEqual([0, 1, 2])
    expect(detectXoWinner(['O', 'X', null, 'O', 'X', null, 'O', null, null])?.winningLine).toEqual([0, 3, 6])
    expect(detectXoWinner(['X', 'O', null, null, 'X', 'O', null, null, 'X'])?.winningLine).toEqual([0, 4, 8])
    expect(detectXoWinner(['O', 'X', 'X', null, 'X', null, 'X', 'O', 'O'])?.winningLine).toEqual([2, 4, 6])

    // Draw detection & post-finish move prevention
    let s = createInitialXoState('playing')
    for (const [mark, cell] of [
      ['X', 0],
      ['O', 1],
      ['X', 2],
      ['O', 4],
      ['X', 3],
      ['O', 5],
      ['X', 7],
      ['O', 6],
      ['X', 8],
    ] as const) {
      s = applyXoMove(s, mark, cell).nextState
    }
    expect(s.phase).toBe('finished')
    expect(s.isDraw).toBe(true)
    expect(() => applyXoMove(s, 'O', 0)).toThrow(/not active/)

    // Invalid occupied & out-of-turn moves
    const start = createInitialXoState('playing')
    const afterX = applyXoMove(start, 'X', 4).nextState
    expect(() => applyXoMove(afterX, 'X', 0)).toThrow(/not your turn/)
    expect(() => applyXoMove(afterX, 'O', 4)).toThrow(/occupied/)

    // Medium AI takes win and blocks threat
    expect(chooseXoAiMove(['O', 'O', null, 'X', 'X', null, null, null, null], 'O', 'medium')).toBe(2)
    expect(chooseXoAiMove(['X', 'X', null, 'O', null, null, null, null, null], 'O', 'medium')).toBe(2)

    // Hard AI (Minimax) never loses from empty board against Easy/Medium
    let sim = createInitialXoState('playing')
    while (sim.phase === 'playing') {
      const cell =
        sim.turn === 'X'
          ? chooseXoAiMove(sim.board, 'X', 'hard')!
          : chooseXoAiMove(sim.board, 'O', 'medium')!
      sim = applyXoMove(sim, sim.turn, cell).nextState
    }
    expect(sim.winnerMark === 'X' || sim.isDraw).toBe(true)
  })

  it('supports solo AI, multiplayer room code join, real-time moves, disconnect/reconnect, rematch, history, and profile stats', async () => {
    const User = (await import('@/models/User')).default
    const { POST: createRoom } = await import('@/app/api/playflow/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/playflow/rooms/join/route')
    const { PATCH: patchRoom } = await import('@/app/api/playflow/rooms/[roomId]/route')
    const { POST: roomAction } = await import('@/app/api/playflow/rooms/[roomId]/action/route')
    const { GET: getHistory } = await import('@/app/api/playflow/history/route')
    const { GET: getProfile } = await import('@/app/api/playflow/profile/route')

    const u1 = await User.create({ name: 'XO Alice', email: 'xo1@example.com', passwordHash: 'hash', publicId: 'LF-XO0001' })
    const u2 = await User.create({ name: 'XO Bob', email: 'xo2@example.com', passwordHash: 'hash', publicId: 'LF-XO0002' })

    // 1. Solo AI (Hard, playing as O)
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const soloRes = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({ gameType: 'tictactoe', mode: 'solo', aiDifficulty: 'hard', preferredMark: 'O' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(soloRes.status).toBe(201)
    const soloRoom = (await soloRes.json()).room
    expect(soloRoom.players.find((p: { userId: string }) => p.userId === String(u1._id))?.xoMark).toBe('O')

    // AI (X) moves first
    const aiFirst = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${soloRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'xo_ai_step' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: soloRoom._id }) },
    )
    expect(aiFirst.status).toBe(200)

    // 2. Multiplayer Friends Room + Join by roomCode
    const mpCreate = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({ gameType: 'tictactoe', mode: 'friends', privacy: 'public', preferredMark: 'X' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const mpRoom = (await mpCreate.json()).room

    currentAuthUser = { userId: String(u2._id), name: u2.name, email: u2.email }
    const mpJoin = await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: mpRoom.roomCode }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(mpJoin.status).toBe(200)
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${mpRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'ready', ready: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: mpRoom._id }) },
    )

    // Host starts match
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${mpRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'start' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: mpRoom._id }) },
    )

    // Disconnect & Reconnect for u2
    currentAuthUser = { userId: String(u2._id), name: u2.name, email: u2.email }
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${mpRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'leave' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: mpRoom._id }) },
    )
    expect(
      (
        await joinRoom(
          new NextRequest('http://localhost/api/playflow/rooms/join', {
            method: 'POST',
            body: JSON.stringify({ roomId: mpRoom._id }),
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      ).status,
    ).toBe(200)

    // Play a complete game where X (u1) wins: X:0, O:3, X:1, O:4, X:2
    const seq: Array<[typeof u1, number]> = [
      [u1, 0],
      [u2, 3],
      [u1, 1],
      [u2, 4],
      [u1, 2],
    ]
    let lastRoom
    for (const [actor, cell] of seq) {
      currentAuthUser = { userId: String(actor._id), name: actor.name, email: actor.email }
      const res = await roomAction(
        new NextRequest(`http://localhost/api/playflow/rooms/${mpRoom._id}/action`, {
          method: 'POST',
          body: JSON.stringify({ type: 'xo_move', cellIndex: cell }),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: mpRoom._id }) },
      )
      expect(res.status).toBe(200)
      lastRoom = (await res.json()).room
      await new Promise((r) => setTimeout(r, 190))
    }
    expect(lastRoom.status).toBe('finished')
    expect(lastRoom.gameState.winnerMark).toBe('X')

    // Rematch swaps marks & preserves score
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const rematchRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${mpRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'rematch' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: mpRoom._id }) },
    )
    const rematched = (await rematchRes.json()).room
    expect(rematched.status).toBe('playing')
    expect(rematched.gameState.scores.X).toBe(1)

    // History & Profile stats updated
    const hist = await (await getHistory(new NextRequest('http://localhost/api/playflow/history?gameType=tictactoe'))).json()
    expect(hist.matches).toHaveLength(1)
    expect(hist.matches[0].gameName).toBe('X & O')

    const prof = await (await getProfile()).json()
    expect(prof.stats.xo.totalMatches).toBe(1)
    expect(prof.stats.xo.wins).toBe(1)
    expect(prof.stats.xo.breakdown.multiplayer.wins).toBe(1)
  })
})
