import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import GameRoom from '@/models/playflow/GameRoom'
import PlayFlowCommRoom from '@/models/playflow/PlayFlowCommRoom'
import {
  closeCommRoom,
  ensureAndSyncCommRoom,
  getPlayFlowVideoLimit,
  isAndroidApkRequest,
  removeCommParticipant,
} from '@/lib/playflow/comm'

let mongod: MongoMemoryServer

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  await GameRoom.deleteMany({})
  await PlayFlowCommRoom.deleteMany({})
})

describe('PlayFlow Floating Voice & Video Communication Rooms', () => {
  it('blocks Android APK clients while allowing Web and Windows Desktop Electron', () => {
    const mobileHeader = new Headers({ 'x-lifeflow-client': 'mobile' })
    const okhttpHeader = new Headers({ 'user-agent': 'okhttp/4.12.0 lifeflow-android' })
    const webviewHeader = new Headers({
      'user-agent': 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36',
    })
    const webHeader = new Headers({
      'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0.0.0 Safari/537.36',
    })
    const desktopHeader = new Headers({
      'user-agent': 'LifeFlowDesktop/0.5.5 Electron/45.6.0',
    })

    expect(isAndroidApkRequest(mobileHeader)).toBe(true)
    expect(isAndroidApkRequest(okhttpHeader)).toBe(true)
    expect(isAndroidApkRequest(webviewHeader)).toBe(true)
    expect(isAndroidApkRequest(webHeader)).toBe(false)
    expect(isAndroidApkRequest(desktopHeader)).toBe(false)
  })

  it('derives video participant limit from room maxPlayers (clamped 2..15)', () => {
    expect(getPlayFlowVideoLimit('ludo', 4)).toBe(4)
    expect(getPlayFlowVideoLimit('property_tycoon', 8)).toBe(8)
    expect(getPlayFlowVideoLimit('chess', 2)).toBe(2)
  })

  it('synchronizes one comm room per GameRoom, prunes removed players, and closes on room closure', async () => {
    const hostId = new mongoose.Types.ObjectId()
    const room = await GameRoom.create({
      gameType: 'ludo',
      roomCode: 'COMM01',
      name: 'Ludo Squad',
      mode: 'friends',
      privacy: 'friends',
      hostId,
      maxPlayers: 4,
      status: 'playing',
      players: [
        {
          membershipId: 'm1',
          userId: String(hostId),
          name: 'Host',
          color: 'red',
          isAi: false,
          ready: true,
          connected: true,
        },
        {
          membershipId: 'm2',
          userId: 'u2',
          name: 'Player 2',
          color: 'blue',
          isAi: false,
          ready: true,
          connected: true,
        },
      ],
      gameState: { gameType: 'ludo', phase: 'roll' },
    })

    const comm = await ensureAndSyncCommRoom(room)
    expect(String(comm.roomId)).toBe(String(room._id))
    expect(comm.maxVideoParticipants).toBe(4)
    expect(comm.isActive).toBe(true)

    // Add both participants
    comm.participants.push(
      {
        userId: String(hostId),
        name: 'Host',
        avatar: null,
        mode: 'video',
        audioEnabled: true,
        videoEnabled: true,
        joinedAt: new Date(),
        lastSeenAt: new Date(),
      },
      {
        userId: 'u2',
        name: 'Player 2',
        avatar: null,
        mode: 'voice',
        audioEnabled: true,
        videoEnabled: false,
        joinedAt: new Date(),
        lastSeenAt: new Date(),
      },
    )
    await comm.save()

    await removeCommParticipant(room._id, 'u2')
    const afterLeave = await ensureAndSyncCommRoom(room)
    expect(afterLeave.participants.map((p) => p.userId)).toEqual([String(hostId)])

    // Close game room -> comm room closes and clears participants
    room.status = 'closed'
    await room.save()
    await closeCommRoom(room._id, 'Room closed by host')
    const afterClose = await ensureAndSyncCommRoom(room)
    expect(afterClose.isActive).toBe(false)
    expect(afterClose.participants.length).toBe(0)
  })
})
