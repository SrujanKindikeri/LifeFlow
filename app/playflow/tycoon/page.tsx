'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import {
  Bot,
  History,
  KeyRound,
  Landmark,
  Loader2,
  Play,
  Settings2,
  Sparkles,
  Trophy,
  Users,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

interface TycoonStats {
  totalMatches: number
  wins: number
  losses: number
  winPercentage: number
}

export default function PlayFlowTycoonPage() {
  const router = useRouter()
  const { error } = useToast()

  const [aiCount, setAiCount] = useState(3)
  const [aiDifficulty, setAiDifficulty] = useState<'easy' | 'medium' | 'hard'>('medium')
  const [maxPlayers, setMaxPlayers] = useState(4)
  const [startingCash, setStartingCash] = useState(1500)
  const [freeParkingJackpot, setFreeParkingJackpot] = useState(false)
  const [doubleOnGo, setDoubleOnGo] = useState(false)
  const [auctionsEnabled, setAuctionsEnabled] = useState(true)
  const [turnTimerSeconds, setTurnTimerSeconds] = useState(60)

  const [joinCode, setJoinCode] = useState('')
  const [creating, setCreating] = useState<'solo' | 'private' | 'join' | null>(null)
  const [stats, setStats] = useState<TycoonStats | null>(null)

  useEffect(() => {
    let active = true
    fetch('/api/playflow/profile', { cache: 'no-store', credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d?.stats?.tycoon) setStats(d.stats.tycoon)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  const tycoonRules = {
    startingCash,
    goSalary: 200,
    freeParkingJackpot,
    doubleOnGo,
    auctionsEnabled,
    turnTimerSeconds,
  }

  async function startSolo() {
    setCreating('solo')
    try {
      const res = await fetch('/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          gameType: 'property_tycoon',
          mode: 'solo',
          aiCount,
          aiDifficulty,
          tycoonRules,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not start Property Tycoon.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setCreating(null)
    }
  }

  async function createPrivateRoom() {
    setCreating('private')
    try {
      const res = await fetch('/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          gameType: 'property_tycoon',
          mode: 'friends',
          privacy: 'private',
          maxPlayers,
          tycoonRules,
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not create Property Tycoon room.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setCreating(null)
    }
  }

  async function handleJoinWithCode(e: React.FormEvent) {
    e.preventDefault()
    if (!joinCode.trim()) return
    setCreating('join')
    try {
      const res = await fetch('/api/playflow/rooms/join', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ roomCode: joinCode.trim().toUpperCase() }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Room not found.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setCreating(null)
    }
  }

  return (
    <div className="space-y-6">
      <GlassCard className="p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2 max-w-xl">
            <div className="inline-flex items-center gap-2 rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-700">
              <Landmark className="h-3.5 w-3.5" />
              Classic 40-Space Property Trading
            </div>
            <h1 className="text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
              Property Tycoon
            </h1>
            <p className="text-sm font-medium text-slate-600">
              Buy properties, win auctions, trade assets, build houses &amp; hotels, and outlast up to 8 tycoons.
            </p>
          </div>
          <Link
            href="/playflow/history"
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-100 px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200"
          >
            <History className="h-3.5 w-3.5" />
            Match History
          </Link>
        </div>
      </GlassCard>

      {/* Rules Configurator */}
      <GlassCard className="p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Settings2 className="h-4 w-4 text-blue-600" />
          <h2 className="text-sm font-extrabold text-slate-900">Ruleset &amp; House Rules</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-2xl bg-slate-50/80 p-3">
            <p className="text-xs font-bold text-slate-900 mb-1.5">Starting Cash</p>
            <div className="flex gap-1">
              {[1000, 1500, 2000, 2500].map((amt) => (
                <button
                  key={amt}
                  type="button"
                  onClick={() => setStartingCash(amt)}
                  className={`flex-1 rounded-lg py-1 text-[11px] font-bold ${
                    startingCash === amt ? 'bg-blue-600 text-white' : 'bg-white text-slate-600'
                  }`}
                >
                  ${amt}
                </button>
              ))}
            </div>
          </div>

          <label className="flex items-center justify-between rounded-2xl bg-slate-50/80 p-3 cursor-pointer">
            <div>
              <p className="text-xs font-bold text-slate-900">Auctions</p>
              <p className="text-[11px] text-slate-500">Auction declined properties</p>
            </div>
            <input
              type="checkbox"
              checked={auctionsEnabled}
              onChange={(e) => setAuctionsEnabled(e.target.checked)}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <label className="flex items-center justify-between rounded-2xl bg-slate-50/80 p-3 cursor-pointer">
            <div>
              <p className="text-xs font-bold text-slate-900">Free Parking Jackpot</p>
              <p className="text-[11px] text-slate-500">House Rule: collect taxes</p>
            </div>
            <input
              type="checkbox"
              checked={freeParkingJackpot}
              onChange={(e) => setFreeParkingJackpot(e.target.checked)}
              className="h-4 w-4 accent-blue-600"
            />
          </label>

          <label className="flex items-center justify-between rounded-2xl bg-slate-50/80 p-3 cursor-pointer">
            <div>
              <p className="text-xs font-bold text-slate-900">Double on GO</p>
              <p className="text-[11px] text-slate-500">House Rule: $400 exact GO</p>
            </div>
            <input
              type="checkbox"
              checked={doubleOnGo}
              onChange={(e) => setDoubleOnGo(e.target.checked)}
              className="h-4 w-4 accent-blue-600"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold text-slate-700">Turn Timer:</span>
          {[0, 30, 45, 60, 90].map((sec) => (
            <button
              key={sec}
              type="button"
              onClick={() => setTurnTimerSeconds(sec)}
              className={`rounded-lg px-3 py-1 text-[11px] font-bold ${
                turnTimerSeconds === sec ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
              }`}
            >
              {sec === 0 ? 'Untimed' : `${sec}s`}
            </button>
          ))}
        </div>
      </GlassCard>

      <div className="grid gap-5 lg:grid-cols-2">
        {/* Solo vs AI */}
        <GlassCard className="p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
              <Bot className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Solo vs AI Tycoons</h2>
              <p className="text-xs text-slate-500">Play against 1–7 AI opponents</p>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <p className="mb-1 text-[11px] font-bold text-slate-600">AI Opponents: {aiCount}</p>
              <div className="flex gap-1">
                {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => setAiCount(n)}
                    className={`flex-1 rounded-lg py-1.5 text-xs font-bold ${
                      aiCount === n ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1 text-[11px] font-bold text-slate-600">Difficulty</p>
              <div className="flex gap-1.5">
                {(['easy', 'medium', 'hard'] as const).map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setAiDifficulty(d)}
                    className={`flex-1 rounded-xl py-2 text-xs font-bold capitalize ${
                      aiDifficulty === d ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {d}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <GlassButton variant="primary" className="w-full" disabled={creating !== null} onClick={() => void startSolo()}>
            {creating === 'solo' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
            Start Solo Match
          </GlassButton>
        </GlassCard>

        {/* Multiplayer */}
        <GlassCard className="p-6 space-y-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-2xl bg-emerald-50 text-emerald-600">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-extrabold text-slate-900">Multiplayer (2–8 Players)</h2>
              <p className="text-xs text-slate-500">Create a private room or join by code</p>
            </div>
          </div>

          <div>
            <p className="mb-1 text-[11px] font-bold text-slate-600">Max Players: {maxPlayers}</p>
            <div className="flex gap-1">
              {[2, 3, 4, 5, 6, 7, 8].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setMaxPlayers(n)}
                  className={`flex-1 rounded-lg py-1.5 text-xs font-bold ${
                    maxPlayers === n ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-600'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <GlassButton variant="primary" className="w-full" disabled={creating !== null} onClick={() => void createPrivateRoom()}>
            {creating === 'private' ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Sparkles className="mr-2 h-4 w-4" />}
            Create Private Room
          </GlassButton>

          <form onSubmit={handleJoinWithCode} className="flex gap-2">
            <div className="relative flex-1">
              <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="Enter Room Code"
                maxLength={8}
                className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs font-bold uppercase tracking-wider text-slate-900"
              />
            </div>
            <GlassButton variant="secondary" type="submit" disabled={creating !== null || !joinCode.trim()}>
              Join
            </GlassButton>
          </form>
        </GlassCard>
      </div>

      {stats && (
        <GlassCard className="p-5">
          <div className="mb-3 flex items-center gap-2">
            <Trophy className="h-4 w-4 text-amber-500" />
            <h2 className="text-sm font-extrabold text-slate-900">Your Property Tycoon Stats</h2>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl bg-slate-50 p-3">
              <p className="text-[11px] text-slate-500">Matches</p>
              <p className="text-lg font-extrabold text-slate-900">{stats.totalMatches}</p>
            </div>
            <div className="rounded-2xl bg-emerald-50 p-3">
              <p className="text-[11px] text-emerald-700">Wins</p>
              <p className="text-lg font-extrabold text-emerald-700">{stats.wins}</p>
            </div>
            <div className="rounded-2xl bg-rose-50 p-3">
              <p className="text-[11px] text-rose-700">Losses</p>
              <p className="text-lg font-extrabold text-rose-700">{stats.losses}</p>
            </div>
            <div className="rounded-2xl bg-blue-50 p-3">
              <p className="text-[11px] text-blue-700">Win Rate</p>
              <p className="text-lg font-extrabold text-blue-700">{stats.winPercentage}%</p>
            </div>
          </div>
        </GlassCard>
      )}
    </div>
  )
}
