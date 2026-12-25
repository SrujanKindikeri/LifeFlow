export type LudoColor = 'red' | 'blue' | 'yellow' | 'green'
export type AiDifficulty = 'easy' | 'medium' | 'hard'
export type LudoTurnPhase = 'roll' | 'move' | 'finished'

export interface LudoRulesConfig {
  bonusTurnOnSix: boolean
  bonusTurnOnCapture: boolean
  bonusTurnOnHome: boolean
  threeSixesForfeit: boolean
}

export const DEFAULT_LUDO_RULES: LudoRulesConfig = {
  bonusTurnOnSix: true,
  bonusTurnOnCapture: true,
  bonusTurnOnHome: true,
  threeSixesForfeit: true,
}

export const LUDO_COLORS: LudoColor[] = ['red', 'blue', 'yellow', 'green']

export const START_OFFSET: Record<LudoColor, number> = {
  red: 0,
  blue: 13,
  yellow: 26,
  green: 39,
}

/** Main-track indices (0..51) that are safe from capture */
export const SAFE_TRACK_INDICES = new Set<number>([0, 8, 13, 21, 26, 34, 39, 47])

/** Exact 52-cell clockwise main track coordinates [row, col] on a 15x15 grid */
export const MAIN_TRACK_COORDS: ReadonlyArray<readonly [number, number]> = [
  // 0..4 (Red exit -> right)
  [6, 1], [6, 2], [6, 3], [6, 4], [6, 5],
  // 5..10 (up)
  [5, 6], [4, 6], [3, 6], [2, 6], [1, 6], [0, 6],
  // 11..12 (top turn)
  [0, 7], [0, 8],
  // 13..17 (Blue exit -> down)
  [1, 8], [2, 8], [3, 8], [4, 8], [5, 8],
  // 18..23 (right)
  [6, 9], [6, 10], [6, 11], [6, 12], [6, 13], [6, 14],
  // 24..25 (right turn)
  [7, 14], [8, 14],
  // 26..30 (Yellow exit -> left)
  [8, 13], [8, 12], [8, 11], [8, 10], [8, 9],
  // 31..36 (down)
  [9, 8], [10, 8], [11, 8], [12, 8], [13, 8], [14, 8],
  // 37..38 (bottom turn)
  [14, 7], [14, 6],
  // 39..43 (Green exit -> up)
  [13, 6], [12, 6], [11, 6], [10, 6], [9, 6],
  // 44..49 (left)
  [8, 5], [8, 4], [8, 3], [8, 2], [8, 1], [8, 0],
  // 50..51 (left turn)
  [7, 0], [6, 0],
]

export const HOME_STRETCH_COORDS: Record<LudoColor, ReadonlyArray<readonly [number, number]>> = {
  red: [[7, 1], [7, 2], [7, 3], [7, 4], [7, 5]],
  blue: [[1, 7], [2, 7], [3, 7], [4, 7], [5, 7]],
  yellow: [[7, 13], [7, 12], [7, 11], [7, 10], [7, 9]],
  green: [[13, 7], [12, 7], [11, 7], [10, 7], [9, 7]],
}

export const YARD_SLOT_COORDS: Record<LudoColor, ReadonlyArray<readonly [number, number]>> = {
  red: [[1.4, 1.4], [1.4, 3.6], [3.6, 1.4], [3.6, 3.6]],
  blue: [[1.4, 10.4], [1.4, 12.6], [3.6, 10.4], [3.6, 12.6]],
  yellow: [[10.4, 10.4], [10.4, 12.6], [12.6, 10.4], [12.6, 12.6]],
  green: [[10.4, 1.4], [10.4, 3.6], [12.6, 1.4], [12.6, 3.6]],
}

export const HOME_GOAL_COORDS: Record<LudoColor, readonly [number, number]> = {
  red: [7.0, 6.2],
  blue: [6.2, 7.0],
  yellow: [7.0, 7.8],
  green: [7.8, 7.0],
}

export interface LudoGameState {
  activeColors: LudoColor[]
  /** Progress per color for its 4 tokens: -1 = yard, 0..50 = main track, 51..55 = home stretch, 56 = finished */
  tokens: Record<LudoColor, [number, number, number, number]>
  turnIndex: number
  phase: LudoTurnPhase
  diceValue: number | null
  consecutiveSixes: number
  rankings: LudoColor[]
  winner: LudoColor | null
  rules: LudoRulesConfig
  lastEvent: string
  moveCount: number
}

export function getActiveColorsForCount(count: number): LudoColor[] {
  if (count <= 2) return ['red', 'yellow']
  if (count === 3) return ['red', 'blue', 'yellow']
  return ['red', 'blue', 'yellow', 'green']
}

export function createInitialLudoState(
  activeColors: LudoColor[] = ['red', 'yellow'],
  rules: LudoRulesConfig = DEFAULT_LUDO_RULES,
): LudoGameState {
  return {
    activeColors,
    tokens: {
      red: [-1, -1, -1, -1],
      blue: [-1, -1, -1, -1],
      yellow: [-1, -1, -1, -1],
      green: [-1, -1, -1, -1],
    },
    turnIndex: 0,
    phase: 'roll',
    diceValue: null,
    consecutiveSixes: 0,
    rankings: [],
    winner: null,
    rules,
    lastEvent: `Match started! ${activeColors[0].toUpperCase()} rolls first.`,
    moveCount: 0,
  }
}

const VALID_LUDO_COLOR_SET = new Set<string>(LUDO_COLORS)

export class LudoStateValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LudoStateValidationError'
  }
}

export function isValidLudoGameState(state: unknown): state is LudoGameState {
  if (!state || typeof state !== 'object') return false
  const s = state as Partial<LudoGameState>
  if (!Array.isArray(s.activeColors) || s.activeColors.length === 0) return false
  if (!s.activeColors.every((c) => typeof c === 'string' && VALID_LUDO_COLOR_SET.has(c))) {
    return false
  }
  if (typeof s.turnIndex !== 'number' || !Number.isInteger(s.turnIndex) || s.turnIndex < 0) {
    return false
  }
  if (!s.tokens || typeof s.tokens !== 'object') return false
  return true
}

export function getCurrentTurnColor(state: LudoGameState): LudoColor {
  if (!isValidLudoGameState(state)) {
    throw new LudoStateValidationError(
      'Invalid LudoGameState: activeColors must be a non-empty array of valid Ludo colors and turnIndex must be a non-negative integer.',
    )
  }
  return state.activeColors[state.turnIndex % state.activeColors.length]
}

export function toGlobalTrackIndex(color: LudoColor, progress: number): number | null {
  if (progress < 0 || progress > 50) return null
  return (START_OFFSET[color] + progress) % 52
}

export function getTokenBoardCoord(
  color: LudoColor,
  tokenIndex: number,
  progress: number,
): readonly [number, number] {
  if (progress < 0) return YARD_SLOT_COORDS[color][tokenIndex]
  if (progress <= 50) {
    const idx = (START_OFFSET[color] + progress) % 52
    return MAIN_TRACK_COORDS[idx]
  }
  if (progress <= 55) {
    return HOME_STRETCH_COORDS[color][progress - 51]
  }
  return HOME_GOAL_COORDS[color]
}

export function getLegalMoves(
  state: LudoGameState,
  color: LudoColor,
  diceValue: number,
): number[] {
  if (diceValue < 1 || diceValue > 6) return []
  const arr = state.tokens[color]
  const legal: number[] = []
  for (let i = 0; i < 4; i++) {
    const pos = arr[i]
    if (pos === 56) continue
    if (pos === -1) {
      if (diceValue === 6) legal.push(i)
    } else if (pos + diceValue <= 56) {
      legal.push(i)
    }
  }
  return legal
}

function advanceTurnIndex(state: LudoGameState): number {
  const n = state.activeColors.length
  for (let step = 1; step <= n; step++) {
    const nextIdx = (state.turnIndex + step) % n
    const c = state.activeColors[nextIdx]
    if (!state.rankings.includes(c)) {
      return nextIdx
    }
  }
  return state.turnIndex
}

export function applyDiceRoll(
  state: LudoGameState,
  color: LudoColor,
  diceValue: number,
): { nextState: LudoGameState; legalMoves: number[]; forfeitedByThreeSixes: boolean } {
  if (state.phase !== 'roll') {
    throw new Error('Cannot roll dice outside roll phase.')
  }
  if (getCurrentTurnColor(state) !== color) {
    throw new Error('Not your turn to roll.')
  }
  if (!Number.isInteger(diceValue) || diceValue < 1 || diceValue > 6) {
    throw new Error('Invalid dice value.')
  }

  const nextSixes = diceValue === 6 ? state.consecutiveSixes + 1 : 0
  if (state.rules.threeSixesForfeit && nextSixes >= 3) {
    const nextTurn = advanceTurnIndex(state)
    const nextColor = state.activeColors[nextTurn]
    return {
      nextState: {
        ...state,
        turnIndex: nextTurn,
        phase: 'roll',
        diceValue,
        consecutiveSixes: 0,
        lastEvent: `${color.toUpperCase()} rolled three 6s in a row — turn forfeited! ${nextColor.toUpperCase()} rolls next.`,
      },
      legalMoves: [],
      forfeitedByThreeSixes: true,
    }
  }

  const legalMoves = getLegalMoves(state, color, diceValue)
  if (legalMoves.length === 0) {
    const nextTurn = advanceTurnIndex(state)
    const nextColor = state.activeColors[nextTurn]
    return {
      nextState: {
        ...state,
        turnIndex: nextTurn,
        phase: 'roll',
        diceValue,
        consecutiveSixes: 0,
        lastEvent: `${color.toUpperCase()} rolled ${diceValue} with no legal moves. ${nextColor.toUpperCase()} rolls next.`,
      },
      legalMoves: [],
      forfeitedByThreeSixes: false,
    }
  }

  return {
    nextState: {
      ...state,
      phase: 'move',
      diceValue,
      consecutiveSixes: nextSixes,
      lastEvent: `${color.toUpperCase()} rolled ${diceValue}. Select a highlighted token.`,
    },
    legalMoves,
    forfeitedByThreeSixes: false,
  }
}

export interface MoveOutcome {
  nextState: LudoGameState
  captured: Array<{ color: LudoColor; tokenIndex: number }>
  enteredHome: boolean
  wonMatch: boolean
  bonusTurn: boolean
}

export function applyTokenMove(
  state: LudoGameState,
  color: LudoColor,
  tokenIndex: number,
): MoveOutcome {
  if (state.phase !== 'move' || state.diceValue === null) {
    throw new Error('Cannot move token before rolling dice.')
  }
  if (getCurrentTurnColor(state) !== color) {
    throw new Error('Not your turn to move.')
  }
  const dice = state.diceValue
  const legal = getLegalMoves(state, color, dice)
  if (!legal.includes(tokenIndex)) {
    throw new Error('Illegal token move.')
  }

  const nextTokens: Record<LudoColor, [number, number, number, number]> = {
    red: [...state.tokens.red] as [number, number, number, number],
    blue: [...state.tokens.blue] as [number, number, number, number],
    yellow: [...state.tokens.yellow] as [number, number, number, number],
    green: [...state.tokens.green] as [number, number, number, number],
  }

  const prevPos = nextTokens[color][tokenIndex]
  const nextPos = prevPos === -1 ? 0 : prevPos + dice
  nextTokens[color][tokenIndex] = nextPos

  const captured: Array<{ color: LudoColor; tokenIndex: number }> = []
  const globalIdx = toGlobalTrackIndex(color, nextPos)
  if (globalIdx !== null && !SAFE_TRACK_INDICES.has(globalIdx)) {
    for (const oppColor of state.activeColors) {
      if (oppColor === color) continue
      for (let i = 0; i < 4; i++) {
        const oppPos = nextTokens[oppColor][i]
        const oppGlobal = toGlobalTrackIndex(oppColor, oppPos)
        if (oppGlobal === globalIdx) {
          nextTokens[oppColor][i] = -1
          captured.push({ color: oppColor, tokenIndex: i })
        }
      }
    }
  }

  const enteredHome = nextPos === 56
  const allHome = nextTokens[color].every((p) => p === 56)
  const nextRankings =
    allHome && !state.rankings.includes(color)
      ? [...state.rankings, color]
      : [...state.rankings]

  const remainingActive = state.activeColors.filter((c) => !nextRankings.includes(c))
  const wonMatch = allHome && nextRankings.length === 1
  const matchFinished = remainingActive.length <= 1

  if (matchFinished) {
    const finalRankings =
      remainingActive.length === 1 ? [...nextRankings, remainingActive[0]] : nextRankings
    return {
      nextState: {
        ...state,
        tokens: nextTokens,
        phase: 'finished',
        diceValue: null,
        consecutiveSixes: 0,
        rankings: finalRankings,
        winner: finalRankings[0] ?? color,
        moveCount: state.moveCount + 1,
        lastEvent: `${(finalRankings[0] ?? color).toUpperCase()} wins the Ludo Party match!`,
      },
      captured,
      enteredHome,
      wonMatch: true,
      bonusTurn: false,
    }
  }

  const bonusTurn =
    !allHome &&
    ((dice === 6 && state.rules.bonusTurnOnSix) ||
      (captured.length > 0 && state.rules.bonusTurnOnCapture) ||
      (enteredHome && state.rules.bonusTurnOnHome))

  const nextTurnIndex = bonusTurn ? state.turnIndex : advanceTurnIndex({ ...state, rankings: nextRankings })
  const nextColor = state.activeColors[nextTurnIndex]

  let eventText = `${color.toUpperCase()} moved token #${tokenIndex + 1}`
  if (prevPos === -1) eventText = `${color.toUpperCase()} entered a token onto the board`
  if (captured.length > 0) {
    eventText += ` and captured ${captured.map((c) => c.color.toUpperCase()).join(', ')}!`
  } else if (enteredHome) {
    eventText += ` into Home!`
  }
  if (bonusTurn) {
    eventText += ` Bonus roll for ${color.toUpperCase()}!`
  } else {
    eventText += ` ${nextColor.toUpperCase()}'s turn.`
  }

  return {
    nextState: {
      ...state,
      tokens: nextTokens,
      turnIndex: nextTurnIndex,
      phase: 'roll',
      diceValue: null,
      consecutiveSixes: bonusTurn && dice === 6 ? state.consecutiveSixes : 0,
      rankings: nextRankings,
      winner: nextRankings[0] ?? null,
      moveCount: state.moveCount + 1,
      lastEvent: eventText,
    },
    captured,
    enteredHome,
    wonMatch,
    bonusTurn,
  }
}

export function chooseAiMove(
  state: LudoGameState,
  color: LudoColor,
  diceValue: number,
  difficulty: AiDifficulty = 'medium',
): number | null {
  const legal = getLegalMoves(state, color, diceValue)
  if (legal.length === 0) return null
  if (legal.length === 1) return legal[0]
  if (difficulty === 'easy') {
    return legal[0]
  }

  let bestIdx = legal[0]
  let bestScore = -Infinity

  for (const idx of legal) {
    const cur = state.tokens[color][idx]
    const next = cur === -1 ? 0 : cur + diceValue
    let score = 0

    if (next === 56) score += 120
    if (cur === -1) score += 70
    if (next >= 51 && cur < 51) score += 60

    const globalIdx = toGlobalTrackIndex(color, next)
    if (globalIdx !== null) {
      if (SAFE_TRACK_INDICES.has(globalIdx)) {
        score += 45
      } else {
        for (const opp of state.activeColors) {
          if (opp === color) continue
          for (let j = 0; j < 4; j++) {
            if (toGlobalTrackIndex(opp, state.tokens[opp][j]) === globalIdx) {
              score += 140
            }
          }
        }
      }
    }

    if (difficulty === 'hard') {
      const curGlobal = toGlobalTrackIndex(color, cur)
      if (curGlobal !== null && SAFE_TRACK_INDICES.has(curGlobal)) {
        score -= 10
      }
      score += next * 0.5
    } else {
      score += next * 0.25
    }

    if (score > bestScore) {
      bestScore = score
      bestIdx = idx
    }
  }

  return bestIdx
}
