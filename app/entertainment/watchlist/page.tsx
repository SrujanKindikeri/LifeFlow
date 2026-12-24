'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { Bookmark, Heart, Play, Trash2, Star, Compass } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

interface WatchlistItem {
  _id: string
  movieId: string
  title: string
  genres: string[]
  releaseYear: number
  durationMinutes: number
  rating: number
  posterGradient: string
  streamUrl: string
  status: 'want_to_watch' | 'watching' | 'watched'
  isFavorite: boolean
}

export default function EntertainmentWatchlistPage() {
  const router = useRouter()
  const { success, error } = useToast()
  const [items, setItems] = useState<WatchlistItem[]>([])
  const [filter, setFilter] = useState<
    'all' | 'want_to_watch' | 'watching' | 'watched' | 'favorites'
  >('all')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    void loadWatchlist()
  }, [])

  async function loadWatchlist() {
    setLoading(true)
    try {
      const res = await fetch('/api/entertainment/watchlist', { cache: 'no-store' })
      if (res.ok) {
        const d = await res.json()
        setItems(d.items ?? [])
      }
    } finally {
      setLoading(false)
    }
  }

  async function updateItem(movieId: string, patch: Partial<WatchlistItem>) {
    const res = await fetch(`/api/entertainment/watchlist/${encodeURIComponent(movieId)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    if (res.ok) {
      const d = await res.json()
      setItems((prev) => prev.map((i) => (i.movieId === movieId ? d.item : i)))
      success('Watchlist updated')
    } else {
      error('Could not update item')
    }
  }

  async function removeItem(movieId: string) {
    const res = await fetch(`/api/entertainment/watchlist/${encodeURIComponent(movieId)}`, {
      method: 'DELETE',
    })
    if (res.ok) {
      setItems((prev) => prev.filter((i) => i.movieId !== movieId))
      success('Removed from Watchlist')
    }
  }

  async function startParty(item: WatchlistItem) {
    const res = await fetch('/api/entertainment/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `${item.title} Watch Party`,
        movieId: item.movieId,
        movieTitle: item.title,
        streamUrl: item.streamUrl,
        posterGradient: item.posterGradient,
        privacy: 'friends',
      }),
    })
    const d = await res.json()
    if (res.ok && d.room?._id) {
      router.push(`/entertainment/rooms/${d.room._id}`)
    } else {
      error(d.error || 'Could not start Watch Together room')
    }
  }

  const filtered = items.filter((item) => {
    if (filter === 'favorites') return item.isFavorite
    if (filter === 'all') return true
    return item.status === filter
  })

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold" style={{ color: 'var(--text-primary)' }}>
            My Watchlist
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Track movies you want to watch, are currently watching, or have finished.
          </p>
        </div>
        <Link href="/entertainment/discover">
          <GlassButton variant="primary" size="sm" icon={<Compass size={14} />}>
            Discover More
          </GlassButton>
        </Link>
      </div>

      {/* Filter tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { key: 'all', label: `All (${items.length})` },
          { key: 'want_to_watch', label: 'Want to Watch' },
          { key: 'watching', label: 'Watching' },
          { key: 'watched', label: 'Watched' },
          { key: 'favorites', label: 'Favorites' },
        ].map((tab) => {
          const active = filter === tab.key
          return (
            <button
              key={tab.key}
              type="button"
              onClick={() => setFilter(tab.key as typeof filter)}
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
              {tab.label}
            </button>
          )
        })}
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-32 rounded-2xl glass animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <GlassCard className="text-center py-10 space-y-3">
          <Bookmark size={28} className="mx-auto" style={{ color: 'var(--text-muted)' }} />
          <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            Your watchlist is empty in this view
          </p>
          <Link href="/entertainment/discover">
            <GlassButton variant="primary" size="sm">
              Browse Movies
            </GlassButton>
          </Link>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => (
            <GlassCard key={item._id} padding="sm" className="flex flex-col sm:flex-row gap-4">
              <div
                className="w-full sm:w-32 h-24 sm:h-auto rounded-xl p-3 flex flex-col justify-between text-white shrink-0"
                style={{ background: item.posterGradient }}
              >
                <span className="px-2 py-0.5 rounded bg-black/45 text-[10px] font-semibold inline-flex items-center gap-1 self-start">
                  <Star size={10} fill="currentColor" className="text-amber-300" /> {item.rating}
                </span>
                <span className="text-[11px] font-medium">
                  {item.releaseYear} • {item.durationMinutes}m
                </span>
              </div>

              <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-base font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                      {item.title}
                    </h3>
                    <p className="text-xs truncate" style={{ color: 'var(--text-muted)' }}>
                      {item.genres.join(' · ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        void updateItem(item.movieId, { isFavorite: !item.isFavorite })
                      }
                      className="p-1.5 rounded-lg nav-hover cursor-pointer"
                      aria-label="Toggle favorite"
                    >
                      <Heart
                        size={15}
                        className={item.isFavorite ? 'text-red-500 fill-red-500' : ''}
                        style={!item.isFavorite ? { color: 'var(--text-muted)' } : undefined}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => void removeItem(item.movieId)}
                      className="p-1.5 rounded-lg nav-hover-danger cursor-pointer"
                      style={{ color: 'var(--text-muted)' }}
                      aria-label="Remove from watchlist"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={item.status}
                    onChange={(e) =>
                      void updateItem(item.movieId, {
                        status: e.target.value as WatchlistItem['status'],
                      })
                    }
                    className="glass-input px-2.5 py-1.5 rounded-lg text-xs"
                  >
                    <option value="want_to_watch">Want to Watch</option>
                    <option value="watching">Watching</option>
                    <option value="watched">Watched</option>
                  </select>

                  <GlassButton
                    variant="primary"
                    size="xs"
                    className="ml-auto"
                    onClick={() => void startParty(item)}
                    icon={<Play size={12} fill="currentColor" />}
                  >
                    Watch Party
                  </GlassButton>
                </div>
              </div>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  )
}
