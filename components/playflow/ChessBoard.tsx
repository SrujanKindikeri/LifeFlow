'use client'

import { useMemo, useState } from 'react'
import { Chess, type Square } from 'chess.js'
import type { ChessSide } from '@/lib/playflow/chessEngine'

interface ChessBoardProps {
  fen: string
  mySide: ChessSide | null
  orientation?: ChessSide
  disabled?: boolean
  lastMove?: { from: string; to: string } | null
  onMove: (move: { from: string; to: string; promotion?: 'q' | 'r' | 'b' | 'n' }) => void
}

const PIECE_UNICODE: Record<string, string> = {
  wp: '♙',
  wn: '♘',
  wb: '♗',
  wr: '♖',
  wq: '♕',
  wk: '♔',
  bp: '♟',
  bn: '♞',
  bb: '♝',
  br: '♜',
  bq: '♛',
  bk: '♚',
}

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const
const RANKS = ['8', '7', '6', '5', '4', '3', '2', '1'] as const

export function ChessBoard({
  fen,
  mySide,
  orientation,
  disabled = false,
  lastMove = null,
  onMove,
}: ChessBoardProps) {
  const [selectedSquare, setSelectedSquare] = useState<Square | null>(null)
  const [dragFrom, setDragFrom] = useState<Square | null>(null)
  const [pendingPromotion, setPendingPromotion] = useState<{ from: Square; to: Square } | null>(null)

  const boardOrientation: ChessSide = orientation ?? mySide ?? 'w'

  const { chess, boardGrid, legalTargets, checkSquare } = useMemo(() => {
    const c = new Chess(fen)
    const grid = c.board()
    const targets = new Map<string, { isCapture: boolean; isPromotion: boolean }>()

    if (selectedSquare && !disabled && mySide && c.turn() === mySide) {
      const moves = c.moves({ square: selectedSquare, verbose: true })
      for (const m of moves) {
        const existing = targets.get(m.to)
        targets.set(m.to, {
          isCapture: Boolean(m.captured) || Boolean(existing?.isCapture),
          isPromotion: Boolean(m.promotion) || Boolean(existing?.isPromotion),
        })
      }
    }

    let inCheckSq: string | null = null
    if (c.inCheck()) {
      const turnColor = c.turn()
      for (let r = 0; r < 8; r++) {
        for (let col = 0; col < 8; col++) {
          const p = grid[r][col]
          if (p && p.type === 'k' && p.color === turnColor) {
            inCheckSq = p.square
          }
        }
      }
    }

    return { chess: c, boardGrid: grid, legalTargets: targets, checkSquare: inCheckSq }
  }, [fen, selectedSquare, disabled, mySide])

  const displayRanks = boardOrientation === 'w' ? RANKS : [...RANKS].reverse()
  const displayFiles = boardOrientation === 'w' ? FILES : [...FILES].reverse()

  const tryMove = (from: Square, to: Square) => {
    if (disabled || !mySide || chess.turn() !== mySide) return
    const moves = chess.moves({ square: from, verbose: true }).filter((m) => m.to === to)
    if (moves.length === 0) return

    if (moves.some((m) => Boolean(m.promotion))) {
      setPendingPromotion({ from, to })
      return
    }

    setSelectedSquare(null)
    onMove({ from, to })
  }

  const handleSquareClick = (sq: Square) => {
    if (disabled || !mySide || chess.turn() !== mySide) return

    if (selectedSquare && legalTargets.has(sq)) {
      tryMove(selectedSquare, sq)
      return
    }

    const piece = chess.get(sq)
    if (piece && piece.color === mySide) {
      setSelectedSquare((prev) => (prev === sq ? null : sq))
    } else {
      setSelectedSquare(null)
    }
  }

  return (
    <div className="relative mx-auto w-full max-w-[560px] select-none">
      <div className="aspect-square w-full overflow-hidden rounded-2xl border-2 border-slate-800/20 shadow-xl">
        <div className="grid h-full w-full grid-cols-8 grid-rows-8">
          {displayRanks.map((rank, rIdx) =>
            displayFiles.map((file, fIdx) => {
              const sq = `${file}${rank}` as Square
              const boardRow = 8 - Number(rank)
              const boardCol = FILES.indexOf(file)
              const piece = boardGrid[boardRow]?.[boardCol] ?? null
              const isLight = (boardRow + boardCol) % 2 === 0
              const isSelected = selectedSquare === sq
              const isLastMove = lastMove?.from === sq || lastMove?.to === sq
              const isCheck = checkSquare === sq
              const legal = legalTargets.get(sq)
              const canDrag = !disabled && Boolean(piece && mySide && piece.color === mySide && chess.turn() === mySide)

              let bg = isLight ? '#F0D9B5' : '#B58863'
              if (isLastMove) bg = isLight ? '#CDD26A' : '#AAA23A'
              if (isSelected) bg = '#7FA650'
              if (isCheck) bg = '#E11D48'

              return (
                <div
                  key={sq}
                  role="button"
                  tabIndex={0}
                  aria-label={`Square ${sq}${piece ? ` ${piece.color === 'w' ? 'White' : 'Black'} ${piece.type}` : ''}`}
                  onClick={() => handleSquareClick(sq)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault()
                      handleSquareClick(sq)
                    }
                  }}
                  onDragOver={(e) => {
                    if (!disabled) e.preventDefault()
                  }}
                  onDrop={(e) => {
                    e.preventDefault()
                    if (dragFrom && dragFrom !== sq) {
                      tryMove(dragFrom, sq)
                    }
                    setDragFrom(null)
                  }}
                  className="relative flex items-center justify-center transition-colors duration-150 cursor-pointer"
                  style={{ backgroundColor: bg }}
                >
                  {/* Rank label on left edge */}
                  {fIdx === 0 && (
                    <span
                      className="pointer-events-none absolute left-1 top-0.5 text-[10px] font-bold leading-none"
                      style={{ color: isLight ? '#8A6240' : '#F0D9B5' }}
                    >
                      {rank}
                    </span>
                  )}

                  {/* File label on bottom edge */}
                  {rIdx === 7 && (
                    <span
                      className="pointer-events-none absolute bottom-0.5 right-1 text-[10px] font-bold leading-none"
                      style={{ color: isLight ? '#8A6240' : '#F0D9B5' }}
                    >
                      {file}
                    </span>
                  )}

                  {/* Legal move indicator */}
                  {legal && !legal.isCapture && (
                    <span className="pointer-events-none h-[28%] w-[28%] rounded-full bg-slate-900/25" />
                  )}
                  {legal && legal.isCapture && (
                    <span className="pointer-events-none absolute inset-[6%] rounded-full border-4 border-slate-900/35" />
                  )}

                  {/* Chess piece */}
                  {piece && (
                    <span
                      draggable={canDrag}
                      onDragStart={() => {
                        if (!canDrag) return
                        setDragFrom(sq)
                        setSelectedSquare(sq)
                      }}
                      onDragEnd={() => setDragFrom(null)}
                      className={`z-10 flex h-full w-full items-center justify-center text-[clamp(1.6rem,5.2vw,3rem)] leading-none transition-transform duration-150 ${
                        canDrag ? 'cursor-grab active:cursor-grabbing hover:scale-105' : ''
                      }`}
                      style={{
                        color: piece.color === 'w' ? '#FFFFFF' : '#111827',
                        textShadow:
                          piece.color === 'w'
                            ? '0 1px 2px rgba(0,0,0,0.85), 0 0 1px rgba(0,0,0,0.9)'
                            : '0 1px 2px rgba(255,255,255,0.35)',
                      }}
                    >
                      {PIECE_UNICODE[`${piece.color}${piece.type}`]}
                    </span>
                  )}
                </div>
              )
            }),
          )}
        </div>
      </div>

      {/* Promotion Selection Dialog */}
      {pendingPromotion && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center rounded-2xl bg-slate-900/50 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-label="Choose pawn promotion piece"
        >
          <div className="rounded-2xl border border-white/60 bg-white p-4 shadow-2xl space-y-3 text-center">
            <p className="text-xs font-bold uppercase tracking-wider text-slate-600">
              Promote Pawn
            </p>
            <div className="flex items-center gap-2">
              {(['q', 'r', 'b', 'n'] as const).map((promo) => (
                <button
                  key={promo}
                  type="button"
                  onClick={() => {
                    const { from, to } = pendingPromotion
                    setPendingPromotion(null)
                    setSelectedSquare(null)
                    onMove({ from, to, promotion: promo })
                  }}
                  className="flex h-14 w-14 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-3xl hover:border-indigo-400 hover:bg-indigo-50 transition cursor-pointer"
                >
                  {PIECE_UNICODE[`${mySide ?? 'w'}${promo}`]}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => setPendingPromotion(null)}
              className="text-xs font-medium text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
