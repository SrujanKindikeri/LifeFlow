import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ActivityIndicator,
  AppState,
  StyleSheet,
  Text,
  TouchableOpacity,
  useColorScheme,
  View,
} from 'react-native'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import Ionicons from '@react-native-vector-icons/ionicons'
import { navigateToRoute } from '../navigation/navigationRef'
import {
  ApiAuthError,
  ApiNetworkError,
  setOnConsentRequiredListener,
  setOnSessionExpiredListener,
} from '../api/client'
import { activityApi, appUpdatesApi, authApi, commandCenterApi, legalApi, notificationsApi, profileApi, type MobileAppUpdateCheckResponse } from '../api/domain'
import { AppUpdateModal } from '../components/AppUpdateModal'
import { LegalConsentModal } from '../components/LegalConsentModal'
import { MOBILE_APP_VERSION, MOBILE_BUILD_NUMBER } from '../config/appVersion'
import { getInstalledAndroidAppInfo } from '../modules/appUpdater'
import { floatingLauncher } from '../modules/floatingLauncher'
import { getMobileDatabase, type MobileOfflineDatabase } from '../db/sqlite'
import {
  getAndroidNotificationPermissionState,
  isAndroidNotificationCategoryEnabled,
  isAndroidWithinQuietHours,
  registerAndroidPushNotifications,
  resolveAndroidChannelForType,
  showLocalAndroidNotification,
  subscribeAndroidPushLifecycle,
  unregisterCurrentAndroidPushToken,
  type AndroidNotificationTapTarget,
} from '../notifications/push'
import { authenticateWithBiometrics, getBiometricCapability } from '../security/biometricLock'
import { secureStorage, type StoredUserSummary } from '../security/secureStorage'
import { subscribeToConnectivity } from '../sync/network'
import { MobileSyncEngine } from '../sync/syncEngine'
import { DARK_PALETTE, LIGHT_PALETTE, type ThemePalette } from '../theme/tokens'
import type { AppTheme, MobileAdminUser, MobileUser, SyncState } from '../types'

// ── Theme Context ─────────────────────────────────────────────────────────────

interface ThemeContextValue {
  themePreference: AppTheme
  palette: ThemePalette
  isDark: boolean
  setThemePreference: (theme: AppTheme, persistToServer?: boolean) => Promise<void>
}

const ThemeContext = createContext<ThemeContextValue | null>(null)

export function useAppTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext)
  if (!ctx) throw new Error('useAppTheme must be used inside AppProviders')
  return ctx
}

// ── Toast Context ─────────────────────────────────────────────────────────────

type ToastTone = 'info' | 'success' | 'warning' | 'danger'

interface ToastMessage {
  id: number
  text: string
  tone: ToastTone
}

interface ToastContextValue {
  showToast: (text: string, tone?: ToastTone) => void
}

const ToastContext = createContext<ToastContextValue | null>(null)

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast must be used inside AppProviders')
  return ctx
}

// ── Auth & Sync Context ───────────────────────────────────────────────────────

interface AuthSyncContextValue {
  status: 'loading' | 'authenticated' | 'admin_authenticated' | 'unauthenticated'
  user: MobileUser | null
  adminUser: MobileAdminUser | null
  userSummary: StoredUserSummary | null
  userId: string | null
  biometricLocked: boolean
  biometricEnabled: boolean
  biometricSupported: boolean
  db: MobileOfflineDatabase | null
  syncState: SyncState
  assistantOpen: boolean
  setAssistantOpen: (open: boolean) => void
  unlockWithBiometrics: () => Promise<boolean>
  setBiometricLockEnabled: (enabled: boolean) => Promise<void>
  completeLogin: (fallbackUser?: { name: string; email: string }) => Promise<void>
  completeAdminLogin: (adminToken: string, admin: MobileAdminUser) => Promise<void>
  refreshProfile: () => Promise<MobileUser | null>
  syncNow: () => Promise<SyncState | null>
  appUpdateInfo: MobileAppUpdateCheckResponse | null
  checkingUpdates: boolean
  lastUpdateCheckAt: string | null
  openAppUpdateModal: () => void
  checkForAppUpdates: (manual?: boolean) => Promise<void>
  signOut: (reasonMessage?: string) => Promise<void>
  updateUserLocal: (user: MobileUser) => void
}

const AuthSyncContext = createContext<AuthSyncContextValue | null>(null)

export function useAuthSync(): AuthSyncContextValue {
  const ctx = useContext(AuthSyncContext)
  if (!ctx) throw new Error('useAuthSync must be used inside AppProviders')
  return ctx
}

function buildMobileHeartbeatSessionId(uid: string): string {
  const hex = uid.replace(/[^a-f0-9]/gi, '').padEnd(24, '0').slice(0, 24)
  return `a1000000-${hex.slice(0, 4)}-4${hex.slice(4, 7)}-8${hex.slice(7, 10)}-${hex.slice(10, 22)}`
}

function toFullUserFallback(summary: StoredUserSummary): MobileUser {
  return {
    _id: summary.userId,
    publicId: summary.publicId,
    name: summary.name,
    email: summary.email,
    currency: summary.currency || 'INR',
    timezone: summary.timezone || 'UTC',
    upiId: null,
    emailOtpEnabled: false,
    twoFactorEnabled: false,
    twoFactorEnabledAt: null,
    notificationPreferences: {
      taskReminders: true,
      habitReminders: true,
      spendingAlerts: true,
      dailySummary: true,
    },
    emailNotifications: {
      enabled: true,
      taskReminders: true,
      habitReminders: true,
      spendingAlerts: true,
      dailySummary: true,
      weeklySummary: true,
    },
    appearancePreferences: {
      theme: 'system',
      nightShiftEnabled: false,
      nightShiftStart: '21:00',
      nightShiftEnd: '07:00',
      turnToneEnabled: true,
      turnToneVolume: 0.7,
    },
  }
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const systemScheme = useColorScheme()
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: 1,
            staleTime: 30_000,
            gcTime: 10 * 60 * 1000,
            refetchOnWindowFocus: false,
          },
        },
      }),
  )

  const [themePreference, setThemePrefState] = useState<AppTheme>('system')
  const [status, setStatus] = useState<'loading' | 'authenticated' | 'admin_authenticated' | 'unauthenticated'>('loading')
  const [user, setUser] = useState<MobileUser | null>(null)
  const [adminUser, setAdminUser] = useState<MobileAdminUser | null>(null)
  const [userSummary, setUserSummary] = useState<StoredUserSummary | null>(null)
  const [biometricSupported, setBiometricSupported] = useState(false)
  const [biometricEnabled, setBiometricEnabledState] = useState(false)
  const [biometricLocked, setBiometricLocked] = useState(false)
  const [needsLegalConsent, setNeedsLegalConsent] = useState(false)
  const [consentVersions, setConsentVersions] = useState({ terms: '1.0.0', privacy: '1.0.0' })
  const [assistantOpen, setAssistantOpen] = useState(false)
  const [notifOnboardingVisible, setNotifOnboardingVisible] = useState(false)
  const [notifOnboardingDenied, setNotifOnboardingDenied] = useState(false)
  const [notifOnboardingBusy, setNotifOnboardingBusy] = useState(false)
  const [appUpdateInfo, setAppUpdateInfo] = useState<MobileAppUpdateCheckResponse | null>(null)
  const [appUpdateModalVisible, setAppUpdateModalVisible] = useState(false)
  const [checkingUpdates, setCheckingUpdates] = useState(false)
  const [lastUpdateCheckAt, setLastUpdateCheckAt] = useState<string | null>(null)
  const [mobileDeviceId, setMobileDeviceId] = useState<string | null>(null)
  const lastUpdateCheckAtRef = useRef<number>(0)
  const lastNotifiedUpdateVersionRef = useRef<string | null>(null)
  const [db, setDb] = useState<MobileOfflineDatabase | null>(null)
  const [syncState, setSyncState] = useState<SyncState>({
    isOnline: true,
    phase: 'idle',
    pendingCount: 0,
    conflictCount: 0,
    lastSyncedAt: null,
    lastError: null,
  })
  const [toast, setToast] = useState<ToastMessage | null>(null)

  const syncEngineRef = useRef<MobileSyncEngine | null>(null)
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const appStateRef = useRef(AppState.currentState)
  const userIdRef = useRef<string | null>(null)
  const statusRef = useRef(status)
  const biometricLockedRef = useRef(biometricLocked)
  const pendingNotificationTargetRef = useRef<AndroidNotificationTapTarget | null>(null)
  const shownAndroidNotifIdsRef = useRef<Set<string>>(new Set())
  userIdRef.current = user?._id ?? userSummary?.userId ?? null

  useEffect(() => {
    statusRef.current = status
    biometricLockedRef.current = biometricLocked
    if (status === 'authenticated' && !biometricLocked && pendingNotificationTargetRef.current) {
      const pending = pendingNotificationTargetRef.current
      pendingNotificationTargetRef.current = null
      const timer = setTimeout(() => {
        if (pending.notificationId) {
          void notificationsApi.markRead(pending.notificationId, true).catch(() => undefined)
        }
        try {
          navigateToRoute(pending.route)
        } catch {
          // ignore
        }
      }, 140)
      return () => clearTimeout(timer)
    }
  }, [status, biometricLocked])

  const isDark = useMemo(() => {
    if (themePreference === 'dark') return true
    if (themePreference === 'light') return false
    return systemScheme === 'dark'
  }, [themePreference, systemScheme])

  const palette = isDark ? DARK_PALETTE : LIGHT_PALETTE

  const showToast = useCallback((text: string, tone: ToastTone = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current)
    const id = Date.now()
    setToast({ id, text, tone })
    toastTimerRef.current = setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr))
    }, 3400)
  }, [])

  const checkForAppUpdates = useCallback(
    async (manual = true) => {
      if (status !== 'authenticated') return
      if (!syncState.isOnline) {
        if (manual) {
          showToast('You are offline. Connect to check for updates.', 'warning')
        }
        return
      }
      const now = Date.now()
      if (!manual && now - lastUpdateCheckAtRef.current < 30 * 60 * 1000) return
      lastUpdateCheckAtRef.current = now
      setCheckingUpdates(true)
      try {
        const devId = await secureStorage.getOrCreateMobileDeviceId()
        setMobileDeviceId(devId)

        const osInfo = await getInstalledAndroidAppInfo()
        const effectiveVersion = osInfo?.versionName || MOBILE_APP_VERSION
        const effectiveBuildNumber =
          osInfo && Number.isFinite(osInfo.versionCode) && osInfo.versionCode > 0
            ? Math.floor(osInfo.versionCode)
            : MOBILE_BUILD_NUMBER

        // Detect successful upgrade on next launch (check() below also records installedVersion on server)
        const pendingInstalled = await secureStorage.getPendingUpdateVersion().catch(() => null)
        if (pendingInstalled && pendingInstalled === effectiveVersion) {
          await secureStorage.setPendingUpdateVersion(null).catch(() => undefined)
          showToast(`Updated to LifeFlow v${effectiveVersion}`, 'success')
        }

        const res = await appUpdatesApi.check({
          platform: 'android',
          installedVersion: effectiveVersion,
          buildNumber: effectiveBuildNumber,
          deviceId: devId,
          manual,
        })
        setAppUpdateInfo(res)
        setLastUpdateCheckAt(res.lastCheckedAt || new Date().toISOString())
        if (res.updateAvailable && res.latestRelease) {
          if (manual || res.shouldShowPopup) {
            setAppUpdateModalVisible(true)
          }
          if (lastNotifiedUpdateVersionRef.current !== res.latestRelease.version) {
            lastNotifiedUpdateVersionRef.current = res.latestRelease.version
            void showLocalAndroidNotification({
              tag: `app-update-${res.latestRelease.version}`,
              title: `LifeFlow v${res.latestRelease.version} Available`,
              body:
                res.latestRelease.releaseNotes[0] ||
                `Tap to update LifeFlow from v${res.installedVersion} to v${res.latestRelease.version}.`,
              channelId: resolveAndroidChannelForType('general'),
              data: { route: '/notifications', action: 'app_update' },
            }).catch(() => undefined)
          }
        } else if (manual) {
          showToast(`LifeFlow is up to date (v${effectiveVersion})`, 'success')
        }
      } catch {
        if (manual) {
          showToast('Unable to check for updates right now', 'warning')
        }
      } finally {
        setCheckingUpdates(false)
      }
    },
    [status, syncState.isOnline, showToast],
  )

  useEffect(() => {
    if (status === 'authenticated' && !biometricLocked && !needsLegalConsent) {
      void checkForAppUpdates(false)
    }
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && status === 'authenticated' && !biometricLocked && !needsLegalConsent) {
        void checkForAppUpdates(false)
      }
    })
    return () => sub.remove()
  }, [status, biometricLocked, needsLegalConsent, checkForAppUpdates])

  const setThemePreference = useCallback(
    async (next: AppTheme, persistToServer = true) => {
      setThemePrefState(next)
      await secureStorage.setThemePreference(next).catch(() => undefined)
      if (persistToServer && userIdRef.current) {
        profileApi
          .updateAppearance({ theme: next })
          .then((res) => {
            if (res.user) setUser(res.user)
          })
          .catch(() => undefined)
      }
    },
    [],
  )

  const persistUserSummary = useCallback(async (u: MobileUser) => {
    const summary: StoredUserSummary = {
      userId: u._id,
      publicId: u.publicId,
      name: u.name,
      email: u.email,
      currency: u.currency || 'INR',
      timezone: u.timezone || 'UTC',
    }
    setUserSummary(summary)
    await secureStorage.setUserSummary(summary)
  }, [])

  const refreshConsentStatus = useCallback(async (isAdmin: boolean) => {
    try {
      const state = isAdmin ? await legalApi.getAdminConsent() : await legalApi.getConsent()
      setConsentVersions({
        terms: state.currentTermsVersion || '1.0.0',
        privacy: state.currentPrivacyVersion || '1.0.0',
      })
      setNeedsLegalConsent(Boolean(state.needsReacceptance))
    } catch {
      // Offline or unreachable — keep existing state; API 403 LEGAL_CONSENT_REQUIRED will trigger if needed
    }
  }, [])

  const syncNow = useCallback(async (): Promise<SyncState | null> => {
    const engine = syncEngineRef.current
    const uid = userIdRef.current
    if (!engine || !uid) return null
    await floatingLauncher.flushOfflineQueue().catch(() => 0)
    const nextState = await engine.syncNow(uid)
    void (async () => {
      try {
        const deviceId = `android-${uid}`
        void notificationsApi.registerNativeDevice(deviceId).catch(() => undefined)
        const res = await notificationsApi.list(true)
        const list = Array.isArray(res.notifications) ? res.notifications : []
        const prefs = (user?.notificationPreferences ?? {}) as Record<string, unknown>
        const inQuietHours = isAndroidWithinQuietHours(new Date(), user?.timezone, prefs)
        for (const n of list.slice(0, 10)) {
          if (n.read || !n._id || shownAndroidNotifIdsRef.current.has(n._id)) continue
          shownAndroidNotifIdsRef.current.add(n._id)
          void notificationsApi.ackDelivery(n._id, 'device_received', deviceId).catch(() => undefined)
          const ext = n as typeof n & {
            deepLink?: string
            target?: { module?: string; entityId?: string }
          }
          const isSecurity = String(n.type ?? '').toLowerCase() === 'security'
          const catKey = ext.target?.module ?? n.type
          if (!isSecurity && (inQuietHours || !isAndroidNotificationCategoryEnabled(prefs, catKey))) {
            continue
          }
          const shown = await showLocalAndroidNotification({
            tag: `notif-${n._id}`,
            title: n.title,
            body: n.message,
            channelId: resolveAndroidChannelForType(n.type, ext.target?.module),
            data: {
              notificationId: n._id,
              type: n.type,
              target: ext.target,
              deepLink: ext.deepLink,
              lockScreenVisibility:
                (user?.notificationPreferences as { lockScreenVisibility?: string } | undefined)
                  ?.lockScreenVisibility ?? 'private',
            },
          })
          if (shown) {
            void notificationsApi.ackDelivery(n._id, 'displayed', deviceId).catch(() => undefined)
          }
        }
      } catch {
        // Offline or transient error
      }
    })()
    return nextState
  }, [user?.notificationPreferences, user?.timezone])

  const signOut = useCallback(
    async (reasonMessage?: string) => {
      await unregisterCurrentAndroidPushToken().catch(() => undefined)
      const adminToken = await secureStorage.getAdminSessionToken()
      if (adminToken) {
        await commandCenterApi.logoutAdmin().catch(() => undefined)
      }
      const refreshToken = await secureStorage.getRefreshToken().catch(() => null)
      await authApi.logout(refreshToken).catch(() => undefined)
      await secureStorage.clearAuthCredentials()
      setUser(null)
      setAdminUser(null)
      setUserSummary(null)
      setBiometricLocked(false)
      setAssistantOpen(false)
      setStatus('unauthenticated')
      queryClient.clear()
      setNeedsLegalConsent(false)
      if (reasonMessage) {
        showToast(reasonMessage, 'warning')
      }
    },
    [queryClient, showToast],
  )

  const refreshProfile = useCallback(async (): Promise<MobileUser | null> => {
    try {
      const res = await authApi.getMe()
      if (res.user) {
        setUser(res.user)
        await persistUserSummary(res.user)
        if (res.user.appearancePreferences?.theme) {
          setThemePrefState(res.user.appearancePreferences.theme)
          await secureStorage
            .setThemePreference(res.user.appearancePreferences.theme)
            .catch(() => undefined)
        }
        return res.user
      }
    } catch (err) {
      if (err instanceof ApiAuthError) {
        return null
      }
      if (!(err instanceof ApiNetworkError)) {
        // Ignore transient offline errors so user keeps offline access
      }
    }
    return null
  }, [persistUserSummary])

  const completeLogin = useCallback(
    async (fallbackUser?: { name: string; email: string }) => {
      await secureStorage.clearAdminCredentials()
      setAdminUser(null)
      const profile = await refreshProfile()
      const uid = profile?._id ?? userSummary?.userId ?? null
      if (!profile && fallbackUser) {
        // Still try fetching /api/auth/me once more if needed
        const retry = await refreshProfile()
        if (!retry && userSummary) {
          setUser(toFullUserFallback(userSummary))
        }
      }
      if (uid) {
        const bio = await secureStorage.isBiometricEnabled(uid)
        setBiometricEnabledState(bio)
      }
      setBiometricLocked(false)
      setStatus('authenticated')
      void refreshConsentStatus(false)
      if (uid) {
        void activityApi.sendHeartbeat('expenses', buildMobileHeartbeatSessionId(uid)).catch(() => undefined)
        void (async () => {
          const seen = await secureStorage.getNotificationOnboardingState(uid)
          const permState = await getAndroidNotificationPermissionState()
          if (!seen && permState !== 'unavailable') {
            setNotifOnboardingVisible(true)
          } else if (permState === 'granted') {
            void notificationsApi.registerNativeDevice(`android-${uid}`).catch(() => undefined)
          }
        })()
      }
      void syncNow()
    },
    [refreshConsentStatus, refreshProfile, syncNow, userSummary],
  )

  const completeAdminLogin = useCallback(
    async (adminToken: string, admin: MobileAdminUser) => {
      await secureStorage.clearAuthCredentials()
      await secureStorage.setAdminSessionToken(adminToken)
      await secureStorage.setAdminUser(admin)
      setUser(null)
      setUserSummary(null)
      setBiometricLocked(false)
      setAdminUser(admin)
      setStatus('admin_authenticated')
      void refreshConsentStatus(true)
    },
    [refreshConsentStatus],
  )

  const unlockWithBiometrics = useCallback(async (): Promise<boolean> => {
    const res = await authenticateWithBiometrics('Unlock LifeFlow')
    if (res.success) {
      setBiometricLocked(false)
      return true
    }
    if (res.error) showToast(res.error, 'warning')
    return false
  }, [showToast])

  const setBiometricLockEnabled = useCallback(
    async (enabled: boolean) => {
      const uid = userIdRef.current
      if (!uid) return
      if (enabled) {
        const cap = await getBiometricCapability()
        if (!cap.supported || !cap.enrolled) {
          showToast('Configure fingerprint or face unlock in Android Settings first.', 'warning')
          return
        }
        const check = await authenticateWithBiometrics('Confirm biometrics to lock LifeFlow')
        if (!check.success) return
      }
      await secureStorage.setBiometricEnabled(uid, enabled)
      setBiometricEnabledState(enabled)
      showToast(enabled ? 'Biometric app lock enabled' : 'Biometric app lock disabled', 'success')
    },
    [showToast],
  )

  // Initial bootstrap: SQLite, SecureStore session & theme, biometrics capability, connectivity
  useEffect(() => {
    let mounted = true
    let unsubSync: (() => void) | null = null
    let unsubNet: (() => void) | null = null

    setOnSessionExpiredListener((reason) => {
      if (!mounted) return
      const msg =
        reason === 'absolute_expired'
          ? 'Your session reached its 7-day limit. Please log in again.'
          : reason === 'idle_expired'
            ? 'Your session expired due to inactivity. Please log in again.'
            : 'Please log in again.'
      void signOut(msg)
    })

    setOnConsentRequiredListener(() => {
      if (mounted) setNeedsLegalConsent(true)
    })

    ;(async () => {
      try {
        const savedTheme = await secureStorage.getThemePreference()
        if (savedTheme && mounted) setThemePrefState(savedTheme)

        const cap = await getBiometricCapability()
        if (mounted) setBiometricSupported(cap.supported && cap.enrolled)

        const offlineDb = await getMobileDatabase()
        if (!mounted) return
        setDb(offlineDb)

        const engine = new MobileSyncEngine({ db: offlineDb })
        syncEngineRef.current = engine
        unsubSync = engine.subscribe((next) => {
          if (mounted) setSyncState(next)
        })

        unsubNet = subscribeToConnectivity((online) => {
          engine.setOnline(online, userIdRef.current ?? undefined)
          if (online && userIdRef.current) {
            void engine.syncNow(userIdRef.current)
          }
        })

        const [token, summary, adminToken, storedAdmin, keepSignedIn] = await Promise.all([
          secureStorage.getSessionToken(),
          secureStorage.getUserSummary(),
          secureStorage.getAdminSessionToken(),
          secureStorage.getAdminUser(),
          secureStorage.getKeepSignedIn(),
        ])

        if (!keepSignedIn && (token || adminToken)) {
          await secureStorage.clearAuthCredentials()
          if (mounted) setStatus('unauthenticated')
          return
        }

        if (adminToken && storedAdmin && !token) {
          if (mounted) {
            setAdminUser(storedAdmin)
            setStatus('admin_authenticated')
          }
          void refreshConsentStatus(true)
          commandCenterApi
            .getAdminMe()
            .then((res) => {
              if (mounted && res.admin) setAdminUser(res.admin)
            })
            .catch(async (err) => {
              if (err instanceof ApiAuthError && mounted) {
                await secureStorage.clearAdminCredentials()
                setAdminUser(null)
                setStatus('unauthenticated')
              }
            })
          return
        }

        if (!token || !summary) {
          if (mounted) setStatus('unauthenticated')
          return
        }

        if (mounted) {
          setUserSummary(summary)
          setUser(toFullUserFallback(summary))
          setSyncState(engine.getState(summary.userId))
        }

        const bioEnabled = await secureStorage.isBiometricEnabled(summary.userId)
        if (mounted) {
          setBiometricEnabledState(bioEnabled)
          setBiometricLocked(bioEnabled)
          setStatus('authenticated')
        }

        // Refresh profile, consent & sync when online without blocking offline launch
        void refreshConsentStatus(false)
        void refreshProfile()
        void engine.syncNow(summary.userId)
        void (async () => {
          const seen = await secureStorage.getNotificationOnboardingState(summary.userId)
          const permState = await getAndroidNotificationPermissionState()
          if (!seen && permState !== 'unavailable') {
            setNotifOnboardingVisible(true)
          } else if (permState === 'granted') {
            void notificationsApi.registerNativeDevice(`android-${summary.userId}`).catch(() => undefined)
          }
        })()
      } catch {
        if (mounted) setStatus('unauthenticated')
      }
    })()

    let cleanupPushLifecycle: (() => void) | null = null
    void subscribeAndroidPushLifecycle((target) => {
      if (statusRef.current === 'authenticated' && !biometricLockedRef.current) {
        if (target.notificationId) {
          const uid = userIdRef.current
          void notificationsApi.markRead(target.notificationId, true).catch(() => undefined)
          if (uid) {
            void notificationsApi.ackDelivery(target.notificationId, 'clicked', `android-${uid}`).catch(() => undefined)
          }
        }
        try {
          navigateToRoute(target.route)
        } catch {
          pendingNotificationTargetRef.current = target
        }
      } else {
        // Preserve across cold start, login, or biometric unlock
        pendingNotificationTargetRef.current = target
      }
    }).then((unsub) => {
      if (mounted) cleanupPushLifecycle = unsub
      else unsub()
    })

    return () => {
      mounted = false
      cleanupPushLifecycle?.()
      unsubSync?.()
      unsubNet?.()
      setOnSessionExpiredListener(null)
      setOnConsentRequiredListener(null)
    }
  }, [refreshConsentStatus, refreshProfile, signOut])

  // Keep-alive & foreground biometric lock + auto-sync
  useEffect(() => {
    const sub = AppState.addEventListener('change', async (nextState) => {
      const prev = appStateRef.current
      appStateRef.current = nextState

      if (prev?.match(/inactive|background/) && nextState === 'active') {
        const uid = userIdRef.current
        if (uid) {
          const bio = await secureStorage.isBiometricEnabled(uid)
          if (bio) {
            setBiometricLocked(true)
          }
          void authApi.sessionKeepAlive().catch(() => undefined)
          void syncNow()
        }
      }
    })

    const sendAndroidHeartbeat = () => {
      const uid = userIdRef.current
      if (!uid || appStateRef.current !== 'active' || !syncState.isOnline) return
      const s = syncEngineRef.current?.getState(uid)
      void activityApi
        .sendHeartbeat(
          'general',
          buildMobileHeartbeatSessionId(uid),
          s
            ? {
                lastSyncAt: s.lastSyncedAt,
                pendingCount: s.pendingCount,
                failedCount: s.conflictCount,
                lastError: s.lastError,
              }
            : undefined,
        )
        .catch(() => undefined)
    }

    const heartbeat = setInterval(() => {
      if (userIdRef.current && appStateRef.current === 'active' && syncState.isOnline) {
        void authApi.sessionKeepAlive().catch(() => undefined)
        sendAndroidHeartbeat()
      }
    }, 60 * 1000)

    return () => {
      sub.remove()
      clearInterval(heartbeat)
    }
  }, [syncNow, syncState.isOnline])

  const themeValue = useMemo<ThemeContextValue>(
    () => ({
      themePreference,
      palette,
      isDark,
      setThemePreference,
    }),
    [themePreference, palette, isDark, setThemePreference],
  )

  const toastValue = useMemo<ToastContextValue>(() => ({ showToast }), [showToast])

  const authSyncValue = useMemo<AuthSyncContextValue>(
    () => ({
      status,
      user,
      adminUser,
      userSummary,
      userId: user?._id ?? userSummary?.userId ?? null,
      biometricLocked,
      biometricEnabled,
      biometricSupported,
      db,
      syncState,
      assistantOpen,
      setAssistantOpen,
      unlockWithBiometrics,
      setBiometricLockEnabled,
      completeLogin,
      completeAdminLogin,
      refreshProfile,
      syncNow,
      appUpdateInfo,
      checkingUpdates,
      lastUpdateCheckAt,
      openAppUpdateModal: () => setAppUpdateModalVisible(true),
      checkForAppUpdates,
      signOut,
      updateUserLocal: (nextUser: MobileUser) => {
        setUser(nextUser)
        void persistUserSummary(nextUser)
      },
    }),
    [
      status,
      user,
      adminUser,
      userSummary,
      biometricLocked,
      biometricEnabled,
      biometricSupported,
      db,
      syncState,
      assistantOpen,
      setAssistantOpen,
      unlockWithBiometrics,
      setBiometricLockEnabled,
      completeLogin,
      completeAdminLogin,
      refreshProfile,
      syncNow,
      appUpdateInfo,
      checkingUpdates,
      lastUpdateCheckAt,
      checkForAppUpdates,
      signOut,
      persistUserSummary,
    ],
  )

  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeContext.Provider value={themeValue}>
          <ToastContext.Provider value={toastValue}>
            <AuthSyncContext.Provider value={authSyncValue}>
              <View style={{ flex: 1, backgroundColor: palette.background }}>
                {children}

                {status === 'authenticated' && biometricLocked ? (
                  <BiometricLockOverlay
                    palette={palette}
                    userName={user?.name ?? userSummary?.name ?? 'LifeFlow'}
                    onUnlock={unlockWithBiometrics}
                    onSignOut={() => void signOut()}
                  />
                ) : null}

                <LegalConsentModal
                  visible={
                    (status === 'authenticated' || status === 'admin_authenticated') &&
                    !biometricLocked &&
                    needsLegalConsent
                  }
                  palette={palette}
                  currentTermsVersion={consentVersions.terms}
                  currentPrivacyVersion={consentVersions.privacy}
                  isAdminAccount={status === 'admin_authenticated'}
                  onAccepted={async () => {
                    setNeedsLegalConsent(false)
                    if (status === 'authenticated') {
                      void refreshProfile()
                      void syncNow()
                    }
                  }}
                  onSignOut={() => signOut()}
                />

                <AppUpdateModal
                  visible={
                    status === 'authenticated' &&
                    !biometricLocked &&
                    !needsLegalConsent &&
                    appUpdateModalVisible
                  }
                  updateInfo={appUpdateInfo}
                  deviceId={mobileDeviceId}
                  onClose={() => setAppUpdateModalVisible(false)}
                />

                {notifOnboardingVisible &&
                status === 'authenticated' &&
                !biometricLocked &&
                !needsLegalConsent ? (
                  <View style={[styles.lockOverlay, { backgroundColor: 'rgba(15, 23, 42, 0.55)' }]}>
                    <View
                      style={[
                        styles.lockCard,
                        { backgroundColor: palette.surface, borderColor: palette.border },
                      ]}
                    >
                      <View style={[styles.lockIconCircle, { backgroundColor: palette.accentSoft }]}>
                        <Ionicons name="notifications-outline" size={30} color={palette.accent} />
                      </View>
                      <Text style={[styles.lockTitle, { color: palette.text, textAlign: 'center' }]}>
                        Allow Notifications
                      </Text>
                      <Text style={[styles.lockSubtitle, { color: palette.textMuted }]}>
                        Get timely task reminders, habit nudges, deadline alerts, and account security notices directly in your Android notification shade.
                      </Text>
                      {notifOnboardingDenied ? (
                        <Text
                          style={[
                            styles.lockSubtitle,
                            { color: palette.danger, fontSize: 12.5, marginBottom: 14 },
                          ]}
                        >
                          Notifications are blocked by Android. Open Android Settings → Apps → LifeFlow → Notifications to enable them later.
                        </Text>
                      ) : null}
                      <TouchableOpacity
                        activeOpacity={0.85}
                        disabled={notifOnboardingBusy}
                        onPress={async () => {
                          const uid = userIdRef.current
                          setNotifOnboardingBusy(true)
                          try {
                            const res = await registerAndroidPushNotifications()
                            if (res.granted) {
                              if (uid) {
                                await secureStorage.setNotificationOnboardingState(uid, 'granted')
                                await notificationsApi.registerNativeDevice(`android-${uid}`).catch(() => undefined)
                              }
                              await profileApi
                                .updateNotifications({
                                  notificationPreferences: {
                                    ...user?.notificationPreferences,
                                    pushAndInAppEnabled: true,
                                    androidPushEnabled: true,
                                  },
                                })
                                .catch(() => undefined)
                              setNotifOnboardingVisible(false)
                              showToast('Android notifications enabled', 'success')
                            } else {
                              if (uid) await secureStorage.setNotificationOnboardingState(uid, 'denied')
                              setNotifOnboardingDenied(true)
                            }
                          } finally {
                            setNotifOnboardingBusy(false)
                          }
                        }}
                        style={[styles.lockPrimaryBtn, { backgroundColor: palette.accent }]}
                      >
                        {notifOnboardingBusy ? (
                          <ActivityIndicator color="#FFFFFF" />
                        ) : (
                          <Text style={styles.lockPrimaryBtnText}>Allow Notifications</Text>
                        )}
                      </TouchableOpacity>
                      <TouchableOpacity
                        disabled={notifOnboardingBusy}
                        onPress={async () => {
                          const uid = userIdRef.current
                          if (uid) await secureStorage.setNotificationOnboardingState(uid, 'dismissed')
                          setNotifOnboardingVisible(false)
                        }}
                        style={styles.lockSecondaryBtn}
                      >
                        <Text style={[styles.lockSecondaryText, { color: palette.textMuted }]}>
                          Not Now
                        </Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                ) : null}

                {toast ? (
                  <View pointerEvents="none" style={styles.toastWrap}>
                    <View
                      style={[
                        styles.toastPill,
                        {
                          backgroundColor:
                            toast.tone === 'danger'
                              ? palette.danger
                              : toast.tone === 'warning'
                                ? palette.warning
                                : toast.tone === 'success'
                                  ? palette.success
                                  : palette.surfaceElevated,
                          borderColor: palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.toastText,
                          {
                            color: toast.tone === 'info' ? palette.text : '#FFFFFF',
                          },
                        ]}
                      >
                        {toast.text}
                      </Text>
                    </View>
                  </View>
                ) : null}
              </View>
            </AuthSyncContext.Provider>
          </ToastContext.Provider>
        </ThemeContext.Provider>
      </QueryClientProvider>
    </SafeAreaProvider>
  )
}

function BiometricLockOverlay({
  palette,
  userName,
  onUnlock,
  onSignOut,
}: {
  palette: ThemePalette
  userName: string
  onUnlock: () => Promise<boolean>
  onSignOut: () => void
}) {
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    setBusy(true)
    onUnlock().finally(() => setBusy(false))
  }, [onUnlock])

  return (
    <View style={[styles.lockOverlay, { backgroundColor: palette.background }]}>
      <View style={[styles.lockCard, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <View style={[styles.lockIconCircle, { backgroundColor: palette.accentSoft }]}>
          <Ionicons name="lock-closed" size={30} color={palette.accent} />
        </View>
        <Text style={[styles.lockTitle, { color: palette.text }]}>LifeFlow Locked</Text>
        <Text style={[styles.lockSubtitle, { color: palette.textMuted }]}>
          Signed in as {userName}. Authenticate to open your workspace.
        </Text>
        <TouchableOpacity
          activeOpacity={0.85}
          disabled={busy}
          onPress={() => {
            setBusy(true)
            onUnlock().finally(() => setBusy(false))
          }}
          style={[styles.lockPrimaryBtn, { backgroundColor: palette.accent }]}
        >
          {busy ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <Text style={styles.lockPrimaryBtnText}>Unlock with Biometrics</Text>
          )}
        </TouchableOpacity>
        <TouchableOpacity onPress={onSignOut} style={styles.lockSecondaryBtn}>
          <Text style={[styles.lockSecondaryText, { color: palette.textMuted }]}>
            Sign out instead
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  toastWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 84,
    alignItems: 'center',
    zIndex: 100,
  },
  toastPill: {
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 16,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.16,
    shadowRadius: 12,
    elevation: 6,
  },
  toastText: {
    fontSize: 13.5,
    fontWeight: '600',
    textAlign: 'center',
  },
  lockOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    zIndex: 90,
  },
  lockCard: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 24,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
  },
  lockIconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  lockTitle: {
    fontSize: 22,
    fontWeight: '700',
    marginBottom: 6,
  },
  lockSubtitle: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    marginBottom: 22,
  },
  lockPrimaryBtn: {
    width: '100%',
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockPrimaryBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
  },
  lockSecondaryBtn: {
    marginTop: 14,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  lockSecondaryText: {
    fontSize: 13.5,
    fontWeight: '500',
  },
})
