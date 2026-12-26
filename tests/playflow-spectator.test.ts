import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

let currentAuthUser: { userId: string; name: string; email: string } | null = {
  userId: '',
  name: 'Spectator Test User',
  email: 'spec@example.com',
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
  process.env.SESSION_SECRET = 'test-secret-for-spectator-32chars'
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

const GAME_CASES = [
  {
    gameType: 'ludo' as const,
    forbiddenAction: { type: 'roll' },
  },
  {
    gameType: 'chess' as const,
    forbiddenAction: { type: 'chess_move', from: 'e2', to: 'e4' },
  },
  {
    gameType: 'tictactoe' as const,
    forbiddenAction: { type: 'xo_move', cell: 4 },
  },
  {
    gameType: 'property_tycoon' as const,
    forbiddenAction: { type: 'tycoon_roll' },
  },
]

describe('PlayFlow Universal Spectator Mode', () => {
  it.each(GAME_CASES)(
    'supports live spectating, read-only enforcement, reconnect, and leave for $gameType',
    async ({ gameType, forbiddenAction }) => {
      const User = (await import('@/models/User')).default
      const { POST: createRoom } = await import('@/app/api/playflow/rooms/route')
      const { POST: joinRoom } = await import('@/app/api/playflow/rooms/join/route')
      const { GET: getRoom, PATCH: patchRoom } = await import('@/app/api/playflow/rooms/[roomId]/route')
      const { POST: roomAction } = await import('@/app/api/playflow/rooms/[roomId]/action/route')

      const u1 = await User.create({
        name: `Host ${gameType}`,
        email: `host-${gameType}@example.com`,
        passwordHash: 'hash',
        publicId: `LF-H${gameType.slice(0, 4).toUpperCase()}1`,
      })
      const u2 = await User.create({
        name: `Player ${gameType}`,
        email: `player-${gameType}@example.com`,
        passwordHash: 'hash',
        publicId: `LF-P${gameType.slice(0, 4).toUpperCase()}2`,
      })
      const s1 = await User.create({
        name: `Spec1 ${gameType}`,
        email: `spec1-${gameType}@example.com`,
        passwordHash: 'hash',
        publicId: `LF-S${gameType.slice(0, 4).toUpperCase()}1`,
      })
      const s2 = await User.create({
        name: `Spec2 ${gameType}`,
        email: `spec2-${gameType}@example.com`,
        passwordHash: 'hash',
        publicId: `LF-S${gameType.slice(0, 4).toUpperCase()}2`,
      })

      // 1. Host creates a public multiplayer room
      currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
      const createRes = await createRoom(
        new NextRequest('http://localhost/api/playflow/rooms', {
          method: 'POST',
          body: JSON.stringify({
            gameType,
            mode: 'friends',
            privacy: 'public',
            maxPlayers: 2,
          }),
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      expect(createRes.status).toBe(201)
      const createdRoom = (await createRes.json()).room

      // 2. Player 2 joins and marks ready
      currentAuthUser = { userId: String(u2._id), name: u2.name, email: u2.email }
      const p2Join = await joinRoom(
        new NextRequest('http://localhost/api/playflow/rooms/join', {
          method: 'POST',
          body: JSON.stringify({ roomCode: createdRoom.roomCode }),
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      expect(p2Join.status).toBe(200)

      const p2Ready = await patchRoom(
        new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
          method: 'PATCH',
          body: JSON.stringify({ action: 'ready', ready: true }),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: createdRoom._id }) },
      )
      expect(p2Ready.status).toBe(200)

      // 3. Host starts match
      currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
      const startRes = await patchRoom(
        new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
          method: 'PATCH',
          body: JSON.stringify({ action: 'start' }),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: createdRoom._id }) },
      )
      expect(startRes.status).toBe(200)
      const startedPayload = await startRes.json()
      expect(startedPayload.room.status).toBe('playing')
      expect(startedPayload.room.players).toHaveLength(2)

      // 4. Two spectators join active match without occupying player slots
      currentAuthUser = { userId: String(s1._id), name: s1.name, email: s1.email }
      const s1Join = await joinRoom(
        new NextRequest('http://localhost/api/playflow/rooms/join', {
          method: 'POST',
          body: JSON.stringify({ roomCode: createdRoom.roomCode, asSpectator: true }),
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      expect(s1Join.status).toBe(200)
      const s1Data = await s1Join.json()
      expect(s1Data.isSpectator).toBe(true)
      expect(s1Data.room.players).toHaveLength(2)
      expect(s1Data.room.spectatorCount).toBe(1)

      currentAuthUser = { userId: String(s2._id), name: s2.name, email: s2.email }
      const s2Join = await joinRoom(
        new NextRequest('http://localhost/api/playflow/rooms/join', {
          method: 'POST',
          body: JSON.stringify({ roomCode: createdRoom.roomCode, asSpectator: true }),
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      expect(s2Join.status).toBe(200)
      const s2Data = await s2Join.json()
      expect(s2Data.isSpectator).toBe(true)
      expect(s2Data.room.players).toHaveLength(2)
      expect(s2Data.room.spectatorCount).toBe(2)

      // 5. Re-joining as the same spectator is idempotent (no duplicate spectators)
      const s2Rejoin = await joinRoom(
        new NextRequest('http://localhost/api/playflow/rooms/join', {
          method: 'POST',
          body: JSON.stringify({ roomCode: createdRoom.roomCode, asSpectator: true }),
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      expect(s2Rejoin.status).toBe(200)
      expect((await s2Rejoin.json()).room.spectatorCount).toBe(2)

      // 6. Spectator can read live room state via GET
      const s2Get = await getRoom(
        new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`),
        { params: Promise.resolve({ roomId: createdRoom._id }) },
      )
      expect(s2Get.status).toBe(200)
      const s2GetJson = await s2Get.json()
      expect(s2GetJson.isSpectator).toBe(true)
      expect(s2GetJson.room.status).toBe('playing')

      // 7. Spectator is strictly blocked (403) from performing game actions
      const actionRes = await roomAction(
        new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}/action`, {
          method: 'POST',
          body: JSON.stringify(forbiddenAction),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: createdRoom._id }) },
      )
      expect(actionRes.status).toBe(403)

      // 8. Spectator is strictly blocked (403) from mutating room via PATCH (ready/end_match/close_room)
      for (const badPatch of ['ready', 'end_match', 'close_room', 'rematch']) {
        const badPatchRes = await patchRoom(
          new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
            method: 'PATCH',
            body: JSON.stringify({ action: badPatch }),
            headers: { 'Content-Type': 'application/json' },
          }),
          { params: Promise.resolve({ roomId: createdRoom._id }) },
        )
        expect(badPatchRes.status).toBe(403)
      }

      // 9. Spectator heartbeat succeeds
      const hbRes = await patchRoom(
        new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
          method: 'PATCH',
          body: JSON.stringify({ action: 'heartbeat' }),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: createdRoom._id }) },
      )
      expect(hbRes.status).toBe(200)

      // 10. Spectator 1 leaves without affecting the active match or player slots
      currentAuthUser = { userId: String(s1._id), name: s1.name, email: s1.email }
      const leaveRes = await patchRoom(
        new NextRequest(`http://localhost/api/playflow/rooms/${createdRoom._id}`, {
          method: 'PATCH',
          body: JSON.stringify({ action: 'leave' }),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: createdRoom._id }) },
      )
      expect(leaveRes.status).toBe(200)
      const leaveJson = await leaveRes.json()
      expect(leaveJson.leftSpectator).toBe(true)
      expect(leaveJson.room.status).toBe('playing')
      expect(leaveJson.room.players).toHaveLength(2)
      expect(leaveJson.room.spectatorCount).toBe(1)
    },
  )

  it('enforces private room privacy against uninvited spectators', async () => {
    const User = (await import('@/models/User')).default
    const { POST: createRoom } = await import('@/app/api/playflow/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/playflow/rooms/join/route')
    const { GET: getRoom } = await import('@/app/api/playflow/rooms/[roomId]/route')

    const host = await User.create({
      name: 'Private Host',
      email: 'priv-host@example.com',
      passwordHash: 'hash',
      publicId: 'LF-PRIVH1',
    })
    const outsider = await User.create({
      name: 'Outsider',
      email: 'priv-outsider@example.com',
      passwordHash: 'hash',
      publicId: 'LF-PRIVO1',
    })

    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const createRes = await createRoom(
      new NextRequest('http://localhost/api/playflow/rooms', {
        method: 'POST',
        body: JSON.stringify({
          gameType: 'chess',
          mode: 'friends',
          privacy: 'private',
          maxPlayers: 2,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const privRoom = (await createRes.json()).room

    currentAuthUser = { userId: String(outsider._id), name: outsider.name, email: outsider.email }

    // Direct GET by roomId without being a player/spectator/invitee is forbidden
    const getRes = await getRoom(
      new NextRequest(`http://localhost/api/playflow/rooms/${privRoom._id}`),
      { params: Promise.resolve({ roomId: privRoom._id }) },
    )
    expect(getRes.status).toBe(403)

    // Joining by roomId (without roomCode or invitation) as spectator is forbidden
    const joinRes = await joinRoom(
      new NextRequest('http://localhost/api/playflow/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: privRoom._id, asSpectator: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(joinRes.status).toBe(403)
  })
})
