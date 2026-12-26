import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applySnakesLaddersRoll,
  createInitialSnakesLaddersState,
  generateDynamicSnakesLaddersBoard,
  getSquareRowCol,
  validateSnakesLaddersBoard,
} from '@/lib/playflow/snakesLaddersEngine'

let currentAuthUser: { userId: string; name: string; email: string } | null = {
  userId: '',
  name: 'Snakes Player',
  email: 'snakes@example.com',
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
  process.env.SESSION_SECRET = 'test-secret-for-snakes-32chars!!'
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

describe('PlayFlow Snakes & Ladders with Dynamic Boards', () => {
  it('generates valid, balanced, non-overlapping dynamic boards and enforces movement, snakes, ladders, and exact-100 rules', () => {
    // Verify traditional 10x10 alternating boustrophedon coordinates
    expect(getSquareRowCol(1)).toEqual({ row: 9, col: 0 })
    expect(getSquareRowCol(10)).toEqual({ row: 9, col: 9 })
    expect(getSquareRowCol(11)).toEqual({ row: 8, col: 9 })
    expect(getSquareRowCol(20)).toEqual({ row: 8, col: 0 })
    expect(getSquareRowCol(100)).toEqual({ row: 0, col: 0 })

    // Verify different matches produce different seeds & boards
    const b1 = generateDynamicSnakesLaddersBoard()
    const b2 = generateDynamicSnakesLaddersBoard()
    expect(b1.seed).not.toBe(b2.seed)
    expect(validateSnakesLaddersBoard(b1).valid).toBe(true)
    expect(validateSnakesLaddersBoard(b2).valid).toBe(true)

    // Verify deterministic reproduction for same seed (for reconnects/spectators)
    const b1Same = generateDynamicSnakesLaddersBoard(b1.seed)
    expect(b1Same).toEqual(b1)

    // Verify no overlapping squares and strict directionality
    const endpoints = new Set<number>()
    for (const l of b1.ladders) {
      expect(l.from).toBeLessThan(l.to)
      expect(getSquareRowCol(l.to).row).toBeLessThan(getSquareRowCol(l.from).row)
      expect(endpoints.has(l.from)).toBe(false)
      expect(endpoints.has(l.to)).toBe(false)
      endpoints.add(l.from)
      endpoints.add(l.to)
    }
    for (const s of b1.snakes) {
      expect(s.from).toBeGreaterThan(s.to)
      expect(getSquareRowCol(s.from).row).toBeLessThan(getSquareRowCol(s.to).row)
      expect(endpoints.has(s.from)).toBe(false)
      expect(endpoints.has(s.to)).toBe(false)
      endpoints.add(s.from)
      endpoints.add(s.to)
    }
    expect(endpoints.has(1)).toBe(false)
    expect(endpoints.has(100)).toBe(false)

    // Verify ladder climb, snake slide, exact-100 bounce, and win
    const base = createInitialSnakesLaddersState(['p1', 'p2'], 'playing', 'SL-TEST-1')
    const firstLadder = base.board.ladders[0]
    const firstSnake = base.board.snakes[0]

    // Place p1 2 steps before firstLadder.from
    const sLadder = {
      ...base,
      positions: { p1: firstLadder.from - 2, p2: 0 },
    }
    const afterLadder = applySnakesLaddersRoll(sLadder, 'p1', 2, 'P1').nextState
    expect(afterLadder.positions.p1).toBe(firstLadder.to)
    expect(afterLadder.lastEvent?.trigger).toBe('ladder')

    // Place p2 3 steps before firstSnake.from
    const afterSnake = applySnakesLaddersRoll(
      { ...afterLadder, positions: { ...afterLadder.positions, p2: firstSnake.from - 3 } },
      'p2',
      3,
      'P2',
    ).nextState
    expect(afterSnake.positions.p2).toBe(firstSnake.to)
    expect(afterSnake.lastEvent?.trigger).toBe('snake')

    // Exact 100 rule: at 98, rolling 4 bounces/stays at 98; rolling 2 wins
    const nearEnd = {
      ...base,
      turnIndex: 0,
      positions: { p1: 98, p2: 50 },
    }
    const bounced = applySnakesLaddersRoll(nearEnd, 'p1', 4, 'P1')
    expect(bounced.won).toBe(false)
    expect(bounced.nextState.positions.p1).toBe(98)
    expect(bounced.nextState.lastEvent?.trigger).toBe('bounce')

    const wonRes = applySnakesLaddersRoll(
      { ...bounced.nextState, turnIndex: 0 },
      'p1',
      2,
      'P1',
    )
    expect(wonRes.won).toBe(true)
    expect(wonRes.nextState.positions.p1).toBe(100)
    expect(wonRes.nextState.phase).toBe('finished')
    expect(wonRes.nextState.winnerId).toBe('p1')
  })

  it('supports multiplayer rooms, board seed consistency across reconnect & spectators, server-authoritative rolls, rematch, and stats', async () => {
    const User = (await import('@/models/User')).default
    const { POST: createRoom } = await import('@/app/api/playflow/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/playflow/rooms/join/route')
    const { GET: getRoom, PATCH: patchRoom } = await import('@/app/api/playflow/rooms/[roomId]/route')
    const { POST: roomAction } = await import('@/app/api/playflow/rooms/[roomId]/action/route')

    const u1 = await User.create({ name: 'SL Host', email: 'sl1@example.com', passwordHash: 'hash', publicId: 'LF-SL0001' })
    const u2 = await User.create({ name: 'SL Friend', email: 'sl2@example.com', passwordHash: 'hash', publicId: 'LF-SL0002' })
    const spec = await User.create({ name: 'SL Spec', email: 'sl3@example.com', passwordHash: 'hash', publicId: 'LF-SL0003' })

    // 1. Host creates multiplayer room
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const createRes = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({ gameType: 'snakes_ladders', mode: 'friends', privacy: 'public', maxPlayers: 4 }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const room1 = (await createRes.json()).room
    const initialSeed = room1.gameState.board.seed
    expect(initialSeed).toMatch(/^SL-/)

    // 2. Friend joins and readies up
    currentAuthUser = { userId: String(u2._id), name: u2.name, email: u2.email }
    const joinRes = await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: room1.roomCode }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(joinRes.status).toBe(200)
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${room1._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'ready', ready: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room1._id }) },
    )

    // 3. Host starts match (board seed preserved!)
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const startRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${room1._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'start' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room1._id }) },
    )
    expect(startRes.status).toBe(200)
    const startedRoom = (await startRes.json()).room
    expect(startedRoom.status).toBe('playing')
    expect(startedRoom.gameState.board.seed).toBe(initialSeed)

    // 4. Spectator joins and sees exact same board seed, blocked from rolling
    currentAuthUser = { userId: String(spec._id), name: spec.name, email: spec.email }
    const specJoin = await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: room1.roomCode, asSpectator: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(specJoin.status).toBe(200)
    const specRoom = (await specJoin.json()).room
    expect(specRoom.gameState.board.seed).toBe(initialSeed)
    expect(specRoom.players).toHaveLength(2)
    expect(specRoom.spectatorCount).toBe(1)

    const specRoll = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${room1._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'sl_roll' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room1._id }) },
    )
    expect(specRoll.status).toBe(403)

    // 5. Host rolls dice on server; reconnect GET preserves board seed & state
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const rollRes = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${room1._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'sl_roll' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room1._id }) },
    )
    expect(rollRes.status).toBe(200)
    const rolledRoom = (await rollRes.json()).room
    expect(rolledRoom.gameState.moveCount).toBe(1)
    expect(rolledRoom.gameState.diceValue).toBeGreaterThanOrEqual(1)
    expect(rolledRoom.gameState.diceValue).toBeLessThanOrEqual(6)

    // Reconnect GET does NOT regenerate the board
    const reconnectGet = await getRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${room1._id}`),
      { params: Promise.resolve({ roomId: room1._id }) },
    )
    expect((await reconnectGet.json()).room.gameState.board.seed).toBe(initialSeed)

    // 6. Rematch generates a brand-new dynamic board seed
    const rematchRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${room1._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'rematch' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room1._id }) },
    )
    expect(rematchRes.status).toBe(200)
    const rematchRoom = (await rematchRes.json()).room
    expect(rematchRoom.matchNumber).toBe(2)
    expect(rematchRoom.gameState.board.seed).not.toBe(initialSeed)

    // 7. Verify completed Snakes & Ladders match records exactly once & dashboard API imports cleanly
    const GameRoom = (await import('@/models/playflow/GameRoom')).default
    const GameMatch = (await import('@/models/playflow/GameMatch')).default
    const { recordCompletedMatch } = await import('@/lib/playflow/matchService')
    const { GET: getDashboard } = await import('@/app/api/playflow/dashboard/route')

    const roomDoc = await GameRoom.findById(room1._id)
    expect(roomDoc).toBeTruthy()
    if (roomDoc) {
      const finishedState = applySnakesLaddersRoll(
        {
          ...(roomDoc.gameState as ReturnType<typeof createInitialSnakesLaddersState>),
          phase: 'playing',
          turnIndex: 0,
          positions: { [String(u1._id)]: 97, [String(u2._id)]: 40 },
        },
        String(u1._id),
        3,
        u1.name,
      ).nextState
      roomDoc.gameState = finishedState
      roomDoc.status = 'finished'
      roomDoc.completedAt = new Date()
      roomDoc.markModified('gameState')
      await roomDoc.save()

      const firstId = await recordCompletedMatch(roomDoc)
      const secondId = await recordCompletedMatch(roomDoc)
      expect(firstId).toBeTruthy()
      expect(secondId).toBe(firstId)
      expect(await GameMatch.countDocuments({ roomId: roomDoc._id, matchNumber: 2 })).toBe(1)
    }

    // Reconnecting after completion does not duplicate match history
    const postWinGet = await getRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${room1._id}`),
      { params: Promise.resolve({ roomId: room1._id }) },
    )
    expect(postWinGet.status).toBe(200)
    expect(await GameMatch.countDocuments({ roomId: room1._id, matchNumber: 2 })).toBe(1)

    const dashRes = await getDashboard()
    expect(dashRes.status).toBe(200)
  })
})
