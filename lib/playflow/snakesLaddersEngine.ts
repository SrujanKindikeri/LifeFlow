function generateSeedHex(): string {
  const bytes = new Uint8Array(5)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()
}

export interface SnakeOrLadderLink {
  id: string
  from: number
  to: number
}

export type SnakesLaddersThemeId =
  | 'emerald_garden'
  | 'ocean_voyage'
  | 'sunset_canyon'
  | 'royal_indigo'
  | 'mint_meadow'

export interface SnakesLaddersTheme {
  id: SnakesLaddersThemeId
  name: string
  lightSquare: string
  darkSquare: string
  borderColor: string
  snakeBody: string
  snakeBelly: string
  ladderRail: string
  ladderRung: string
  accentText: string
}

export const SNAKES_LADDERS_THEMES: Record<SnakesLaddersThemeId, SnakesLaddersTheme> = {
  emerald_garden: {
    id: 'emerald_garden',
    name: 'Emerald Garden',
    lightSquare: '#F0FDF4',
    darkSquare: '#DCFCE7',
    borderColor: '#86EFAC',
    snakeBody: '#E11D48',
    snakeBelly: '#FDA4AF',
    ladderRail: '#B45309',
    ladderRung: '#F59E0B',
    accentText: '#166534',
  },
  ocean_voyage: {
    id: 'ocean_voyage',
    name: 'Ocean Voyage',
    lightSquare: '#F0F9FF',
    darkSquare: '#E0F2FE',
    borderColor: '#7DD3FC',
    snakeBody: '#EA580C',
    snakeBelly: '#FDBA74',
    ladderRail: '#0369A1',
    ladderRung: '#38BDF8',
    accentText: '#075985',
  },
  sunset_canyon: {
    id: 'sunset_canyon',
    name: 'Sunset Canyon',
    lightSquare: '#FFFBEB',
    darkSquare: '#FEF3C7',
    borderColor: '#FCD34D',
    snakeBody: '#7C3AED',
    snakeBelly: '#C4B5FD',
    ladderRail: '#9A3412',
    ladderRung: '#FB923C',
    accentText: '#92400E',
  },
  royal_indigo: {
    id: 'royal_indigo',
    name: 'Royal Indigo',
    lightSquare: '#EEF2FF',
    darkSquare: '#E0E7FF',
    borderColor: '#A5B4FC',
    snakeBody: '#DC2626',
    snakeBelly: '#FCA5A5',
    ladderRail: '#4338CA',
    ladderRung: '#818CF8',
    accentText: '#3730A3',
  },
  mint_meadow: {
    id: 'mint_meadow',
    name: 'Mint Meadow',
    lightSquare: '#F8FAFC',
    darkSquare: '#E2E8F0',
    borderColor: '#94A3B8',
    snakeBody: '#059669',
    snakeBelly: '#6EE7B7',
    ladderRail: '#1D4ED8',
    ladderRung: '#60A5FA',
    accentText: '#1E293B',
  },
}

const THEME_KEYS = Object.keys(SNAKES_LADDERS_THEMES) as SnakesLaddersThemeId[]

export interface SnakesLaddersBoard {
  seed: string
  themeId: SnakesLaddersThemeId
  snakes: SnakeOrLadderLink[]
  ladders: SnakeOrLadderLink[]
}

export interface SnakesLaddersLastEvent {
  seq: number
  playerId: string
  dice: number
  from: number
  landedOn: number
  finalPosition: number
  trigger: 'normal' | 'ladder' | 'snake' | 'bounce' | 'win'
  path: number[]
}

export interface SnakesLaddersGameState {
  gameType: 'snakes_ladders'
  phase: 'waiting' | 'playing' | 'finished'
  board: SnakesLaddersBoard
  playerOrder: string[]
  turnIndex: number
  positions: Record<string, number>
  diceValue: number | null
  moveCount: number
  winnerId: string | null
  rankings: string[]
  lastEvent: SnakesLaddersLastEvent | null
  logs: string[]
}

function fnv1a(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

function mulberry32(seedNum: number): () => number {
  let a = seedNum >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function getSquareRowCol(square: number): { row: number; col: number } {
  const clamped = Math.max(1, Math.min(100, Math.floor(square)))
  const zeroBased = clamped - 1
  const rowFromBottom = Math.floor(zeroBased / 10)
  const row = 9 - rowFromBottom
  const posInRow = zeroBased % 10
  const col = rowFromBottom % 2 === 0 ? posInRow : 9 - posInRow
  return { row, col }
}

export function getSquareCenterPercent(square: number): { x: number; y: number } {
  if (square <= 0) {
    return { x: 5, y: 95 }
  }
  const { row, col } = getSquareRowCol(square)
  return {
    x: col * 10 + 5,
    y: row * 10 + 5,
  }
}

export function validateSnakesLaddersBoard(board: SnakesLaddersBoard): { valid: boolean; reason?: string } {
  if (!board || !board.seed || !SNAKES_LADDERS_THEMES[board.themeId]) {
    return { valid: false, reason: 'Invalid board metadata or theme.' }
  }
  if (!Array.isArray(board.ladders) || !Array.isArray(board.snakes)) {
    return { valid: false, reason: 'Missing snakes or ladders arrays.' }
  }
  if (board.ladders.length < 5 || board.snakes.length < 5) {
    return { valid: false, reason: 'Insufficient snakes or ladders for balanced gameplay.' }
  }

  const seen = new Set<number>()
  for (const l of board.ladders) {
    if (l.from <= 1 || l.from >= 100 || l.to <= 1 || l.to >= 100) {
      return { valid: false, reason: 'Ladder cannot touch square 1 or 100.' }
    }
    if (l.from >= l.to) {
      return { valid: false, reason: 'Ladder bottom must be below its top.' }
    }
    if (getSquareRowCol(l.to).row >= getSquareRowCol(l.from).row) {
      return { valid: false, reason: 'Ladder top must be on a higher row than its bottom.' }
    }
    if (seen.has(l.from) || seen.has(l.to)) {
      return { valid: false, reason: 'Overlapping ladder square detected.' }
    }
    seen.add(l.from)
    seen.add(l.to)
  }

  let highRowSnakes = 0
  for (const s of board.snakes) {
    if (s.from <= 1 || s.from >= 100 || s.to <= 1 || s.to >= 100) {
      return { valid: false, reason: 'Snake cannot touch square 1 or 100.' }
    }
    if (s.from <= s.to) {
      return { valid: false, reason: 'Snake head must be above its tail.' }
    }
    if (getSquareRowCol(s.from).row >= getSquareRowCol(s.to).row) {
      return { valid: false, reason: 'Snake head must be on a higher row than its tail.' }
    }
    if (s.from >= 90) highRowSnakes++
    if (seen.has(s.from) || seen.has(s.to)) {
      return { valid: false, reason: 'Overlapping snake square detected.' }
    }
    seen.add(s.from)
    seen.add(s.to)
  }

  if (highRowSnakes > 2) {
    return { valid: false, reason: 'Too many snakes in the final row.' }
  }

  return { valid: true }
}

export function generateDynamicSnakesLaddersBoard(seedInput?: string): SnakesLaddersBoard {
  const seed = seedInput || `SL-${generateSeedHex()}`
  const rng = mulberry32(fnv1a(seed))
  const randInt = (min: number, max: number) => Math.floor(rng() * (max - min + 1)) + min

  const themeId = THEME_KEYS[randInt(0, THEME_KEYS.length - 1)]
  const ladderCount = randInt(6, 8)
  const snakeCount = randInt(6, 8)

  const used = new Set<number>([1, 100])
  const ladders: SnakeOrLadderLink[] = []
  const snakes: SnakeOrLadderLink[] = []

  // Place ladders across lower/mid/upper bands
  let attempts = 0
  while (ladders.length < ladderCount && attempts < 500) {
    attempts++
    const from = randInt(3, 76)
    const minTo = from + 12
    const maxTo = Math.min(97, from + 44)
    if (minTo > maxTo) continue
    const to = randInt(minTo, maxTo)

    if (used.has(from) || used.has(to)) continue
    const fromRC = getSquareRowCol(from)
    const toRC = getSquareRowCol(to)
    if (toRC.row >= fromRC.row) continue

    used.add(from)
    used.add(to)
    ladders.push({ id: `L${ladders.length + 1}`, from, to })
  }

  // Place snakes with balanced drop and at most 2 in top row (90..99)
  let topRowSnakes = 0
  attempts = 0
  while (snakes.length < snakeCount && attempts < 600) {
    attempts++
    const from = randInt(22, 98)
    if (from >= 90 && topRowSnakes >= 2) continue
    const minTo = Math.max(3, from - 48)
    const maxTo = from - 12
    if (minTo > maxTo) continue
    const to = randInt(minTo, maxTo)

    if (used.has(from) || used.has(to)) continue
    const fromRC = getSquareRowCol(from)
    const toRC = getSquareRowCol(to)
    if (fromRC.row >= toRC.row) continue

    if (from >= 90) topRowSnakes++
    used.add(from)
    used.add(to)
    snakes.push({ id: `S${snakes.length + 1}`, from, to })
  }

  const board: SnakesLaddersBoard = {
    seed,
    themeId,
    snakes: snakes.sort((a, b) => a.from - b.from),
    ladders: ladders.sort((a, b) => a.from - b.from),
  }

  const check = validateSnakesLaddersBoard(board)
  if (!check.valid) {
    // Deterministic fallback retry with derived seed if rare edge case hit
    return generateDynamicSnakesLaddersBoard(`${seed}-R`)
  }

  return board
}

export function createInitialSnakesLaddersState(
  playerIds: string[],
  phase: 'waiting' | 'playing' = 'waiting',
  seed?: string,
): SnakesLaddersGameState {
  const board = generateDynamicSnakesLaddersBoard(seed)
  const positions: Record<string, number> = {}
  for (const id of playerIds) {
    positions[id] = 0
  }

  return {
    gameType: 'snakes_ladders',
    phase,
    board,
    playerOrder: [...playerIds],
    turnIndex: 0,
    positions,
    diceValue: null,
    moveCount: 0,
    winnerId: null,
    rankings: [],
    lastEvent: null,
    logs: [
      `Dynamic board generated (${SNAKES_LADDERS_THEMES[board.themeId].name} • Seed ${board.seed}).`,
    ],
  }
}

export function isValidSnakesLaddersState(s: unknown): s is SnakesLaddersGameState {
  if (!s || typeof s !== 'object') return false
  const obj = s as Partial<SnakesLaddersGameState>
  return (
    obj.gameType === 'snakes_ladders' &&
    Array.isArray(obj.playerOrder) &&
    Boolean(obj.board) &&
    Array.isArray(obj.board?.snakes) &&
    Array.isArray(obj.board?.ladders) &&
    Boolean(obj.positions)
  )
}

export function applySnakesLaddersRoll(
  state: SnakesLaddersGameState,
  playerId: string,
  dice: number,
  playerName = 'Player',
): { nextState: SnakesLaddersGameState; won: boolean } {
  if (state.phase !== 'playing') {
    throw new Error('Match is not active.')
  }
  const expectedPlayerId = state.playerOrder[state.turnIndex]
  if (expectedPlayerId !== playerId) {
    throw new Error('Not your turn.')
  }
  if (!Number.isInteger(dice) || dice < 1 || dice > 6) {
    throw new Error('Dice must be an integer between 1 and 6.')
  }

  const from = state.positions[playerId] ?? 0
  const seq = (state.lastEvent?.seq ?? 0) + 1
  const nextPositions = { ...state.positions }
  let landedOn = from + dice
  let finalPosition = from
  let trigger: SnakesLaddersLastEvent['trigger'] = 'normal'
  let path: number[] = []
  let logText = ''

  if (landedOn > 100) {
    // Exact roll required to reach 100
    landedOn = from
    finalPosition = from
    trigger = 'bounce'
    path = [from]
    logText = `${playerName} rolled ${dice} — needs exact ${100 - from} to reach 100.`
  } else {
    for (let sq = from + 1; sq <= landedOn; sq++) {
      path.push(sq)
    }

    const ladder = state.board.ladders.find((l) => l.from === landedOn)
    const snake = state.board.snakes.find((s) => s.from === landedOn)

    if (ladder) {
      finalPosition = ladder.to
      trigger = 'ladder'
      logText = `${playerName} rolled ${dice} (${from} → ${landedOn}) and climbed a ladder to ${finalPosition}!`
    } else if (snake) {
      finalPosition = snake.to
      trigger = 'snake'
      logText = `${playerName} rolled ${dice} (${from} → ${landedOn}) and slid down a snake to ${finalPosition}!`
    } else if (landedOn === 100) {
      finalPosition = 100
      trigger = 'win'
      logText = `${playerName} rolled ${dice} and reached square 100 to win the match!`
    } else {
      finalPosition = landedOn
      trigger = 'normal'
      logText = `${playerName} rolled ${dice} and moved to square ${finalPosition}.`
    }
    nextPositions[playerId] = finalPosition
  }

  const won = finalPosition === 100
  const rankings = won
    ? [
        playerId,
        ...state.playerOrder
          .filter((id) => id !== playerId)
          .sort((a, b) => (nextPositions[b] ?? 0) - (nextPositions[a] ?? 0)),
      ]
    : state.rankings

  const nextState: SnakesLaddersGameState = {
    ...state,
    phase: won ? 'finished' : 'playing',
    turnIndex: won ? state.turnIndex : (state.turnIndex + 1) % state.playerOrder.length,
    positions: nextPositions,
    diceValue: dice,
    moveCount: state.moveCount + 1,
    winnerId: won ? playerId : null,
    rankings,
    lastEvent: {
      seq,
      playerId,
      dice,
      from,
      landedOn,
      finalPosition,
      trigger,
      path,
    },
    logs: [logText, ...state.logs].slice(0, 30),
  }

  return { nextState, won }
}
