'use client'

import { useEffect, useRef } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { sanitizeInternalDeepLink } from '@/lib/notifications/deep-link'

interface DesktopBridgeWindow extends Window {
  lifeflowDesktop?: {
    onNotificationNavigate?: (cb: (payload: { path?: string; notificationId?: string }) => void) => () => void
  }
}

async function markNotificationRead(notificationId?: string | null) {
  if (!notificationId || typeof notificationId !== 'string') return
  await fetch('/api/notifications', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: notificationId, read: true }),
  }).catch(() => undefined)
}

export function NotificationDeepLinkListener() {
  const router = useRouter()
  const searchParams = useSearchParams()
  const lastHandledRef = useRef<{ key: string; at: number } | null>(null)

  // Auto-mark notification read if opened via ?notifId=...
  useEffect(() => {
    const notifId = searchParams?.get('notifId')
    if (notifId) {
      void markNotificationRead(notifId)
    }
  }, [searchParams])

  useEffect(() => {
    function handleTarget(rawPath?: string | null, notificationId?: string | null) {
      const safePath = sanitizeInternalDeepLink(rawPath) ?? '/app/notifications'
      const dedupeKey = `${safePath}:${notificationId ?? ''}`
      const now = Date.now()
      if (lastHandledRef.current && lastHandledRef.current.key === dedupeKey && now - lastHandledRef.current.at < 1200) {
        return
      }
      lastHandledRef.current = { key: dedupeKey, at: now }
      void markNotificationRead(notificationId)
      router.push(safePath)
    }

    function onSwMessage(event: MessageEvent) {
      const data = event.data as { type?: string; path?: string; url?: string; notificationId?: string } | null
      if (data?.type === 'NOTIFICATION_CLICK') {
        handleTarget(data.path ?? data.url, data.notificationId)
      }
    }

    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onSwMessage)
    }

    const desktopUnsub =
      typeof window !== 'undefined'
        ? (window as DesktopBridgeWindow).lifeflowDesktop?.onNotificationNavigate?.((payload) => {
            handleTarget(payload?.path, payload?.notificationId)
          })
        : undefined

    return () => {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onSwMessage)
      }
      desktopUnsub?.()
    }
  }, [router])

  return null
}
