'use client'

import { useCallback, useEffect, useState } from 'react'
import { CalendarClock, Search } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { useToast } from '@/components/ui/Toast'
import { CinemaPosterCard } from '@/components/entertainment/CinemaPosterCard'
import type { CinemaMovieView } from '@/lib/entertainment/cinema-format'

const LANGUAGES = ['All', 'Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International']

export default function UpcomingMoviesPage() {
  const { success, error } = useToast()
  const [movies, setMovies] = useState<CinemaMovieView[]>([])
  const [watchlistMap, setWatchlistMap] = useState<Record<string, { reminderEnabled: boolean }>>({})
  const [language, setLanguage] = useState('All')
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({ status: 'upcoming', sort: 'release_asc' })
      if (language !== 'All') params.set('language', language)
      if (q.trim()) params.set('q', q.trim())

      const [mRes, wlRes] = await Promise.all([
        fetch(`/api/entertainment/cinema/movies?${params.toString()}`, { cache: 'no-store' }),
        fetch('/api/entertainment/watchlist', { cache: 'no-store' }),
      ])
      if (mRes.ok) {
        const d = await mRes.json()
        setMovies(d.items ?? [])
      }
      if (wlRes.ok) {
        const d = await wlRes.json()
        const map: Record<string, { reminderEnabled: boolean }> = {}
        for (const item of d.items ?? []) {
          map[item.movieId] = { reminderEnabled: Boolean(item.reminderEnabled) }
        }
        setWatchlistMap(map)
      }
    } finally {
      setLoading(false)
    }
  }, [language, q])

  useEffect(() => {
    void load()
  }, [load])

  async function toggleWatchlist(movie: CinemaMovieView, reminderOverride?: boolean) {
    const existing = watchlistMap[movie.slug]
    try {
      if (existing && reminderOverride === undefined) {
        const res = await fetch(`/api/entertainment/watchlist/${encodeURIComponent(movie.slug)}`, {
          method: 'DELETE',
        })
        if (res.ok) {
          setWatchlistMap((prev) => {
            const copy = { ...prev }
            delete copy[movie.slug]
            return copy
          })
          success(`Removed "${movie.title}" from Watchlist`)
        }
        return
      }
      const nextReminder = reminderOverride !== undefined ? reminderOverride : Boolean(existing?.reminderEnabled)
      const res = await fetch('/api/entertainment/watchlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          movieId: movie.slug,
          title: movie.title,
          genres: movie.genres,
          releaseYear: movie.releaseYear,
          durationMinutes: movie.runtimeMinutes || 120,
          rating: movie.tmdbRating || 0,
          posterGradient: movie.posterGradient,
          posterUrl: movie.posterUrl,
          language: movie.language,
          releaseDate: movie.releaseDate,
          releaseStatus: movie.releaseStatus,
          status: 'want_to_watch',
          reminderEnabled: nextReminder,
        }),
      })
      if (res.ok) {
        setWatchlistMap((prev) => ({ ...prev, [movie.slug]: { reminderEnabled: nextReminder } }))
        success(
          reminderOverride !== undefined
            ? nextReminder
              ? `Release reminder enabled for ${movie.title}`
              : `Release reminder disabled for ${movie.title}`
            : `Added "${movie.title}" to Watchlist`,
        )
      }
    } catch {
      error('Could not update Watchlist')
    }
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <CalendarClock size={22} style={{ color: 'var(--accent)' }} /> Upcoming Movies
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Indian &amp; International theatrical and OTT releases with Watchlist &amp; release reminders.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search upcoming titles..."
            className="w-full rounded-xl border border-black/10 dark:border-white/15 bg-transparent pl-9 pr-3 py-2 text-xs"
            style={{ color: 'var(--text-primary)' }}
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {LANGUAGES.map((lang) => (
          <button
            key={lang}
            type="button"
            onClick={() => setLanguage(lang)}
            className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer transition ${
              language === lang ? 'bg-indigo-600 text-white' : 'glass-subtle hover:opacity-80'
            }`}
            style={language === lang ? undefined : { color: 'var(--text-secondary)' }}
          >
            {lang}
          </button>
        ))}
      </div>

      {loading ? (
        <GlassCard padding="lg">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Loading upcoming releases...
          </p>
        </GlassCard>
      ) : movies.length === 0 ? (
        <GlassCard padding="lg">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No upcoming releases found for {language}.
          </p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {movies.map((m) => (
            <CinemaPosterCard
              key={m._id}
              movie={m}
              inWatchlist={Boolean(watchlistMap[m.slug])}
              reminderEnabled={Boolean(watchlistMap[m.slug]?.reminderEnabled)}
              onToggleWatchlist={(mov) => void toggleWatchlist(mov)}
              onToggleReminder={(mov) =>
                void toggleWatchlist(mov, !watchlistMap[mov.slug]?.reminderEnabled)
              }
            />
          ))}
        </div>
      )}
    </div>
  )
}
