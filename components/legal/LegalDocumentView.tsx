'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  FileText,
  Film,
  Gamepad2,
  LayoutDashboard,
  List,
  Printer,
  Search,
  X,
} from 'lucide-react'
import {
  getAllLegalDocuments,
  getLegalDocument,
  LEGAL_VERSION_HISTORY,
  type LegalDocKey,
} from '@/lib/legal/documents'

const ECOSYSTEM_EXPERIENCES = [
  {
    name: 'LifeFlow Personal',
    description: 'Notes, tasks, habits, finance, academic & vault',
    icon: LayoutDashboard,
  },
  {
    name: 'LifeFlow Entertainment',
    description: 'Watchlists, Watch Together & Music rooms',
    icon: Film,
  },
  {
    name: 'PlayFlow',
    description: 'Multiplayer games, rooms, stats & leaderboards',
    icon: Gamepad2,
  },
] as const

export function LegalDocumentView({ docKey }: { docKey: LegalDocKey }) {
  const doc = getLegalDocument(docKey)
  const allDocs = getAllLegalDocuments()
  const history = LEGAL_VERSION_HISTORY.filter((h) => h.docKey === docKey)
  const [searchQuery, setSearchQuery] = useState('')

  const normalizedQuery = searchQuery.trim().toLowerCase()

  const filteredSections = useMemo(() => {
    if (!normalizedQuery) return doc.sections
    return doc.sections.filter((section) => {
      const haystack = [
        section.heading,
        ...section.paragraphs,
        ...(section.bullets ?? []),
      ]
        .join(' ')
        .toLowerCase()
      return haystack.includes(normalizedQuery)
    })
  }, [doc.sections, normalizedQuery])

  return (
    <div
      className="app-bg min-h-screen py-6 sm:py-8 px-4 sm:px-6 print:bg-white print:py-0 print:px-0"
      style={{ color: 'var(--text-primary)' }}
    >
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Top bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-sm font-semibold hover:underline"
            style={{ color: 'var(--accent)' }}
          >
            <ArrowLeft size={15} />
            <span>Back to LifeFlow</span>
          </Link>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 rounded-full border border-slate-200/90 bg-white/90 px-3 py-1.5 font-semibold text-slate-700 hover:bg-blue-50 hover:text-blue-700 transition-colors cursor-pointer"
            >
              <Printer size={13} />
              <span>Print</span>
            </button>
            <Link href="/login" className="underline px-1" style={{ color: 'var(--text-muted)' }}>
              Sign In
            </Link>
            <span style={{ color: 'var(--text-faint)' }}>·</span>
            <Link href="/signup" className="underline px-1" style={{ color: 'var(--text-muted)' }}>
              Create Account
            </Link>
          </div>
        </div>

        {/* LifeFlow Ecosystem Identity Banner */}
        <div className="glass-panel rounded-2xl p-4 sm:p-5 border border-slate-200/80 print:border-slate-300">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-[11px] font-bold uppercase tracking-wider text-blue-600">
                LifeFlow Ecosystem Legal Center
              </p>
              <p className="text-xs sm:text-sm" style={{ color: 'var(--text-secondary)' }}>
                One unified legal framework covering your LifeFlow account across all three connected experiences.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 shrink-0">
              {ECOSYSTEM_EXPERIENCES.map((exp) => {
                const Icon = exp.icon
                return (
                  <div
                    key={exp.name}
                    className="glass-subtle rounded-xl px-3 py-2 flex items-center gap-2.5 border border-slate-200/60"
                  >
                    <span className="w-7 h-7 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                      <Icon size={14} />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                        {exp.name}
                      </p>
                      <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {exp.description}
                      </p>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>

        {/* Navigation pills across all 4 legal documents */}
        <nav className="flex flex-wrap gap-2 print:hidden" aria-label="Legal documents">
          {allDocs.map((item) => {
            const active = item.key === docKey
            return (
              <Link
                key={item.key}
                href={item.slug}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold border transition-colors"
                style={{
                  borderColor: active ? 'var(--accent)' : 'var(--border)',
                  background: active ? 'var(--accent)' : 'rgba(255,255,255,0.85)',
                  color: active ? '#ffffff' : 'var(--text-primary)',
                }}
              >
                <FileText size={13} />
                <span>{item.shortTitle}</span>
              </Link>
            )
          })}
        </nav>

        {/* Main layout: Sticky Table of Contents + Document Body */}
        <div className="grid grid-cols-1 lg:grid-cols-[260px_1fr] gap-5 items-start">
          {/* Table of Contents & In-Page Search */}
          <aside className="glass-panel rounded-2xl p-4 space-y-4 lg:sticky lg:top-6 print:hidden">
            <div className="space-y-2">
              <label
                htmlFor="legal-search"
                className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5"
                style={{ color: 'var(--text-muted)' }}
              >
                <Search size={12} />
                <span>Search Policy</span>
              </label>
              <div className="relative">
                <input
                  id="legal-search"
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter sections…"
                  className="w-full rounded-xl border border-slate-200 bg-white/95 py-1.5 pl-3 pr-8 text-xs text-slate-900 outline-none focus:border-blue-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                )}
              </div>
              {normalizedQuery && (
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Showing {filteredSections.length} of {doc.sections.length} sections
                </p>
              )}
            </div>

            <div className="space-y-1.5 pt-2 border-t" style={{ borderColor: 'var(--border)' }}>
              <p
                className="text-[11px] font-bold uppercase tracking-wider flex items-center gap-1.5 mb-2"
                style={{ color: 'var(--text-muted)' }}
              >
                <List size={12} />
                <span>Table of Contents</span>
              </p>
              <nav aria-label="Table of contents" className="flex flex-col gap-1 max-h-[55vh] overflow-y-auto pr-1">
                {filteredSections.map((section) => (
                  <a
                    key={section.id}
                    href={`#${section.id}`}
                    className="text-xs rounded-lg px-2 py-1.5 hover:bg-blue-50/80 hover:text-blue-700 transition-colors leading-snug"
                    style={{ color: 'var(--text-secondary)' }}
                  >
                    {section.heading}
                  </a>
                ))}
              </nav>
            </div>
          </aside>

          {/* Document Content */}
          <article
            className="glass-panel rounded-3xl p-6 sm:p-8 space-y-6 border print:shadow-none print:border-0"
            style={{ borderColor: 'var(--border)' }}
          >
            <header className="space-y-3 border-b pb-5" style={{ borderColor: 'var(--border)' }}>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span
                  className="px-2.5 py-0.5 rounded-full font-semibold"
                  style={{ background: 'rgba(37,99,235,0.12)', color: 'var(--accent)' }}
                >
                  Version {doc.version}
                </span>
                <span
                  className="px-2.5 py-0.5 rounded-full font-medium"
                  style={{ background: 'var(--glass-subtle-bg)', color: 'var(--text-muted)' }}
                >
                  Last Updated: {doc.lastUpdated}
                </span>
                <span
                  className="px-2.5 py-0.5 rounded-full font-medium"
                  style={{ background: 'var(--glass-subtle-bg)', color: 'var(--text-muted)' }}
                >
                  Effective: {doc.effectiveDate}
                </span>
              </div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{doc.title}</h1>
              <p className="text-sm leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {doc.summary}
              </p>
              <div
                className="rounded-xl p-3 text-xs leading-relaxed border"
                style={{
                  background: 'rgba(245,158,11,0.08)',
                  borderColor: 'rgba(245,158,11,0.28)',
                  color: 'var(--text-primary)',
                }}
              >
                {doc.draftNotice}
              </div>
            </header>

            {filteredSections.length === 0 ? (
              <div className="rounded-2xl p-6 text-center space-y-2 border border-slate-200/80 bg-slate-50/70">
                <p className="text-sm font-semibold">No matching sections found</p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Try another search keyword or clear the filter to view the full policy.
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                {filteredSections.map((section) => (
                  <section key={section.id} id={section.id} className="space-y-2.5 scroll-mt-6">
                    <h2 className="text-base sm:text-lg font-bold">{section.heading}</h2>
                    {section.paragraphs.map((p, idx) => (
                      <p
                        key={idx}
                        className="text-sm leading-relaxed"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {p}
                      </p>
                    ))}
                    {section.bullets && section.bullets.length > 0 && (
                      <ul
                        className="list-disc pl-5 space-y-1.5 text-sm leading-relaxed"
                        style={{ color: 'var(--text-secondary)' }}
                      >
                        {section.bullets.map((b, idx) => (
                          <li key={idx}>{b}</li>
                        ))}
                      </ul>
                    )}
                  </section>
                ))}
              </div>
            )}

            <section className="pt-5 border-t space-y-2.5" style={{ borderColor: 'var(--border)' }}>
              <h2 className="text-sm font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Document Version History
              </h2>
              <div className="space-y-2">
                {history.map((h) => (
                  <div
                    key={`${h.docKey}-${h.version}`}
                    className="rounded-xl p-3 text-xs border flex flex-wrap items-center justify-between gap-2"
                    style={{ borderColor: 'var(--border)', background: 'var(--glass-subtle-bg)' }}
                  >
                    <div>
                      <span className="font-bold">v{h.version}</span> · Effective {h.effectiveDate}
                      <p className="mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        {h.changeSummary}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold" style={{ color: 'var(--text-faint)' }}>
                      {h.requiresReacceptance ? 'Material / Consent Required' : 'Informational'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </article>
        </div>
      </div>
    </div>
  )
}
