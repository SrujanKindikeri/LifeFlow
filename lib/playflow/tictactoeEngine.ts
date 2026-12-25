export type XoMark = 'X' | 'O'
export type XoDifficulty = 'easy' | 'medium' | 'hard'

export interface XoScores {
  X: number
  O: number
  draws: number
}

export interface XoGameState {
  board: Array<XoMark | null>
  turn: XoMark
  phase: 'waiting' | 'playing' | 'finished'
  winnerMark: XoMark | null
  winningLine: [number, number, number] | null
  isDraw: boolean
  moveCount: number
  scores: XoScores
  lastEvent: string
}

export const WINNING_LINES: ReadonlyArray<readonly [number, number, number]> = [
  [0, 1, 2],
  [3, 4, 5],
  [6, 7, 8],
  [0, 3, 6],
  [1, 4, 7],
  [2, 5, 8],
  [0, 4, 8],
  [2, 4, 6],
]

export function createInitialXoState(
  phase: 'waiting' | 'playing' = 'waiting',
  scores: XoScores = { X: 0, O: 0, draws: 0 },
): XoGameState {
  return {
    board: Array<XoMark | null>(9).fill(null),
    turn: 'X',
    phase,
    winnerMark: null,
    winningLine: null,
    isDraw: false,
    moveCount: 0,
    scores: { ...scores },
    lastEvent: phase === 'playing' ? 'Match started! Player X goes first.' : 'Waiting for opponent.',
  }
}

export function isValidXoGameState(state: unknown): state is XoGameState {
  if (!state || typeof state !== 'object') return false
  const s = state as Partial<XoGameState>
  if (!Array.isArray(s.board) || s.board.length !== 9) return false
  if (s.turn !== 'X' && s.turn !== 'O') return false
  return true
}

export function detectXoWinner(board: ReadonlyArray<XoMark | null>): {
  winnerMark: XoMark
  winningLine: [number, number, number]
} | null {
  for (const line of WINNING_LINES) {
    const [a, b, c] = line
    const mark = board[a]
    if (mark && mark === board[b] && mark === board[c]) {
      return { winnerMark: mark, winningLine: [a, b, c] }
    }
  }
  return null
}

export function applyXoMove(
  state: XoGameState,
  mark: XoMark,
  cellIndex: number,
): {
  nextState: XoGameState
  won: boolean
  isDraw: boolean
} {
  if (!isValidXoGameState(state)) {
    throw new Error('Invalid X & O game state.')
  }
  if (state.phase !== 'playing') {
    throw new Error('Match is not active.')
  }
  if (state.turn !== mark) {
    throw new Error('It is not your turn.')
  }
  if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex > 8) {
    throw new Error('Invalid board cell.')
  }
  if (state.board[cellIndex] !== null) {
    throw new Error('That cell is already occupied.')
  }

  const nextBoard = [...state.board]
  nextBoard[cellIndex] = mark
  const nextMoveCount = (state.moveCount ?? 0) + 1
  const winInfo = detectXoWinner(nextBoard)
  const isFull = nextBoard.every((c) => c !== null)

  if (winInfo) {
    const nextScores: XoScores = {
      ...(state.scores ?? { X: 0, O: 0, draws: 0 }),
      [winInfo.winnerMark]: ((state.scores?.[winInfo.winnerMark]) ?? 0) + 1,
    }
    return {
      nextState: {
        ...state,
        board: nextBoard,
        phase: 'finished',
        winnerMark: winInfo.winnerMark,
        winningLine: winInfo.winningLine,
        isDraw: false,
        moveCount: nextMoveCount,
        scores: nextScores,
        lastEvent: `Player ${winInfo.winnerMark} wins!`,
      },
      won: true,
      isDraw: false,
    }
  }

  if (isFull) {
    const nextScores: XoScores = {
      ...(state.scores ?? { X: 0, O: 0, draws: 0 }),
      draws: (state.scores?.draws ?? 0) + 1,
    }
    return {
      nextState: {
        ...state,
        board: nextBoard,
        phase: 'finished',
        winnerMark: null,
        winningLine: null,
        isDraw: true,
        moveCount: nextMoveCount,
        scores: nextScores,
        lastEvent: 'Match ended in a draw!',
      },
      won: false,
      isDraw: true,
    }
  }

  const nextTurn: XoMark = mark === 'X' ? 'O' : 'X'
  return {
    nextState: {
      ...state,
      board: nextBoard,
      turn: nextTurn,
      moveCount: nextMoveCount,
      lastEvent: `Player ${mark} placed on cell ${cellIndex + 1}. Player ${nextTurn}'s turn.`,
    },
    won: false,
    isDraw: false,
  }
}

function findImmediateWinningCell(
  board: ReadonlyArray<XoMark | null>,
  mark: XoMark,
): number | null {
  for (let i = 0; i < 9; i++) {
    if (board[i] !== null) continue
    const copy = [...board]
    copy[i] = mark
    if (detectXoWinner(copy)) return i
  }
  return null
}

function minimaxXo(
  board: Array<XoMark | null>,
  depth: number,
  isMaximizing: boolean,
  aiMark: XoMark,
  humanMark: XoMark,
): number {
  const win = detectXoWinner(board)
  if (win) {
    return win.winnerMark === aiMark ? 10 - depth : depth - 10
  }
  if (board.every((c) => c !== null)) return 0

  if (isMaximizing) {
    let best = -Infinity
    for (let i = 0; i < 9; i++) {
      if (board[i] !== null) continue
      board[i] = aiMark
      const score = minimaxXo(board, depth + 1, false, aiMark, humanMark)
      board[i] = null
      if (score > best) best = score
    }
    return best
  }

  let best = Infinity
  for (let i = 0; i < 9; i++) {
    if (board[i] !== null) continue
    board[i] = humanMark
    const score = minimaxXo(board, depth + 1, true, aiMark, humanMark)
    board[i] = null
    if (score < best) best = score
  }
  return best
}

export function chooseXoAiMove(
  board: ReadonlyArray<XoMark | null>,
  aiMark: XoMark,
  difficulty: XoDifficulty = 'medium',
): number | null {
  const emptyCells: number[] = []
  for (let i = 0; i < 9; i++) {
    if (board[i] === null) emptyCells.push(i)
  }
  if (emptyCells.length === 0) return null

  if (difficulty === 'easy') {
    return emptyCells[Math.floor(Math.random() * emptyCells.length)]
  }

  const humanMark: XoMark = aiMark === 'X' ? 'O' : 'X'

  if (difficulty === 'medium') {
    const winMove = findImmediateWinningCell(board, aiMark)
    if (winMove !== null) return winMove
    const blockMove = findImmediateWinningCell(board, humanMark)
    if (blockMove !== null) return blockMove
    return emptyCells[Math.floor(Math.random() * emptyCells.length)]
  }

  // Hard: optimal Minimax
  const copy = [...board]
  let bestScore = -Infinity
  let bestCell = emptyCells[0]
  for (const cell of emptyCells) {
    copy[cell] = aiMark
    const score = minimaxXo(copy, 0, false, aiMark, humanMark)
    copy[cell] = null
    if (score > bestScore) {
      bestScore = score
      bestCell = cell
    }
  }
  return bestCell
}
