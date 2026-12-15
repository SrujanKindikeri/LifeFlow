import { describe, expect, it, vi } from 'vitest'

vi.mock('react-native', () => ({
  NativeEventEmitter: class {},
  NativeModules: {},
  PermissionsAndroid: { PERMISSIONS: {}, RESULTS: {} },
  Platform: { OS: 'android', Version: 34 },
}))

import {
  getAndroidNotificationPermissionState,
  isAndroidNotificationCategoryEnabled,
  isAndroidWithinQuietHours,
  resolveAndroidChannelForType,
  resolveAndroidNotificationRoute,
} from '../src/notifications/push'
import { secureStorage } from '../src/security/secureStorage'

describe('Android Native Notification Policy & Routing', () => {
  it('maps notification categories to dedicated Android notification channels', () => {
    expect(resolveAndroidChannelForType('security')).toBe('lifeflow-security')
    expect(resolveAndroidChannelForType('task', 'tasks')).toBe('lifeflow-tasks')
    expect(resolveAndroidChannelForType('info', 'academic')).toBe('lifeflow-tasks')
    expect(resolveAndroidChannelForType('habit', 'habits')).toBe('lifeflow-reminders')
    expect(resolveAndroidChannelForType('reminder', 'calendar')).toBe('lifeflow-reminders')
    expect(resolveAndroidChannelForType('expense', 'expenses')).toBe('lifeflow-finance')
    expect(resolveAndroidChannelForType('general', 'dashboard')).toBe('lifeflow-default')
  })

  it('enforces Android platform toggle, category preferences, and quiet hours', () => {
    expect(isAndroidNotificationCategoryEnabled({ androidPushEnabled: false }, 'tasks')).toBe(false)
    expect(isAndroidNotificationCategoryEnabled({ androidPushEnabled: false, securityAlerts: true }, 'security')).toBe(
      true,
    )
    expect(isAndroidNotificationCategoryEnabled({ spendingAlerts: false }, 'expenses')).toBe(false)
    expect(
      isAndroidWithinQuietHours(new Date('2026-12-15T17:00:00Z'), 'Asia/Kolkata', {
        quietHoursEnabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
      }),
    ).toBe(true)
  })

  it('resolves internal Android deep-link routes safely', () => {
    expect(resolveAndroidNotificationRoute({ deepLink: '/app/tasks?taskId=abc' })).toContain('tasks')
    expect(resolveAndroidNotificationRoute({ deepLink: 'https://evil.com/phish' })).toBe('/notifications')
  })

  it('persists notification onboarding choices per user and checks OS state read-only', async () => {
    expect(await secureStorage.getNotificationOnboardingState('u-onboarding')).toBeNull()
    await secureStorage.setNotificationOnboardingState('u-onboarding', 'dismissed')
    expect(await secureStorage.getNotificationOnboardingState('u-onboarding')).toBe('dismissed')
    await secureStorage.setNotificationOnboardingState('u-onboarding', 'granted')
    expect(await secureStorage.getNotificationOnboardingState('u-onboarding')).toBe('granted')
    expect(await getAndroidNotificationPermissionState()).toBe('unavailable')
  })
})
