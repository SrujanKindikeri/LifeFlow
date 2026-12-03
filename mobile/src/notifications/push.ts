import { Platform } from 'react-native'
import { notificationsApi } from '../api/domain'

export interface PushSetupResult {
  granted: boolean
  token: string | null
  error?: string
}

let activeExpoPushToken: string | null = null

export function getCurrentExpoPushToken(): string | null {
  return activeExpoPushToken
}

export function mapNotificationUrlToMobileRoute(rawUrl: unknown): string {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return '/notifications'
  const url = rawUrl.trim()
  if (url.includes('/profile')) return '/(tabs)/profile'
  if (url.includes('/tasks') || url.includes('/habits') || url.includes('/projects')) return '/(tabs)/index'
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
  const token = activeExpoPushToken
  if (!token) return
  activeExpoPushToken = null
  await notificationsApi.unregisterExpoPushToken(token).catch(() => undefined)
}

export async function registerAndroidPushNotifications(): Promise<PushSetupResult> {
  try {
    const Notifications = await import('expo-notifications')
    const Device = await import('expo-device')
    const Constants = (await import('expo-constants')).default

    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowAlert: true,
        shouldPlaySound: true,
        shouldSetBadge: true,
        shouldShowBanner: true,
        shouldShowList: true,
      }),
    })

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('lifeflow-default', {
        name: 'LifeFlow Reminders & Alerts',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 220, 120, 220],
        lightColor: '#2563EB',
      })
      await Notifications.setNotificationChannelAsync('lifeflow-security', {
        name: 'Security Alerts',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 300, 150, 300],
        lightColor: '#DC2626',
      })
    }

    const perms = await Notifications.getPermissionsAsync()
    let status = perms.status
    if (status !== 'granted') {
      const req = await Notifications.requestPermissionsAsync()
      status = req.status
    }
    if (status !== 'granted') {
      return { granted: false, token: null, error: 'Notifications permission not granted' }
    }

    if (!Device.isDevice) {
      return { granted: true, token: null }
    }

    const projectId =
      Constants.expoConfig?.extra?.eas?.projectId ??
      (Constants as { easConfig?: { projectId?: string } }).easConfig?.projectId

    const pushToken = await Notifications.getExpoPushTokenAsync(
      projectId ? { projectId } : undefined,
    )
    const token = pushToken?.data ?? null
    if (token) {
      activeExpoPushToken = token
      await notificationsApi.registerExpoPushToken(token).catch(() => undefined)
    }
    return { granted: true, token }
  } catch (err) {
    return {
      granted: false,
      token: null,
      error: err instanceof Error ? err.message : 'Push setup unavailable',
    }
  }
}

/**
 * Subscribe to Expo push token refreshes and notification tap responses.
 * Returns an unsubscribe cleanup callback.
 */
export async function subscribeAndroidPushLifecycle(
  onNavigate: (route: string) => void,
): Promise<() => void> {
  try {
    const Notifications = await import('expo-notifications')

    const responseSub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response?.notification?.request?.content?.data as Record<string, unknown> | undefined
      onNavigate(mapNotificationUrlToMobileRoute(data?.url))
    })

    const tokenSub = Notifications.addPushTokenListener((nextToken) => {
      const raw = typeof nextToken?.data === 'string' ? nextToken.data : null
      if (raw && raw.startsWith('ExponentPushToken[')) {
        activeExpoPushToken = raw
        void notificationsApi.registerExpoPushToken(raw).catch(() => undefined)
      }
    })

    // Cold-start tap check
    const initial = await Notifications.getLastNotificationResponseAsync().catch(() => null)
    if (initial?.notification?.request?.content?.data) {
      const data = initial.notification.request.content.data as Record<string, unknown>
      onNavigate(mapNotificationUrlToMobileRoute(data?.url))
    }

    return () => {
      responseSub.remove()
      tokenSub.remove()
    }
  } catch {
    return () => undefined
  }
}
