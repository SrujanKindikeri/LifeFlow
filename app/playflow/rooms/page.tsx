'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ChevronDown, Eye, Gamepad2, KeyRound, Plus } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { PLAYFLOW_GAMES, getPlayFlowGameByType } from '@/lib/playflow/games'

interface RoomItem {
  _id: string
  gameType?: string
  roomCode: string
  name: string
  mode: string
  status: string
  maxPlayers: number
  players: Array<{ userId: string; name: string }>
  spectatorCount?: number
  spectators?: Array<{ userId: string }>
}

export default function PlayFlowRoomsPage() {
  const router = useRouter()
  const { error } = useToast()
  const [rooms, setRooms] = useState<RoomItem[]>([])
  const [loading, setLoading] = useState(true)
  const [roomCodeInput, setRoomCodeInput] = useState('')
  const [joiningCode, setJoiningCode] = useState(false)
  const [newMatchOpen, setNewMatchOpen] = useState(false)
  const newMatchRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!newMatchOpen) return
    const onPointerDown = (e: MouseEvent) => {
      if (newMatchRef.current && !newMatchRef.current.contains(e.target as Node)) {
        setNewMatchOpen(false)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNewMatchOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [newMatchOpen])

  useEffect(() => {
    void fetch('/api/playflow/rooms', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : { rooms: [] }))
      .then((d) => setRooms(d.rooms ?? []))
      .finally(() => setLoading(false))
  }, [])

  async function handleCodeAction(asSpectator: boolean) {
    const code = roomCodeInput.trim().toUpperCase()
    if (!code || joiningCode) return
    setJoiningCode(true)
    try {
      const res = await fetch('/api/playflow/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ roomCode: code, asSpectator }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not enter room.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}${asSpectator ? '?spectate=1' : ''}`)
    } finally {
      setJoiningCode(false)
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Gamepad2 size={20} style={{ color: 'var(--accent)' }} />
            <span>Active Game Rooms</span>
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Join an open lobby as a player or watch any live match as a spectator.
          </p>
        </div>
        <div ref={newMatchRef} className="relative">
          <GlassButton
            variant="primary"
            size="sm"
            icon={<Plus size={14} />}
            aria-haspopup="menu"
            aria-expanded={newMatchOpen}
            onClick={() => setNewMatchOpen((open) => !open)}
          >
            <span>New Match</span>
            <ChevronDown size={14} className={`ml-1 transition-transform ${newMatchOpen ? 'rotate-180' : ''}`} />
          </GlassButton>
          {newMatchOpen && (
            <div
              role="menu"
              aria-label="Choose a game"
              className="absolute right-0 mt-2 w-56 rounded-2xl border border-slate-200/90 bg-white/95 p-1.5 shadow-xl backdrop-blur-xl z-40"
            >
              {PLAYFLOW_GAMES.map((game) => {
                const Icon = game.icon
                return (
                  <button
                    key={game.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setNewMatchOpen(false)
                      router.push(game.href)
                    }}
                    className="w-full flex items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-blue-50/70 hover:text-blue-700 transition-colors cursor-pointer"
                  >
                    <Icon size={15} className="shrink-0 text-blue-600" />
                    <span className="truncate">{game.label}</span>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>

      {/* Join or Watch by Room Code */}
      <GlassCard className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex-1 min-w-[180px]">
            <KeyRound size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={roomCodeInput}
              onChange={(e) => setRoomCodeInput(e.target.value.toUpperCase())}
              placeholder="Enter room code to join or watch…"
              maxLength={8}
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs font-bold uppercase tracking-wider text-slate-900"
            />
          </div>
          <GlassButton
            variant="primary"
            size="sm"
            disabled={joiningCode || !roomCodeInput.trim()}
            onClick={() => void handleCodeAction(false)}
          >
            Join Room
          </GlassButton>
          <GlassButton
            variant="secondary"
            size="sm"
            disabled={joiningCode || !roomCodeInput.trim()}
            icon={<Eye size={14} />}
            onClick={() => void handleCodeAction(true)}
          >
            Watch Game
          </GlassButton>
        </div>
      </GlassCard>

      {loading ? (
        <GlassCard className="p-6 text-xs" style={{ color: 'var(--text-muted)' }}>
          Loading game rooms…
        </GlassCard>
      ) : rooms.length === 0 ? (
        <GlassCard className="p-8 text-center space-y-3">
          <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            No active game rooms
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Create a Solo AI match, Private Friends room, or Quick Match.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            {PLAYFLOW_GAMES.map((game) => {
              const Icon = game.icon
              return (
                <Link key={game.id} href={game.href}>
                  <GlassButton variant="secondary" size="xs" icon={<Icon size={13} />}>
                    {game.label}
                  </GlassButton>
                </Link>
              )
            })}
          </div>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {rooms.map((r) => {
            const specCount = r.spectatorCount ?? r.spectators?.length ?? 0
            const canJoinAsPlayer = r.status === 'waiting' && r.players.length < r.maxPlayers
            const gameMeta = getPlayFlowGameByType(r.gameType)
            return (
              <GlassCard key={r._id} level="regular" className="space-y-3 flex flex-col justify-between">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                      {r.name}
                    </p>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded-full glass-subtle">
                      {r.roomCode}
                    </span>
                  </div>
                  <p className="text-xs mt-1 capitalize" style={{ color: 'var(--text-muted)' }}>
                    {gameMeta ? `${gameMeta.label} • ` : ''}
                    {r.mode.replace('_', ' ')} • {r.players.length}/{r.maxPlayers} players • {specCount} watching • {r.status}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {canJoinAsPlayer && (
                    <GlassButton
                      variant="primary"
                      size="xs"
                      fullWidth
                      onClick={() => router.push(`/playflow/rooms/${r._id}`)}
                    >
                      Join Room
                    </GlassButton>
                  )}
                  <GlassButton
                    variant={canJoinAsPlayer ? 'secondary' : 'primary'}
                    size="xs"
                    fullWidth
                    icon={<Eye size={13} />}
                    onClick={() => router.push(`/playflow/rooms/${r._id}?spectate=1`)}
                  >
                    Watch Game
                  </GlassButton>
                </div>
              </GlassCard>
            )
          })}
        </div>
      )}
    </div>
  )
}
