'use client'

export interface AuthMeResponse {
  user?: {
    _id?: string
    userId?: string
    publicId?: string
    name?: string
    email?: string
    avatar?: string | null
    enabledFeatures?: string[]
  }
  userId?: string
  desktopIntelligenceEnabled?: boolean
}

const CACHE_TTL_MS = 10_000

let cachedResult: { data: AuthMeResponse | null; status: number; expiresAt: number } | null = null
let inFlightPromise: Promise<{ data: AuthMeResponse | null; status: number }> | null = null

/**
 * Coalesces concurrent /api/auth/me calls from Sidebar, BottomNav, and SyncProvider
 * on initial mount into a single network request.
 * Never caches 401 or transient error responses.
 */
export async function fetchAuthMeOnce(): Promise<{ data: AuthMeResponse | null; status: number }> {
  if (cachedResult && Date.now() < cachedResult.expiresAt) {
    return { data: cachedResult.data, status: cachedResult.status }
  }
  if (inFlightPromise) {
    return inFlightPromise
  }

  inFlightPromise = (async () => {
    try {
      const res = await fetch('/api/auth/me', {
        credentials: 'same-origin',
        cache: 'no-store',
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(12_000)
          : undefined,
      })
      if (!res.ok) {
        return { data: null, status: res.status }
      }
      const data = (await res.json().catch(() => null)) as AuthMeResponse | null
      if (data?.user) {
        cachedResult = {
          data,
          status: res.status,
          expiresAt: Date.now() + CACHE_TTL_MS,
        }
      }
      return { data, status: res.status }
    } catch {
      return { data: null, status: 0 }
    } finally {
      inFlightPromise = null
    }
  })()

  return inFlightPromise
}

export function invalidateAuthMeCache(): void {
  cachedResult = null
  inFlightPromise = null
}
