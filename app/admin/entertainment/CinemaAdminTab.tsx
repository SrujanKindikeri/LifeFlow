'use client'

import React, { useCallback, useEffect, useState } from 'react'
import { Film, Newspaper, RefreshCw, ShieldAlert, Star, Trash2, Activity, Plus } from 'lucide-react'
import { AdminCard, EmptyState, LoadingSpinner } from '@/components/admin/AdminCard'

interface AdminCinemaMovie {
  _id: string
  title: string
  language: string
  releaseDate: string
  releaseStatus: 'upcoming' | 'in_theaters' | 'ott' | 'released'
  director: string
  featured: boolean
  enabled: boolean
  communityRatingAvg: number
  communityRatingCount: number
  sourceAttribution: string
}

interface AdminCinemaReview {
  _id: string
  movieTitle: string
  userName: string
  rating: number
  title: string
  body: string
  hasSpoilers: boolean
  reportCount: number
  moderationStatus: 'visible' | 'flagged' | 'hidden'
  createdAt: string
}

interface AdminCinemaNews {
  _id: string
  title: string
  sourceName: string
  category: string
  publishedAt: string
  moderationStatus: 'approved' | 'hidden'
  featured: boolean
  url: string
}

interface DataSourceStatusItem {
  _id: string
  providerKey: string
  name: string
  status: 'healthy' | 'degraded' | 'unconfigured' | 'error'
  lastRunAt: string | null
  lastSuccessAt: string | null
  lastError: string | null
  recordsSynced: number
  totalRecords: number
}

export function CinemaAdminTab({ canWrite }: { canWrite: boolean }) {
  const [subTab, setSubTab] = useState<'movies' | 'reviews' | 'news' | 'sources'>('movies')
  const [loading, setLoading] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const [movies, setMovies] = useState<AdminCinemaMovie[]>([])
  const [reviews, setReviews] = useState<AdminCinemaReview[]>([])
  const [news, setNews] = useState<AdminCinemaNews[]>([])
  const [sources, setSources] = useState<DataSourceStatusItem[]>([])

  // Add movie quick form
  const [newTitle, setNewTitle] = useState('')
  const [newLang, setNewLang] = useState('Telugu')
  const [newReleaseDate, setNewReleaseDate] = useState('')
  const [newStatus, setNewStatus] = useState<'upcoming' | 'in_theaters' | 'ott' | 'released'>('upcoming')
  const [newDirector, setNewDirector] = useState('')

  const loadSubTab = useCallback(async () => {
    setLoading(true)
    setErr(null)
    try {
      if (subTab === 'movies') {
        const res = await fetch('/api/admin/entertainment/cinema/movies')
        const j = await res.json()
        if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to load movies')
        setMovies(j.data?.items ?? j.items ?? [])
      } else if (subTab === 'reviews') {
        const res = await fetch('/api/admin/entertainment/cinema/reviews')
        const j = await res.json()
        if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to load reviews')
        setReviews(j.data?.items ?? j.items ?? [])
      } else if (subTab === 'news') {
        const res = await fetch('/api/admin/entertainment/cinema/news')
        const j = await res.json()
        if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to load news')
        setNews(j.data?.items ?? j.items ?? [])
      } else {
        const res = await fetch('/api/admin/entertainment/cinema/sources')
        const j = await res.json()
        if (!res.ok) throw new Error(j?.error?.message ?? 'Failed to load data sources')
        setSources(j.data?.sources ?? j.sources ?? [])
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to load')
    } finally {
      setLoading(false)
    }
  }, [subTab])

  useEffect(() => {
    void loadSubTab()
  }, [loadSubTab])

  async function handleAddMovie(e: React.FormEvent) {
    e.preventDefault()
    setMsg(null)
    setErr(null)
    try {
      const res = await fetch('/api/admin/entertainment/cinema/movies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: newTitle,
          language: newLang,
          releaseDate: newReleaseDate,
          releaseStatus: newStatus,
          director: newDirector || 'TBA',
        }),
      })
      const j = await res.json()
      if (!res.ok) throw new Error(j?.error?.message ?? 'Could not add movie')
      setNewTitle('')
      setNewReleaseDate('')
      setNewDirector('')
      setMsg('Movie added to Cinema Hub.')
      await loadSubTab()
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Failed to add movie')
    }
  }

  async function patchMovie(id: string, payload: Record<string, unknown>) {
    const res = await fetch('/api/admin/entertainment/cinema/movies', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...payload }),
    })
    if (res.ok) await loadSubTab()
  }

  async function deleteMovie(id: string) {
    const res = await fetch(`/api/admin/entertainment/cinema/movies?id=${id}`, { method: 'DELETE' })
    if (res.ok) await loadSubTab()
  }

  async function moderateReview(id: string, moderationStatus: 'visible' | 'hidden') {
    const res = await fetch('/api/admin/entertainment/cinema/reviews', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, moderationStatus }),
    })
    if (res.ok) await loadSubTab()
  }

  async function deleteReview(id: string) {
    const res = await fetch(`/api/admin/entertainment/cinema/reviews?id=${id}`, { method: 'DELETE' })
    if (res.ok) await loadSubTab()
  }

  async function moderateNews(id: string, payload: Record<string, unknown>) {
    const res = await fetch('/api/admin/entertainment/cinema/news', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...payload }),
    })
    if (res.ok) await loadSubTab()
  }

  async function triggerSync() {
    setSyncing(true)
    setMsg(null)
    setErr(null)
    try {
      const res = await fetch('/api/admin/entertainment/cinema/sources', { method: 'POST' })
      const j = await res.json()
      if (!res.ok) throw new Error(j?.error?.message ?? 'Sync failed')
      setSources(j.data?.sources ?? j.sources ?? [])
      setMsg('Cinema metadata, news feeds, and release reminders synced.')
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Sync failed')
    } finally {
      setSyncing(false)
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'movies' as const, label: 'Movies & Releases', icon: Film },
            { id: 'reviews' as const, label: 'Reviews & Moderation', icon: ShieldAlert },
            { id: 'news' as const, label: 'Industry News', icon: Newspaper },
            { id: 'sources' as const, label: 'Data Sources Health', icon: Activity },
          ].map((t) => {
            const Icon = t.icon
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer"
                style={{
                  background: subTab === t.id ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
                  color: subTab === t.id ? 'var(--accent-text)' : 'var(--text-secondary)',
                  border: '1px solid var(--border)',
                }}
              >
                <Icon size={13} /> {t.label}
              </button>
            )
          })}
        </div>

        {canWrite && (
          <button
            type="button"
            disabled={syncing}
            onClick={() => void triggerSync()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer bg-indigo-600 text-white hover:bg-indigo-500 disabled:opacity-60"
          >
            <RefreshCw size={12} className={syncing ? 'animate-spin' : ''} />
            {syncing ? 'Syncing...' : 'Sync TMDB & News'}
          </button>
        )}
      </div>

      {msg && <div className="text-xs font-semibold text-emerald-500">{msg}</div>}
      {err && <div className="text-xs font-semibold text-rose-500">{err}</div>}

      {loading ? (
        <LoadingSpinner />
      ) : subTab === 'movies' ? (
        <div className="space-y-4">
          {canWrite && (
            <AdminCard>
              <form onSubmit={(e) => void handleAddMovie(e)} className="flex flex-wrap items-end gap-2">
                <input
                  type="text"
                  required
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Movie title"
                  className="px-3 py-1.5 rounded-lg text-xs border border-black/10 dark:border-white/15 bg-transparent flex-1 min-w-[160px]"
                />
                <select
                  value={newLang}
                  onChange={(e) => setNewLang(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg text-xs border border-black/10 dark:border-white/15 bg-transparent"
                >
                  {['Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International'].map((l) => (
                    <option key={l} value={l} className="text-slate-900">{l}</option>
                  ))}
                </select>
                <input
                  type="date"
                  value={newReleaseDate}
                  onChange={(e) => setNewReleaseDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg text-xs border border-black/10 dark:border-white/15 bg-transparent"
                />
                <select
                  value={newStatus}
                  onChange={(e) => setNewStatus(e.target.value as 'upcoming' | 'in_theaters' | 'ott' | 'released')}
                  className="px-2.5 py-1.5 rounded-lg text-xs border border-black/10 dark:border-white/15 bg-transparent"
                >
                  <option value="upcoming" className="text-slate-900">Upcoming</option>
                  <option value="in_theaters" className="text-slate-900">In Theatres</option>
                  <option value="ott" className="text-slate-900">OTT</option>
                  <option value="released" className="text-slate-900">Released</option>
                </select>
                <input
                  type="text"
                  value={newDirector}
                  onChange={(e) => setNewDirector(e.target.value)}
                  placeholder="Director"
                  className="px-3 py-1.5 rounded-lg text-xs border border-black/10 dark:border-white/15 bg-transparent w-36"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-semibold cursor-pointer"
                >
                  <Plus size={12} /> Add Movie
                </button>
              </form>
            </AdminCard>
          )}

          <AdminCard>
            {movies.length === 0 ? (
              <EmptyState message="No cinema movies yet. Sync TMDB or add a movie above." />
            ) : (
              <div className="space-y-2">
                {movies.map((m) => (
                  <div
                    key={m._id}
                    className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-xl border border-black/5 dark:border-white/10"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                        {m.title} ({m.language})
                      </p>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {m.releaseDate || 'TBA'} · {m.releaseStatus} · {m.sourceAttribution} ·{' '}
                        {m.communityRatingCount} reviews
                      </p>
                    </div>
                    {canWrite && (
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void patchMovie(m._id, { featured: !m.featured })}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer inline-flex items-center gap-1 ${
                            m.featured ? 'bg-amber-500/20 text-amber-500' : 'bg-slate-500/15 text-slate-400'
                          }`}
                        >
                          <Star size={11} /> {m.featured ? 'Featured' : 'Feature'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void patchMovie(m._id, { enabled: !m.enabled })}
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold cursor-pointer ${
                            m.enabled ? 'bg-emerald-500/20 text-emerald-500' : 'bg-rose-500/20 text-rose-500'
                          }`}
                        >
                          {m.enabled ? 'Enabled' : 'Disabled'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteMovie(m._id)}
                          className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                          aria-label="Delete movie"
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </AdminCard>
        </div>
      ) : subTab === 'reviews' ? (
        <AdminCard>
          {reviews.length === 0 ? (
            <EmptyState message="No reviews yet. User reviews and reports will appear here." />
          ) : (
            <div className="space-y-2.5">
              {reviews.map((r) => (
                <div
                  key={r._id}
                  className="p-3 rounded-xl border border-black/5 dark:border-white/10 flex flex-wrap items-start justify-between gap-2"
                >
                  <div className="space-y-0.5 max-w-2xl">
                    <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                      {r.movieTitle} — {r.rating}/10 · {r.title}
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      by {r.userName} · Status: <strong>{r.moderationStatus}</strong> · Reports: {r.reportCount}
                    </p>
                    <p className="text-xs line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                      {r.body}
                    </p>
                  </div>
                  {canWrite && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void moderateReview(r._id, r.moderationStatus === 'hidden' ? 'visible' : 'hidden')
                        }
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 text-amber-500 cursor-pointer"
                      >
                        {r.moderationStatus === 'hidden' ? 'Restore' : 'Hide'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteReview(r._id)}
                        className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      ) : subTab === 'news' ? (
        <AdminCard>
          {news.length === 0 ? (
            <EmptyState message="No news articles yet. Sync RSS news feeds to populate articles." />
          ) : (
            <div className="space-y-2">
              {news.map((n) => (
                <div
                  key={n._id}
                  className="p-2.5 rounded-xl border border-black/5 dark:border-white/10 flex flex-wrap items-center justify-between gap-2"
                >
                  <div className="min-w-0 max-w-2xl">
                    <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                      {n.title}
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {n.sourceName} · {n.category} · {new Date(n.publishedAt).toLocaleDateString()} · {n.moderationStatus}
                    </p>
                  </div>
                  {canWrite && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void moderateNews(n._id, {
                            moderationStatus: n.moderationStatus === 'approved' ? 'hidden' : 'approved',
                          })
                        }
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-slate-500/15 cursor-pointer"
                      >
                        {n.moderationStatus === 'approved' ? 'Hide' : 'Approve'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void moderateNews(n._id, { featured: !n.featured })}
                        className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-amber-500/15 text-amber-500 cursor-pointer"
                      >
                        {n.featured ? 'Unfeature' : 'Feature'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      ) : (
        <AdminCard>
          {sources.length === 0 ? (
            <EmptyState message="No sync runs recorded yet. Click Sync TMDB & News to initialize data-source health." />
          ) : (
            <div className="space-y-2.5">
              {sources.map((s) => (
                <div
                  key={s._id}
                  className="p-3 rounded-xl border border-black/5 dark:border-white/10 flex flex-wrap items-center justify-between gap-2"
                >
                  <div>
                    <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                      {s.name} ({s.providerKey})
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Records: {s.totalRecords} (last synced {s.recordsSynced}) · Last run:{' '}
                      {s.lastRunAt ? new Date(s.lastRunAt).toLocaleString() : 'Never'}
                    </p>
                    {s.lastError && <p className="text-[11px] text-rose-500 mt-0.5">{s.lastError}</p>}
                  </div>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                      s.status === 'healthy'
                        ? 'bg-emerald-500/20 text-emerald-500'
                        : s.status === 'unconfigured'
                          ? 'bg-amber-500/20 text-amber-500'
                          : 'bg-rose-500/20 text-rose-500'
                    }`}
                  >
                    {s.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </AdminCard>
      )}
    </div>
  )
}
