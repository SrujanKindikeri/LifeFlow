import { Chess, type Move, type PieceSymbol, type Square } from 'chess.js'

export type ChessSide = 'w' | 'b'

export type ChessTimeControlKey =
  | 'bullet_1'
  | 'blitz_3'
  | 'blitz_5'
  | 'rapid_10'
  | 'rapid_15'
  | 'untimed'

export type ChessRatingCategory = 'bullet' | 'blitz' | 'rapid'

export type ChessResultReason =
  | 'checkmate'
  | 'resignation'
  | 'draw_agreement'
  | 'stalemate'
  | 'repetition'
  | 'fifty_move'
  | 'insufficient_material'
  | 'timeout'
  | 'disconnect_forfeit'
  | 'ended_by_host'

export interface ChessMoveRecord {
  san: string
  from: string
  to: string
  piece: string
  color: ChessSide
  promotion?: string
  captured?: string
  fen: string
  timestamp: number
}

export interface ChessGameState {
  fen: string
  turn: ChessSide
  phase: 'waiting' | 'playing' | 'finished'
  timeControl: ChessTimeControlKey
  initialMs: number | null
  clocks: { w: number | null; b: number | null }
  lastMoveAt: number | null
  lastMove: { from: string; to: string } | null
  moves: ChessMoveRecord[]
  captured: { w: string[]; b: string[] }
  drawOfferBy: ChessSide | null
  winnerSide: ChessSide | null
  isDraw: boolean
  resultReason: ChessResultReason | null
  positionCounts?: Record<string, number>
  lastEvent: string
}

export const CHESS_TIME_CONTROLS: Record<
  ChessTimeControlKey,
  { key: ChessTimeControlKey; label: string; category: ChessRatingCategory; initialMs: number | null }
> = {
  bullet_1: { key: 'bullet_1', label: '1 min (Bullet)', category: 'bullet', initialMs: 60_000 },
  blitz_3: { key: 'blitz_3', label: '3 min (Blitz)', category: 'blitz', initialMs: 180_000 },
  blitz_5: { key: 'blitz_5', label: '5 min (Blitz)', category: 'blitz', initialMs: 300_000 },
  rapid_10: { key: 'rapid_10', label: '10 min (Rapid)', category: 'rapid', initialMs: 600_000 },
  rapid_15: { key: 'rapid_15', label: '15 min (Rapid)', category: 'rapid', initialMs: 900_000 },
  untimed: { key: 'untimed', label: 'Untimed', category: 'rapid', initialMs: null },
}

export function getTimeControlConfig(key?: string | null) {
  if (key && key in CHESS_TIME_CONTROLS) {
    return CHESS_TIME_CONTROLS[key as ChessTimeControlKey]
  }
  return CHESS_TIME_CONTROLS.blitz_5
}

function fenPositionKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ')
}

export function createInitialChessState(
  timeControl: ChessTimeControlKey = 'blitz_5',
  phase: 'waiting' | 'playing' = 'waiting',
  nowMs: number = Date.now(),
): ChessGameState {
  const cfg = getTimeControlConfig(timeControl)
  const chess = new Chess()
  const fen = chess.fen()
  return {
    fen,
    turn: 'w',
    phase,
    timeControl: cfg.key,
    initialMs: cfg.initialMs,
    clocks: { w: cfg.initialMs, b: cfg.initialMs },
    lastMoveAt: phase === 'playing' && cfg.initialMs !== null ? nowMs : null,
    lastMove: null,
    moves: [],
    captured: { w: [], b: [] },
    drawOfferBy: null,
    winnerSide: null,
    isDraw: false,
    resultReason: null,
    positionCounts: { [fenPositionKey(fen)]: 1 },
    lastEvent: phase === 'playing' ? 'Chess match started. White to move.' : 'Waiting for opponent.',
  }
}

export function computeChessClockSnapshot(
  state: ChessGameState,
  nowMs: number = Date.now(),
): { w: number | null; b: number | null; expiredSide: ChessSide | null } {
  if (state.initialMs === null || state.clocks.w === null || state.clocks.b === null) {
    return { w: null, b: null, expiredSide: null }
  }
  if (state.phase !== 'playing' || !state.lastMoveAt) {
    return {
      w: state.clocks.w,
      b: state.clocks.b,
      expiredSide: state.clocks.w <= 0 ? 'w' : state.clocks.b <= 0 ? 'b' : null,
    }
  }
  const elapsed = Math.max(0, nowMs - state.lastMoveAt)
  const w = state.turn === 'w' ? Math.max(0, state.clocks.w - elapsed) : state.clocks.w
  const b = state.turn === 'b' ? Math.max(0, state.clocks.b - elapsed) : state.clocks.b
  const expiredSide: ChessSide | null = w <= 0 ? 'w' : b <= 0 ? 'b' : null
  return { w, b, expiredSide }
}

export function getLegalChessMovesFrom(fen: string, square?: Square): Move[] {
  const chess = new Chess(fen)
  return square ? chess.moves({ square, verbose: true }) : chess.moves({ verbose: true })
}

export function isKingInCheck(fen: string): { inCheck: boolean; turn: ChessSide } {
  const chess = new Chess(fen)
  return { inCheck: chess.inCheck(), turn: chess.turn() }
}

export function applyChessMove(
  state: ChessGameState,
  side: ChessSide,
  input: { from: string; to: string; promotion?: string },
  nowMs: number = Date.now(),
): {
  nextState: ChessGameState
  move: ChessMoveRecord
  isCheck: boolean
  isCheckmate: boolean
  isDraw: boolean
  timedOut: boolean
} {
  if (state.phase !== 'playing') {
    throw new Error('Match is not active.')
  }

  const chess = new Chess(state.fen)
  if (chess.turn() !== side) {
    throw new Error('It is not your turn.')
  }

  // Check clock expiration before applying move
  const clockSnap = computeChessClockSnapshot(state, nowMs)
  if (clockSnap.expiredSide === side) {
    const winnerSide: ChessSide = side === 'w' ? 'b' : 'w'
    const nextState: ChessGameState = {
      ...state,
      phase: 'finished',
      clocks: { w: clockSnap.w, b: clockSnap.b },
      winnerSide,
      isDraw: false,
      resultReason: 'timeout',
      drawOfferBy: null,
      lastEvent: `${side === 'w' ? 'White' : 'Black'} ran out of time. ${winnerSide === 'w' ? 'White' : 'Black'} wins!`,
    }
    return {
      nextState,
      move: state.moves[state.moves.length - 1] ?? {
        san: '',
        from: input.from,
        to: input.to,
        piece: 'p',
        color: side,
        fen: state.fen,
        timestamp: nowMs,
      },
      isCheck: false,
      isCheckmate: false,
      isDraw: false,
      timedOut: true,
    }
  }

  let executed: Move
  try {
    executed = chess.move({
      from: input.from,
      to: input.to,
      promotion: (input.promotion as PieceSymbol | undefined) ?? 'q',
    })
  } catch {
    throw new Error('Illegal chess move.')
  }

  const nextCaptured = {
    w: [...(state.captured?.w ?? [])],
    b: [...(state.captured?.b ?? [])],
  }
  if (executed.captured) {
    nextCaptured[side].push(executed.captured)
  }

  const moveRecord: ChessMoveRecord = {
    san: executed.san,
    from: executed.from,
    to: executed.to,
    piece: executed.piece,
    color: side,
    ...(executed.promotion ? { promotion: executed.promotion } : {}),
    ...(executed.captured ? { captured: executed.captured } : {}),
    fen: chess.fen(),
    timestamp: nowMs,
  }

  let phase: ChessGameState['phase'] = 'playing'
  let winnerSide: ChessSide | null = null
  let isDraw = false
  let resultReason: ChessResultReason | null = null
  let lastEvent = `${side === 'w' ? 'White' : 'Black'} played ${executed.san}.`

  const nextFen = chess.fen()
  const posKey = fenPositionKey(nextFen)
  const nextPositionCounts: Record<string, number> = { ...(state.positionCounts ?? {}) }
  nextPositionCounts[posKey] = (nextPositionCounts[posKey] ?? 0) + 1

  const isCheckmate = chess.isCheckmate()
  const isCheck = chess.inCheck()
  const isRepetition = chess.isThreefoldRepetition() || nextPositionCounts[posKey] >= 3

  if (isCheckmate) {
    phase = 'finished'
    winnerSide = side
    resultReason = 'checkmate'
    lastEvent = `Checkmate! ${side === 'w' ? 'White' : 'Black'} wins with ${executed.san}.`
  } else if (chess.isStalemate()) {
    phase = 'finished'
    isDraw = true
    resultReason = 'stalemate'
    lastEvent = 'Draw by stalemate.'
  } else if (isRepetition) {
    phase = 'finished'
    isDraw = true
    resultReason = 'repetition'
    lastEvent = 'Draw by threefold repetition.'
  } else if (chess.isInsufficientMaterial()) {
    phase = 'finished'
    isDraw = true
    resultReason = 'insufficient_material'
    lastEvent = 'Draw by insufficient material.'
  } else if (chess.isDraw()) {
    phase = 'finished'
    isDraw = true
    resultReason = 'fifty_move'
    lastEvent = 'Draw by 50-move rule.'
  } else if (isCheck) {
    lastEvent = `${side === 'w' ? 'White' : 'Black'} played ${executed.san} — Check!`
  }

  const nextState: ChessGameState = {
    ...state,
    fen: nextFen,
    turn: chess.turn(),
    phase,
    clocks: { w: clockSnap.w, b: clockSnap.b },
    lastMoveAt: phase === 'playing' && state.initialMs !== null ? nowMs : null,
    lastMove: { from: executed.from, to: executed.to },
    moves: [...state.moves, moveRecord],
    captured: nextCaptured,
    drawOfferBy: null,
    winnerSide,
    isDraw,
    resultReason,
    positionCounts: nextPositionCounts,
    lastEvent,
  }

  return {
    nextState,
    move: moveRecord,
    isCheck,
    isCheckmate,
    isDraw,
    timedOut: false,
  }
}

export function computeEloUpdate(
  ratingA: number,
  ratingB: number,
  scoreA: 0 | 0.5 | 1,
  kFactor: number = 32,
): { newA: number; newB: number; deltaA: number; deltaB: number } {
  const expectedA = 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400))
  const expectedB = 1 - expectedA
  const scoreB = 1 - scoreA
  const newA = Math.max(100, Math.round(ratingA + kFactor * (scoreA - expectedA)))
  const newB = Math.max(100, Math.round(ratingB + kFactor * (scoreB - expectedB)))
  return {
    newA,
    newB,
    deltaA: newA - ratingA,
    deltaB: newB - ratingB,
  }
}

const PIECE_VALUES: Record<PieceSymbol, number> = {
  p: 100,
  n: 320,
  b: 330,
  r: 500,
  q: 900,
  k: 20000,
}

const CENTER_SQUARES = new Set(['d4', 'e4', 'd5', 'e5'])
const EXTENDED_CENTER = new Set(['c3', 'd3', 'e3', 'f3', 'c4', 'f4', 'c5', 'f5', 'c6', 'd6', 'e6', 'f6'])

function evaluateBoard(chess: Chess, aiSide: ChessSide): number {
  if (chess.isCheckmate()) {
    return chess.turn() === aiSide ? -99999 : 99999
  }
  if (chess.isDraw()) return 0

  let score = 0
  const board = chess.board()
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      const sq = board[r][c]
      if (!sq) continue
      let val = PIECE_VALUES[sq.type]
      if (CENTER_SQUARES.has(sq.square)) val += 25
      else if (EXTENDED_CENTER.has(sq.square)) val += 10
      score += sq.color === aiSide ? val : -val
    }
  }
  if (chess.inCheck()) {
    score += chess.turn() === aiSide ? -35 : 35
  }
  return score
}

function orderMoves(moves: Move[]): Move[] {
  return [...moves].sort((a, b) => {
    const scoreA = (a.captured ? PIECE_VALUES[a.captured] : 0) + (a.promotion ? 800 : 0)
    const scoreB = (b.captured ? PIECE_VALUES[b.captured] : 0) + (b.promotion ? 800 : 0)
    return scoreB - scoreA
  })
}

function minimax(
  chess: Chess,
  depth: number,
  alpha: number,
  beta: number,
  maximizing: boolean,
  aiSide: ChessSide,
): number {
  if (depth === 0 || chess.isGameOver()) {
    return evaluateBoard(chess, aiSide)
  }

  const moves = orderMoves(chess.moves({ verbose: true }))
  if (maximizing) {
    let maxEval = -Infinity
    for (const m of moves) {
      chess.move(m)
      const ev = minimax(chess, depth - 1, alpha, beta, false, aiSide)
      chess.undo()
      if (ev > maxEval) maxEval = ev
      if (ev > alpha) alpha = ev
      if (beta <= alpha) break
    }
    return maxEval
  }

  let minEval = Infinity
  for (const m of moves) {
    chess.move(m)
    const ev = minimax(chess, depth - 1, alpha, beta, true, aiSide)
    chess.undo()
    if (ev < minEval) minEval = ev
    if (ev < beta) beta = ev
    if (beta <= alpha) break
  }
  return minEval
}

export function chooseChessAiMove(
  fen: string,
  difficulty: 'easy' | 'medium' | 'hard' = 'medium',
): { from: string; to: string; promotion?: string } | null {
  const chess = new Chess(fen)
  const legal = chess.moves({ verbose: true })
  if (legal.length === 0) return null

  const aiSide = chess.turn()
  const ordered = orderMoves(legal)

  if (difficulty === 'easy') {
    // Score each 1-ply move and pick from top 4 tactical/positional candidates so it plays legal, sensible moves
    const scored = ordered.map((m) => {
      chess.move(m)
      const score = evaluateBoard(chess, aiSide)
      chess.undo()
      return { m, score }
    })
    scored.sort((a, b) => b.score - a.score)
    const pool = scored.slice(0, Math.min(4, scored.length))
    const chosen = pool[Math.floor(Math.random() * pool.length)].m
    return {
      from: chosen.from,
      to: chosen.to,
      ...(chosen.promotion ? { promotion: chosen.promotion } : {}),
    }
  }

  const depth = difficulty === 'hard' ? 3 : 2
  let bestMove = ordered[0]
  let bestScore = -Infinity

  for (const m of ordered) {
    chess.move(m)
    const score = minimax(chess, depth - 1, -Infinity, Infinity, false, aiSide)
    chess.undo()
    if (score > bestScore) {
      bestScore = score
      bestMove = m
    }
  }

  return {
    from: bestMove.from,
    to: bestMove.to,
    ...(bestMove.promotion ? { promotion: bestMove.promotion } : {}),
  }
}
