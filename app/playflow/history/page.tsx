'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Calendar,
  Clock,
  Crown,
  Filter,
  Gamepad2,
  History,
  Loader2,
  RefreshCw,
  Search,
  Trophy,
  Users,
  X,
} from 'lucide-react'

type HistoryFilter = 'all' | 'wins' | 'losses' | 'draws' | 'solo' | 'multiplayer' | 'bullet' | 'blitz' | 'rapid'
type GameTypeFilter = 'all' | 'ludo' | 'chess' | 'tictactoe' | 'property_tycoon'
type SortOrder = 'newest' | 'oldest'

interface MatchParticipant {
  userId: string
  name: string
  avatar?: string
  color: string
  isAi: boolean
  rank: number
}

interface MatchRanking {
  userId: string
  name: string
  color: string
  rank: number
}

interface MatchRecord {
  id: string
  roomId: string
  roomCode: string
  matchNumber: number
  gameType: string
  gameName: string
  mode: 'solo' | 'friends' | 'quick_match' | string
  outcome?: 'completed' | 'ended_by_host' | 'aborted' | string
  terminationReason?: string | null
  endedByName?: string | null
  terminatedAt?: string | null
  timeControl?: string | null
  ratingCategory?: string | null
  resultReason?: string | null
  isDraw?: boolean
  moveCount?: number
  moves?: Array<{ san: string; color: string }>
  myRatingChange?: { before: number; after: number; delta: number } | null
  participants: MatchParticipant[]
  winnerId: string
  winnerName: string
  winnerColor: string
  rankings: MatchRanking[]
  durationSeconds: number
  startedAt?: string
  completedAt: string
  didWin: boolean
  myColor: string
  myRank: number
}

interface HistorySummary {
  totalMatches: number
  wins: number
  losses: number
  winPercentage: number
}

const COLOR_STYLES: Record<string, { dot: string; badge: string; label: string }> = {
  red: { dot: 'bg-rose-500', badge: 'bg-rose-50 text-rose-700 border-rose-200', label: 'Red' },
  blue: { dot: 'bg-sky-500', badge: 'bg-sky-50 text-sky-700 border-sky-200', label: 'Blue' },
  yellow: { dot: 'bg-amber-400', badge: 'bg-amber-50 text-amber-700 border-amber-200', label: 'Yellow' },
  green: { dot: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-700 border-emerald-200', label: 'Green' },
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds || 0))
  const mins = Math.floor(s / 60)
  const rem = s % 60
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60)
    const remMins = mins % 60
    return `${hrs}h ${remMins}m`
  }
  return mins > 0 ? `${mins}m ${rem}s` : `${rem}s`
}

function formatModeLabel(mode: string): string {
  if (mode === 'solo') return 'Solo'
  if (mode === 'friends') return 'Private Room'
  if (mode === 'quick_match') return 'Quick Match'
  return mode
}

function formatDateTime(value?: string): string {
  if (!value) return '—'
  const d = new Date(value)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

export default function PlayFlowHistoryPage() {
  const [summary, setSummary] = useState<HistorySummary>({
    totalMatches: 0,
    wins: 0,
    losses: 0,
    winPercentage: 0,
  })
  const [matches, setMatches] = useState<MatchRecord[]>([])
  const [gameTypeFilter, setGameTypeFilter] = useState<GameTypeFilter>('all')
  const [filter, setFilter] = useState<HistoryFilter>('all')
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [sort, setSort] = useState<SortOrder>('newest')
  const [page, setPage] = useState(1)
  const [totalFiltered, setTotalFiltered] = useState(0)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [selectedMatch, setSelectedMatch] = useState<MatchRecord | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState<string | null>(null)

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedQuery(searchInput.trim())
    }, 250)
    return () => clearTimeout(timer)
  }, [searchInput])

  const fetchHistory = useCallback(
    async (targetPage: number, append: boolean) => {
      if (append) {
        setLoadingMore(true)
      } else {
        setLoading(true)
      }
      setError(null)
      try {
        const params = new URLSearchParams({
          filter,
          gameType: gameTypeFilter,
          sort,
          page: String(targetPage),
          limit: '10',
        })
        if (debouncedQuery) params.set('q', debouncedQuery)
        if (dateFrom) params.set('dateFrom', dateFrom)
        if (dateTo) params.set('dateTo', dateTo)

        const res = await fetch(`/api/playflow/history?${params.toString()}`, {
          cache: 'no-store',
        })
        const data = await res.json()
        if (!res.ok) {
          throw new Error(data.error || 'Failed to load match history')
        }

        if (data.summary) setSummary(data.summary)
        const incoming: MatchRecord[] = Array.isArray(data.matches) ? data.matches : []
        setMatches((prev) => (append ? [...prev, ...incoming] : incoming))
        setPage(targetPage)
        setTotalFiltered(data.pagination?.total ?? incoming.length)
        setHasMore(Boolean(data.pagination?.hasMore))
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to load match history')
      } finally {
        setLoading(false)
        setLoadingMore(false)
      }
    },
    [filter, gameTypeFilter, sort, debouncedQuery, dateFrom, dateTo],
  )

  useEffect(() => {
    void fetchHistory(1, false)
  }, [fetchHistory])

  const openMatchDetails = async (match: MatchRecord) => {
    setSelectedMatch(match)
    setDetailError(null)
    setDetailLoading(true)
    try {
      const res = await fetch(`/api/playflow/history?matchId=${encodeURIComponent(match.id)}`, {
        cache: 'no-store',
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load match details')
      }
      if (data.match) {
        setSelectedMatch(data.match)
      }
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Failed to verify match details')
    } finally {
      setDetailLoading(false)
    }
  }

  const clearAllFilters = () => {
    setGameTypeFilter('all')
    setFilter('all')
    setSearchInput('')
    setDebouncedQuery('')
    setDateFrom('')
    setDateTo('')
    setSort('newest')
  }

  const hasActiveFilters =
    gameTypeFilter !== 'all' ||
    filter !== 'all' ||
    Boolean(debouncedQuery) ||
    Boolean(dateFrom) ||
    Boolean(dateTo) ||
    sort !== 'newest'

  const filterChips: Array<{ key: HistoryFilter; label: string }> = [
    { key: 'all', label: 'All' },
    { key: 'wins', label: 'Wins' },
    { key: 'losses', label: 'Losses' },
    { key: 'draws', label: 'Draws' },
    { key: 'solo', label: 'Solo' },
    { key: 'multiplayer', label: 'Multiplayer' },
    { key: 'bullet', label: 'Bullet' },
    { key: 'blitz', label: 'Blitz' },
    { key: 'rapid', label: 'Rapid' },
  ]

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-slate-900">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-500/10 text-indigo-600">
              <History className="h-5 w-5" />
            </span>
            Match History
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Review your completed Ludo Party matches, rankings, and performance over time.
          </p>
        </div>

        <Link
          href="/playflow/ludo"
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
        >
          <Gamepad2 className="h-4 w-4" />
          Play Ludo Party
        </Link>
      </div>

      {/* Summary Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-white/60 bg-white/80 p-4 shadow-sm backdrop-blur-xl">
          <p className="text-xs font-medium text-slate-500">Total Matches</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{summary.totalMatches}</p>
        </div>
        <div className="rounded-2xl border border-white/60 bg-white/80 p-4 shadow-sm backdrop-blur-xl">
          <p className="text-xs font-medium text-slate-500">Total Wins</p>
          <p className="mt-1 text-2xl font-bold text-emerald-600">{summary.wins}</p>
        </div>
        <div className="rounded-2xl border border-white/60 bg-white/80 p-4 shadow-sm backdrop-blur-xl">
          <p className="text-xs font-medium text-slate-500">Total Losses</p>
          <p className="mt-1 text-2xl font-bold text-rose-600">{summary.losses}</p>
        </div>
        <div className="rounded-2xl border border-white/60 bg-white/80 p-4 shadow-sm backdrop-blur-xl">
          <p className="text-xs font-medium text-slate-500">Win Percentage</p>
          <p className="mt-1 text-2xl font-bold text-indigo-600">{summary.winPercentage}%</p>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="space-y-3 rounded-2xl border border-white/60 bg-white/80 p-4 shadow-sm backdrop-blur-xl">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {filterChips.map((chip) => {
              const active = filter === chip.key
              return (
                <button
                  key={chip.key}
                  type="button"
                  onClick={() => setFilter(chip.key)}
                  className={`rounded-xl px-3.5 py-1.5 text-xs font-semibold transition ${
                    active
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'bg-slate-100/80 text-slate-600 hover:bg-slate-200/70'
                  }`}
                >
                  {chip.label}
                </button>
              )
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by game"
              value={gameTypeFilter}
              onChange={(e) => setGameTypeFilter(e.target.value as GameTypeFilter)}
              className="rounded-xl border border-slate-200/80 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-indigo-400"
            >
              <option value="all">All Games</option>
              <option value="ludo">Ludo Party</option>
              <option value="chess">Chess Arena</option>
              <option value="tictactoe">X &amp; O</option>
              <option value="property_tycoon">Property Tycoon</option>
            </select>
            <Filter className="h-3.5 w-3.5 text-slate-400" />
            <select
              aria-label="Sort matches"
              value={sort}
              onChange={(e) => setSort(e.target.value as SortOrder)}
              className="rounded-xl border border-slate-200/80 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 outline-none focus:border-indigo-400"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by player name..."
              className="w-full rounded-xl border border-slate-200/80 bg-white/90 py-2 pl-9 pr-3 text-sm text-slate-800 outline-none transition focus:border-indigo-400"
            />
          </div>

          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 shrink-0 text-slate-400" />
            <input
              type="date"
              aria-label="From date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="w-full rounded-xl border border-slate-200/80 bg-white/90 px-3 py-2 text-xs text-slate-700 outline-none focus:border-indigo-400"
            />
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              aria-label="To date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="w-full rounded-xl border border-slate-200/80 bg-white/90 px-3 py-2 text-xs text-slate-700 outline-none focus:border-indigo-400"
            />
            {hasActiveFilters && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="shrink-0 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Error State */}
      {error && (
        <div className="flex flex-col items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50/80 p-4 text-sm text-rose-800 sm:flex-row sm:items-center">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void fetchHistory(1, false)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Match List */}
      {loading ? (
        <div className="flex min-h-[240px] items-center justify-center rounded-2xl border border-white/60 bg-white/75 backdrop-blur-xl">
          <div className="flex items-center gap-2.5 text-sm font-medium text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
            Loading match history...
          </div>
        </div>
      ) : matches.length === 0 ? (
        <div className="rounded-2xl border border-white/60 bg-white/80 p-10 text-center shadow-sm backdrop-blur-xl">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
            <Trophy className="h-6 w-6" />
          </div>
          {hasActiveFilters ? (
            <>
              <h2 className="mt-3 text-base font-semibold text-slate-800">
                No matches match your filters
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Try adjusting your search query, date range, or match filter.
              </p>
              <button
                type="button"
                onClick={clearAllFilters}
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                Clear Filters
              </button>
            </>
          ) : (
            <>
              <h2 className="mt-3 text-base font-semibold text-slate-800">
                No completed matches yet
              </h2>
              <p className="mt-1 text-sm text-slate-500">
                Finish your first game of Ludo Party to start building your match history.
              </p>
              <Link
                href="/playflow/ludo"
                className="mt-4 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
              >
                <Gamepad2 className="h-4 w-4" />
                Start a Match
              </Link>
            </>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {matches.map((match) => {
            const isAborted = match.outcome === 'ended_by_host' || match.outcome === 'aborted'
            const isDraw = !isAborted && Boolean(match.isDraw)
            const win = !isAborted && !isDraw && match.didWin
            return (
              <button
                key={match.id}
                type="button"
                onClick={() => void openMatchDetails(match)}
                className="w-full rounded-2xl border border-white/60 bg-white/80 p-4 text-left shadow-sm backdrop-blur-xl transition hover:border-indigo-200 hover:bg-white/95"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                        isAborted
                          ? 'bg-slate-100 text-slate-700 border border-slate-200'
                          : isDraw
                            ? 'bg-amber-50 text-amber-700 border border-amber-200'
                            : win
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : 'bg-rose-50 text-rose-700 border border-rose-200'
                      }`}
                    >
                      {win ? <Crown className="h-3 w-3" /> : null}
                      {isAborted ? 'Ended by Host' : isDraw ? 'Draw' : win ? 'Win' : 'Loss'}
                    </span>

                    <span className="text-sm font-bold text-slate-900">{match.gameName}</span>

                    <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                      {formatModeLabel(match.mode)}
                    </span>

                    {match.myRatingChange && (
                      <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-mono font-semibold text-indigo-700">
                        {match.myRatingChange.delta >= 0
                          ? `+${match.myRatingChange.delta}`
                          : match.myRatingChange.delta}{' '}
                        Elo
                      </span>
                    )}

                    {match.myRank > 0 && (
                      <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-xs font-semibold text-indigo-700">
                        Rank #{match.myRank}
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      {formatDuration(match.durationSeconds)}
                    </span>
                    <span>{formatDateTime(match.completedAt)}</span>
                  </div>
                </div>

                {/* Participants & Colors */}
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {match.participants.map((p) => {
                      const cStyle = COLOR_STYLES[p.color] || COLOR_STYLES.blue
                      const isWinner = p.userId === match.winnerId
                      return (
                        <div
                          key={`${match.id}-${p.userId}-${p.color}`}
                          className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs ${
                            isWinner
                              ? 'border-amber-200 bg-amber-50/70 font-semibold text-slate-900'
                              : 'border-slate-200/70 bg-slate-50/70 text-slate-700'
                          }`}
                        >
                          <span className={`h-2.5 w-2.5 rounded-full ${cStyle.dot}`} />
                          <span>{p.name}</span>
                          {p.rank > 0 && (
                            <span className="text-[11px] text-slate-400">#{p.rank}</span>
                          )}
                          {isWinner && <Crown className="h-3 w-3 text-amber-500" />}
                        </div>
                      )
                    })}
                  </div>

                  <span className="text-xs font-medium text-indigo-600">
                    {match.outcome === 'ended_by_host' || match.outcome === 'aborted'
                      ? `Ended by ${match.endedByName || 'Host'} →`
                      : `Winner: ${match.winnerName || '—'} →`}
                  </span>
                </div>
              </button>
            )
          })}

          {/* Pagination */}
          <div className="flex flex-col items-center justify-between gap-2 pt-2 sm:flex-row">
            <p className="text-xs text-slate-500">
              Showing {matches.length} of {totalFiltered} matches
            </p>
            {hasMore && (
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void fetchHistory(page + 1, true)}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-50"
              >
                {loadingMore ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {loadingMore ? 'Loading...' : 'Load More'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Match Details Modal */}
      {selectedMatch && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Match Details"
        >
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-white/60 bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <span
                  className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                    selectedMatch.outcome === 'ended_by_host' || selectedMatch.outcome === 'aborted'
                      ? 'bg-slate-100 text-slate-700'
                      : selectedMatch.didWin
                        ? 'bg-emerald-50 text-emerald-700'
                        : 'bg-rose-50 text-rose-700'
                  }`}
                >
                  {selectedMatch.outcome === 'ended_by_host' || selectedMatch.outcome === 'aborted'
                    ? 'Match Ended by Host'
                    : selectedMatch.didWin
                      ? 'Victory'
                      : 'Defeat'}
                </span>
                <h2 className="mt-1.5 text-xl font-bold text-slate-900">
                  {selectedMatch.gameName} — Match Details
                </h2>
                <p className="text-xs text-slate-400">Match ID: {selectedMatch.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedMatch(null)}
                aria-label="Close match details"
                className="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {detailLoading && (
              <div className="mt-3 flex items-center gap-2 text-xs text-slate-500">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-indigo-600" />
                Refreshing verified match details...
              </div>
            )}
            {detailError && (
              <div className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-800">
                {detailError}
              </div>
            )}

            <div className="mt-4 grid grid-cols-2 gap-3 rounded-2xl bg-slate-50 p-3.5 text-xs">
              <div>
                <p className="text-slate-400">Game Mode</p>
                <p className="mt-0.5 font-semibold text-slate-800">
                  {formatModeLabel(selectedMatch.mode)}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Duration</p>
                <p className="mt-0.5 font-semibold text-slate-800">
                  {formatDuration(selectedMatch.durationSeconds)}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Completed At</p>
                <p className="mt-0.5 font-semibold text-slate-800">
                  {formatDateTime(selectedMatch.completedAt)}
                </p>
              </div>
              <div>
                <p className="text-slate-400">Room Code</p>
                <p className="mt-0.5 font-semibold text-slate-800">
                  {selectedMatch.roomCode || 'Solo Session'}
                </p>
              </div>
            </div>

            {selectedMatch.outcome === 'ended_by_host' || selectedMatch.outcome === 'aborted' ? (
              <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 p-3.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Match Ended by Host
                </p>
                <p className="mt-1 text-sm font-medium text-slate-800">
                  Ended by {selectedMatch.endedByName || 'Host'} — not counted as a win, loss, or leaderboard result.
                </p>
              </div>
            ) : (
              <div className="mt-4 rounded-2xl border border-amber-200/80 bg-amber-50/70 p-3.5">
                <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-amber-700">
                  <Crown className="h-4 w-4 text-amber-500" />
                  Winner
                </div>
                <p className="mt-1 text-base font-bold text-slate-900">
                  {selectedMatch.winnerName || '—'}{' '}
                  {selectedMatch.winnerColor ? (
                    <span className="text-xs font-medium text-slate-500">
                      ({COLOR_STYLES[selectedMatch.winnerColor]?.label || selectedMatch.winnerColor})
                    </span>
                  ) : null}
                </p>
              </div>
            )}

            <div className="mt-5">
              <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <Users className="h-3.5 w-3.5" />
                Final Rankings &amp; Participants
              </h3>
              <div className="mt-2 space-y-2">
                {[...selectedMatch.participants]
                  .sort((a, b) => (a.rank || 99) - (b.rank || 99))
                  .map((p) => {
                    const cStyle = COLOR_STYLES[p.color] || COLOR_STYLES.blue
                    const isWinner = p.userId === selectedMatch.winnerId
                    return (
                      <div
                        key={`detail-${p.userId}-${p.color}`}
                        className="flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2.5 text-sm"
                      >
                        <div className="flex items-center gap-2.5">
                          <span className="flex h-6 w-6 items-center justify-center rounded-full bg-white text-xs font-bold text-slate-700 shadow-xs">
                            #{p.rank || '—'}
                          </span>
                          <span className={`h-3 w-3 rounded-full ${cStyle.dot}`} />
                          <div>
                            <p className="font-semibold text-slate-900">
                              {p.name}{' '}
                              {p.isAi && (
                                <span className="ml-1 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                                  AI
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-slate-400">{cStyle.label} Tokens</p>
                          </div>
                        </div>
                        {isWinner && <Crown className="h-4 w-4 text-amber-500" />}
                      </div>
                    )
                  })}
              </div>
            </div>
            {selectedMatch.moves && selectedMatch.moves.length > 0 && (
              <div className="mt-5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Move History ({selectedMatch.moves.length} half-moves)
                </h3>
                <div className="mt-2 max-h-40 overflow-y-auto rounded-xl bg-slate-50 p-3 font-mono text-xs text-slate-700 flex flex-wrap gap-x-2 gap-y-1">
                  {selectedMatch.moves.map((mv, idx) => (
                    <span key={`${idx}-${mv.san}`}>
                      {idx % 2 === 0 ? `${Math.floor(idx / 2) + 1}. ` : ''}
                      <strong>{mv.san}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
