'use client'

/**
 * components/notifications/PushRegistrar.tsx
 *
 * Registers /sw.js (static file in /public) as the LifeFlow service worker.
 * Handles the full SW lifecycle: install, update detection, and the safe
 * update flow (show prompt → user confirms → send SKIP_WAITING → reload).
 *
 * CHANGES FROM PREVIOUS VERSION
 * ──────────────────────────────
 * • Registers /public/sw.js (static path) instead of the webpack Worker bundle
 *   (lib/service-worker.js). The static path is more reliable across browsers,
 *   does not require webpack Worker plugin support, and is required for proper
 *   app-shell caching (webpack Workers cannot intercept navigation fetches).
 * • Listens for SW updatefound events and notifies the user via toast.
 * • Sends SKIP_WAITING after user-initiated update confirmation.
 * • Listens for BACKGROUND_SYNC_READY messages from the SW to trigger the
 *   sync engine (progressive enhancement only — not required for correctness).
 *
 * SECURITY
 * ────────
 * • Does NOT request Notification.permission automatically.
 * • Does NOT subscribe to push automatically.
 * • Does NOT store any user data.
 * • Does NOT run if the browser doesn't support service workers.
 */

import { useEffect, useRef } from 'react'
import { useToast } from '@/components/ui/Toast'
import { triggerSync } from '@/lib/sync/engine'

export function PushRegistrar() {
  const { info } = useToast()
  const updateReadyRef = useRef<ServiceWorkerRegistration | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    if (!('serviceWorker' in navigator)) return

    // Online-only desktop client: disable PWA service worker caching in Electron
    // so connectivity failures fall back to Electron's online-only error view.
    if (navigator.userAgent.includes('LifeFlowDesktop')) {
      void navigator.serviceWorker.getRegistrations().then((regs) => {
        for (const reg of regs) void reg.unregister()
      })
      return
    }

    let mounted = true
    const handleSwMessage = (event: MessageEvent) => {
      if (!event.data) return
      if (event.data.type === 'BACKGROUND_SYNC_READY') {
        // SW signalled that a background sync should run.
        // Delegate to the sync engine (not the SW) for correctness.
        void triggerSync()
      }
    }

    async function register() {
      try {
        // In development (next dev / Turbopack), chunk filenames like *_._.js do
        // not change on edit. Purge any stale app-shell/static caches so SSR
        // HTML and client chunks never drift out of sync and cause hydration errors.
        if (process.env.NODE_ENV === 'development' && 'caches' in window) {
          const keys = await caches.keys()
          await Promise.all(
            keys
              .filter((k) => k.startsWith('lifeflow-'))
              .map((k) => caches.delete(k)),
          )
        }

        // Register the static service worker from /public/sw.js
        // This allows the SW to control navigation requests for app-shell caching.
        const registration = await navigator.serviceWorker.register('/sw.js', {
          scope:          '/',
          updateViaCache: 'none',
        })

        if (!mounted) return

        // Trigger an update check so users always get the latest SW quickly.
        registration.update().catch(() => undefined)

        // If the user already granted browser notifications and has an active
        // PushManager subscription, silently keep the backend record synced.
        if (
          typeof Notification !== 'undefined' &&
          Notification.permission === 'granted' &&
          'pushManager' in registration
        ) {
          void registration.pushManager
            .getSubscription()
            .then((existingSub) => {
              if (!existingSub) return
              const json = existingSub.toJSON()
              if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) return
              return fetch('/api/push-subscription', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  endpoint: json.endpoint,
                  expirationTime: json.expirationTime ?? null,
                  keys: json.keys,
                }),
              })
            })
            .catch(() => undefined)
        }

        // If an updated SW is already waiting in development, activate it immediately.
        if (process.env.NODE_ENV === 'development' && registration.waiting) {
          registration.waiting.postMessage({ type: 'SKIP_WAITING' })
        }

        // ── Update detection ─────────────────────────────────────────────
        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing
          if (!newWorker) return

          newWorker.addEventListener('statechange', () => {
            if (
              newWorker.state === 'installed' &&
              navigator.serviceWorker.controller
            ) {
              if (process.env.NODE_ENV === 'development') {
                newWorker.postMessage({ type: 'SKIP_WAITING' })
                return
              }
              // A new SW version is installed and waiting.
              // Store the registration so the user can trigger the update.
              updateReadyRef.current = registration

              // Notify the user non-intrusively via a toast.
              info('LifeFlow update ready — refresh to apply.')
            }
          })
        })

        // ── BACKGROUND_SYNC_READY message from SW ────────────────────────
        navigator.serviceWorker.addEventListener('message', handleSwMessage)

      } catch (err) {
        // SW registration failures are non-fatal. The app works without it.
        if (process.env.NODE_ENV === 'development') {
          console.debug('[PushRegistrar] SW registration failed:', err)
        }
      }
    }

    void register()

    return () => {
      mounted = false
      navigator.serviceWorker.removeEventListener('message', handleSwMessage)
    }
  }, [info])

  // Nothing rendered — side-effect only.
  return null
}

/**
 * Call this when the user explicitly requests applying the pending SW update.
 * Sends SKIP_WAITING to the waiting SW, then reloads the page once the new
 * SW has activated and claimed the client.
 *
 * Export so the SyncStatusBar "Update available" button can call it.
 */
export function applyPendingUpdate(registration: ServiceWorkerRegistration): void {
  const waiting = registration.waiting
  if (!waiting) return

  // Reload the page once the new SW activates
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    window.location.reload()
  }, { once: true })

  waiting.postMessage({ type: 'SKIP_WAITING' })
}
