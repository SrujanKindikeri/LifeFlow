import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

let currentAuthUser: { userId: string; name: string; email: string } | null = {
  userId: '',
  name: 'Player One',
  email: 'p1@example.com',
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
  process.env.SESSION_SECRET = 'test-secret-for-playflow-friends-32chars!'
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

describe('PlayFlow Friends & Game Invitations', () => {
  it('supports search by LifeFlow ID, two-account friend requests, accept/persist, Ludo & Chess invites, and block/remove', async () => {
    const User = (await import('@/models/User')).default
    const Notification = (await import('@/models/Notification')).default
    const { GET: getFriends, POST: postFriend, PATCH: patchFriend } = await import(
      '@/app/api/entertainment/friends/route'
    )
    const { POST: createRoom } = await import('@/app/api/playflow/rooms/route')
    const { POST: sendInvite, GET: getInvites } = await import('@/app/api/playflow/invitations/route')

    const u1 = await User.create({
      name: 'Alice PlayFlow',
      email: 'alice-pf@example.com',
      passwordHash: 'hash',
      publicId: 'LF-ALICE1',
    })
    const u2 = await User.create({
      name: 'Bob PlayFlow',
      email: 'bob-pf@example.com',
      passwordHash: 'hash',
      publicId: 'LF-BOB002',
    })

    // 1. U1 searches for U2 by LifeFlow ID (cannot see self)
    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const searchRes = await getFriends(
      new NextRequest('http://localhost/api/entertainment/friends?q=LF-BOB002'),
    )
    expect(searchRes.status).toBe(200)
    const searchData = await searchRes.json()
    expect(searchData.searchResults).toHaveLength(1)
    expect(searchData.searchResults[0].publicId).toBe('LF-BOB002')
    expect(searchData.searchResults[0].friendshipStatus).toBe('none')

    // Self-request rejected
    const selfReq = await postFriend(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'LF-ALICE1', source: 'playflow' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(selfReq.status).toBe(400)

    // 2. U1 sends friend request to U2
    const sendRes = await postFriend(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'LF-BOB002', source: 'playflow' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(sendRes.status).toBe(201)
    const { friendshipId } = await sendRes.json()

    // Duplicate request blocked
    const dupRes = await postFriend(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'LF-BOB002', source: 'playflow' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(dupRes.status).toBe(409)

    // Recipient notification created for PlayFlow friend request
    await new Promise((r) => setTimeout(r, 80))
    const u2Notif = await Notification.findOne({ userId: u2._id }).lean()
    expect(u2Notif).not.toBeNull()
    expect(u2Notif?.message).toContain('PlayFlow')

    // 3. U2 sees incoming request and accepts
    currentAuthUser = { userId: String(u2._id), name: u2.name, email: u2.email }
    const u2ListBefore = await (
      await getFriends(new NextRequest('http://localhost/api/entertainment/friends'))
    ).json()
    expect(u2ListBefore.incoming).toHaveLength(1)

    const acceptRes = await patchFriend(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'PATCH',
        body: JSON.stringify({ friendshipId, action: 'accept', source: 'playflow' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(acceptRes.status).toBe(200)

    // Both users appear in each other's Friends list
    const u2ListAfter = await (
      await getFriends(new NextRequest('http://localhost/api/entertainment/friends'))
    ).json()
    expect(u2ListAfter.friends).toHaveLength(1)
    expect(u2ListAfter.friends[0].publicId).toBe('LF-ALICE1')
    expect(u2ListAfter.friends[0].isOnline).toBe(true)

    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const u1ListAfter = await (
      await getFriends(new NextRequest('http://localhost/api/entertainment/friends'))
    ).json()
    expect(u1ListAfter.friends).toHaveLength(1)
    expect(u1ListAfter.friends[0].publicId).toBe('LF-BOB002')

    // 4. U1 invites U2 to Ludo Party and Chess Arena
    const ludoRoom = (
      await (
        await createRoom(
          new NextRequest('http://localhost/api/playflow/rooms', {
            method: 'POST',
            body: JSON.stringify({ gameType: 'ludo', mode: 'friends', privacy: 'friends', maxPlayers: 4 }),
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      ).json()
    ).room
    const ludoInv = await sendInvite(
      new NextRequest('http://localhost/api/playflow/invitations', {
        method: 'POST',
        body: JSON.stringify({ roomId: ludoRoom._id, inviteeId: String(u2._id) }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(ludoInv.status).toBe(201)

    const chessRoom = (
      await (
        await createRoom(
          new NextRequest('http://localhost/api/playflow/rooms', {
            method: 'POST',
            body: JSON.stringify({ gameType: 'chess', mode: 'friends', privacy: 'friends', maxPlayers: 2 }),
            headers: { 'Content-Type': 'application/json' },
          }),
        )
      ).json()
    ).room
    const chessInv = await sendInvite(
      new NextRequest('http://localhost/api/playflow/invitations', {
        method: 'POST',
        body: JSON.stringify({ roomId: chessRoom._id, inviteeId: String(u2._id) }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(chessInv.status).toBe(201)

    currentAuthUser = { userId: String(u2._id), name: u2.name, email: u2.email }
    const u2Invites = await (await getInvites()).json()
    expect(u2Invites.invitations).toHaveLength(2)

    // 5. Block and Remove
    const blockRes = await patchFriend(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'PATCH',
        body: JSON.stringify({ friendshipId, action: 'block' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(blockRes.status).toBe(200)
    expect((await blockRes.json()).status).toBe('blocked')

    const removeRes = await patchFriend(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'PATCH',
        body: JSON.stringify({ friendshipId, action: 'remove' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(removeRes.status).toBe(200)
  })

  it('loads and updates PlayFlow profile with username uniqueness and privacy', async () => {
    const User = (await import('@/models/User')).default
    const { GET: getProfile, PATCH: patchProfile } = await import('@/app/api/playflow/profile/route')

    const u1 = await User.create({
      name: 'Profile Player',
      email: 'private-secret@example.com',
      passwordHash: 'hash',
      publicId: 'LF-PROF01',
    })
    await User.create({
      name: 'Other Player',
      email: 'other@example.com',
      passwordHash: 'hash',
      publicId: 'LF-PROF02',
      entertainmentProfile: { username: 'taken_user' },
    })

    currentAuthUser = { userId: String(u1._id), name: u1.name, email: u1.email }
    const getRes = await getProfile()
    expect(getRes.status).toBe(200)
    const getData = await getRes.json()
    expect(getData.profile.publicId).toBe('LF-PROF01')
    expect((getData.profile as { email?: string }).email).toBeUndefined()

    // Duplicate username rejected with 409
    const dupRes = await patchProfile(
      new NextRequest('http://localhost/api/playflow/profile', {
        method: 'PATCH',
        body: JSON.stringify({ username: 'TAKEN_USER' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(dupRes.status).toBe(409)

    // Valid profile update persists
    const patchRes = await patchProfile(
      new NextRequest('http://localhost/api/playflow/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: 'Grandmaster Alice',
          username: 'gm_alice',
          bio: 'Ludo & Chess enthusiast',
          favoriteGame: 'chess',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(patchRes.status).toBe(200)
    const patched = await patchRes.json()
    expect(patched.profile.displayName).toBe('Grandmaster Alice')
    expect(patched.profile.username).toBe('gm_alice')
    expect(patched.profile.favoriteGame).toBe('chess')

    const reloaded = await (await getProfile()).json()
    expect(reloaded.profile.displayName).toBe('Grandmaster Alice')
    expect(reloaded.profile.bio).toBe('Ludo & Chess enthusiast')

    // Settings update persists across reloads
    const settingsRes = await patchProfile(
      new NextRequest('http://localhost/api/playflow/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          theme: 'dark',
          defaultGame: 'ludo',
          soundEnabled: false,
          showOnlineStatus: false,
          profileVisibility: 'private',
          allowFriendRequests: false,
          gameInvitePreference: 'none',
          friendRequestNotifications: false,
          gameInviteNotifications: false,
          matchResultNotifications: false,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(settingsRes.status).toBe(200)

    const reloadedSettings = (await (await getProfile()).json()).settings
    expect(reloadedSettings).toEqual({
      theme: 'dark',
      favoriteGame: 'chess',
      defaultGame: 'ludo',
      soundEnabled: false,
      showOnlineStatus: false,
      profileVisibility: 'private',
      allowFriendRequests: false,
      gameInvitePreference: 'none',
      friendRequestNotifications: false,
      gameInviteNotifications: false,
      matchResultNotifications: false,
    })
  })
})
