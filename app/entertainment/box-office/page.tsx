'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { TrendingUp } from 'lucide-react'
import { GlassCard } from '@/components/ui/GlassCard'
import {
  formatBoxOfficeAmount,
  type CinemaMovieView,
} from '@/lib/entertainment/cinema-format'

interface BoxOfficeRecordView {
  _id: string
  movieSlug: string
  movieTitle: string
  industry: string
  language: string
  amount: number
  currency: string
  territory: 'domestic' | 'worldwide' | 'overseas'
  period: 'today' | 'opening_day' | 'first_week' | 'weekend' | 'total'
  budget: number | null
  reportingDate: string
  sourceName: string
  verificationStatus: 'verified' | 'estimate'
}

interface LanguagePerf {
  language: string
  currency: string
  domesticTotal: number
  worldwideTotal: number
  recordCount: number
}

const LANGUAGES = ['All', 'Telugu', 'Tamil', 'Hindi', 'Malayalam', 'Kannada', 'Hollywood', 'International']

export default function BoxOfficePage() {
  const [items, setItems] = useState<CinemaMovieView[]>([])
  const [records, setRecords] = useState<BoxOfficeRecordView[]>([])
  const [languagePerf, setLanguagePerf] = useState<LanguagePerf[]>([])
  const [openingDayTop, setOpeningDayTop] = useState<BoxOfficeRecordView[]>([])
  const [todayUpdates, setTodayUpdates] = useState<BoxOfficeRecordView[]>([])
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
        setRecords(d.records ?? [])
        setLanguagePerf(d.dashboard?.languagePerformance ?? [])
        setOpeningDayTop(d.dashboard?.openingDayTop ?? [])
        setTodayUpdates(d.dashboard?.todayUpdates ?? [])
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
          Sourced domestic &amp; worldwide collections (reported separately), opening-day, first-week, and budgets.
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
      ) : (
        <div className="space-y-6">
          {(todayUpdates.length > 0 || openingDayTop.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <GlassCard padding="md" className="space-y-2.5">
                <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  Today&apos;s Collection Updates
                </h2>
                {todayUpdates.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    No today updates recorded.
                  </p>
                ) : (
                  todayUpdates.slice(0, 5).map((r) => (
                    <div key={r._id} className="glass-subtle rounded-xl p-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-bold">{r.movieTitle}</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {r.territory} · {r.sourceName} · {r.reportingDate}
                        </p>
                      </div>
                      <span className="font-bold text-emerald-500">
                        {formatBoxOfficeAmount(r.amount, r.currency)}
                      </span>
                    </div>
                  ))
                )}
              </GlassCard>

              <GlassCard padding="md" className="space-y-2.5">
                <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                  Top Opening-Day Collections
                </h2>
                {openingDayTop.length === 0 ? (
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    No opening-day records yet.
                  </p>
                ) : (
                  openingDayTop.slice(0, 5).map((r) => (
                    <div key={r._id} className="glass-subtle rounded-xl p-2.5 flex items-center justify-between text-xs">
                      <div>
                        <p className="font-bold">{r.movieTitle} ({r.language})</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {r.territory} · {r.verificationStatus} · {r.sourceName}
                        </p>
                      </div>
                      <span className="font-bold text-indigo-400">
                        {formatBoxOfficeAmount(r.amount, r.currency)}
                      </span>
                    </div>
                  ))
                )}
              </GlassCard>
            </div>
          )}

          {languagePerf.length > 0 && (
            <GlassCard padding="md" className="space-y-3">
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                Language-wise Performance (Domestic vs Worldwide Kept Separate)
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {languagePerf.map((lp) => (
                  <div key={`${lp.language}-${lp.currency}`} className="glass-subtle rounded-xl p-3 text-xs space-y-1">
                    <p className="font-bold" style={{ color: 'var(--text-primary)' }}>
                      {lp.language} ({lp.recordCount} records)
                    </p>
                    <p style={{ color: 'var(--text-secondary)' }}>
                      Domestic: <strong>{formatBoxOfficeAmount(lp.domesticTotal, lp.currency)}</strong>
                    </p>
                    <p style={{ color: 'var(--text-secondary)' }}>
                      Worldwide: <strong>{formatBoxOfficeAmount(lp.worldwideTotal, lp.currency)}</strong>
                    </p>
                  </div>
                ))}
              </div>
            </GlassCard>
          )}

          {records.length > 0 && (
            <GlassCard padding="md" className="space-y-3">
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                Verified &amp; Estimated Collection Records
              </h2>
              <div className="space-y-2">
                {records.map((r) => (
                  <Link
                    key={r._id}
                    href={`/entertainment/movies/${encodeURIComponent(r.movieSlug)}`}
                    className="block glass-subtle rounded-xl p-3 hover:opacity-90"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <p className="font-bold" style={{ color: 'var(--text-primary)' }}>
                          {r.movieTitle} ({r.language})
                        </p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {r.territory} · {r.period.replace(/_/g, ' ')} · Source: {r.sourceName} · {r.reportingDate}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="font-bold text-emerald-500">
                          {formatBoxOfficeAmount(r.amount, r.currency)}
                        </p>
                        <span className="text-[10px] uppercase font-semibold" style={{ color: 'var(--text-muted)' }}>
                          {r.verificationStatus}
                        </span>
                      </div>
                    </div>
                  </Link>
                ))}
              </div>
            </GlassCard>
          )}

          {items.length === 0 && records.length === 0 ? (
            <GlassCard padding="lg">
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                No sourced box office collections available for {language} yet.
              </p>
            </GlassCard>
          ) : (
            items.length > 0 && (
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
                            {bo?.isEstimate ? 'Estimate' : 'Verified'}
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
            )
          )}
        </div>
      )}
    </div>
  )
}
