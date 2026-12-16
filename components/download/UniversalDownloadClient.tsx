'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Smartphone,
  Monitor,
  Globe,
  Download,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  Sparkles,
} from 'lucide-react'
import type {
  DetectedDeviceInfo,
  DownloadPlatform,
  UniversalReleaseMetadata,
} from '@/lib/desktopRelease'

function detectClientPlatform(): DetectedDeviceInfo {
  if (typeof navigator === 'undefined') {
    return { platform: 'website', label: 'Web Browser', supportedNative: false }
  }
  const ua = (navigator.userAgent || '').toLowerCase()
  if (ua.includes('android')) {
    return { platform: 'android', label: 'Android Device', supportedNative: true }
  }
  if (ua.includes('windows') || ua.includes('win64') || ua.includes('win32')) {
    return { platform: 'windows', label: 'Windows PC', supportedNative: true }
  }
  if (ua.includes('iphone') || ua.includes('ipad') || ua.includes('ipod')) {
    return { platform: 'website', label: 'iPhone / iPad', supportedNative: false }
  }
  if (ua.includes('macintosh') || ua.includes('mac os')) {
    return { platform: 'website', label: 'macOS', supportedNative: false }
  }
  if (ua.includes('linux') || ua.includes('x11')) {
    return { platform: 'website', label: 'Linux', supportedNative: false }
  }
  return { platform: 'website', label: 'Web Device', supportedNative: false }
}

function trackDownload(platform: DownloadPlatform, version: string) {
  try {
    void fetch('/api/download/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ platform, version }),
      keepalive: true,
    })
  } catch {
    // non-fatal
  }
}

export function UniversalDownloadClient({
  initialRelease,
  initialDetected,
}: {
  initialRelease: UniversalReleaseMetadata
  initialDetected: DetectedDeviceInfo
}) {
  const [detected, setDetected] = useState<DetectedDeviceInfo>(initialDetected)
  const [selected, setSelected] = useState<DownloadPlatform>(initialDetected.platform)

  useEffect(() => {
    const client = detectClientPlatform()
    setDetected(client)
    setSelected(client.platform)
  }, [])

  const releaseDateStr = initialRelease.releaseDate
    ? new Date(initialRelease.releaseDate).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : 'Latest verified release'

  const activeAsset =
    selected === 'android'
      ? initialRelease.android
      : selected === 'windows'
        ? initialRelease.windows
        : null

  return (
    <div className="glass glass-catchlight rounded-3xl p-6 sm:p-8 flex flex-col gap-6 border border-black/[0.08] dark:border-white/[0.10]">
      {/* Logo & Welcome */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-blue-600 text-white flex items-center justify-center shadow-sm shrink-0">
            <Sparkles size={20} />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
              Download LifeFlow
            </h1>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Welcome to LifeFlow — Plan, focus, and stay synchronized across every device.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-blue-500/10 text-blue-700 dark:text-blue-300">
            <CheckCircle2 size={12} />
            Detected: {detected.label}
          </span>
          <span className="px-2.5 py-1 rounded-full text-xs font-mono font-semibold bg-black/[0.04] dark:bg-white/[0.06]">
            v{initialRelease.version}
          </span>
        </div>
      </div>

      {/* Manual Platform Switcher */}
      <div className="flex flex-col gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          Choose Platform
        </span>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            onClick={() => setSelected('android')}
            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-semibold border transition-all ${
              selected === 'android'
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-black/[0.025] dark:bg-white/[0.04] border-black/[0.08] dark:border-white/[0.08] hover:bg-black/[0.05]'
            }`}
          >
            <Smartphone size={14} /> Android
          </button>
          <button
            type="button"
            onClick={() => setSelected('windows')}
            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-semibold border transition-all ${
              selected === 'windows'
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-black/[0.025] dark:bg-white/[0.04] border-black/[0.08] dark:border-white/[0.08] hover:bg-black/[0.05]'
            }`}
          >
            <Monitor size={14} /> Windows
          </button>
          <button
            type="button"
            onClick={() => setSelected('website')}
            className={`flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-xs font-semibold border transition-all ${
              selected === 'website'
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-black/[0.025] dark:bg-white/[0.04] border-black/[0.08] dark:border-white/[0.08] hover:bg-black/[0.05]'
            }`}
          >
            <Globe size={14} /> Website
          </button>
        </div>
      </div>

      {/* Recommended Download Card */}
      {selected === 'website' ? (
        <div className="rounded-2xl p-5 bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.07] dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Globe size={16} className="text-blue-600" />
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                LifeFlow Web Application
              </h2>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {detected.supportedNative
                ? 'Access LifeFlow directly in your browser without installing anything.'
                : `Recommended for ${detected.label} — works in Chrome, Safari, Edge, and Firefox.`}
            </p>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Version v{initialRelease.version} · Released {releaseDateStr}
            </p>
          </div>
          <Link
            href="/app/dashboard"
            onClick={() => trackDownload('website', initialRelease.version)}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition-colors shrink-0"
          >
            <ExternalLink size={14} /> Open LifeFlow Website
          </Link>
        </div>
      ) : activeAsset && activeAsset.available && activeAsset.downloadUrl ? (
        <div className="rounded-2xl p-5 bg-blue-500/[0.06] border border-blue-500/20 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              {selected === 'android' ? (
                <Smartphone size={16} className="text-blue-600" />
              ) : (
                <Monitor size={16} className="text-blue-600" />
              )}
              <h2 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                {selected === 'android' ? 'LifeFlow for Android' : 'LifeFlow for Windows'}
              </h2>
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300">
                Verified Release
              </span>
            </div>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {activeAsset.fileName}
              {activeAsset.fileSizeFormatted ? ` · ${activeAsset.fileSizeFormatted}` : ''} · {activeAsset.compatibility}
            </p>
            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Version v{initialRelease.version} · Released {releaseDateStr} · {activeAsset.architecture}
            </p>
          </div>
          <a
            href={activeAsset.downloadUrl}
            onClick={() => trackDownload(selected, initialRelease.version)}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 transition-colors shrink-0"
          >
            <Download size={14} />
            {selected === 'android' ? 'Download APK' : 'Download Installer'}
          </a>
        </div>
      ) : (
        <div className="rounded-2xl p-5 bg-rose-500/[0.07] border border-rose-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={17} className="text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <p className="text-xs font-semibold text-rose-700 dark:text-rose-300">
                {selected === 'android' ? 'Android APK' : 'Windows Installer'} is currently unavailable.
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                No verified release asset was found for this platform. You can open the LifeFlow Web App or check GitHub Releases.
              </p>
            </div>
          </div>
          <Link
            href="/app/dashboard"
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 shrink-0"
          >
            Open LifeFlow Website
          </Link>
        </div>
      )}

      {/* Alternative Downloads & Links */}
      <div className="pt-4 border-t border-black/[0.07] dark:border-white/[0.08] flex flex-col gap-3">
        <p className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
          All Platforms &amp; Release Links
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
          {initialRelease.android.available && initialRelease.android.downloadUrl ? (
            <a
              href={initialRelease.android.downloadUrl}
              onClick={() => trackDownload('android', initialRelease.version)}
              className="flex items-center justify-between p-3 rounded-xl bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.07] dark:border-white/[0.08] hover:border-blue-500/40"
            >
              <span className="font-semibold flex items-center gap-1.5">
                <Smartphone size={13} className="text-blue-600" /> Android APK
              </span>
              <span style={{ color: 'var(--text-muted)' }}>{initialRelease.android.fileSizeFormatted || 'APK'}</span>
            </a>
          ) : (
            <div className="flex items-center justify-between p-3 rounded-xl bg-black/[0.02] dark:bg-white/[0.02] opacity-60">
              <span>Android APK</span>
              <span>Unavailable</span>
            </div>
          )}

          {initialRelease.windows.available && initialRelease.windows.downloadUrl ? (
            <a
              href={initialRelease.windows.downloadUrl}
              onClick={() => trackDownload('windows', initialRelease.version)}
              className="flex items-center justify-between p-3 rounded-xl bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.07] dark:border-white/[0.08] hover:border-blue-500/40"
            >
              <span className="font-semibold flex items-center gap-1.5">
                <Monitor size={13} className="text-blue-600" /> Windows EXE
              </span>
              <span style={{ color: 'var(--text-muted)' }}>{initialRelease.windows.fileSizeFormatted || 'EXE'}</span>
            </a>
          ) : (
            <div className="flex items-center justify-between p-3 rounded-xl bg-black/[0.02] dark:bg-white/[0.02] opacity-60">
              <span>Windows EXE</span>
              <span>Unavailable</span>
            </div>
          )}

          <Link
            href="/app/dashboard"
            onClick={() => trackDownload('website', initialRelease.version)}
            className="flex items-center justify-between p-3 rounded-xl bg-black/[0.025] dark:bg-white/[0.04] border border-black/[0.07] dark:border-white/[0.08] hover:border-blue-500/40"
          >
            <span className="font-semibold flex items-center gap-1.5">
              <Globe size={13} className="text-blue-600" /> Open Website
            </span>
            <ExternalLink size={12} style={{ color: 'var(--text-muted)' }} />
          </Link>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
          <span>Release Date: {releaseDateStr}</span>
          <a
            href={initialRelease.releaseNotesUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="underline hover:opacity-80"
          >
            View v{initialRelease.version} Release Notes
          </a>
        </div>
      </div>
    </div>
  )
}
