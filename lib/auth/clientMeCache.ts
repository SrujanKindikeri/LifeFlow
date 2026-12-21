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
let inFlightPromise: Promise<{ data: AuthMeResponse | null; status: number; error?: string }> | null = null

/**
 * Coalesces concurrent /api/auth/me calls from Sidebar, BottomNav, and SyncProvider
 * on initial mount into a single network request.
 * Never caches 401 or transient error responses.
 */
export async function fetchAuthMeOnce(): Promise<{
  data: AuthMeResponse | null
  status: number
  error?: string
}> {
  if (cachedResult && Date.now() < cachedResult.expiresAt) {
    return { data: cachedResult.data, status: cachedResult.status }
  }
  if (inFlightPromise) {
    return inFlightPromise
  }

  inFlightPromise = (async () => {
    const MAX_ATTEMPTS = 2
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      try {
        const res = await fetch('/api/auth/me', {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(15_000)
            : undefined,
        })
        const json = (await res.json().catch(() => null)) as (AuthMeResponse & { error?: string }) | null
        if (!res.ok) {
          if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt + 1 < MAX_ATTEMPTS) {
            await new Promise((r) => setTimeout(r, 300))
            continue
          }
          return {
            data: null,
            status: res.status,
            error: json?.error || `Request failed with HTTP ${res.status}`,
          }
        }
        if (json?.user) {
          cachedResult = {
            data: json,
            status: res.status,
            expiresAt: Date.now() + CACHE_TTL_MS,
          }
        }
        return { data: json, status: res.status }
      } catch (err) {
        if (attempt + 1 < MAX_ATTEMPTS) {
          await new Promise((r) => setTimeout(r, 300))
          continue
        }
        const isTimeout = err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
        return {
          data: null,
          status: 0,
          error: isTimeout
            ? 'Profile request timed out. Please retry.'
            : 'Unable to reach LifeFlow server. Check your connection and retry.',
        }
      }
    }
    return {
      data: null,
      status: 0,
      error: 'Unable to reach LifeFlow server. Check your connection and retry.',
    }
  })().finally(() => {
    inFlightPromise = null
  })

  return inFlightPromise
}

import { clearAllClientDataCache } from '@/lib/cache/clientDataCache'

export function invalidateAuthMeCache(): void {
  cachedResult = null
  inFlightPromise = null
  clearAllClientDataCache()
}
