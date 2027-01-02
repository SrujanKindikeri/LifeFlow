'use client'

import { useCallback, useEffect, useState } from 'react'
import { ExternalLink, Newspaper, Search } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import type { CinemaNewsView } from '@/lib/entertainment/cinema-format'

const CATEGORIES = [
  { id: 'all', label: 'All Updates' },
  { id: 'announcements', label: 'Announcements' },
  { id: 'casting', label: 'Casting & Production' },
  { id: 'celebrities', label: 'Actors & Directors' },
  { id: 'release_dates', label: 'Release Dates' },
  { id: 'ott', label: 'OTT' },
  { id: 'box_office', label: 'Box Office' },
  { id: 'awards', label: 'Awards & Festivals' },
]

export default function IndustryUpdatesPage() {
  const [articles, setArticles] = useState<CinemaNewsView[]>([])
  const [category, setCategory] = useState('all')
  const [q, setQ] = useState('')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (category !== 'all') params.set('category', category)
      if (q.trim()) params.set('q', q.trim())
      const res = await fetch(`/api/entertainment/cinema/news?${params.toString()}`, {
        cache: 'no-store',
      })
      if (res.ok) {
        const d = await res.json()
        setArticles(d.items ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [category, q])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <Newspaper size={22} style={{ color: 'var(--accent)' }} /> Industry Updates
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Verified film announcements, casting, OTT news, box-office reports, and festivals.
          </p>
        </div>
        <div className="relative w-full sm:w-72">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input
            type="text"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search news or source..."
            className="w-full rounded-xl border border-black/10 dark:border-white/15 bg-transparent pl-9 pr-3 py-2 text-xs"
            style={{ color: 'var(--text-primary)' }}
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {CATEGORIES.map((c) => (
          <button
            key={c.id}
            type="button"
            onClick={() => setCategory(c.id)}
            className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer transition ${
              category === c.id ? 'bg-indigo-600 text-white' : 'glass-subtle hover:opacity-80'
            }`}
            style={category === c.id ? undefined : { color: 'var(--text-secondary)' }}
          >
            {c.label}
          </button>
        ))}
      </div>

      {loading ? (
        <GlassCard padding="lg">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Loading industry news...
          </p>
        </GlassCard>
      ) : articles.length === 0 ? (
        <GlassCard padding="lg">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No industry articles available yet. Run a feed refresh from Admin Command Center.
          </p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {articles.map((art) => (
            <GlassCard key={art._id} padding="md" className="flex flex-col justify-between gap-3">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-400 font-semibold">
                    {art.sourceName}
                  </span>
                  <span style={{ color: 'var(--text-muted)' }}>
                    {new Date(art.publishedAt).toLocaleDateString()}
                  </span>
                </div>
                <h2 className="text-sm font-bold leading-snug" style={{ color: 'var(--text-primary)' }}>
                  {art.title}
                </h2>
                {art.summary && (
                  <p className="text-xs line-clamp-3" style={{ color: 'var(--text-secondary)' }}>
                    {art.summary}
                  </p>
                )}
              </div>
              <a
                href={art.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-semibold"
                style={{ color: 'var(--accent)' }}
              >
                Read original article <ExternalLink size={12} />
              </a>
            </GlassCard>
          ))}
        </div>
      )}
    </div>
  )
}
