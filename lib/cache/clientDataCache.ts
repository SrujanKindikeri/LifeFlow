'use client'

/**
 * Lightweight, per-user isolated stale-while-revalidate client cache &
 * in-flight request deduplicator.
 *
 * - Every entry is scoped by `userId` so private data is never shared across accounts.
 * - `clearAllClientDataCache()` is invoked on logout / account switch via
 *   `invalidateAuthMeCache()`.
 */

export interface ClientCacheEntry<T> {
  data: T
  fetchedAt: number
}

const DEFAULT_STALE_MS = 30_000
const DEFAULT_MAX_AGE_MS = 5 * 60_000

const userCaches = new Map<string, Map<string, ClientCacheEntry<unknown>>>()
const inFlightRequests = new Map<string, Promise<unknown>>()

export function getCachedEntry<T>(
  userId: string | null | undefined,
  key: string,
  options?: { staleMs?: number; maxAgeMs?: number },
): { data: T; fetchedAt: number; isStale: boolean } | null {
  if (!userId) return null
  const store = userCaches.get(userId)
  const entry = store?.get(key)
  if (!entry) return null

  const age = Date.now() - entry.fetchedAt
  const maxAgeMs = options?.maxAgeMs ?? DEFAULT_MAX_AGE_MS
  if (age > maxAgeMs) {
    store?.delete(key)
    return null
  }

  const staleMs = options?.staleMs ?? DEFAULT_STALE_MS
  return {
    data: entry.data as T,
    fetchedAt: entry.fetchedAt,
    isStale: age > staleMs,
  }
}

export function setCachedEntry<T>(
  userId: string | null | undefined,
  key: string,
  data: T,
): void {
  if (!userId) return
  let store = userCaches.get(userId)
  if (!store) {
    store = new Map()
    userCaches.set(userId, store)
  }
  store.set(key, { data, fetchedAt: Date.now() })
}

export function invalidateCachedEntry(
  userId: string | null | undefined,
  keyPrefix?: string,
): void {
  if (!userId) return
  if (!keyPrefix) {
    userCaches.delete(userId)
    return
  }
  const store = userCaches.get(userId)
  if (!store) return
  for (const k of Array.from(store.keys())) {
    if (k === keyPrefix || k.startsWith(keyPrefix)) {
      store.delete(k)
    }
  }
}

export function clearAllClientDataCache(): void {
  userCaches.clear()
  inFlightRequests.clear()
}

export function fetchWithDedup<T>(
  dedupKey: string,
  fetcher: () => Promise<T>,
): Promise<T> {
  const existing = inFlightRequests.get(dedupKey)
  if (existing) {
    return existing as Promise<T>
  }
  const promise = fetcher().finally(() => {
    inFlightRequests.delete(dedupKey)
  })
  inFlightRequests.set(dedupKey, promise)
  return promise
}
