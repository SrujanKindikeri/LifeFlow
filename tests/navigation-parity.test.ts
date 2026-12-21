import { describe, expect, it } from 'vitest'
import {
  NAV_GROUPS,
  BOTTOM_ITEMS,
  MOBILE_PRIMARY_NAV,
  isNavHrefEnabled,
} from '@/lib/navigation/navConfig'

describe('Cross-Breakpoint Navigation Parity (Desktop, Tablet & Mobile)', () => {
  const allSidebarRoutes = [
    ...NAV_GROUPS.flatMap((g) => g.items.map((i) => i.href)),
    ...BOTTOM_ITEMS.map((i) => i.href),
  ]

  it('keeps the 5-slot mobile primary bottom navigation structure (4 primary + More)', () => {
    expect(MOBILE_PRIMARY_NAV.map((i) => i.href)).toEqual([
      '/app/dashboard',
      '/app/tasks',
      '/app/habits',
      '/app/expenses',
    ])
  })

  it('includes every essential website module across Main, Personal, Money, Academic, and Account', () => {
    const requiredRoutes = [
      '/app/dashboard',
      '/app/vault',
      '/app/notes',
      '/app/tasks',
      '/app/habits',
      '/app/projects',
      '/app/invitations',
      '/app/drafts',
      '/app/calendar',
      '/app/activity',
      '/app/weekly-planning',
      '/app/expenses',
      '/app/work-earnings',
      '/app/subscriptions',
      '/app/savings',
      '/app/budgets',
      '/app/people',
      '/app/financial-review',
      '/app/analytics',
      '/app/academic',
      '/app/assistant',
      '/app/profile',
    ]

    for (const route of requiredRoutes) {
      expect(allSidebarRoutes).toContain(route)
    }

    expect(allSidebarRoutes).not.toContain('/app/academic/jobs')
    expect(allSidebarRoutes).not.toContain('/app/academic/drive-tracking')
    expect(allSidebarRoutes).not.toContain('/app/academic/verification')
    expect(allSidebarRoutes).not.toContain('/app/daily-intelligence')
    expect(allSidebarRoutes).not.toContain('/app/settings/security')
    expect(allSidebarRoutes).not.toContain('/app/notifications')
    expect(allSidebarRoutes).not.toContain('/app/goals')
  })

  it('hides /app/updates on web browser and shows it only on Windows Desktop runtime', () => {
    expect(isNavHrefEnabled('/app/updates', null, false, false)).toBe(false)
    expect(isNavHrefEnabled('/app/updates', null, false, true)).toBe(true)
    expect(isNavHrefEnabled('/app/profile', null, false, false)).toBe(true)
    expect(isNavHrefEnabled('/app/profile', null, false, true)).toBe(true)
  })

  it('respects feature permissions and desktopIntelligence flag identically across breakpoints', () => {
    expect(isNavHrefEnabled('/app/settings/desktop-intelligence', null, false)).toBe(false)
    expect(isNavHrefEnabled('/app/settings/desktop-intelligence', null, true)).toBe(true)

    const onlyTasks = new Set(['tasks'])
    expect(isNavHrefEnabled('/app/tasks', onlyTasks, false)).toBe(true)
    expect(isNavHrefEnabled('/app/notes', onlyTasks, false)).toBe(false)
    expect(isNavHrefEnabled('/app/profile', onlyTasks, false)).toBe(true)
  })
})
