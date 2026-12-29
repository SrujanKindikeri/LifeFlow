import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import mongoose from 'mongoose'
import { startDb, clearDb, stopDb } from './helpers/db'
import GameRoom from '@/models/playflow/GameRoom'
import GameMatch from '@/models/playflow/GameMatch'
import User from '@/models/User'
import { createInitialXoState } from '@/lib/playflow/tictactoeEngine'
import {
  AUTO_RESTART_DELAY_MS,
  cancelScheduledAutoRestart,
  executeNextRoundTransition,
  finalizeCompletedRound,
  serializeGameRoom,
} from '@/lib/playflow/matchService'

beforeAll(async () => {
  await startDb()
})

afterAll(async () => {
  await stopDb()
})

beforeEach(async () => {
  await clearDb()
})

async function createFinishedXoRoom(overrides: Partial<Record<string, unknown>> = {}) {
  const host = await User.create({
    publicId: `LF-H${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    name: 'Host Player',
    email: `host-${Date.now()}-${Math.random()}@example.com`,
    passwordHash: 'hashed',
  })
  const guest = await User.create({
    publicId: `LF-G${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    name: 'Guest Player',
    email: `guest-${Date.now()}-${Math.random()}@example.com`,
    passwordHash: 'hashed',
  })

  const xoState = createInitialXoState('finished', { X: 2, O: 1, draws: 0 })
  xoState.winnerMark = 'X'

  const room = await GameRoom.create({
    gameType: 'tictactoe',
    roomCode: `XO${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    name: 'Test XO Room',
    mode: 'friends',
    privacy: 'friends',
    hostId: host._id,
    maxPlayers: 2,
    status: 'finished',
    matchNumber: 1,
    startedAt: new Date(Date.now() - 30_000),
    completedAt: new Date(),
    players: [
      {
        userId: String(host._id),
        name: host.name,
        publicId: host.publicId,
        color: 'red',
        xoMark: 'X',
        isAi: false,
        ready: true,
        connected: true,
      },
      {
        userId: String(guest._id),
        name: guest.name,
        publicId: guest.publicId,
        color: 'blue',
        xoMark: 'O',
        isAi: false,
        ready: true,
        connected: true,
      },
    ],
    gameState: xoState,
    ...overrides,
  })

  return { room, host, guest }
}

describe('PlayFlow Automatic Next Game / Round Restart', () => {
  it('1. Normal completion: persists match results and arms a 5-second server autoRestartAt', async () => {
    const { room } = await createFinishedXoRoom()
    const before = Date.now()
    const matchId = await finalizeCompletedRound(room)
    cancelScheduledAutoRestart(String(room._id))

    expect(matchId).toBeTruthy()
    const savedMatch = await GameMatch.findById(matchId).lean()
    expect(savedMatch).toBeTruthy()

    const refreshed = await GameRoom.findById(room._id).lean()
    expect(refreshed?.autoRestartAt).toBeTruthy()
    const delta = new Date(refreshed!.autoRestartAt!).getTime() - before
    expect(delta).toBeGreaterThanOrEqual(AUTO_RESTART_DELAY_MS - 500)
    expect(delta).toBeLessThanOrEqual(AUTO_RESTART_DELAY_MS + 2000)

    const serialized = serializeGameRoom(refreshed!)
    expect(serialized.autoRestartAt).toBeTruthy()
    expect(typeof serialized.serverNow).toBe('number')
  })

  it('2. Automatic restart: blocks premature auto-restart, then resets round state and preserves scores/members when countdown expires', async () => {
    const { room } = await createFinishedXoRoom({
      autoRestartAt: new Date(Date.now() + 4500),
    })

    // Premature auto-restart must NOT start before countdown reaches zero
    const premature = await executeNextRoundTransition({
      roomId: String(room._id),
      expectedMatchNumber: 1,
      isAuto: true,
    })
    expect(premature.started).toBe(false)

    // Simulate countdown elapsed
    await GameRoom.updateOne(
      { _id: room._id },
      { $set: { autoRestartAt: new Date(Date.now() - 100) } },
    )

    const transitioned = await executeNextRoundTransition({
      roomId: String(room._id),
      expectedMatchNumber: 1,
      isAuto: true,
    })

    expect(transitioned.started).toBe(true)
    expect(transitioned.room?.status).toBe('playing')
    expect(transitioned.room?.matchNumber).toBe(2)
    expect(transitioned.room?.roundId).toBeTruthy()
    expect(transitioned.room?.autoRestartAt).toBeNull()
    expect(transitioned.room?.players).toHaveLength(2)
    // X/O marks swapped and persistent scores preserved
    expect(transitioned.room?.players[0].xoMark).toBe('O')
    expect(transitioned.room?.players[1].xoMark).toBe('X')
    const nextGs = transitioned.room?.gameState as { phase: string; scores: { X: number; O: number } }
    expect(nextGs.phase).toBe('playing')
    expect(nextGs.scores.X).toBe(2)
    expect(nextGs.scores.O).toBe(1)
  })

  it('3. Manual Start Now & multiplayer deduplication: concurrent clicks trigger exactly one round transition', async () => {
    const { room } = await createFinishedXoRoom({
      autoRestartAt: new Date(Date.now() + 4500),
    })

    const [r1, r2, r3] = await Promise.all([
      executeNextRoundTransition({ roomId: String(room._id), isAuto: false }),
      executeNextRoundTransition({ roomId: String(room._id), isAuto: false }),
      executeNextRoundTransition({ roomId: String(room._id), isAuto: false }),
    ])

    const startedCount = [r1, r2, r3].filter((r) => r.started).length
    expect(startedCount).toBe(1)
    expect([r1, r2, r3].every((r) => r.room?.matchNumber === 2 && r.room?.status === 'playing')).toBe(true)
  })

  it('4. Cancellation & closed/paused rooms: never auto-restart when closed, ended by host, or paused', async () => {
    const { room: closedRoom } = await createFinishedXoRoom({
      status: 'closed',
      terminationReason: 'closed_by_host',
      autoRestartAt: new Date(Date.now() - 100),
    })
    const resClosed = await executeNextRoundTransition({
      roomId: String(closedRoom._id),
      isAuto: true,
    })
    expect(resClosed.started).toBe(false)

    const { room: endedRoom } = await createFinishedXoRoom({
      status: 'finished',
      terminationReason: 'ended_by_host',
      autoRestartCancelled: true,
      autoRestartAt: null,
    })
    await finalizeCompletedRound(endedRoom)
    const refreshedEnded = await GameRoom.findById(endedRoom._id).lean()
    expect(refreshedEnded?.autoRestartAt).toBeNull()

    const resEnded = await executeNextRoundTransition({
      roomId: String(endedRoom._id),
      isAuto: true,
    })
    expect(resEnded.started).toBe(false)

    const { room: pausedRoom } = await createFinishedXoRoom({
      status: 'finished',
      pausedByHostDisconnect: true,
      autoRestartAt: new Date(Date.now() - 100),
    })
    const resPaused = await executeNextRoundTransition({
      roomId: String(pausedRoom._id),
      isAuto: true,
    })
    expect(resPaused.started).toBe(false)
  })

  it('5. Stale countdown guard: ignores stale expectedMatchNumber for an already restarted round', async () => {
    const { room } = await createFinishedXoRoom({
      autoRestartAt: new Date(Date.now() - 100),
    })
    const first = await executeNextRoundTransition({
      roomId: String(room._id),
      expectedMatchNumber: 1,
      isAuto: true,
    })
    expect(first.started).toBe(true)

    const stale = await executeNextRoundTransition({
      roomId: String(room._id),
      expectedMatchNumber: 1,
      isAuto: true,
    })
    expect(stale.started).toBe(false)
    expect(stale.alreadyStarted).toBe(true)
    expect(stale.room?.matchNumber).toBe(2)
  })
})
