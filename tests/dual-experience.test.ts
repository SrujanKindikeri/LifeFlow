import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { startDb, stopDb, clearDb } from './helpers/db'
import { createUser, createNote, createTask } from './helpers/factories'
import { searchCatalog, getMovieById } from '@/lib/entertainment/catalog'
import { canAccessRoom, isRoomHost } from '@/lib/entertainment/permissions'
import WatchRoom from '@/models/entertainment/WatchRoom'
import EntertainmentFriend from '@/models/entertainment/EntertainmentFriend'
import WatchlistItem from '@/models/entertainment/WatchlistItem'

let currentAuthUser: { userId: string; name: string; email: string } = {
  userId: '',
  name: '',
  email: '',
}

vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>()
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentAuthUser.userId) {
        throw new Error('Unauthorized')
      }
      return {
        ...currentAuthUser,
        isLoggedIn: true,
        emailVerified: true,
      }
    }),
  }
})

describe('LifeFlow Dual Experience Architecture', () => {
  beforeAll(async () => {
    await startDb()
  })

  afterAll(async () => {
    await stopDb()
  })

  beforeEach(async () => {
    await clearDb()
  })

  it('preserves Personal data & defaults lastExperience to personal', async () => {
    const user = await createUser({ name: 'Alice' })
    const note = await createNote(user._id, user.publicId)
    const task = await createTask(user._id, user.publicId)

    expect(user.lastExperience).toBe('personal')
    expect(note.title).toBe('Test Note')
    expect(task.title).toBe('Test Task')

    currentAuthUser = { userId: String(user._id), name: user.name, email: user.email }
    const { GET, PATCH } = await import('@/app/api/experience/route')

    const getRes1 = await GET()
    expect(getRes1.status).toBe(200)
    const json1 = await getRes1.json()
    expect(json1.lastExperience).toBe('personal')

    const patchReq = new NextRequest('http://localhost/api/experience', {
      method: 'PATCH',
      body: JSON.stringify({ experience: 'entertainment' }),
      headers: { 'Content-Type': 'application/json' },
    })
    const patchRes = await PATCH(patchReq)
    expect(patchRes.status).toBe(200)
    const patchJson = await patchRes.json()
    expect(patchJson.experience).toBe('entertainment')
    expect(patchJson.redirectTo).toBe('/entertainment/home')

    const getRes2 = await GET()
    const json2 = await getRes2.json()
    expect(json2.lastExperience).toBe('entertainment')
  })

  it('returns empty catalog without demo movies while preserving genre filters', async () => {
    const sciFi = searchCatalog({ genre: 'Sci-Fi' })
    expect(sciFi).toEqual([])

    const sintel = searchCatalog({ q: 'Sintel' })
    expect(sintel).toEqual([])
    expect(getMovieById('sintel')).toBeUndefined()

    const user = await createUser({ name: 'CatalogViewer' })
    currentAuthUser = { userId: String(user._id), name: user.name, email: user.email }
    const { GET: getCatalog } = await import('@/app/api/entertainment/catalog/route')
    const res = await getCatalog(
      new NextRequest('http://localhost/api/entertainment/catalog?q=test&genre=Sci-Fi'),
    )
    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.items).toEqual([])
    expect(data.featured).toEqual([])
    expect(data.genres).toContain('All')
    expect(data.genres).toContain('Sci-Fi')
  })

  it('manages Watchlist CRUD isolated per user', async () => {
    const alice = await createUser({ name: 'Alice' })
    const bob = await createUser({ name: 'Bob' })

    currentAuthUser = { userId: String(alice._id), name: alice.name, email: alice.email }
    const { POST, GET } = await import('@/app/api/entertainment/watchlist/route')
    const { PATCH, DELETE } = await import('@/app/api/entertainment/watchlist/[movieId]/route')

    const addReq = new NextRequest('http://localhost/api/entertainment/watchlist', {
      method: 'POST',
      body: JSON.stringify({
        movieId: 'sintel',
        title: 'Custom Film',
        streamUrl: 'https://example.com/custom-film.mp4',
      }),
      headers: { 'Content-Type': 'application/json' },
    })
    const addRes = await POST(addReq)
    expect(addRes.status).toBe(201)

    // Bob should not see Alice's watchlist
    currentAuthUser = { userId: String(bob._id), name: bob.name, email: bob.email }
    const bobList = await (await GET(new NextRequest('http://localhost/api/entertainment/watchlist'))).json()
    expect(bobList.items).toHaveLength(0)

    // Alice updates & deletes her item
    currentAuthUser = { userId: String(alice._id), name: alice.name, email: alice.email }
    const patchRes = await PATCH(
      new NextRequest('http://localhost/api/entertainment/watchlist/sintel', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'watched', isFavorite: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ movieId: 'sintel' }) },
    )
    expect(patchRes.status).toBe(200)
    const patched = await patchRes.json()
    expect(patched.item.status).toBe('watched')
    expect(patched.item.isFavorite).toBe(true)

    const delRes = await DELETE(
      new NextRequest('http://localhost/api/entertainment/watchlist/sintel', { method: 'DELETE' }),
      { params: Promise.resolve({ movieId: 'sintel' }) },
    )
    expect(delRes.status).toBe(200)
    expect(await WatchlistItem.countDocuments({ userId: alice._id })).toBe(0)
  })

  it('enforces Watch Together room permissions, host-only sync, and chat', async () => {
    const host = await createUser({ name: 'Host' })
    const friend = await createUser({ name: 'Friend' })
    const stranger = await createUser({ name: 'Stranger' })

    await EntertainmentFriend.create({
      requesterId: host._id,
      recipientId: friend._id,
      status: 'accepted',
    })

    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const { POST: createRoom } = await import('@/app/api/entertainment/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/entertainment/rooms/join/route')
    const { POST: syncRoom } = await import('@/app/api/entertainment/rooms/[roomId]/sync/route')
    const { POST: postMessage, GET: getMessages } = await import(
      '@/app/api/entertainment/rooms/[roomId]/messages/route'
    )

    const createRes = await createRoom(
      new NextRequest('http://localhost/api/entertainment/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Movie Night',
          movieId: 'tears-of-steel',
          movieTitle: 'Movie Night Feature',
          streamUrl: 'https://example.com/movie-night.mp4',
          privacy: 'friends',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const { room } = await createRes.json()
    expect(room.roomCode).toHaveLength(6)

    const roomDoc = await WatchRoom.findById(room._id).lean()
    expect(roomDoc).toBeTruthy()
    expect(isRoomHost(roomDoc!, String(host._id))).toBe(true)
    expect(await canAccessRoom(roomDoc!, String(friend._id))).toBe(true)
    expect(await canAccessRoom(roomDoc!, String(stranger._id))).toBe(false)

    // Stranger cannot join friends-only room
    currentAuthUser = { userId: String(stranger._id), name: stranger.name, email: stranger.email }
    const strangerJoin = await joinRoom(
      new NextRequest('http://localhost/api/entertainment/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: room.roomCode }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(strangerJoin.status).toBe(403)

    // Friend can join
    currentAuthUser = { userId: String(friend._id), name: friend.name, email: friend.email }
    const friendJoin = await joinRoom(
      new NextRequest('http://localhost/api/entertainment/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: room.roomCode }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(friendJoin.status).toBe(200)

    // Friend cannot control host playback
    const friendSync = await syncRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ isPlaying: true, currentTime: 42 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(friendSync.status).toBe(403)

    // Host can control playback
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const hostSync = await syncRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ isPlaying: true, currentTime: 42 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(hostSync.status).toBe(200)

    // Chat message works
    const msgRes = await postMessage(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: 'Grab popcorn!', type: 'text' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(msgRes.status).toBe(201)

    const listMsgs = await (
      await getMessages(
        new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/messages`),
        { params: Promise.resolve({ roomId: room._id }) },
      )
    ).json()
    expect(listMsgs.messages.some((m: { content: string }) => m.content === 'Grab popcorn!')).toBe(true)
  })

  it('persists Entertainment Profile & Settings isolated per user without affecting Personal', async () => {
    const alice = await createUser({ name: 'Alice Profile' })
    const bob = await createUser({ name: 'Bob Profile' })

    currentAuthUser = { userId: String(alice._id), name: alice.name, email: alice.email }
    const { GET, PATCH } = await import('@/app/api/entertainment/settings/route')

    const patchRes = await PATCH(
      new NextRequest('http://localhost/api/entertainment/settings', {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: 'Cinema Alice',
          username: 'alice_cinema',
          favoriteGenres: ['Sci-Fi', 'Adventure'],
          preferredLanguages: ['English', 'Japanese'],
          defaultQuality: '1080p',
          defaultRoomPrivacy: 'private',
          allowRoomChat: false,
          notifications: { friendRequests: false, productUpdates: true },
          appearance: { theme: 'light', accentColor: '#4F46E5', compactMode: true },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(patchRes.status).toBe(200)

    const getAlice = await (await GET()).json()
    expect(getAlice.settings.displayName).toBe('Cinema Alice')
    expect(getAlice.settings.username).toBe('alice_cinema')
    expect(getAlice.settings.favoriteGenres).toEqual(['Sci-Fi', 'Adventure'])
    expect(getAlice.settings.defaultRoomPrivacy).toBe('private')
    expect(getAlice.settings.allowRoomChat).toBe(false)
    expect(getAlice.settings.notifications.friendRequests).toBe(false)
    expect(getAlice.settings.appearance.accentColor).toBe('#4F46E5')

    // Bob's profile remains isolated with default values
    currentAuthUser = { userId: String(bob._id), name: bob.name, email: bob.email }
    const getBob = await (await GET()).json()
    expect(getBob.settings.displayName).toBe('Bob Profile')
    expect(getBob.settings.defaultRoomPrivacy).toBe('friends')
    expect(getBob.settings.allowRoomChat).toBe(true)
  })

  it('enforces host-only local movie streaming, seq sync, and WebRTC signaling', async () => {
    const { createHash } = await import('node:crypto')
    const sampleBytes = Buffer.from('LifeFlow local movie stream test')
    const nodeHash = createHash('sha256').update(sampleBytes).digest('hex')

    const host = await createUser({ name: 'StreamHost' })
    const guest = await createUser({ name: 'StreamGuest' })

    await EntertainmentFriend.create({
      requesterId: host._id,
      recipientId: guest._id,
      status: 'accepted',
    })

    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const { GET: getRtcConfig } = await import('@/app/api/entertainment/rtc-config/route')
    const { POST: createRoom } = await import('@/app/api/entertainment/rooms/route')
    const { POST: sendInvite } = await import('@/app/api/entertainment/invitations/route')
    const { POST: joinRoom } = await import('@/app/api/entertainment/rooms/join/route')
    const { POST: postLocalFile } = await import(
      '@/app/api/entertainment/rooms/[roomId]/local-file/route'
    )
    const { POST: syncRoom } = await import('@/app/api/entertainment/rooms/[roomId]/sync/route')
    const { POST: postSignal, GET: getSignals } = await import(
      '@/app/api/entertainment/rooms/[roomId]/signal/route'
    )

    const rtcRes = await getRtcConfig()
    expect(rtcRes.status).toBe(200)
    const rtcJson = await rtcRes.json()
    expect(Array.isArray(rtcJson.iceServers)).toBe(true)

    const createRes = await createRoom(
      new NextRequest('http://localhost/api/entertainment/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Host Stream Cinema',
          sourceType: 'local_file',
          privacy: 'private',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const { room } = await createRes.json()
    expect(room.sourceType).toBe('local_file')
    expect(room.streamUrl).toBe('')

    // Host cannot start playback before selecting local movie
    const preFileSync = await syncRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ isPlaying: true, currentTime: 0 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(preFileSync.status).toBe(409)

    // Host selects local movie (path stripped to basename)
    const hostFileRes = await postLocalFile(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/local-file`, {
        method: 'POST',
        body: JSON.stringify({
          fileName: 'C:\\Users\\host\\Movies\\feature.mp4',
          fileSize: sampleBytes.length,
          sha256: nodeHash,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(hostFileRes.status).toBe(200)
    const hostFileJson = await hostFileRes.json()
    expect(hostFileJson.localFile.fileName).toBe('feature.mp4')

    // Host invites guest
    const inviteRes = await sendInvite(
      new NextRequest('http://localhost/api/entertainment/invitations', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id, inviteeId: String(guest._id) }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(inviteRes.status).toBe(201)

    // Guest joins via roomCode
    currentAuthUser = { userId: String(guest._id), name: guest.name, email: guest.email }
    const joinRes = await joinRoom(
      new NextRequest('http://localhost/api/entertainment/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: room.roomCode }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(joinRes.status).toBe(200)

    // Guest is forbidden from selecting a local movie
    const guestFileRes = await postLocalFile(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/local-file`, {
        method: 'POST',
        body: JSON.stringify({
          fileName: 'other.mp4',
          fileSize: 999,
          sha256: 'a'.repeat(64),
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(guestFileRes.status).toBe(403)

    // Guest requests stream via WebRTC signal
    const reqStreamRes = await postSignal(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/signal`, {
        method: 'POST',
        body: JSON.stringify({
          toUserId: String(host._id),
          type: 'request-stream',
          payload: { requestedAt: Date.now() },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(reqStreamRes.status).toBe(201)

    // Host receives signal and starts playback with monotonic seq
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const hostSignals = await (
      await getSignals(
        new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/signal`),
        { params: Promise.resolve({ roomId: room._id }) },
      )
    ).json()
    expect(hostSignals.signals.some((s: { type: string }) => s.type === 'request-stream')).toBe(true)

    const sync1 = await syncRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ isPlaying: true, currentTime: 10, playbackRate: 1 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(sync1.status).toBe(200)
    const sync1Json = await sync1.json()
    expect(sync1Json.playback.seq).toBe(2)

    const sync2 = await syncRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({
          eventType: 'seek',
          isPlaying: false,
          currentTime: 25,
          playbackRate: 1.25,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(sync2.status).toBe(200)
    const sync2Json = await sync2.json()
    expect(sync2Json.playback.seq).toBe(3)
    expect(sync2Json.playback.currentTime).toBe(25)
    expect(sync2Json.playback.playbackRate).toBe(1.25)

    // Viewer cannot control host playback
    currentAuthUser = { userId: String(guest._id), name: guest.name, email: guest.email }
    const guestSync = await syncRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ eventType: 'pause', isPlaying: false, currentTime: 5 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(guestSync.status).toBe(403)
  })

  it('supports end-to-end two-account Friends & Invitations by LifeFlow ID and Email with privacy & persistence', async () => {
    const userA = await createUser({ name: 'User Alpha', email: 'alpha@example.com' })
    const userB = await createUser({ name: 'User Beta', email: 'beta@example.com' })
    const userC = await createUser({ name: 'User Gamma', email: 'gamma@example.com' })

    const { GET: getFriends, POST: sendFriendReq, PATCH: respondFriendReq } = await import(
      '@/app/api/entertainment/friends/route'
    )

    // 1. User B searches using User A's LifeFlow ID — private email must NOT be exposed
    currentAuthUser = { userId: String(userB._id), name: userB.name, email: userB.email }
    const searchByIdRes = await getFriends(
      new NextRequest(
        `http://localhost/api/entertainment/friends?q=${encodeURIComponent(userA.publicId)}`,
      ),
    )
    expect(searchByIdRes.status).toBe(200)
    const searchJson = await searchByIdRes.json()
    expect(searchJson.searchResults).toHaveLength(1)
    expect(searchJson.searchResults[0].publicId).toBe(userA.publicId)
    expect(searchJson.searchResults[0].friendshipStatus).toBe('none')
    expect(searchJson.searchResults[0].email).toBeUndefined()

    // 2. Invalid IDs, nonexistent emails, and self-requests are rejected
    const invalidRes = await sendFriendReq(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'not-an-id-or-email' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(invalidRes.status).toBe(400)

    const missingRes = await sendFriendReq(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'LF-NOPE9999' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(missingRes.status).toBe(404)

    const selfRes = await sendFriendReq(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'POST',
        body: JSON.stringify({ identifier: userB.publicId }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(selfRes.status).toBe(400)

    // 3. User B sends friend request to User A by LifeFlow ID
    const reqRes = await sendFriendReq(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'POST',
        body: JSON.stringify({ identifier: userA.publicId }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(reqRes.status).toBe(201)
    const { friendshipId } = await reqRes.json()

    // Duplicate pending request is blocked
    const dupRes = await sendFriendReq(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'POST',
        body: JSON.stringify({ identifier: userA.publicId }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(dupRes.status).toBe(409)

    // 4. User A receives the request and accepts it atomically
    currentAuthUser = { userId: String(userA._id), name: userA.name, email: userA.email }
    const aBefore = await (
      await getFriends(new NextRequest('http://localhost/api/entertainment/friends'))
    ).json()
    expect(aBefore.incoming).toHaveLength(1)
    expect(aBefore.incoming[0].publicId).toBe(userB.publicId)

    // Unauthorized user C cannot accept User A's request
    currentAuthUser = { userId: String(userC._id), name: userC.name, email: userC.email }
    const unauthAccept = await respondFriendReq(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'PATCH',
        body: JSON.stringify({ friendshipId, action: 'accept' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(unauthAccept.status).toBe(404)

    // User A accepts
    currentAuthUser = { userId: String(userA._id), name: userA.name, email: userA.email }
    const acceptRes = await respondFriendReq(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'PATCH',
        body: JSON.stringify({ friendshipId, action: 'accept' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(acceptRes.status).toBe(200)

    // 5. Both User A and User B see each other in Friends (persists across sessions)
    const aAfter = await (
      await getFriends(new NextRequest('http://localhost/api/entertainment/friends'))
    ).json()
    expect(aAfter.friends.some((f: { publicId: string }) => f.publicId === userB.publicId)).toBe(
      true,
    )

    currentAuthUser = { userId: String(userB._id), name: userB.name, email: userB.email }
    const bAfter = await (
      await getFriends(new NextRequest('http://localhost/api/entertainment/friends'))
    ).json()
    expect(bAfter.friends.some((f: { publicId: string }) => f.publicId === userA.publicId)).toBe(
      true,
    )

    // 6. Repeat via email with User C -> User A, then cancel outgoing request
    currentAuthUser = { userId: String(userC._id), name: userC.name, email: userC.email }
    const emailReq = await sendFriendReq(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'POST',
        body: JSON.stringify({ identifier: 'ALPHA@example.com' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(emailReq.status).toBe(201)
    const { friendshipId: cFriendshipId } = await emailReq.json()

    const cancelRes = await respondFriendReq(
      new NextRequest('http://localhost/api/entertainment/friends', {
        method: 'PATCH',
        body: JSON.stringify({ friendshipId: cFriendshipId, action: 'remove' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(cancelRes.status).toBe(200)
  })

  it('prevents duplicate participants on concurrent joins, refreshes, and host reconnects', async () => {
    const host = await createUser({ name: 'HostUnique' })
    const viewer = await createUser({ name: 'ViewerUnique' })

    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const { POST: createRoom } = await import('@/app/api/entertainment/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/entertainment/rooms/join/route')
    const { GET: getRoom, PATCH: patchRoom } = await import(
      '@/app/api/entertainment/rooms/[roomId]/route'
    )

    const createRes = await createRoom(
      new NextRequest('http://localhost/api/entertainment/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Unique Participants Room',
          movieId: 'sintel',
          movieTitle: 'Unique Feature',
          streamUrl: 'https://example.com/unique-feature.mp4',
          privacy: 'public',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const { room } = await createRes.json()

    // Host refreshes / joins again
    await joinRoom(
      new NextRequest('http://localhost/api/entertainment/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    // Viewer sends two simultaneous join requests
    currentAuthUser = { userId: String(viewer._id), name: viewer.name, email: viewer.email }
    const [j1, j2] = await Promise.all([
      joinRoom(
        new NextRequest('http://localhost/api/entertainment/rooms/join', {
          method: 'POST',
          body: JSON.stringify({ roomId: room._id }),
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
      joinRoom(
        new NextRequest('http://localhost/api/entertainment/rooms/join', {
          method: 'POST',
          body: JSON.stringify({ roomId: room._id }),
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    ])
    expect(j1.status).toBe(200)
    expect(j2.status).toBe(200)

    const roomAfterJoin = await (
      await getRoom(new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`), {
        params: Promise.resolve({ roomId: room._id }),
      })
    ).json()
    const ids = roomAfterJoin.room.participants.map((p: { userId: string }) => p.userId)
    expect(ids).toHaveLength(2)
    expect(new Set(ids).size).toBe(2)

    // Host leaves and reconnects — preserves host role without duplicates
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    await patchRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'leave' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    const reconnectRes = await joinRoom(
      new NextRequest('http://localhost/api/entertainment/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const reconnected = await reconnectRes.json()
    const hostEntry = reconnected.room.participants.find(
      (p: { userId: string }) => p.userId === String(host._id),
    )
    expect(hostEntry?.role).toBe('host')
    expect(reconnected.room.participants).toHaveLength(2)
  })

  it('mints role-scoped LiveKit SFU tokens when configured and falls back to mesh when unset', async () => {
    const host = await createUser({ name: 'SfuHost' })
    const viewer = await createUser({ name: 'SfuViewer' })
    const outsider = await createUser({ name: 'SfuOutsider' })

    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const { POST: createRoom } = await import('@/app/api/entertainment/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/entertainment/rooms/join/route')
    const { POST: sendInvite } = await import('@/app/api/entertainment/invitations/route')
    const { POST: postLiveKitToken } = await import(
      '@/app/api/entertainment/rooms/[roomId]/livekit-token/route'
    )

    const createRes = await createRoom(
      new NextRequest('http://localhost/api/entertainment/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Private SFU Room',
          sourceType: 'local_file',
          privacy: 'private',
          localMovieMeta: { title: 'Test.mp4', size: 1024 },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const { room } = await createRes.json()

    const inviteRes = await sendInvite(
      new NextRequest('http://localhost/api/entertainment/invitations', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id, inviteeId: String(viewer._id) }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(inviteRes.status).toBe(201)

    currentAuthUser = { userId: String(viewer._id), name: viewer.name, email: viewer.email }
    const joinRes = await joinRoom(
      new NextRequest('http://localhost/api/entertainment/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomCode: room.roomCode }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(joinRes.status).toBe(200)

    const prevUrl = process.env.LIVEKIT_URL
    const prevKey = process.env.LIVEKIT_API_KEY
    const prevSecret = process.env.LIVEKIT_API_SECRET

    try {
      delete process.env.LIVEKIT_URL
      delete process.env.LIVEKIT_API_KEY
      delete process.env.LIVEKIT_API_SECRET

      currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
      const unconfiguredRes = await postLiveKitToken(
        new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/livekit-token`, {
          method: 'POST',
        }),
        { params: Promise.resolve({ roomId: room._id }) },
      )
      expect(unconfiguredRes.status).toBe(200)
      const unconfiguredData = await unconfiguredRes.json()
      expect(unconfiguredData).toMatchObject({ configured: false, mode: 'mesh' })

      process.env.LIVEKIT_URL = 'wss://test-project.livekit.cloud'
      process.env.LIVEKIT_API_KEY = 'APItestkey123'
      process.env.LIVEKIT_API_SECRET = 'super-secret-livekit-signing-key-at-least-32-chars'

      const decodeJwtPayload = (jwt: string) =>
        JSON.parse(Buffer.from(jwt.split('.')[1], 'base64url').toString('utf8'))

      const hostTokenRes = await postLiveKitToken(
        new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/livekit-token`, {
          method: 'POST',
        }),
        { params: Promise.resolve({ roomId: room._id }) },
      )
      expect(hostTokenRes.status).toBe(200)
      const hostData = await hostTokenRes.json()
      expect(hostData).toMatchObject({
        configured: true,
        mode: 'sfu',
        wsUrl: 'wss://test-project.livekit.cloud',
        isHost: true,
      })
      const hostClaims = decodeJwtPayload(hostData.token)
      expect(hostClaims.video?.canPublish).toBe(true)
      expect(hostClaims.video?.canSubscribe).toBe(true)

      currentAuthUser = { userId: String(viewer._id), name: viewer.name, email: viewer.email }
      const viewerTokenRes = await postLiveKitToken(
        new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/livekit-token`, {
          method: 'POST',
        }),
        { params: Promise.resolve({ roomId: room._id }) },
      )
      expect(viewerTokenRes.status).toBe(200)
      const viewerData = await viewerTokenRes.json()
      expect(viewerData).toMatchObject({
        configured: true,
        mode: 'sfu',
        isHost: false,
      })
      const viewerClaims = decodeJwtPayload(viewerData.token)
      expect(viewerClaims.video?.canPublish).toBe(false)
      expect(viewerClaims.video?.canSubscribe).toBe(true)

      currentAuthUser = { userId: String(outsider._id), name: outsider.name, email: outsider.email }
      const outsiderRes = await postLiveKitToken(
        new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/livekit-token`, {
          method: 'POST',
        }),
        { params: Promise.resolve({ roomId: room._id }) },
      )
      expect(outsiderRes.status).toBe(403)
    } finally {
      if (prevUrl === undefined) delete process.env.LIVEKIT_URL
      else process.env.LIVEKIT_URL = prevUrl
      if (prevKey === undefined) delete process.env.LIVEKIT_API_KEY
      else process.env.LIVEKIT_API_KEY = prevKey
      if (prevSecret === undefined) delete process.env.LIVEKIT_API_SECRET
      else process.env.LIVEKIT_API_SECRET = prevSecret
    }
  })

  it('tracks automatic watch history, 90% auto-completion, stale-sync protection, watchlist sync, and deletion', async () => {
    const userA = await createUser({ name: 'HistoryUserA' })
    const userB = await createUser({ name: 'HistoryUserB' })

    const { GET: getHistory, POST: postHistory, DELETE: clearHistory } = await import(
      '@/app/api/entertainment/history/route'
    )
    const { PATCH: patchHistory, DELETE: deleteHistoryItem } = await import(
      '@/app/api/entertainment/history/[movieId]/route'
    )
    const { POST: addWatchlist } = await import('@/app/api/entertainment/watchlist/route')
    const { PATCH: patchWatchlist } = await import(
      '@/app/api/entertainment/watchlist/[movieId]/route'
    )

    // 1. User A starts watching 'tears-of-steel' and pauses halfway (50%)
    currentAuthUser = { userId: String(userA._id), name: userA.name, email: userA.email }
    const t1 = 1_700_000_000_000
    const startRes = await postHistory(
      new NextRequest('http://localhost/api/entertainment/history', {
        method: 'POST',
        body: JSON.stringify({
          movieId: 'tears-of-steel',
          title: 'Tracked Feature',
          streamUrl: 'https://example.com/tracked-feature.mp4',
          status: 'paused',
          playbackPositionSeconds: 360,
          durationSeconds: 720,
          watchedDeltaSeconds: 360,
          clientUpdatedAt: t1,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(startRes.status).toBe(200)
    const startData = await startRes.json()
    expect(startData.item.status).toBe('paused')
    expect(startData.item.completionPercent).toBe(50)
    expect(startData.item.totalWatchDurationSeconds).toBe(360)

    // Verify Continue Watching returns it on refresh / another device
    const get1 = await (
      await getHistory(new NextRequest('http://localhost/api/entertainment/history'))
    ).json()
    expect(get1.continueWatching).toHaveLength(1)
    expect(get1.continueWatching[0].movieId).toBe('tears-of-steel')
    expect(get1.recentlyWatched).toHaveLength(0)

    // 2. Resume & reach >= 90% -> automatically moves to Watched / Recently Watched
    const t2 = t1 + 300_000
    const finishRes = await postHistory(
      new NextRequest('http://localhost/api/entertainment/history', {
        method: 'POST',
        body: JSON.stringify({
          movieId: 'tears-of-steel',
          title: 'Tracked Feature',
          streamUrl: 'https://example.com/tracked-feature.mp4',
          status: 'watching',
          playbackPositionSeconds: 660,
          durationSeconds: 720,
          watchedDeltaSeconds: 300,
          clientUpdatedAt: t2,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(finishRes.status).toBe(200)
    const finishData = await finishRes.json()
    expect(finishData.item.status).toBe('watched')
    expect(finishData.item.totalWatchDurationSeconds).toBe(660)

    // 3. Stale offline update (t1 < t2) must NOT overwrite newer progress
    const staleRes = await postHistory(
      new NextRequest('http://localhost/api/entertainment/history', {
        method: 'POST',
        body: JSON.stringify({
          movieId: 'tears-of-steel',
          title: 'Tracked Feature',
          streamUrl: 'https://example.com/tracked-feature.mp4',
          status: 'paused',
          playbackPositionSeconds: 100,
          durationSeconds: 720,
          watchedDeltaSeconds: 10,
          clientUpdatedAt: t1,
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const staleData = await staleRes.json()
    expect(staleData.item.status).toBe('watched')
    expect(staleData.item.playbackPositionSeconds).toBe(660)

    // 4. Watchlist integration: adding want_to_watch does NOT create history; changing to watching DOES
    await addWatchlist(
      new NextRequest('http://localhost/api/entertainment/watchlist', {
        method: 'POST',
        body: JSON.stringify({
          movieId: 'sintel',
          title: 'Watchlist Synced Feature',
          streamUrl: 'https://example.com/watchlist-synced.mp4',
          status: 'want_to_watch',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const afterWant = await (
      await getHistory(new NextRequest('http://localhost/api/entertainment/history'))
    ).json()
    expect(afterWant.items.some((i: { movieId: string }) => i.movieId === 'sintel')).toBe(false)

    await patchWatchlist(
      new NextRequest('http://localhost/api/entertainment/watchlist/sintel', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'watching' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ movieId: 'sintel' }) },
    )
    const afterWatching = await (
      await getHistory(new NextRequest('http://localhost/api/entertainment/history'))
    ).json()
    expect(afterWatching.continueWatching.some((i: { movieId: string }) => i.movieId === 'sintel')).toBe(true)

    // Manual status update
    const patchRes = await patchHistory(
      new NextRequest('http://localhost/api/entertainment/history/sintel', {
        method: 'PATCH',
        body: JSON.stringify({ status: 'watched' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ movieId: 'sintel' }) },
    )
    expect(patchRes.status).toBe(200)
    expect((await patchRes.json()).item.status).toBe('watched')

    // 5. Privacy isolation: User B cannot see or delete User A's history
    currentAuthUser = { userId: String(userB._id), name: userB.name, email: userB.email }
    const bHist = await (
      await getHistory(new NextRequest('http://localhost/api/entertainment/history'))
    ).json()
    expect(bHist.items).toHaveLength(0)

    const bDeleteRes = await deleteHistoryItem(
      new NextRequest('http://localhost/api/entertainment/history/tears-of-steel', {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ movieId: 'tears-of-steel' }) },
    )
    expect(bDeleteRes.status).toBe(404)

    // 6. User A deletes one record, then clears remaining history with confirmation
    currentAuthUser = { userId: String(userA._id), name: userA.name, email: userA.email }
    const delOneRes = await deleteHistoryItem(
      new NextRequest('http://localhost/api/entertainment/history/sintel', {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ movieId: 'sintel' }) },
    )
    expect(delOneRes.status).toBe(200)

    const unconfirmedClear = await clearHistory(
      new NextRequest('http://localhost/api/entertainment/history', { method: 'DELETE' }),
    )
    expect(unconfirmedClear.status).toBe(400)

    const confirmedClear = await clearHistory(
      new NextRequest('http://localhost/api/entertainment/history?confirm=true', {
        method: 'DELETE',
      }),
    )
    expect(confirmedClear.status).toBe(200)

    const finalHist = await (
      await getHistory(new NextRequest('http://localhost/api/entertainment/history'))
    ).json()
    expect(finalHist.items).toHaveLength(0)
  })

  it('supports YouTube Watch Together chat sharing, host approval, shared-control sync, late joiners, and local switch', async () => {
    const { parseYouTubeUrl } = await import('@/lib/entertainment/youtube')
    expect(parseYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s')?.videoId).toBe(
      'dQw4w9WgXcQ',
    )
    expect(parseYouTubeUrl('https://youtu.be/dQw4w9WgXcQ')?.videoId).toBe('dQw4w9WgXcQ')
    expect(parseYouTubeUrl('https://www.youtube.com/shorts/dQw4w9WgXcQ')?.videoId).toBe(
      'dQw4w9WgXcQ',
    )
    expect(parseYouTubeUrl('https://www.youtube.com/embed/dQw4w9WgXcQ')?.videoId).toBe(
      'dQw4w9WgXcQ',
    )
    expect(parseYouTubeUrl('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull()

    const host = await createUser({ name: 'YtHost' })
    const viewer = await createUser({ name: 'YtViewer' })
    const lateJoiner = await createUser({ name: 'YtLate' })

    const { POST: createRoom } = await import('@/app/api/entertainment/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/entertainment/rooms/join/route')
    const { PATCH: patchRoom } = await import('@/app/api/entertainment/rooms/[roomId]/route')
    const { POST: postMessage } = await import(
      '@/app/api/entertainment/rooms/[roomId]/messages/route'
    )
    const { GET: getSync, POST: postSync } = await import(
      '@/app/api/entertainment/rooms/[roomId]/sync/route'
    )

    // 1. Host creates a public room
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const createRes = await createRoom(
      new NextRequest('http://localhost/api/entertainment/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: 'YouTube Party',
          sourceType: 'local_file',
          privacy: 'public',
          localMovieMeta: { title: 'Local.mp4', size: 512 },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const { room } = await createRes.json()

    // 2. Viewer joins and pastes a YouTube link in chat
    currentAuthUser = { userId: String(viewer._id), name: viewer.name, email: viewer.email }
    await joinRoom(
      new NextRequest('http://localhost/api/entertainment/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const chatRes = await postMessage(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: 'Check this out https://youtu.be/dQw4w9WgXcQ',
          type: 'text',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(chatRes.status).toBe(201)
    const chatData = await chatRes.json()
    expect(chatData.message.type).toBe('youtube_share')
    expect(chatData.message.youtube.videoId).toBe('dQw4w9WgXcQ')

    // Also verify Shorts, Live, YouTube Music, Playlist, and extra query params in Watch Together chat
    for (const [sampleUrl, expectedVideoId, expectedPlaylistId] of [
      ['https://www.youtube.com/shorts/abcdefghijk?si=share1', 'abcdefghijk', ''],
      ['https://www.youtube.com/live/1234567890a?feature=share', '1234567890a', ''],
      ['https://music.youtube.com/watch?v=9bZkp7q19f0&t=12', '9bZkp7q19f0', ''],
      ['https://www.youtube.com/playlist?list=PL1234567890abcdef', '', 'PL1234567890abcdef'],
    ] as const) {
      const r = await postMessage(
        new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/messages`, {
          method: 'POST',
          body: JSON.stringify({ content: sampleUrl, type: 'text' }),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: room._id }) },
      )
      expect(r.status).toBe(201)
      const d = await r.json()
      expect(d.message.type).toBe('youtube_share')
      expect(d.message.youtube.videoId).toBe(expectedVideoId)
      if (expectedPlaylistId) {
        expect(d.message.youtube.playlistId).toBe(expectedPlaylistId)
      }
    }

    // 3. Viewer requests YouTube playback; viewer cannot accept directly
    const reqRes = await patchRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'request_youtube',
          videoId: 'dQw4w9WgXcQ',
          title: 'Shared Track',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(reqRes.status).toBe(200)
    const { requestId } = await reqRes.json()

    const unauthorizedAccept = await patchRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'accept_youtube', requestId }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(unauthorizedAccept.status).toBe(403)

    // 4. Host accepts request -> switches sourceType to youtube
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const acceptRes = await patchRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'accept_youtube', requestId }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(acceptRes.status).toBe(200)
    const acceptData = await acceptRes.json()
    expect(acceptData.sourceType).toBe('youtube')
    expect(acceptData.youtube.videoId).toBe('dQw4w9WgXcQ')

    // 5. Host plays at 45s; viewer is blocked from controlling until shared control is enabled
    const hostPlay = await postSync(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ eventType: 'play', isPlaying: true, currentTime: 45, playbackRate: 1 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(hostPlay.status).toBe(200)

    currentAuthUser = { userId: String(viewer._id), name: viewer.name, email: viewer.email }
    const viewerSyncDenied = await postSync(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ eventType: 'pause', isPlaying: false, currentTime: 46 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(viewerSyncDenied.status).toBe(403)

    // Late joiner syncs and sees YouTube source + current playback state
    currentAuthUser = { userId: String(lateJoiner._id), name: lateJoiner.name, email: lateJoiner.email }
    await joinRoom(
      new NextRequest('http://localhost/api/entertainment/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const lateSync = await (
      await getSync(new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/sync`), {
        params: Promise.resolve({ roomId: room._id }),
      })
    ).json()
    expect(lateSync.sourceType).toBe('youtube')
    expect(lateSync.youtube.videoId).toBe('dQw4w9WgXcQ')
    expect(lateSync.playback.isPlaying).toBe(true)
    expect(lateSync.playback.currentTime).toBeGreaterThanOrEqual(45)

    // Host enables shared control -> viewer can now pause
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    await patchRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'update_shared_control', allowSharedControl: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    currentAuthUser = { userId: String(viewer._id), name: viewer.name, email: viewer.email }
    const viewerSyncAllowed = await postSync(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ eventType: 'pause', isPlaying: false, currentTime: 50 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(viewerSyncAllowed.status).toBe(200)

    // Host switches back to local_file cleanly
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const switchRes = await patchRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'switch_to_local' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(switchRes.status).toBe(200)
    expect((await switchRes.json()).sourceType).toBe('screen_share')

    // Host starts and stops screen share
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const startShareRes = await patchRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'start_screen_share', movieTitle: 'Screen Share: VLC' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(startShareRes.status).toBe(200)
    const startShareData = await startShareRes.json()
    expect(startShareData.sourceType).toBe('screen_share')
    expect(startShareData.playback.isPlaying).toBe(true)

    const stopShareRes = await patchRoom(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'stop_screen_share' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(stopShareRes.status).toBe(200)
    expect((await stopShareRes.json()).playback.isPlaying).toBe(false)
  })

  it('resolves invitees by ObjectId, LifeFlow ID, and email, prevents duplicates/self-invites, and supports full invitation lifecycle', async () => {
    const accountA = await createUser({ name: 'InviterAccountA', email: 'invitera@example.com' })
    const accountB = await createUser({ name: 'InviteeAccountB', email: 'inviteeb@example.com' })
    // Simulate a legacy user document without accountStatus field set
    const { default: UserModel } = await import('@/models/User')
    await UserModel.updateOne({ _id: accountB._id }, { $unset: { accountStatus: '' } })

    const { GET: searchFriends } = await import('@/app/api/entertainment/friends/route')
    const { POST: createRoom } = await import('@/app/api/entertainment/rooms/route')
    const { GET: getRoom } = await import('@/app/api/entertainment/rooms/[roomId]/route')
    const { POST: joinRoom } = await import('@/app/api/entertainment/rooms/join/route')
    const {
      GET: getInvites,
      POST: sendInvite,
      PATCH: respondInvite,
    } = await import('@/app/api/entertainment/invitations/route')

    // 1. Account A creates a private Watch Together room
    currentAuthUser = { userId: String(accountA._id), name: accountA.name, email: accountA.email }
    const createRes = await createRoom(
      new NextRequest('http://localhost/api/entertainment/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Invite Lifecycle Room',
          sourceType: 'local_file',
          privacy: 'private',
          localMovieMeta: { title: 'InviteTest.mp4', size: 2048 },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const { room } = await createRes.json()

    // 2. Account A searches Account B by LifeFlow ID and by email
    const byIdSearch = await (
      await searchFriends(
        new NextRequest(
          `http://localhost/api/entertainment/friends?q=${encodeURIComponent(accountB.publicId.toLowerCase())}`,
        ),
      )
    ).json()
    expect(byIdSearch.searchResults.some((u: { id: string }) => u.id === String(accountB._id))).toBe(true)

    const byEmailSearch = await (
      await searchFriends(
        new NextRequest(
          `http://localhost/api/entertainment/friends?q=${encodeURIComponent('INVITEEB@example.com')}`,
        ),
      )
    ).json()
    expect(byEmailSearch.searchResults.some((u: { id: string }) => u.id === String(accountB._id))).toBe(true)

    // 3. Self-invite is rejected (400)
    const selfInvite = await sendInvite(
      new NextRequest('http://localhost/api/entertainment/invitations', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id, inviteeId: String(accountA._id) }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(selfInvite.status).toBe(400)

    // 4. Account A invites Account B -> succeeds (201) even for legacy doc without accountStatus
    const inviteRes = await sendInvite(
      new NextRequest('http://localhost/api/entertainment/invitations', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id, inviteeId: String(accountB._id) }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(inviteRes.status).toBe(201)
    const { invitation } = await inviteRes.json()

    // 5. Duplicate pending invitation is rejected gracefully (409)
    const dupInvite = await sendInvite(
      new NextRequest('http://localhost/api/entertainment/invitations', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id, inviteeId: String(accountB._id) }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(dupInvite.status).toBe(409)

    // 6. Account B receives pending invitation, accepts it, and joins the room
    currentAuthUser = { userId: String(accountB._id), name: accountB.name, email: accountB.email }
    const bInvites = await (
      await getInvites(new NextRequest('http://localhost/api/entertainment/invitations'))
    ).json()
    expect(bInvites.invitations.some((i: { _id: string }) => i._id === invitation._id)).toBe(true)

    const acceptRes = await respondInvite(
      new NextRequest('http://localhost/api/entertainment/invitations', {
        method: 'PATCH',
        body: JSON.stringify({ invitationId: invitation._id, action: 'accept' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(acceptRes.status).toBe(200)
    expect((await acceptRes.json()).status).toBe('accepted')

    const joinRes = await joinRoom(
      new NextRequest('http://localhost/api/entertainment/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(joinRes.status).toBe(200)

    // 7. Refreshing room shows both Account A and Account B in participants
    const roomAfter = await (
      await getRoom(new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`), {
        params: Promise.resolve({ roomId: room._id }),
      })
    ).json()
    const participantIds = roomAfter.room.participants.map((p: { userId: string }) => p.userId)
    expect(participantIds).toContain(String(accountA._id))
    expect(participantIds).toContain(String(accountB._id))
  })

  it('supports Music Library, Playlists, Liked Songs, and Listen Together rooms with audio signaling', async () => {
    const host = await createUser({ name: 'MusicHost' })
    const listener = await createUser({ name: 'MusicListener' })

    const { GET: getTracks, POST: importTracks } = await import(
      '@/app/api/entertainment/music/tracks/route'
    )
    const { PATCH: patchTrack, DELETE: deleteTrack } = await import(
      '@/app/api/entertainment/music/tracks/[trackId]/route'
    )
    const { GET: getPlaylists, POST: createPlaylist } = await import(
      '@/app/api/entertainment/music/playlists/route'
    )
    const { PATCH: patchPlaylist } = await import(
      '@/app/api/entertainment/music/playlists/[playlistId]/route'
    )
    const { POST: createMusicRoom } = await import('@/app/api/entertainment/music/rooms/route')
    const { POST: joinMusicRoom } = await import('@/app/api/entertainment/music/rooms/join/route')
    const { GET: getMusicSync, POST: postMusicSync } = await import(
      '@/app/api/entertainment/music/rooms/[roomId]/sync/route'
    )
    const { POST: postMusicChat } = await import(
      '@/app/api/entertainment/music/rooms/[roomId]/messages/route'
    )
    const { GET: getMusicSignals, POST: postMusicSignal } = await import(
      '@/app/api/entertainment/music/rooms/[roomId]/signal/route'
    )
    const { POST: sendMusicInvite, PATCH: respondMusicInvite } = await import(
      '@/app/api/entertainment/music/invitations/route'
    )

    // 1. Host imports local music metadata, likes it, records play, and creates a playlist
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const importRes = await importTracks(
      new NextRequest('http://localhost/api/entertainment/music/tracks', {
        method: 'POST',
        body: JSON.stringify({
          tracks: [
            {
              trackKey: 'music:abc123',
              title: 'Midnight Horizon',
              artist: 'Synth Wave',
              album: 'Night Drive',
              durationSeconds: 215,
              mimeType: 'audio/mpeg',
              fileSize: 5242880,
            },
          ],
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(importRes.status).toBe(201)
    const { tracks: imported } = await importRes.json()
    const trackId = imported[0]._id

    await patchTrack(
      new NextRequest(`http://localhost/api/entertainment/music/tracks/${trackId}`, {
        method: 'PATCH',
        body: JSON.stringify({ isLiked: true, recordPlay: true }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ trackId }) },
    )

    const libRes = await (
      await getTracks(new NextRequest('http://localhost/api/entertainment/music/tracks?q=Midnight'))
    ).json()
    expect(libRes.tracks).toHaveLength(1)
    expect(libRes.liked).toHaveLength(1)
    expect(libRes.recentlyPlayed).toHaveLength(1)

    const plRes = await createPlaylist(
      new NextRequest('http://localhost/api/entertainment/music/playlists', {
        method: 'POST',
        body: JSON.stringify({ name: 'Focus Beats' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(plRes.status).toBe(201)
    const { playlist } = await plRes.json()

    await patchPlaylist(
      new NextRequest(`http://localhost/api/entertainment/music/playlists/${playlist._id}`, {
        method: 'PATCH',
        body: JSON.stringify({ action: 'add_track', trackId }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ playlistId: playlist._id }) },
    )
    const plList = await (await getPlaylists()).json()
    expect(plList.playlists[0].trackIds).toContain(trackId)

    // 2. Host creates a private Listen Together room & invites listener
    const roomRes = await createMusicRoom(
      new NextRequest('http://localhost/api/entertainment/music/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Chill Audio Room',
          privacy: 'private',
          currentTrack: {
            trackKey: 'music:abc123',
            title: 'Midnight Horizon',
            artist: 'Synth Wave',
            durationSeconds: 215,
          },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(roomRes.status).toBe(201)
    const { room } = await roomRes.json()

    const invRes = await sendMusicInvite(
      new NextRequest('http://localhost/api/entertainment/music/invitations', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id, inviteeId: String(listener._id) }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(invRes.status).toBe(201)
    const { invitation } = await invRes.json()

    // 3. Listener accepts, joins, cannot control playback (403), sends chat & requests audio
    currentAuthUser = { userId: String(listener._id), name: listener.name, email: listener.email }
    await respondMusicInvite(
      new NextRequest('http://localhost/api/entertainment/music/invitations', {
        method: 'PATCH',
        body: JSON.stringify({ invitationId: invitation._id, action: 'accept' }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const joinRes = await joinMusicRoom(
      new NextRequest('http://localhost/api/entertainment/music/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(joinRes.status).toBe(200)

    const deniedSync = await postMusicSync(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ eventType: 'play', isPlaying: true, currentTime: 10 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(deniedSync.status).toBe(403)

    const chatRes = await postMusicChat(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: '🔥', type: 'reaction' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(chatRes.status).toBe(201)

    await postMusicSignal(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/signal`, {
        method: 'POST',
        body: JSON.stringify({
          toUserId: String(host._id),
          type: 'request-stream',
          payload: { ts: Date.now() },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )

    // 4. Host receives audio signal & starts playback -> listener sync sees playing state
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const hostSigs = await (
      await getMusicSignals(
        new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/signal`),
        { params: Promise.resolve({ roomId: room._id }) },
      )
    ).json()
    expect(hostSigs.signals.some((s: { type: string }) => s.type === 'request-stream')).toBe(true)

    const hostSync = await postMusicSync(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ eventType: 'play', isPlaying: true, currentTime: 30 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(hostSync.status).toBe(200)

    currentAuthUser = { userId: String(listener._id), name: listener.name, email: listener.email }
    const listenerState = await (
      await getMusicSync(
        new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/sync`),
        { params: Promise.resolve({ roomId: room._id }) },
      )
    ).json()
    expect(listenerState.playback.isPlaying).toBe(true)
    expect(listenerState.playback.currentTime).toBeGreaterThanOrEqual(30)

    // Cleanup track
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const delRes = await deleteTrack(
      new NextRequest(`http://localhost/api/entertainment/music/tracks/${trackId}`, {
        method: 'DELETE',
      }),
      { params: Promise.resolve({ trackId }) },
    )
    expect(delRes.status).toBe(200)
  })

  it('validates and saves YouTube & YouTube Music links separately from local tracks and syncs in Listen Together', async () => {
    const { parseYouTubeMusicOrVideoUrl } = await import('@/lib/entertainment/youtube')
    expect(parseYouTubeMusicOrVideoUrl('https://music.youtube.com/watch?v=dQw4w9WgXcQ')?.videoId).toBe(
      'dQw4w9WgXcQ',
    )
    expect(
      parseYouTubeMusicOrVideoUrl('https://www.youtube.com/playlist?list=PL1234567890abcdef'),
    ).toMatchObject({ kind: 'playlist', playlistId: 'PL1234567890abcdef' })
    expect(
      parseYouTubeMusicOrVideoUrl('https://music.youtube.com/playlist?list=OLAK5uy_abcdefghij'),
    ).toMatchObject({ kind: 'playlist', playlistId: 'OLAK5uy_abcdefghij' })
    expect(parseYouTubeMusicOrVideoUrl('https://invalid.example.com/song')).toBeNull()

    const host = await createUser({ name: 'YtMusicHost' })
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const { POST: importTracks } = await import('@/app/api/entertainment/music/tracks/route')
    const { POST: createMusicRoom } = await import('@/app/api/entertainment/music/rooms/route')
    const { PATCH: patchMusicRoom } = await import(
      '@/app/api/entertainment/music/rooms/[roomId]/route'
    )

    const invalidRes = await importTracks(
      new NextRequest('http://localhost/api/entertainment/music/tracks', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: 'youtube',
          youtubeUrl: 'https://notyoutube.example.com/watch?v=123',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(invalidRes.status).toBe(400)

    const ytRes = await importTracks(
      new NextRequest('http://localhost/api/entertainment/music/tracks', {
        method: 'POST',
        body: JSON.stringify({
          sourceType: 'youtube',
          youtubeUrl: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
          title: 'YT Music Track',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(ytRes.status).toBe(201)
    const ytData = await ytRes.json()
    expect(ytData.tracks[0].sourceType).toBe('youtube')
    expect(ytData.tracks[0].youtubeVideoId).toBe('dQw4w9WgXcQ')

    const roomRes = await createMusicRoom(
      new NextRequest('http://localhost/api/entertainment/music/rooms', {
        method: 'POST',
        body: JSON.stringify({ name: 'YT Music Room', privacy: 'public', currentTrack: null }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const { room } = await roomRes.json()
    const updateRes = await patchMusicRoom(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'update_track',
          track: {
            trackKey: ytData.tracks[0].trackKey,
            sourceType: 'youtube',
            youtubeVideoId: 'dQw4w9WgXcQ',
            youtubeUrl: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ',
            title: 'YT Music Track',
          },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(updateRes.status).toBe(200)
    const updated = await updateRes.json()
    expect(updated.room.currentTrack.sourceType).toBe('youtube')
    expect(updated.room.currentTrack.youtubeVideoId).toBe('dQw4w9WgXcQ')

    // Listener shares YouTube Music link in Listening Room Chat
    const listener = await createUser({ name: 'YtMusicListener' })
    const { POST: postMusicChat } = await import(
      '@/app/api/entertainment/music/rooms/[roomId]/messages/route'
    )
    const { POST: joinMusicRoom } = await import('@/app/api/entertainment/music/rooms/join/route')

    currentAuthUser = { userId: String(listener._id), name: listener.name, email: listener.email }
    await Promise.all([
      joinMusicRoom(
        new NextRequest('http://localhost/api/entertainment/music/rooms/join', {
          method: 'POST',
          body: JSON.stringify({ roomId: room._id }),
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
      joinMusicRoom(
        new NextRequest('http://localhost/api/entertainment/music/rooms/join', {
          method: 'POST',
          body: JSON.stringify({ roomId: room._id }),
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    ])
    const rejoinedRes = await joinMusicRoom(
      new NextRequest('http://localhost/api/entertainment/music/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    const rejoinedData = await rejoinedRes.json()
    expect(rejoinedData.room.participants).toHaveLength(2)
    const membershipKeys = new Set(rejoinedData.room.participants.map((p: { membershipId: string }) => p.membershipId))
    expect(membershipKeys.size).toBe(2)

    const badChat = await postMusicChat(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: 'https://youtube.com/invalidpath', type: 'text' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(badChat.status).toBe(400)

    const goodChat = await postMusicChat(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: 'Listen to https://music.youtube.com/watch?v=9bZkp7q19f0',
          type: 'text',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(goodChat.status).toBe(201)
    const chatJson = await goodChat.json()
    expect(chatJson.message.type).toBe('youtube_share')
    expect(chatJson.message.youtube.sourceLabel).toBe('YouTube Music')

    // Also verify youtu.be, bare youtube.com without https://, playlist URLs, and normal text messages
    const shortUrlChat = await postMusicChat(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: 'https://youtu.be/dQw4w9WgXcQ', type: 'text' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(shortUrlChat.status).toBe(201)
    expect((await shortUrlChat.json()).message.youtube.videoId).toBe('dQw4w9WgXcQ')

    const bareUrlChat = await postMusicChat(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: 'youtube.com/watch?v=dQw4w9WgXcQ', type: 'text' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(bareUrlChat.status).toBe(201)
    expect((await bareUrlChat.json()).message.type).toBe('youtube_share')

    const playlistChat = await postMusicChat(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: 'https://www.youtube.com/playlist?list=PL1234567890abcdef',
          type: 'text',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(playlistChat.status).toBe(201)
    expect((await playlistChat.json()).message.youtube.playlistId).toBe('PL1234567890abcdef')

    const plainChat = await postMusicChat(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: 'Hey everyone!', type: 'text' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(plainChat.status).toBe(201)
    expect((await plainChat.json()).message.type).toBe('text')

    // Non-host cannot add to queue (403)
    const deniedQueue = await patchMusicRoom(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'add_youtube_to_queue',
          track: {
            trackKey: 'yt:9bZkp7q19f0',
            sourceType: 'youtube',
            youtubeVideoId: '9bZkp7q19f0',
            title: 'Shared Song',
          },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(deniedQueue.status).toBe(403)

    // Host adds to queue (200) and duplicate is rejected (409)
    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const addedQueue = await patchMusicRoom(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'add_youtube_to_queue',
          track: {
            trackKey: 'yt:9bZkp7q19f0',
            sourceType: 'youtube',
            youtubeVideoId: '9bZkp7q19f0',
            title: 'Shared Song',
          },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(addedQueue.status).toBe(200)
    const dupQueue = await patchMusicRoom(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'add_youtube_to_queue',
          track: {
            trackKey: 'yt:9bZkp7q19f0',
            sourceType: 'youtube',
            youtubeVideoId: '9bZkp7q19f0',
            title: 'Shared Song',
          },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(dupQueue.status).toBe(409)

    // Any authorized participant clicks Play on the YouTube link in chat -> starts synchronized playback
    currentAuthUser = { userId: String(listener._id), name: listener.name, email: listener.email }
    const playFromChat = await patchMusicRoom(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'play_youtube_track',
          track: {
            trackKey: 'yt:9bZkp7q19f0',
            sourceType: 'youtube',
            youtubeVideoId: '9bZkp7q19f0',
            youtubeUrl: 'https://music.youtube.com/watch?v=9bZkp7q19f0',
            title: 'Shared Song',
          },
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(playFromChat.status).toBe(200)
    const playedRoom = await playFromChat.json()
    expect(playedRoom.room.currentTrack.youtubeVideoId).toBe('9bZkp7q19f0')
    expect(playedRoom.room.playback.isPlaying).toBe(true)

    const { GET: getMusicSync, POST: postMusicSync } = await import(
      '@/app/api/entertainment/music/rooms/[roomId]/sync/route'
    )
    const listenerSeek = await postMusicSync(
      new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/sync`, {
        method: 'POST',
        body: JSON.stringify({ eventType: 'seek', isPlaying: true, currentTime: 42 }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(listenerSeek.status).toBe(200)

    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const hostSyncState = await (
      await getMusicSync(
        new NextRequest(`http://localhost/api/entertainment/music/rooms/${room._id}/sync`),
        { params: Promise.resolve({ roomId: room._id }) },
      )
    ).json()
    expect(hostSyncState.videoId).toBe('9bZkp7q19f0')
    expect(hostSyncState.playback.isPlaying).toBe(true)
    expect(hostSyncState.playback.currentTime).toBeGreaterThanOrEqual(42)
  })

  it('generates time-limited HMAC-SHA1 TURN credentials for UDP/TCP/TLS without exposing secret', async () => {
    const prevUrls = process.env.ENTERTAINMENT_TURN_URLS
    const prevSecret = process.env.ENTERTAINMENT_TURN_SECRET
    const prevTtl = process.env.ENTERTAINMENT_TURN_TTL_SECONDS
    try {
      process.env.ENTERTAINMENT_TURN_URLS =
        'turn:turn.lifeflow.test:3478?transport=udp,turn:turn.lifeflow.test:3478?transport=tcp,turns:turn.lifeflow.test:5349?transport=tcp'
      process.env.ENTERTAINMENT_TURN_SECRET = 'super-secret-coturn-key'
      process.env.ENTERTAINMENT_TURN_TTL_SECONDS = '3600'

      const { getServerRtcConfig } = await import('@/lib/entertainment/rtcConfig')
      const cfg = getServerRtcConfig('user123')
      expect(cfg.hasTurn).toBe(true)
      expect(cfg.turnTransports).toEqual(['udp', 'tcp', 'tls'])
      expect(cfg.credentialTtlSeconds).toBe(3600)
      const turnServer = cfg.iceServers.find((s) => Array.isArray(s.urls))
      expect(turnServer).toBeDefined()
      expect(turnServer?.username).toMatch(/^\d+:user123$/)
      expect(turnServer?.credential).toBeTruthy()
      expect(turnServer?.credential).not.toBe('super-secret-coturn-key')
      expect(JSON.stringify(cfg)).not.toContain('super-secret-coturn-key')
    } finally {
      if (prevUrls === undefined) delete process.env.ENTERTAINMENT_TURN_URLS
      else process.env.ENTERTAINMENT_TURN_URLS = prevUrls
      if (prevSecret === undefined) delete process.env.ENTERTAINMENT_TURN_SECRET
      else process.env.ENTERTAINMENT_TURN_SECRET = prevSecret
      if (prevTtl === undefined) delete process.env.ENTERTAINMENT_TURN_TTL_SECONDS
      else process.env.ENTERTAINMENT_TURN_TTL_SECONDS = prevTtl
    }
  })

  it('auto-detects universal video links in Watch Together chat with SSRF protection', async () => {
    const host = await createUser({ name: 'UniversalHost' })
    const viewer = await createUser({ name: 'UniversalViewer' })

    const { POST: createRoom } = await import('@/app/api/entertainment/rooms/route')
    const { POST: joinRoom } = await import('@/app/api/entertainment/rooms/join/route')
    const { POST: postMessage } = await import('@/app/api/entertainment/rooms/[roomId]/messages/route')
    const { GET: getRoom } = await import('@/app/api/entertainment/rooms/[roomId]/route')

    currentAuthUser = { userId: String(host._id), name: host.name, email: host.email }
    const createRes = await createRoom(
      new NextRequest('http://localhost/api/entertainment/rooms', {
        method: 'POST',
        body: JSON.stringify({
          name: 'Universal Video Room',
          sourceType: 'screen_share',
          movieId: 'screen-share',
          privacy: 'public',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )
    expect(createRes.status).toBe(201)
    const { room } = await createRes.json()

    currentAuthUser = { userId: String(viewer._id), name: viewer.name, email: viewer.email }
    await joinRoom(
      new NextRequest('http://localhost/api/entertainment/rooms/join', {
        method: 'POST',
        body: JSON.stringify({ roomId: room._id }),
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    // 1. SSRF / private IP / local file URLs must be rejected
    for (const unsafeUrl of [
      'http://127.0.0.1:3000/secret.mp4',
      'http://169.254.169.254/latest/meta-data/video.mp4',
      'http://192.168.1.50/movie.mp4',
      'http://localhost:8080/stream.m3u8',
    ]) {
      const blockedRes = await postMessage(
        new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/messages`, {
          method: 'POST',
          body: JSON.stringify({ content: unsafeUrl, type: 'text' }),
          headers: { 'Content-Type': 'application/json' },
        }),
        { params: Promise.resolve({ roomId: room._id }) },
      )
      expect(blockedRes.status).toBe(400)
    }

    // 2. Vimeo link auto-loads into shared room player
    const vimeoRes = await postMessage(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: 'Watch https://vimeo.com/76979871', type: 'text' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(vimeoRes.status).toBe(201)
    const vimeoData = await vimeoRes.json()
    expect(vimeoData.message.type).toBe('video_share')
    expect(vimeoData.autoLoadedRoom.sourceType).toBe('vimeo')

    // 3. Dailymotion link auto-loads into shared room player
    const dmRes = await postMessage(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: 'https://www.dailymotion.com/video/x84sh87', type: 'text' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(dmRes.status).toBe(201)
    expect((await dmRes.json()).autoLoadedRoom.sourceType).toBe('dailymotion')

    // 4. Direct MP4 & HLS links auto-load cleanly
    const mp4Res = await postMessage(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
          type: 'text',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(mp4Res.status).toBe(201)
    expect((await mp4Res.json()).autoLoadedRoom.sourceType).toBe('custom_url')

    const hlsRes = await postMessage(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8',
          type: 'text',
        }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(hlsRes.status).toBe(201)
    expect((await hlsRes.json()).autoLoadedRoom.sourceType).toBe('hls')

    // 5. Unsupported platform preserves chat card without overwriting active room playback
    const unsupRes = await postMessage(
      new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ content: 'https://example.com/some-video-page', type: 'text' }),
        headers: { 'Content-Type': 'application/json' },
      }),
      { params: Promise.resolve({ roomId: room._id }) },
    )
    expect(unsupRes.status).toBe(201)
    const unsupData = await unsupRes.json()
    expect(unsupData.message.sharedVideo.status).toBe('unsupported')
    expect(unsupData.autoLoadedRoom).toBeUndefined()

    const roomState = await (
      await getRoom(new NextRequest(`http://localhost/api/entertainment/rooms/${room._id}`), {
        params: Promise.resolve({ roomId: room._id }),
      })
    ).json()
    expect(roomState.room.sourceType).toBe('hls')
  })
})
