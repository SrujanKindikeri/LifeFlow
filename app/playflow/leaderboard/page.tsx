'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Crown,
  Flame,
  Gamepad2,
  Globe,
  Loader2,
  Medal,
  RefreshCw,
  Trophy,
  Users,
} from 'lucide-react'

type LeaderboardScope = 'global' | 'friends'
type LeaderboardPeriod = 'all' | 'weekly'
type LeaderboardGame = 'ludo' | 'chess'
type ChessCategory = 'bullet' | 'blitz' | 'rapid'

interface LeaderboardEntry {
  rank: number
  userId: string
  userName: string
  publicId: string
  avatar: string
  wins: number
  losses: number
  draws?: number
  rating?: number
  totalMatches: number
  winPercentage: number
  currentStreak: number
  bestStreak: number
  isMe: boolean
}

export default function PlayFlowLeaderboardPage() {
  const [gameType, setGameType] = useState<LeaderboardGame>('ludo')
  const [category, setCategory] = useState<ChessCategory>('blitz')
  const [scope, setScope] = useState<LeaderboardScope>('global')
  const [period, setPeriod] = useState<LeaderboardPeriod>('all')
  const [entries, setEntries] = useState<LeaderboardEntry[]>([])
  const [myEntry, setMyEntry] = useState<LeaderboardEntry | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const fetchLeaderboard = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({
        scope,
        period,
        gameType,
        ...(gameType === 'chess' ? { category } : {}),
      })
      const res = await fetch(`/api/playflow/leaderboard?${params.toString()}`, {
        cache: 'no-store',
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data.error || 'Failed to load leaderboard')
      }
      setEntries(Array.isArray(data.entries) ? data.entries : [])
      setMyEntry(data.myEntry || null)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load leaderboard')
    } finally {
      setLoading(false)
    }
  }, [scope, period, gameType, category])

  useEffect(() => {
    void fetchLeaderboard()
  }, [fetchLeaderboard])

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2.5 text-2xl font-bold tracking-tight text-slate-900">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-600">
              <Trophy className="h-5 w-5" />
            </span>
            Leaderboard
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Compare Ludo Party rankings across the global community or your friends.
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

      {/* Scope & Timeframe Controls */}
      <div className="flex flex-col gap-3 rounded-2xl border border-white/60 bg-white/80 p-4 shadow-sm backdrop-blur-xl sm:flex-row sm:items-center sm:justify-between">
        <div className="inline-flex rounded-xl bg-slate-100/90 p-1">
          <button
            type="button"
            onClick={() => setGameType('ludo')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              gameType === 'ludo'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Ludo Party
          </button>
          <button
            type="button"
            onClick={() => setGameType('chess')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              gameType === 'chess'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Chess Arena
          </button>
        </div>

        {gameType === 'chess' && (
          <div className="inline-flex rounded-xl bg-slate-100/90 p-1">
            {(['bullet', 'blitz', 'rapid'] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setCategory(cat)}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold capitalize transition ${
                  category === cat
                    ? 'bg-indigo-600 text-white shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        )}

        <div className="inline-flex rounded-xl bg-slate-100/90 p-1">
          <button
            type="button"
            onClick={() => setScope('global')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              scope === 'global'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Globe className="h-3.5 w-3.5" />
            Global
          </button>
          <button
            type="button"
            onClick={() => setScope('friends')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              scope === 'friends'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            Friends
          </button>
        </div>

        <div className="inline-flex rounded-xl bg-slate-100/90 p-1">
          <button
            type="button"
            onClick={() => setPeriod('all')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              period === 'all'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            All-Time
          </button>
          <button
            type="button"
            onClick={() => setPeriod('weekly')}
            className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
              period === 'weekly'
                ? 'bg-indigo-600 text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Weekly (7d)
          </button>
        </div>
      </div>

      {/* Your Rank Highlight */}
      {myEntry && !loading && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-indigo-200/80 bg-indigo-50/75 px-5 py-4 shadow-sm backdrop-blur-xl">
          <div className="flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-indigo-600 text-sm font-bold text-white">
              #{myEntry.rank}
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wide text-indigo-600">
                Your {period === 'weekly' ? 'Weekly' : 'All-Time'} Rank (
                {scope === 'friends' ? 'Friends' : 'Global'})
              </p>
              <p className="text-base font-bold text-slate-900">{myEntry.userName}</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-5 text-sm">
            <div>
              <p className="text-xs text-slate-500">Wins</p>
              <p className="font-bold text-emerald-600">{myEntry.wins}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Matches</p>
              <p className="font-bold text-slate-900">{myEntry.totalMatches}</p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Win %</p>
              <p className="font-bold text-indigo-600">{myEntry.winPercentage}%</p>
            </div>
          </div>
        </div>
      )}

      {/* Error State */}
      {error && (
        <div className="flex flex-col items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50/80 p-4 text-sm text-rose-800 sm:flex-row sm:items-center">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void fetchLeaderboard()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Leaderboard Table */}
      {loading ? (
        <div className="flex min-h-[240px] items-center justify-center rounded-2xl border border-white/60 bg-white/75 backdrop-blur-xl">
          <div className="flex items-center gap-2.5 text-sm font-medium text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-indigo-600" />
            Loading leaderboard...
          </div>
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-2xl border border-white/60 bg-white/80 p-10 text-center shadow-sm backdrop-blur-xl">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-100 text-slate-400">
            <Medal className="h-6 w-6" />
          </div>
          <h2 className="mt-3 text-base font-semibold text-slate-800">
            {scope === 'friends'
              ? 'No friend rankings yet'
              : period === 'weekly'
                ? 'No matches completed in the last 7 days'
                : 'No leaderboard rankings yet'}
          </h2>
          <p className="mt-1 text-sm text-slate-500">
            {scope === 'friends'
              ? 'Play Ludo Party or add friends to compete on your Friends leaderboard.'
              : 'Complete a match of Ludo Party to claim the top spot.'}
          </p>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            <Link
              href="/playflow/ludo"
              className="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700"
            >
              <Gamepad2 className="h-4 w-4" />
              Play Ludo Party
            </Link>
            {scope === 'friends' && (
              <Link
                href="/entertainment/friends"
                className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                <Users className="h-4 w-4" />
                Find Friends
              </Link>
            )}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-white/60 bg-white/85 shadow-sm backdrop-blur-xl">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Rank</th>
                  <th className="px-4 py-3">Player</th>
                  {gameType === 'chess' && <th className="px-4 py-3 text-right">Rating</th>}
                  <th className="px-4 py-3 text-right">Wins</th>
                  <th className="px-4 py-3 text-right">Matches</th>
                  <th className="px-4 py-3 text-right">Win %</th>
                  <th className="px-4 py-3 text-right">Best Streak</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {entries.map((row) => {
                  const rankBadge =
                    row.rank === 1
                      ? 'bg-amber-100 text-amber-800 border-amber-200'
                      : row.rank === 2
                        ? 'bg-slate-200/80 text-slate-700 border-slate-300'
                        : row.rank === 3
                          ? 'bg-orange-100 text-orange-800 border-orange-200'
                          : 'bg-slate-100 text-slate-600 border-slate-200'

                  return (
                    <tr
                      key={row.userId}
                      className={row.isMe ? 'bg-indigo-50/60 font-medium' : 'hover:bg-slate-50/70'}
                    >
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${rankBadge}`}
                        >
                          {row.rank === 1 && <Crown className="h-3 w-3 text-amber-600" />}
                          #{row.rank}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700">
                            {(row.userName || 'P').charAt(0).toUpperCase()}
                          </div>
                          <div>
                            <p className="font-semibold text-slate-900">
                              {row.userName}
                              {row.isMe && (
                                <span className="ml-1.5 rounded-full bg-indigo-600 px-2 py-0.5 text-[10px] font-semibold text-white">
                                  You
                                </span>
                              )}
                            </p>
                            {row.publicId && (
                              <p className="text-[11px] text-slate-400">{row.publicId}</p>
                            )}
                          </div>
                        </div>
                      </td>
                      {gameType === 'chess' && (
                        <td className="px-4 py-3 text-right font-mono font-bold text-indigo-600">
                          {row.rating ?? 1200}
                        </td>
                      )}
                      <td className="px-4 py-3 text-right font-bold text-emerald-600">
                        {row.wins}
                      </td>
                      <td className="px-4 py-3 text-right text-slate-700">{row.totalMatches}</td>
                      <td className="px-4 py-3 text-right font-semibold text-indigo-600">
                        {row.winPercentage}%
                      </td>
                      <td className="px-4 py-3 text-right">
                        <span className="inline-flex items-center gap-1 text-slate-700">
                          <Flame className="h-3.5 w-3.5 text-orange-500" />
                          {row.bestStreak}
                        </span>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  )
}
