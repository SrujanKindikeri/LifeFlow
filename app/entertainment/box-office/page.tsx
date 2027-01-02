'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { TrendingUp } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import {
  formatBoxOfficeAmount,
  type CinemaMovieView,
} from '@/lib/entertainment/cinema-format'

const LANGUAGES = ['All', 'Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International']

export default function BoxOfficePage() {
  const [items, setItems] = useState<CinemaMovieView[]>([])
  const [language, setLanguage] = useState('All')
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (language !== 'All') params.set('language', language)
      const res = await fetch(`/api/entertainment/cinema/box-office?${params.toString()}`, {
        cache: 'no-store',
      })
      if (res.ok) {
        const d = await res.json()
        setItems(d.items ?? [])
      }
    } finally {
      setLoading(false)
    }
  }, [language])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-24">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
          <TrendingUp size={22} style={{ color: 'var(--accent)' }} /> Box Office
        </h1>
        <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
          Sourced domestic, worldwide, opening-day collections and reported budgets with attribution.
        </p>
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
            Loading box office reports...
          </p>
        </GlassCard>
      ) : items.length === 0 ? (
        <GlassCard padding="lg">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            No sourced box office collections available for {language} yet.
          </p>
        </GlassCard>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((m) => {
            const bo = m.boxOffice
            return (
              <Link
                key={m._id}
                href={`/entertainment/movies/${encodeURIComponent(m.slug)}`}
                className="block"
              >
                <GlassCard padding="md" className="space-y-3 hover:opacity-95">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
                        {m.title}
                      </h2>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {m.language} · {m.releaseDate || 'TBA'}
                      </p>
                    </div>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                        bo?.isEstimate
                          ? 'bg-amber-500/20 text-amber-500'
                          : 'bg-emerald-500/20 text-emerald-500'
                      }`}
                    >
                      {bo?.isEstimate ? 'Estimate' : 'Reported'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="glass-subtle rounded-xl p-2.5">
                      <p className="text-[10px] uppercase" style={{ color: 'var(--text-muted)' }}>
                        Worldwide
                      </p>
                      <p className="font-bold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                        {formatBoxOfficeAmount(bo?.worldwideCollection, bo?.currency)}
                      </p>
                    </div>
                    <div className="glass-subtle rounded-xl p-2.5">
                      <p className="text-[10px] uppercase" style={{ color: 'var(--text-muted)' }}>
                        Domestic
                      </p>
                      <p className="font-bold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                        {formatBoxOfficeAmount(bo?.domesticCollection, bo?.currency)}
                      </p>
                    </div>
                    <div className="glass-subtle rounded-xl p-2.5">
                      <p className="text-[10px] uppercase" style={{ color: 'var(--text-muted)' }}>
                        Opening Day
                      </p>
                      <p className="font-bold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                        {formatBoxOfficeAmount(bo?.openingDayCollection, bo?.currency)}
                      </p>
                    </div>
                    <div className="glass-subtle rounded-xl p-2.5">
                      <p className="text-[10px] uppercase" style={{ color: 'var(--text-muted)' }}>
                        Reported Budget
                      </p>
                      <p className="font-bold mt-0.5" style={{ color: 'var(--text-primary)' }}>
                        {formatBoxOfficeAmount(bo?.budget, bo?.currency)}
                      </p>
                    </div>
                  </div>

                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Source: {bo?.sourceName || m.sourceAttribution || 'TMDB'}
                    {bo?.reportedAt ? ` · Reported ${new Date(bo.reportedAt).toLocaleDateString()}` : ''}
                  </p>
                </GlassCard>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
