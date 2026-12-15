'use client'

import { useEffect, useState } from 'react'
import { Bell, CheckCircle2, Monitor, ShieldAlert, X } from 'lucide-react'
import { useToast } from '@/components/ui/Toast'

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  const buffer = new ArrayBuffer(raw.length)
  const output = new Uint8Array(buffer)
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i)
  }
  return output
}

const WEB_DISMISS_KEY = 'lf_web_notif_onboarding_dismissed'
const DESKTOP_DISMISS_KEY = 'lf_desktop_notif_onboarding_dismissed'

export function NotificationPermissionOnboarding() {
  const { success, error: toastError } = useToast()
  const [mode, setMode] = useState<'none' | 'web' | 'desktop'>('none')
  const [busy, setBusy] = useState(false)
  const [deniedHelp, setDeniedHelp] = useState<string | null>(null)

  useEffect(() => {
    if (typeof window === 'undefined') return
    const isDesktop = navigator.userAgent.includes('LifeFlowDesktop')

    if (isDesktop) {
      if (window.localStorage.getItem(DESKTOP_DISMISS_KEY) === '1') return
      void (async () => {
        try {
          const [bridgeRes, meRes] = await Promise.all([
            fetch('/api/desktop/bridge/notifications'),
            fetch('/api/auth/me'),
          ])
          if (!bridgeRes.ok || !meRes.ok) return
          const bridge = (await bridgeRes.json()) as {
            supported?: boolean
            deviceRegistered?: boolean
          }
          const me = (await meRes.json()) as {
            user?: { notificationPreferences?: { desktopPushEnabled?: boolean } }
          }
          const prefEnabled = me.user?.notificationPreferences?.desktopPushEnabled
          if (!bridge.deviceRegistered || prefEnabled === undefined) {
            setMode('desktop')
          }
        } catch {
          // Non-fatal
        }
      })()
      return
    }

    // Website mode: never prompt automatically; only show card if permission === 'default'
    if (window.localStorage.getItem(WEB_DISMISS_KEY) === '1') return
    if (
      !('Notification' in window) ||
      !('serviceWorker' in navigator) ||
      !('PushManager' in window) ||
      !window.isSecureContext
    ) {
      return
    }
    if (Notification.permission !== 'default') return

    void fetch('/api/notifications/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((cfg: { configured?: boolean } | null) => {
        if (cfg?.configured) {
          setMode('web')
        }
      })
      .catch(() => undefined)
  }, [])

  if (mode === 'none') return null

  async function handleEnableWeb() {
    if (busy) return
    setBusy(true)
    setDeniedHelp(null)
    try {
      const cfgRes = await fetch('/api/notifications/config')
      if (!cfgRes.ok) throw new Error('Push configuration unavailable')
      const cfg = (await cfgRes.json()) as { configured?: boolean; vapidPublicKey?: string | null }
      if (!cfg.configured || !cfg.vapidPublicKey) {
        toastError('Web Push is not configured on this server yet.')
        return
      }

      const permission = await Notification.requestPermission()
      if (permission === 'denied') {
        window.localStorage.setItem(WEB_DISMISS_KEY, '1')
        setDeniedHelp(
          'Browser notifications were blocked. You can enable them anytime in your browser site settings and then activate Web Push in Profile → Notifications.',
        )
        return
      }
      if (permission !== 'granted') return

      const reg = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      })
      await navigator.serviceWorker.ready
      let sub = await reg.pushManager.getSubscription()
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(cfg.vapidPublicKey),
        })
      }
      const serialised = JSON.parse(JSON.stringify(sub)) as {
        endpoint: string
        expirationTime: number | null
        keys: { p256dh: string; auth: string }
      }
      const saveRes = await fetch('/api/push-subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(serialised),
      })
      if (!saveRes.ok) throw new Error('Failed to register push subscription')

      await fetch('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notificationPreferences: { pushAndInAppEnabled: true, browserPushEnabled: true },
        }),
      }).catch(() => undefined)

      window.localStorage.setItem(WEB_DISMISS_KEY, '1')
      setMode('none')
      success('Website notifications enabled')
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Unable to enable notifications')
    } finally {
      setBusy(false)
    }
  }

  async function handleEnableDesktop() {
    if (busy) return
    setBusy(true)
    setDeniedHelp(null)
    try {
      const res = await fetch('/api/desktop/bridge/notifications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'opt-in' }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        supported?: boolean
        deviceRegistered?: boolean
      }
      if (!data.supported) {
        setDeniedHelp(
          'Windows notifications are disabled or unsupported in your OS settings. Open Windows Settings → System → Notifications and allow LifeFlow.',
        )
        return
      }
      if (!data.ok || !data.deviceRegistered) {
        throw new Error('Could not register Windows Desktop with backend. Check your connection and try again.')
      }

      await fetch('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          notificationPreferences: { pushAndInAppEnabled: true, desktopPushEnabled: true },
        }),
      }).catch(() => undefined)

      window.localStorage.setItem(DESKTOP_DISMISS_KEY, '1')
      setMode('none')
      success('Windows Desktop notifications enabled')
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Unable to enable desktop notifications')
    } finally {
      setBusy(false)
    }
  }

  function handleNotNow() {
    if (mode === 'desktop') {
      window.localStorage.setItem(DESKTOP_DISMISS_KEY, '1')
      void fetch('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notificationPreferences: { desktopPushEnabled: false } }),
      }).catch(() => undefined)
    } else {
      window.localStorage.setItem(WEB_DISMISS_KEY, '1')
    }
    setMode('none')
  }

  return (
    <div className="fixed bottom-20 lg:bottom-6 right-4 left-4 sm:left-auto sm:max-w-md z-50">
      <div
        className="rounded-2xl border p-4 shadow-xl backdrop-blur-xl space-y-3"
        style={{
          background: 'var(--surface-elevated, var(--surface))',
          borderColor: 'var(--border-subtle)',
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="w-9 h-9 rounded-xl flex items-center justify-center flex-shrink-0"
              style={{ background: 'rgba(37, 99, 235, 0.12)', color: '#2563EB' }}
            >
              {mode === 'desktop' ? <Monitor size={18} /> : <Bell size={18} />}
            </div>
            <div>
              <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {mode === 'desktop' ? 'Enable Windows Notifications' : 'Stay Updated with Notifications'}
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {mode === 'desktop'
                  ? 'Task reminders, habits, deadlines, and security alerts in Windows Notification Center.'
                  : 'Get instant reminders for tasks, habits, deadlines, and account security.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleNotNow}
            aria-label="Dismiss notification prompt"
            className="p-1 rounded-lg opacity-70 hover:opacity-100"
            style={{ color: 'var(--text-muted)' }}
          >
            <X size={15} />
          </button>
        </div>

        {deniedHelp && (
          <div
            className="rounded-xl border px-3 py-2 text-[11px] flex items-start gap-2"
            style={{
              borderColor: 'rgba(239, 68, 68, 0.35)',
              background: 'rgba(239, 68, 68, 0.08)',
              color: 'var(--text-primary)',
            }}
          >
            <ShieldAlert size={14} className="mt-0.5 flex-shrink-0 text-red-500" />
            <span>{deniedHelp}</span>
          </div>
        )}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={handleNotNow}
            disabled={busy}
            className="px-3 py-1.5 rounded-xl text-[12px] font-medium border"
            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-secondary)' }}
          >
            Not Now
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void (mode === 'desktop' ? handleEnableDesktop() : handleEnableWeb())}
            className="px-3.5 py-1.5 rounded-xl text-[12px] font-semibold text-white flex items-center gap-1.5"
            style={{ background: '#2563EB' }}
          >
            <CheckCircle2 size={14} />
            {busy ? 'Enabling…' : mode === 'desktop' ? 'Allow Notifications' : 'Enable Notifications'}
          </button>
        </div>
      </div>
    </div>
  )
}
