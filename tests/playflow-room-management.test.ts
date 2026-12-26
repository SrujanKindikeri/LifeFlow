import { describe, expect, it } from 'vitest'
import {
  canChangeSeatsSafely,
  getAvailableSeats,
  getGameMaxPlayersCap,
  normalizePlayerSeats,
} from '@/lib/playflow/roomSeatRules'
import type { IGameRoomPlayer } from '@/models/playflow/GameRoom'

function makePlayer(userId: string, seatNumber?: number): IGameRoomPlayer {
  return {
    membershipId: `m-${userId}`,
    userId,
    name: `User ${userId}`,
    publicId: `LF-${userId}`,
    avatar: null,
    seatNumber,
    color: 'red',
    isAi: false,
    ready: false,
    connected: true,
    joinedAt: new Date(),
    lastSeenAt: new Date(),
  }
}

describe('PlayFlow Universal Room Seat & Role Rules', () => {
  it('assigns unique seats and computes available seats without collisions', () => {
    const players = [makePlayer('u1', 1), makePlayer('u2', 1), makePlayer('u3')]
    const normalized = normalizePlayerSeats(players, 4)
    expect(normalized.map((p) => p.seatNumber)).toEqual([1, 2, 3])
    expect(getAvailableSeats(normalized, 4)).toEqual([4])
    expect(getGameMaxPlayersCap('blackjack')).toBe(6)
    expect(getGameMaxPlayersCap('property_tycoon')).toBe(8)
  })

  it('enforces game-aware safe seat transition rules across all 6 games', () => {
    expect(
      canChangeSeatsSafely({ status: 'waiting', gameType: 'chess', gameState: {} as never }).allowed,
    ).toBe(true)

    expect(
      canChangeSeatsSafely({
        status: 'playing',
        gameType: 'chess',
        gameState: {} as never,
      }).allowed,
    ).toBe(false)

    expect(
      canChangeSeatsSafely({
        status: 'playing',
        gameType: 'ludo',
        gameState: {} as never,
      }).allowed,
    ).toBe(false)

    expect(
      canChangeSeatsSafely({
        status: 'playing',
        gameType: 'tictactoe',
        gameState: {} as never,
      }).allowed,
    ).toBe(false)

    expect(
      canChangeSeatsSafely({
        status: 'playing',
        gameType: 'snakes_ladders',
        gameState: {} as never,
      }).allowed,
    ).toBe(false)

    // Blackjack allows seat changes only between rounds
    expect(
      canChangeSeatsSafely({
        status: 'playing',
        gameType: 'blackjack',
        gameState: { phase: 'playing' } as never,
      }).allowed,
    ).toBe(false)
    expect(
      canChangeSeatsSafely({
        status: 'playing',
        gameType: 'blackjack',
        gameState: { phase: 'round_finished' } as never,
      }).allowed,
    ).toBe(true)

    // Property Tycoon blocks moving the active turn player, allows others
    expect(
      canChangeSeatsSafely(
        {
          status: 'playing',
          gameType: 'property_tycoon',
          gameState: { turnOrder: ['u1', 'u2'], turnIndex: 0 } as never,
        },
        'u1',
      ).allowed,
    ).toBe(false)
    expect(
      canChangeSeatsSafely(
        {
          status: 'playing',
          gameType: 'property_tycoon',
          gameState: { turnOrder: ['u1', 'u2'], turnIndex: 0 } as never,
        },
        'u2',
      ).allowed,
    ).toBe(true)
  })
})
