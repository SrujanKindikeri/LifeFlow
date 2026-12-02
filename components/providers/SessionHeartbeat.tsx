'use client'

import { useEffect, useRef } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { useToast } from '@/components/ui/Toast'
import { clearActiveUser } from '@/lib/sync/account-guard'
import { teardownSyncEngine } from '@/lib/sync/engine'
import type { ModuleName } from '@/models/ModuleEvent'

const HEARTBEAT_INTERVAL_MS = 60_000
const TAB_SESSION_KEY = 'lf_tab_session_id'

const PATH_TO_MODULE: Array<[string, ModuleName]> = [
  ['/app/notes', 'notes'],
  ['/app/tasks', 'tasks'],
  ['/app/habits', 'habits'],
  ['/app/projects', 'projects'],
  ['/app/expenses', 'expenses'],
  ['/app/subscriptions', 'subscriptions'],
]

function resolveModule(pathname: string): ModuleName | null {
  for (const [prefix, mod] of PATH_TO_MODULE) {
    if (pathname === prefix || pathname.startsWith(`${prefix}/`)) {
      return mod
    }
  }
  return null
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
  const router = useRouter()
  const { warning } = useToast()
  const revokedRef = useRef(false)
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const moduleName = resolveModule(pathname)

  useEffect(() => {
    if (!moduleName || revokedRef.current) return
    const sessionId = getOrCreateTabSessionId()
    if (!sessionId) return

    let cancelled = false

    async function sendHeartbeat() {
      if (cancelled || revokedRef.current) return
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return

      try {
        const res = await fetch('/api/module-heartbeat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'same-origin',
          body: JSON.stringify({ module: moduleName, sessionId }),
        })

        if (res.status === 410 && !revokedRef.current) {
          revokedRef.current = true
          if (intervalRef.current) clearInterval(intervalRef.current)
          teardownSyncEngine()
          clearActiveUser()
          await fetch('/api/auth/logout', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ sessionId }),
          }).catch(() => undefined)
          warning('Your session was revoked by an administrator. Please log in again.')
          router.replace('/login?reason=session_revoked')
        }
      } catch {
        // Non-fatal network error — retry on next interval
      }
    }

    void sendHeartbeat()
    intervalRef.current = setInterval(() => {
      void sendHeartbeat()
    }, HEARTBEAT_INTERVAL_MS)

    return () => {
      cancelled = true
      if (intervalRef.current) {
        clearInterval(intervalRef.current)
        intervalRef.current = null
      }
    }
  }, [moduleName, router, warning])

  return null
}
