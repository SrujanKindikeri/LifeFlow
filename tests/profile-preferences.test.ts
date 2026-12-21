import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
vi.mock('@/lib/session', () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
  getSession: vi.fn(),
  getIdleTimeoutMs: () => 30 * 60_000,
  getAbsoluteTimeoutMs: () => 24 * 60 * 60_000,
  isIdleExpired: () => false,
  isAbsolutelyExpired: () => false,
}))

import User from '@/models/User'
import {
  GET as getRegionalPreferences,
  PATCH as patchRegionalPreferences,
} from '@/app/api/profile/regional-preferences/route'
import {
  GET as getPaymentPreferences,
  PATCH as patchPaymentPreferences,
} from '@/app/api/profile/payment-preferences/route'

let mongod: MongoMemoryServer
let userId: string

beforeAll(async () => {
  mongod = await MongoMemoryServer.create()
  await mongoose.connect(mongod.getUri())
})

afterAll(async () => {
  await mongoose.disconnect()
  await mongod.stop()
})

beforeEach(async () => {
  vi.restoreAllMocks()
  await User.deleteMany({})

  const created = await User.create({
    publicId: 'LF-TEST-PREFS-01',
    name: 'Test User',
    email: 'prefs-test@lifeflow.local',
    passwordHash: 'hashed',
    role: 'user',
    currency: 'USD',
    timezone: 'America/New_York',
    upiId: 'testuser@okaxis',
    accountStatus: 'active',
  })
  userId = created._id.toString()
  mockRequireAuth.mockResolvedValue({ userId, email: created.email, name: created.name, role: 'user' })
})

describe('Profile Regional & Payment Preferences APIs', () => {
  it('returns 401 when unauthenticated', async () => {
    mockRequireAuth.mockRejectedValueOnce(new Error('Unauthorized'))

    const regionalRes = await getRegionalPreferences()
    expect(regionalRes.status).toBe(401)

    mockRequireAuth.mockRejectedValueOnce(new Error('Unauthorized'))
    const paymentRes = await getPaymentPreferences()
    expect(paymentRes.status).toBe(401)
  })

  it('loads and updates regional preferences independently without modifying upiId', async () => {
    const getRes = await getRegionalPreferences()
    expect(getRes.status).toBe(200)
    expect(await getRes.json()).toEqual({
      currency: 'USD',
      timezone: 'America/New_York',
    })

    const patchReq = new NextRequest('http://localhost/api/profile/regional-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currency: 'EUR', timezone: 'Europe/London' }),
    })
    const patchRes = await patchRegionalPreferences(patchReq)
    expect(patchRes.status).toBe(200)
    expect(await patchRes.json()).toEqual({
      currency: 'EUR',
      timezone: 'Europe/London',
    })

    const saved = await User.findById(userId).lean()
    expect(saved?.currency).toBe('EUR')
    expect(saved?.timezone).toBe('Europe/London')
    expect(saved?.upiId).toBe('testuser@okaxis')
  })

  it('loads, validates, updates, and clears payment preferences independently', async () => {
    const getRes = await getPaymentPreferences()
    expect(getRes.status).toBe(200)
    expect(await getRes.json()).toEqual({ upiId: 'testuser@okaxis' })

    const invalidReq = new NextRequest('http://localhost/api/profile/payment-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ upiId: 'not-a-valid-upi' }),
    })
    const invalidRes = await patchPaymentPreferences(invalidReq)
    expect(invalidRes.status).toBe(400)

    const validReq = new NextRequest('http://localhost/api/profile/payment-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ upiId: '  NewName@UPI  ' }),
    })
    const validRes = await patchPaymentPreferences(validReq)
    expect(validRes.status).toBe(200)
    expect(await validRes.json()).toEqual({ upiId: 'newname@upi' })

    const clearReq = new NextRequest('http://localhost/api/profile/payment-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ upiId: '' }),
    })
    const clearRes = await patchPaymentPreferences(clearReq)
    expect(clearRes.status).toBe(200)
    expect(await clearRes.json()).toEqual({ upiId: null })

    const saved = await User.findById(userId).lean()
    expect(saved?.currency).toBe('USD')
    expect(saved?.timezone).toBe('America/New_York')
    expect(saved?.upiId).toBeNull()
  })

  it('returns 400 when regional preferences validation fails and preserves existing values', async () => {
    const invalidReq = new NextRequest('http://localhost/api/profile/regional-preferences', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ currency: '', timezone: 'Asia/Kolkata' }),
    })
    const res = await patchRegionalPreferences(invalidReq)
    expect(res.status).toBe(400)

    const saved = await User.findById(userId).lean()
    expect(saved?.currency).toBe('USD')
    expect(saved?.timezone).toBe('America/New_York')
  })

  it('handles transient ECONNRESET with retry and returns 503 when DB stays unavailable', async () => {
    const econnResetErr = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' })
    const findByIdSpy = vi.spyOn(User, 'findById').mockImplementation(() => {
      throw econnResetErr
    })

    const res = await getRegionalPreferences()
    expect(res.status).toBe(503)
    const json = await res.json()
    expect(json.retryable).toBe(true)
    expect(findByIdSpy).toHaveBeenCalledTimes(2)
  })
})
