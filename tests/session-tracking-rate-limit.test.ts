import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { checkNotificationTestLimit, checkPushTestLimit } from '@/lib/auth/rate-limit'

const mockFindOne = vi.fn()
const mockFindOneAndUpdate = vi.fn()
const mockUpdateOne = vi.fn()

vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('mongoose', async () => {
  const actual = await vi.importActual<typeof import('mongoose')>('mongoose')
  return {
    ...actual,
    default: {
      ...actual.default,
      connection: { readyState: 1 },
      Types: actual.Types,
    },
  }
})

vi.mock('@/models/UserSession', () => ({
  default: {
    findOne: (...args: unknown[]) => mockFindOne(...args),
    findOneAndUpdate: (...args: unknown[]) => mockFindOneAndUpdate(...args),
    updateOne: (...args: unknown[]) => mockUpdateOne(...args),
  },
  computePresenceStatus: vi.fn().mockReturnValue('active'),
}))

import { computeSessionHash, upsertSessionFromHeartbeat } from '@/lib/session-tracking'

describe('Issue 1 — Push Test Rate Limiting', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-16T00:00:00Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('enforces cooldown with retryAfterSeconds and allows retry after cooldown without affecting SMTP email test limit', () => {
    const uid = `u-push-rl-${Date.now()}`
    const first = checkPushTestLimit('10.0.0.1', uid)
    expect(first.allowed).toBe(true)

    const second = checkPushTestLimit('10.0.0.1', uid)
    expect(second.allowed).toBe(false)
    const retryAfterSeconds = Math.max(1, Math.ceil((second.resetAt - Date.now()) / 1000))
    expect(retryAfterSeconds).toBeGreaterThan(0)
    expect(retryAfterSeconds).toBeLessThanOrEqual(15)

    // Email limiter remains independent from push limiter
    const emailCheck = checkNotificationTestLimit('10.0.0.1', uid)
    expect(emailCheck.allowed).toBe(true)

    // Advance past 15s cooldown -> push test succeeds again
    vi.advanceTimersByTime(16_000)
    const afterCooldown = checkPushTestLimit('10.0.0.1', uid)
    expect(afterCooldown.allowed).toBe(true)
  })
})

describe('Issue 2 — UserSession sessionHash Validation & Concurrent Upsert Safety', () => {
  beforeEach(() => {
    mockFindOne.mockReset()
    mockFindOneAndUpdate.mockReset()
    mockUpdateOne.mockReset()
  })

  it('rejects null/empty sessionIds and computes deterministic non-null hashes for valid sessionIds', () => {
    expect(computeSessionHash(null)).toBeNull()
    expect(computeSessionHash(undefined)).toBeNull()
    expect(computeSessionHash('')).toBeNull()
    expect(computeSessionHash('   ')).toBeNull()

    const h1 = computeSessionHash('sess-abc-123')
    const h2 = computeSessionHash('  sess-abc-123 ')
    expect(h1).toMatch(/^[a-f0-9]{64}$/)
    expect(h1).toBe(h2)
    expect(h1).not.toBe(computeSessionHash('sess-def-456'))
  })

  it('skips upsert completely when sessionId is missing/empty so sessionHash=null is never written', async () => {
    const req = new NextRequest('http://localhost/api/activity', { method: 'POST' })
    const res = await upsertSessionFromHeartbeat({
      userId: '507f1f77bcf86cd799439011',
      publicId: 'LF-12345678',
      sessionId: '   ',
      module: 'notes',
      req,
    })
    expect(res).toEqual({ revoked: false })
    expect(mockFindOneAndUpdate).not.toHaveBeenCalled()
  })

  it('stores non-null sessionHash on upsert and recovers non-fatally from E11000 concurrent duplicate key errors', async () => {
    mockFindOne.mockReturnValue({ lean: async () => null })
    mockFindOneAndUpdate.mockResolvedValueOnce({ _id: '1' })

    const req = new NextRequest('http://localhost/api/activity', { method: 'POST' })
    const okRes = await upsertSessionFromHeartbeat({
      userId: '507f1f77bcf86cd799439011',
      publicId: 'LF-12345678',
      sessionId: 'tab-session-1',
      module: 'tasks',
      req,
    })
    expect(okRes).toEqual({ revoked: false })
    expect(mockFindOneAndUpdate).toHaveBeenCalledTimes(1)
    const updateArg = mockFindOneAndUpdate.mock.calls[0][1] as { $setOnInsert: { sessionHash: string } }
    expect(updateArg.$setOnInsert.sessionHash).toMatch(/^[a-f0-9]{64}$/)
  })

  it('handles repeated requests, two concurrent requests, and different sessions for the same user cleanly', async () => {
    mockFindOne.mockReturnValue({ lean: async () => null })
    mockFindOneAndUpdate.mockResolvedValue({ _id: '1' })

    const req = new NextRequest('http://localhost/api/activity', { method: 'POST' })
    const userId = '507f1f77bcf86cd799439011'

    // Repeated requests for the same session produce identical deterministic non-null sessionHash
    await upsertSessionFromHeartbeat({ userId, publicId: 'LF-12345678', sessionId: 'tab-session-1', module: 'tasks', req })
    await upsertSessionFromHeartbeat({ userId, publicId: 'LF-12345678', sessionId: 'tab-session-1', module: 'notes', req })
    expect(mockFindOneAndUpdate).toHaveBeenCalledTimes(2)
    const hash1 = (mockFindOneAndUpdate.mock.calls[0][1] as { $setOnInsert: { sessionHash: string } }).$setOnInsert.sessionHash
    const hash2 = (mockFindOneAndUpdate.mock.calls[1][1] as { $setOnInsert: { sessionHash: string } }).$setOnInsert.sessionHash
    expect(hash1).toMatch(/^[a-f0-9]{64}$/)
    expect(hash1).toBe(hash2)

    // Different sessions belonging to the same user get distinct non-null sessionHash values
    await upsertSessionFromHeartbeat({ userId, publicId: 'LF-12345678', sessionId: 'tab-session-2', module: 'habits', req })
    const hashTab2 = (mockFindOneAndUpdate.mock.calls[2][1] as { $setOnInsert: { sessionHash: string } }).$setOnInsert.sessionHash
    expect(hashTab2).toMatch(/^[a-f0-9]{64}$/)
    expect(hashTab2).not.toBe(hash1)

    // Two concurrent requests for the same session where one loses an E11000 race -> both resolve cleanly
    mockFindOneAndUpdate.mockReset()
    mockFindOneAndUpdate
      .mockResolvedValueOnce({ _id: '1' })
      .mockRejectedValueOnce(Object.assign(new Error('E11000 duplicate key'), { code: 11000 }))
    mockUpdateOne.mockResolvedValueOnce({ matchedCount: 1, modifiedCount: 1 })

    const [r1, r2] = await Promise.all([
      upsertSessionFromHeartbeat({ userId, publicId: 'LF-12345678', sessionId: 'tab-session-1', module: 'tasks', req }),
      upsertSessionFromHeartbeat({ userId, publicId: 'LF-12345678', sessionId: 'tab-session-1', module: 'tasks', req }),
    ])
    expect(r1).toEqual({ revoked: false })
    expect(r2).toEqual({ revoked: false })
    expect(mockUpdateOne).toHaveBeenCalledTimes(1)
  })
})
