import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

let currentAuthUser: { userId: string; name: string; email: string } | null = null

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
  process.env.SESSION_SECRET = 'test-secret-for-playflow-profile-32!!'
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

describe('PlayFlow Profile API', () => {
  it('returns 401 when unauthenticated or session userId is invalid', async () => {
    const { GET } = await import('@/app/api/playflow/profile/route')

    currentAuthUser = null
    const unauthRes = await GET()
    expect(unauthRes.status).toBe(401)

    currentAuthUser = { userId: 'not-a-valid-objectid', name: 'Bad', email: 'bad@example.com' }
    const badIdRes = await GET()
    expect(badIdRes.status).toBe(401)
  })

  it('loads profile with zero matches and safely handles missing publicId or optional fields', async () => {
    const User = (await import('@/models/User')).default
    const { GET } = await import('@/app/api/playflow/profile/route')

    const u = await User.create({
      name: 'Zero Match Player',
      email: 'zero@example.com',
      passwordHash: 'hash',
      emailVerified: true,
    })
    // Simulate a legacy user document missing publicId and optional profile subdocs
    await User.collection.updateOne(
      { _id: u._id },
      { $unset: { publicId: '', entertainmentProfile: '', playflowProfile: '' } },
    )

    currentAuthUser = { userId: String(u._id), name: u.name, email: u.email }
    const res = await GET()
    expect(res.status).toBe(200)

    const body = await res.json()
    expect(body.profile.userId).toBe(String(u._id))
    expect(body.profile.displayName).toBe('Zero Match Player')
    expect(body.profile.publicId).toMatch(/^LF-/)
    expect(body.profile.username).toBeTruthy()
    expect(body.stats.totalMatches).toBe(0)
    expect(body.stats.wins).toBe(0)
    expect(body.stats.losses).toBe(0)
    expect(body.stats.winPercentage).toBe(0)
    expect(body.stats.ludo.totalMatches).toBe(0)
    expect(body.stats.chess.ratings.blitz).toBe(1200)
  })

  it('aggregates Ludo, Chess, and X & O stats and supports profile editing', async () => {
    const User = (await import('@/models/User')).default
    const PlayerStats = (await import('@/models/playflow/PlayerStats')).default
    const { GET, PATCH } = await import('@/app/api/playflow/profile/route')

    const u1 = await User.create({
      name: 'Gamer One',
      email: 'g1@example.com',
      passwordHash: 'hash',
      emailVerified: true,
    })
    const u2 = await User.create({
      name: 'Gamer Two',
      email: 'g2@example.com',
      passwordHash: 'hash',
      emailVerified: true,
      entertainmentProfile: { username: 'takenname' },
    })

    await PlayerStats.create({
      userId: u1._id,
      userName: u1.name,
      publicId: u1.publicId,
      gameType: 'ludo',
      totalMatches: 4,
      wins: 3,
      losses: 1,
      currentStreak: 2,
      bestStreak: 3,
    })
    await PlayerStats.create({
      userId: u1._id,
      userName: u1.name,
      publicId: u1.publicId,
      gameType: 'chess',
      totalMatches: 6,
      wins: 3,
      losses: 2,
      draws: 1,
      ratings: { bullet: 1250, blitz: 1310, rapid: 1280 },
    })

    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }

    const getRes = await GET()
    expect(getRes.status).toBe(200)
    const getBody = await getRes.json()
    expect(getBody.stats.totalMatches).toBe(10)
    expect(getBody.stats.wins).toBe(6)
    expect(getBody.stats.losses).toBe(3)
    expect(getBody.stats.draws).toBe(1)
    expect(getBody.stats.winPercentage).toBe(60)
    expect(getBody.stats.ludo.wins).toBe(3)
    expect(getBody.stats.chess.ratings.blitz).toBe(1310)

    // Duplicate username rejected with 409
    const dupRes = await PATCH(
      new NextRequest('http://localhost/api/playflow/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: u2.entertainmentProfile?.username || 'takenname' }),
      }),
    )
    expect(dupRes.status).toBe(409)

    // Valid profile update persists
    const patchRes = await PATCH(
      new NextRequest('http://localhost/api/playflow/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          displayName: 'Pro Gamer',
          username: 'progamer1',
          bio: 'Chess & Ludo fan',
          favoriteGame: 'chess',
        }),
      }),
    )
    expect(patchRes.status).toBe(200)
    const patchBody = await patchRes.json()
    expect(patchBody.profile.displayName).toBe('Pro Gamer')
    expect(patchBody.profile.username).toBe('progamer1')
    expect(patchBody.profile.favoriteGame).toBe('chess')

    const verifyRes = await GET()
    const verifyBody = await verifyRes.json()
    expect(verifyBody.profile.displayName).toBe('Pro Gamer')
    expect(verifyBody.profile.bio).toBe('Chess & Ludo fan')
  })
})
