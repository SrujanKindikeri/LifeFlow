import Link from 'next/link'
import {
  getAllLegalDocuments,
  getLegalDocument,
  LEGAL_VERSION_HISTORY,
  type LegalDocKey,
} from '@/lib/legal/documents'

export function LegalDocumentView({ docKey }: { docKey: LegalDocKey }) {
  const doc = getLegalDocument(docKey)
  const allDocs = getAllLegalDocuments()
  const history = LEGAL_VERSION_HISTORY.filter((h) => h.docKey === docKey)

  return (
    <div
      className="min-h-screen py-8 px-4 sm:px-6"
      style={{ background: 'var(--bg-base)', color: 'var(--text-primary)' }}
    >
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-semibold"
            style={{ color: 'var(--accent)' }}
          >
            ← Back to LifeFlow
          </Link>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Link href="/login" className="underline" style={{ color: 'var(--text-muted)' }}>
              Sign In
            </Link>
            <span style={{ color: 'var(--text-faint)' }}>·</span>
            <Link href="/signup" className="underline" style={{ color: 'var(--text-muted)' }}>
              Create Account
            </Link>
          </div>
        </div>

        {/* Navigation pills across all 4 legal documents */}
        <nav className="flex flex-wrap gap-2" aria-label="Legal documents">
          {allDocs.map((item) => {
            const active = item.key === docKey
            return (
              <Link
                key={item.key}
                href={item.slug}
                className="px-3.5 py-1.5 rounded-full text-xs font-semibold border transition-colors"
                style={{
                  borderColor: active ? 'var(--accent)' : 'var(--border)',
                  background: active ? 'var(--accent)' : 'var(--glass-subtle-bg)',
                  color: active ? '#ffffff' : 'var(--text-primary)',
                }}
              >
                {item.shortTitle}
              </Link>
            )
          })}
        </nav>

        <article
          className="glass-floating rounded-3xl p-6 sm:p-8 space-y-6 border"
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
                Effective Date: {doc.effectiveDate}
              </span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{doc.title}</h1>
            <p className="text-sm leading-relaxed" style={{ color: 'var(--text-muted)' }}>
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

          <div className="space-y-6">
            {doc.sections.map((section) => (
              <section key={section.id} id={section.id} className="space-y-2.5">
                <h2 className="text-base sm:text-lg font-bold">{section.heading}</h2>
                {section.paragraphs.map((p, idx) => (
                  <p
                    key={idx}
                    className="text-sm leading-relaxed"
                    style={{ color: 'var(--text-secondary, var(--text-muted))' }}
                  >
                    {p}
                  </p>
                ))}
                {section.bullets && section.bullets.length > 0 && (
                  <ul className="list-disc pl-5 space-y-1.5 text-sm" style={{ color: 'var(--text-muted)' }}>
                    {section.bullets.map((b, idx) => (
                      <li key={idx}>{b}</li>
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>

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
  )
}
