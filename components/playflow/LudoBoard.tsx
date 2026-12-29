'use client'

import { motion } from 'framer-motion'
import { Star } from 'lucide-react'
import {
  getTokenBoardCoord,
  HOME_STRETCH_COORDS,
  MAIN_TRACK_COORDS,
  SAFE_TRACK_INDICES,
  YARD_SLOT_COORDS,
  type LudoColor,
  type LudoGameState,
} from '@/lib/playflow/ludoEngine'

const COLOR_HEX: Record<LudoColor, { fill: string; ring: string; light: string }> = {
  red: { fill: '#EF4444', ring: '#B91C1C', light: '#FEE2E2' },
  blue: { fill: '#3B82F6', ring: '#1D4ED8', light: '#DBEAFE' },
  yellow: { fill: '#EAB308', ring: '#A16207', light: '#FEF9C3' },
  green: { fill: '#22C55E', ring: '#15803D', light: '#DCFCE7' },
}

const START_CELL_COLOR: Record<number, LudoColor> = {
  0: 'red',
  13: 'blue',
  26: 'yellow',
  39: 'green',
}

interface LudoBoardProps {
  gameState: LudoGameState
  myColor: LudoColor | null
  selectableTokens: number[]
  onSelectToken: (tokenIndex: number) => void
  sizePx?: number | null
}

export function LudoBoard({
  gameState,
  myColor,
  selectableTokens,
  onSelectToken,
  sizePx,
}: LudoBoardProps) {
  // Group tokens by rounded board coordinate so stacked tokens offset cleanly
  const coordGroups = new Map<string, Array<{ color: LudoColor; idx: number; progress: number; row: number; col: number }>>()

  for (const color of gameState.activeColors) {
    const tokens = gameState.tokens[color]
    tokens.forEach((progress, idx) => {
      const [row, col] = getTokenBoardCoord(color, idx, progress)
      const key = `${row.toFixed(1)},${col.toFixed(1)}`
      const list = coordGroups.get(key) ?? []
      list.push({ color, idx, progress, row, col })
      coordGroups.set(key, list)
    })
  }

  return (
    <div
      className={sizePx ? 'mx-auto select-none flex-shrink-0' : 'w-full max-w-[560px] mx-auto select-none'}
      style={sizePx ? { width: `${sizePx}px`, height: `${sizePx}px` } : undefined}
    >
      <div className="relative aspect-square w-full rounded-2xl overflow-hidden bg-white border-2 border-slate-300 shadow-xl">
        {/* 4 Corner Yards */}
        {(
          [
            { color: 'red' as const, top: '0%', left: '0%' },
            { color: 'blue' as const, top: '0%', left: '60%' },
            { color: 'yellow' as const, top: '60%', left: '60%' },
            { color: 'green' as const, top: '60%', left: '0%' },
          ] as const
        ).map((yard) => (
          <div
            key={yard.color}
            style={{
              position: 'absolute',
              top: yard.top,
              left: yard.left,
              width: '40%',
              height: '40%',
              backgroundColor: COLOR_HEX[yard.color].fill,
              border: '1px solid #cbd5e1',
              padding: '5.5%',
            }}
          >
            <div className="w-full h-full rounded-2xl bg-white shadow-inner border border-black/10" />
          </div>
        ))}

        {/* Canonical Board-Relative Home Slot Circles (shared with YARD_SLOT_COORDS) */}
        {(['red', 'blue', 'yellow', 'green'] as LudoColor[]).map((color) =>
          YARD_SLOT_COORDS[color].map(([row, col], slot) => (
            <div
              key={`yard-slot-${color}-${slot}`}
              style={{
                position: 'absolute',
                top: `${((row + 0.5) / 15) * 100}%`,
                left: `${((col + 0.5) / 15) * 100}%`,
                transform: 'translate(-50%, -50%)',
                width: `${(1.25 / 15) * 100}%`,
                height: `${(1.25 / 15) * 100}%`,
                backgroundColor: COLOR_HEX[color].light,
                border: `2px solid ${COLOR_HEX[color].fill}`,
                zIndex: 5,
              }}
              className="rounded-full pointer-events-none"
            />
          )),
        )}

        {/* 52 Main Track Cells */}
        {MAIN_TRACK_COORDS.map(([row, col], trackIdx) => {
          const startColor = START_CELL_COLOR[trackIdx]
          const isSafe = SAFE_TRACK_INDICES.has(trackIdx)
          return (
            <div
              key={`track-${trackIdx}`}
              style={{
                position: 'absolute',
                top: `${(row / 15) * 100}%`,
                left: `${(col / 15) * 100}%`,
                width: `${100 / 15}%`,
                height: `${100 / 15}%`,
                backgroundColor: startColor ? COLOR_HEX[startColor].fill : '#ffffff',
                border: '0.5px solid #cbd5e1',
              }}
              className="flex items-center justify-center"
            >
              {isSafe && (
                <Star
                  className={`w-[54%] h-[54%] ${startColor ? 'text-white fill-white/80' : 'text-slate-400 fill-slate-200'}`}
                />
              )}
            </div>
          )
        })}

        {/* Colored Home Stretch Columns */}
        {(['red', 'blue', 'yellow', 'green'] as LudoColor[]).map((color) =>
          HOME_STRETCH_COORDS[color].map(([row, col], idx) => (
            <div
              key={`stretch-${color}-${idx}`}
              style={{
                position: 'absolute',
                top: `${(row / 15) * 100}%`,
                left: `${(col / 15) * 100}%`,
                width: `${100 / 15}%`,
                height: `${100 / 15}%`,
                backgroundColor: COLOR_HEX[color].fill,
                border: '0.5px solid rgba(255,255,255,0.55)',
              }}
            />
          )),
        )}

        {/* Center 3x3 Home Goal Triangles */}
        <svg
          viewBox="0 0 100 100"
          style={{
            position: 'absolute',
            top: '40%',
            left: '40%',
            width: '20%',
            height: '20%',
          }}
        >
          <polygon points="0,0 50,50 0,100" fill={COLOR_HEX.red.fill} stroke="#cbd5e1" strokeWidth="1" />
          <polygon points="0,0 100,0 50,50" fill={COLOR_HEX.blue.fill} stroke="#cbd5e1" strokeWidth="1" />
          <polygon points="100,0 100,100 50,50" fill={COLOR_HEX.yellow.fill} stroke="#cbd5e1" strokeWidth="1" />
          <polygon points="0,100 50,50 100,100" fill={COLOR_HEX.green.fill} stroke="#cbd5e1" strokeWidth="1" />
          <circle cx="50" cy="50" r="11" fill="#ffffff" stroke="#cbd5e1" strokeWidth="1.5" />
        </svg>

        {/* Animated Tokens */}
        {Array.from(coordGroups.values()).flatMap((group) =>
          group.map((item, stackIdx) => {
            const isSelectable =
              myColor === item.color && selectableTokens.includes(item.idx)
            const offsetX =
              group.length > 1 ? ((stackIdx % 2) - 0.5) * 1.15 : 0
            const offsetY =
              group.length > 1 ? (Math.floor(stackIdx / 2) - 0.5) * 1.15 : 0

            const topPct = ((item.row + 0.5) / 15) * 100 + offsetY
            const leftPct = ((item.col + 0.5) / 15) * 100 + offsetX
            const palette = COLOR_HEX[item.color]

            return (
              <motion.button
                key={`${item.color}-${item.idx}`}
                type="button"
                disabled={!isSelectable}
                onClick={() => isSelectable && onSelectToken(item.idx)}
                initial={{
                  top: `${topPct}%`,
                  left: `${leftPct}%`,
                  x: '-50%',
                  y: '-50%',
                }}
                animate={{
                  top: `${topPct}%`,
                  left: `${leftPct}%`,
                  x: '-50%',
                  y: '-50%',
                  scale: isSelectable ? 1.15 : group.length > 1 ? 0.82 : 1,
                }}
                transition={{ type: 'spring', stiffness: 360, damping: 26 }}
                style={{
                  position: 'absolute',
                  width: '5.1%',
                  height: '5.1%',
                  backgroundColor: palette.fill,
                  border: `2.5px solid ${isSelectable ? '#0f172a' : '#ffffff'}`,
                  boxShadow: isSelectable
                    ? `0 0 0 4px rgba(15, 23, 42, 0.25), 0 4px 10px rgba(0,0,0,0.3)`
                    : '0 2px 5px rgba(0,0,0,0.35)',
                  zIndex: isSelectable ? 30 : 20,
                }}
                className={`rounded-full flex items-center justify-center ${
                  isSelectable ? 'cursor-pointer animate-pulse' : 'cursor-default'
                }`}
                aria-label={`${item.color} token ${item.idx + 1}`}
              >
                <span className="w-[45%] h-[45%] rounded-full bg-white/80 pointer-events-none" />
              </motion.button>
            )
          }),
        )}
      </div>
    </div>
  )
}
