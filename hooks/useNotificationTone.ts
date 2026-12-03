'use client'

/**
 * hooks/useNotificationTone.ts
 *
 * Watches the unread notification count and plays the Turn Tone chime
 * whenever the count increases — indicating a new notification has arrived.
 *
 * DESIGN
 * ──────────────────────────────────────────────────────────────────────────
 * - Wraps useUnreadCount so the count is fetched in one place (AppHeader
 *   already calls useUnreadCount; this hook replaces that call there).
 * - Skips the tone on the very first count read (mount) to avoid playing
 *   a sound on every page load for existing unread notifications.
 * - Reads tone preferences (enabled, volume) live from ThemeContext so
 *   changes on the Profile page take effect immediately without a reload.
 * - Tone failure NEVER throws, NEVER affects notifications or other UI.
 * - If the browser has not had a user interaction yet, the AudioContext
 *   will be suspended and the tone is silently skipped for that event.
 *   Subsequent events after interaction will play correctly.
 * - Does NOT play for duplicate/repeated counts (only strict increases).
 *
 * USAGE (AppHeader)
 * ──────────────────────────────────────────────────────────────────────────
 *   const unreadCount = useNotificationTone()
 *   // identical return value to useUnreadCount — drop-in replacement
 */

import { useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useUnreadCount } from '@/hooks/useUnreadCount'
import { useAppearance } from '@/hooks/useAppearance'
import { playTone } from '@/lib/tonePlayer'

function isDesktopHost(): boolean {
  if (typeof navigator === 'undefined') return false
  return navigator.userAgent.includes('LifeFlowDesktop')
}

async function showDesktopOsNotification(onOpenNotifications: () => void): Promise<void> {
  if (typeof window === 'undefined' || !('Notification' in window)) return
  try {
    if (window.localStorage.getItem('lifeflow_desktop_push_enabled') === 'false') return
    let perm = Notification.permission
    if (perm === 'default') {
      perm = await Notification.requestPermission()
    }
    if (perm !== 'granted') return

    const res = await fetch('/api/notifications?unread=true&limit=1', {
      credentials: 'same-origin',
      cache:       'no-store',
    })
    if (!res.ok) return
    const data = await res.json() as {
      notifications?: Array<{ _id: string; title: string; message?: string }>
    }
    const latest = data.notifications?.[0]
    if (!latest?.title) return

    const n = new Notification(latest.title, {
      body: latest.message || 'Open LifeFlow to view',
      tag:  `lifeflow-${latest._id}`,
      icon: '/icons/icon-192.png',
    })
    n.onclick = () => {
      try {
        window.focus()
        onOpenNotifications()
      } catch {
        // ignore navigation errors
      }
    }
  } catch {
    // Non-fatal: never interrupt app state if OS notification fails
  }
}

export function useNotificationTone(): number {
  const router             = useRouter()
  const count              = useUnreadCount()
  const { appearance }     = useAppearance()
  const prevCountRef       = useRef<number | null>(null)  // null = not yet initialised

  useEffect(() => {
    // Skip tone on the initial mount read — we don't want a sound on every
    // page load just because there are pre-existing unread notifications.
    if (prevCountRef.current === null) {
      prevCountRef.current = count
      return
    }

    // Play tone and show desktop OS toast only when count strictly increases
    if (count > prevCountRef.current) {
      if (appearance.turnToneEnabled && appearance.turnToneVolume > 0) {
        void playTone(appearance.turnToneVolume)
      }
      if (isDesktopHost()) {
        void showDesktopOsNotification(() => router.push('/app/notifications'))
      }
    }

    prevCountRef.current = count
  }, [count, appearance.turnToneEnabled, appearance.turnToneVolume, router])

  return count
}
