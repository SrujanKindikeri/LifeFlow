'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Crown } from 'lucide-react'
import {
  SNAKES_LADDERS_THEMES,
  getSquareCenterPercent,
  type SnakesLaddersBoard as SnakesLaddersBoardData,
  type SnakesLaddersLastEvent,
} from '@/lib/playflow/snakesLaddersEngine'

export interface BoardPlayerToken {
  userId: string
  name: string
  color: 'red' | 'blue' | 'yellow' | 'green'
  position: number
}

const TOKEN_COLORS: Record<string, { bg: string; ring: string }> = {
  red: { bg: '#EF4444', ring: '#FCA5A5' },
  blue: { bg: '#3B82F6', ring: '#93C5FD' },
  yellow: { bg: '#EAB308', ring: '#FDE047' },
  green: { bg: '#22C55E', ring: '#86EFAC' },
}

function buildGridSquares(): number[] {
  const squares: number[] = []
  for (let row = 0; row < 10; row++) {
    const rowFromBottom = 9 - row
    const start = rowFromBottom * 10 + 1
    for (let col = 0; col < 10; col++) {
      const sq = rowFromBottom % 2 === 0 ? start + col : start + (9 - col)
      squares.push(sq)
    }
  }
  return squares
}

const GRID_SQUARES = buildGridSquares()

export function SnakesLaddersBoard({
  board,
  players,
  currentTurnUserId,
  lastEvent,
  isFullscreen = false,
}: {
  board: SnakesLaddersBoardData
  players: BoardPlayerToken[]
  currentTurnUserId: string | null
  lastEvent: SnakesLaddersLastEvent | null
  isFullscreen?: boolean
}) {
  const theme = SNAKES_LADDERS_THEMES[board.themeId] ?? SNAKES_LADDERS_THEMES.emerald_garden
  const [animatedPos, setAnimatedPos] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {}
    for (const p of players) init[p.userId] = p.position
    return init
  })
  const lastSeqRef = useRef<number>(lastEvent?.seq ?? 0)

  // Sync or animate square-by-square when a new move event arrives
  useEffect(() => {
    if (!lastEvent || lastEvent.seq === lastSeqRef.current) {
      const synced: Record<string, number> = {}
      for (const p of players) synced[p.userId] = p.position
      setAnimatedPos(synced)
      return
    }

    lastSeqRef.current = lastEvent.seq
    const timers: Array<ReturnType<typeof setTimeout>> = []
    const steps = lastEvent.path.length > 0 ? lastEvent.path : [lastEvent.finalPosition]

    steps.forEach((sq, idx) => {
      const t = setTimeout(() => {
        setAnimatedPos((prev) => ({ ...prev, [lastEvent.playerId]: sq }))
      }, idx * 135)
      timers.push(t)
    })

    if (lastEvent.finalPosition !== lastEvent.landedOn) {
      const slideTimer = setTimeout(() => {
        setAnimatedPos((prev) => ({ ...prev, [lastEvent.playerId]: lastEvent.finalPosition }))
      }, steps.length * 135 + 160)
      timers.push(slideTimer)
    }

    return () => {
      timers.forEach((t) => clearTimeout(t))
    }
  }, [lastEvent, players])

  const currentTurnSquare = useMemo(() => {
    if (!currentTurnUserId) return null
    return animatedPos[currentTurnUserId] ?? players.find((p) => p.userId === currentTurnUserId)?.position ?? 0
  }, [animatedPos, currentTurnUserId, players])

  const snakeFromSet = useMemo(() => new Set(board.snakes.map((s) => s.from)), [board.snakes])
  const ladderFromSet = useMemo(() => new Set(board.ladders.map((l) => l.from)), [board.ladders])

  // Group players by square to offset overlapping tokens cleanly
  const playersBySquare = useMemo(() => {
    const map = new Map<number, BoardPlayerToken[]>()
    for (const p of players) {
      const sq = animatedPos[p.userId] ?? p.position ?? 0
      const list = map.get(sq) ?? []
      list.push(p)
      map.set(sq, list)
    }
    return map
  }, [players, animatedPos])

  return (
    <div className="flex flex-col items-center justify-center w-full">
      <div
        className={`relative aspect-square rounded-2xl p-1.5 shadow-lg border-2 select-none overflow-hidden ${
          isFullscreen
            ? 'h-[min(86vh,90vw)] w-[min(86vh,90vw)] lg:h-[min(86vh,calc(100vw-560px))] lg:w-[min(86vh,calc(100vw-560px))]'
            : 'w-full max-w-[min(100%,calc(100vh-190px))] min-w-[280px]'
        }`}
        style={{
          backgroundColor: theme.borderColor,
          borderColor: theme.borderColor,
        }}
      >
        {/* 10x10 Grid */}
        <div className="grid grid-cols-10 grid-rows-10 w-full h-full rounded-xl overflow-hidden bg-white">
          {GRID_SQUARES.map((sq) => {
            const isEven = sq % 2 === 0
            const isCurrent = currentTurnSquare === sq && sq > 0
            const hasSnakeHead = snakeFromSet.has(sq)
            const hasLadderBase = ladderFromSet.has(sq)
            return (
              <div
                key={sq}
                className={`relative flex flex-col justify-between p-0.5 sm:p-1 border-[0.5px] border-black/10 transition-colors ${
                  isCurrent ? 'ring-2 ring-inset ring-blue-600 z-10' : ''
                }`}
                style={{
                  backgroundColor:
                    sq === 100
                      ? '#FEF08A'
                      : sq === 1
                        ? '#DBEAFE'
                        : isEven
                          ? theme.darkSquare
                          : theme.lightSquare,
                }}
              >
                <div className="flex items-center justify-between leading-none">
                  <span
                    className="text-[9px] sm:text-[11px] font-bold"
                    style={{ color: sq === 100 ? '#854D0E' : theme.accentText }}
                  >
                    {sq}
                  </span>
                  {sq === 100 && <Crown className="h-2.5 w-2.5 sm:h-3 sm:w-3 text-amber-600" />}
                </div>
                {sq === 1 && (
                  <span className="text-[7px] sm:text-[8px] font-extrabold uppercase tracking-wider text-blue-700">
                    Start
                  </span>
                )}
                {(hasSnakeHead || hasLadderBase) && (
                  <span
                    className={`self-end text-[7px] sm:text-[8px] font-bold px-1 rounded ${
                      hasLadderBase ? 'bg-emerald-600/15 text-emerald-800' : 'bg-rose-600/15 text-rose-800'
                    }`}
                  >
                    {hasLadderBase ? '▲' : '▼'}
                  </span>
                )}
              </div>
            )
          })}
        </div>

        {/* SVG Snakes & Ladders Overlay */}
        <svg
          viewBox="0 0 100 100"
          className="pointer-events-none absolute inset-1.5 h-[calc(100%-0.75rem)] w-[calc(100%-0.75rem)] z-10"
          preserveAspectRatio="none"
        >
          {/* Ladders */}
          {board.ladders.map((l) => {
            const p1 = getSquareCenterPercent(l.from)
            const p2 = getSquareCenterPercent(l.to)
            const dx = p2.x - p1.x
            const dy = p2.y - p1.y
            const len = Math.hypot(dx, dy) || 1
            const nx = (-dy / len) * 1.4
            const ny = (dx / len) * 1.4
            const rungCount = Math.max(4, Math.floor(len / 5))
            const rungs = Array.from({ length: rungCount - 1 }, (_, i) => {
              const t = (i + 1) / rungCount
              const cx = p1.x + dx * t
              const cy = p1.y + dy * t
              return {
                x1: cx - nx,
                y1: cy - ny,
                x2: cx + nx,
                y2: cy + ny,
              }
            })

            return (
              <g key={l.id} opacity={0.92}>
                <line
                  x1={p1.x - nx}
                  y1={p1.y - ny}
                  x2={p2.x - nx}
                  y2={p2.y - ny}
                  stroke={theme.ladderRail}
                  strokeWidth="0.95"
                  strokeLinecap="round"
                />
                <line
                  x1={p1.x + nx}
                  y1={p1.y + ny}
                  x2={p2.x + nx}
                  y2={p2.y + ny}
                  stroke={theme.ladderRail}
                  strokeWidth="0.95"
                  strokeLinecap="round"
                />
                {rungs.map((r, idx) => (
                  <line
                    key={idx}
                    x1={r.x1}
                    y1={r.y1}
                    x2={r.x2}
                    y2={r.y2}
                    stroke={theme.ladderRung}
                    strokeWidth="0.7"
                    strokeLinecap="round"
                  />
                ))}
              </g>
            )
          })}

          {/* Snakes */}
          {board.snakes.map((s, idx) => {
            const head = getSquareCenterPercent(s.from)
            const tail = getSquareCenterPercent(s.to)
            const dx = tail.x - head.x
            const dy = tail.y - head.y
            const len = Math.hypot(dx, dy) || 1
            const px = (-dy / len) * (idx % 2 === 0 ? 7 : -7)
            const py = (dx / len) * (idx % 2 === 0 ? 7 : -7)
            const c1x = head.x + dx * 0.33 + px
            const c1y = head.y + dy * 0.33 + py
            const c2x = head.x + dx * 0.66 - px
            const c2y = head.y + dy * 0.66 - py
            const d = `M ${head.x} ${head.y} C ${c1x} ${c1y}, ${c2x} ${c2y}, ${tail.x} ${tail.y}`

            return (
              <g key={s.id} opacity={0.9}>
                <path
                  d={d}
                  fill="none"
                  stroke={theme.snakeBody}
                  strokeWidth="1.9"
                  strokeLinecap="round"
                />
                <path
                  d={d}
                  fill="none"
                  stroke={theme.snakeBelly}
                  strokeWidth="0.85"
                  strokeDasharray="1.8 1.8"
                  strokeLinecap="round"
                />
                {/* Snake Head */}
                <circle cx={head.x} cy={head.y} r="1.9" fill={theme.snakeBody} />
                <circle cx={head.x - 0.6} cy={head.y - 0.5} r="0.45" fill="#FFFFFF" />
                <circle cx={head.x + 0.6} cy={head.y - 0.5} r="0.45" fill="#FFFFFF" />
                <circle cx={head.x - 0.6} cy={head.y - 0.5} r="0.22" fill="#0F172A" />
                <circle cx={head.x + 0.6} cy={head.y - 0.5} r="0.22" fill="#0F172A" />
              </g>
            )
          })}
        </svg>

        {/* Animated Player Tokens */}
        <div className="pointer-events-none absolute inset-1.5 z-20">
          {players.map((p) => {
            const sq = animatedPos[p.userId] ?? p.position ?? 0
            const center = getSquareCenterPercent(sq <= 0 ? 1 : sq)
            const group = playersBySquare.get(sq) ?? [p]
            const idxInGroup = group.findIndex((g) => g.userId === p.userId)
            const offsetX = group.length > 1 ? ((idxInGroup % 2) * 2 - 1) * 1.6 : 0
            const offsetY = group.length > 2 ? (idxInGroup >= 2 ? 1.6 : -1.6) : 0
            const palette = TOKEN_COLORS[p.color] ?? TOKEN_COLORS.blue
            const isTurn = currentTurnUserId === p.userId

            return (
              <div
                key={p.userId}
                className="absolute -translate-x-1/2 -translate-y-1/2 transition-all duration-150 ease-out"
                style={{
                  left: `${center.x + offsetX}%`,
                  top: `${center.y + offsetY + (sq <= 0 ? 2.5 : 0)}%`,
                }}
              >
                <div
                  className={`flex h-5 w-5 sm:h-6 sm:w-6 items-center justify-center rounded-full text-[9px] sm:text-[10px] font-extrabold text-white shadow-md border-2 border-white ${
                    isTurn ? 'ring-2 ring-blue-600 scale-110' : ''
                  }`}
                  style={{ backgroundColor: palette.bg }}
                  title={`${p.name} (Square ${sq})`}
                >
                  {p.name.charAt(0).toUpperCase()}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}
