import { describe, expect, it } from 'vitest'
import {
  isNotificationCategoryEnabled,
  isWithinQuietHours,
  type NotificationPreferencesShape,
} from '@/lib/notifications/preferences'

describe('Unified Native Notification Preferences', () => {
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

    // Same-day window 13:00 - 15:00 UTC
    const sameDay: NotificationPreferencesShape = {
      quietHoursEnabled: true,
      quietHoursStart: '13:00',
      quietHoursEnd: '15:00',
    }
    expect(isWithinQuietHours(new Date('2026-12-15T13:30:00Z'), 'UTC', sameDay)).toBe(true)
    expect(isWithinQuietHours(new Date('2026-12-15T15:00:00Z'), 'UTC', sameDay)).toBe(false)

    // Overnight window 22:00 - 07:00 in Asia/Kolkata (UTC+5:30)
    // 17:00 UTC = 22:30 IST (inside quiet hours)
    // 02:00 UTC = 07:30 IST (outside quiet hours)
    const overnight: NotificationPreferencesShape = {
      quietHoursEnabled: true,
      quietHoursStart: '22:00',
      quietHoursEnd: '07:00',
    }
    expect(isWithinQuietHours(new Date('2026-12-15T17:00:00Z'), 'Asia/Kolkata', overnight)).toBe(true)
    expect(isWithinQuietHours(new Date('2026-12-15T02:00:00Z'), 'Asia/Kolkata', overnight)).toBe(false)
  })
})
