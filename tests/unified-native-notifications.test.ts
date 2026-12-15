import { describe, expect, it } from 'vitest'
import {
  isNotificationCategoryEnabled,
  isWithinQuietHours,
  type NotificationPreferencesShape,
} from '@/lib/notifications/preferences'
import { resolveNotificationWebPath, sanitizeInternalDeepLink } from '@/lib/notifications/deep-link'
import { computeNextRetryDate, isFcmConfigured, isPushConfigured } from '@/lib/pushSender'
import {
  AndroidFCMAdapter,
  ElectronNotificationAdapter,
  WebPushAdapter,
} from '@/lib/notifications/adapters'
import {
  getDesktopDeviceId,
  isDesktopCategoryEnabled,
  isDesktopWithinQuietHours,
} from '@/desktop/src/notificationPolicy'

describe('Unified Native Notification Preferences & Policy', () => {
  it('supports all 10 notification categories and master toggle', () => {
    const allEnabled: NotificationPreferencesShape = {
      pushAndInAppEnabled: true,
      taskReminders: true,
      habitReminders: true,
      calendarReminders: true,
      projectUpdates: true,
      spendingAlerts: true,
      academicAlerts: true,
      vaultAlerts: true,
      aiAlerts: true,
      securityAlerts: true,
      systemUpdates: true,
    }

    expect(isNotificationCategoryEnabled(allEnabled, 'tasks')).toBe(true)
    expect(isNotificationCategoryEnabled(allEnabled, 'habits')).toBe(true)
    expect(isNotificationCategoryEnabled(allEnabled, 'calendar')).toBe(true)
    expect(isNotificationCategoryEnabled(allEnabled, 'projects')).toBe(true)
    expect(isNotificationCategoryEnabled(allEnabled, 'expenses')).toBe(true)
    expect(isNotificationCategoryEnabled(allEnabled, 'academic')).toBe(true)
    expect(isNotificationCategoryEnabled(allEnabled, 'vault')).toBe(true)
    expect(isNotificationCategoryEnabled(allEnabled, 'ai')).toBe(true)
    expect(isNotificationCategoryEnabled(allEnabled, 'security')).toBe(true)
    expect(isNotificationCategoryEnabled(allEnabled, 'system')).toBe(true)

    expect(isNotificationCategoryEnabled({ ...allEnabled, taskReminders: false }, 'tasks')).toBe(false)
    expect(isNotificationCategoryEnabled({ ...allEnabled, habitReminders: false }, 'habits')).toBe(false)
    expect(isNotificationCategoryEnabled({ ...allEnabled, calendarReminders: false }, 'calendar')).toBe(false)
    expect(isNotificationCategoryEnabled({ ...allEnabled, projectUpdates: false }, 'projects')).toBe(false)
    expect(isNotificationCategoryEnabled({ ...allEnabled, spendingAlerts: false }, 'expenses')).toBe(false)
    expect(isNotificationCategoryEnabled({ ...allEnabled, academicAlerts: false }, 'academic_verification')).toBe(false)
    expect(isNotificationCategoryEnabled({ ...allEnabled, vaultAlerts: false }, 'vault')).toBe(false)
    expect(isNotificationCategoryEnabled({ ...allEnabled, aiAlerts: false }, 'ai')).toBe(false)
    expect(isNotificationCategoryEnabled({ ...allEnabled, systemUpdates: false }, 'system')).toBe(false)

    // Disabling master push stops non-security categories, while mandatory security alerts stay enabled
    const masterDisabled: NotificationPreferencesShape = {
      ...allEnabled,
      pushAndInAppEnabled: false,
    }
    expect(isNotificationCategoryEnabled(masterDisabled, 'tasks')).toBe(false)
    expect(isNotificationCategoryEnabled(masterDisabled, 'calendar')).toBe(false)
    expect(isNotificationCategoryEnabled(masterDisabled, 'security')).toBe(true)
    expect(isNotificationCategoryEnabled(masterDisabled, 'security_alert')).toBe(true)
  })

  it('evaluates Quiet Hours across same-day, overnight, and timezone windows', () => {
    const disabled: NotificationPreferencesShape = {
      quietHoursEnabled: false,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
    }
    expect(isWithinQuietHours(new Date('2026-12-15T23:30:00Z'), 'UTC', disabled)).toBe(false)

    const sameDay: NotificationPreferencesShape = {
      quietHoursEnabled: true,
      quietHoursStart: '13:00',
      quietHoursEnd: '15:00',
    }
    expect(isWithinQuietHours(new Date('2026-12-15T13:30:00Z'), 'UTC', sameDay)).toBe(true)
    expect(isWithinQuietHours(new Date('2026-12-15T15:00:00Z'), 'UTC', sameDay)).toBe(false)

    const overnight: NotificationPreferencesShape = {
      quietHoursEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
    }
    expect(isWithinQuietHours(new Date('2026-12-15T17:00:00Z'), 'Asia/Kolkata', overnight)).toBe(true)
    expect(isWithinQuietHours(new Date('2026-12-15T02:00:00Z'), 'Asia/Kolkata', overnight)).toBe(false)
  })

  it('computes exponential retry backoff and caps retries before dead-lettering', () => {
    const base = new Date('2026-12-15T10:00:00Z')
    const r1 = computeNextRetryDate(1, base)
    const r2 = computeNextRetryDate(2, base)
    const r4 = computeNextRetryDate(4, base)
    expect(r1).not.toBeNull()
    expect(r2).not.toBeNull()
    expect(r2!.getTime()).toBeGreaterThan(r1!.getTime())
    expect(r4).toBeNull()
    expect(typeof isFcmConfigured()).toBe('boolean')
    expect(typeof isPushConfigured()).toBe('boolean')
  })

  it('enforces Windows Desktop device IDs, platform toggles, and quiet hours', () => {
    const idA = getDesktopDeviceId('user-1')
    const idB = getDesktopDeviceId('user-2')
    expect(idA).toMatch(/^win-[0-9a-f]{24}$/)
    expect(idA).not.toBe(idB)

    expect(isDesktopCategoryEnabled({ desktopPushEnabled: false, taskReminders: true }, 'tasks')).toBe(false)
    expect(isDesktopCategoryEnabled({ desktopPushEnabled: false, securityAlerts: true }, 'security')).toBe(true)
    expect(
      isDesktopWithinQuietHours(new Date('2026-12-15T17:00:00Z'), 'Asia/Kolkata', {
        quietHoursEnabled: true,
        quietHoursStart: '22:00',
        quietHoursEnd: '07:00',
      }),
    ).toBe(true)
  })

  it('validates internal deep links and blocks arbitrary external or script URLs', () => {
    expect(sanitizeInternalDeepLink('javascript:alert(1)')).toBeNull()
    expect(sanitizeInternalDeepLink('//evil.example/app/tasks')).toBeNull()
    expect(sanitizeInternalDeepLink('https://evil.example/app/tasks')).toBeNull()
    expect(sanitizeInternalDeepLink('lifeflow://app/tasks?taskId=123')).toBe('/app/tasks?taskId=123')
    expect(
      resolveNotificationWebPath({
        type: 'security',
        target: { module: 'security' },
      }),
    ).toBe('/app/settings/security')
  })

  it('exposes WebPushAdapter, ElectronNotificationAdapter, and AndroidFCMAdapter with honest config checks', async () => {
    const webAdapter = new WebPushAdapter()
    const electronAdapter = new ElectronNotificationAdapter()
    const androidAdapter = new AndroidFCMAdapter()

    expect(webAdapter.platform).toBe('web')
    expect(electronAdapter.platform).toBe('windows')
    expect(androidAdapter.platform).toBe('android')
    expect(electronAdapter.isConfigured()).toBe(true)

    // Empty subscription dispatches safely without throwing
    const emptyWeb = await webAdapter.dispatch('u1', [], { title: 'T', body: 'B' })
    expect(emptyWeb.attempted).toBe(0)
    expect(emptyWeb.sent).toBe(0)

    const winQueued = await electronAdapter.dispatch(
      'u1',
      [{ _id: '507f1f77bcf86cd799439011' as never, endpoint: 'windows://win-1', provider: 'electron-native' }],
      { title: 'Win', body: 'Hello' },
    )
    expect(winQueued.queued).toBe(1)

    const androidEmpty = await androidAdapter.dispatch('u1', [], { title: 'A', body: 'B' })
    expect(androidEmpty.attempted).toBe(0)
  })
})
