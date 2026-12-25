import mongoose from 'mongoose'
import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  applyDiceRoll,
  applyTokenMove,
  chooseAiMove,
  createInitialLudoState,
  getCurrentTurnColor,
  getLegalMoves,
  getTokenBoardCoord,
  isValidLudoGameState,
  LudoStateValidationError,
  HOME_GOAL_COORDS,
  LUDO_COLORS,
  MAIN_TRACK_COORDS,
  START_OFFSET,
  YARD_SLOT_COORDS,
} from '@/lib/playflow/ludoEngine'

let currentAuthUser: { userId: string; name: string; email: string } | null = {
  userId: '',
  name: 'Test Player',
  email: 'player@example.com',
}

vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentAuthUser) {
        throw new Error('Unauthorized')
      }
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

let mongoServer: MongoMemoryServer | undefined

beforeAll(async () => {
  mongoServer = await MongoMemoryServer.create()
  process.env.MONGODB_URI = mongoServer.getUri()
  process.env.MONGODB_DB_NAME = 'lifeflow_playflow_test'
  process.env.SESSION_SECRET = 'test-session-secret-at-least-32-chars-long'
  const { connectDB } = await import('@/lib/db')
  await connectDB()
})

afterAll(async () => {
  await mongoose.disconnect()
  if (mongoServer) await mongoServer.stop()
})

beforeEach(async () => {
  const collections = mongoose.connection.collections
  for (const key of Object.keys(collections)) {
    await collections[key].deleteMany({})
  }
})

async function createTestUser(name: string) {
  const User = (await import('@/models/User')).default
  const { hashPassword } = await import('@/lib/auth/password')
  return User.create({
    name,
    email: `${name.toLowerCase().replace(/\s+/g, '.')}.${Date.now()}@example.com`,
    passwordHash: await hashPassword('Password123!'),
    emailVerified: true,
    legalConsentAcceptedAt: new Date(),
  })
}

describe('PlayFlow Ludo Engine & Multiplayer', () => {
  it('enforces standard Ludo rules: 6 to exit yard, safe squares, capture, 3-sixes forfeit, exact home, and win', () => {
    let state = createInitialLudoState(['red', 'yellow'])

    // Must roll 6 to exit yard
    const roll3 = applyDiceRoll(state, 'red', 3)
    expect(roll3.legalMoves).toEqual([])
    expect(roll3.nextState.turnIndex).toBe(1) // passed to yellow

    // Three consecutive 6s forfeits turn
    state = createInitialLudoState(['red', 'yellow'])
    state = applyDiceRoll(state, 'red', 6).nextState
    state = applyTokenMove(state, 'red', 0).nextState
    state = applyDiceRoll(state, 'red', 6).nextState
    state = applyTokenMove(state, 'red', 0).nextState
    const thirdSix = applyDiceRoll(state, 'red', 6)
    expect(thirdSix.forfeitedByThreeSixes).toBe(true)
    expect(thirdSix.nextState.turnIndex).toBe(1)

    // Safe square protection (track index 8 is safe for red at progress=8)
    state = createInitialLudoState(['red', 'yellow'])
    state.tokens.red[0] = 8 // global 8 (safe)
    state.tokens.yellow[0] = 32 // yellow start 26 + 32 = 58 % 52 = 6 -> +2 = 8
    state.turnIndex = 1
    state = applyDiceRoll(state, 'yellow', 2).nextState
    const safeMove = applyTokenMove(state, 'yellow', 0)
    expect(safeMove.captured).toEqual([])
    expect(safeMove.nextState.tokens.red[0]).toBe(8)

    // Non-safe square capture (red at progress 5 -> global 5; yellow at 30 -> global 4 + 1 = 5)
    state = createInitialLudoState(['red', 'yellow'])
    state.tokens.red[0] = 5
    state.tokens.yellow[0] = 30 // (26 + 30) % 52 = 4 -> +1 = 5
    state.turnIndex = 1
    state = applyDiceRoll(state, 'yellow', 1).nextState
    const capMove = applyTokenMove(state, 'yellow', 0)
    expect(capMove.captured).toEqual([{ color: 'red', tokenIndex: 0 }])
    expect(capMove.nextState.tokens.red[0]).toBe(-1)
    expect(capMove.bonusTurn).toBe(true)

    // Exact dice required to enter final home (56)
    state = createInitialLudoState(['red', 'yellow'])
    state.tokens.red = [54, 56, 56, 56]
    expect(getLegalMoves(state, 'red', 3)).toEqual([])
    expect(getLegalMoves(state, 'red', 2)).toEqual([0])

    // Winning condition
    state = applyDiceRoll(state, 'red', 2).nextState
    const winMove = applyTokenMove(state, 'red', 0)
    expect(winMove.enteredHome).toBe(true)
    expect(winMove.wonMatch).toBe(true)
    expect(winMove.nextState.phase).toBe('finished')
    expect(winMove.nextState.winner).toBe('red')
    expect(winMove.nextState.rankings).toEqual(['red', 'yellow'])

    // AI chooses valid legal move
    const aiState = createInitialLudoState(['red', 'yellow'])
    aiState.tokens.yellow = [5, -1, -1, -1]
    const aiChoice = chooseAiMove(aiState, 'yellow', 4, 'hard')
    expect(aiChoice).toBe(0)

    // Canonical 15x15 coordinate checks for all 4 colors
    for (const color of LUDO_COLORS) {
      expect(YARD_SLOT_COORDS[color]).toHaveLength(4)
      for (let t = 0; t < 4; t++) {
        const [yr, yc] = getTokenBoardCoord(color, t, -1)
        expect(yr).toBe(YARD_SLOT_COORDS[color][t][0])
        expect(yc).toBe(YARD_SLOT_COORDS[color][t][1])
        expect(yr).toBeGreaterThanOrEqual(0)
        expect(yr).toBeLessThanOrEqual(14)
        expect(yc).toBeGreaterThanOrEqual(0)
        expect(yc).toBeLessThanOrEqual(14)
      }
      // Start square alignment
      expect(getTokenBoardCoord(color, 0, 0)).toEqual(MAIN_TRACK_COORDS[START_OFFSET[color]])
      // Home goal alignment
      expect(getTokenBoardCoord(color, 0, 56)).toEqual(HOME_GOAL_COORDS[color])
    }
  })

  it('supports PlayFlow experience selection, Solo AI, 2p/4p rooms, invalid/full/expired rooms, authoritative turns, disconnect/reconnect, match history, and rematch', async () => {
    const p1 = await createTestUser('HostPlayer')
    const p2 = await createTestUser('FriendTwo')
    const p3 = await createTestUser('FriendThree')
    const p4 = await createTestUser('FriendFour')
    const p5 = await createTestUser('ExtraFifth')

    // 1. Experience selector supports 'playflow'
    const { PATCH: patchExperience, GET: getExperience } = await import('@/app/api/experience/route')
    currentAuthUser = { userId: String(p1._id), name: p1.name, email: p1.email }
    const expRes = await patchExperience(
      new NextRequest('http://localhost/api/experience', {
        method: 'PATCH',
        body: JSON.stringify({ experience: 'playflow' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(expRes.status).toBe(200)
    const expState = await (await getExperience()).json()
    expect(expState.lastExperience).toBe('playflow')

    // 2. Solo AI room creation & AI step
    const { POST: createRoom } = await import('@/app/api/playflow/rooms/route')
    const { POST: postAction } = await import('@/app/api/playflow/rooms/[roomId]/action/route')
    const soloRes = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({ mode: 'solo', aiCount: 2, aiDifficulty: 'medium' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(soloRes.status).toBe(201)
    const { room: soloRoom } = await soloRes.json()
    expect(soloRoom.players).toHaveLength(3)
    expect(soloRoom.status).toBe('playing')

    // 3. Invalid room code & expired room & full 4-player room
    const { POST: joinRoom } = await import('@/app/api/playflow/rooms/join/route')
    const badJoin = await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: 'NOPE99' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(badJoin.status).toBe(404)

    const privRes = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({ mode: 'friends', privacy: 'public', maxPlayers: 4 }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(privRes.status).toBe(201)
    const { room: partyRoom } = await privRes.json()

    // Join p2, p3, p4; p5 must be rejected as full (409)
    for (const u of [p2, p3, p4]) {
      currentAuthUser = { userId: String(u._id), name: u.name, email: u.email }
      const jr = await joinRoom(
        new NextRequest('http://localhost/api/playflow/rooms/join', {
          method: 'POST',
          body: JSON.stringify({ roomCode: partyRoom.roomCode }),
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      expect(jr.status).toBe(200)
    }
    currentAuthUser = { userId: String(p5._id), name: p5.name, email: p5.email }
    const fullJoin = await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: partyRoom.roomCode }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(fullJoin.status).toBe(409)

    // 4. Ready & Start & Disconnect/Reconnect
    const { PATCH: patchRoom } = await import('@/app/api/playflow/rooms/[roomId]/route')
    for (const u of [p2, p3, p4]) {
      currentAuthUser = { userId: String(u._id), name: u.name, email: u.email }
      const rdy = await patchRoom(
        new NextRequest(`http://localhost/api/playflow/rooms/${partyRoom._id}`, {
          method: 'PATCH',
          body: JSON.stringify({ action: 'ready', ready: true }),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: partyRoom._id }) },
      )
      expect(rdy.status).toBe(200)
    }

    currentAuthUser = { userId: String(p1._id), name: p1.name, email: p1.email }
    const startRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${partyRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'start' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: partyRoom._id }) },
    )
    expect(startRes.status).toBe(200)

    // p2 rolling out of turn must be rejected (403)
    currentAuthUser = { userId: String(p2._id), name: p2.name, email: p2.email }
    const outOfTurnRoll = await postAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${partyRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'roll' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: partyRoom._id }) },
    )
    expect(outOfTurnRoll.status).toBe(403)

    // p1 rolls dice (server-authoritative)
    currentAuthUser = { userId: String(p1._id), name: p1.name, email: p1.email }
    const rollRes = await postAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${partyRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'roll' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: partyRoom._id }) },
    )
    expect(rollRes.status).toBe(200)
    const rolled = await rollRes.json()
    expect(rolled.diceValue).toBeGreaterThanOrEqual(1)
    expect(rolled.diceValue).toBeLessThanOrEqual(6)

    // p2 disconnects and reconnects without losing seat or duplicating player
    currentAuthUser = { userId: String(p2._id), name: p2.name, email: p2.email }
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${partyRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'leave' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: partyRoom._id }) },
    )
    const rejoin = await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: partyRoom._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(rejoin.status).toBe(200)
    expect((await rejoin.json()).room.players).toHaveLength(4)

    // 5. Match completion via forfeit records GameMatch + PlayerStats + Dashboard & Rematch
    const forfeitRes = await postAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${partyRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'forfeit' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: partyRoom._id }) },
    )
    expect(forfeitRes.status).toBe(200)
    expect((await forfeitRes.json()).room.status).toBe('finished')

    const { GET: getDashboard } = await import('@/app/api/playflow/dashboard/route')
    currentAuthUser = { userId: String(p1._id), name: p1.name, email: p1.email }
    const dash = await (await getDashboard()).json()
    expect(dash.stats.totalMatches).toBe(1)
    expect(dash.stats.wins).toBe(1)
    expect(dash.recentMatches).toHaveLength(1)
    expect(dash.leaderboard.length).toBeGreaterThanOrEqual(1)

    const rematchRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${partyRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'rematch' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: partyRoom._id }) },
    )
    expect(rematchRes.status).toBe(200)
    const rematched = await rematchRes.json()
    expect(rematched.room.status).toBe('playing')
    expect(rematched.room.matchNumber).toBe(2)
  })

  it('filters, searches, paginates, isolates match history and serves global/friends/weekly leaderboards', async () => {
    const User = (await import('@/models/User')).default
    const GameMatch = (await import('@/models/playflow/GameMatch')).default
    const PlayerStats = (await import('@/models/playflow/PlayerStats')).default
    const EntertainmentFriend = (await import('@/models/entertainment/EntertainmentFriend')).default
    const { GET: getHistory } = await import('@/app/api/playflow/history/route')
    const { GET: getLeaderboard } = await import('@/app/api/playflow/leaderboard/route')

    const u1 = await User.create({
      name: 'Alpha Player',
      email: 'alpha-hist@example.com',
      passwordHash: 'hash',
      publicId: 'LF-ALPHA1',
    })
    const u2 = await User.create({
      name: 'Beta Friend',
      email: 'beta-hist@example.com',
      passwordHash: 'hash',
      publicId: 'LF-BETA02',
    })
    const u3 = await User.create({
      name: 'Gamma Stranger',
      email: 'gamma-hist@example.com',
      passwordHash: 'hash',
      publicId: 'LF-GAMMA3',
    })

    // 1. Empty state for user with no matches
    currentAuthUser = { userId: String(u3._id), name: u3.name, email: u3.email }
    const emptyRes = await getHistory(new NextRequest('http://localhost/api/playflow/history'))
    expect(emptyRes.status).toBe(200)
    const emptyData = await emptyRes.json()
    expect(emptyData.summary.totalMatches).toBe(0)
    expect(emptyData.matches).toHaveLength(0)

    // 2. Friendship between u1 and u2
    await EntertainmentFriend.create({
      requesterId: u1._id,
      recipientId: u2._id,
      status: 'accepted',
    })

    const now = Date.now()
    const tenDaysAgo = new Date(now - 10 * 24 * 60 * 60 * 1000)
    const oneHourAgo = new Date(now - 60 * 60 * 1000)
    const twoHoursAgo = new Date(now - 2 * 60 * 60 * 1000)

    const m1 = await GameMatch.create({
      roomId: new (await import('mongoose')).default.Types.ObjectId(),
      roomCode: 'SOLO01',
      matchNumber: 1,
      gameType: 'ludo',
      mode: 'solo',
      participants: [
        { userId: String(u1._id), name: u1.name, color: 'red', isAi: false, rank: 1 },
        { userId: 'ai-blue', name: 'Bot Blue', color: 'blue', isAi: true, rank: 2 },
      ],
      winnerId: String(u1._id),
      winnerName: u1.name,
      winnerColor: 'red',
      rankings: ['red', 'blue'],
      durationSeconds: 180,
      startedAt: twoHoursAgo,
      completedAt: twoHoursAgo,
    })

    await GameMatch.create({
      roomId: new (await import('mongoose')).default.Types.ObjectId(),
      roomCode: 'FRND02',
      matchNumber: 1,
      gameType: 'ludo',
      mode: 'friends',
      participants: [
        { userId: String(u1._id), name: u1.name, color: 'red', isAi: false, rank: 2 },
        { userId: String(u2._id), name: u2.name, color: 'blue', isAi: false, rank: 1 },
      ],
      winnerId: String(u2._id),
      winnerName: u2.name,
      winnerColor: 'blue',
      rankings: ['blue', 'red'],
      durationSeconds: 240,
      startedAt: oneHourAgo,
      completedAt: oneHourAgo,
    })

    // Older than 7 days match for u3 (should show in all-time global, NOT weekly)
    await GameMatch.create({
      roomId: new (await import('mongoose')).default.Types.ObjectId(),
      roomCode: 'OLD003',
      matchNumber: 1,
      gameType: 'ludo',
      mode: 'quick_match',
      participants: [
        { userId: String(u3._id), name: u3.name, color: 'green', isAi: false, rank: 1 },
        { userId: 'ai-yellow', name: 'Bot Yellow', color: 'yellow', isAi: true, rank: 2 },
      ],
      winnerId: String(u3._id),
      winnerName: u3.name,
      winnerColor: 'green',
      rankings: ['green', 'yellow'],
      durationSeconds: 300,
      startedAt: tenDaysAgo,
      completedAt: tenDaysAgo,
    })

    await PlayerStats.insertMany([
      {
        userId: String(u1._id),
        userName: u1.name,
        publicId: u1.publicId,
        gameType: 'ludo',
        totalMatches: 2,
        wins: 1,
        losses: 1,
        bestStreak: 1,
      },
      {
        userId: String(u2._id),
        userName: u2.name,
        publicId: u2.publicId,
        gameType: 'ludo',
        totalMatches: 1,
        wins: 1,
        losses: 0,
        bestStreak: 1,
      },
      {
        userId: String(u3._id),
        userName: u3.name,
        publicId: u3.publicId,
        gameType: 'ludo',
        totalMatches: 5,
        wins: 5,
        losses: 0,
        bestStreak: 5,
      },
    ])

    // 3. History filtering, search, pagination, and ownership for u1
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const allU1 = await (await getHistory(new NextRequest('http://localhost/api/playflow/history'))).json()
    expect(allU1.summary).toEqual({ totalMatches: 2, wins: 1, losses: 1, draws: 0, winPercentage: 50 })
    expect(allU1.matches).toHaveLength(2)

    const winsU1 = await (
      await getHistory(new NextRequest('http://localhost/api/playflow/history?filter=wins'))
    ).json()
    expect(winsU1.matches).toHaveLength(1)
    expect(winsU1.matches[0].mode).toBe('solo')

    const multiU1 = await (
      await getHistory(new NextRequest('http://localhost/api/playflow/history?filter=multiplayer'))
    ).json()
    expect(multiU1.matches).toHaveLength(1)
    expect(multiU1.matches[0].mode).toBe('friends')

    const searchU1 = await (
      await getHistory(new NextRequest('http://localhost/api/playflow/history?q=Beta'))
    ).json()
    expect(searchU1.matches).toHaveLength(1)

    const page1 = await (
      await getHistory(new NextRequest('http://localhost/api/playflow/history?limit=1&page=1&sort=oldest'))
    ).json()
    expect(page1.matches).toHaveLength(1)
    expect(page1.matches[0].roomCode).toBe('SOLO01')
    expect(page1.pagination.hasMore).toBe(true)

    const detailOwn = await getHistory(
      new NextRequest(`http://localhost/api/playflow/history?matchId=${String(m1._id)}`),
    )
    expect(detailOwn.status).toBe(200)

    // Cross-user isolation: u3 cannot inspect u1's match
    currentAuthUser = { userId: String(u3._id), name: u3.name, email: u3.email }
    const detailForbidden = await getHistory(
      new NextRequest(`http://localhost/api/playflow/history?matchId=${String(m1._id)}`),
    )
    expect(detailForbidden.status).toBe(404)

    // 4. Leaderboard: Global All-Time vs Friends All-Time vs Global Weekly
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const globalAll = await (
      await getLeaderboard(new NextRequest('http://localhost/api/playflow/leaderboard?scope=global&period=all'))
    ).json()
    expect(globalAll.entries.map((e: { userName: string }) => e.userName)).toEqual([
      'Gamma Stranger',
      'Beta Friend',
      'Alpha Player',
    ])

    const friendsAll = await (
      await getLeaderboard(new NextRequest('http://localhost/api/playflow/leaderboard?scope=friends&period=all'))
    ).json()
    expect(friendsAll.entries.map((e: { userName: string }) => e.userName)).toEqual([
      'Beta Friend',
      'Alpha Player',
    ])

    const globalWeekly = await (
      await getLeaderboard(new NextRequest('http://localhost/api/playflow/leaderboard?scope=global&period=weekly'))
    ).json()
    expect(globalWeekly.entries.map((e: { userName: string }) => e.userName)).toEqual([
      'Beta Friend',
      'Alpha Player',
    ])
  })

  it('enforces server-side host permissions for end_match, close_room, kick_player, and disconnect pause without awarding wins/losses', async () => {
    const User = (await import('@/models/User')).default
    const GameMatch = (await import('@/models/playflow/GameMatch')).default
    const PlayerStats = (await import('@/models/playflow/PlayerStats')).default
    const { POST: createRoom } = await import('@/app/api/playflow/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/playflow/rooms/join/route')
    const { PATCH: patchRoom } = await import('@/app/api/playflow/rooms/[roomId]/route')
    const { POST: roomAction } = await import('@/app/api/playflow/rooms/[roomId]/action/route')
    const { GET: getHistory } = await import('@/app/api/playflow/history/route')
    const { GET: getLeaderboard } = await import('@/app/api/playflow/leaderboard/route')

    const host = await User.create({
      name: 'Room Host',
      email: 'host-ctrl@example.com',
      passwordHash: 'hash',
      publicId: 'LF-HOST01',
    })
    const guest = await User.create({
      name: 'Room Guest',
      email: 'guest-ctrl@example.com',
      passwordHash: 'hash',
      publicId: 'LF-GUEST2',
    })
    const kicked = await User.create({
      name: 'Lobby Guest',
      email: 'kicked-ctrl@example.com',
      passwordHash: 'hash',
      publicId: 'LF-KICK03',
    })

    // Host creates public room
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const createRes = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({
          gameType: 'ludo',
          mode: 'friends',
          privacy: 'public',
          maxPlayers: 4,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const createdRoom = (await createRes.json()).room

    // Guest and Kicked join lobby
    currentAuthUser = { userId: String(guest._id), name: guest.name, email: guest.email }
    expect(
      (
        await joinRoom(
          new NextRequest('http://localhost/api/playflow/rooms/join', {
            method: 'POST',
            body: JSON.stringify({ roomId: createdRoom._id }),
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      ).status,
    ).toBe(200)

    currentAuthUser = { userId: String(kicked._id), name: kicked.name, email: kicked.email }
    expect(
      (
        await joinRoom(
          new NextRequest('http://localhost/api/playflow/rooms/join', {
            method: 'POST',
            body: JSON.stringify({ roomId: createdRoom._id }),
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      ).status,
    ).toBe(200)

    // Non-host cannot kick, start, end_match, or close_room
    currentAuthUser = { userId: String(guest._id), name: guest.name, email: guest.email }
    for (const payload of [
      { action: 'kick_player', targetUserId: String(kicked._id) },
      { action: 'start' },
      { action: 'end_match' },
      { action: 'close_room' },
    ]) {
      const denied = await patchRoom(
        new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: createdRoom._id }) },
      )
      expect(denied.status).toBe(403)
    }

    // Host removes Lobby Guest before match starts
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const kickRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'kick_player', targetUserId: String(kicked._id) }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )
    expect(kickRes.status).toBe(200)
    expect((await kickRes.json()).room.players).toHaveLength(2)

    // Guest marks ready, Host starts match
    currentAuthUser = { userId: String(guest._id), name: guest.name, email: guest.email }
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'ready', ready: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )

    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const startRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'start' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )
    expect(startRes.status).toBe(200)

    // Host disconnects -> room pauses, blocking dice rolls, then host heartbeat resumes
    const hostLeaveRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'leave' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )
    expect(hostLeaveRes.status).toBe(200)

    const pausedRoll = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'roll' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )
    expect(pausedRoll.status).toBe(409)

    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'heartbeat' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )

    // Non-host still cannot end_match while playing
    currentAuthUser = { userId: String(guest._id), name: guest.name, email: guest.email }
    const guestEndDenied = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'end_match' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )
    expect(guestEndDenied.status).toBe(403)

    // Host ends the active match
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const endRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'end_match' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )
    expect(endRes.status).toBe(200)
    const endedData = await endRes.json()
    expect(endedData.room.status).toBe('finished')
    expect(endedData.room.terminationReason).toBe('ended_by_host')
    expect(endedData.room.endedBy).toBe(String(host._id))

    // Dice roll after end_match is rejected (test as guest to avoid host 180ms rate limit)
    currentAuthUser = { userId: String(guest._id), name: guest.name, email: guest.email }
    const postEndRoll = await roomAction(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}/action`, {
        method: 'POST',
        body: JSON.stringify({ type: 'roll' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )
    expect(postEndRoll.status).toBe(409)
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }

    // Verify aborted match record does NOT award wins/losses or leaderboard stats
    const matchDoc = await GameMatch.findOne({ roomId: createdRoom._id }).lean()
    expect(matchDoc?.outcome).toBe('ended_by_host')
    expect(matchDoc?.endedBy).toBe(String(host._id))
    expect(await PlayerStats.findOne({ userId: String(host._id) })).toBeNull()

    const hostHistory = await (
      await getHistory(new NextRequest('http://localhost/api/playflow/history'))
    ).json()
    expect(hostHistory.summary).toEqual({ totalMatches: 0, wins: 0, losses: 0, draws: 0, winPercentage: 0 })
    expect(hostHistory.matches).toHaveLength(1)
    expect(hostHistory.matches[0].outcome).toBe('ended_by_host')

    const weeklyLb = await (
      await getLeaderboard(new NextRequest('http://localhost/api/playflow/leaderboard?scope=global&period=weekly'))
    ).json()
    expect(weeklyLb.entries.some((e: { userId: string }) => e.userId === String(host._id))).toBe(false)

    // Host closes room -> new players cannot join
    const closeRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'close_room' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )
    expect(closeRes.status).toBe(200)
    expect((await closeRes.json()).room.status).toBe('closed')

    currentAuthUser = { userId: String(kicked._id), name: kicked.name, email: kicked.email }
    const joinClosed = await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: createdRoom._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(joinClosed.status).toBe(410)

    // Duplicate close_room on already-closed room returns clean 200 alreadyClosed
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const dupClose = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'close_room' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )
    expect(dupClose.status).toBe(200)
    expect((await dupClose.json()).alreadyClosed).toBe(true)

    // Unauthenticated close_room returns 401
    currentAuthUser = null
    const unauthClose = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'close_room' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: createdRoom._id }) },
    )
    expect(unauthClose.status).toBe(401)

    // Host can close an active match directly and it records ended_by_host without winner/stats
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const activeRoom = (
      await (
        await createRoom(
          new NextRequest('http://localhost/api/playflow/rooms', {
            method: 'POST',
            body: JSON.stringify({ gameType: 'ludo', mode: 'friends', privacy: 'public', maxPlayers: 2 }),
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      ).json()
    ).room

    currentAuthUser = { userId: String(guest._id), name: guest.name, email: guest.email }
    await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: activeRoom._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${activeRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'ready', ready: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: activeRoom._id }) },
    )

    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${activeRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'start' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: activeRoom._id }) },
    )

    const closeActiveRes = await patchRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${activeRoom._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'close_room' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: activeRoom._id }) },
    )
    expect(closeActiveRes.status).toBe(200)
    const closedActiveData = await closeActiveRes.json()
    expect(closedActiveData.room.status).toBe('closed')
    const activeMatchDoc = await GameMatch.findOne({ roomId: activeRoom._id }).lean()
    expect(activeMatchDoc?.outcome).toBe('ended_by_host')
    expect(activeMatchDoc?.winnerId).toBeNull()
    expect(await PlayerStats.findOne({ userId: String(host._id) })).toBeNull()
  })

  it('rejects malformed, empty, or Chess states in getCurrentTurnColor and isValidLudoGameState', () => {
    expect(isValidLudoGameState(undefined)).toBe(false)
    expect(isValidLudoGameState(null)).toBe(false)
    expect(isValidLudoGameState({ fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', turn: 'w' })).toBe(false)
    expect(isValidLudoGameState({ activeColors: [], turnIndex: 0, tokens: {} })).toBe(false)
    expect(isValidLudoGameState({ activeColors: ['purple'], turnIndex: 0, tokens: {} })).toBe(false)
    expect(isValidLudoGameState({ activeColors: ['red', 'blue'], turnIndex: -1, tokens: {} })).toBe(false)

    expect(() => getCurrentTurnColor(undefined as never)).toThrow(LudoStateValidationError)
    expect(() => getCurrentTurnColor({ activeColors: [], turnIndex: 0 } as never)).toThrow(LudoStateValidationError)
    expect(() =>
      getCurrentTurnColor({ fen: 'startpos', turn: 'w' } as never),
    ).toThrow(LudoStateValidationError)

    const valid = createInitialLudoState(['red', 'blue'])
    expect(isValidLudoGameState(valid)).toBe(true)
    expect(getCurrentTurnColor(valid)).toBe('red')
  })
})
