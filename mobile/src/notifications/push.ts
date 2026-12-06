import { NativeEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native'
import { notificationsApi } from '../api/domain'

export interface PushSetupResult {
  granted: boolean
  token: string | null
  localNotificationsReady?: boolean
  remotePushConfigured?: boolean
  error?: string
}

interface NativeNotificationsBridge {
  ensureChannelsAsync(): Promise<boolean>
  areNotificationsEnabledAsync(): Promise<boolean>
  showLocalNotificationAsync(
    tag: string | null,
    title: string,
    body: string,
    channelId: string,
    dataJson: string | null,
  ): Promise<boolean>
  getInitialNotificationDataAsync(): Promise<string | null>
  scheduleLocalReminderAsync?(
    id: string,
    triggerAtMs: number,
    title: string,
    body: string,
    channelId: string,
    dataJson: string | null,
  ): Promise<boolean>
  cancelLocalReminderAsync?(id: string): Promise<boolean>
  addListener?(eventName: string): void
  removeListeners?(count: number): void
}

let activePushToken: string | null = null

export function getCurrentExpoPushToken(): string | null {
  return activePushToken
}

export function getPushInfrastructureStatus(): {
  localNotificationsSupported: boolean
  remotePushConfigured: boolean
  provider: 'native-local'
} {
  return {
    localNotificationsSupported: Platform.OS === 'android',
    remotePushConfigured: false,
    provider: 'native-local',
  }
}

export function mapNotificationUrlToMobileRoute(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '/notifications'
  const url = rawUrl.trim()
  if (url.includes('/calendar')) return '/calendar'
  if (url.includes('/habits')) return '/habits'
  if (url.includes('/profile')) return '/(tabs)/profile'
  if (url.includes('/tasks') || url.includes('/projects')) return '/(tabs)/index'
  if (
    url.includes('/expenses') ||
    url.includes('/budgets') ||
    url.includes('/savings') ||
    url.includes('/subscriptions') ||
    url.includes('/money-tracking')
  ) {
    return '/(tabs)/money'
  }
  return '/notifications'
}

export async function unregisterCurrentAndroidPushToken(): Promise<void> {
  const token = activePushToken
  if (!token) return
  activePushToken = null
  await notificationsApi.unregisterExpoPushToken(token).catch(() => undefined)
}

function getNativeNotifications(): NativeNotificationsBridge | null {
  if (Platform.OS !== 'android') return null
  const mod = (
    NativeModules as { LifeFlowNotifications?: NativeNotificationsBridge } | undefined
  )?.LifeFlowNotifications
  return mod ?? null
}

export async function registerAndroidPushNotifications(): Promise<PushSetupResult> {
  try {
    const nativeNotif = getNativeNotifications()
    if (!nativeNotif) {
      return {
        granted: false,
        token: null,
        localNotificationsReady: false,
        remotePushConfigured: false,
        error: 'Native Android notifications module unavailable',
      }
    }

    await nativeNotif.ensureChannelsAsync()

    const sdkVersion = typeof Platform.Version === 'number' ? Platform.Version : Number(Platform.Version) || 0
    if (sdkVersion >= 33) {
      const postPerm = PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS
      const alreadyGranted = await PermissionsAndroid.check(postPerm)
      if (!alreadyGranted) {
        const result = await PermissionsAndroid.request(postPerm, {
          title: 'Enable LifeFlow Notifications',
          message: 'Allow LifeFlow to show local budget, task, and security alerts on your Android device.',
          buttonPositive: 'Allow',
          buttonNegative: 'Not Now',
        })
        if (result !== PermissionsAndroid.RESULTS.GRANTED) {
          return {
            granted: false,
            token: null,
            localNotificationsReady: false,
            remotePushConfigured: false,
            error: 'Notifications permission not granted',
          }
        }
      }
    }

    const enabled = await nativeNotif.areNotificationsEnabledAsync()
    if (!enabled) {
      return {
        granted: false,
        token: null,
        localNotificationsReady: false,
        remotePushConfigured: false,
        error: 'Android system notifications are disabled for LifeFlow',
      }
    }

    // Bare RN APK uses native Android local notifications without Firebase Cloud Messaging (google-services.json).
    return {
      granted: true,
      token: null,
      localNotificationsReady: true,
      remotePushConfigured: false,
    }
  } catch (err) {
    return {
      granted: false,
      token: null,
      localNotificationsReady: false,
      remotePushConfigured: false,
      error: err instanceof Error ? err.message : 'Notification setup unavailable',
    }
  }
}

export async function showLocalAndroidNotification(options: {
  tag?: string
  title: string
  body: string
  channelId?: 'lifeflow-default' | 'lifeflow-security'
  data?: Record<string, unknown>
}): Promise<boolean> {
  const nativeNotif = getNativeNotifications()
  if (!nativeNotif) return false
  try {
    return await nativeNotif.showLocalNotificationAsync(
      options.tag ?? null,
      options.title,
      options.body,
      options.channelId ?? 'lifeflow-default',
      options.data ? JSON.stringify(options.data) : null,
    )
  } catch {
    return false
  }
}

export async function subscribeAndroidPushLifecycle(
  onNavigate: (route: string) => void,
): Promise<() => void> {
  const nativeNotif = getNativeNotifications()
  if (!nativeNotif) return () => undefined

  try {
    const emitter = new NativeEventEmitter(nativeNotif as never)
    const sub = emitter.addListener('LifeFlowNotificationTapped', (rawJson: unknown) => {
      if (typeof rawJson === 'string') {
        try {
          const data = JSON.parse(rawJson) as Record<string, unknown>
          onNavigate(mapNotificationUrlToMobileRoute(data?.url))
          return
        } catch {
          // Ignore malformed payload
        }
      }
      onNavigate('/notifications')
    })

    const initialRaw = await nativeNotif.getInitialNotificationDataAsync().catch(() => null)
    if (initialRaw) {
      try {
        const data = JSON.parse(initialRaw) as Record<string, unknown>
        onNavigate(mapNotificationUrlToMobileRoute(data?.url))
      } catch {
        onNavigate('/notifications')
      }
    }

    return () => {
      sub.remove()
    }
  } catch {
    return () => undefined
  }
}

export async function scheduleLocalAndroidReminder(options: {
  id: string
  triggerAtMs: number
  title: string
  body: string
  channelId?: 'lifeflow-default' | 'lifeflow-security'
  data?: Record<string, unknown>
}): Promise<boolean> {
  const nativeNotif = getNativeNotifications()
  if (!nativeNotif?.scheduleLocalReminderAsync) return false
  if (!Number.isFinite(options.triggerAtMs) || options.triggerAtMs <= Date.now()) return false
  try {
    return await nativeNotif.scheduleLocalReminderAsync(
      options.id,
      options.triggerAtMs,
      options.title,
      options.body,
      options.channelId ?? 'lifeflow-default',
      options.data ? JSON.stringify(options.data) : null,
    )
  } catch {
    return false
  }
}

export async function cancelLocalAndroidReminder(id: string): Promise<boolean> {
  const nativeNotif = getNativeNotifications()
  if (!nativeNotif?.cancelLocalReminderAsync) return false
  try {
    return await nativeNotif.cancelLocalReminderAsync(id)
  } catch {
    return false
  }
}
