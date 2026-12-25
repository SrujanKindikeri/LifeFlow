'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bot, Grid3X3, KeyRound, Play, Users } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import type { XoDifficulty, XoMark } from '@/lib/playflow/tictactoeEngine'

interface XoStats {
  totalMatches: number
  wins: number
  losses: number
  draws: number
  winPercentage: number
}

export default function PlayFlowXoPage() {
  const router = useRouter()
  const { error, success } = useToast()

  const [difficulty, setDifficulty] = useState<XoDifficulty>('medium')
  const [preferredMark, setPreferredMark] = useState<XoMark | 'random'>('X')
  const [roomCode, setRoomCode] = useState('')
  const [busyMode, setBusyMode] = useState<string | null>(null)
  const [stats, setStats] = useState<XoStats>({
    totalMatches: 0,
    wins: 0,
    losses: 0,
    draws: 0,
    winPercentage: 0,
  })

  useEffect(() => {
    void fetch('/api/playflow/profile', { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.stats?.xo) setStats(d.stats.xo)
      })
      .catch(() => {})
  }, [])

  async function createXoRoom(mode: 'solo' | 'friends') {
    setBusyMode(mode)
    try {
      const res = await fetch('/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameType: 'tictactoe',
          mode,
          privacy: mode === 'friends' ? 'friends' : 'private',
          maxPlayers: 2,
          aiDifficulty: difficulty,
          preferredMark,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) {
        error(d.error || 'Could not create X & O room.')
        return
      }
      success('X & O room ready!')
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

  return (
    <div className="space-y-6">
      {/* Banner */}
      <GlassCard level="elevated" className="p-6 sm:p-8">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700">
              <Grid3X3 size={13} />
              PlayFlow Classic
            </span>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              X &amp; O
            </h1>
            <p className="text-sm font-medium" style={{ color: 'var(--text-secondary)' }}>
              Play. Think. Win. — Challenge Minimax AI or play real-time 1v1 against friends.
            </p>
          </div>
          <GlassButton
            variant="primary"
            size="md"
            loading={busyMode === 'solo'}
            onClick={() => void createXoRoom('solo')}
            icon={<Play size={16} fill="currentColor" />}
          >
            Play Now
          </GlassButton>
        </div>
      </GlassCard>

      {/* Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <GlassCard padding="sm">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Games Played</p>
          <p className="mt-1 text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>{stats.totalMatches}</p>
        </GlassCard>
        <GlassCard padding="sm">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Wins</p>
          <p className="mt-1 text-2xl font-bold text-emerald-600">{stats.wins}</p>
        </GlassCard>
        <GlassCard padding="sm">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Draws</p>
          <p className="mt-1 text-2xl font-bold text-amber-600">{stats.draws}</p>
        </GlassCard>
        <GlassCard padding="sm">
          <p className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>Win Rate</p>
          <p className="mt-1 text-2xl font-bold text-blue-600">{stats.winPercentage}%</p>
        </GlassCard>
      </div>

      {/* Options */}
      <GlassCard level="regular" className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
            Your Symbol
          </label>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                { k: 'X', label: 'Play as X' },
                { k: 'O', label: 'Play as O' },
                { k: 'random', label: 'Random' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.k}
                type="button"
                onClick={() => setPreferredMark(opt.k)}
                className={`rounded-xl px-3 py-2 text-xs font-semibold transition cursor-pointer ${
                  preferredMark === opt.k
                    ? 'bg-blue-600 text-white shadow-xs'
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
          <div className="grid grid-cols-3 gap-2">
            {(['easy', 'medium', 'hard'] as const).map((lvl) => (
              <button
                key={lvl}
                type="button"
                onClick={() => setDifficulty(lvl)}
                className={`rounded-xl px-3 py-2 text-xs font-semibold capitalize transition cursor-pointer ${
                  difficulty === lvl
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {lvl}
              </button>
            ))}
          </div>
        </div>
      </GlassCard>

      {/* Modes */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <GlassCard level="regular" className="flex flex-col justify-between space-y-4">
          <div className="space-y-1.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
              <Bot size={20} />
            </div>
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Single Player</h2>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Easy (random), Medium (win/block), or Hard (unbeatable Minimax).
            </p>
          </div>
          <GlassButton variant="primary" fullWidth loading={busyMode === 'solo'} onClick={() => void createXoRoom('solo')}>
            Start Solo Game
          </GlassButton>
        </GlassCard>

        <GlassCard level="regular" className="flex flex-col justify-between space-y-4">
          <div className="space-y-1.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <Users size={20} />
            </div>
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Play with a Friend</h2>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Create a private 2-player room and invite a PlayFlow friend.
            </p>
          </div>
          <GlassButton variant="secondary" fullWidth loading={busyMode === 'friends'} onClick={() => void createXoRoom('friends')}>
            Create Private Room
          </GlassButton>
        </GlassCard>

        <GlassCard level="regular" className="flex flex-col justify-between space-y-4">
          <div className="space-y-1.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-sky-50 text-sky-600">
              <KeyRound size={20} />
            </div>
            <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Join with Code</h2>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Enter your friend’s room code to join their X &amp; O lobby.
            </p>
          </div>
          <form onSubmit={(e) => void joinByCode(e)} className="flex gap-2">
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              placeholder="CODE"
              maxLength={8}
              className="w-full rounded-xl border border-slate-200 bg-white/90 px-3 py-2 text-xs font-mono uppercase outline-none focus:border-blue-500"
            />
            <GlassButton type="submit" variant="primary" size="sm" loading={busyMode === 'join'}>
              Join
            </GlassButton>
          </form>
        </GlassCard>
      </div>
    </div>
  )
}
