import pkg from '@/package.json'

export const DESKTOP_GITHUB_OWNER = 'SrujanKindikeri'
export const DESKTOP_GITHUB_REPO = 'LifeFlow'
export const DESKTOP_INSTALLER_FILENAME = 'LifeFlow-Setup.exe'
export const DESKTOP_RELEASES_URL = `https://github.com/${DESKTOP_GITHUB_OWNER}/${DESKTOP_GITHUB_REPO}/releases`
export const DESKTOP_LATEST_RELEASE_URL = `${DESKTOP_RELEASES_URL}/latest`
export const DESKTOP_LATEST_DOWNLOAD_URL = `${DESKTOP_RELEASES_URL}/latest/download/${DESKTOP_INSTALLER_FILENAME}`

export interface DesktopReleaseMetadata {
  version: string
  published: boolean
  releaseDate: string | null
  fileName: string
  fileSizeBytes: number | null
  fileSizeFormatted: string | null
  downloadUrl: string
  releaseNotesUrl: string
  releasesPageUrl: string
  compatibility: string
  architecture: string
  onlineOnlyNote: string
}

interface GitHubReleaseAsset {
  name?: string
  size?: number
  browser_download_url?: string
}

interface GitHubLatestReleaseResponse {
  tag_name?: string
  published_at?: string
  html_url?: string
  assets?: GitHubReleaseAsset[]
}

const CACHE_TTL_MS = 5 * 60 * 1000
let cachedRelease: { expiresAt: number; data: DesktopReleaseMetadata } | null = null

export function formatBytes(bytes: number | null | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return null
  }
  const mb = bytes / (1024 * 1024)
  return `${mb.toFixed(1)} MB`
}

export function buildFallbackReleaseMetadata(): DesktopReleaseMetadata {
  const customDownloadUrl = process.env.NEXT_PUBLIC_WINDOWS_DOWNLOAD_URL?.trim() || ''
  return {
    version: pkg.version || '0.1.0',
    published: Boolean(customDownloadUrl),
    releaseDate: null,
    fileName: DESKTOP_INSTALLER_FILENAME,
    fileSizeBytes: null,
    fileSizeFormatted: null,
    downloadUrl: customDownloadUrl || DESKTOP_LATEST_DOWNLOAD_URL,
    releaseNotesUrl: DESKTOP_LATEST_RELEASE_URL,
    releasesPageUrl: DESKTOP_RELEASES_URL,
    compatibility: 'Windows 10 & Windows 11 (64-bit)',
    architecture: 'x64 (.exe NSIS Installer)',
    onlineOnlyNote: 'Online-only desktop client — requires an active internet connection.',
  }
}

export async function getLatestDesktopRelease(forceRefresh = false): Promise<DesktopReleaseMetadata> {
  if (!forceRefresh && cachedRelease && cachedRelease.expiresAt > Date.now()) {
    return cachedRelease.data
  }

  const fallback = buildFallbackReleaseMetadata()
  if (process.env.NEXT_PUBLIC_WINDOWS_DOWNLOAD_URL?.trim()) {
    cachedRelease = { expiresAt: Date.now() + CACHE_TTL_MS, data: fallback }
    return fallback
  }

  try {
    const res = await fetch(
      `https://api.github.com/repos/${DESKTOP_GITHUB_OWNER}/${DESKTOP_GITHUB_REPO}/releases/latest`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'LifeFlow-Web',
        },
        signal: AbortSignal.timeout(4000),
        cache: 'no-store',
      },
    )

    if (!res.ok) {
      cachedRelease = { expiresAt: Date.now() + 60_000, data: fallback }
      return fallback
    }

    const release = (await res.json()) as GitHubLatestReleaseResponse
    const assets = Array.isArray(release.assets) ? release.assets : []
    const installerAsset =
      assets.find((a) => a.name === DESKTOP_INSTALLER_FILENAME) ??
      assets.find((a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.exe'))

    if (!installerAsset?.browser_download_url) {
      const noExeData: DesktopReleaseMetadata = {
        ...fallback,
        version: release.tag_name?.replace(/^v/i, '') || fallback.version,
        releaseDate: release.published_at ?? null,
        releaseNotesUrl: release.html_url || DESKTOP_LATEST_RELEASE_URL,
      }
      cachedRelease = { expiresAt: Date.now() + CACHE_TTL_MS, data: noExeData }
      return noExeData
    }

    const data: DesktopReleaseMetadata = {
      ...fallback,
      version: release.tag_name?.replace(/^v/i, '') || fallback.version,
      published: true,
      releaseDate: release.published_at ?? null,
      fileName: installerAsset.name || DESKTOP_INSTALLER_FILENAME,
      fileSizeBytes: typeof installerAsset.size === 'number' ? installerAsset.size : null,
      fileSizeFormatted: formatBytes(installerAsset.size),
      downloadUrl: installerAsset.browser_download_url,
      releaseNotesUrl: release.html_url || DESKTOP_LATEST_RELEASE_URL,
    }

    cachedRelease = { expiresAt: Date.now() + CACHE_TTL_MS, data }
    return data
  } catch {
    cachedRelease = { expiresAt: Date.now() + 60_000, data: fallback }
    return fallback
  }
}

export function resetDesktopReleaseCacheForTests(): void {
  cachedRelease = null
  cachedUniversalRelease = null
}

// ── Universal Download & Device Detection ─────────────────────────────────────

export type DownloadPlatform = 'android' | 'windows' | 'website'

export interface DetectedDeviceInfo {
  platform: DownloadPlatform
  label: string
  supportedNative: boolean
}

export interface ReleaseAssetInfo {
  available: boolean
  fileName: string
  fileSizeBytes: number | null
  fileSizeFormatted: string | null
  downloadUrl: string | null
  compatibility: string
  architecture: string
}

export interface UniversalReleaseMetadata {
  version: string
  published: boolean
  releaseDate: string | null
  releaseNotesUrl: string
  releasesPageUrl: string
  websiteUrl: string
  windows: ReleaseAssetInfo
  android: ReleaseAssetInfo
}

let cachedUniversalRelease: { expiresAt: number; data: UniversalReleaseMetadata } | null = null

export function isTrustedGitHubReleaseAssetUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  try {
    const u = new URL(rawUrl.trim())
    if (u.protocol !== 'https:') return false
    if (u.hostname.toLowerCase() !== 'github.com') return false
    const expectedPrefix = `/${DESKTOP_GITHUB_OWNER}/${DESKTOP_GITHUB_REPO}/releases/`.toLowerCase()
    return u.pathname.toLowerCase().startsWith(expectedPrefix)
  } catch {
    return false
  }
}

export function detectDownloadPlatform(userAgent: string | null | undefined): DetectedDeviceInfo {
  const ua = (userAgent ?? '').toLowerCase()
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

export function resolveProductionWebsiteUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL?.trim() || 'https://lifeflow.app'
  try {
    const parsed = new URL(raw)
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.origin
    }
  } catch {
    // fallback below
  }
  return 'https://lifeflow.app'
}

export async function getLatestUniversalRelease(forceRefresh = false): Promise<UniversalReleaseMetadata> {
  if (!forceRefresh && cachedUniversalRelease && cachedUniversalRelease.expiresAt > Date.now()) {
    return cachedUniversalRelease.data
  }

  const websiteUrl = resolveProductionWebsiteUrl()
  const baseUnavailable: UniversalReleaseMetadata = {
    version: pkg.version || '0.3.1',
    published: false,
    releaseDate: null,
    releaseNotesUrl: DESKTOP_LATEST_RELEASE_URL,
    releasesPageUrl: DESKTOP_RELEASES_URL,
    websiteUrl,
    windows: {
      available: false,
      fileName: DESKTOP_INSTALLER_FILENAME,
      fileSizeBytes: null,
      fileSizeFormatted: null,
      downloadUrl: null,
      compatibility: 'Windows 10 & Windows 11 (64-bit)',
      architecture: 'x64 (.exe NSIS Installer)',
    },
    android: {
      available: false,
      fileName: `LifeFlow-v${pkg.version || '0.3.1'}-release.apk`,
      fileSizeBytes: null,
      fileSizeFormatted: null,
      downloadUrl: null,
      compatibility: 'Android 7.0+ (API 24+)',
      architecture: 'Signed Release APK',
    },
  }

  try {
    const res = await fetch(
      `https://api.github.com/repos/${DESKTOP_GITHUB_OWNER}/${DESKTOP_GITHUB_REPO}/releases/latest`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': 'LifeFlow-Web',
        },
        signal: AbortSignal.timeout(4500),
        cache: 'no-store',
      },
    )

    if (!res.ok) {
      cachedUniversalRelease = { expiresAt: Date.now() + 60_000, data: baseUnavailable }
      return baseUnavailable
    }

    const release = (await res.json()) as GitHubLatestReleaseResponse
    const assets = Array.isArray(release.assets) ? release.assets : []
    const version = release.tag_name?.replace(/^v/i, '') || baseUnavailable.version

    const winAsset =
      assets.find((a) => a.name === DESKTOP_INSTALLER_FILENAME) ??
      assets.find((a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.exe'))
    const apkAsset = assets.find((a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk'))

    const winOk =
      Boolean(winAsset?.browser_download_url) &&
      isTrustedGitHubReleaseAssetUrl(winAsset?.browser_download_url) &&
      typeof winAsset?.size === 'number' &&
      winAsset.size > 0

    const apkOk =
      Boolean(apkAsset?.browser_download_url) &&
      isTrustedGitHubReleaseAssetUrl(apkAsset?.browser_download_url) &&
      typeof apkAsset?.size === 'number' &&
      apkAsset.size > 0

    const data: UniversalReleaseMetadata = {
      version,
      published: winOk || apkOk,
      releaseDate: release.published_at ?? null,
      releaseNotesUrl: isTrustedGitHubReleaseAssetUrl(release.html_url)
        ? (release.html_url as string)
        : DESKTOP_LATEST_RELEASE_URL,
      releasesPageUrl: DESKTOP_RELEASES_URL,
      websiteUrl,
      windows: {
        ...baseUnavailable.windows,
        available: winOk,
        fileName: winAsset?.name || DESKTOP_INSTALLER_FILENAME,
        fileSizeBytes: typeof winAsset?.size === 'number' ? winAsset.size : null,
        fileSizeFormatted: formatBytes(winAsset?.size),
        downloadUrl: winOk ? (winAsset?.browser_download_url ?? null) : null,
      },
      android: {
        ...baseUnavailable.android,
        available: apkOk,
        fileName: apkAsset?.name || `LifeFlow-v${version}-release.apk`,
        fileSizeBytes: typeof apkAsset?.size === 'number' ? apkAsset.size : null,
        fileSizeFormatted: formatBytes(apkAsset?.size),
        downloadUrl: apkOk ? (apkAsset?.browser_download_url ?? null) : null,
      },
    }

    cachedUniversalRelease = { expiresAt: Date.now() + CACHE_TTL_MS, data }
    return data
  } catch {
    cachedUniversalRelease = { expiresAt: Date.now() + 60_000, data: baseUnavailable }
    return baseUnavailable
  }
}
