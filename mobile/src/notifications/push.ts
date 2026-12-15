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

export type AndroidPermissionState =
  | 'granted'
  | 'not_requested'
  | 'denied'
  | 'os_disabled'
  | 'unavailable'

export async function getAndroidNotificationPermissionState(): Promise<AndroidPermissionState> {
  try {
    const nativeNotif = getNativeNotifications()
    if (!nativeNotif) return 'unavailable'
    const sdkVersion = typeof Platform.Version === 'number' ? Platform.Version : Number(Platform.Version) || 0
    if (sdkVersion >= 33) {
      const hasRuntime = await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)
      if (!hasRuntime) {
        const osEnabled = await nativeNotif.areNotificationsEnabledAsync()
        return osEnabled ? 'not_requested' : 'not_requested'
      }
    }
    const osEnabled = await nativeNotif.areNotificationsEnabledAsync()
    return osEnabled ? 'granted' : 'os_disabled'
  } catch {
    return 'unavailable'
  }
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

export function isAndroidNotificationCategoryEnabled(
  prefs: Record<string, unknown> | null | undefined,
  categoryOrModule?: string | null,
): boolean {
  const cat = (categoryOrModule ?? 'general').toLowerCase()
  if (cat === 'security' || cat === 'security_alert') {
    return prefs?.securityAlerts !== false
  }
  if (prefs?.pushAndInAppEnabled === false || prefs?.androidPushEnabled === false) {
    return false
  }
  switch (cat) {
    case 'task':
    case 'tasks':
      return prefs?.taskReminders !== false
    case 'habit':
    case 'habits':
      return prefs?.habitReminders !== false
    case 'calendar':
    case 'reminder':
    case 'planning':
      return prefs?.calendarReminders !== false
    case 'project':
    case 'projects':
    case 'invitations':
      return prefs?.projectUpdates !== false
    case 'expense':
    case 'expenses':
    case 'money':
    case 'budgets':
    case 'savings':
    case 'subscriptions':
    case 'people':
      return prefs?.spendingAlerts !== false
    case 'academic':
    case 'attendance':
    case 'assignments':
    case 'exams':
    case 'jobs':
    case 'drive_tracking':
    case 'academic_verification':
      return prefs?.academicAlerts !== false
    case 'vault':
      return prefs?.vaultAlerts !== false
    case 'ai':
    case 'assistant':
      return prefs?.aiAlerts !== false
    case 'system':
    case 'update':
      return prefs?.systemUpdates !== false
    default:
      return true
  }
}

export function isAndroidWithinQuietHours(
  now: Date,
  timezone: string | null | undefined,
  prefs: Record<string, unknown> | null | undefined,
): boolean {
  if (prefs?.quietHoursEnabled !== true) return false
  const startRaw = typeof prefs?.quietHoursStart === 'string' ? prefs.quietHoursStart : '00:00'
  const endRaw = typeof prefs?.quietHoursEnd === 'string' ? prefs.quietHoursEnd : '07:00'
  if (!/^\d{2}:\d{2}$/.test(startRaw) || !/^\d{2}:\d{2}$/.test(endRaw)) return false
  const [sh, sm] = startRaw.split(':').map(Number)
  const [eh, em] = endRaw.split(':').map(Number)
  const startMin = sh * 60 + sm
  const endMin = eh * 60 + em
  if (startMin === endMin) return false

  let localMinutes = now.getUTCHours() * 60 + now.getUTCMinutes()
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now)
    const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0')
    const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0')
    if (Number.isFinite(hh) && Number.isFinite(mm)) {
      localMinutes = hh * 60 + mm
    }
  } catch {
    // Fallback to UTC minutes
  }
  return startMin < endMin
    ? localMinutes >= startMin && localMinutes < endMin
    : localMinutes >= startMin || localMinutes < endMin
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
