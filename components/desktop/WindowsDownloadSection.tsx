'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Download,
  Monitor,
  ExternalLink,
  ChevronDown,
  Wifi,
  CheckCircle2,
  HardDrive,
  Calendar,
  Tag,
} from 'lucide-react'
import { buildFallbackReleaseMetadata, type DesktopReleaseMetadata } from '@/lib/desktopRelease'
import { cn } from '@/lib/utils'

interface WindowsDownloadSectionProps {
  variant?: 'compact' | 'embedded' | 'full'
  initialRelease?: DesktopReleaseMetadata
}

function formatUtcDate(iso: string | null): string {
  if (!iso) return 'Pending first GitHub Release'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return 'Pending first GitHub Release'
  return new Intl.DateTimeFormat('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  }).format(date)
}

export function WindowsDownloadSection({
  variant = 'compact',
  initialRelease,
}: WindowsDownloadSectionProps) {
  const [release, setRelease] = useState<DesktopReleaseMetadata>(
    () => initialRelease ?? buildFallbackReleaseMetadata(),
  )
  const [showInstructions, setShowInstructions] = useState(variant === 'full')
  const [isDesktopClient, setIsDesktopClient] = useState(false)

  useEffect(() => {
    setIsDesktopClient(navigator.userAgent.includes('LifeFlowDesktop'))

    let active = true
    fetch('/api/desktop/release')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DesktopReleaseMetadata | null) => {
        if (active && data && typeof data.version === 'string') {
          setRelease(data)
        }
      })
      .catch(() => {})

    return () => {
      active = false
    }
  }, [])

  const isCompact = variant === 'compact'
  const isFull = variant === 'full'
  const formattedDate = formatUtcDate(release.releaseDate)
  const primaryHref = release.published ? release.downloadUrl : release.releasesPageUrl

  return (
    <section
      aria-labelledby="lifeflow-windows-heading"
      className={cn(
        'relative rounded-[24px] overflow-hidden',
        variant === 'embedded' ? 'glass-elevated p-5' : 'glass-floating glass-catchlight p-5 sm:p-6',
        isCompact && 'w-full max-w-[400px]',
        isFull && 'w-full max-w-[680px]',
      )}
      style={variant === 'embedded' ? undefined : { boxShadow: 'var(--glass-shadow-md)' }}
    >
      {/* Header */}
      <div className="flex items-start gap-3.5">
        <div
          className="w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 overflow-hidden"
          style={{
            background: 'linear-gradient(135deg, rgba(37,99,235,0.12) 0%, rgba(59,130,246,0.08) 100%)',
            border: '1px solid rgba(37,99,235,0.20)',
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/lifeflow-windows-icon.png"
            alt="LifeFlow for Windows"
            width={34}
            height={34}
            className="w-8 h-8 object-contain"
          />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <h2
              id="lifeflow-windows-heading"
              className="text-[16px] font-bold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              LifeFlow for Windows
            </h2>
            <span
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold"
              style={{
                background: release.published ? 'rgba(22,163,74,0.10)' : 'rgba(37,99,235,0.10)',
                color: release.published ? 'var(--success-text, #15803d)' : 'var(--accent)',
                border: release.published
                  ? '1px solid rgba(22,163,74,0.22)'
                  : '1px solid rgba(37,99,235,0.18)',
              }}
            >
              <Monitor size={11} />
              v{release.version}
            </span>
          </div>

          <p className="text-[13px] font-medium mt-0.5" style={{ color: 'var(--text-secondary)' }}>
            Your complete LifeFlow workspace, available directly on your desktop.
          </p>
          <p className="text-[12px] mt-1 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
            Runs the exact live LifeFlow experience in a dedicated Windows app synced with your
            account. Active internet connection required.
          </p>
        </div>
      </div>

      {isDesktopClient && (
        <div
          className="mt-3 flex items-center gap-2 rounded-xl px-3 py-2 text-[12px] font-medium"
          style={{
            background: 'rgba(22,163,74,0.08)',
            border: '1px solid rgba(22,163,74,0.2)',
            color: 'var(--success-text, #15803d)',
          }}
        >
          <CheckCircle2 size={14} className="shrink-0" />
          <span>You are currently using the LifeFlow Desktop app.</span>
        </div>
      )}

      {/* Metadata Grid */}
      <div
        className={cn(
          'mt-4 grid gap-2 text-[11.5px]',
          isFull ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2',
        )}
      >
        <div className="glass-subtle rounded-xl px-3 py-2">
          <span className="flex items-center gap-1 font-medium" style={{ color: 'var(--text-faint)' }}>
            <Monitor size={11} /> Compatibility
          </span>
          <p className="font-semibold mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
            Windows 10 / 11 (x64)
          </p>
        </div>

        <div className="glass-subtle rounded-xl px-3 py-2">
          <span className="flex items-center gap-1 font-medium" style={{ color: 'var(--text-faint)' }}>
            <Tag size={11} /> Version
          </span>
          <p className="font-semibold mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
            v{release.version} ({release.fileName})
          </p>
        </div>

        <div className="glass-subtle rounded-xl px-3 py-2">
          <span className="flex items-center gap-1 font-medium" style={{ color: 'var(--text-faint)' }}>
            <HardDrive size={11} /> Installer Size
          </span>
          <p className="font-semibold mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
            {release.fileSizeFormatted ?? 'Shown on release'}
          </p>
        </div>

        <div className="glass-subtle rounded-xl px-3 py-2">
          <span className="flex items-center gap-1 font-medium" style={{ color: 'var(--text-faint)' }}>
            <Calendar size={11} /> Release Date
          </span>
          <p className="font-semibold mt-0.5 truncate" style={{ color: 'var(--text-primary)' }}>
            {formattedDate}
          </p>
        </div>
      </div>

      {/* Primary CTA + Release Links */}
      <div className="mt-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <a
          href={primaryHref}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(
            'inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-[13px] font-semibold text-white transition-opacity hover:opacity-90 flex-1',
          )}
          style={{
            background: 'var(--accent)',
            boxShadow: '0 2px 12px rgba(37,99,235,0.22), inset 0 1px 0 rgba(255,255,255,0.15)',
          }}
        >
          <Download size={14} />
          {release.published ? 'Download for Windows (.exe)' : 'Download for Windows (GitHub Releases)'}
        </a>

        <a
          href={release.releaseNotesUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="btn-glass-secondary inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl text-[12.5px] font-medium transition-opacity hover:opacity-85"
          style={{ color: 'var(--text-secondary)' }}
        >
          Release Notes
          <ExternalLink size={12} />
        </a>
      </div>

      {!release.published && (
        <p className="mt-2.5 text-[11.5px] flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
          <Wifi size={12} className="shrink-0" style={{ color: 'var(--accent)' }} />
          <span>
            Connects directly to GitHub Releases. Once the release tag is published, clicking Download
            fetches <code>{release.fileName}</code> automatically.
          </span>
        </p>
      )}

      {/* Installation Instructions Toggle */}
      <div className="mt-4 pt-3 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowInstructions((v) => !v)}
            className="inline-flex items-center gap-1.5 text-[12px] font-semibold transition-opacity hover:opacity-80"
            style={{ color: 'var(--accent)' }}
            aria-expanded={showInstructions}
          >
            <span>Installation instructions</span>
            <ChevronDown
              size={13}
              className={cn('transition-transform duration-200', showInstructions && 'rotate-180')}
            />
          </button>

          {!isFull && (
            <Link
              href="/download"
              className="text-[12px] font-medium hover:underline"
              style={{ color: 'var(--text-muted)' }}
            >
              Windows download page →
            </Link>
          )}
        </div>

        {showInstructions && (
          <ol
            className="mt-2.5 space-y-1.5 text-[12px] list-decimal list-inside leading-relaxed"
            style={{ color: 'var(--text-muted)' }}
          >
            <li>
              Click <strong>Download for Windows</strong> to download{' '}
              <code>{release.fileName}</code> from GitHub Releases.
            </li>
            <li>
              Open the downloaded installer, choose your installation folder (or keep the default),
              and complete the setup wizard.
            </li>
            <li>
              Launch <strong>LifeFlow</strong> from the Desktop or Start Menu and sign in with your
              existing LifeFlow account (internet connection required).
            </li>
          </ol>
        )}
      </div>
    </section>
  )
}
