import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CHANCE_CARDS,
  COMMUNITY_CHEST_CARDS,
  TYCOON_BOARD_SPACES,
} from '@/lib/playflow/propertyTycoonBoard'
import {
  applyTycoonAuctionBid,
  applyTycoonAuctionPass,
  applyTycoonBuild,
  applyTycoonBuyProperty,
  applyTycoonDeclareBankruptcy,
  applyTycoonDeclineProperty,
  applyTycoonEndTurn,
  applyTycoonJailPay,
  applyTycoonMortgage,
  applyTycoonProposeTrade,
  applyTycoonRespondTrade,
  applyTycoonRoll,
  applyTycoonSellBuilding,
  applyTycoonUnmortgage,
  calculateSpaceRent,
  createInitialTycoonState,
} from '@/lib/playflow/propertyTycoonEngine'

let currentAuthUser: { userId: string; name: string; email: string } | null = {
  userId: '',
  name: 'Tycoon Player',
  email: 'tycoon@example.com',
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
  process.env.SESSION_SECRET = 'test-secret-for-tycoon-game-32chars!!'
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
  const collections = mongoose.connection.collections
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({})
  }
})

describe('Property Tycoon Board & Rules Engine', () => {
  it('defines all 40 spaces, 16 Chance & 16 Community Chest cards, and enforces dice, jail, auctions, even building, mortgages, trades & bankruptcy', () => {
    expect(TYCOON_BOARD_SPACES).toHaveLength(40)
    expect(CHANCE_CARDS).toHaveLength(16)
    expect(COMMUNITY_CHEST_CARDS).toHaveLength(16)

    let s = createInitialTycoonState(['u1', 'u2', 'u3'], undefined, 'playing')
    expect(s.players.u1.cash).toBe(1500)

    // Roll to space 1 (Old Creek Lane, $60) and buy
    s = applyTycoonRoll(s, 'u1', [1, 0]) // not doubles -> pos 1
    expect(s.turnPhase).toBe('awaiting_buy')
    s = applyTycoonBuyProperty(s, 'u1')
    expect(s.properties[1].ownerId).toBe('u1')
    expect(s.players.u1.cash).toBe(1440)
    s = applyTycoonEndTurn(s, 'u1')

    // u2 rolls to space 3 (Baltic Harbor, $60), declines -> Auction
    s = applyTycoonRoll(s, 'u2', [1, 2])
    s = applyTycoonDeclineProperty(s, 'u2')
    expect(s.turnPhase).toBe('awaiting_auction')
    s = applyTycoonAuctionBid(s, 'u1', 70)
    s = applyTycoonAuctionPass(s, 'u2')
    s = applyTycoonAuctionPass(s, 'u3')
    expect(s.properties[3].ownerId).toBe('u1')
    expect(s.players.u1.cash).toBe(1370)
    s = applyTycoonEndTurn(s, 'u2')

    // Monopoly rent is 2x base
    expect(calculateSpaceRent(s, 1, 5)).toBe(4)

    // Even-building rule on Brown group (1 & 3)
    s = applyTycoonBuild(s, 'u1', 1)
    expect(() => applyTycoonBuild(s, 'u1', 1)).toThrow() // must build on 3 next
    s = applyTycoonBuild(s, 'u1', 3)
    expect(calculateSpaceRent(s, 1, 5)).toBe(10)

    // Sell buildings before mortgaging
    expect(() => applyTycoonMortgage(s, 'u1', 1)).toThrow()
    s = applyTycoonSellBuilding(s, 'u1', 1)
    s = applyTycoonSellBuilding(s, 'u1', 3)
    s = applyTycoonMortgage(s, 'u1', 1)
    expect(s.properties[1].mortgaged).toBe(true)
    expect(calculateSpaceRent(s, 1, 5)).toBe(0)
    s = applyTycoonUnmortgage(s, 'u1', 1)
    expect(s.properties[1].mortgaged).toBe(false)

    // Trade property 1 from u1 to u2 for $100
    s = applyTycoonProposeTrade(s, 'u1', {
      toUserId: 'u2',
      offerCash: 0,
      offerProperties: [1],
      offerJailCards: 0,
      requestCash: 100,
      requestProperties: [],
      requestJailCards: 0,
    })
    const tradeId = s.trades[0].id
    s = applyTycoonRespondTrade(s, 'u2', tradeId, 'accept')
    expect(s.properties[1].ownerId).toBe('u2')

    // Three consecutive doubles sends u3 to Jail
    s = applyTycoonRoll(s, 'u3', [2, 2])
    if (s.turnPhase === 'awaiting_buy') s = applyTycoonBuyProperty(s, 'u3')
    s = applyTycoonRoll(s, 'u3', [3, 3])
    if (s.turnPhase === 'awaiting_buy') s = applyTycoonBuyProperty(s, 'u3')
    s = applyTycoonRoll(s, 'u3', [4, 4])
    expect(s.players.u3.inJail).toBe(true)
    expect(s.players.u3.position).toBe(10)
    s = applyTycoonEndTurn(s, 'u3')

    // u1 pays bail if in jail (test jail pay)
    s = { ...s, players: { ...s.players, u1: { ...s.players.u1, inJail: true } }, turnIndex: 0, turnPhase: 'awaiting_roll' }
    s = applyTycoonJailPay(s, 'u1')
    expect(s.players.u1.inJail).toBe(false)

    // Bankruptcy eliminates u2 and u3 -> u1 wins
    s = applyTycoonDeclareBankruptcy(s, 'u2')
    s = applyTycoonDeclareBankruptcy(s, 'u3')
    expect(s.phase).toBe('finished')
    expect(s.winnerId).toBe('u1')
  })
})

describe('Property Tycoon Multiplayer (2–8 Players) & Stats API', () => {
  it('supports solo AI (8 players), 8-player multiplayer room creation/join, disconnect/reconnect, match history, and profile stats', async () => {
    const User = (await import('@/models/User')).default
    const GameRoom = (await import('@/models/playflow/GameRoom')).default
    const { POST: createRoom } = await import('@/app/api/playflow/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/playflow/rooms/join/route')
    const { PATCH: patchRoom } = await import('@/app/api/playflow/rooms/[roomId]/route')
    const { POST: roomAction } = await import('@/app/api/playflow/rooms/[roomId]/action/route')
    const { GET: getHistory } = await import('@/app/api/playflow/history/route')
    const { GET: getProfile } = await import('@/app/api/playflow/profile/route')

    const users = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        User.create({
          name: `Tycoon ${i + 1}`,
          email: `tycoon${i + 1}@example.com`,
          passwordHash: 'h',
          emailVerified: true,
        }),
      ),
    )

    // 1. Solo 8-player room (1 human + 7 AI)
    currentAuthUser = { userId: String(users[0]._id), name: users[0].name, email: users[0].email }
    const soloRes = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameType: 'property_tycoon', mode: 'solo', aiCount: 7, aiDifficulty: 'hard' }),
      }),
    )
    expect(soloRes.status).toBe(201)
    const soloRoom = (await soloRes.json()).room
    expect(soloRoom.players).toHaveLength(8)

    // 2. 8-player multiplayer room + join + ready + start
    const mpRes = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameType: 'property_tycoon', mode: 'friends', privacy: 'public', maxPlayers: 8 }),
      }),
    )
    expect(mpRes.status).toBe(201)
    const mpRoom = (await mpRes.json()).room

    for (const guest of users.slice(1)) {
      currentAuthUser = { userId: String(guest._id), name: guest.name, email: guest.email }
      const j = await joinRoom(
        new NextRequest('http://localhost/api/playflow/rooms/join', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ roomCode: mpRoom.roomCode }),
        }),
      )
      expect(j.status).toBe(200)
      await patchRoom(
        new NextRequest(`http://localhost/api/playflow/rooms/${mpRoom._id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'ready', ready: true }),
        }),
        { params: Promise.resolve({ roomId: mpRoom._id }) },
      )
    }

    currentAuthUser = { userId: String(users[0]._id), name: users[0].name, email: users[0].email }
    const startRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${mpRoom._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      }),
      { params: Promise.resolve({ roomId: mpRoom._id }) },
    )
    expect(startRes.status).toBe(200)
    expect((await startRes.json()).room.players).toHaveLength(8)

    // Disconnect & Reconnect for guest 2
    currentAuthUser = { userId: String(users[1]._id), name: users[1].name, email: users[1].email }
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${mpRoom._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'leave' }),
      }),
      { params: Promise.resolve({ roomId: mpRoom._id }) },
    )
    expect(
      (
        await joinRoom(
          new NextRequest('http://localhost/api/playflow/rooms/join', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ roomId: mpRoom._id }),
          }),
        )
      ).status,
    ).toBe(200)

    // Eliminate all but user 0 to verify match completion + history + profile stats
    const dbRoom = await GameRoom.findById(mpRoom._id)
    for (const loser of users.slice(1, 7)) {
      dbRoom!.gameState = applyTycoonDeclareBankruptcy(dbRoom!.gameState as never, String(loser._id))
    }
    dbRoom!.markModified('gameState')
    await dbRoom!.save()

    currentAuthUser = { userId: String(users[7]._id), name: users[7].name, email: users[7].email }
    const winRes = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${mpRoom._id}/action`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'tycoon_declare_bankruptcy' }),
      }),
      { params: Promise.resolve({ roomId: mpRoom._id }) },
    )
    expect(winRes.status).toBe(200)
    const finishedRoom = (await winRes.json()).room
    expect(finishedRoom.status).toBe('finished')
    expect(finishedRoom.gameState.winnerId).toBe(String(users[0]._id))

    currentAuthUser = { userId: String(users[0]._id), name: users[0].name, email: users[0].email }
    const hist = await (
      await getHistory(new NextRequest('http://localhost/api/playflow/history?gameType=property_tycoon'))
    ).json()
    expect(hist.matches).toHaveLength(1)
    expect(hist.matches[0].gameName).toBe('Property Tycoon')

    const prof = await (await getProfile()).json()
    expect(prof.stats.tycoon.totalMatches).toBe(1)
    expect(prof.stats.tycoon.wins).toBe(1)
  })
})
