import { Platform } from 'react-native'
import { notificationsApi } from '../api/domain'

export interface PushSetupResult {
  granted: boolean
  token: string | null
  error?: string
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
