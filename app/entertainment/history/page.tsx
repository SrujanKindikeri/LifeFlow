'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  History,
  Play,
  Star,
  Compass,
  Search,
  Trash2,
  CheckCircle2,
  Clock,
  RotateCcw,
  Tv,
  AlertTriangle,
} from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

type HistoryStatus = 'watching' | 'paused' | 'watched'
type FilterTab = 'all' | 'currently_watching' | 'watched'

interface HistoryEntry {
  _id: string
  movieId: string
  title: string
  genres: string[]
  releaseYear: number
  durationMinutes: number
  durationSeconds: number
  rating: number
  posterGradient: string
  posterUrl?: string
  streamUrl: string
  sourceType: 'catalog' | 'watch_together' | 'watchlist'
  roomId?: string
  status: HistoryStatus
  playbackPositionSeconds: number
  totalWatchDurationSeconds: number
  completionPercent: number
  startedAt: string
  lastWatchedAt: string
  completedAt?: string | null
}

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  if (s < 60) return `${s}s`
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function formatTimestamp(seconds: number): string {
  const s = Math.max(0, Math.round(seconds))
  const m = Math.floor(s / 60)
  const rem = s % 60
  return `${m}:${String(rem).padStart(2, '0')}`
}

function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Recently'
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  })
}

export default function EntertainmentHistoryPage() {
  const router = useRouter()
  const { success, error } = useToast()
  const [items, setItems] = useState<HistoryEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [filterTab, setFilterTab] = useState<FilterTab>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [clearingAll, setClearingAll] = useState(false)

  async function loadHistory() {
    setLoading(true)
    try {
      const res = await fetch('/api/entertainment/history', { cache: 'no-store' })
      if (res.ok) {
        const d = await res.json()
        setItems(d.items ?? [])
      }
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void loadHistory()
  }, [])

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return items.filter((item) => {
      if (filterTab === 'currently_watching' && item.status === 'watched') return false
      if (filterTab === 'watched' && item.status !== 'watched') return false
      if (q && !item.title.toLowerCase().includes(q)) return false
      return true
    })
  }, [items, filterTab, searchQuery])

  const continueWatching = useMemo(
    () => filteredItems.filter((i) => i.status === 'watching' || i.status === 'paused'),
    [filteredItems],
  )
  const recentlyWatched = useMemo(
    () => filteredItems.filter((i) => i.status === 'watched'),
    [filteredItems],
  )

  function handleContinueWatching(item: HistoryEntry) {
    if (item.sourceType === 'watch_together' && item.roomId) {
      router.push(`/entertainment/rooms/${item.roomId}`)
      return
    }
    if (item.movieId && !item.movieId.startsWith('local:') && !item.movieId.startsWith('room:')) {
      const pos = Math.max(0, Math.round(item.playbackPositionSeconds || 0))
      router.push(`/entertainment/discover?resumeMovie=${encodeURIComponent(item.movieId)}&t=${pos}`)
      return
    }
    void startRewatch(item)
  }

  async function startRewatch(item: HistoryEntry) {
    if (!item.streamUrl) {
      router.push('/entertainment/rooms')
      return
    }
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
      error(d.error || 'Could not start watch party')
    }
  }

  async function updateStatus(item: HistoryEntry, status: HistoryStatus) {
    setBusyId(item._id)
    try {
      const res = await fetch(
        `/api/entertainment/history/${encodeURIComponent(item.movieId)}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status }),
        },
      )
      if (res.ok) {
        const d = await res.json()
        setItems((prev) =>
          prev.map((p) => (p._id === item._id ? d.item : p)),
        )
        success(
          status === 'watched'
            ? `Marked "${item.title}" as Watched`
            : `Moved "${item.title}" to Continue Watching`,
        )
      } else {
        error('Could not update watch status')
      }
    } finally {
      setBusyId(null)
    }
  }

  async function removeEntry(item: HistoryEntry) {
    setBusyId(item._id)
    try {
      const res = await fetch(
        `/api/entertainment/history/${encodeURIComponent(item.movieId)}`,
        { method: 'DELETE' },
      )
      if (res.ok) {
        setItems((prev) => prev.filter((p) => p._id !== item._id))
        success(`Removed "${item.title}" from history`)
      } else {
        error('Could not remove history entry')
      }
    } finally {
      setBusyId(null)
    }
  }

  async function clearAllHistory() {
    setClearingAll(true)
    try {
      const res = await fetch('/api/entertainment/history?confirm=true', {
        method: 'DELETE',
      })
      if (res.ok) {
        setItems([])
        setConfirmClear(false)
        success('Watch history cleared')
      } else {
        error('Could not clear watch history')
      }
    } finally {
      setClearingAll(false)
    }
  }

  function renderCard(item: HistoryEntry) {
    const pct = Math.min(100, Math.max(0, Math.round(item.completionPercent ?? 0)))
    const statusLabel =
      item.status === 'watched'
        ? 'Watched'
        : item.status === 'paused'
          ? 'Paused / In Progress'
          : 'Currently Watching'

    return (
      <GlassCard key={item._id} padding="sm" className="flex flex-col sm:flex-row gap-4">
        <div
          className="w-full sm:w-36 h-28 sm:h-auto rounded-xl p-3 flex flex-col justify-between text-white shrink-0"
          style={{
            background: item.posterUrl
              ? `linear-gradient(180deg, rgba(0,0,0,0.35), rgba(0,0,0,0.75)), url(${item.posterUrl}) center/cover`
              : item.posterGradient,
          }}
        >
          <div className="flex items-center justify-between gap-1">
            <span className="px-2 py-0.5 rounded bg-black/45 text-[10px] font-semibold inline-flex items-center gap-1">
              <Star size={10} fill="currentColor" /> {item.rating.toFixed(1)}
            </span>
            {item.sourceType === 'watch_together' && (
              <span className="px-1.5 py-0.5 rounded bg-black/45 text-[9px] font-medium inline-flex items-center gap-1">
                <Tv size={9} /> Party
              </span>
            )}
          </div>
          <span className="text-[11px] font-medium">
            {item.releaseYear}
            {item.durationMinutes > 0 ? ` • ${item.durationMinutes}m` : ''}
          </span>
        </div>

        <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-base font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                  {item.title}
                </h3>
                <p className="text-xs mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                  {item.genres.length > 0 ? `${item.genres.join(' · ')} • ` : ''}
                  Last watched {formatDate(item.lastWatchedAt)}
                </p>
              </div>
              <span
                className="text-[10px] font-semibold px-2.5 py-0.5 rounded-full shrink-0"
                style={{
                  background:
                    item.status === 'watched' ? 'var(--success-dim)' : 'var(--accent-dim)',
                  color:
                    item.status === 'watched' ? 'var(--success-text)' : 'var(--accent-text)',
                }}
              >
                {statusLabel}
              </span>
            </div>

            {/* Progress bar */}
            <div className="space-y-1">
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                <span>
                  {pct}% complete
                  {item.playbackPositionSeconds > 0
                    ? ` (${formatTimestamp(item.playbackPositionSeconds)})`
                    : ''}
                </span>
                <span className="inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                  <Clock size={11} /> Watched {formatDuration(item.totalWatchDurationSeconds)}
                </span>
              </div>
              <div
                className="w-full h-1.5 rounded-full overflow-hidden"
                style={{ background: 'var(--glass-subtle-bg)' }}
              >
                <div
                  className="h-full rounded-full transition-all"
                  style={{
                    width: `${pct}%`,
                    background: item.status === 'watched' ? 'var(--success)' : 'var(--accent)',
                  }}
                />
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {item.status !== 'watched' ? (
              <GlassButton
                variant="primary"
                size="xs"
                onClick={() => handleContinueWatching(item)}
                icon={<Play size={12} fill="currentColor" />}
              >
                Continue Watching
              </GlassButton>
            ) : (
              <GlassButton
                variant="secondary"
                size="xs"
                onClick={() => void startRewatch(item)}
                icon={<RotateCcw size={12} />}
              >
                Watch Again Together
              </GlassButton>
            )}

            <GlassButton
              variant="secondary"
              size="xs"
              disabled={busyId === item._id}
              onClick={() =>
                void updateStatus(item, item.status === 'watched' ? 'watching' : 'watched')
              }
              icon={<CheckCircle2 size={12} />}
            >
              {item.status === 'watched' ? 'Mark Watching' : 'Mark Watched'}
            </GlassButton>

            <GlassButton
              variant="ghost"
              size="xs"
              disabled={busyId === item._id}
              onClick={() => void removeEntry(item)}
              icon={<Trash2 size={12} />}
              aria-label={`Remove ${item.title} from history`}
            >
              Remove
            </GlassButton>
          </div>
        </div>
      </GlassCard>
    )
  }

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold" style={{ color: 'var(--text-primary)' }}>
            Watch History
          </h1>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            Automatically synced playback progress across your devices.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {items.length > 0 && !confirmClear && (
            <GlassButton
              variant="secondary"
              size="sm"
              onClick={() => setConfirmClear(true)}
              icon={<Trash2 size={14} />}
            >
              Clear History
            </GlassButton>
          )}
          <Link href="/entertainment/discover">
            <GlassButton variant="primary" size="sm" icon={<Compass size={14} />}>
              Discover Movies
            </GlassButton>
          </Link>
        </div>
      </div>

      {confirmClear && (
        <GlassCard
          padding="sm"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2 text-sm" style={{ color: 'var(--text-primary)' }}>
            <AlertTriangle size={16} style={{ color: 'var(--warning-text)' }} />
            <span>Are you sure you want to permanently clear all watch history?</span>
          </div>
          <div className="flex items-center gap-2">
            <GlassButton
              variant="secondary"
              size="xs"
              onClick={() => setConfirmClear(false)}
              disabled={clearingAll}
            >
              Cancel
            </GlassButton>
            <GlassButton
              variant="primary"
              size="xs"
              loading={clearingAll}
              onClick={() => void clearAllHistory()}
            >
              Confirm Clear All
            </GlassButton>
          </div>
        </GlassCard>
      )}

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'currently_watching', label: 'Currently Watching' },
              { id: 'watched', label: 'Watched' },
            ] as const
          ).map((tab) => {
            const active = filterTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterTab(tab.id)}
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

        <div className="relative w-full sm:w-72">
          <Search
            size={14}
            className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--text-muted)' }}
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by movie title…"
            className="glass-input w-full rounded-xl text-sm pl-9 pr-3 py-2"
          />
        </div>
      </div>

      {loading ? (
        <div className="h-44 rounded-2xl glass animate-pulse" />
      ) : filteredItems.length === 0 ? (
        <GlassCard className="text-center py-10 space-y-3">
          <History size={28} className="mx-auto" style={{ color: 'var(--text-muted)' }} />
          <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
            {items.length === 0 ? 'No watch history yet' : 'No matching movies found'}
          </p>
          <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
            {items.length === 0
              ? 'Play a movie in Discover or Watch Together, or mark a title Watching/Watched in your Watchlist.'
              : 'Try adjusting your filter or search query.'}
          </p>
        </GlassCard>
      ) : (
        <div className="space-y-8">
          {continueWatching.length > 0 && (
            <section className="space-y-3">
              <h2
                className="text-base font-bold flex items-center gap-2"
                style={{ color: 'var(--text-primary)' }}
              >
                <Play size={15} style={{ color: 'var(--accent)' }} />
                <span>Continue Watching ({continueWatching.length})</span>
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {continueWatching.map(renderCard)}
              </div>
            </section>
          )}

          {recentlyWatched.length > 0 && (
            <section className="space-y-3">
              <h2
                className="text-base font-bold flex items-center gap-2"
                style={{ color: 'var(--text-primary)' }}
              >
                <CheckCircle2 size={15} style={{ color: 'var(--success)' }} />
                <span>Recently Watched ({recentlyWatched.length})</span>
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {recentlyWatched.map(renderCard)}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  )
}
