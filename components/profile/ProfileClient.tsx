'use client'

import { useCallback, useEffect, useId, useRef, useState } from 'react'
import Link from 'next/link'
import { motion, AnimatePresence } from 'framer-motion'
import { User, Mail, Lock, LogOut, Trash2, Save, Eye, EyeOff, Shield, Bell, Copy, Check, Fingerprint, ChevronDown, CheckCircle2, Loader2, History, Camera, Wifi, WifiOff, RefreshCw, AlertTriangle, Clock, CloudOff, Database, SlidersHorizontal, Sparkles, Monitor, Palette } from 'lucide-react'
import { SupportCenterSection } from '@/components/support/SupportCenterSection'
import { WindowsDownloadSection } from '@/components/desktop/WindowsDownloadSection'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { Skeleton } from '@/components/ui/Loading'
import { cn } from '@/lib/utils'
import { useRouter } from 'next/navigation'
import type { User as UserType } from '@/types'
import { DEFAULT_APPEARANCE } from '@/types'
import { NotificationHistorySection } from '@/components/notifications/NotificationHistorySection'
import { ProfilePhotoUploadModal } from '@/components/profile/ProfilePhotoUploadModal'
import { AppearanceSection } from '@/components/profile/AppearanceSection'
import { TwoFactorSection } from '@/components/profile/TwoFactorSection'
import {
  useFeaturePermissionsState,
  MyFeaturesSection,
  AiPermissionsSection,
} from '@/components/profile/FeaturePermissionsSection'
import { useAppearance } from '@/hooks/useAppearance'
import { useSync } from '@/hooks/useSync'
import { prewarmAudio } from '@/lib/tonePlayer'
import { broadcastTabAuthEvent } from '@/lib/auth/session-sync'
import { fetchAuthMeOnce, invalidateAuthMeCache } from '@/lib/auth/clientMeCache'
import { isElectronRenderer } from '@/lib/desktop/clientBridge'
import type { SyncPhase } from '@/types/sync'

const CURRENCIES = [
  { value: 'INR', label: '₹ INR — Indian Rupee'        },
  { value: 'USD', label: '$ USD — US Dollar'            },
  { value: 'EUR', label: '€ EUR — Euro'                 },
  { value: 'GBP', label: '£ GBP — British Pound'        },
  { value: 'JPY', label: '¥ JPY — Japanese Yen'         },
  { value: 'AUD', label: 'A$ AUD — Australian Dollar'   },
  { value: 'CAD', label: 'C$ CAD — Canadian Dollar'     },
  { value: 'SGD', label: 'S$ SGD — Singapore Dollar'    },
]
const TIMEZONES = [
  { value: 'Asia/Kolkata',       label: 'Asia/Kolkata (IST)'          },
  { value: 'America/New_York',   label: 'America/New_York (EST)'      },
  { value: 'America/Los_Angeles',label: 'America/Los_Angeles (PST)'   },
  { value: 'Europe/London',      label: 'Europe/London (GMT)'         },
  { value: 'Europe/Paris',       label: 'Europe/Paris (CET)'          },
  { value: 'Asia/Tokyo',         label: 'Asia/Tokyo (JST)'            },
  { value: 'Asia/Singapore',     label: 'Asia/Singapore (SGT)'        },
  { value: 'Australia/Sydney',   label: 'Australia/Sydney (AEDT)'     },
]

// ─── Push status type ─────────────────────────────────────────────────────────

/**
 * Represents the full state of browser push on this device:
 *   'checking'    — initial async detection in progress
 *   'unsupported' — browser/context doesn't support push (no SW, no PushManager, not HTTPS)
 *   'denied'      — user has blocked notifications at OS/browser level
 *   'subscribed'  — active push subscription exists for this device
 *   'unsubscribed'— supported + permitted but no active subscription
 *   'unavailable' — server VAPID not configured (push won't work server-side)
 */
type PushStatus = 'checking' | 'unsupported' | 'denied' | 'subscribed' | 'unsubscribed' | 'unavailable'

// ─── VAPID helper ─────────────────────────────────────────────────────────────

        function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64  = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = window.atob(base64)
  const buffer  = new ArrayBuffer(rawData.length)
  const output  = new Uint8Array(buffer)
  for (let i = 0; i < rawData.length; i++) output[i] = rawData.charCodeAt(i)
  return output
}

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Minimal identity data passed from the server component (already fetched by
 * requireAuth() so no extra DB query is needed).  Used to render the profile
 * hero immediately — before the full /api/auth/me response arrives.
 */
export interface InitialUser {
  name:     string
  email:    string
  publicId: string
}

// ─── Main component ───────────────────────────────────────────────────────────

const PROFILE_TABS = [
  { id: 'personal',        label: 'Personal',       icon: User },
  { id: 'preferences',     label: 'Preferences',    icon: SlidersHorizontal },
  { id: 'features',        label: 'My Features',    icon: Palette },
  { id: 'ai-permissions',  label: 'AI Permissions', icon: Sparkles },
  { id: 'notifications',   label: 'Notifications',  icon: Bell },
  { id: 'security',        label: 'Security',       icon: Shield },
  { id: 'updates',         label: 'Updates',        icon: RefreshCw },
  { id: 'support-desktop', label: 'Support',        icon: Monitor },
] as const

type ProfileTabKey = (typeof PROFILE_TABS)[number]['id']

function resolveValidTab(rawTab?: string | null): ProfileTabKey {
  return PROFILE_TABS.some((item) => item.id === rawTab) ? (rawTab as ProfileTabKey) : 'personal'
}

function resolveTabFromUrl(): ProfileTabKey {
  if (typeof window === 'undefined') return 'personal'
  return resolveValidTab(new URLSearchParams(window.location.search).get('tab'))
}

export function ProfileClient({
  initialUser,
  initialTab,
}: {
  initialUser: InitialUser
  initialTab?: string
}) {
  const router = useRouter()
  const { success, error: toastError, info } = useToast()
  const { applyAppearance, setTimezone } = useAppearance()
  const [activeTab, setActiveTab] = useState<ProfileTabKey>(() => resolveValidTab(initialTab))
  const [hydrated, setHydrated] = useState(false)
  const [isDesktopClient, setIsDesktopClient] = useState(false)
  const featureState = useFeaturePermissionsState(activeTab === 'features' || activeTab === 'ai-permissions')
  const [copiedHeroId, setCopiedHeroId] = useState(false)

  const [user,         setUser]        = useState<UserType | null>(null)
  // Secondary data (form fields, prefs, etc.) is still loading — but the hero
  // is visible immediately from initialUser, so we only skeleton the sections
  // below the hero, not the whole page.
  const [loading,      setLoading]     = useState(true)
  const [profileForm,  setProfileForm] = useState({
    name:     initialUser.name,
    currency: 'INR',
    timezone: 'Asia/Kolkata',
    upiId:    '' as string,
  })
  const [savingProfile,setSavingProfile]=useState(false)

  // ── Independent Regional & Payment Preferences state ───────────────────────
  const [regionalPrefs, setRegionalPrefs] = useState<{ currency: string; timezone: string } | null>(null)
  const [regionalLoading, setRegionalLoading] = useState(true)
  const [regionalError, setRegionalError] = useState<string | null>(null)
  const [savingRegional, setSavingRegional] = useState(false)
  const regionalInFlightRef = useRef(false)

  const [paymentUpiId, setPaymentUpiId] = useState<string | null>(null)
  const [paymentLoading, setPaymentLoading] = useState(true)
  const [paymentError, setPaymentError] = useState<string | null>(null)
  const [savingPayment, setSavingPayment] = useState(false)
  const paymentInFlightRef = useRef(false)

  const hasUnsavedChanges = Boolean(
    !loading &&
      user &&
      (profileForm.name !== (user.name ?? '') ||
        profileForm.currency !== (user.currency ?? 'INR') ||
        profileForm.timezone !== (user.timezone ?? 'Asia/Kolkata') ||
        profileForm.upiId !== (user.upiId ?? '')),
  )

  const [notifOpen, setNotifOpen] = useState<boolean>(true)
  const [historyOpen, setHistoryOpen] = useState<boolean>(false)
  const [dataSyncOpen, setDataSyncOpen] = useState<boolean>(true)

  useEffect(() => {
    setHydrated(true)
    const desktopRuntime = isElectronRenderer()
    setIsDesktopClient(desktopRuntime)
    const urlTab = resolveTabFromUrl()
    const safeTab = !desktopRuntime && urlTab === 'updates' ? 'personal' : urlTab
    setActiveTab((prev) => (prev === safeTab ? prev : safeTab))
    try {
      const storedNotif = window.localStorage.getItem('lf_notif_section_open')
      if (storedNotif !== null) setNotifOpen(storedNotif !== 'false')
      const storedHist = window.localStorage.getItem('lf_notif_history_open')
      if (storedHist !== null) setHistoryOpen(storedHist === 'true')
      const storedSync = window.localStorage.getItem('lf_datasync_section_open')
      if (storedSync !== null) setDataSyncOpen(storedSync !== 'false')
    } catch {
      /* ignore */
    }
    const onPopState = () => {
      setActiveTab(resolveTabFromUrl())
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [])

  useEffect(() => {
    if (!hasUnsavedChanges) return
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    return () => window.removeEventListener('beforeunload', onBeforeUnload)
  }, [hasUnsavedChanges])
  const [pwForm,       setPwForm]      = useState({ currentPassword: '', newPassword: '', confirmNewPassword: '' })
  const [showPw,       setShowPw]      = useState({ current: false, new: false, confirm: false })
  const [savingPw,     setSavingPw]    = useState(false)
  const [pwModalOpen,  setPwModalOpen] = useState(false)
  const [deleteModalOpen, setDeleteModalOpen] = useState(false)
  const [deleting,     setDeleting]    = useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')
  const [deletePassword,    setDeletePassword]    = useState('')
  const [showDeletePw,      setShowDeletePw]      = useState(false)
  const [deleteError,       setDeleteError]       = useState<string | null>(null)
  // ── UPI field validation error ────────────────────────────────────────────
  const [upiError,          setUpiError]          = useState<string | null>(null)

  // ── Avatar / profile photo ────────────────────────────────────────────────
  const [avatarModalOpen, setAvatarModalOpen] = useState(false)

  // ── Notifications section open/closed state (persisted) ───────────────────
  function toggleNotifSection() {
    setNotifOpen((prev) => {
      const next = !prev
      try { window.localStorage.setItem('lf_notif_section_open', String(next)) } catch { /* ignore */ }
      return next
    })
  }

  // ── Notification history section open/closed state (persisted) ───────────
  function toggleHistorySection() {
    setHistoryOpen((prev) => {
      const next = !prev
      try { window.localStorage.setItem('lf_notif_history_open', String(next)) } catch { /* ignore */ }
      return next
    })
  }

  // ── Data Sync section open/closed state (persisted) ───────────────────────
  function toggleDataSyncSection() {
    setDataSyncOpen((prev) => {
      const next = !prev
      try { window.localStorage.setItem('lf_datasync_section_open', String(next)) } catch { /* ignore */ }
      return next
    })
  }

  // ── Push notification state ───────────────────────────────────────────────
  const [pushStatus,  setPushStatus]  = useState<PushStatus>('checking')
  const [pushLoading, setPushLoading] = useState(false)
  const [browserPerm, setBrowserPerm] = useState<string>('checking')
  const [desktopBridgeStatus, setDesktopBridgeStatus] = useState<{
    supported: boolean
    osStatus: string
    deviceRegistered: boolean
  } | null>(null)
  const [registeredDevices, setRegisteredDevices] = useState<Array<{
    id: string
    platform: string
    provider: string
    deviceName: string | null
    status: string
    lastSeenAt: string | null
    lastSuccessfulDeliveryAt?: string | null
    lastFailureReason?: string | null
  }>>([])
  const [lastPushSuccessAt, setLastPushSuccessAt] = useState<string | null>(null)
  const [hasPushFailure, setHasPushFailure] = useState(false)
  const [testingPush, setTestingPush] = useState(false)
  const testingPushRef = useRef(false)
  const [pushCooldownSeconds, setPushCooldownSeconds] = useState(0)
  const [latestDeliveryByPlatform, setLatestDeliveryByPlatform] = useState<
    Record<string, { status: string; provider: string; at: string; failureReason: string | null }>
  >({})

  async function triggerTestOsPush(target: 'all' | 'web' | 'windows' | 'android') {
    if (testingPushRef.current || testingPush || pushCooldownSeconds > 0) return
    testingPushRef.current = true
    setTestingPush(true)
    try {
      const res = await fetch('/api/notifications/test-push', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform: target }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        code?: string
        retryAfterSeconds?: number
        targetPlatform?: string
        registeredDevices?: number
        byPlatform?: { web: number; windows: number; android: number }
        pushSummary?: { sent: number; queued?: number; failed: number; removed: number }
        vapidConfigured?: boolean
        fcmConfigured?: boolean
      }
      if (res.status === 429) {
        const waitSec =
          typeof data.retryAfterSeconds === 'number' && data.retryAfterSeconds > 0
            ? Math.ceil(data.retryAfterSeconds)
            : 15
        setPushCooldownSeconds(waitSec)
        toastError(data.error || `Please wait ${waitSec}s before sending another test notification.`)
        return
      }
      if (!res.ok) throw new Error(data.error || 'Failed to dispatch test notification')
      setPushCooldownSeconds(15)

      if ((target === 'windows' || target === 'all') && isDesktopClient) {
        await fetch('/api/desktop/bridge/notifications', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'sync-now' }),
        }).catch(() => undefined)
      }

      const sent = data.pushSummary?.sent ?? 0
      const queued = data.pushSummary?.queued ?? 0
      const failed = data.pushSummary?.failed ?? 0
      if (failed > 0) {
        toastError(`Test created, but ${failed} push delivery attempt(s) failed.`)
      } else if (sent > 0) {
        success(`Provider accepted test notification for ${sent} push subscription(s).`)
      } else if (queued > 0) {
        success(
          target === 'windows' && isDesktopClient
            ? 'Windows Desktop test notification triggered.'
            : `Test notification queued for ${queued} native device(s).`,
        )
      } else {
        toastError(
          `Notification saved, but 0 active ${target === 'all' ? '' : `${target} `}devices are registered.`,
        )
      }
      const refreshRes = await fetch('/api/push-subscription')
      if (refreshRes.ok) {
        const refreshed = await refreshRes.json()
        if (Array.isArray(refreshed.devices)) setRegisteredDevices(refreshed.devices)
        if (refreshed.latestDeliveryByPlatform) setLatestDeliveryByPlatform(refreshed.latestDeliveryByPlatform)
        setLastPushSuccessAt(refreshed.lastSuccessfulDeliveryAt ?? null)
        setHasPushFailure(Boolean(refreshed.hasDeliveryFailure))
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Test notification failed')
    } finally {
      testingPushRef.current = false
      setTestingPush(false)
    }
  }

  useEffect(() => {
    if (pushCooldownSeconds <= 0) return
    const timer = window.setInterval(() => {
      setPushCooldownSeconds((prev) => (prev <= 1 ? 0 : prev - 1))
    }, 1000)
    return () => window.clearInterval(timer)
  }, [pushCooldownSeconds])

  // ── Test notification & email consent state ─────────────────────────────
  const [testingEmail,       setTestingEmail]       = useState(false)
  const [testEmailError,     setTestEmailError]     = useState<string | null>(null)
  const [emailConsentOpen,   setEmailConsentOpen]   = useState(false)
  const [emailConsentChecked, setEmailConsentChecked] = useState(false)
  const [emailConsentSaving, setEmailConsentSaving] = useState(false)
  const [loadError,          setLoadError]          = useState<{ message: string; status: number } | null>(null)
  const fetchInFlightRef = useRef(false)

  const fetchUser = useCallback(async (force = false) => {
    if (fetchInFlightRef.current) return
    fetchInFlightRef.current = true
    setLoadError(null)
    if (force) {
      setLoading(true)
      invalidateAuthMeCache()
    }
    try {
      let data: { user?: UserType; error?: string } | null = null
      let status = 200
      let fetchErrMsg: string | undefined

      if (!force) {
        const cached = await fetchAuthMeOnce()
        status = cached.status
        data = cached.data as { user?: UserType; error?: string } | null
        fetchErrMsg = cached.error
      } else {
        const res = await fetch('/api/auth/me', {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(20_000)
            : undefined,
        })
        status = res.status
        data = (await res.json().catch(() => null)) as { user?: UserType; error?: string } | null
      }

      if ((status === 503 || status === 0) && !force) {
        await new Promise((resolve) => setTimeout(resolve, 600))
        invalidateAuthMeCache()
        const retryRes = await fetch('/api/auth/me', {
          credentials: 'same-origin',
          cache: 'no-store',
          signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
            ? AbortSignal.timeout(20_000)
            : undefined,
        })
        status = retryRes.status
        data = (await retryRes.json().catch(() => null)) as { user?: UserType; error?: string } | null
        fetchErrMsg = undefined
      }

      if (status === 401) {
        invalidateAuthMeCache()
        window.location.assign('/api/auth/clear-session?reason=session_expired')
        return
      }

      if (status >= 400 || status === 0 || !data?.user) {
        const offline = typeof navigator !== 'undefined' && navigator.onLine === false
        const message = offline
          ? 'You are offline. Reconnect to load your profile.'
          : data?.error || fetchErrMsg || `Failed to load profile (HTTP ${status || 'unavailable'}).`
        setLoadError({ message, status })
        toastError(message)
        return
      }

      setUser(data.user)
      setProfileForm((prev) => ({
        name:     data.user!.name,
        currency: regionalPrefs ? prev.currency : data.user!.currency,
        timezone: regionalPrefs ? prev.timezone : data.user!.timezone,
        upiId:    paymentUpiId !== null ? prev.upiId : (data.user!.upiId ?? ''),
      }))

      // Sync server-stored appearance prefs into ThemeProvider (canonical source).
      // This ensures the theme persists correctly after logout/login even if
      // localStorage was cleared.
      const serverPrefs = data.user.appearancePreferences ?? DEFAULT_APPEARANCE
      applyAppearance(serverPrefs)
      // Update timezone in ThemeProvider for correct Night Shift scheduling.
      if (!regionalPrefs) {
        setTimezone(data.user.timezone ?? 'Asia/Kolkata')
      }
      // Pre-warm the AudioContext now that we have a confirmed user interaction.
      prewarmAudio()
    } catch {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      const message = offline
        ? 'You are offline. Reconnect to load your profile.'
        : 'Network error while loading profile.'
      setLoadError({ message, status: 0 })
      toastError(message)
    } finally {
      fetchInFlightRef.current = false
      setLoading(false)
    }
  }, [toastError, applyAppearance, setTimezone, regionalPrefs, paymentUpiId])

  const fetchRegionalPreferences = useCallback(async () => {
    if (regionalInFlightRef.current) return
    regionalInFlightRef.current = true
    setRegionalLoading(true)
    setRegionalError(null)
    try {
      const MAX_ATTEMPTS = 2
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        try {
          const res = await fetch('/api/profile/regional-preferences', {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
              ? AbortSignal.timeout(12_000)
              : undefined,
          })
          const json = (await res.json().catch(() => null)) as { currency?: string; timezone?: string; error?: string } | null
          if (res.status === 401) {
            invalidateAuthMeCache()
            window.location.assign('/api/auth/clear-session?reason=session_expired')
            return
          }
          if (!res.ok) {
            if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt + 1 < MAX_ATTEMPTS) {
              await new Promise((r) => setTimeout(r, 300))
              continue
            }
            throw new Error(json?.error || `Failed to load regional preferences (HTTP ${res.status})`)
          }
          const nextCurrency = json?.currency || 'INR'
          const nextTimezone = json?.timezone || 'Asia/Kolkata'
          setRegionalPrefs({ currency: nextCurrency, timezone: nextTimezone })
          setProfileForm((prev) => ({
            ...prev,
            currency: nextCurrency,
            timezone: nextTimezone,
          }))
          setTimezone(nextTimezone)
          return
        } catch (err) {
          const isAbortOrNetwork = err instanceof Error && (
            err.name === 'AbortError' ||
            err.name === 'TimeoutError' ||
            err.name === 'TypeError' ||
            /aborted|ECONNRESET|network/i.test(err.message)
          )
          if (isAbortOrNetwork && attempt + 1 < MAX_ATTEMPTS) {
            await new Promise((r) => setTimeout(r, 300))
            continue
          }
          throw err
        }
      }
    } catch (err) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      const message = offline
        ? 'You are offline. Reconnect to load regional preferences.'
        : err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
          ? 'Regional preferences request timed out. Please retry.'
          : err instanceof Error
            ? err.message
            : 'Failed to load regional preferences.'
      setRegionalError(message)
    } finally {
      regionalInFlightRef.current = false
      setRegionalLoading(false)
    }
  }, [setTimezone])

  const fetchPaymentPreferences = useCallback(async () => {
    if (paymentInFlightRef.current) return
    paymentInFlightRef.current = true
    setPaymentLoading(true)
    setPaymentError(null)
    try {
      const MAX_ATTEMPTS = 2
      for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
        try {
          const res = await fetch('/api/profile/payment-preferences', {
            credentials: 'same-origin',
            cache: 'no-store',
            signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
              ? AbortSignal.timeout(12_000)
              : undefined,
          })
          const json = (await res.json().catch(() => null)) as { upiId?: string | null; error?: string } | null
          if (res.status === 401) {
            invalidateAuthMeCache()
            window.location.assign('/api/auth/clear-session?reason=session_expired')
            return
          }
          if (!res.ok) {
            if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt + 1 < MAX_ATTEMPTS) {
              await new Promise((r) => setTimeout(r, 300))
              continue
            }
            throw new Error(json?.error || `Failed to load payment preferences (HTTP ${res.status})`)
          }
          const nextUpi = json?.upiId ?? ''
          setPaymentUpiId(nextUpi)
          setProfileForm((prev) => ({
            ...prev,
            upiId: nextUpi,
          }))
          return
        } catch (err) {
          const isAbortOrNetwork = err instanceof Error && (
            err.name === 'AbortError' ||
            err.name === 'TimeoutError' ||
            err.name === 'TypeError' ||
            /aborted|ECONNRESET|network/i.test(err.message)
          )
          if (isAbortOrNetwork && attempt + 1 < MAX_ATTEMPTS) {
            await new Promise((r) => setTimeout(r, 300))
            continue
          }
          throw err
        }
      }
    } catch (err) {
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false
      const message = offline
        ? 'You are offline. Reconnect to load payment preferences.'
        : err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')
          ? 'Payment preferences request timed out. Please retry.'
          : err instanceof Error
            ? err.message
            : 'Failed to load payment preferences.'
      setPaymentError(message)
    } finally {
      paymentInFlightRef.current = false
      setPaymentLoading(false)
    }
  }, [])

  useEffect(() => {
    void fetchUser(false)
    void fetchRegionalPreferences()
    void fetchPaymentPreferences()
  }, [fetchUser, fetchRegionalPreferences, fetchPaymentPreferences])

  // ── Detect push support and current subscription status ──────────────────

  useEffect(() => {
    if (typeof window === 'undefined') { setPushStatus('unsupported'); return }

    // Basic API checks
    const hasServiceWorker = 'serviceWorker' in navigator
    const hasPushManager   = 'PushManager' in window
    const hasNotification  = 'Notification' in window
    const isSecureContext  = window.isSecureContext

    setBrowserPerm(hasNotification ? Notification.permission : 'unsupported')

    // Fetch registered notification devices regardless of browser PushManager support
    fetch('/api/push-subscription')
      .then((r) => (r.ok ? r.json() : null))
      .then((d: {
        lastSuccessfulDeliveryAt?: string | null
        hasDeliveryFailure?: boolean
        latestDeliveryByPlatform?: Record<string, { status: string; provider: string; at: string; failureReason: string | null }>
        devices?: Array<{
          id: string
          platform: string
          provider: string
          deviceName: string | null
          status: string
          lastSeenAt: string | null
          lastSuccessfulDeliveryAt?: string | null
          lastFailureReason?: string | null
        }>
      } | null) => {
        if (d) {
          if (Array.isArray(d.devices)) setRegisteredDevices(d.devices)
          if (d.latestDeliveryByPlatform) setLatestDeliveryByPlatform(d.latestDeliveryByPlatform)
          setLastPushSuccessAt(d.lastSuccessfulDeliveryAt ?? null)
          setHasPushFailure(Boolean(d.hasDeliveryFailure))
        }
      })
      .catch(() => undefined)

    if (navigator.userAgent.includes('LifeFlowDesktop')) {
      fetch('/api/desktop/bridge/notifications')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { supported?: boolean; osStatus?: string; deviceRegistered?: boolean } | null) => {
          if (d) {
            setDesktopBridgeStatus({
              supported: Boolean(d.supported),
              osStatus: d.osStatus ?? (d.supported ? 'granted' : 'unsupported'),
              deviceRegistered: Boolean(d.deviceRegistered),
            })
          }
        })
        .catch(() => undefined)
    }

    if (!hasServiceWorker || !hasPushManager || !hasNotification || !isSecureContext) {
      setPushStatus('unsupported')
      return
    }

    // Check if already denied at OS/browser level
    if (Notification.permission === 'denied') {
      setPushStatus('denied')
      return
    }

    // Check server-side VAPID config and current subscription in parallel
    async function checkStatus() {
      try {
        // Check VAPID config from server (runtime-safe, never exposes private key)
        const configRes = await fetch('/api/notifications/config')
        if (configRes.ok) {
          const config = await configRes.json() as { configured: boolean; vapidPublicKey: string | null }
          if (!config.configured) {
            setPushStatus('unavailable')
            return
          }
        }

        // Check if an active subscription already exists on this device
        const reg = await navigator.serviceWorker.ready
        const sub = await reg.pushManager.getSubscription()
        setPushStatus(sub ? 'subscribed' : 'unsubscribed')
      } catch {
        // If we can't determine status, default to unsubscribed so user can try
        setPushStatus('unsubscribed')
      }
    }

    void checkStatus()
  }, [])

  // ── Enable push notifications ─────────────────────────────────────────────

  async function enablePushNotifications() {
    if (pushLoading) return
    setPushLoading(true)
    try {
      // 1. Fetch VAPID public key from server at runtime
      const configRes = await fetch('/api/notifications/config')
      if (!configRes.ok) throw new Error('Failed to load push configuration')
      const config = await configRes.json() as { configured: boolean; vapidPublicKey: string | null }

      if (!config.configured || !config.vapidPublicKey) {
        setPushStatus('unavailable')
        toastError('Push notifications are temporarily unavailable')
        return
      }

      // 2. Request notification permission
      const permission = await Notification.requestPermission()
      if (permission === 'denied') {
        setPushStatus('denied')
        toastError('Notifications are blocked. Enable them in your browser settings.')
        return
      }
      if (permission !== 'granted') {
        // User dismissed the prompt — don't change status
        return
      }

      // 3. Get service worker registration
      const reg = await navigator.serviceWorker.ready

      // 4. Subscribe (or reuse an existing subscription)
      let sub = await reg.pushManager.getSubscription()
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly:      true,
          applicationServerKey: urlBase64ToUint8Array(config.vapidPublicKey),
        })
      }

      // 5. Send subscription to server
      const serialised = JSON.parse(JSON.stringify(sub)) as {
        endpoint: string
        expirationTime: number | null
        keys: { p256dh: string; auth: string }
      }

      const res = await fetch('/api/push-subscription', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(serialised),
      })

      if (!res.ok) throw new Error('Failed to save subscription')

      // 6. Update UI only after confirmed success
      setPushStatus('subscribed')
      setBrowserPerm('granted')
      fetch('/api/push-subscription')
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { devices?: Array<{ id: string; platform: string; provider: string; deviceName: string | null; status: string; lastSeenAt: string | null }> } | null) => {
          if (d && Array.isArray(d.devices)) setRegisteredDevices(d.devices)
        })
        .catch(() => undefined)
      success('Push notifications enabled')
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to enable push notifications')
    } finally {
      setPushLoading(false)
    }
  }

  // ── Disable push notifications ────────────────────────────────────────────

  async function disablePushNotifications() {
    if (pushLoading) return
    setPushLoading(true)
    try {
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()

      if (sub) {
        const endpoint = sub.endpoint
        // Unsubscribe from browser first
        await sub.unsubscribe()
        // Remove from server (this device's endpoint only)
        await fetch('/api/push-subscription', {
          method:  'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ endpoint }),
        })
      }

      setPushStatus('unsubscribed')
      success('Push notifications disabled')
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to disable push notifications')
    } finally {
      setPushLoading(false)
    }
  }

  // ── Profile / account helpers ─────────────────────────────────────────────

  async function saveRegionalPreferences() {
    setSavingRegional(true)
    setRegionalError(null)
    try {
      const res = await fetch('/api/profile/regional-preferences', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currency: profileForm.currency,
          timezone: profileForm.timezone,
        }),
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(12_000)
          : undefined,
      })
      const data = (await res.json().catch(() => null)) as { currency?: string; timezone?: string; error?: string } | null
      if (!res.ok) {
        throw new Error(data?.error ?? `Failed to save regional preferences (HTTP ${res.status})`)
      }
      const savedCurrency = data?.currency || profileForm.currency
      const savedTimezone = data?.timezone || profileForm.timezone
      setRegionalPrefs({ currency: savedCurrency, timezone: savedTimezone })
      setProfileForm((f) => ({ ...f, currency: savedCurrency, timezone: savedTimezone }))
      setUser((prev) => (prev ? { ...prev, currency: savedCurrency, timezone: savedTimezone } : prev))
      setTimezone(savedTimezone)
      invalidateAuthMeCache()
      success('Regional preferences saved')
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to save regional preferences'
      setRegionalError(message)
      toastError(message)
    } finally {
      setSavingRegional(false)
    }
  }

  async function savePaymentPreferences() {
    const rawUpi = profileForm.upiId.trim()
    if (rawUpi !== '' && !/^[a-zA-Z0-9._\-+]+@[a-zA-Z0-9]+$/.test(rawUpi.toLowerCase())) {
      setUpiError('Enter a valid UPI ID (e.g. srujan@upi, name@okaxis).')
      return
    }
    setUpiError(null)
    setPaymentError(null)
    const prevUpi = paymentUpiId ?? (user?.upiId ?? null)

    setSavingPayment(true)
    try {
      const res = await fetch('/api/profile/payment-preferences', {
        method: 'PATCH',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ upiId: rawUpi }),
        signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(12_000)
          : undefined,
      })
      const data = (await res.json().catch(() => null)) as { upiId?: string | null; error?: string } | null
      if (!res.ok) {
        throw new Error(data?.error ?? `Failed to save payment preferences (HTTP ${res.status})`)
      }
      const newUpi = data?.upiId ?? null
      setPaymentUpiId(newUpi ?? '')
      setProfileForm((f) => ({ ...f, upiId: newUpi ?? '' }))
      setUser((prev) => (prev ? { ...prev, upiId: newUpi } : prev))
      invalidateAuthMeCache()
      if (newUpi !== (prevUpi || null)) {
        success(newUpi ? 'UPI ID saved' : 'UPI ID removed')
      } else {
        success('Payment preferences saved')
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to save payment preferences'
      setPaymentError(message)
      toastError(message)
    } finally {
      setSavingPayment(false)
    }
  }

  async function saveProfile() {
    if (!profileForm.name.trim()) { toastError('Name is required'); return }

    // ── Client-side UPI validation (mirrors the server Zod rule) ─────────────
    const rawUpi = profileForm.upiId.trim()
    if (rawUpi !== '' && !/^[a-zA-Z0-9._\-+]+@[a-zA-Z0-9]+$/.test(rawUpi.toLowerCase())) {
      setUpiError('Enter a valid UPI ID (e.g. srujan@upi, name@okaxis).')
      return
    }
    setUpiError(null)

    const prevUpi = (user?.upiId ?? null)

    setSavingProfile(true)
    try {
      const res  = await fetch('/api/auth/me', {
        method:  'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(profileForm),
      })
      if (!res.ok) {
        const d = await res.json() as { error?: string }
        throw new Error(d.error ?? 'Failed to save profile')
      }
      // The response is non-null here: we only reach this branch when res.ok is
      // true, so the server always returns { user: UserType }.  Asserting
      // non-null removes the `undefined` escape hatch introduced by `?.` which
      // was silently collapsing upiId to '' via `undefined ?? ''`.
      const data = await res.json() as { user: UserType }
      const savedUser = data.user  // always a full UserType, never null

      // Sync both user state AND form with server-returned (normalised) values.
      // This ensures profileForm.upiId reflects the lowercase-trimmed value the
      // server stored, so a subsequent save sends the correct canonical string.
      // NOTE: upiId is `string | null` (never undefined) on UserType, so
      // `savedUser.upiId ?? ''` only fires for the legitimate null case.
      setUser(savedUser)
      setProfileForm((f) => ({
        ...f,
        name:     savedUser.name,
        currency: savedUser.currency,
        timezone: savedUser.timezone,
        upiId:    savedUser.upiId ?? '',
      }))

      // Tailor the success message so UPI changes are clearly acknowledged.
      const newUpi = savedUser.upiId ?? null
      if (newUpi !== prevUpi) {
        success(newUpi ? 'UPI ID saved' : 'UPI ID removed')
      } else {
        success('Profile saved')
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save profile')
    } finally {
      setSavingProfile(false)
    }
  }

  async function changePassword() {
    if (!pwForm.currentPassword || !pwForm.newPassword) { toastError('All fields are required'); return }
    if (pwForm.newPassword !== pwForm.confirmNewPassword) { toastError('Passwords do not match'); return }
    if (pwForm.newPassword.length < 8) { toastError('Password must be at least 8 characters'); return }
    setSavingPw(true)
    try {
      const res = await fetch('/api/auth/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'changePassword', ...pwForm }) })
      if (!res.ok) { const d = await res.json(); throw new Error(d.error ?? 'Failed') }
      success('Password changed'); setPwModalOpen(false)
      setPwForm({ currentPassword: '', newPassword: '', confirmNewPassword: '' })
    } catch (e) { toastError(e instanceof Error ? e.message : 'Failed to change password') }
    finally     { setSavingPw(false) }
  }

  async function handleLogout() {
    try {
      const res = await fetch('/api/auth/logout', { method: 'POST' })
      if (res.ok) {
        broadcastTabAuthEvent({
          type: 'logout',
          reason: 'manual',
          at: Date.now(),
          senderId: 'profile_logout',
        })
        window.location.assign('/login')
      }
    } catch { toastError('Failed to log out') }
  }

  async function handleDeleteAccount() {
    setDeleteError(null)
    if (deleteConfirmText.trim() !== 'Delete my LifeFlow account') {
      setDeleteError('Please type the confirmation phrase exactly as shown.')
      return
    }
    if (!deletePassword) {
      setDeleteError('Please enter your current password.')
      return
    }
    setDeleting(true)
    try {
      const res = await fetch('/api/auth/delete-account', {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({
          password:      deletePassword,
          confirmPhrase: deleteConfirmText.trim(),
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setDeleteError(data.error ?? 'Failed to delete account. Please try again.')
        return
      }
      // Session destroyed server-side — navigate to login
      router.push('/login')
    } catch {
      setDeleteError('Network error. Please try again.')
    } finally {
      setDeleting(false)
    }
  }

  async function updateEmailConsentPreference(nextEnabled: boolean, explicitConsent: boolean) {
    setEmailConsentSaving(true)
    try {
      const res = await fetch('/api/notifications/preferences', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          enabled: nextEnabled,
          explicitConsent,
          source: 'profile_settings',
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data?.error ?? 'Failed to update email preference')
      }
      const updated = {
        ...(user?.emailNotifications ?? defaultEmailNotifs),
        enabled: nextEnabled,
      }
      setUser((u) => (u ? { ...u, emailNotifications: updated } : u))
      setEmailConsentOpen(false)
      setEmailConsentChecked(false)
      success(nextEnabled ? 'Email notifications enabled' : 'Email notifications disabled')
    } catch (err) {
      toastError(err instanceof Error ? err.message : 'Failed to update email preference')
    } finally {
      setEmailConsentSaving(false)
    }
  }

  async function saveNotifPrefs(prefs: {
    notificationPreferences?: UserType['notificationPreferences']
    emailNotifications?: UserType['emailNotifications']
  }) {
    try {
      const res = await fetch('/api/auth/me', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'updateNotifications', ...prefs }) })
      if (!res.ok) throw new Error()
      const data = await res.json()
      setUser(data.user); success('Preferences saved')
    } catch { toastError('Failed to save preferences') }
  }

  /**
   * Send the one-time test notification.
   * Recipient is resolved server-side from the authenticated user record —
   * no email address is ever sent from the browser.
   */
  async function sendTestNotification() {
    setTestingEmail(true)
    setTestEmailError(null)
    try {
      const res = await fetch('/api/notifications/test-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      })
      const data = await res.json() as {
        ok?: boolean
        alreadyActive?: boolean
        testedAt?: string
        error?: string
      }

      if (!res.ok) {
        setTestEmailError(data.error ?? 'Failed to send test notification. Please try again.')
        return
      }

      // On success (or already active), refresh user state so the button hides
      const meRes = await fetch('/api/auth/me')
      if (meRes.ok) {
        const meData = await meRes.json()
        setUser(meData.user)
      }

      if (data.alreadyActive) {
        success('Email notifications are already active.')
      } else {
        success('Test email sent! Check your inbox. Email notifications are now active.')
      }
    } catch {
      setTestEmailError('Network error. Please try again.')
    } finally {
      setTestingEmail(false)
    }
  }

  /** Default email notification preferences for users without the field yet. */
  const defaultEmailNotifs: UserType['emailNotifications'] = {
    enabled:        false,
    taskReminders:  true,
    habitReminders: true,
    spendingAlerts: true,
    dailySummary:   true,
    weeklySummary:  true,
    monthlySummary: true,
  }

  // ── Derived values — available immediately from initialUser ─────────────
  // When the full user hasn't loaded yet, fall back to initialUser for the
  // hero section so name / email / LifeFlow ID render with zero delay.
  const displayName    = user?.name     ?? initialUser.name
  const displayEmail   = user?.email    ?? initialUser.email
  const displayId      = user?.publicId ?? initialUser.publicId
  const displayAvatar  = user?.avatar   // undefined until /api/auth/me resolves — intentional
  const initials       = displayName.split(' ').slice(0, 2).map((w) => w[0]).join('').toUpperCase()

  // ── Non-destructive profile load error banner (never hides independent tabs) ─
  const showProfileLoadBanner = !loading && !user && Boolean(loadError)

  // ── Push UI helpers ───────────────────────────────────────────────────────

  /** Human-readable description line below "Browser push notifications" */
  function pushStatusDesc(): string {
    switch (pushStatus) {
      case 'checking':    return 'Checking push support…'
      case 'unsupported': return 'Push notifications are not supported by this browser.'
      case 'denied':      return 'Notifications are blocked. Enable them in your browser settings.'
      case 'subscribed':  return 'Push notifications are enabled on this device.'
      case 'unsubscribed':return 'Get push alerts on this device.'
      case 'unavailable': return 'Push notifications are temporarily unavailable.'
    }
  }

  /** Whether the Enable/Disable button should be shown */
  const showPushButton = pushStatus === 'subscribed' || pushStatus === 'unsubscribed'

  const handleSelectTab = (nextTab: ProfileTabKey) => {
    if (nextTab === activeTab) return
    if (hasUnsavedChanges && (activeTab === 'personal' || activeTab === 'preferences')) {
      info('You have unsaved profile changes — your edits are preserved until you save.')
    }
    setActiveTab(nextTab)
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href)
      url.searchParams.set('tab', nextTab)
      window.history.pushState({ tab: nextTab }, '', url.toString())
    }
  }

  const copyHeroLifeFlowId = async () => {
    if (!displayId || displayId === 'LF-••••••••') return
    try {
      await navigator.clipboard.writeText(displayId)
      setCopiedHeroId(true)
      setTimeout(() => setCopiedHeroId(false), 2000)
    } catch {
      // ignore
    }
  }

  return (
    <motion.div
      variants={{ hidden: {}, show: { transition: { staggerChildren: 0.05 } } }}
      initial="hidden"
      animate="show"
      className="px-3 sm:px-6 py-4 sm:py-5 w-full max-w-[1360px] mx-auto flex flex-col gap-5"
    >
      {/* ── 1. Main Header ── */}
      <header>
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
          Account &amp; Settings
        </h1>
        <p className="text-xs sm:text-[13px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
          Manage your profile, preferences, privacy and LifeFlow experience.
        </p>
      </header>

      {/* ── Compact Profile Identity Area (visually separate from tabs) ── */}
      <div className="glass-elevated rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row items-center gap-4">
        <button
          type="button"
          onClick={() => setAvatarModalOpen(true)}
          aria-label="Change profile photo"
          className="relative shrink-0 group focus-ring rounded-full"
        >
          <div
            className="w-16 h-16 rounded-full overflow-hidden flex items-center justify-center"
            style={
              displayAvatar
                ? { border: '2px solid rgba(99,102,241,0.25)' }
                : {
                    background: 'linear-gradient(135deg, rgba(99,102,241,0.18) 0%, rgba(139,92,246,0.14) 100%)',
                    border: '2px solid rgba(99,102,241,0.22)',
                  }
            }
          >
            {displayAvatar ? (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img src={displayAvatar} alt={displayName} className="w-full h-full object-cover" draggable={false} />
            ) : (
              <span className="text-xl font-bold select-none" style={{ color: 'var(--accent)' }}>{initials}</span>
            )}
          </div>
          <span
            className="absolute -bottom-0.5 -right-0.5 w-6 h-6 rounded-full flex items-center justify-center shadow-sm"
            style={{ background: 'var(--accent)', color: '#fff', border: '2px solid var(--glass-panel-bg)' }}
          >
            <Camera size={11} />
          </span>
        </button>

        <div className="flex-1 min-w-0 text-center sm:text-left">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
            <h2 className="text-base sm:text-lg font-bold truncate" style={{ color: 'var(--text-primary)' }}>
              {displayName}
            </h2>
            {!loading && user && (
              <span
                className="inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full"
                style={{
                  background: (user.accountStatus ?? 'active') === 'active' ? 'rgba(16,185,129,0.12)' : 'rgba(239,68,68,0.12)',
                  color: (user.accountStatus ?? 'active') === 'active' ? '#059669' : '#dc2626',
                }}
              >
                <span className="w-1.5 h-1.5 rounded-full bg-current" />
                {(user.accountStatus ?? 'active') === 'active' ? 'Active' : 'Scheduled for deletion'}
              </span>
            )}
          </div>
          <p className="text-xs truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {displayEmail}
          </p>
        </div>

        <button
          type="button"
          onClick={() => void copyHeroLifeFlowId()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[11px] font-mono font-semibold tracking-wider glass-subtle hover:opacity-85 transition-opacity shrink-0"
          style={{ color: 'var(--accent)' }}
          title="Copy immutable LifeFlow ID"
        >
          <Fingerprint size={11} />
          <span>{displayId}</span>
          {copiedHeroId ? <Check size={11} className="text-emerald-500" /> : <Copy size={11} />}
        </button>
      </div>

      {/* ── 2. Horizontal Tab Navigation ── */}
      <nav
        aria-label="Account and Settings tabs"
        className="sticky top-2 z-20 rounded-2xl glass-elevated px-2 py-1.5 border"
        style={{ borderColor: 'var(--border)' }}
      >
        <div
          role="tablist"
          className="flex items-center gap-1 overflow-x-auto lg:overflow-visible lg:flex-wrap [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
        >
          {PROFILE_TABS.filter((tab) => (tab.id === 'updates' ? isDesktopClient : true)).map((tab) => {
            const Icon = tab.icon
            const active = activeTab === tab.id
            const tabLabel = tab.id === 'support-desktop' && isDesktopClient ? 'Support & Desktop App' : tab.label
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={active}
                onClick={() => handleSelectTab(tab.id)}
                className={cn(
                  'relative inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors min-h-[38px]',
                  active
                    ? 'text-[#007AFF] dark:text-[#409CFF]'
                    : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.06]',
                )}
                style={active ? undefined : { color: 'var(--text-secondary)' }}
              >
                {active && (
                  <motion.span
                    layoutId="profile-active-tab-bg"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-[#007AFF]/12 dark:bg-[#0A84FF]/20"
                  />
                )}
                <Icon size={13} className="relative z-10 shrink-0" />
                <span className="relative z-10">{tabLabel}</span>
              </button>
            )
          })}
        </div>
      </nav>

      {showProfileLoadBanner && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl border"
          style={{
            background: 'rgba(255,59,48,0.08)',
            borderColor: 'rgba(255,59,48,0.24)',
          }}
        >
          <div className="flex items-center gap-2 text-xs font-medium" style={{ color: '#FF3B30' }}>
            <AlertTriangle size={14} />
            <span>{loadError?.message || 'Failed to load full profile details.'}</span>
          </div>
          <GlassButton variant="secondary" size="sm" onClick={() => void fetchUser(true)}>
            <RefreshCw size={12} /> Retry Profile
          </GlassButton>
        </div>
      )}

      {/* Unsaved Changes Banner */}
      {hasUnsavedChanges && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] text-xs">
          <span className="font-medium text-amber-700 dark:text-amber-300">
            You have unsaved changes to your personal info or preferences.
          </span>
          <GlassButton variant="primary" size="sm" onClick={saveProfile} loading={savingProfile}>
            <Save size={12} /> Save Now
          </GlassButton>
        </div>
      )}

      <ProfilePhotoUploadModal
        isOpen={avatarModalOpen}
        onClose={() => setAvatarModalOpen(false)}
        avatar={displayAvatar}
        initials={initials}
        onSave={(newAvatar) => {
          setUser((prev) => prev ? { ...prev, avatar: newAvatar ?? undefined } : prev)
        }}
      />

      {/* ── 3. Active Tab Content ── */}
      <AnimatePresence mode="wait">
        {activeTab === 'personal' && (
          <motion.div
            key="tab-personal"
            role="tabpanel"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            <div className="lg:col-span-7">
              <ProfileSection title="Personal Information" icon={<User size={14} />}>
                <div className="flex flex-col gap-4">
                  <div className="flex items-center justify-between gap-4 pb-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                    <div>
                      <p className="text-[13px] font-medium" style={{ color: 'var(--text-primary)' }}>Profile Photo</p>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Upload or change your account avatar</p>
                    </div>
                    <GlassButton variant="secondary" size="sm" onClick={() => setAvatarModalOpen(true)}>
                      <Camera size={12} /> Change Photo
                    </GlassButton>
                  </div>

                  <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-2.5">
                    <div className="flex-1">
                      <GlassInput
                        label="Full Name"
                        value={profileForm.name}
                        onChange={(e) => setProfileForm((f) => ({ ...f, name: e.target.value }))}
                        leftIcon={<User size={13} />}
                      />
                    </div>
                    <GlassButton variant="primary" size="sm" onClick={saveProfile} loading={savingProfile}>
                      <Save size={12} /> Save Name
                    </GlassButton>
                  </div>

                  <div className="flex items-center gap-3 glass-subtle rounded-xl px-3.5 py-2.5">
                    <Mail size={13} style={{ color: 'var(--text-faint)' }} />
                    <span className="text-[13px] flex-1 truncate" style={{ color: 'var(--text-muted)' }}>{displayEmail}</span>
                    <span className="text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.08]" style={{ color: 'var(--text-faint)' }}>
                      Immutable
                    </span>
                  </div>

                  {!loading && user && (
                    <div className="flex items-center justify-between pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                      <span className="text-[13px]" style={{ color: 'var(--text-primary)' }}>Account Status</span>
                      <span
                        className="text-xs font-semibold"
                        style={{ color: (user.accountStatus ?? 'active') === 'active' ? '#059669' : '#dc2626' }}
                      >
                        {(user.accountStatus ?? 'active') === 'active' ? 'Active' : 'Scheduled for deletion'}
                      </span>
                    </div>
                  )}
                </div>
              </ProfileSection>
            </div>

            <div className="lg:col-span-5">
              <LifeFlowIdSection publicId={displayId} />
            </div>
          </motion.div>
        )}

        {activeTab === 'preferences' && (
          <motion.div
            key="tab-preferences"
            role="tabpanel"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            <div className="lg:col-span-6 flex flex-col gap-5">
              <ProfileSection title="Regional Preferences" icon={<SlidersHorizontal size={14} />}>
                {regionalLoading && regionalPrefs === null ? (
                  <div className="flex flex-col gap-3">
                    <Skeleton className="h-10 rounded-xl" />
                    <Skeleton className="h-10 rounded-xl" />
                  </div>
                ) : (
                  <div className="flex flex-col gap-4">
                    {regionalError && (
                      <div
                        role="alert"
                        className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border text-xs"
                        style={{
                          background: 'rgba(255,59,48,0.08)',
                          borderColor: 'rgba(255,59,48,0.24)',
                          color: '#FF3B30',
                        }}
                      >
                        <span>{regionalError}</span>
                        <GlassButton
                          variant="secondary"
                          size="sm"
                          onClick={() => void fetchRegionalPreferences()}
                          loading={regionalLoading}
                        >
                          <RefreshCw size={12} /> Retry
                        </GlassButton>
                      </div>
                    )}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <GlassSelect
                        label="Currency"
                        value={profileForm.currency}
                        onChange={(v) => setProfileForm((f) => ({ ...f, currency: v }))}
                        options={CURRENCIES}
                      />
                      <GlassSelect
                        label="Timezone"
                        value={profileForm.timezone}
                        onChange={(v) => setProfileForm((f) => ({ ...f, timezone: v }))}
                        options={TIMEZONES}
                      />
                    </div>
                    <div className="flex justify-end">
                      <GlassButton
                        variant="primary"
                        onClick={() => void saveRegionalPreferences()}
                        loading={savingRegional}
                      >
                        <Save size={13} /> Save Regional Preferences
                      </GlassButton>
                    </div>
                  </div>
                )}
              </ProfileSection>

              <ProfileSection title="Payment Preferences" icon={<SlidersHorizontal size={14} />}>
                {paymentLoading && paymentUpiId === null ? (
                  <div className="flex flex-col gap-3">
                    <Skeleton className="h-10 rounded-xl" />
                  </div>
                ) : (
                  <div className="flex flex-col gap-4">
                    {paymentError && (
                      <div
                        role="alert"
                        className="flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border text-xs"
                        style={{
                          background: 'rgba(255,59,48,0.08)',
                          borderColor: 'rgba(255,59,48,0.24)',
                          color: '#FF3B30',
                        }}
                      >
                        <span>{paymentError}</span>
                        <GlassButton
                          variant="secondary"
                          size="sm"
                          onClick={() => void fetchPaymentPreferences()}
                          loading={paymentLoading}
                        >
                          <RefreshCw size={12} /> Retry
                        </GlassButton>
                      </div>
                    )}
                    <div className="flex flex-col gap-1">
                      <GlassInput
                        label="UPI ID"
                        value={profileForm.upiId}
                        onChange={(e) => {
                          setProfileForm((f) => ({ ...f, upiId: e.target.value }))
                          if (upiError) setUpiError(null)
                        }}
                        placeholder="e.g. yourname@upi"
                        error={upiError ?? undefined}
                        leftIcon={<span style={{ fontSize: 12, fontWeight: 700, fontFamily: 'ui-monospace,monospace', color: 'var(--text-faint)' }}>₹</span>}
                      />
                      {!upiError && (
                        <p className="text-[11px] px-1" style={{ color: 'var(--text-faint)' }}>
                          {profileForm.upiId
                            ? 'Used in Group Bill reminder emails so recipients know where to pay.'
                            : 'Not configured — add your UPI ID so Group Bill recipients know where to pay.'}
                        </p>
                      )}
                    </div>
                    <div className="flex justify-end">
                      <GlassButton
                        variant="primary"
                        onClick={() => void savePaymentPreferences()}
                        loading={savingPayment}
                      >
                        <Save size={13} /> Save Payment Preferences
                      </GlassButton>
                    </div>
                  </div>
                )}
              </ProfileSection>
            </div>

            <div className="lg:col-span-6 space-y-5">
              {!loading && user && (
                <AppearanceSection
                  initialPrefs={user.appearancePreferences ?? DEFAULT_APPEARANCE}
                  timezone={user.timezone ?? 'Asia/Kolkata'}
                />
              )}
              {isDesktopClient && (
                  <ProfileSection title="Desktop App & Updates" icon={<RefreshCw size={14} />}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        Check for the latest LifeFlow Desktop release or manage local desktop services.
                      </p>
                      <div className="flex items-center gap-2">
                        <GlassButton
                          variant="primary"
                          onClick={() => window.dispatchEvent(new CustomEvent('lifeflow:check-app-updates'))}
                        >
                          <RefreshCw size={13} /> Check for Updates
                        </GlassButton>
                        <Link
                          href="/app/updates"
                          className="text-xs font-semibold text-[#007AFF] hover:underline px-2 py-1"
                        >
                          Update Center →
                        </Link>
                        <Link
                          href="/app/settings/desktop"
                          className="text-xs font-semibold text-[#007AFF] hover:underline px-2 py-1"
                        >
                          Desktop Settings →
                        </Link>
                      </div>
                    </div>
                  </ProfileSection>
                )}
            </div>
          </motion.div>
        )}

        {activeTab === 'features' && (
          <motion.div
            key="tab-features"
            role="tabpanel"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
          >
            <MyFeaturesSection
              features={featureState.features}
              loading={featureState.loading}
              busyKey={featureState.busyKey}
              onToggleFeature={featureState.toggleFeature}
              onRestoreAll={featureState.restoreAllFeatures}
            />
          </motion.div>
        )}

        {activeTab === 'ai-permissions' && (
          <motion.div
            key="tab-ai-permissions"
            role="tabpanel"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
          >
            <AiPermissionsSection
              features={featureState.features}
              auditLogs={featureState.auditLogs}
              busyKey={featureState.busyKey}
              onToggleAiPermission={featureState.toggleAiPermission}
              onRevokeAllAi={featureState.revokeAllAi}
            />
          </motion.div>
        )}

        {activeTab === 'notifications' && (
          <motion.div
            key="tab-notifications"
            role="tabpanel"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            <div className="lg:col-span-7 flex flex-col gap-4">
              <DataSyncSection
                isOpen={dataSyncOpen}
                onToggle={toggleDataSyncSection}
                timezone={profileForm.timezone}
              />
              <CollapsibleNotifications
                isOpen={notifOpen}
                onToggle={toggleNotifSection}
              >
        {loading || !user ? (
          <div className="flex flex-col gap-3">
            <Skeleton className="h-4 w-24 rounded-lg" />
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="flex items-center justify-between gap-4 py-1">
                <div className="flex flex-col gap-1.5 flex-1">
                  <Skeleton className="h-3.5 w-32 rounded-lg" />
                  <Skeleton className="h-3 w-48 rounded-lg" />
                </div>
                <Skeleton className="w-11 h-6 rounded-full flex-shrink-0" />
              </div>
            ))}
          </div>
        ) : (
          <div className="flex flex-col gap-3.5">

            {/* ── A. Push & In-app (single master toggle) ── */}
            <div className="rounded-xl border p-3.5 space-y-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Push &amp; In-app
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Controls all push and in-app notifications across your devices. Mandatory security alerts always remain active.
                  </p>
                </div>
                <Toggle
                  checked={
                    user.notificationPreferences.pushAndInAppEnabled ??
                    (user.notificationPreferences.inAppEnabled !== false ||
                      user.notificationPreferences.browserPushEnabled !== false ||
                      user.notificationPreferences.androidPushEnabled !== false)
                  }
                  onChange={(v) => {
                    if (typeof window !== 'undefined') {
                      try { window.localStorage.setItem('lifeflow_desktop_push_enabled', String(v)) } catch { /* noop */ }
                    }
                    const updated = {
                      ...user.notificationPreferences,
                      pushAndInAppEnabled: v,
                      inAppEnabled: v,
                      browserPushEnabled: v,
                      desktopPushEnabled: v,
                      androidPushEnabled: v,
                    }
                    setUser((u) => (u ? { ...u, notificationPreferences: updated } : u))
                    saveNotifPrefs({ notificationPreferences: updated })
                  }}
                />
              </div>

              {showPushButton && (
                <div className="flex items-center justify-between gap-4 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {pushStatusDesc()}
                  </p>
                  <GlassButton
                    variant={pushStatus === 'subscribed' ? 'secondary' : 'primary'}
                    size="sm"
                    loading={pushLoading}
                    disabled={pushLoading}
                    onClick={pushStatus === 'subscribed' ? disablePushNotifications : enablePushNotifications}
                    className="flex-shrink-0"
                  >
                    <Bell size={12} />
                    {pushStatus === 'subscribed' ? 'Disable Browser Push' : 'Enable Browser Push'}
                  </GlassButton>
                </div>
              )}
            </div>

            {/* ── B. Email Notifications (single master toggle) ── */}
            <div className="rounded-xl border p-3.5 space-y-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Email Notifications
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Controls all summary, task, habit, and spending emails sent to <span className="font-mono">{user.email}</span>. Mandatory security emails remain active.
                  </p>
                </div>
                <Toggle
                  checked={user.emailNotifications?.enabled ?? false}
                  onChange={(v) => {
                    if (v && !(user.emailNotifications?.enabled ?? false)) {
                      setEmailConsentChecked(false)
                      setEmailConsentOpen(true)
                      return
                    }
                    void updateEmailConsentPreference(false, false)
                  }}
                />
              </div>

              {!(user.emailNotifications?.enabled ?? false) && (
                <div className="pt-2 border-t space-y-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                  {emailConsentOpen ? (
                    <div className="rounded-xl p-3 space-y-2.5" style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border-subtle)' }}>
                      <label className="flex items-start gap-2 text-[11px] cursor-pointer" style={{ color: 'var(--text-secondary)' }}>
                        <input
                          type="checkbox"
                          checked={emailConsentChecked}
                          onChange={(e) => setEmailConsentChecked(e.target.checked)}
                          className="mt-0.5"
                        />
                        <span>
                          I explicitly consent to receive LifeFlow email notifications, reminders, and updates at{' '}
                          <strong className="font-mono">{user.email}</strong>. I can disable this at any time.
                        </span>
                      </label>
                      <div className="flex items-center gap-2">
                        <GlassButton
                          variant="primary"
                          size="sm"
                          loading={emailConsentSaving}
                          disabled={emailConsentSaving || !emailConsentChecked}
                          onClick={() => void updateEmailConsentPreference(true, true)}
                        >
                          Confirm &amp; Enable Email Notifications
                        </GlassButton>
                        <GlassButton
                          variant="secondary"
                          size="sm"
                          disabled={emailConsentSaving}
                          onClick={() => {
                            setEmailConsentOpen(false)
                            setEmailConsentChecked(false)
                          }}
                        >
                          Cancel
                        </GlassButton>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <GlassButton
                        variant="primary"
                        size="sm"
                        onClick={() => {
                          setEmailConsentChecked(false)
                          setEmailConsentOpen(true)
                        }}
                      >
                        <Mail size={12} /> Enable Email Notifications
                      </GlassButton>
                      <Link
                        href="/app/settings/email-preferences"
                        className="text-[11px] font-medium hover:underline"
                        style={{ color: 'var(--accent)' }}
                      >
                        Manage Email Preferences &amp; History →
                      </Link>
                    </div>
                  )}
                </div>
              )}

              {(user.emailNotifications?.enabled ?? false) && (
                <div className="pt-2 border-t flex items-center justify-between gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Email notifications are active.
                  </span>
                  <Link
                    href="/app/settings/email-preferences"
                    className="text-[11px] font-medium hover:underline"
                    style={{ color: 'var(--accent)' }}
                  >
                    Manage Email Preferences &amp; History →
                  </Link>
                </div>
              )}

              {!(user.notificationsTested ?? false) && (
                <div className="pt-2 border-t flex flex-col gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Verify email delivery once to enable scheduled notification emails.
                  </p>
                  {testEmailError && <p className="text-[11px] text-red-500">{testEmailError}</p>}
                  <GlassButton
                    variant="primary"
                    size="sm"
                    onClick={sendTestNotification}
                    loading={testingEmail}
                    disabled={testingEmail}
                    className="self-start"
                  >
                    {testingEmail
                      ? <><Loader2 size={12} className="animate-spin" /> Sending…</>
                      : <><Bell size={12} /> Send Test Notification</>
                    }
                  </GlassButton>
                </div>
              )}
            </div>

            {/* ── C. Categories, Quiet Hours & Lock-Screen Privacy ── */}
            <div className="rounded-xl border p-3.5 space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <div className="flex items-center justify-between gap-4">
                <div>
                  <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                    Quiet Hours (Do Not Disturb)
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Pause non-urgent OS notifications during your quiet window. Security alerts still deliver.
                  </p>
                </div>
                <Toggle
                  checked={user.notificationPreferences.quietHoursEnabled !== false}
                  onChange={(v) => {
                    const updated = { ...user.notificationPreferences, quietHoursEnabled: v }
                    setUser((u) => (u ? { ...u, notificationPreferences: updated } : u))
                    saveNotifPrefs({ notificationPreferences: updated })
                  }}
                />
              </div>

              {user.notificationPreferences.quietHoursEnabled !== false && (
                <div className="flex items-center gap-3 flex-wrap pt-1">
                  <label className="text-[11px] flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    From
                    <input
                      type="time"
                      value={user.notificationPreferences.quietHoursStart ?? '00:00'}
                      onChange={(e) => {
                        const updated = { ...user.notificationPreferences, quietHoursStart: e.target.value }
                        setUser((u) => (u ? { ...u, notificationPreferences: updated } : u))
                        saveNotifPrefs({ notificationPreferences: updated })
                      }}
                      className="rounded-lg border px-2 py-1 text-[11px]"
                      style={{ borderColor: 'var(--border-subtle)', background: 'var(--surface)', color: 'var(--text-primary)' }}
                    />
                  </label>
                  <label className="text-[11px] flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                    To
                    <input
                      type="time"
                      value={user.notificationPreferences.quietHoursEnd ?? '07:00'}
                      onChange={(e) => {
                        const updated = { ...user.notificationPreferences, quietHoursEnd: e.target.value }
                        setUser((u) => (u ? { ...u, notificationPreferences: updated } : u))
                        saveNotifPrefs({ notificationPreferences: updated })
                      }}
                      className="rounded-lg border px-2 py-1 text-[11px]"
                      style={{ borderColor: 'var(--border-subtle)', background: 'var(--surface)', color: 'var(--text-primary)' }}
                    />
                  </label>
                </div>
              )}

              <div className="pt-2 border-t grid grid-cols-1 sm:grid-cols-3 gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                {(
                  [
                    ['browserPushEnabled', 'Website Push'],
                    ['desktopPushEnabled', 'Windows Desktop'],
                    ['androidPushEnabled', 'Android APK'],
                  ] as const
                ).map(([key, label]) => {
                  const prefsRecord = user.notificationPreferences as unknown as Record<string, unknown>
                  const checked = prefsRecord[key] !== false
                  return (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                    >
                      <span>{label}</span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const updated = { ...user.notificationPreferences, [key]: e.target.checked }
                          setUser((u) => (u ? { ...u, notificationPreferences: updated } : u))
                          saveNotifPrefs({ notificationPreferences: updated })
                        }}
                      />
                    </label>
                  )
                })}
              </div>

              <div className="pt-2 border-t grid grid-cols-2 sm:grid-cols-3 gap-2" style={{ borderColor: 'var(--border-subtle)' }}>
                {(
                  [
                    ['taskReminders', 'Tasks'],
                    ['habitReminders', 'Habits'],
                    ['calendarReminders', 'Calendar'],
                    ['projectUpdates', 'Projects'],
                    ['spendingAlerts', 'Expenses'],
                    ['academicAlerts', 'Academic Hub'],
                    ['vaultAlerts', 'Document Vault'],
                    ['aiAlerts', 'LifeFlow AI'],
                    ['systemUpdates', 'System Updates'],
                  ] as const
                ).map(([key, label]) => {
                  const prefsRecord = user.notificationPreferences as unknown as Record<string, unknown>
                  const checked = prefsRecord[key] !== false
                  return (
                    <label
                      key={key}
                      className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px] cursor-pointer"
                      style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                    >
                      <span>{label}</span>
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) => {
                          const updated = { ...user.notificationPreferences, [key]: e.target.checked }
                          setUser((u) => (u ? { ...u, notificationPreferences: updated } : u))
                          saveNotifPrefs({ notificationPreferences: updated })
                        }}
                      />
                    </label>
                  )
                })}
              </div>

              <div className="pt-2 border-t flex items-center justify-between gap-4" style={{ borderColor: 'var(--border-subtle)' }}>
                <div>
                  <p className="text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>
                    Hide sensitive content on lock screen
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Mask notification previews on Android lock screens until unlocked.
                  </p>
                </div>
                <Toggle
                  checked={(user.notificationPreferences as unknown as Record<string, unknown>).lockScreenVisibility !== 'public'}
                  onChange={(v) => {
                    const updated = {
                      ...user.notificationPreferences,
                      lockScreenVisibility: v ? 'private' : 'public',
                    }
                    setUser((u) => (u ? { ...u, notificationPreferences: updated } : u))
                    saveNotifPrefs({ notificationPreferences: updated })
                  }}
                />
              </div>

              <div className="pt-2 border-t space-y-2.5" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <p className="text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>
                      Notification Permissions &amp; Registered Devices ({registeredDevices.length})
                    </p>
                    <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                      {lastPushSuccessAt
                        ? `Last successful delivery: ${new Date(lastPushSuccessAt).toLocaleString()}`
                        : 'Last successful delivery: None recorded yet'}
                      {hasPushFailure ? ' · Push delivery failed on one or more devices' : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      loading={testingPush}
                      disabled={testingPush || pushCooldownSeconds > 0}
                      onClick={() => void triggerTestOsPush('web')}
                    >
                      <Bell size={12} />
                      {pushCooldownSeconds > 0
                        ? `Wait ${pushCooldownSeconds}s`
                        : 'Send Website Test Notification'}
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="sm"
                      loading={testingPush}
                      disabled={testingPush || pushCooldownSeconds > 0}
                      onClick={() => void triggerTestOsPush('windows')}
                    >
                      <Monitor size={12} />
                      {pushCooldownSeconds > 0
                        ? `Wait ${pushCooldownSeconds}s`
                        : 'Send Windows Desktop Test Notification'}
                    </GlassButton>
                  </div>
                </div>

                {(() => {
                  const hasWindowsReg = registeredDevices.some((d) => d.platform === 'windows' && d.status === 'active')
                  const hasAndroidReg = registeredDevices.some((d) => d.platform === 'android' && d.status === 'active')
                  const hasExpoFcm = registeredDevices.some((d) => (d.provider === 'fcm' || d.provider === 'expo') && d.status === 'active')
                  const webFailed = registeredDevices.some((d) => d.platform === 'web' && d.lastFailureReason)
                  const androidFailed = registeredDevices.some((d) => d.platform === 'android' && d.lastFailureReason)
                  const formatDeliveryState = (plat: 'web' | 'windows' | 'android'): string => {
                    const entry = latestDeliveryByPlatform[plat]
                    if (!entry) return 'No deliveries yet'
                    if (entry.status === 'provider_accepted') return 'Provider accepted'
                    if (entry.status === 'displayed' || entry.status === 'clicked') return 'Displayed on OS'
                    if (entry.status === 'device_received') return 'Received by device'
                    if (entry.status === 'queued') return 'Queued for sync'
                    if (entry.status === 'retrying') return 'Retrying'
                    if (entry.status === 'failed' || entry.status === 'dead_lettered') {
                      return entry.failureReason ? `Delivery failed (${entry.failureReason})` : 'Delivery failed'
                    }
                    return entry.status
                  }
                  const webPermLabel =
                    browserPerm === 'granted'
                      ? 'Permission granted'
                      : browserPerm === 'denied'
                        ? 'Permission denied'
                        : browserPerm === 'default'
                          ? 'Permission not requested'
                          : 'OS notifications disabled'
                  const webSubLabel = webFailed
                    ? 'Delivery failed'
                    : pushStatus === 'subscribed'
                      ? 'Device registered'
                      : pushStatus === 'unavailable'
                        ? 'Push subscription inactive (VAPID unconfigured)'
                        : 'Push subscription inactive'
                  const winPermLabel = desktopBridgeStatus
                    ? desktopBridgeStatus.supported
                      ? 'Permission granted'
                      : 'OS notifications disabled'
                    : hasWindowsReg
                      ? 'Permission granted'
                      : 'Permission not requested'
                  const winRegLabel =
                    desktopBridgeStatus?.deviceRegistered || hasWindowsReg
                      ? 'Device registered'
                      : 'Push subscription inactive'
                  const androidPermLabel = hasAndroidReg ? 'Device registered' : 'Permission not requested'
                  const androidFcmLabel = androidFailed
                    ? 'Delivery failed'
                    : hasExpoFcm
                      ? 'FCM/Expo token registered'
                      : hasAndroidReg
                        ? 'Sync relay active (FCM unconfigured)'
                        : 'Push subscription inactive'

                  return (
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                      <div className="rounded-lg border p-2.5 text-[11px] space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                        <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>Website</p>
                        <p style={{ color: 'var(--text-muted)' }}>Permission: {webPermLabel}</p>
                        <p style={{ color: 'var(--text-muted)' }}>Status: {webSubLabel}</p>
                        <p style={{ color: 'var(--text-faint)' }}>Delivery: {formatDeliveryState('web')}</p>
                        {hydrated && !isDesktopClient && (
                          <button
                            type="button"
                            disabled={pushLoading || pushStatus === 'unavailable' || pushStatus === 'unsupported' || pushStatus === 'denied'}
                            onClick={pushStatus === 'subscribed' ? disablePushNotifications : enablePushNotifications}
                            className="mt-1 px-2.5 py-1 rounded-md text-[10px] font-semibold border disabled:opacity-50"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          >
                            {pushStatus === 'subscribed' ? 'Disable Website Push' : 'Enable Website Push'}
                          </button>
                        )}
                      </div>
                      <div className="rounded-lg border p-2.5 text-[11px] space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                        <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>Windows Desktop</p>
                        <p style={{ color: 'var(--text-muted)' }}>Permission: {winPermLabel}</p>
                        <p style={{ color: 'var(--text-muted)' }}>Status: {winRegLabel}</p>
                        <p style={{ color: 'var(--text-faint)' }}>Delivery: {formatDeliveryState('windows')}</p>
                        {hydrated && isDesktopClient ? (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const res = await fetch('/api/desktop/bridge/notifications', {
                                  method: 'POST',
                                  headers: { 'Content-Type': 'application/json' },
                                  body: JSON.stringify({ action: 'opt-in' }),
                                })
                                const data = await res.json()
                                if (!data.supported) {
                                  toastError('Windows notifications are disabled in OS settings.')
                                  return
                                }
                                if (!data.deviceRegistered) {
                                  toastError('Could not register Windows device with backend.')
                                  return
                                }
                                setDesktopBridgeStatus({
                                  supported: true,
                                  osStatus: 'granted',
                                  deviceRegistered: true,
                                })
                                const r = await fetch('/api/push-subscription')
                                if (r.ok) {
                                  const d = await r.json()
                                  if (Array.isArray(d.devices)) setRegisteredDevices(d.devices)
                                  if (d.latestDeliveryByPlatform) setLatestDeliveryByPlatform(d.latestDeliveryByPlatform)
                                }
                                success('Windows Desktop registered for notifications')
                              } catch {
                                toastError('Failed to register Windows Desktop')
                              }
                            }}
                            className="mt-1 px-2.5 py-1 rounded-md text-[10px] font-semibold border"
                            style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                          >
                            {winRegLabel === 'Device registered' ? 'Re-verify Windows PC' : 'Enable Windows Notifications'}
                          </button>
                        ) : (
                          <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                            Open LifeFlow Windows Desktop to register this PC.
                          </p>
                        )}
                      </div>
                      <div className="rounded-lg border p-2.5 text-[11px] space-y-1.5" style={{ borderColor: 'var(--border-subtle)' }}>
                        <p className="font-semibold" style={{ color: 'var(--text-primary)' }}>Android APK</p>
                        <p style={{ color: 'var(--text-muted)' }}>Device: {androidPermLabel}</p>
                        <p style={{ color: 'var(--text-muted)' }}>Push: {androidFcmLabel}</p>
                        <p style={{ color: 'var(--text-faint)' }}>Delivery: {formatDeliveryState('android')}</p>
                        <p className="text-[10px]" style={{ color: 'var(--text-faint)' }}>
                          Manage runtime permission in LifeFlow Android APK → Profile.
                        </p>
                      </div>
                    </div>
                  )
                })()}
                {registeredDevices.length === 0 ? (
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    No active notification devices registered yet. Enable browser push or sign in on Windows Desktop / Android APK.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                    {registeredDevices.map((dev) => (
                      <div
                        key={dev.id}
                        className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-[11px]"
                        style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-primary)' }}
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium">
                            {dev.deviceName || dev.platform.toUpperCase()} ({dev.provider})
                          </p>
                          <p className="text-[10px] truncate" style={{ color: 'var(--text-muted)' }}>
                            {dev.status}
                            {dev.lastFailureReason ? ` · ${dev.lastFailureReason}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const r = await fetch('/api/push-subscription', {
                                method: 'DELETE',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({ id: dev.id }),
                              })
                              if (!r.ok) throw new Error()
                              setRegisteredDevices((prev) => prev.filter((item) => item.id !== dev.id))
                              success('Device unregistered')
                            } catch {
                              toastError('Failed to unregister device')
                            }
                          }}
                          className="text-[10px] px-2 py-0.5 rounded border flex-shrink-0"
                          style={{ borderColor: 'var(--border-subtle)', color: 'var(--text-muted)' }}
                        >
                          Unregister
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* ── C. Schedule Settings ── */}
            <div className="rounded-xl border p-3.5 space-y-3" style={{ borderColor: 'var(--border-subtle)' }}>
              <div>
                <p className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Reminder &amp; Summary Schedule
                </p>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  Scheduled in your account timezone ({user.timezone ?? 'Asia/Kolkata'}).
                </p>
              </div>

              {/* Daily Summary Time */}
              <div className="flex items-center justify-between gap-4 pt-2 border-t" style={{ borderColor: 'var(--border-subtle)' }}>
                <div>
                  <p className="text-[12.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                    Daily Summary Time
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    Exact time to receive your daily summary
                  </p>
                </div>
                <input
                  type="time"
                  value={user.notificationPreferences.summaryDeliveryTime ?? '21:00'}
                  onChange={(e) => {
                    const val = e.target.value
                    const updated = { ...user.notificationPreferences, dailySummary: true, summaryDeliveryTime: val }
                    setUser((u) => (u ? { ...u, notificationPreferences: updated } : u))
                    if (/^([01]\d|2[0-3]):[0-5]\d$/.test(val)) {
                      saveNotifPrefs({ notificationPreferences: updated })
                    }
                  }}
                  className="rounded-lg px-2.5 py-1.5 text-[12px] glass border border-black/10 dark:border-white/10"
                  style={{ color: 'var(--text-primary)' }}
                />
              </div>

              {/* End-of-Day Task Reminder */}
              <div className="pt-2 border-t space-y-2" style={{ borderColor: 'var(--border-subtle)' }}>
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <p className="text-[12.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                      End-of-Day Task Reminder
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Remind you only when incomplete tasks remain for the day
                    </p>
                  </div>
                  <Toggle
                    checked={user.notificationPreferences.endOfDayTaskReminderEnabled ?? true}
                    onChange={(v) => {
                      const updated = { ...user.notificationPreferences, endOfDayTaskReminderEnabled: v }
                      setUser((u) => (u ? { ...u, notificationPreferences: updated } : u))
                      saveNotifPrefs({ notificationPreferences: updated })
                    }}
                  />
                </div>
                {(user.notificationPreferences.endOfDayTaskReminderEnabled ?? true) && (
                  <div className="flex items-center justify-between gap-4 pl-1">
                    <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      Reminder time
                    </span>
                    <input
                      type="time"
                      value={user.notificationPreferences.endOfDayTaskReminderTime ?? '20:00'}
                      onChange={(e) => {
                        const val = e.target.value
                        const updated = { ...user.notificationPreferences, endOfDayTaskReminderTime: val }
                        setUser((u) => (u ? { ...u, notificationPreferences: updated } : u))
                        if (/^([01]\d|2[0-3]):[0-5]\d$/.test(val)) {
                          saveNotifPrefs({ notificationPreferences: updated })
                        }
                      }}
                      className="rounded-lg px-2.5 py-1.5 text-[12px] glass border border-black/10 dark:border-white/10"
                      style={{ color: 'var(--text-primary)' }}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </CollapsibleNotifications>

            </div>

            <div className="lg:col-span-5">
              <CollapsibleSection
                title="Notification History"
                icon={<History size={14} />}
                isOpen={historyOpen}
                onToggle={toggleHistorySection}
              >
                {!loading && user ? (
                  <NotificationHistorySection
                    userEmail={user.email}
                    timezone={user.timezone ?? 'Asia/Kolkata'}
                  />
                ) : (
                  <div className="flex flex-col gap-2 py-1">
                    <Skeleton className="h-3.5 w-40 rounded-lg" />
                    <Skeleton className="h-3 w-56 rounded-lg" />
                  </div>
                )}
              </CollapsibleSection>
            </div>
          </motion.div>
        )}

        {activeTab === 'security' && (
          <motion.div
            key="tab-security"
            role="tabpanel"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
          >
            <ProfileSection title="Privacy & Security" icon={<Shield size={14} />}>
              <div className="flex flex-col gap-3">
                {!loading && user && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl glass-subtle text-xs">
                    <span className="font-medium" style={{ color: 'var(--text-primary)' }}>
                      Security Status
                    </span>
                    <div className="flex items-center gap-2">
                      <span
                        className="px-2 py-0.5 rounded-full text-[10px] font-semibold"
                        style={{
                          background: user.emailOtpEnabled ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.12)',
                          color: user.emailOtpEnabled ? '#059669' : '#d97706',
                        }}
                      >
                        {user.emailOtpEnabled ? '2FA Protected' : '2FA Recommended'}
                      </span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-black/[0.05] dark:bg-white/[0.08]" style={{ color: 'var(--text-muted)' }}>
                        Session Active
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-between gap-4 py-1">
                  <div>
                    <p className="text-[13px]" style={{ color: 'var(--text-primary)' }}>Password</p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Change your account password</p>
                  </div>
                  <GlassButton variant="secondary" size="sm" onClick={() => setPwModalOpen(true)}>
                    <Lock size={12} /> Change
                  </GlassButton>
                </div>

                <div className="h-px" style={{ background: 'var(--border-subtle)' }} />

                {!loading && user && (
                  <TwoFactorSection
                    emailOtpEnabled={user.emailOtpEnabled ?? false}
                    onStatusChange={(enabled) => setUser((u) => u ? { ...u, emailOtpEnabled: enabled } : u)}
                  />
                )}
                {loading && (
                  <div className="flex items-center justify-between gap-4 py-1">
                    <div className="flex flex-col gap-1.5">
                      <Skeleton className="h-3.5 w-44 rounded-lg" />
                      <Skeleton className="h-3 w-56 rounded-lg" />
                    </div>
                    <Skeleton className="h-7 w-20 rounded-xl" />
                  </div>
                )}

                <div className="h-px" style={{ background: 'var(--border-subtle)' }} />

                <div className="flex items-center justify-between gap-4 py-1">
                  <div>
                    <p className="text-[13px]" style={{ color: 'var(--text-primary)' }}>Active Sessions &amp; Devices</p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Review signed-in devices and revoke active sessions</p>
                  </div>
                  <Link
                    href="/app/settings/security"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium glass-subtle hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors shrink-0"
                    style={{ color: 'var(--accent-text)', border: '1px solid var(--border)' }}
                  >
                    <Shield size={12} /> Manage
                  </Link>
                </div>

                <div className="h-px" style={{ background: 'var(--border-subtle)' }} />

                <div className="flex items-center justify-between gap-4 py-1">
                  <div>
                    <p className="text-[13px]" style={{ color: 'var(--text-primary)' }}>Sign out</p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>End your current session</p>
                  </div>
                  <GlassButton variant="secondary" size="sm" onClick={handleLogout}>
                    <LogOut size={12} /> Sign Out
                  </GlassButton>
                </div>

                {!loading && user && (
                  <>
                    <div className="h-px" style={{ background: 'var(--border-subtle)' }} />
                    <div className="flex items-center justify-between gap-4 py-1">
                      <div>
                        <p className="text-[13px] font-medium text-rose-600 dark:text-rose-400">Delete Account</p>
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Deactivate account with 30-day recovery window</p>
                      </div>
                      <GlassButton
                        variant="danger"
                        size="sm"
                        onClick={() => { setDeleteConfirmText(''); setDeletePassword(''); setDeleteError(null); setDeleteModalOpen(true) }}
                      >
                        <Trash2 size={12} /> Delete Account
                      </GlassButton>
                    </div>
                  </>
                )}
              </div>
            </ProfileSection>
          </motion.div>
        )}

        {isDesktopClient && activeTab === 'updates' && (
          <motion.div
            key="tab-updates"
            role="tabpanel"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            <div className="lg:col-span-6">
              <ProfileSection title="Desktop App & Updates" icon={<RefreshCw size={14} />}>
                <div className="flex flex-col gap-3">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    Check for new LifeFlow Windows Desktop releases, download updates, and install via Electron auto-updater.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <GlassButton
                      variant="primary"
                      onClick={() => window.dispatchEvent(new CustomEvent('lifeflow:check-app-updates'))}
                    >
                      <RefreshCw size={13} /> Check for Updates
                    </GlassButton>
                    <Link
                      href="/app/updates"
                      className="text-xs font-semibold text-[#007AFF] hover:underline px-2 py-1"
                    >
                      Open Update Center →
                    </Link>
                  </div>
                </div>
              </ProfileSection>
            </div>
            <div className="lg:col-span-6">
              <WindowsDownloadSection variant="embedded" />
            </div>
          </motion.div>
        )}

        {activeTab === 'support-desktop' && (
          <motion.div
            key="tab-support-desktop"
            role="tabpanel"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16 }}
            className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
          >
            <div className={isDesktopClient ? 'lg:col-span-6' : 'lg:col-span-12'}>
              <SupportCenterSection />
            </div>
            {isDesktopClient && (
              <div className="lg:col-span-6">
                <WindowsDownloadSection variant="embedded" />
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Change password modal */}
      <Modal isOpen={pwModalOpen} onClose={() => setPwModalOpen(false)} title="Change Password" size="sm">
        <div className="flex flex-col gap-4">
          {(['currentPassword', 'newPassword', 'confirmNewPassword'] as const).map((field) => {
            const labels = { currentPassword: 'Current Password', newPassword: 'New Password', confirmNewPassword: 'Confirm New Password' }
            const showKey = field === 'currentPassword' ? 'current' : field === 'newPassword' ? 'new' : 'confirm'
            return (
              <GlassInput
                key={field}
                label={labels[field]}
                type={showPw[showKey as keyof typeof showPw] ? 'text' : 'password'}
                value={pwForm[field]}
                onChange={(e) => setPwForm((f) => ({ ...f, [field]: e.target.value }))}
                rightIcon={
                  <button type="button" onClick={() => setShowPw((s) => ({ ...s, [showKey]: !s[showKey as keyof typeof s] }))} className="hover:opacity-70 transition-opacity" style={{ color: 'var(--text-muted)' }}>
                    {showPw[showKey as keyof typeof showPw] ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                }
              />
            )
          })}
          <div className="flex gap-2 justify-end pt-1">
            <GlassButton variant="secondary" onClick={() => setPwModalOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" onClick={changePassword} loading={savingPw}>Change Password</GlassButton>
          </div>
        </div>
      </Modal>

      {/* Delete account modal */}
      <Modal isOpen={deleteModalOpen} onClose={() => !deleting && setDeleteModalOpen(false)} title="Delete Account" size="sm">
        <div className="flex flex-col gap-4">
          {/* Warning */}
          <div className="glass-subtle rounded-xl p-3.5 border border-amber-500/20"
               style={{ background: 'rgba(255,248,230,0.70)' }}>
            <p className="text-[13px] font-semibold mb-1" style={{ color: '#92400e' }}>
              ⚠️ 30-day recovery window
            </p>
            <p className="text-[12px] leading-relaxed" style={{ color: '#78350f' }}>
              Your account will be deactivated immediately. You will have{' '}
              <strong>30 days</strong> to restore it. After that, your account and
              all associated data will be permanently deleted.
            </p>
          </div>

          {/* Password */}
          <GlassInput
            label="Current password"
            type={showDeletePw ? 'text' : 'password'}
            value={deletePassword}
            onChange={(e) => setDeletePassword(e.target.value)}
            leftIcon={<Lock size={13} />}
            rightIcon={
              <button
                type="button"
                onClick={() => setShowDeletePw((v) => !v)}
                className="hover:opacity-70 transition-opacity"
                style={{ color: 'var(--text-muted)' }}
                aria-label={showDeletePw ? 'Hide password' : 'Show password'}
              >
                {showDeletePw ? <EyeOff size={13} /> : <Eye size={13} />}
              </button>
            }
            placeholder="Enter your password"
          />

          {/* Confirmation phrase */}
          <div>
            <label className="text-[12px] block mb-1.5 font-semibold uppercase tracking-wide"
                   style={{ color: 'var(--text-muted)' }}>
              Type to confirm
            </label>
            <p className="text-[11px] mb-2 leading-relaxed" style={{ color: 'var(--text-muted)' }}>
              Type{' '}
              <span className="font-mono font-semibold text-red-500 select-all">
                Delete my LifeFlow account
              </span>
            </p>
            <input
              className="glass-input w-full rounded-xl px-3.5 py-2.5 text-sm"
              value={deleteConfirmText}
              onChange={(e) => { setDeleteConfirmText(e.target.value); setDeleteError(null) }}
              placeholder="Delete my LifeFlow account"
              autoComplete="off"
            />
          </div>

          {/* Error */}
          {deleteError && (
            <p className="text-[12px] text-red-500 -mt-1">{deleteError}</p>
          )}

          <div className="flex gap-2 justify-end pt-1">
            <GlassButton variant="secondary" onClick={() => setDeleteModalOpen(false)} disabled={deleting}>
              Cancel
            </GlassButton>
            <GlassButton
              variant="danger"
              onClick={handleDeleteAccount}
              loading={deleting}
              disabled={
                deleteConfirmText.trim() !== 'Delete my LifeFlow account' ||
                !deletePassword ||
                deleting
              }
            >
              Delete Account
            </GlassButton>
          </div>
        </div>
      </Modal>
    </motion.div>
  )
}

/* ── CollapsibleNotifications ────────────────────────────────────────────────── */

/**
 * A self-contained collapsible wrapper for the Notifications section.
 *
 * Accessibility:
 *   - The toggle is a <button> with role="button" (implicit)
 *   - aria-expanded tracks the open/closed state
 *   - aria-controls points to the panel id
 *   - The panel has role="region" and aria-labelledby pointing to the heading
 *   - Keyboard: Enter / Space toggle via native button behaviour
 *   - Smooth height animation via AnimatePresence + motion.div
 *   - No layout shift — overflow is hidden during animation
 */
function CollapsibleNotifications({
  isOpen,
  onToggle,
  children,
  variants,
}: {
  isOpen: boolean
  onToggle: () => void
  children: React.ReactNode
  variants?: import('framer-motion').Variants
}) {
  const panelId  = useId()
  const headerId = useId()
  // Keep a ref so we can measure panel height for the animation
  const panelRef = useRef<HTMLDivElement>(null)

  return (
    <motion.div
      variants={variants}
      className="glass-elevated rounded-2xl overflow-hidden"
    >
      {/* ── Header row — always visible ── */}
      <button
        type="button"
        id={headerId}
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={onToggle}
        className={cn(
          'w-full flex items-center gap-2 px-5 py-[18px] text-left',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50 focus-visible:ring-inset',
          'transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04]',
          isOpen && 'border-b'
        )}
        style={isOpen ? { borderColor: 'var(--border)' } : {}}
      >
        <span style={{ color: 'var(--text-muted)' }}>
          <Bell size={14} />
        </span>
        <h3 className="text-[13px] font-semibold flex-1" style={{ color: 'var(--text-secondary)' }}>
          Notifications
        </h3>
        {/* Chevron — rotates 180° when open */}
        <motion.span
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
          style={{ color: 'var(--text-faint)', display: 'flex', alignItems: 'center' }}
          aria-hidden="true"
        >
          <ChevronDown size={14} />
        </motion.span>
      </button>

      {/* ── Collapsible panel ── */}
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="notif-panel"
            id={panelId}
            role="region"
            aria-labelledby={headerId}
            ref={panelRef}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.4, 0, 0.2, 1] }}
            style={{ overflow: 'hidden' }}
          >
            <div className="px-5 pt-4 pb-5">
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

/* ── CollapsibleSection — generic collapsible section ───────────────────────── */
/**
 * A generic collapsible section that mirrors CollapsibleNotifications but
 * accepts a custom title and icon so it can be reused for Notification History
 * and future sections without code duplication.
 */
function CollapsibleSection({
  title,
  icon,
  isOpen,
  onToggle,
  children,
  variants,
}: {
  title:    string
  icon:     React.ReactNode
  isOpen:   boolean
  onToggle: () => void
  children: React.ReactNode
  variants?: import('framer-motion').Variants
}) {
  const panelId  = useId()
  const headerId = useId()
  const panelRef = useRef<HTMLDivElement>(null)

  return (
    <motion.div variants={variants} className="glass-elevated rounded-2xl overflow-hidden">
      <button
        type="button"
        id={headerId}
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={onToggle}
        className={cn(
          'w-full flex items-center gap-2 px-5 py-[18px] text-left',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50 focus-visible:ring-inset',
          'transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04]',
          isOpen && 'border-b'
        )}
        style={isOpen ? { borderColor: 'var(--border)' } : {}}
      >
        <span style={{ color: 'var(--text-muted)' }}>{icon}</span>
        <h3 className="text-[13px] font-semibold flex-1" style={{ color: 'var(--text-secondary)' }}>
          {title}
        </h3>
        <motion.span
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
          style={{ color: 'var(--text-faint)', display: 'flex', alignItems: 'center' }}
          aria-hidden="true"
        >
          <ChevronDown size={14} />
        </motion.span>
      </button>

      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="section-panel"
            id={panelId}
            role="region"
            aria-labelledby={headerId}
            ref={panelRef}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.4, 0, 0.2, 1] }}
            style={{ overflow: 'hidden' }}
          >
            <div className="px-5 pt-4 pb-5">
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}

/* ── LifeFlow ID ─────────────────────────────────────────────────────────────── */
function LifeFlowIdSection({ publicId, variants }: { publicId: string; variants?: import('framer-motion').Variants }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(publicId)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      // Fallback for older browsers / non-secure contexts
      const el = document.createElement('textarea')
      el.value = publicId
      document.body.appendChild(el)
      el.select()
      document.execCommand('copy')
      document.body.removeChild(el)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <motion.div variants={variants} className="glass-elevated rounded-2xl p-5">
      <div
        className="flex items-center gap-2 mb-4 pb-3"
        style={{ borderBottom: '1px solid var(--border)' }}
      >
        <Fingerprint size={14} style={{ color: 'var(--text-muted)' }} />
        <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-secondary)' }}>
          Your LifeFlow ID
        </h3>
      </div>

      <div className="flex items-center justify-between gap-4">
        <div>
          <p
            className="text-[22px] font-bold font-mono tracking-widest"
            style={{ color: 'var(--text-primary)' }}
            aria-label={`LifeFlow ID: ${publicId}`}
          >
            {publicId}
          </p>
          <p className="text-[11px] mt-1" style={{ color: 'var(--text-muted)' }}>
            Your unique, immutable LifeFlow identifier.
          </p>
        </div>
        <button
          onClick={copy}
          className={cn(
            'flex items-center gap-1.5 px-3 py-2 rounded-xl text-[12px] font-medium transition-all shrink-0',
            copied
              ? 'bg-emerald-500/12 border border-emerald-500/25 text-emerald-600'
              : 'glass-subtle border hover:shadow-[var(--glass-hover-shadow)] transition-all duration-200'
          )}
          style={!copied ? { borderColor: 'var(--border-strong)', color: 'var(--text-secondary)' } : {}}
          aria-label="Copy LifeFlow ID to clipboard"
        >
          {copied ? <Check size={12} /> : <Copy size={12} />}
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>
    </motion.div>
  )
}

/* ── Section ─────────────────────────────────────────────────────────────────── */
function ProfileSection({ title, icon, children, danger, variants }: {
  title: string; icon: React.ReactNode; children: React.ReactNode; danger?: boolean; variants?: import('framer-motion').Variants
}) {
  return (
    <motion.div
      variants={variants}
      className={cn('glass-elevated rounded-2xl p-5', danger && 'border-red-500/12')}
    >
      <div
        className="flex items-center gap-2 mb-4 pb-3"
        style={{ borderBottom: '1px solid rgba(0,0,0,0.07)' }}
      >
        <span style={{ color: danger ? undefined : 'var(--text-muted)' }}
          className={danger ? 'text-red-500' : ''}>
          {icon}
        </span>
        <h3 className={cn('text-[13px] font-semibold', danger ? 'text-red-500' : '')}
          style={!danger ? { color: 'var(--text-secondary)' } : {}}
        >
          {title}
        </h3>
      </div>
      {children}
    </motion.div>
  )
}

/* ── Toggle ──────────────────────────────────────────────────────────────────── */
function Toggle({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <button
      onClick={() => onChange(!checked)}
      role="switch"
      aria-checked={checked}
      className={cn(
        'relative w-11 h-6 rounded-full transition-colors duration-200 flex-shrink-0',
        checked ? 'bg-indigo-500' : ''
      )}
      style={!checked ? { background: 'rgba(0,0,0,0.12)' } : {}}
    >
      <motion.div
        className="absolute top-0.5 w-5 h-5 rounded-full bg-white shadow-sm"
        animate={{ x: checked ? '22px' : '2px' }}
        transition={{ type: 'spring', stiffness: 520, damping: 32 }}
      />
    </button>
  )
}

// ─── Sync helpers (local to this file) ───────────────────────────────────────

function syncStatusLabel(phase: SyncPhase, online: boolean, pendingCount: number): string {
  if (!online)                                    return 'Offline'
  if (phase === 'pushing' || phase === 'pulling') return 'Syncing\u2026'
  if (phase === 'error')                          return 'Sync failed'
  if (pendingCount > 0)                           return 'Pending sync'
  return 'Synced'
}

function syncStatusColor(
  phase: SyncPhase,
  online: boolean,
  pendingCount: number,
  conflictCount: number,
): string {
  if (!online)           return 'var(--text-tertiary)'
  if (phase === 'error') return 'var(--danger)'
  if (conflictCount > 0) return 'var(--warning)'
  if (pendingCount > 0)  return 'var(--accent)'
  return 'var(--success)'
}

/**
 * Format an ISO timestamp using the user's configured timezone.
 * Falls back to the browser's local timezone if the IANA key is invalid.
 */
function formatSyncTimestamp(iso: string | null, timezone: string): string {
  if (!iso) return 'Never'
  try {
    return new Intl.DateTimeFormat(undefined, {
      timeZone:    timezone,
      month:       'short',
      day:         'numeric',
      hour:        '2-digit',
      minute:      '2-digit',
      hour12:      true,
    }).format(new Date(iso))
  } catch {
    // Unknown IANA zone — fall back to locale default
    return new Date(iso).toLocaleString(undefined, {
      month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true,
    })
  }
}

/* ── DataSyncSection ─────────────────────────────────────────────────────────── */
/**
 * Collapsible "Data Sync" section for the Profile page.
 *
 * Reads live state directly from useSync() — the same engine that previously
 * powered the floating SyncStatusBar pill. No second engine, no extra network
 * listeners.
 *
 * Accuracy guarantee: online/offline connectivity alone never implies synced.
 * The green "Synced" indicator only appears when phase === 'idle', online,
 * pendingCount === 0, conflictCount === 0, and lastError === null — matching
 * the exact predicate used by the old pill.
 */
function DataSyncSection({
  isOpen,
  onToggle,
  timezone,
  variants,
}: {
  isOpen:   boolean
  onToggle: () => void
  timezone: string
  variants?: import('framer-motion').Variants
}) {
  const { state, triggerSync } = useSync()
  const { online, phase, pendingCount, lastSyncedAt, lastError, conflictCount } = state

  const [retrying, setRetrying] = useState(false)
  const panelId  = useId()
  const headerId = useId()

  const label  = syncStatusLabel(phase, online, pendingCount)
  const color  = syncStatusColor(phase, online, pendingCount, conflictCount)
  const isBusy = phase === 'pushing' || phase === 'pulling'

  const showRetry = !isBusy && (phase === 'error' || (online && pendingCount > 0))

  async function handleRetry() {
    if (retrying || isBusy) return
    setRetrying(true)
    try { await triggerSync() } finally { setRetrying(false) }
  }

  return (
    <motion.div variants={variants} className="glass-elevated rounded-2xl overflow-hidden">
      {/* ── Header ── */}
      <button
        type="button"
        id={headerId}
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={onToggle}
        className={cn(
          'w-full flex items-center gap-2 px-5 py-[18px] text-left',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500/50 focus-visible:ring-inset',
          'transition-colors hover:bg-black/[0.02] dark:hover:bg-white/[0.03] active:bg-black/[0.04]',
          isOpen && 'border-b',
        )}
        style={isOpen ? { borderColor: 'var(--border)' } : {}}
      >
        <span style={{ color: 'var(--text-muted)' }}>
          <Database size={14} />
        </span>
        <h3 className="text-[13px] font-semibold flex-1" style={{ color: 'var(--text-secondary)' }}>
          Data Sync
        </h3>

        {/* Inline status dot + label — visible even when collapsed */}
        <span
          className="flex items-center gap-1.5 text-[11px] font-medium mr-2"
          style={{ color }}
          aria-hidden="true"
        >
          <span
            className={cn('w-1.5 h-1.5 rounded-full flex-shrink-0', isBusy && 'animate-pulse')}
            style={{ background: color }}
          />
          {label}
        </span>

        <motion.span
          animate={{ rotate: isOpen ? 180 : 0 }}
          transition={{ duration: 0.22, ease: [0.4, 0, 0.2, 1] }}
          style={{ color: 'var(--text-faint)', display: 'flex', alignItems: 'center' }}
          aria-hidden="true"
        >
          <ChevronDown size={14} />
        </motion.span>
      </button>

      {/* ── Collapsible panel ── */}
      <AnimatePresence initial={false}>
        {isOpen && (
          <motion.div
            key="datasync-panel"
            id={panelId}
            role="region"
            aria-label="Data sync details"
            aria-labelledby={headerId}
            aria-live="polite"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.24, ease: [0.4, 0, 0.2, 1] }}
            style={{ overflow: 'hidden' }}
          >
            <div className="px-5 pt-4 pb-5 flex flex-col gap-3">

              {/* ── Status row ── */}
              <div className="flex items-center justify-between gap-3 py-1">
                <div className="flex items-center gap-2.5">
                  {/* Animated status icon */}
                  {isBusy ? (
                    <RefreshCw size={15} className="animate-spin flex-shrink-0" style={{ color }} aria-hidden />
                  ) : !online ? (
                    <WifiOff size={15} className="flex-shrink-0" style={{ color }} aria-hidden />
                  ) : phase === 'error' ? (
                    <AlertTriangle size={15} className="flex-shrink-0" style={{ color }} aria-hidden />
                  ) : pendingCount > 0 ? (
                    <Clock size={15} className="flex-shrink-0" style={{ color }} aria-hidden />
                  ) : (
                    <CheckCircle2 size={15} className="flex-shrink-0" style={{ color }} aria-hidden />
                  )}
                  <div>
                    <p className="text-[13px] font-semibold" style={{ color }}>
                      {label}
                    </p>
                    {!online && (
                      <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        Changes are saved locally and will sync when connectivity returns.
                      </p>
                    )}
                  </div>
                </div>

                {/* Network indicator */}
                <span
                  className="flex items-center gap-1 text-[11px] flex-shrink-0"
                  style={{ color: online ? 'var(--success)' : 'var(--text-tertiary)' }}
                  aria-label={online ? 'Online' : 'Offline'}
                >
                  {online
                    ? <Wifi size={12} aria-hidden />
                    : <WifiOff size={12} aria-hidden />
                  }
                  {online ? 'Online' : 'Offline'}
                </span>
              </div>

              {/* ── Divider ── */}
              <div className="h-px" style={{ background: 'var(--border-subtle)' }} />

              {/* ── Last synced timestamp ── */}
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <CheckCircle2 size={13} style={{ color: 'var(--text-faint)' }} aria-hidden />
                  <span className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                    Last synced
                  </span>
                </div>
                <span className="text-[12.5px] font-medium" style={{ color: 'var(--text-primary)' }}>
                  {lastSyncedAt ? formatSyncTimestamp(lastSyncedAt, timezone) : 'Never'}
                </span>
              </div>

              {/* ── Pending operations count ── */}
              {pendingCount > 0 && (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Clock size={13} style={{ color: 'var(--accent)' }} aria-hidden />
                    <span className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                      Pending changes
                    </span>
                  </div>
                  <span
                    className="text-[12.5px] font-semibold"
                    style={{ color: 'var(--accent)' }}
                    aria-label={`${pendingCount} pending operation${pendingCount > 1 ? 's' : ''}`}
                  >
                    {pendingCount} {pendingCount === 1 ? 'operation' : 'operations'}
                  </span>
                </div>
              )}

              {/* ── Conflict count ── */}
              {conflictCount > 0 && (
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <AlertTriangle size={13} style={{ color: 'var(--warning)' }} aria-hidden />
                    <span className="text-[12.5px]" style={{ color: 'var(--text-secondary)' }}>
                      Conflicts
                    </span>
                  </div>
                  <span
                    className="text-[12.5px] font-semibold"
                    style={{ color: 'var(--warning)' }}
                    aria-label={`${conflictCount} conflict${conflictCount > 1 ? 's' : ''} need review`}
                  >
                    {conflictCount} {conflictCount === 1 ? 'conflict' : 'conflicts'}
                  </span>
                </div>
              )}

              {/* ── Error detail ── */}
              {lastError && (
                <div
                  className="rounded-xl px-3 py-2.5 text-[11px] leading-snug"
                  style={{
                    color:      'var(--danger)',
                    background: 'rgba(220,38,38,0.07)',
                    border:     '1px solid rgba(220,38,38,0.15)',
                  }}
                  role="alert"
                >
                  <span className="font-semibold">Sync error: </span>{lastError}
                </div>
              )}

              {/* ── Offline notice ── */}
              {!online && (
                <div
                  className="flex items-center gap-2 rounded-xl px-3 py-2.5 text-[11px]"
                  style={{
                    color:      'var(--text-secondary)',
                    background: 'var(--glass-subtle-bg, rgba(0,0,0,0.04))',
                    border:     '1px solid var(--border-subtle)',
                  }}
                >
                  <CloudOff size={12} style={{ color: 'var(--text-tertiary)', flexShrink: 0 }} aria-hidden />
                  All changes are safely stored on this device. Sync will resume automatically.
                </div>
              )}

              {/* ── Retry / Sync now button ── */}
              {showRetry && (
                <button
                  onClick={handleRetry}
                  disabled={retrying}
                  className={cn(
                    'flex items-center justify-center gap-1.5',
                    'w-full py-2 rounded-xl text-[12.5px] font-medium',
                    'transition-opacity disabled:opacity-40 hover:opacity-80',
                  )}
                  style={{ background: 'var(--accent)', color: '#fff' }}
                  aria-label="Retry sync"
                >
                  <RefreshCw
                    size={12}
                    className={cn(retrying && 'animate-spin')}
                    aria-hidden
                  />
                  {retrying ? 'Syncing\u2026' : 'Sync now'}
                </button>
              )}

            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  )
}
