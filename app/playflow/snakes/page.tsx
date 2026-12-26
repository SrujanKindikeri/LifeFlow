'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Bot,
  Dices,
  Eye,
  KeyRound,
  Plus,
  Sparkles,
  TrendingUp,
  Trophy,
  Users,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

interface SnakesStats {
  totalMatches: number
  wins: number
  losses: number
  winPercentage: number
  currentStreak: number
  bestStreak: number
}

export default function PlayFlowSnakesLaddersPage() {
  const router = useRouter()
  const { error } = useToast()

  const [stats, setStats] = useState<SnakesStats | null>(null)
  const [aiCount, setAiCount] = useState<number>(1)
  const [aiDifficulty, setAiDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium')
  const [maxPlayers, setMaxPlayers] = useState<number>(4)
  const [privacy, setPrivacy] = useState<'private' | 'friends' | 'public'>('friends')
  const [roomCode, setRoomCode] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    void fetch('/api/playflow/profile', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d?.stats?.snakes_ladders) {
          setStats(d.stats.snakes_ladders)
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const startSolo = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          gameType: 'snakes_ladders',
          mode: 'solo',
          aiCount,
          aiDifficulty,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not start Snakes & Ladders.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setBusy(false)
    }
  }

  const createMultiplayerRoom = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          gameType: 'snakes_ladders',
          mode: 'friends',
          privacy,
          maxPlayers,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not create Snakes & Ladders room.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setBusy(false)
    }
  }

  const enterByCode = async (asSpectator: boolean) => {
    const code = roomCode.trim().toUpperCase()
    if (!code) return
    setBusy(true)
    try {
      const res = await fetch('/api/playflow/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ roomCode: code, asSpectator }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not join room.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}${asSpectator ? '?spectate=1' : ''}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <GlassCard level="elevated" className="p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-2 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
              <Sparkles className="h-3.5 w-3.5" />
              Dynamic Board Every Match
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 flex items-center gap-2.5">
              <TrendingUp className="h-7 w-7 text-emerald-600" />
              <span>Snakes &amp; Ladders</span>
            </h1>
            <p className="text-sm text-slate-600 max-w-2xl">
              Every new match generates a brand-new randomized 10×10 board with balanced snakes,
              ladders, visual themes, and a unique match seed synchronized for all players and spectators.
            </p>
          </div>
          {stats && (
            <div className="grid grid-cols-3 gap-2.5 shrink-0">
              <div className="rounded-2xl bg-slate-50 px-3.5 py-2.5 text-center border border-slate-200/70">
                <p className="text-[11px] font-semibold text-slate-500">Matches</p>
                <p className="text-lg font-extrabold text-slate-900">{stats.totalMatches}</p>
              </div>
              <div className="rounded-2xl bg-emerald-50 px-3.5 py-2.5 text-center border border-emerald-200/70">
                <p className="text-[11px] font-semibold text-emerald-700">Wins</p>
                <p className="text-lg font-extrabold text-emerald-700">{stats.wins}</p>
              </div>
              <div className="rounded-2xl bg-blue-50 px-3.5 py-2.5 text-center border border-blue-200/70">
                <p className="text-[11px] font-semibold text-blue-700">Win %</p>
                <p className="text-lg font-extrabold text-blue-700">{stats.winPercentage}%</p>
              </div>
            </div>
          )}
        </div>
      </GlassCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Solo vs AI */}
        <GlassCard className="p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Solo vs AI</h2>
              <p className="text-xs text-slate-500">Instant dynamic board against 1–3 AI opponents.</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">AI Opponents</label>
              <select
                value={aiCount}
                onChange={(e) => setAiCount(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
              >
                <option value={1}>1 AI (2 Players)</option>
                <option value={2}>2 AI (3 Players)</option>
                <option value={3}>3 AI (4 Players)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Difficulty</label>
              <select
                value={aiDifficulty}
                onChange={(e) => setAiDifficulty(e.target.value as 'easy' | 'medium' | 'hard')}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
              >
                <option value="easy">Easy</option>
                <option value="medium">Medium</option>
                <option value="hard">Hard</option>
              </select>
            </div>
          </div>

          <GlassButton
            variant="primary"
            size="md"
            className="w-full"
            disabled={busy}
            onClick={() => void startSolo()}
            icon={<Dices className="h-4 w-4" />}
          >
            Start Solo Match
          </GlassButton>
        </GlassCard>

        {/* Multiplayer Room */}
        <GlassCard className="p-5 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Play with Friends</h2>
              <p className="text-xs text-slate-500">Create a 2–4 player room with join code &amp; spectator support.</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Max Players</label>
              <select
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(Number(e.target.value))}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
              >
                <option value={2}>2 Players</option>
                <option value={3}>3 Players</option>
                <option value={4}>4 Players</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Privacy</label>
              <select
                value={privacy}
                onChange={(e) => setPrivacy(e.target.value as 'private' | 'friends' | 'public')}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800"
              >
                <option value="friends">Friends</option>
                <option value="private">Private (Code / Invite)</option>
                <option value="public">Public</option>
              </select>
            </div>
          </div>

          <GlassButton
            variant="primary"
            size="md"
            className="w-full"
            disabled={busy}
            onClick={() => void createMultiplayerRoom()}
            icon={<Plus className="h-4 w-4" />}
          >
            Create Multiplayer Room
          </GlassButton>
        </GlassCard>
      </div>

      {/* Join or Spectate by Code */}
      <GlassCard className="p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <KeyRound className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              placeholder="Enter room code to join or watch…"
              maxLength={8}
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs font-bold uppercase tracking-wider text-slate-900"
            />
          </div>
          <GlassButton
            variant="primary"
            size="sm"
            disabled={busy || !roomCode.trim()}
            onClick={() => void enterByCode(false)}
          >
            Join Room
          </GlassButton>
          <GlassButton
            variant="secondary"
            size="sm"
            disabled={busy || !roomCode.trim()}
            icon={<Eye className="h-4 w-4" />}
            onClick={() => void enterByCode(true)}
          >
            Watch Game
          </GlassButton>
        </div>
      </GlassCard>

      {/* Rules Summary */}
      <GlassCard className="p-5 space-y-2">
        <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
          <Trophy className="h-4 w-4 text-amber-500" />
          Rules &amp; Dynamic Board Guarantees
        </h3>
        <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600 list-disc pl-4">
          <li>10×10 alternating numbered board (1–100) with a unique seed per match.</li>
          <li>Ladders always climb upward; snakes always slide downward; zero overlapping links.</li>
          <li>Roll 1–6 on your turn; exact roll required to land on square 100 and win.</li>
          <li>Spectators can watch live with full board sync and read-only access.</li>
        </ul>
      </GlassCard>
    </div>
  )
}
