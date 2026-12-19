'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { AlertTriangle, RefreshCw, Home } from 'lucide-react'

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  useEffect(() => {
    console.error('[AppErrorBoundary]', error)
  }, [error])

  return (
    <div className="px-4 sm:px-6 lg:px-8 py-12 max-w-xl mx-auto">
      <div
        className="glass-elevated rounded-2xl p-6 sm:p-8 text-center space-y-4"
        role="alert"
      >
        <div
          className="w-12 h-12 rounded-2xl flex items-center justify-center mx-auto"
          style={{
            background: 'rgba(239, 68, 68, 0.12)',
            color: 'var(--danger-text, #ef4444)',
          }}
        >
          <AlertTriangle size={22} />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold" style={{ color: 'var(--text-primary)' }}>
            Something went wrong loading this page
          </h2>
          <p className="text-sm leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            {error?.message || 'An unexpected error occurred while rendering this section.'}
          </p>
          {error?.digest && (
            <p className="text-[11px] font-mono" style={{ color: 'var(--text-faint)' }}>
              Ref: {error.digest}
            </p>
          )}
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
          <button
            type="button"
            onClick={() => reset()}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold text-white transition-opacity hover:opacity-90"
            style={{ background: 'var(--accent, #007AFF)' }}
          >
            <RefreshCw size={13} />
            Retry
          </button>
          <Link
            href="/app/dashboard"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold transition-opacity hover:opacity-80"
            style={{
              background: 'var(--glass-bg, rgba(120,120,128,0.12))',
              color: 'var(--text-primary)',
              border: '1px solid var(--border)',
            }}
          >
            <Home size={13} />
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  )
}
