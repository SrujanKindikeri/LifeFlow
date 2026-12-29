'use client'

import React, { useCallback, useEffect, useState } from 'react'
import {
  Gamepad2, Users, Trophy, AlertTriangle, Swords,
  CheckCircle2, Search, RefreshCw, Eye, XCircle, ShieldAlert, Ban, RotateCcw,
} from 'lucide-react'
import {
  ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid,
} from 'recharts'
import {
  AdminCard, StatCard, SectionHeader, EmptyState, ErrorState,
  LoadingSpinner, Pagination,
} from '@/components/admin/AdminCard'
import { formatRelativeTime } from '@/lib/utils'
import type { AdminRole } from '@/models/AdminUser'

type TabId = 'overview' | 'games' | 'rooms' | 'players' | 'matches'

interface PlayFlowOverview {
  metrics: {
    totalRegisteredPlayers: number
    activePlayers: number
    totalGames: number
    activeGameRooms: number
    matchesInProgress: number
    completedMatches: number
    openCheatingReports: number
    pendingComplaints: number
  }
  recentReports: Array<{
    _id: string
    subject: string
    category: string
    priority: string
    status: string
    userName: string
    lifeFlowId: string
    targetLabel: string | null
    createdAt: string
  }>
  recentMatches?: Array<{
    _id: string
    roomCode: string
    gameType: string
    mode: string
    outcome: string
    winnerName: string
    durationSeconds: number
    completedAt: string
  }>
  gameUsage?: Array<{
    gameType: string
    matches: number
  }>
}

interface GameConfigItem {
  _id: string
  gameType: string
  label: string
  enabled: boolean
  minPlayers: number
  maxPlayers: number
  defaultTurnTimerSeconds: number
  allowSpectators: boolean
  allowQuickMatch: boolean
  stats: {
    totalRooms: number
    activeRooms: number
    totalMatches: number
    avgDurationSeconds: number
  }
}

interface GameRoomItem {
  _id: string
  gameType: string
  roomCode: string
  name: string
  mode: string
  privacy: string
  maxPlayers: number
  status: string
  players: Array<{ userId: string; name: string; publicId: string; isAi: boolean; connected: boolean }>
  spectatorsCount: number
  openReportCount: number
  createdAt: string
}

interface PlayerItem {
  _id: string
  publicId: string
  name: string
  email: string
  accountStatus: string
  totalMatches: number
  totalWins: number
  restrictedGames: string[]
}

interface MatchItem {
  _id: string
  roomCode: string
  matchNumber: number
  gameType: string
  mode: string
  outcome: string
  winnerName: string
  durationSeconds: number
  moveCount?: number
  completedAt: string
}

interface LeaderboardItem {
  _id: string
  userId: string
  userName: string
  publicId: string
  gameType: string
  totalMatches: number
  wins: number
  losses: number
  ratings?: { bullet: number; blitz: number; rapid: number }
}

export function PlayFlowAdminClient({ adminRole: _adminRole }: { adminRole: AdminRole }) {
  const [tab, setTab] = useState<TabId>('overview')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [feedback, setFeedback] = useState<string | null>(null)

  const [overview, setOverview] = useState<PlayFlowOverview | null>(null)
  const [games, setGames] = useState<GameConfigItem[]>([])
  const [gameSearch, setGameSearch] = useState('')
  const [gameFilter, setGameFilter] = useState<'all' | 'enabled' | 'disabled'>('all')
  const [rooms, setRooms] = useState<GameRoomItem[]>([])
  const [roomStatus, setRoomStatus] = useState('all')
  const [roomPage, setRoomPage] = useState(1)
  const [roomPages, setRoomPages] = useState(1)
  const [selectedRoom, setSelectedRoom] = useState<GameRoomItem | null>(null)

  const [players, setPlayers] = useState<PlayerItem[]>([])
  const [playerQuery, setPlayerQuery] = useState('')
  const [selectedPlayerHistory, setSelectedPlayerHistory] = useState<{
    name: string
    records: Array<{ _id: string; actionType: string; gameType: string | null; reason: string; actorName: string; createdAt: string }>
  } | null>(null)

  const [matches, setMatches] = useState<MatchItem[]>([])
  const [leaderboard, setLeaderboard] = useState<LeaderboardItem[]>([])

  const fetchOverview = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/playflow/overview')
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load PlayFlow overview')
      setOverview(json)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchGames = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/playflow/games')
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load games')
      setGames(json?.games ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [])

  const fetchRooms = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams({ status: roomStatus, page: String(roomPage), limit: '15' })
      const res = await fetch(`/api/admin/playflow/rooms?${qs}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load rooms')
      setRooms(json?.rooms ?? [])
      setRoomPages(json?.pages ?? 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [roomStatus, roomPage])

  const fetchPlayers = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const qs = new URLSearchParams()
      if (playerQuery.trim()) qs.set('q', playerQuery.trim())
      const res = await fetch(`/api/admin/playflow/players?${qs}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load players')
      setPlayers(json?.players ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [playerQuery])

  const fetchMatches = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/admin/playflow/matches')
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load matches')
      setMatches(json?.matches ?? [])
      setLeaderboard(json?.leaderboard ?? [])
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (tab === 'overview') void fetchOverview()
    if (tab === 'games') void fetchGames()
    if (tab === 'rooms') void fetchRooms()
    if (tab === 'players') void fetchPlayers()
    if (tab === 'matches') void fetchMatches()
  }, [tab, fetchOverview, fetchGames, fetchRooms, fetchPlayers, fetchMatches])

  async function handleToggleGame(game: GameConfigItem, field: 'enabled' | 'allowSpectators' | 'allowQuickMatch') {
    try {
      const res = await fetch('/api/admin/playflow/games', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gameType: game.gameType, [field]: !game[field] }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to update game')
      setFeedback(`Updated ${game.label}.`)
      await fetchGames()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed')
    }
  }

  async function handleUpdateGameLimits(game: GameConfigItem) {
    const maxRaw = window.prompt(`Max players for ${game.label} (1-8):`, String(game.maxPlayers))
    if (!maxRaw) return
    const timerRaw = window.prompt(`Default turn timer seconds (10-600):`, String(game.defaultTurnTimerSeconds))
    if (!timerRaw) return
    try {
      const res = await fetch('/api/admin/playflow/games', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gameType: game.gameType,
          maxPlayers: Number(maxRaw),
          defaultTurnTimerSeconds: Number(timerRaw),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to update limits')
      setFeedback(`Updated limits for ${game.label}.`)
      await fetchGames()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Update failed')
    }
  }

  async function handleCloseRoom(room: GameRoomItem) {
    const reason = window.prompt(`Reason for closing room "${room.name}" (${room.roomCode}):`)
    if (!reason || reason.trim().length < 3) return
    try {
      const res = await fetch('/api/admin/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: room._id, action: 'close_room', reason: reason.trim() }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to close room')
      setFeedback(`Room "${room.name}" closed.`)
      setSelectedRoom(null)
      await fetchRooms()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to close room')
    }
  }

  async function handleRemovePlayer(room: GameRoomItem, userId: string, name: string) {
    const reason = window.prompt(`Reason for removing ${name} from "${room.name}":`)
    if (!reason || reason.trim().length < 3) return
    try {
      const res = await fetch('/api/admin/playflow/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ roomId: room._id, action: 'remove_player', targetUserId: userId, reason: reason.trim() }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to remove player')
      setFeedback(`Removed ${name} from "${room.name}".`)
      setSelectedRoom(null)
      await fetchRooms()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to remove player')
    }
  }

  async function handlePlayerAction(
    player: PlayerItem,
    action: 'warn_player' | 'suspend_player' | 'restore_player' | 'restrict_game',
  ) {
    let gameType: string | undefined
    if (action === 'restrict_game') {
      const g = window.prompt('Game ID to restrict (chess, ludo, tictactoe, property_tycoon, snakes_ladders, blackjack):')
      if (!g) return
      gameType = g.trim()
    }
    const reason = window.prompt(`Reason for ${action} on ${player.name}:`)
    if (!reason || reason.trim().length < 3) return
    try {
      const res = await fetch('/api/admin/playflow/players', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: player._id,
          action,
          gameType,
          reason: reason.trim(),
          durationHours: 24,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Action failed')
      setFeedback(`Applied ${action} to ${player.name}.`)
      await fetchPlayers()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed')
    }
  }

  async function handleViewPlayerHistory(player: PlayerItem) {
    try {
      const res = await fetch(`/api/admin/playflow/players?userId=${encodeURIComponent(player._id)}`)
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Failed to load player history')
      setSelectedPlayerHistory({ name: player.name, records: json?.moderationHistory ?? [] })
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load history')
    }
  }

  async function handleAdjustLeaderboard(entry: LeaderboardItem) {
    const winsDeltaRaw = window.prompt(`Wins adjustment delta for ${entry.userName} (${entry.gameType}), e.g. -1 or +1:`, '0')
    if (winsDeltaRaw === null) return
    const reason = window.prompt('Auditable reason for leaderboard adjustment:')
    if (!reason || reason.trim().length < 5) return
    try {
      const res = await fetch('/api/admin/playflow/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          playerStatsId: entry._id,
          winsDelta: Number(winsDeltaRaw) || 0,
          reason: reason.trim(),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? 'Adjustment failed')
      setFeedback(`Adjusted leaderboard for ${entry.userName} (${entry.gameType}).`)
      await fetchMatches()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Adjustment failed')
    }
  }

  const tabs: { id: TabId; label: string }[] = [
    { id: 'overview', label: 'Overview' },
    { id: 'games', label: 'Game Management' },
    { id: 'rooms', label: 'Rooms' },
    { id: 'players', label: 'Players & Moderation' },
    { id: 'matches', label: 'Matches & Leaderboard' },
  ]

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className="px-3.5 py-2 rounded-xl text-[12.5px] font-semibold transition-all cursor-pointer"
              style={{
                background: tab === t.id ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
                color: tab === t.id ? 'var(--accent-text)' : 'var(--text-secondary)',
                border: tab === t.id ? '1px solid rgba(37,99,235,0.25)' : '1px solid var(--border)',
              }}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          onClick={() => {
            if (tab === 'overview') void fetchOverview()
            if (tab === 'games') void fetchGames()
            if (tab === 'rooms') void fetchRooms()
            if (tab === 'players') void fetchPlayers()
            if (tab === 'matches') void fetchMatches()
          }}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[12px] font-medium cursor-pointer"
          style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
        >
          <RefreshCw size={13} /> Refresh
        </button>
      </div>

      {error && (
        <div className="space-y-2">
          <ErrorState message={error} />
          <button
            onClick={() => {
              if (tab === 'overview') void fetchOverview()
              if (tab === 'games') void fetchGames()
              if (tab === 'rooms') void fetchRooms()
              if (tab === 'players') void fetchPlayers()
              if (tab === 'matches') void fetchMatches()
            }}
            className="px-3 py-1.5 rounded-xl text-[12px] font-semibold cursor-pointer"
            style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
          >
            Retry
          </button>
        </div>
      )}
      {feedback && (
        <div
          className="rounded-xl px-4 py-2.5 text-[12.5px] font-medium"
          style={{ background: 'var(--success-dim)', color: 'var(--success-text)', border: '1px solid rgba(22,163,74,0.2)' }}
        >
          {feedback}
        </div>
      )}

      {loading && <LoadingSpinner />}

      {/* OVERVIEW */}
      {!loading && tab === 'overview' && overview && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
            <StatCard label="Registered Players" value={overview.metrics.totalRegisteredPlayers} icon={<Users size={16} />} />
            <StatCard label="Active Players" value={overview.metrics.activePlayers} color="success" icon={<Users size={16} />} />
            <StatCard label="Total Games" value={overview.metrics.totalGames ?? 6} icon={<Gamepad2 size={16} />} />
            <StatCard label="Active Rooms" value={overview.metrics.activeGameRooms} color="info" icon={<Gamepad2 size={16} />} />
            <StatCard label="Matches Live" value={overview.metrics.matchesInProgress} color="info" icon={<Swords size={16} />} />
            <StatCard label="Completed Matches" value={overview.metrics.completedMatches} icon={<CheckCircle2 size={16} />} />
            <StatCard label="Cheating Reports" value={overview.metrics.openCheatingReports} color="danger" icon={<AlertTriangle size={16} />} />
            <StatCard label="Pending Complaints" value={overview.metrics.pendingComplaints} color="warning" icon={<ShieldAlert size={16} />} />
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <AdminCard>
              <SectionHeader title="Game Usage Distribution" subtitle="Total completed matches per PlayFlow game" />
              {!overview.gameUsage || overview.gameUsage.every((g) => g.matches === 0) ? (
                <EmptyState message="No match usage data recorded yet." />
              ) : (
                <div className="h-52 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={overview.gameUsage}>
                      <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,0.2)" />
                      <XAxis dataKey="gameType" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="matches" fill="#2563eb" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </AdminCard>

            <AdminCard>
              <SectionHeader title="Recent Matches" subtitle="Latest completed PlayFlow matches" />
              {!overview.recentMatches || overview.recentMatches.length === 0 ? (
                <EmptyState message="No matches completed yet." />
              ) : (
                <div className="space-y-2">
                  {overview.recentMatches.map((m) => (
                    <div key={m._id} className="p-2.5 rounded-xl flex items-center justify-between text-[12px]" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                      <div>
                        <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{m.gameType.toUpperCase()} · Room {m.roomCode}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Winner: {m.winnerName} · {m.durationSeconds}s</p>
                      </div>
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{formatRelativeTime(m.completedAt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </AdminCard>
          </div>

          <AdminCard>
            <SectionHeader title="Recent PlayFlow Reports & Cheating Incidents" subtitle="Latest player reports, room complaints, and leaderboard disputes" />
            {overview.recentReports.length === 0 ? (
              <EmptyState message="No PlayFlow reports found." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-[12.5px]">
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                      <th className="py-2 pr-3 font-semibold">Subject</th>
                      <th className="py-2 pr-3 font-semibold">Category</th>
                      <th className="py-2 pr-3 font-semibold">Reporter</th>
                      <th className="py-2 pr-3 font-semibold">Target</th>
                      <th className="py-2 pr-3 font-semibold">Status</th>
                      <th className="py-2 font-semibold">Submitted</th>
                    </tr>
                  </thead>
                  <tbody>
                    {overview.recentReports.map((r) => (
                      <tr key={r._id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td className="py-2.5 pr-3 font-medium" style={{ color: 'var(--text-primary)' }}>{r.subject}</td>
                        <td className="py-2.5 pr-3" style={{ color: 'var(--text-secondary)' }}>{r.category}</td>
                        <td className="py-2.5 pr-3" style={{ color: 'var(--text-secondary)' }}>{r.userName} ({r.lifeFlowId})</td>
                        <td className="py-2.5 pr-3" style={{ color: 'var(--text-muted)' }}>{r.targetLabel || '—'}</td>
                        <td className="py-2.5 pr-3 uppercase text-[11px] font-semibold">{r.status}</td>
                        <td className="py-2.5 text-[11.5px]" style={{ color: 'var(--text-muted)' }}>{formatRelativeTime(r.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </AdminCard>
        </div>
      )}

      {/* GAME MANAGEMENT */}
      {!loading && tab === 'games' && (
        <AdminCard>
          <SectionHeader title="PlayFlow Game Management" subtitle="Enable/disable games, configure player & timer limits, and monitor usage" />
          <div className="flex flex-wrap items-center gap-2 mb-4">
            {(['all', 'enabled', 'disabled'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setGameFilter(f)}
                className="px-3 py-1.5 rounded-xl text-[12px] font-medium capitalize cursor-pointer"
                style={{
                  background: gameFilter === f ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
                  color: gameFilter === f ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                {f}
              </button>
            ))}
            <div className="relative flex-1 max-w-xs">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
              <input
                value={gameSearch}
                onChange={(e) => setGameSearch(e.target.value)}
                placeholder="Filter games..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl text-[12.5px]"
                style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
              />
            </div>
          </div>
          {games.filter((g) => {
            const matchFilter = gameFilter === 'all' || (gameFilter === 'enabled' ? g.enabled : !g.enabled)
            const q = gameSearch.trim().toLowerCase()
            const matchQuery = !q || g.label.toLowerCase().includes(q) || g.gameType.toLowerCase().includes(q)
            return matchFilter && matchQuery
          }).length === 0 ? (
            <EmptyState message="No games match your filter." />
          ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {games.filter((g) => {
              const matchFilter = gameFilter === 'all' || (gameFilter === 'enabled' ? g.enabled : !g.enabled)
              const q = gameSearch.trim().toLowerCase()
              const matchQuery = !q || g.label.toLowerCase().includes(q) || g.gameType.toLowerCase().includes(q)
              return matchFilter && matchQuery
            }).map((g) => (
              <div key={g._id} className="p-4 rounded-2xl space-y-3" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-[14px] font-bold" style={{ color: 'var(--text-primary)' }}>{g.label}</h3>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{g.gameType}</p>
                  </div>
                  <span
                    className="px-2 py-0.5 rounded-full text-[11px] font-semibold"
                    style={{
                      background: g.enabled ? 'var(--success-dim)' : 'var(--danger-dim)',
                      color: g.enabled ? 'var(--success-text)' : 'var(--danger-text)',
                    }}
                  >
                    {g.enabled ? 'Enabled' : 'Disabled'}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11.5px]" style={{ color: 'var(--text-secondary)' }}>
                  <div>Players: {g.minPlayers}–{g.maxPlayers}</div>
                  <div>Turn Timer: {g.defaultTurnTimerSeconds}s</div>
                  <div>Total Matches: {g.stats.totalMatches}</div>
                  <div>Active Rooms: {g.stats.activeRooms}</div>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-2" style={{ borderTop: '1px solid var(--border)' }}>
                  <button
                    onClick={() => void handleToggleGame(g, 'enabled')}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                    style={{ background: g.enabled ? 'var(--danger-dim)' : 'var(--success-dim)', color: g.enabled ? 'var(--danger-text)' : 'var(--success-text)' }}
                  >
                    {g.enabled ? 'Disable Game' : 'Enable Game'}
                  </button>
                  <button
                    onClick={() => void handleToggleGame(g, 'allowQuickMatch')}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                    style={{ background: 'var(--bg-base)', border: '1px solid var(--border)' }}
                  >
                    QuickMatch: {g.allowQuickMatch ? 'On' : 'Off'}
                  </button>
                  <button
                    onClick={() => void handleUpdateGameLimits(g)}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                    style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
                  >
                    Configure Limits
                  </button>
                </div>
              </div>
            ))}
          </div>
          )}
        </AdminCard>
      )}

      {/* ROOMS */}
      {!loading && tab === 'rooms' && (
        <AdminCard>
          <SectionHeader title="PlayFlow Room Management" subtitle="Inspect active, waiting, and completed rooms; remove players or close rooms" />
          <div className="flex flex-wrap gap-1.5 mb-4">
            {['all', 'waiting', 'playing', 'finished', 'closed'].map((s) => (
              <button
                key={s}
                onClick={() => { setRoomStatus(s); setRoomPage(1) }}
                className="px-3 py-1.5 rounded-xl text-[12px] font-medium capitalize cursor-pointer"
                style={{
                  background: roomStatus === s ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
                  color: roomStatus === s ? 'var(--accent-text)' : 'var(--text-secondary)',
                }}
              >
                {s}
              </button>
            ))}
          </div>

          {rooms.length === 0 ? (
            <EmptyState message="No PlayFlow rooms found." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-3 font-semibold">Room</th>
                    <th className="py-2 pr-3 font-semibold">Game</th>
                    <th className="py-2 pr-3 font-semibold">Players</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 pr-3 font-semibold">Reports</th>
                    <th className="py-2 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {rooms.map((r) => (
                    <tr key={r._id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{r.name}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{r.roomCode} · {r.mode}</p>
                      </td>
                      <td className="py-2.5 pr-3 uppercase text-[11.5px]">{r.gameType}</td>
                      <td className="py-2.5 pr-3">{r.players.length}/{r.maxPlayers}</td>
                      <td className="py-2.5 pr-3 uppercase text-[11px] font-semibold">{r.status}</td>
                      <td className="py-2.5 pr-3" style={{ color: r.openReportCount > 0 ? 'var(--danger)' : 'var(--text-muted)' }}>{r.openReportCount}</td>
                      <td className="py-2.5 flex items-center gap-2">
                        <button
                          onClick={() => setSelectedRoom(r)}
                          className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
                          style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}
                        >
                          <Eye size={11} /> Inspect
                        </button>
                        {(r.status === 'waiting' || r.status === 'playing') && (
                          <button
                            onClick={() => void handleCloseRoom(r)}
                            className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer inline-flex items-center gap-1"
                            style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}
                          >
                            <XCircle size={11} /> Close
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {roomPages > 1 && (
            <div className="mt-4">
              <Pagination
                page={roomPage}
                hasMore={roomPage < roomPages}
                onPrev={() => setRoomPage((p) => Math.max(1, p - 1))}
                onNext={() => setRoomPage((p) => p + 1)}
                total={roomPages * 15}
                limit={15}
              />
            </div>
          )}

          {selectedRoom && (
            <div className="mt-4 p-4 rounded-xl" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-[13.5px] font-bold">Players in {selectedRoom.name} ({selectedRoom.roomCode})</h3>
                <button onClick={() => setSelectedRoom(null)} className="text-[11.5px] cursor-pointer" style={{ color: 'var(--text-muted)' }}>Close</button>
              </div>
              <div className="space-y-2">
                {selectedRoom.players.map((p) => (
                  <div key={p.userId} className="flex items-center justify-between text-[12.5px] py-1.5" style={{ borderBottom: '1px solid var(--border)' }}>
                    <span>{p.name} {p.isAi ? '(AI)' : `(${p.publicId || p.userId})`}</span>
                    {!p.isAi && (
                      <button
                        onClick={() => void handleRemovePlayer(selectedRoom, p.userId, p.name)}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-medium cursor-pointer"
                        style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}
                      >
                        Remove Player
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </AdminCard>
      )}

      {/* PLAYERS */}
      {!loading && tab === 'players' && (
        <AdminCard>
          <SectionHeader title="Player Management & Moderation" subtitle="Search players, inspect moderation history, issue warnings, suspend, or restrict games" />
          <div className="flex items-center gap-2 mb-4">
            <div className="relative flex-1 max-w-xs">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
              <input
                value={playerQuery}
                onChange={(e) => setPlayerQuery(e.target.value)}
                placeholder="Search name, email, or LF-ID..."
                className="w-full pl-8 pr-3 py-1.5 rounded-xl text-[12.5px]"
                style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
              />
            </div>
          </div>

          {players.length === 0 ? (
            <EmptyState message="No players found." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-[12.5px]">
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-3 font-semibold">Player</th>
                    <th className="py-2 pr-3 font-semibold">Matches / Wins</th>
                    <th className="py-2 pr-3 font-semibold">Status</th>
                    <th className="py-2 pr-3 font-semibold">Restricted Games</th>
                    <th className="py-2 font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {players.map((p) => (
                    <tr key={p._id} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>{p.name}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{p.publicId} · {p.email}</p>
                      </td>
                      <td className="py-2.5 pr-3">{p.totalMatches} / {p.totalWins}</td>
                      <td className="py-2.5 pr-3 uppercase text-[11px] font-semibold">{p.accountStatus}</td>
                      <td className="py-2.5 pr-3 text-[11.5px]" style={{ color: 'var(--danger)' }}>
                        {p.restrictedGames.length > 0 ? p.restrictedGames.join(', ') : 'None'}
                      </td>
                      <td className="py-2.5 flex flex-wrap gap-1.5">
                        <button onClick={() => void handleViewPlayerHistory(p)} className="px-2 py-1 rounded-lg text-[11px] cursor-pointer" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                          History
                        </button>
                        <button onClick={() => void handlePlayerAction(p, 'warn_player')} className="px-2 py-1 rounded-lg text-[11px] cursor-pointer inline-flex items-center gap-1" style={{ background: 'var(--warning-dim)', color: 'var(--warning-text)' }}>
                          <ShieldAlert size={11} /> Warn
                        </button>
                        <button onClick={() => void handlePlayerAction(p, 'restrict_game')} className="px-2 py-1 rounded-lg text-[11px] cursor-pointer inline-flex items-center gap-1" style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}>
                          <Ban size={11} /> Restrict Game
                        </button>
                        {p.accountStatus === 'suspended' ? (
                          <button onClick={() => void handlePlayerAction(p, 'restore_player')} className="px-2 py-1 rounded-lg text-[11px] cursor-pointer inline-flex items-center gap-1" style={{ background: 'var(--success-dim)', color: 'var(--success-text)' }}>
                            <RotateCcw size={11} /> Restore
                          </button>
                        ) : (
                          <button onClick={() => void handlePlayerAction(p, 'suspend_player')} className="px-2 py-1 rounded-lg text-[11px] cursor-pointer" style={{ background: 'var(--danger-dim)', color: 'var(--danger-text)' }}>
                            Suspend
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {selectedPlayerHistory && (
            <div className="mt-4 p-4 rounded-xl" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
              <div className="flex items-center justify-between mb-2">
                <h3 className="text-[13px] font-bold">Moderation History: {selectedPlayerHistory.name}</h3>
                <button onClick={() => setSelectedPlayerHistory(null)} className="text-[11.5px] cursor-pointer" style={{ color: 'var(--text-muted)' }}>Close</button>
              </div>
              {selectedPlayerHistory.records.length === 0 ? (
                <p className="text-[12px]" style={{ color: 'var(--text-muted)' }}>No moderation records.</p>
              ) : (
                <div className="space-y-1.5 text-[12px]">
                  {selectedPlayerHistory.records.map((r) => (
                    <div key={r._id} className="flex items-center justify-between py-1" style={{ borderBottom: '1px solid var(--border)' }}>
                      <span><strong>{r.actionType}</strong> {r.gameType ? `(${r.gameType})` : ''} — {r.reason}</span>
                      <span style={{ color: 'var(--text-muted)' }}>{r.actorName} · {formatRelativeTime(r.createdAt)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </AdminCard>
      )}

      {/* MATCHES & LEADERBOARD */}
      {!loading && tab === 'matches' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <AdminCard>
            <SectionHeader title="Match Records (Immutable)" subtitle="Original match records are preserved; inspect outcomes and durations" />
            {matches.length === 0 ? (
              <EmptyState message="No completed matches recorded yet." />
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {matches.map((m) => (
                  <div key={m._id} className="p-3 rounded-xl text-[12px]" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                    <div className="flex items-center justify-between font-semibold">
                      <span>{m.gameType.toUpperCase()} · Room {m.roomCode} #{m.matchNumber}</span>
                      <span style={{ color: 'var(--text-muted)' }}>{m.durationSeconds}s</span>
                    </div>
                    <p className="mt-1" style={{ color: 'var(--text-secondary)' }}>
                      Winner: <strong>{m.winnerName || 'Draw'}</strong> · Outcome: {m.outcome} · {formatRelativeTime(m.completedAt)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </AdminCard>

          <AdminCard>
            <SectionHeader title="Leaderboard Standings" subtitle="Authorized, auditable ranking adjustments only" />
            {leaderboard.length === 0 ? (
              <EmptyState message="No leaderboard standings yet." />
            ) : (
              <div className="space-y-2 max-h-96 overflow-y-auto">
                {leaderboard.map((entry) => (
                  <div key={entry._id} className="p-3 rounded-xl flex items-center justify-between gap-3 text-[12px]" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}>
                    <div>
                      <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                        <Trophy size={12} className="inline mr-1" /> {entry.userName} ({entry.gameType})
                      </p>
                      <p style={{ color: 'var(--text-muted)' }}>
                        W: {entry.wins} · L: {entry.losses} · Matches: {entry.totalMatches}
                        {entry.ratings ? ` · Blitz ${entry.ratings.blitz}` : ''}
                      </p>
                    </div>
                    <button
                      onClick={() => void handleAdjustLeaderboard(entry)}
                      className="px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer shrink-0"
                      style={{ background: 'var(--accent-dim)', color: 'var(--accent-text)' }}
                    >
                      Adjust
                    </button>
                  </div>
                ))}
              </div>
            )}
          </AdminCard>
        </div>
      )}
    </div>
  )
}
