'use client'

/**
 * InactivityMonitor — client-side session-expiry guard and activity sync for LifeFlow.
 *
 * The SERVER remains the source of truth. This component:
 * 1. Keeps `session.lastActiveAt` synchronized with the server (throttled) when
 *    genuine user interaction happens on ANY authenticated `/app/*` page.
 * 2. Tracks idle and absolute expiry deadlines locally for responsive UX.
 * 3. Synchronizes user activity and logouts across open browser tabs via
 *    `BroadcastChannel` + `localStorage`.
 * 4. Tolerates temporary network interruptions / container restarts without
 *    falsely telling the user their session expired due to inactivity.
 */

import { useCallback, useEffect, useRef } from 'react'
import { useToast } from '@/components/ui/Toast'
import {
  broadcastTabAuthEvent,
  classifySessionStatusResponse,
  getClientKeepAliveIntervalMs,
  subscribeTabAuthEvents,
  type SessionStatusPayload,
} from '@/lib/auth/session-sync'

// ── Tuning constants ──────────────────────────────────────────────────────────

const SERVER_SYNC_INTERVAL_MS = 5 * 60 * 1000 // 5 minutes
const EXPIRY_GRACE_MS = 10_000 // 10 seconds
const WARNING_BEFORE_EXPIRY_MS = 5 * 60 * 1000 // 5 minutes
const LOCAL_ACTIVITY_THROTTLE_MS = 1_000 // 1 second
const TAB_ACTIVITY_BROADCAST_THROTTLE_MS = 5_000 // 5 seconds
const MAX_RETRY_BACKOFF_MS = 60_000 // 1 minute
/** Safe 32-bit signed int ceiling for setTimeout (~24.8 days) to prevent overflow firing at 1ms. */
const MAX_TIMEOUT_MS = 2_147_483_000

const ACTIVITY_EVENTS: (keyof DocumentEventMap)[] = [
  'pointermove',
  'pointerdown',
  'keydown',
  'touchstart',
  'scroll',
]

function createSenderId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `tab_${Math.random().toString(36).slice(2)}_${Date.now().toString(36)}`
}

export function InactivityMonitor() {
  const { warning } = useToast()

  const senderIdRef = useRef<string>(createSenderId())
  const logoutTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const warningTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const syncIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const loggingOutRef = useRef(false)
  const mountedRef = useRef(true)
  const warningShownRef = useRef(false)

  const absoluteDeadlineRef = useRef<number | null>(null)
  const idleTimeoutRef = useRef<number>(60 * 60 * 1000)

  const lastLocalResetAtRef = useRef<number>(0)
  const lastServerPingAtRef = useRef<number>(0)
  const lastTabBroadcastAtRef = useRef<number>(0)
  const pingInFlightRef = useRef<boolean>(false)
  const refreshInFlightRef = useRef<Promise<boolean> | null>(null)
  const consecutiveFailuresRef = useRef<number>(0)

  const tryBackgroundRefresh = useCallback(async (): Promise<boolean> => {
    if (refreshInFlightRef.current) return refreshInFlightRef.current
    refreshInFlightRef.current = (async () => {
      try {
        const res = await fetch('/api/auth/refresh', {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
        })
        return res.ok
      } catch {
        return false
      } finally {
        refreshInFlightRef.current = null
      }
    })()
    return refreshInFlightRef.current
  }, [])

  const clearAllTimers = useCallback(() => {
    if (logoutTimerRef.current) clearTimeout(logoutTimerRef.current)
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
    if (warningTimerRef.current) clearTimeout(warningTimerRef.current)
    if (syncIntervalRef.current) clearInterval(syncIntervalRef.current)
    logoutTimerRef.current = null
    retryTimerRef.current = null
    warningTimerRef.current = null
    syncIntervalRef.current = null
  }, [])

  const performLogout = useCallback(
    async (
      reason: 'inactivity' | 'absolute' | 'unauthenticated' | 'revoked',
      options?: { broadcast?: boolean },
    ) => {
      if (loggingOutRef.current || !mountedRef.current) return
      loggingOutRef.current = true
      clearAllTimers()

      if (reason !== 'unauthenticated') {
        try {
          await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
        } catch {
          // Proceed cleanly — server rejects stale cookies anyway
        }
      }

      if (!mountedRef.current) return

      if (options?.broadcast !== false) {
        broadcastTabAuthEvent({
          type: 'logout',
          reason:
            reason === 'unauthenticated'
              ? 'manual'
              : reason === 'revoked'
                ? 'revoked'
                : reason,
          at: Date.now(),
          senderId: senderIdRef.current,
        })
      }

      if (reason === 'inactivity') {
        warning('Your session expired due to inactivity. Please log in again.')
        window.location.assign('/login?reason=inactivity_expired')
      } else if (reason === 'absolute') {
        warning('Your session reached its maximum duration. Please log in again.')
        window.location.assign('/login?reason=absolute_expired')
      } else if (reason === 'revoked') {
        warning('Your session was revoked. Please log in again.')
        window.location.assign('/login?reason=session_revoked')
      } else {
        window.location.assign('/login')
      }
    },
    [clearAllTimers, warning],
  )

  const scheduleAbsoluteWarning = useCallback(
    (msUntilDeadline: number, syncFn: () => void) => {
      if (warningTimerRef.current) clearTimeout(warningTimerRef.current)
      if (warningShownRef.current) return

      const msUntilWarning = msUntilDeadline - WARNING_BEFORE_EXPIRY_MS
      if (msUntilWarning <= 0) {
        void (async () => {
          const refreshed = await tryBackgroundRefresh()
          if (refreshed && mountedRef.current && !loggingOutRef.current) {
            warningShownRef.current = false
            syncFn()
            return
          }
          if (!mountedRef.current || loggingOutRef.current || warningShownRef.current) return
          warningShownRef.current = true
          warning(
            `Your session will expire in ${Math.max(1, Math.ceil(msUntilDeadline / 60_000))} minute(s). ` +
              'Please save your work and log in again soon.',
          )
        })()
        return
      }

      if (msUntilWarning > MAX_TIMEOUT_MS) {
        warningTimerRef.current = setTimeout(() => {
          if (!loggingOutRef.current && mountedRef.current) {
            syncFn()
          }
        }, MAX_TIMEOUT_MS)
        return
      }

      warningTimerRef.current = setTimeout(() => {
        if (!loggingOutRef.current && mountedRef.current && !warningShownRef.current) {
          void (async () => {
            const refreshed = await tryBackgroundRefresh()
            if (refreshed && mountedRef.current && !loggingOutRef.current) {
              warningShownRef.current = false
              syncFn()
              return
            }
            if (!mountedRef.current || loggingOutRef.current || warningShownRef.current) return
            warningShownRef.current = true
            const now = Date.now()
            const absoluteDeadline = absoluteDeadlineRef.current
            const remaining = absoluteDeadline ? Math.max(0, absoluteDeadline - now) : 0
            const remainMins = Math.max(1, Math.ceil(remaining / 60_000))
            warning(
              `Your session will expire in ${remainMins} minute(s). ` +
                'Please save your work and log in again soon.',
            )
          })()
        }
      }, msUntilWarning)
    },
    [tryBackgroundRefresh, warning],
  )

  const scheduleLogoutTimer = useCallback((delayMs: number, syncFn: () => void) => {
    if (logoutTimerRef.current) clearTimeout(logoutTimerRef.current)
    logoutTimerRef.current = null

    if (delayMs <= 0) {
      syncFn()
      return
    }

    logoutTimerRef.current = setTimeout(syncFn, Math.min(delayMs, MAX_TIMEOUT_MS))
  }, [])

  const applyActivePayload = useCallback(
    (data: SessionStatusPayload, syncFn: () => void) => {
      consecutiveFailuresRef.current = 0
      if (retryTimerRef.current) {
        clearTimeout(retryTimerRef.current)
        retryTimerRef.current = null
      }

      if (typeof data.idleTimeoutMs === 'number') {
        idleTimeoutRef.current = data.idleTimeoutMs
      }
      if (
        typeof data.idleTimeoutMs === 'number' &&
        data.idleTimeoutMs > 0 &&
        typeof data.msUntilIdleExpiry === 'number'
      ) {
        const serverIdleAgeMs = Math.max(0, data.idleTimeoutMs - data.msUntilIdleExpiry)
        lastServerPingAtRef.current = Date.now() - serverIdleAgeMs
      }

      if (data.msUntilAbsoluteExpiry != null) {
        const newDeadline = Date.now() + data.msUntilAbsoluteExpiry
        if (
          absoluteDeadlineRef.current === null ||
          newDeadline < absoluteDeadlineRef.current
        ) {
          absoluteDeadlineRef.current = newDeadline
        }
        scheduleAbsoluteWarning(data.msUntilAbsoluteExpiry, syncFn)
      } else {
        absoluteDeadlineRef.current = null
      }

      // Neither idle nor absolute timeout active — clear expiry timers
      if (idleTimeoutRef.current === 0 && data.msUntilAbsoluteExpiry == null) {
        if (logoutTimerRef.current) clearTimeout(logoutTimerRef.current)
        logoutTimerRef.current = null
        return
      }

      const msRemaining =
        data.msUntilExpiry ??
        data.msUntilIdleExpiry ??
        data.msUntilAbsoluteExpiry ??
        idleTimeoutRef.current

      if (msRemaining != null) {
        scheduleLogoutTimer(Math.max(0, msRemaining - EXPIRY_GRACE_MS), syncFn)
      }
    },
    [scheduleAbsoluteWarning, scheduleLogoutTimer],
  )

  const syncWithServerRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    syncWithServerRef.current = async () => {
      if (loggingOutRef.current || !mountedRef.current) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return

      try {
        const res = await fetch('/api/auth/session-status', {
          credentials: 'same-origin',
          cache: 'no-store',
        })
        if (!mountedRef.current || loggingOutRef.current) return

        let data: SessionStatusPayload | null = null
        if (res.ok) {
          data = (await res.json()) as SessionStatusPayload
        }

        const decision = classifySessionStatusResponse(res.ok, res.status, data)

        if (
          decision.action === 'logout_inactivity' ||
          decision.action === 'logout_absolute' ||
          decision.action === 'redirect_unauthenticated'
        ) {
          const refreshed = await tryBackgroundRefresh()
          if (refreshed && mountedRef.current && !loggingOutRef.current) {
            const retryRes = await fetch('/api/auth/session-status', {
              credentials: 'same-origin',
              cache: 'no-store',
            })
            if (retryRes.ok) {
              const retryData = (await retryRes.json()) as SessionStatusPayload
              const retryDecision = classifySessionStatusResponse(retryRes.ok, retryRes.status, retryData)
              if (retryDecision.action === 'active') {
                warningShownRef.current = false
                applyActivePayload(retryData, () => void syncWithServerRef.current())
                return
              }
            }
          }
          if (decision.action === 'logout_inactivity') {
            await performLogout('inactivity')
          } else if (decision.action === 'logout_absolute') {
            await performLogout('absolute')
          } else {
            await performLogout('unauthenticated')
          }
          return
        }
        if (decision.action === 'transient_error' || !data) {
          // Transient 502/503/network drop (e.g. Docker container restart):
          // preserve the current session and retry with gentle backoff.
          consecutiveFailuresRef.current += 1
          const delay = Math.min(
            MAX_RETRY_BACKOFF_MS,
            10_000 * Math.pow(2, Math.min(3, consecutiveFailuresRef.current - 1)),
          )
          if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
          retryTimerRef.current = setTimeout(() => {
            void syncWithServerRef.current()
          }, delay)
          return
        }

        applyActivePayload(data, () => {
          void syncWithServerRef.current()
        })
      } catch {
        if (!mountedRef.current || loggingOutRef.current) return
        consecutiveFailuresRef.current += 1
        const delay = Math.min(
          MAX_RETRY_BACKOFF_MS,
          10_000 * Math.pow(2, Math.min(3, consecutiveFailuresRef.current - 1)),
        )
        if (retryTimerRef.current) clearTimeout(retryTimerRef.current)
        retryTimerRef.current = setTimeout(() => {
          void syncWithServerRef.current()
        }, delay)
      }
    }
  }, [applyActivePayload, performLogout])

  const resetLocalIdleCountdown = useCallback(() => {
    if (loggingOutRef.current || !mountedRef.current) return

    const now = Date.now()
    const absoluteDeadline = absoluteDeadlineRef.current
    const msUntilAbsolute = absoluteDeadline != null ? absoluteDeadline - now : Infinity

    const idleMs = idleTimeoutRef.current
    const msUntilIdle = idleMs > 0 ? idleMs - EXPIRY_GRACE_MS : Infinity

    if (msUntilIdle === Infinity && msUntilAbsolute === Infinity) return

    const msUntilNext = Math.min(msUntilIdle, msUntilAbsolute - EXPIRY_GRACE_MS)
    scheduleLogoutTimer(Math.max(0, msUntilNext), () => {
      void syncWithServerRef.current()
    })
  }, [scheduleLogoutTimer])

  const flushServerActivityPing = useCallback(async () => {
    if (loggingOutRef.current || !mountedRef.current || pingInFlightRef.current) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return

    pingInFlightRef.current = true
    lastServerPingAtRef.current = Date.now()

    try {
      const res = await fetch('/api/auth/session-status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify({ userActive: true }),
      })
      if (!mountedRef.current || loggingOutRef.current) return

      let data: SessionStatusPayload | null = null
      if (res.ok) {
        data = (await res.json()) as SessionStatusPayload
      }

      const decision = classifySessionStatusResponse(res.ok, res.status, data)
      if (decision.action === 'logout_inactivity') {
        await performLogout('inactivity')
      } else if (decision.action === 'logout_absolute') {
        await performLogout('absolute')
      } else if (decision.action === 'redirect_unauthenticated') {
        await performLogout('unauthenticated')
      } else if (decision.action === 'active' && data) {
        applyActivePayload(data, () => {
          void syncWithServerRef.current()
        })
      }
    } catch {
      // Transient failure — retry on next genuine user interaction or periodic sync
    } finally {
      pingInFlightRef.current = false
    }
  }, [applyActivePayload, performLogout])

  const handleActivity = useCallback(() => {
    if (loggingOutRef.current || !mountedRef.current) return

    const now = Date.now()
    if (now - lastLocalResetAtRef.current >= LOCAL_ACTIVITY_THROTTLE_MS) {
      lastLocalResetAtRef.current = now
      resetLocalIdleCountdown()
    }

    if (now - lastTabBroadcastAtRef.current >= TAB_ACTIVITY_BROADCAST_THROTTLE_MS) {
      lastTabBroadcastAtRef.current = now
      broadcastTabAuthEvent({
        type: 'activity',
        at: now,
        senderId: senderIdRef.current,
      })
    }

    const keepAliveInterval = getClientKeepAliveIntervalMs(idleTimeoutRef.current)
    if (keepAliveInterval > 0 && now - lastServerPingAtRef.current >= keepAliveInterval) {
      void flushServerActivityPing()
    }
  }, [flushServerActivityPing, resetLocalIdleCountdown])

  useEffect(() => {
    mountedRef.current = true
    loggingOutRef.current = false
    warningShownRef.current = false
    lastServerPingAtRef.current = Date.now()

    const unsubscribeTabs = subscribeTabAuthEvents(senderIdRef.current, (event) => {
      if (!mountedRef.current || loggingOutRef.current) return
      if (event.type === 'activity') {
        lastServerPingAtRef.current = Math.max(lastServerPingAtRef.current, event.at)
        resetLocalIdleCountdown()
        return
      }
      if (event.type === 'logout') {
        const mappedReason =
          event.reason === 'inactivity'
            ? 'inactivity'
            : event.reason === 'absolute'
              ? 'absolute'
              : event.reason === 'revoked'
                ? 'revoked'
                : 'unauthenticated'
        void performLogout(mappedReason, { broadcast: false })
      }
    })

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        const absoluteDeadline = absoluteDeadlineRef.current
        if (absoluteDeadline !== null && Date.now() >= absoluteDeadline) {
          void performLogout('absolute')
          return
        }
        void syncWithServerRef.current()
      }
    }

    const handleOnline = () => {
      void syncWithServerRef.current()
    }

    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('online', handleOnline)
    ACTIVITY_EVENTS.forEach((ev) => {
      document.addEventListener(ev, handleActivity, { passive: true })
    })

    void syncWithServerRef.current()

    syncIntervalRef.current = setInterval(() => {
      if (document.visibilityState === 'visible') {
        void syncWithServerRef.current()
      }
    }, SERVER_SYNC_INTERVAL_MS)

    return () => {
      mountedRef.current = false
      clearAllTimers()
      unsubscribeTabs()
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('online', handleOnline)
      ACTIVITY_EVENTS.forEach((ev) => {
        document.removeEventListener(ev, handleActivity)
      })
    }
  }, [clearAllTimers, handleActivity, performLogout, resetLocalIdleCountdown])

  return null
}
