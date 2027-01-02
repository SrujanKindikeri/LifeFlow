'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { MessageSquareQuote, Search, Star } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { CinemaPosterCard } from '@/components/entertainment/CinemaPosterCard'
import type { CinemaMovieView, CinemaReviewView } from '@/lib/entertainment/cinema-format'

const LANGUAGES = ['All', 'Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International']

export default function MovieReviewsPage() {
  const [movies, setMovies] = useState<CinemaMovieView[]>([])
  const [latestReviews, setLatestReviews] = useState<CinemaReviewView[]>([])
  const [q, setQ] = useState('')
  const [language, setLanguage] = useState('All')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (q.trim()) params.set('q', q.trim())
      if (language !== 'All') params.set('language', language)
      params.set('sort', 'rating')

      const [moviesRes, homeRes] = await Promise.all([
        fetch(`/api/entertainment/cinema/movies?${params.toString()}`, { cache: 'no-store' }),
        fetch('/api/entertainment/cinema/home', { cache: 'no-store' }),
      ])
      if (moviesRes.ok) {
        const d = await moviesRes.json()
        setMovies(d.items ?? [])
      }
      if (homeRes.ok) {
        const d = await homeRes.json()
        setLatestReviews(d.latestReviews ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [q, language])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Star size={22} className="text-amber-500" /> Movie Reviews &amp; Ratings
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Rate movies 1–10, read spoiler-protected community reviews, and join the discussion.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search movie, director, or cast..."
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
              language === lang
                ? 'bg-indigo-600 text-white'
                : 'glass-subtle hover:opacity-80'
            }`}
            style={language === lang ? undefined : { color: 'var(--text-secondary)' }}
          >
            {lang}
          </button>
        ))}
      </div>

      {latestReviews.length > 0 && (
        <GlassCard padding="md" className="space-y-3">
          <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <MessageSquareQuote size={15} style={{ color: 'var(--accent)' }} /> Recent Community Reviews
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {latestReviews.slice(0, 3).map((r) => (
              <Link
                key={r._id}
                href={`/entertainment/movies/${encodeURIComponent(r.movieSlug)}`}
                className="glass-subtle rounded-xl p-3 space-y-1 hover:opacity-90"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                    {r.movieTitle}
                  </span>
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-500 text-[10px] font-bold">
                    {r.rating}/10
                  </span>
                </div>
                <p className="text-xs font-semibold truncate" style={{ color: 'var(--text-secondary)' }}>
                  {r.title}
                </p>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  by {r.userName}
                </p>
              </Link>
            ))}
          </div>
        </GlassCard>
      )}

      {loading ? (
        <GlassCard padding="lg">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Loading movies...
          </p>
        </GlassCard>
      ) : movies.length === 0 ? (
        <GlassCard padding="lg">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No movies found matching your filters. Configure TMDB or add movies in Admin Command Center.
          </p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {movies.map((m) => (
            <CinemaPosterCard key={m._id} movie={m} />
          ))}
        </div>
      )}
    </div>
  )
}
