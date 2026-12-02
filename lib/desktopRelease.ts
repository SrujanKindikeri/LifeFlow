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
}
