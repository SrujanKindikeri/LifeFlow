'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Bot, Dices, KeyRound, Users, Zap } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import type { AiDifficulty } from '@/lib/playflow/ludoEngine'

export default function LudoPartyHubPage() {
  const router = useRouter()
  const { error, info } = useToast()

  const [aiCount, setAiCount] = useState(3)
  const [aiDifficulty, setAiDifficulty] = useState<AiDifficulty>('medium')
  const [friendRoomName, setFriendRoomName] = useState('')
  const [maxPlayers, setMaxPlayers] = useState(4)
  const [joinCode, setJoinCode] = useState('')
  const [busyMode, setBusyMode] = useState<string | null>(null)

  async function createSoloMatch() {
    setBusyMode('solo')
    try {
      const res = await fetch('/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameType: 'ludo',
          mode: 'solo',
          aiCount,
          aiDifficulty,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not start Solo match.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setBusyMode(null)
    }
  }

  async function createFriendsRoom() {
    setBusyMode('friends')
    try {
      const res = await fetch('/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameType: 'ludo',
          mode: 'friends',
          privacy: 'friends',
          name: friendRoomName.trim() || 'Ludo Party Room',
          maxPlayers,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not create private room.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setBusyMode(null)
    }
  }

  async function handleJoinByCode(e: React.FormEvent) {
    e.preventDefault()
    if (!joinCode.trim()) {
      error('Please enter a room code.')
      return
    }
    setBusyMode('join')
    try {
      const res = await fetch('/api/playflow/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomCode: joinCode.trim().toUpperCase() }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not join room.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setBusyMode(null)
    }
  }

  async function handleQuickMatch() {
    setBusyMode('quick')
    try {
      const res = await fetch('/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameType: 'ludo',
          mode: 'quick_match',
          privacy: 'public',
          maxPlayers: 4,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Quick Match unavailable.')
        return
      }
      info(d.matchedExisting ? 'Matched into an open Ludo Party room!' : 'Created Quick Match lobby — waiting for players.')
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setBusyMode(null)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2.5" style={{ color: 'var(--text-primary)' }}>
          <Dices size={24} style={{ color: 'var(--accent)' }} />
          <span>Ludo Party</span>
        </h1>
        <p className="text-xs sm:text-sm mt-1" style={{ color: 'var(--text-secondary)' }}>
          Choose a mode to play solo against AI, host a private room with LifeFlow friends, or join a live match.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        {/* Mode A: Play Solo */}
        <GlassCard level="elevated" className="space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: 'var(--accent-dim)', color: 'var(--accent)' }}>
                <Bot size={20} />
              </div>
              <div>
                <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Play Solo</h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>1 Human vs 1–3 AI Opponents</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  AI Opponents
                </label>
                <select
                  value={aiCount}
                  onChange={(e) => setAiCount(Number(e.target.value))}
                  className="glass-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  <option value={1}>1 Bot (2 Players)</option>
                  <option value={2}>2 Bots (3 Players)</option>
                  <option value={3}>3 Bots (4 Players)</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1" style={{ color: 'var(--text-muted)' }}>
                  Difficulty
                </label>
                <select
                  value={aiDifficulty}
                  onChange={(e) => setAiDifficulty(e.target.value as AiDifficulty)}
                  className="glass-input w-full px-3 py-2 rounded-xl text-xs"
                >
                  <option value="easy">Easy</option>
                  <option value="medium">Medium</option>
                  <option value="hard">Hard</option>
                </select>
              </div>
            </div>
          </div>

          <GlassButton
            variant="primary"
            fullWidth
            loading={busyMode === 'solo'}
            onClick={() => void createSoloMatch()}
          >
            Start Solo Match
          </GlassButton>
        </GlassCard>

        {/* Mode B: Play with Friends */}
        <GlassCard level="elevated" className="space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: 'var(--accent-dim)', color: 'var(--accent)' }}>
                <Users size={20} />
              </div>
              <div>
                <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Play with Friends</h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Private Room • 2–4 Players</p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={friendRoomName}
                onChange={(e) => setFriendRoomName(e.target.value)}
                placeholder="Room name (optional)"
                className="glass-input w-full px-3 py-2 rounded-xl text-xs"
              />
              <select
                value={maxPlayers}
                onChange={(e) => setMaxPlayers(Number(e.target.value))}
                className="glass-input w-full px-3 py-2 rounded-xl text-xs"
              >
                <option value={2}>2 Players</option>
                <option value={3}>3 Players</option>
                <option value={4}>4 Players</option>
              </select>
            </div>
          </div>

          <GlassButton
            variant="primary"
            fullWidth
            loading={busyMode === 'friends'}
            onClick={() => void createFriendsRoom()}
          >
            Create Private Room
          </GlassButton>
        </GlassCard>

        {/* Mode C: Join Room */}
        <GlassCard level="regular" className="space-y-4 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: 'var(--accent-dim)', color: 'var(--accent)' }}>
                <KeyRound size={20} />
              </div>
              <div>
                <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Join Room</h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Enter a 6-character room code</p>
              </div>
            </div>

            <form onSubmit={(e) => void handleJoinByCode(e)} className="flex gap-2">
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="e.g. A1B2C3"
                maxLength={10}
                className="glass-input flex-1 px-3 py-2 rounded-xl text-xs font-mono uppercase"
              />
              <GlassButton type="submit" variant="secondary" loading={busyMode === 'join'}>
                Join
              </GlassButton>
            </form>
          </div>
        </GlassCard>

        {/* Mode D: Quick Match */}
        <GlassCard level="regular" className="space-y-4 flex flex-col justify-between">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl flex items-center justify-center" style={{ background: 'var(--accent-dim)', color: 'var(--accent)' }}>
                <Zap size={20} />
              </div>
              <div>
                <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>Quick Match</h2>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Match with online players (2–4 players)</p>
              </div>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
              Automatically pairs you with an open matchmaking lobby or creates one you can cancel anytime.
            </p>
          </div>

          <GlassButton
            variant="secondary"
            fullWidth
            loading={busyMode === 'quick'}
            onClick={() => void handleQuickMatch()}
          >
            Find Quick Match
          </GlassButton>
        </GlassCard>
      </div>
    </div>
  )
}
