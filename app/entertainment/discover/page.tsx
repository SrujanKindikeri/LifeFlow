'use client'

import { useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Search,
  Star,
  Clock,
  Play,
  BookmarkPlus,
  BookmarkCheck,
  X,
  Film,
} from 'lucide-react'
import type { EntertainmentMovie } from '@/lib/entertainment/catalog'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

export default function EntertainmentDiscoverPage() {
  const router = useRouter()
  const { success, error } = useToast()
  const [items, setItems] = useState<EntertainmentMovie[]>([])
  const [genres, setGenres] = useState<string[]>(['All'])
  const [selectedGenre, setSelectedGenre] = useState('All')
  const [query, setQuery] = useState('')
  const [watchlistIds, setWatchlistIds] = useState<Set<string>>(new Set())
  const [selectedMovie, setSelectedMovie] = useState<EntertainmentMovie | null>(null)
  const [resumeSeekSeconds, setResumeSeekSeconds] = useState<number | null>(null)
  const [creatingRoom, setCreatingRoom] = useState(false)
  const [loading, setLoading] = useState(true)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const lastWatchTickRef = useRef<number>(0)

  async function reportWatchProgress(
    movie: EntertainmentMovie,
    statusOverride?: 'watching' | 'paused' | 'watched',
  ) {
    const el = videoRef.current
    if (!el) return
    const nowMs = Date.now()
    const pos = Number.isFinite(el.currentTime) ? Math.max(0, el.currentTime) : 0
    const dur =
      Number.isFinite(el.duration) && el.duration > 0
        ? el.duration
        : movie.durationMinutes * 60
    const elapsedSec =
      lastWatchTickRef.current > 0
        ? Math.min(60, Math.max(0, (nowMs - lastWatchTickRef.current) / 1000))
        : 0
    if (!el.paused || statusOverride === 'paused' || statusOverride === 'watched') {
      lastWatchTickRef.current = nowMs
    }

    await fetch('/api/entertainment/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        movieId: movie.id,
        title: movie.title,
        genres: movie.genres,
        releaseYear: movie.releaseYear,
        durationMinutes: movie.durationMinutes,
        durationSeconds: Math.round(dur),
        rating: movie.rating,
        posterGradient: movie.posterGradient,
        streamUrl: movie.streamUrl,
        sourceType: 'catalog',
        status: statusOverride ?? (el.paused ? 'paused' : 'watching'),
        playbackPositionSeconds: Math.round(pos),
        watchedDeltaSeconds: Math.round(elapsedSec),
        clientUpdatedAt: nowMs,
      }),
    }).catch(() => {})
  }

  useEffect(() => {
    void loadCatalog().then((loaded: EntertainmentMovie[]) => {
      if (typeof window === 'undefined') return
      const params = new URLSearchParams(window.location.search)
      const resumeId = params.get('resumeMovie')
      const tParam = Number(params.get('t') || '0')
      if (resumeId) {
        const match = loaded.find((m) => m.id === resumeId)
        if (match) {
          setResumeSeekSeconds(Number.isFinite(tParam) && tParam > 0 ? tParam : null)
          setSelectedMovie(match)
        }
      }
    })
    void loadWatchlist()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGenre])

  useEffect(() => {
    if (!selectedMovie) {
      lastWatchTickRef.current = 0
      return
    }
    const interval = setInterval(() => {
      const el = videoRef.current
      if (el && !el.paused && el.readyState >= 2) {
        void reportWatchProgress(selectedMovie, 'watching')
      }
    }, 5000)
    return () => clearInterval(interval)
  }, [selectedMovie])

  async function loadCatalog(searchTerm = query): Promise<EntertainmentMovie[]> {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (searchTerm.trim()) params.set('q', searchTerm.trim())
      if (selectedGenre && selectedGenre !== 'All') params.set('genre', selectedGenre)
      const res = await fetch(`/api/entertainment/catalog?${params.toString()}`, {
        cache: 'no-store',
      })
      if (res.ok) {
        const d = await res.json()
        const loaded: EntertainmentMovie[] = d.items ?? []
        setItems(loaded)
        if (Array.isArray(d.genres)) setGenres(d.genres)
        return loaded
      }
    } finally {
      setLoading(false)
    }
    return []
  }

  async function loadWatchlist() {
    const res = await fetch('/api/entertainment/watchlist', { cache: 'no-store' })
    if (res.ok) {
      const d = await res.json()
      setWatchlistIds(new Set((d.items ?? []).map((i: { movieId: string }) => i.movieId)))
    }
  }

  async function toggleWatchlist(movie: EntertainmentMovie) {
    const exists = watchlistIds.has(movie.id)
    const res = exists
      ? await fetch(`/api/entertainment/watchlist/${encodeURIComponent(movie.id)}`, {
          method: 'DELETE',
        })
      : await fetch('/api/entertainment/watchlist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ movieId: movie.id }),
        })
    if (res.ok) {
      setWatchlistIds((prev) => {
        const next = new Set(prev)
        if (exists) next.delete(movie.id)
        else next.add(movie.id)
        return next
      })
      success(exists ? `Removed "${movie.title}"` : `Added "${movie.title}" to Watchlist`)
    } else {
      error('Could not update watchlist.')
    }
  }

  async function startWatchParty(movie: EntertainmentMovie) {
    if (creatingRoom) return
    setCreatingRoom(true)
    try {
      const res = await fetch('/api/entertainment/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: `${movie.title} Watch Party`,
          movieId: movie.id,
          privacy: 'friends',
        }),
      })
      const d = await res.json()
      if (res.ok && d.room?._id) {
        router.push(`/entertainment/rooms/${d.room._id}`)
      } else {
        error(d.error || 'Failed to start Watch Together room.')
      }
    } finally {
      setCreatingRoom(false)
    }
  }

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold" style={{ color: 'var(--text-primary)' }}>
            Discover Movies
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Browse curated films, save to your watchlist, or launch a Watch Together room.
          </p>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            void loadCatalog(query)
          }}
          className="flex items-center gap-2 w-full sm:w-80"
        >
          <div className="relative flex-1 min-w-0">
            <Search
              size={14}
              className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search titles, directors, genres…"
              className="glass-input w-full rounded-xl text-sm pl-9 pr-3 py-2"
            />
          </div>
          <GlassButton type="submit" variant="primary" size="sm">
            Search
          </GlassButton>
        </form>
      </div>

      {/* Genre Pills */}
      <div className="flex flex-wrap gap-2">
        {genres.map((g) => {
          const active = selectedGenre === g
          return (
            <button
              key={g}
              type="button"
              onClick={() => setSelectedGenre(g)}
              className="px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer"
              style={
                active
                  ? { background: 'var(--accent)', color: '#ffffff' }
                  : {
                      background: 'var(--glass-subtle-bg)',
                      color: 'var(--text-secondary)',
                      border: '1px solid var(--border)',
                    }
              }
            >
              {g}
            </button>
          )
        })}
      </div>

      {/* Grid */}
      {loading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-64 rounded-2xl glass animate-pulse" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <GlassCard className="text-center py-10 space-y-2">
          <Film size={28} className="mx-auto" style={{ color: 'var(--text-muted)' }} />
          <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            No movies found
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Search for a movie or try another genre.
          </p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {items.map((movie) => {
            const inWatchlist = watchlistIds.has(movie.id)
            return (
              <GlassCard key={movie.id} padding="none" className="overflow-hidden flex flex-col">
                <button
                  type="button"
                  onClick={() => setSelectedMovie(movie)}
                  className="h-40 p-4 text-left flex flex-col justify-between text-white cursor-pointer"
                  style={{ background: movie.posterGradient }}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="px-2 py-0.5 rounded-lg bg-black/45 text-xs font-semibold inline-flex items-center gap-1">
                      <Star size={11} fill="currentColor" className="text-amber-300" /> {movie.rating}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-black/45 text-[11px] inline-flex items-center gap-1">
                      <Clock size={11} /> {movie.durationMinutes}m
                    </span>
                  </div>
                  <div>
                    <h3 className="text-lg font-bold leading-tight">{movie.title}</h3>
                    <p className="text-xs text-white/80">
                      {movie.releaseYear} • {movie.genres.join(' · ')}
                    </p>
                  </div>
                </button>

                <div className="p-4 flex-1 flex flex-col justify-between gap-4">
                  <p className="text-xs line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                    {movie.overview}
                  </p>
                  <div className="flex items-center gap-2">
                    <GlassButton
                      variant="primary"
                      size="xs"
                      className="flex-1"
                      onClick={() => void startWatchParty(movie)}
                      icon={<Play size={12} fill="currentColor" />}
                    >
                      Watch Together
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      onClick={() => void toggleWatchlist(movie)}
                      aria-label={inWatchlist ? 'Remove from watchlist' : 'Add to watchlist'}
                    >
                      {inWatchlist ? (
                        <BookmarkCheck size={14} style={{ color: 'var(--success)' }} />
                      ) : (
                        <BookmarkPlus size={14} />
                      )}
                    </GlassButton>
                  </div>
                </div>
              </GlassCard>
            )
          })}
        </div>
      )}

      {/* Movie Detail Modal */}
      {selectedMovie && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/45 backdrop-blur-sm">
          <GlassCard level="floating" padding="none" className="w-full max-w-2xl overflow-hidden max-h-[90vh] overflow-y-auto">
            <div
              className="p-5 sm:p-7 relative text-white"
              style={{ background: selectedMovie.posterGradient }}
            >
              <button
                type="button"
                onClick={() => {
                  if (selectedMovie) void reportWatchProgress(selectedMovie, 'paused')
                  setSelectedMovie(null)
                  setResumeSeekSeconds(null)
                }}
                className="absolute top-4 right-4 p-2 rounded-full bg-black/45 hover:bg-black/70 text-white cursor-pointer"
                aria-label="Close modal"
              >
                <X size={16} />
              </button>
              <h2 className="text-xl sm:text-2xl font-bold mb-1 pr-8">{selectedMovie.title}</h2>
              <p className="text-xs text-white/85">
                Directed by {selectedMovie.director} • {selectedMovie.releaseYear} •{' '}
                {selectedMovie.durationMinutes} min
              </p>
            </div>

            <div className="p-5 space-y-4">
              <video
                ref={videoRef}
                src={selectedMovie.streamUrl}
                controls
                onLoadedMetadata={() => {
                  if (resumeSeekSeconds !== null && videoRef.current) {
                    videoRef.current.currentTime = resumeSeekSeconds
                    setResumeSeekSeconds(null)
                  }
                }}
                onPlay={() => {
                  lastWatchTickRef.current = Date.now()
                  void reportWatchProgress(selectedMovie, 'watching')
                }}
                onPause={() => {
                  void reportWatchProgress(selectedMovie, 'paused')
                }}
                onEnded={() => {
                  void reportWatchProgress(selectedMovie, 'watched')
                }}
                className="w-full rounded-xl bg-black aspect-video"
              />
              <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {selectedMovie.overview}
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Cast: {selectedMovie.cast.join(', ')} • Genres: {selectedMovie.genres.join(', ')}
              </p>
              <div className="flex flex-wrap gap-2.5 pt-1">
                <GlassButton
                  variant="primary"
                  size="sm"
                  loading={creatingRoom}
                  onClick={() => void startWatchParty(selectedMovie)}
                  icon={<Play size={14} fill="currentColor" />}
                >
                  Start Watch Together Room
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  size="sm"
                  onClick={() => void toggleWatchlist(selectedMovie)}
                >
                  {watchlistIds.has(selectedMovie.id)
                    ? 'Remove from Watchlist'
                    : 'Add to Watchlist'}
                </GlassButton>
              </div>
            </div>
          </GlassCard>
        </div>
      )}
    </div>
  )
}
