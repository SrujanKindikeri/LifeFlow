import type { IGameRoom, IGameRoomPlayer, PlayFlowGameType } from '@/models/playflow/GameRoom'

export interface SafeSeatCheckResult {
  allowed: boolean
  reason?: string
}

export function getGameMaxPlayersCap(gameType: PlayFlowGameType | string): number {
  if (gameType === 'property_tycoon') return 8
  if (gameType === 'blackjack') return 6
  if (gameType === 'chess' || gameType === 'tictactoe') return 2
  return 4
}

export function normalizePlayerSeats(
  players: IGameRoomPlayer[],
  maxPlayers: number,
): IGameRoomPlayer[] {
  const used = new Set<number>()
  const result = players.map((p) => ({ ...p }))

  // First pass: preserve valid unique seat numbers
  for (const p of result) {
    if (
      typeof p.seatNumber === 'number' &&
      Number.isInteger(p.seatNumber) &&
      p.seatNumber >= 1 &&
      p.seatNumber <= maxPlayers &&
      !used.has(p.seatNumber)
    ) {
      used.add(p.seatNumber)
    } else {
      p.seatNumber = undefined
    }
  }

  // Second pass: assign lowest available seat to any unassigned player
  let nextSeat = 1
  for (const p of result) {
    if (p.seatNumber === undefined) {
      while (used.has(nextSeat) && nextSeat <= maxPlayers) nextSeat += 1
      p.seatNumber = nextSeat
      used.add(nextSeat)
    }
  }

  return result
}

export function getAvailableSeats(
  players: Array<{ seatNumber?: number }>,
  maxPlayers: number,
): number[] {
  const occupied = new Set<number>()
  players.forEach((p, idx) => {
    const s =
      typeof p.seatNumber === 'number' && Number.isInteger(p.seatNumber)
        ? p.seatNumber
        : idx + 1
    occupied.add(s)
  })
  const open: number[] = []
  for (let s = 1; s <= maxPlayers; s += 1) {
    if (!occupied.has(s)) open.push(s)
  }
  return open
}

export function canChangeSeatsSafely(
  room: Pick<IGameRoom, 'status' | 'gameType' | 'gameState'>,
  targetUserId?: string,
): SafeSeatCheckResult {
  if (room.status === 'waiting' || room.status === 'finished') {
    return { allowed: true }
  }
  if (room.status !== 'playing') {
    return { allowed: false, reason: 'Room is no longer active.' }
  }

  switch (room.gameType) {
    case 'blackjack': {
      const bj = room.gameState as { phase?: string } | undefined
      if (bj?.phase === 'betting' || bj?.phase === 'round_finished') {
        return { allowed: true }
      }
      return {
        allowed: false,
        reason: 'In Blackjack, seats can only be changed between rounds after current hands settle.',
      }
    }
    case 'chess':
      return {
        allowed: false,
        reason: 'Chess colors and seats cannot be changed during an active match.',
      }
    case 'ludo':
      return {
        allowed: false,
        reason: 'Ludo colors and token ownership cannot be changed during an active match.',
      }
    case 'tictactoe':
      return {
        allowed: false,
        reason: 'X & O player identities cannot be changed during an active match.',
      }
    case 'snakes_ladders':
      return {
        allowed: false,
        reason: 'Snakes & Ladders turn order cannot be changed during an active match.',
      }
    case 'property_tycoon': {
      const ty = room.gameState as { turnOrder?: string[]; turnIndex?: number } | undefined
      const activeTurnUid =
        Array.isArray(ty?.turnOrder) && typeof ty.turnIndex === 'number'
          ? ty.turnOrder[ty.turnIndex]
          : undefined
      if (targetUserId && activeTurnUid === targetUserId) {
        return {
          allowed: false,
          reason: 'Cannot move a Property Tycoon player while their turn is active.',
        }
      }
      return { allowed: true }
    }
    default:
      return { allowed: false, reason: 'Seat changes are not permitted during an active match.' }
  }
}
