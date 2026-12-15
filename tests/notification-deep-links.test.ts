import { describe, it, expect } from 'vitest'
import {
  attachNotificationIdParam,
  resolveNotificationWebPath,
  sanitizeInternalDeepLink,
  type NotificationModule,
} from '@/lib/notifications/deep-link'

describe('Universal Notification Deep-Link Resolver & Security', () => {
  it('blocks malicious, external, and non-internal URLs', () => {
    expect(sanitizeInternalDeepLink('javascript:alert(1)')).toBeNull()
    expect(sanitizeInternalDeepLink('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(sanitizeInternalDeepLink('//evil.example.com/app/tasks')).toBeNull()
    expect(sanitizeInternalDeepLink('https://evil.example.com/app/tasks', 'https://app.lifeflow.in')).toBeNull()
    expect(sanitizeInternalDeepLink('/admin/users')).toBeNull()
    expect(sanitizeInternalDeepLink('https://app.lifeflow.in/app/tasks?taskId=123', 'https://app.lifeflow.in')).toBe('/app/tasks?taskId=123')
    expect(sanitizeInternalDeepLink('lifeflow://app/projects/proj_1')).toBe('/app/projects/proj_1')
  })

  it('resolves every supported module and entityId to its exact Web path', () => {
    const cases: Array<[NotificationModule, string | undefined, string]> = [
      ['tasks', 'task123', '/app/tasks?taskId=task123'],
      ['habits', 'hab456', '/app/habits?habitId=hab456'],
      ['notes', 'note789', '/app/notes?noteId=note789'],
      ['projects', 'proj_1', '/app/projects/proj_1'],
      ['projects', undefined, '/app/projects'],
      ['invitations', undefined, '/app/invitations'],
      ['calendar', 'ev_1', '/app/calendar?eventId=ev_1'],
      ['planning', undefined, '/app/weekly-planning'],
      ['expenses', 'exp_1', '/app/expenses?expenseId=exp_1'],
      ['money', undefined, '/app/money'],
      ['subscriptions', undefined, '/app/subscriptions'],
      ['savings', undefined, '/app/savings'],
      ['budgets', undefined, '/app/budgets'],
      ['people', undefined, '/app/people'],
      ['vault', undefined, '/app/vault'],
      ['assistant', undefined, '/app/assistant'],
      ['academic', undefined, '/app/academic'],
      ['attendance', undefined, '/app/academic?tab=attendance'],
      ['assignments', undefined, '/app/academic?tab=assignments'],
      ['exams', undefined, '/app/academic?tab=exams'],
      ['jobs', undefined, '/app/academic/jobs'],
      ['drive_tracking', undefined, '/app/academic/drive-tracking'],
      ['academic_verification', undefined, '/app/academic/verification'],
      ['security', undefined, '/app/settings/security'],
      ['profile', undefined, '/app/profile'],
      ['notifications', undefined, '/app/notifications'],
    ]

    for (const [mod, entityId, expected] of cases) {
      expect(
        resolveNotificationWebPath({
          target: { module: mod, entityId },
        }),
      ).toBe(expected)
    }
  })

  it('falls back safely by legacy notification type and ignores unsafe explicit URLs', () => {
    expect(resolveNotificationWebPath({ type: 'task', relatedEntityId: 't99' })).toBe('/app/tasks?taskId=t99')
    expect(resolveNotificationWebPath({ type: 'security' })).toBe('/app/settings/security')
    expect(
      resolveNotificationWebPath({
        url: 'https://phishing.test/steal',
        type: 'expense',
        relatedEntityId: 'e1',
      }),
    ).toBe('/app/expenses?expenseId=e1')
    expect(attachNotificationIdParam('/app/tasks?taskId=1', 'notif_42')).toBe('/app/tasks?taskId=1&notifId=notif_42')
    expect(attachNotificationIdParam('/app/vault', 'notif_42')).toBe('/app/vault?notifId=notif_42')
  })
})
