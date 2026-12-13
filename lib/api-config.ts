/**
 * lib/api-config.ts
 *
 * Centralized API configuration shared across Web, Windows Desktop, and Mobile
 * clients so no module hardcodes backend URLs or depends on localhost in
 * production.
 */

export function getConfiguredAppUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    process.env.LIFEFLOW_REMOTE_URL?.trim() ||
    process.env.LIFEFLOW_DESKTOP_URL?.trim() ||
    ''

  if (raw) {
    return raw.replace(/\/$/, '')
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/$/, '')
  }

  if (process.env.NODE_ENV === 'production') {
    return ''
  }

  return 'http://localhost:3000'
}

export function buildApiUrl(path: string): string {
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  if (typeof window !== 'undefined') {
    // Browser & Electron renderer use relative same-origin API paths by default
    return cleanPath
  }
  const base = getConfiguredAppUrl()
  return base ? `${base}${cleanPath}` : cleanPath
}

export function getAllowedOrigins(): string[] {
  const origins = new Set<string>()

  const addOrigin = (raw: string | undefined | null) => {
    if (!raw?.trim()) return
    try {
      const u = new URL(raw.trim())
      if (u.protocol === 'http:' || u.protocol === 'https:') {
        origins.add(u.origin)
      }
    } catch {
      // ignore invalid URLs
    }
  }

  addOrigin(process.env.NEXT_PUBLIC_APP_URL)
  addOrigin(process.env.LIFEFLOW_REMOTE_URL)
  addOrigin(process.env.LIFEFLOW_DESKTOP_URL)

  for (const extra of (process.env.ALLOWED_ORIGINS ?? '').split(',')) {
    addOrigin(extra)
  }

  if (process.env.NODE_ENV !== 'production' || process.env.LIFEFLOW_LOCAL_BACKEND === '1') {
    origins.add('http://localhost:3000')
    origins.add('http://127.0.0.1:3000')
    origins.add('http://127.0.0.1:43921')
    origins.add('http://localhost:43921')
  }

  return Array.from(origins)
}
