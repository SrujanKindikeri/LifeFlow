'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Coins, Eye, KeyRound, Plus, Spade, Users } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

interface BlackjackStats {
  totalMatches: number
  wins: number
  losses: number
  pushes: number
  blackjacks: number
  coinsWon: number
  coinsLost: number
  winPercentage: number
}

export default function PlayFlowBlackjackPage() {
  const router = useRouter()
  const { error } = useToast()

  const [stats, setStats] = useState<BlackjackStats | null>(null)
  const [startingBalance, setStartingBalance] = useState(1000)
  const [minBet, setMinBet] = useState(10)
  const [maxBet, setMaxBet] = useState(500)
  const [deckCount, setDeckCount] = useState(6)
  const [dealerHitsSoft17, setDealerHitsSoft17] = useState(false)
  const [blackjackPayout, setBlackjackPayout] = useState<'3:2' | '6:5'>('3:2')
  const [maxPlayers, setMaxPlayers] = useState(4)
  const [privacy, setPrivacy] = useState<'private' | 'friends' | 'public'>('friends')
  const [requireSpectatorApproval, setRequireSpectatorApproval] = useState(false)
  const [allowLateJoin, setAllowLateJoin] = useState(true)
  const [roomCode, setRoomCode] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    void fetch('/api/playflow/profile', { credentials: 'include' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (active && d?.stats?.blackjack) setStats(d.stats.blackjack)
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
          gameType: 'blackjack',
          mode: 'solo',
          blackjackRules: { startingBalance, minBet, maxBet, deckCount, dealerHitsSoft17, blackjackPayout },
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not start Blackjack.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}`)
    } finally {
      setBusy(false)
    }
  }

  const createMultiplayer = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          gameType: 'blackjack',
          mode: 'friends',
          privacy,
          maxPlayers,
          blackjackRules: { startingBalance, minBet, maxBet, deckCount, dealerHitsSoft17, blackjackPayout },
          settings: {
            minPlayers: 2,
            spectatorsEnabled: true,
            requireSpectatorApproval,
            allowLateJoin,
          },
        }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok || !d.room?._id) {
        error(d.error || 'Could not create Blackjack room.')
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
        error(d.error || 'Could not enter room.')
        return
      }
      router.push(`/playflow/rooms/${d.room._id}${asSpectator ? '?spectate=1' : ''}`)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-6">
      <GlassCard level="elevated" className="p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
              <Coins className="h-3.5 w-3.5" />
              Virtual PlayFlow Coins Only
            </div>
            <h1 className="text-2xl sm:text-3xl font-extrabold text-slate-900 flex items-center gap-2.5">
              <Spade className="h-7 w-7 text-slate-900" />
              <span>Blackjack</span>
            </h1>
            <p className="text-sm text-slate-600 max-w-2xl">
              Play classic 21 against the server-authoritative dealer solo or at a multiplayer table with Hit, Stand, Double Down, Split, and live Spectator Mode.
            </p>
          </div>
          {stats && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 shrink-0">
              <div className="rounded-2xl bg-slate-50 px-3 py-2 text-center border border-slate-200/70">
                <p className="text-[11px] font-semibold text-slate-500">Tables</p>
                <p className="text-base font-extrabold text-slate-900">{stats.totalMatches}</p>
              </div>
              <div className="rounded-2xl bg-emerald-50 px-3 py-2 text-center border border-emerald-200/70">
                <p className="text-[11px] font-semibold text-emerald-700">Wins</p>
                <p className="text-base font-extrabold text-emerald-700">{stats.wins}</p>
              </div>
              <div className="rounded-2xl bg-amber-50 px-3 py-2 text-center border border-amber-200/70">
                <p className="text-[11px] font-semibold text-amber-700">Blackjacks</p>
                <p className="text-base font-extrabold text-amber-700">{stats.blackjacks}</p>
              </div>
              <div className="rounded-2xl bg-blue-50 px-3 py-2 text-center border border-blue-200/70">
                <p className="text-[11px] font-semibold text-blue-700">Coins Won</p>
                <p className="text-base font-extrabold text-blue-700">{stats.coinsWon}</p>
              </div>
            </div>
          )}
        </div>
      </GlassCard>

      {/* Table Rules */}
      <GlassCard className="p-5 space-y-4">
        <h2 className="text-sm font-extrabold uppercase tracking-wider text-slate-700">Table Rules</h2>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Starting Coins</label>
            <input type="number" min={100} max={100000} value={startingBalance} onChange={(e) => setStartingBalance(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-semibold" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Min Bet</label>
            <input type="number" min={1} max={10000} value={minBet} onChange={(e) => setMinBet(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-semibold" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Max Bet</label>
            <input type="number" min={10} max={50000} value={maxBet} onChange={(e) => setMaxBet(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-semibold" />
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Decks</label>
            <select value={deckCount} onChange={(e) => setDeckCount(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-semibold">
              {[1, 2, 4, 6, 8].map((n) => <option key={n} value={n}>{n} Decks</option>)}
            </select>
          </div>
          <div>
            <label className="block font-semibold text-slate-600 mb-1">Payout</label>
            <select value={blackjackPayout} onChange={(e) => setBlackjackPayout(e.target.value as '3:2' | '6:5')} className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-semibold">
              <option value="3:2">3:2 (Standard)</option>
              <option value="6:5">6:5</option>
            </select>
          </div>
          <label className="flex items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 mt-4 sm:mt-0 self-end">
            <span className="font-semibold text-slate-700">Hit Soft 17</span>
            <input type="checkbox" checked={dealerHitsSoft17} onChange={(e) => setDealerHitsSoft17(e.target.checked)} />
          </label>
        </div>
      </GlassCard>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <GlassCard className="p-5 space-y-4">
          <h2 className="text-base font-extrabold text-slate-900">Solo vs AI Dealer</h2>
          <p className="text-xs text-slate-500">Immediate single-player table against the server-controlled dealer.</p>
          <GlassButton variant="primary" size="md" className="w-full" disabled={busy} onClick={() => void startSolo()} icon={<Spade className="h-4 w-4" />}>
            Play Solo Blackjack
          </GlassButton>
        </GlassCard>

        <GlassCard className="p-5 space-y-4">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Users className="h-4 w-4 text-blue-600" />
            Multiplayer Table
          </h2>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Max Players</label>
              <select value={maxPlayers} onChange={(e) => setMaxPlayers(Number(e.target.value))} className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-semibold">
                {[2, 3, 4, 5, 6].map((n) => <option key={n} value={n}>{n} Players</option>)}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Privacy</label>
              <select value={privacy} onChange={(e) => setPrivacy(e.target.value as 'private' | 'friends' | 'public')} className="w-full rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 font-semibold">
                <option value="friends">Friends</option>
                <option value="private">Private</option>
                <option value="public">Public</option>
              </select>
            </div>
            <label className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-2.5 py-1.5">
              <span className="font-semibold">Spectator Approval</span>
              <input type="checkbox" checked={requireSpectatorApproval} onChange={(e) => setRequireSpectatorApproval(e.target.checked)} />
            </label>
            <label className="flex items-center justify-between rounded-xl border border-slate-200 bg-white px-2.5 py-1.5">
              <span className="font-semibold">Allow Late Join</span>
              <input type="checkbox" checked={allowLateJoin} onChange={(e) => setAllowLateJoin(e.target.checked)} />
            </label>
          </div>
          <GlassButton variant="primary" size="md" className="w-full" disabled={busy} onClick={() => void createMultiplayer()} icon={<Plus className="h-4 w-4" />}>
            Create Multiplayer Table
          </GlassButton>
        </GlassCard>
      </div>

      <GlassCard className="p-5">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <KeyRound className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={roomCode}
              onChange={(e) => setRoomCode(e.target.value.toUpperCase())}
              placeholder="Enter Blackjack room code…"
              maxLength={8}
              className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-xs font-bold uppercase tracking-wider"
            />
          </div>
          <GlassButton variant="primary" size="sm" disabled={busy || !roomCode.trim()} onClick={() => void enterByCode(false)}>
            Join Table
          </GlassButton>
          <GlassButton variant="secondary" size="sm" disabled={busy || !roomCode.trim()} icon={<Eye className="h-4 w-4" />} onClick={() => void enterByCode(true)}>
            Watch Table
          </GlassButton>
        </div>
      </GlassCard>
    </div>
  )
}
