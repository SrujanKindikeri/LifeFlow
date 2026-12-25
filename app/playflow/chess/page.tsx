'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  Bot,
  Crown,
  History,
  KeyRound,
  Play,
  Swords,
  Trophy,
  Users,
  Zap,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import {
  CHESS_TIME_CONTROLS,
  type ChessSide,
  type ChessTimeControlKey,
} from '@/lib/playflow/chessEngine'

interface ChessStats {
  totalMatches: number
  wins: number
  losses: number
  draws: number
  ratings: {
    bullet: number
    blitz: number
    rapid: number
  }
}

interface RecentChessMatch {
  id: string
  gameName: string
  mode: string
  timeControl?: string | null
  winnerName: string
  isDraw?: boolean
  didWin: boolean
  completedAt: string
  myRatingChange?: { before: number; after: number; delta: number } | null
}

export default function PlayFlowChessPage() {
  const router = useRouter()
  const { error, success } = useToast()

  const [difficulty, setDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium')
  const [preferredSide, setPreferredSide] = useState<ChessSide | 'random'>('w')
  const [timeControl, setTimeControl] = useState<ChessTimeControlKey>('blitz_5')
  const [roomCode, setRoomCode] = useState('')
  const [busyMode, setBusyMode] = useState<string | null>(null)
  const [stats, setStats] = useState<ChessStats>({
    totalMatches: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    ratings: { bullet: 1200, blitz: 1200, rapid: 1200 },
  })
  const [recent, setRecent] = useState<RecentChessMatch[]>([])

  useEffect(() => {
    void (async () => {
      const [lbRes, histRes] = await Promise.all([
        fetch('/api/playflow/leaderboard?gameType=chess&scope=global&period=all', { cache: 'no-store' }).catch(() => null),
        fetch('/api/playflow/history?gameType=chess&limit=5', { cache: 'no-store' }).catch(() => null),
      ])
      if (histRes?.ok) {
        const hd = await histRes.json()
        setRecent(hd.matches ?? [])
        if (hd.summary) {
          setStats((prev) => ({
            ...prev,
            totalMatches: hd.summary.totalMatches ?? 0,
            wins: hd.summary.wins ?? 0,
            losses: hd.summary.losses ?? 0,
            draws: hd.summary.draws ?? 0,
          }))
        }
      }
      if (lbRes?.ok) {
        const ld = await lbRes.json()
        if (ld.myEntry?.rating) {
          setStats((prev) => ({
            ...prev,
            ratings: { ...prev.ratings, blitz: ld.myEntry.rating },
          }))
        }
      }
    })()
  }, [])

  async function createChessRoom(mode: 'solo' | 'friends' | 'quick_match') {
    setBusyMode(mode)
    try {
      const res = await fetch('/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameType: 'chess',
          mode,
          privacy: mode === 'friends' ? 'friends' : mode === 'quick_match' ? 'public' : 'private',
          maxPlayers: 2,
          aiDifficulty: difficulty,
          timeControl,
          preferredSide,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not create chess match.')
        return
      }
      success(d.matchedExisting ? 'Opponent found! Entering Chess Arena…' : 'Chess room ready!')
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setBusyMode(null)
    }
  }

  async function joinByCode(e: React.FormEvent) {
    e.preventDefault()
    if (!roomCode.trim()) return
    setBusyMode('join')
    try {
      const res = await fetch('/api/playflow/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomCode: roomCode.trim().toUpperCase() }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Invalid or expired room code.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setBusyMode(null)
    }
  }

  const winPct = stats.totalMatches > 0 ? Math.round((stats.wins / stats.totalMatches) * 100) : 0

  return (
    <div className="space-y-6">
      {/* Banner */}
      <GlassCard level="elevated" className="relative overflow-hidden p-6 sm:p-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-500/10 px-3 py-1 text-xs font-bold text-indigo-600">
              <Crown size={13} />
              PlayFlow Chess Arena
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Chess Arena
            </h1>
            <p className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              Play. Think. Outsmart. — Challenge the engine, invite friends, or queue for rated Quick Match.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <GlassButton
              variant="primary"
              size="md"
              loading={busyMode === 'solo'}
              onClick={() => void createChessRoom('solo')}
              icon={<Play size={16} fill="currentColor" />}
            >
              Play Now
            </GlassButton>
            <Link href="/playflow/leaderboard?game=chess">
              <GlassButton variant="secondary" size="md" icon={<Trophy size={16} />}>
                Leaderboard
              </GlassButton>
            </Link>
          </div>
        </div>
      </GlassCard>

      {/* Ratings & Stats Row */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <GlassCard padding="sm">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Blitz Rating</p>
          <p className="mt-1 text-2xl font-bold text-indigo-600">{stats.ratings.blitz}</p>
        </GlassCard>
        <GlassCard padding="sm">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Matches Played</p>
          <p className="mt-1 text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>{stats.totalMatches}</p>
        </GlassCard>
        <GlassCard padding="sm">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>W / L / D</p>
          <p className="mt-1 text-xl font-bold" style={{ color: 'var(--text-primary)' }}>
            <span className="text-emerald-600">{stats.wins}</span> /{' '}
            <span className="text-rose-600">{stats.losses}</span> /{' '}
            <span className="text-slate-500">{stats.draws}</span>
          </p>
        </GlassCard>
        <GlassCard padding="sm">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Win Rate</p>
          <p className="mt-1 text-2xl font-bold text-emerald-600">{winPct}%</p>
        </GlassCard>
      </div>

      {/* Match Setup Controls */}
      <GlassCard level="regular" className="space-y-4">
        <h2 className="text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          Match Setup
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              Time Control
            </label>
            <select
              value={timeControl}
              onChange={(e) => setTimeControl(e.target.value as ChessTimeControlKey)}
              className="w-full rounded-xl border border-slate-200 bg-white/90 px-3 py-2 text-sm text-slate-800 outline-none focus:border-indigo-400"
            >
              {Object.values(CHESS_TIME_CONTROLS).map((tc) => (
                <option key={tc.key} value={tc.key}>
                  {tc.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              Your Pieces
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { k: 'w', label: 'White' },
                  { k: 'b', label: 'Black' },
                  { k: 'random', label: 'Random' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.k}
                  type="button"
                  onClick={() => setPreferredSide(opt.k)}
                  className={`rounded-xl px-2.5 py-2 text-xs font-semibold transition cursor-pointer ${
                    preferredSide === opt.k
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              AI Difficulty
            </label>
            <div className="grid grid-cols-3 gap-1.5">
              {(['easy', 'medium', 'hard'] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => setDifficulty(lvl)}
                  className={`rounded-xl px-2.5 py-2 text-xs font-semibold capitalize transition cursor-pointer ${
                    difficulty === lvl
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {lvl}
                </button>
              ))}
            </div>
          </div>
        </div>
      </GlassCard>

      {/* Game Modes */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        <GlassCard level="regular" className="flex flex-col justify-between space-y-4">
          <div className="space-y-1.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-600">
              <Bot size={20} />
            </div>
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Play Against AI
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Practice tactics against Easy, Medium, or Hard chess engines.
            </p>
          </div>
          <GlassButton
            variant="primary"
            fullWidth
            loading={busyMode === 'solo'}
            onClick={() => void createChessRoom('solo')}
          >
            Start Solo Match
          </GlassButton>
        </GlassCard>

        <GlassCard level="regular" className="flex flex-col justify-between space-y-4">
          <div className="space-y-1.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-500/10 text-emerald-600">
              <Users size={20} />
            </div>
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Play with Friends
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Create a private 2-player chess room and invite LifeFlow friends.
            </p>
          </div>
          <GlassButton
            variant="secondary"
            fullWidth
            loading={busyMode === 'friends'}
            onClick={() => void createChessRoom('friends')}
          >
            Create Private Room
          </GlassButton>
        </GlassCard>

        <GlassCard level="regular" className="flex flex-col justify-between space-y-4">
          <div className="space-y-1.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600">
              <Zap size={20} />
            </div>
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Quick Match
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Match into an open rated game with synchronized clocks.
            </p>
          </div>
          <GlassButton
            variant="secondary"
            fullWidth
            loading={busyMode === 'quick_match'}
            onClick={() => void createChessRoom('quick_match')}
            icon={<Swords size={15} />}
          >
            Find Opponent
          </GlassButton>
        </GlassCard>

        <GlassCard level="regular" className="flex flex-col justify-between space-y-4">
          <div className="space-y-1.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-500/10 text-sky-600">
              <KeyRound size={20} />
            </div>
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Join Room
            </h3>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Enter a 6-character room code shared by your friend.
            </p>
          </div>
          <form onSubmit={(e) => void joinByCode(e)} className="flex gap-2">
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              placeholder="CODE"
              maxLength={8}
              className="w-full rounded-xl border border-slate-200 bg-white/90 px-3 py-2 text-xs font-mono uppercase outline-none focus:border-indigo-400"
            />
            <GlassButton type="submit" variant="primary" size="sm" loading={busyMode === 'join'}>
              Join
            </GlassButton>
          </form>
        </GlassCard>
      </div>

      {/* Recently Played */}
      <GlassCard level="regular" className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
            <History size={16} />
            Recently Played Chess Matches
          </h2>
          <Link href="/playflow/history?game=chess" className="text-xs font-semibold text-indigo-600 hover:underline">
            View All History →
          </Link>
        </div>
        {recent.length === 0 ? (
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No chess matches completed yet. Start a Solo or Multiplayer match above!
          </p>
        ) : (
          <div className="space-y-2">
            {recent.map((m) => (
              <div
                key={m.id}
                className="glass-subtle rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
              >
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 font-semibold ${
                      m.isDraw
                        ? 'bg-slate-100 text-slate-700'
                        : m.didWin
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                    }`}
                  >
                    {m.isDraw ? 'Draw' : m.didWin ? 'Win' : 'Loss'}
                  </span>
                  <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {m.mode.replace('_', ' ').toUpperCase()}
                  </span>
                  {m.myRatingChange && (
                    <span className="font-mono text-[11px] text-indigo-600">
                      {m.myRatingChange.delta >= 0 ? `+${m.myRatingChange.delta}` : m.myRatingChange.delta} Elo
                    </span>
                  )}
                </div>
                <span style={{ color: 'var(--text-muted)' }}>
                  {new Date(m.completedAt).toLocaleDateString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </GlassCard>
    </div>
  )
}
