import { NativeEventEmitter, NativeModules, PermissionsAndroid, Platform } from 'react-native'
import { notificationsApi } from '../api/domain'
import { resolveAndroidNotificationRoute } from './deepLink'

export { resolveAndroidNotificationRoute }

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

export interface AndroidNotificationTapTarget {
  route: string
  notificationId?: string
}

export function mapNotificationUrlToMobileRoute(rawUrl: unknown): string {
  return resolveAndroidNotificationRoute(rawUrl)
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

export type AndroidNotificationChannelId =
  | 'lifeflow-default'
  | 'lifeflow-security'
  | 'lifeflow-tasks'
  | 'lifeflow-reminders'
  | 'lifeflow-finance'

export function resolveAndroidChannelForType(type?: string, moduleName?: string): AndroidNotificationChannelId {
  const key = (moduleName || type || '').toLowerCase()
  if (key === 'security') return 'lifeflow-security'
  if (key === 'task' || key === 'tasks' || key === 'academic' || key === 'assignments' || key === 'exams' || key === 'jobs') {
    return 'lifeflow-tasks'
  }
  if (key === 'habit' || key === 'habits' || key === 'calendar' || key === 'reminder') {
    return 'lifeflow-reminders'
  }
  if (key === 'expense' || key === 'expenses' || key === 'money' || key === 'budgets' || key === 'savings' || key === 'subscriptions') {
    return 'lifeflow-finance'
  }
  return 'lifeflow-default'
}

export async function showLocalAndroidNotification(options: {
  tag?: string
  title: string
  body: string
  channelId?: AndroidNotificationChannelId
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
  onNavigate: (target: AndroidNotificationTapTarget) => void,
): Promise<() => void> {
  const nativeNotif = getNativeNotifications()
  if (!nativeNotif) return () => undefined

  let lastKey = ''
  let lastAt = 0

  function dispatchRaw(rawJson: unknown) {
    let route = '/notifications'
    let notificationId: string | undefined
    if (typeof rawJson === 'string') {
      try {
        const data = JSON.parse(rawJson) as Record<string, unknown>
        route = resolveAndroidNotificationRoute(data)
        if (typeof data.notificationId === 'string' && data.notificationId) {
          notificationId = data.notificationId
        }
      } catch {
        route = '/notifications'
      }
    }
    const key = `${route}:${notificationId ?? ''}`
    const now = Date.now()
    if (lastKey === key && now - lastAt < 1000) return
    lastKey = key
    lastAt = now
    onNavigate({ route, notificationId })
  }

  try {
    const emitter = new NativeEventEmitter(nativeNotif as never)
    const sub = emitter.addListener('LifeFlowNotificationTapped', (rawJson: unknown) => {
      dispatchRaw(rawJson)
    })

    const initialRaw = await nativeNotif.getInitialNotificationDataAsync().catch(() => null)
    if (initialRaw) {
      dispatchRaw(initialRaw)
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
