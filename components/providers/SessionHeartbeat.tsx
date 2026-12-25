'use client'

import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { broadcastTabAuthEvent } from '@/lib/auth/session-sync'
import type { ModuleName } from '@/models/ModuleEvent'

const HEARTBEAT_INTERVAL_MS = 60_000
const ACTIVE_INTERACTION_WINDOW_MS = 90_000
const TAB_SESSION_KEY = 'lf_tab_session_id'

const PATH_TO_MODULE: Array<[string, ModuleName]> = [
  ['/app/notes', 'notes'],
  ['/app/tasks', 'tasks'],
  ['/app/habits', 'habits'],
  ['/app/projects', 'projects'],
  ['/app/expenses', 'expenses'],
  ['/app/subscriptions', 'subscriptions'],
]

function resolveModule(pathname: string): ModuleName | 'general' {
  for (const [prefix, mod] of PATH_TO_MODULE) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return mod
    }
  }
  return 'general'
}

function detectClientPlatform(): { platform: 'web' | 'desktop'; appVersion: string | null } {
  if (typeof window === 'undefined') return { platform: 'web', appVersion: null }
  const ua = navigator.userAgent || ''
  const deskMatch = ua.match(/LifeFlowDesktop\/([0-9.]+)/i)
  const hasDeskBridge = Boolean((window as unknown as Record<string, unknown>).lifeflowDesktop)
  if (deskMatch || hasDeskBridge) {
    return { platform: 'desktop', appVersion: deskMatch?.[1] ?? null }
  }
  return { platform: 'web', appVersion: null }
}

function getOrCreateTabSessionId(): string | null {
  if (typeof window === 'undefined') return null
  try {
    const existing = window.sessionStorage.getItem(TAB_SESSION_KEY)
    if (existing && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(existing)) {
      return existing
    }
    const id = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
          const r = (Math.random() * 16) | 0
          return (c === 'x' ? r : (r & 0x3) | 0x8).toString(16)
        })
    window.sessionStorage.setItem(TAB_SESSION_KEY, id)
    return id
  } catch {
    return null
  }
}

export function SessionHeartbeat() {
  const pathname = usePathname()
  const { warning } = useToast()
  const revokedRef = useRef(false)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const lastInteractionAtRef = useRef<number>(0)
  const moduleName = resolveModule(pathname)

  useEffect(() => {
    lastInteractionAtRef.current = Date.now()
    const markInteraction = () => {
      lastInteractionAtRef.current = Date.now()
    }
    const events: Array<keyof DocumentEventMap> = ['pointerdown', 'keydown', 'touchstart', 'scroll']
    events.forEach((ev) => document.addEventListener(ev, markInteraction, { passive: true }))
    return () => {
      events.forEach((ev) => document.removeEventListener(ev, markInteraction))
    }
  }, [])

  useEffect(() => {
    if (!pathname.startsWith('/app') || revokedRef.current) return
    const sessionId = getOrCreateTabSessionId()
    if (!sessionId) return
    const activeSessionId: string = sessionId

    let cancelled = false
    let inFlight = false
    const controller = new AbortController()

    async function sendHeartbeat() {
      if (cancelled || revokedRef.current || inFlight) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return

      inFlight = true
      const userActive = Date.now() - lastInteractionAtRef.current <= ACTIVE_INTERACTION_WINDOW_MS
      const client = detectClientPlatform()

      try {
        const res = await fetch('/api/module-heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          signal: controller.signal,
          body: JSON.stringify({
            module: moduleName,
            currentRoute: pathname,
            sessionId: activeSessionId,
            userActive,
            platform: client.platform,
            appVersion: client.appVersion,
          }),
        })

        if (res.status === 410 && !revokedRef.current) {
          revokedRef.current = true
          if (intervalRef.current) clearInterval(intervalRef.current)
          const [{ clearActiveUser }, { teardownSyncEngine }] = await Promise.all([
            import('@/lib/sync/account-guard'),
            import('@/lib/sync/engine'),
          ])
          teardownSyncEngine()
          clearActiveUser()
          await fetch('/api/auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ sessionId: activeSessionId }),
          }).catch(() => undefined)
          broadcastTabAuthEvent({
            type: 'logout',
            reason: 'revoked',
            at: Date.now(),
            senderId: activeSessionId,
          })
          warning('Your session was revoked by an administrator. Please log in again.')
          window.location.assign('/login?reason=session_revoked')
        }
      } catch {
        // Non-fatal network error or abort — retry on next interval
      } finally {
        inFlight = false
      }
    }

    void sendHeartbeat()
    intervalRef.current = setInterval(() => {
      void sendHeartbeat()
    }, HEARTBEAT_INTERVAL_MS)

    return () => {
      cancelled = true
      controller.abort()
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
    }
  }, [moduleName, pathname, warning])

  return null
}
