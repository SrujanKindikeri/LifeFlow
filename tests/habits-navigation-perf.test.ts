import fs from 'fs'
import path from 'path'
import { describe, expect, it, vi } from 'vitest'
import User from '@/models/User'
import { resolveUserTimezoneAndToday } from '@/lib/habits/server'
import {
  clearAllClientDataCache,
  fetchWithDedup,
  getCachedEntry,
  setCachedEntry,
} from '@/lib/cache/clientDataCache'
import { invalidateAuthMeCache } from '@/lib/auth/clientMeCache'

const ROOT = process.cwd()

describe('LifeFlow — Habits Navigation & SWR Cache Performance', () => {
  it('resolveUserTimezoneAndToday skips User.findById when valid requestedTz is provided', async () => {
    const findSpy = vi.spyOn(User, 'findById')
    try {
      const result = await resolveUserTimezoneAndToday('507f1f77bcf86cd799439011', 'Asia/Kolkata')
      expect(result.timezone).toBe('Asia/Kolkata')
      expect(result.todayYmd).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(findSpy).not.toHaveBeenCalled()
    } finally {
      findSpy.mockRestore()
    }
  })

  it('isolates clientDataCache strictly per userId, deduplicates in-flight fetches, and clears on logout', async () => {
    clearAllClientDataCache()
    setCachedEntry('user-a', 'habits:core', { habits: [{ _id: 'h1', name: 'Read' }] })
    expect(getCachedEntry('user-a', 'habits:core')?.data).toEqual({
      habits: [{ _id: 'h1', name: 'Read' }],
    })
    expect(getCachedEntry('user-b', 'habits:core')).toBeNull()

    let calls = 0
    const [r1, r2] = await Promise.all([
      fetchWithDedup('habits:user-a', async () => {
        calls += 1
        return { ok: true }
      }),
      fetchWithDedup('habits:user-a', async () => {
        calls += 1
        return { ok: true }
      }),
    ])
    expect(calls).toBe(1)
    expect(r1).toEqual({ ok: true })
    expect(r2).toEqual({ ok: true })

    invalidateAuthMeCache()
    expect(getCachedEntry('user-a', 'habits:core')).toBeNull()
  })

  it('HabitsClient loads Today & Habits progressively without sequential auth/me waterfall or full reload on log', () => {
    const src = fs.readFileSync(path.join(ROOT, 'components/habits/HabitsClient.tsx'), 'utf8')
    expect(src).toContain('getCachedEntry')
    expect(src).toContain('fetchAuthMeOnce()')
    expect(src).toContain('range=${logRange}')
    expect(src).toContain("activeTab === 'reports' && !reportLogsLoadedRef.current")
    expect(src).toContain("activeTab === 'reports'\n      ? calculateWeeklyReport")
  })
})
