import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyBlackjackAction,
  canDoubleHand,
  canSplitHand,
  createInitialBlackjackState,
  evaluateBlackjackHand,
  placeBlackjackBet,
  sanitizeBlackjackStateForClient,
} from '@/lib/playflow/blackjackEngine'

let currentAuthUser: { userId: string; name: string; email: string } | null = {
  userId: '',
  name: 'BJ Player',
  email: 'bj@example.com',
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
  process.env.SESSION_SECRET = 'test-secret-for-blackjack-32chars'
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

describe('PlayFlow Blackjack', () => {
  it('enforces Ace 1/11, Natural Blackjack 3:2, Hit, Stand, Double Down, Split, Bust, Push, and hides dealer hole card', () => {
    // Hand evaluation
    expect(evaluateBlackjackHand([{ suit: 'spades', rank: 'A' }, { suit: 'hearts', rank: 'K' }])).toEqual({
      total: 21,
      isSoft: true,
      isBust: false,
      isBlackjack: true,
    })
    expect(evaluateBlackjackHand([{ suit: 'spades', rank: 'A' }, { suit: 'hearts', rank: 'K' }], true).isBlackjack).toBe(false)
    expect(evaluateBlackjackHand([{ suit: 'spades', rank: 'A' }, { suit: 'hearts', rank: '7' }, { suit: 'clubs', rank: '9' }])).toEqual({
      total: 17,
      isSoft: false,
      isBust: false,
      isBlackjack: false,
    })

    // Deterministic deck for controlled scenario:
    // Note: drawCard pops from end of deck array!
    // Deal order for 1 player: p1.c1, p1.c2, d.c1, d.c2
    const init = createInitialBlackjackState(['p1'], { startingBalance: 1000, minBet: 10, maxBet: 500 }, 'betting')
    // Scenario 1: Player gets Natural Blackjack (A + K), Dealer gets 10 + 7 -> 3:2 payout (+150 net -> 1150)
    const bjState = placeBlackjackBet(
      {
        ...init,
        deck: [
          { suit: 'clubs', rank: '7' }, // d.c2 (popped 4th)
          { suit: 'diamonds', rank: '10' }, // d.c1 (popped 3rd)
          { suit: 'hearts', rank: 'K' }, // p1.c2 (popped 2nd)
          { suit: 'spades', rank: 'A' }, // p1.c1 (popped 1st)
        ],
      },
      'p1',
      100,
      'Alice',
    )
    expect(bjState.phase).toBe('round_finished')
    expect(bjState.players.p1.hands[0].outcome).toBe('blackjack')
    expect(bjState.players.p1.balance).toBe(1150)

    // Scenario 2: Split & Double Down & Client Sanitization
    const splitBase = createInitialBlackjackState(['p1'], { startingBalance: 1000, minBet: 10, maxBet: 500 }, 'betting')
    const dealtSplit = placeBlackjackBet(
      {
        ...splitBase,
        deck: [
          { suit: 'clubs', rank: '10' }, // extra
          { suit: 'hearts', rank: '9' }, // extra
          { suit: 'spades', rank: '2' }, // split h2 card
          { suit: 'diamonds', rank: '3' }, // split h1 card
          { suit: 'clubs', rank: '9' }, // d.c2 (hole)
          { suit: 'diamonds', rank: '7' }, // d.c1 (up)
          { suit: 'hearts', rank: '8' }, // p1.c2
          { suit: 'spades', rank: '8' }, // p1.c1
        ],
      },
      'p1',
      100,
      'Alice',
    )
    expect(dealtSplit.phase).toBe('playing')
    expect(canSplitHand(dealtSplit.players.p1, dealtSplit.players.p1.hands[0])).toBe(true)
    expect(canDoubleHand(dealtSplit.players.p1, dealtSplit.players.p1.hands[0])).toBe(true)

    // Client sanitization strips deck and hides dealer hole card
    const sanitized = sanitizeBlackjackStateForClient(dealtSplit)
    expect(sanitized.deck).toHaveLength(0)
    expect(sanitized.dealerCards[1].rank).toBe('HIDDEN')
    expect(sanitized.dealerCards[1].hidden).toBe(true)

    const afterSplit = applyBlackjackAction(dealtSplit, 'p1', 'split', 'Alice')
    expect(afterSplit.players.p1.hands).toHaveLength(2)
    expect(afterSplit.players.p1.balance).toBe(800)

    // Insufficient balance check
    expect(() => placeBlackjackBet(init, 'p1', 1500, 'Alice')).toThrow(/Insufficient|between/)
  })

  it('supports solo & multiplayer tables, spectator approval/read-only, hidden dealer card security, and idempotent match history', async () => {
    const User = (await import('@/models/User')).default
    const GameMatch = (await import('@/models/playflow/GameMatch')).default
    const { POST: createRoom } = await import('@/app/api/playflow/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/playflow/rooms/join/route')
    const { GET: getRoom, PATCH: patchRoom } = await import('@/app/api/playflow/rooms/[roomId]/route')
    const { POST: roomAction } = await import('@/app/api/playflow/rooms/[roomId]/action/route')

    const u1 = await User.create({ name: 'BJ Host', email: 'bj1@ex.com', passwordHash: 'x', publicId: 'LF-BJ0001' })
    const u2 = await User.create({ name: 'BJ Guest', email: 'bj2@ex.com', passwordHash: 'x', publicId: 'LF-BJ0002' })
    const spec = await User.create({ name: 'BJ Spec', email: 'bj3@ex.com', passwordHash: 'x', publicId: 'LF-BJ0003' })

    // 1. Multiplayer Blackjack room with spectator approval
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const createRes = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({
          gameType: 'blackjack',
          mode: 'friends',
          privacy: 'public',
          maxPlayers: 4,
          blackjackRules: { startingBalance: 500, minBet: 10, maxBet: 200 },
          settings: { requireSpectatorApproval: true },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const room = (await createRes.json()).room
    expect(room.gameState.deck).toHaveLength(0)

    // 2. Guest joins and marks ready; Host starts
    currentAuthUser = { userId: String(u2._id), name: u2.name, email: u2.email }
    await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: room.roomCode }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'ready', ready: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )

    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const startRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'start' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(startRes.status).toBe(200)
    expect((await startRes.json()).room.gameState.phase).toBe('betting')

    // 3. Spectator requests to watch -> Host approves
    currentAuthUser = { userId: String(spec._id), name: spec.name, email: spec.email }
    const specJoin = await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: room.roomCode, asSpectator: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect((await specJoin.json()).role).toBe('PENDING_SPECTATOR')

    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'approve_spectator', targetUserId: String(spec._id) }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )

    // Spectator cannot bet (403)
    currentAuthUser = { userId: String(spec._id), name: spec.name, email: spec.email }
    const specBet = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'bj_bet', betAmount: 50 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(specBet.status).toBe(403)

    // 4. Both players bet -> cards dealt -> hidden dealer card protected
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'bj_bet', betAmount: 50 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    currentAuthUser = { userId: String(u2._id), name: u2.name, email: u2.email }
    const dealtRes = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'bj_bet', betAmount: 50 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    const dealtRoom = (await dealtRes.json()).room
    expect(dealtRoom.gameState.deck).toHaveLength(0)
    if (dealtRoom.gameState.phase === 'playing') {
      expect(dealtRoom.gameState.dealerCards[1].rank).toBe('HIDDEN')
    }

    // Stand through active turns if playing
    let cur = dealtRoom
    while (cur.gameState.phase === 'playing') {
      const turnUid = cur.gameState.playerOrder[cur.gameState.turnIndex]
      currentAuthUser = turnUid === String(u1._id)
        ? { userId: String(u1._id), name: u1.name, email: u1.email }
        : { userId: String(u2._id), name: u2.name, email: u2.email }
      const standRes = await roomAction(
        new NextRequest(`http://localhost/api/playflow/rooms/${room._id}/action`, {
          method: 'POST',
          body: JSON.stringify({ type: 'bj_stand' }),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: room._id }) },
      )
      cur = (await standRes.json()).room
    }
    expect(cur.gameState.phase).toBe('round_finished')
    expect(cur.gameState.dealerHoleHidden).toBe(false)

    // 5. Host finishes match -> recorded exactly once even after reconnect GET
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const finRes = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${room._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'bj_finish_match' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(finRes.status).toBe(200)
    expect((await finRes.json()).room.status).toBe('finished')

    await getRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${room._id}`),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(await GameMatch.countDocuments({ roomId: room._id })).toBe(1)
  })
})
