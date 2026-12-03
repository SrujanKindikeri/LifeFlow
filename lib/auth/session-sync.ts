'use client'

export const AUTH_SYNC_CHANNEL_NAME = 'lifeflow_auth_sync'
export const AUTH_SYNC_STORAGE_KEY = 'lf_auth_sync_event'

export type TabAuthEvent =
  | { type: 'activity'; at: number; senderId: string }
  | { type: 'logout'; reason?: 'manual' | 'inactivity' | 'absolute' | 'revoked'; at: number; senderId: string }

export interface SessionStatusPayload {
  active: boolean
  reason?: string
  serverNow?: number
  idleTimeoutMs?: number
  absoluteTimeoutMs?: number
  activityThresholdMs?: number
  msUntilIdleExpiry?: number | null
  msUntilAbsoluteExpiry?: number | null
  msUntilExpiry?: number | null
}

export type SessionStatusDecision =
  | { action: 'active' }
  | { action: 'logout_inactivity' }
  | { action: 'logout_absolute' }
  | { action: 'redirect_unauthenticated' }
  | { action: 'transient_error' }

/**
 * Compute how often the client should flush an activity keep-alive ping to
 * POST /api/auth/session-status. Scales cleanly with short idle timeouts while
 * keeping steady-state traffic low (at most 1 ping per 45s on 60m timeouts).
 */
export function getClientKeepAliveIntervalMs(idleTimeoutMs: number): number {
  if (idleTimeoutMs <= 0) return 0
  return Math.min(45_000, Math.max(4_000, Math.floor(idleTimeoutMs / 4)))
}

/**
 * Pure decision function for GET/POST /api/auth/session-status responses.
 * Prevents transient 5xx/network glitches or ambiguous 'unauthenticated' states
 * from falsely displaying "Your session expired due to inactivity."
 */
export function classifySessionStatusResponse(
  resOk: boolean,
  httpStatus: number | null,
  data: SessionStatusPayload | null,
): SessionStatusDecision {
  if (!resOk || !data) {
    // Only an explicit 401 should be treated as unauthenticated; 500/502/503/504
    // or network errors are transient (e.g., container restart behind proxy).
    if (httpStatus === 401) {
      return { action: 'redirect_unauthenticated' }
    }
    return { action: 'transient_error' }
  }

  if (data.active) {
    return { action: 'active' }
  }

  if (data.reason === 'absolute_expired') {
    return { action: 'logout_absolute' }
  }

  if (data.reason === 'idle_expired' || data.reason === 'session_expired') {
    return { action: 'logout_inactivity' }
  }

  if (data.reason === 'unauthenticated') {
    return { action: 'redirect_unauthenticated' }
  }

  return { action: 'transient_error' }
}

/**
 * Broadcast an auth lifecycle event (genuine activity or logout) across open tabs
 * using BroadcastChannel when supported, with a localStorage fallback.
 */
export function broadcastTabAuthEvent(event: TabAuthEvent): void {
  if (typeof window === 'undefined') return

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(AUTH_SYNC_CHANNEL_NAME)
      channel.postMessage(event)
      channel.close()
    }
  } catch {
    // Ignore restricted/private-browsing channel errors
  }

  try {
    window.localStorage.setItem(AUTH_SYNC_STORAGE_KEY, JSON.stringify(event))
  } catch {
    // Ignore quota or disabled localStorage errors
  }
}

/**
 * Subscribe to cross-tab auth events (`BroadcastChannel` + `storage`).
 * Returns a cleanup function.
 */
export function subscribeTabAuthEvents(
  senderId: string,
  onEvent: (event: TabAuthEvent) => void,
): () => void {
  if (typeof window === 'undefined') return () => {}

  let channel: BroadcastChannel | null = null
  const handleEvent = (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return
    const ev = raw as Partial<TabAuthEvent>
    if (ev.senderId === senderId) return
    if (ev.type !== 'activity' && ev.type !== 'logout') return
    if (typeof ev.at !== 'number') return
    onEvent(ev as TabAuthEvent)
  }

  try {
    if (typeof BroadcastChannel !== 'undefined') {
      channel = new BroadcastChannel(AUTH_SYNC_CHANNEL_NAME)
      channel.onmessage = (msg: MessageEvent) => handleEvent(msg.data)
    }
  } catch {
    channel = null
  }

  const onStorage = (e: StorageEvent) => {
    if (e.key !== AUTH_SYNC_STORAGE_KEY || !e.newValue) return
    try {
      handleEvent(JSON.parse(e.newValue))
    } catch {
      // Ignore malformed storage payload
    }
  }

  window.addEventListener('storage', onStorage)

  return () => {
    window.removeEventListener('storage', onStorage)
    try {
      channel?.close()
    } catch {
      // Ignore close error
    }
  }
}
