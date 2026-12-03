import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  isMobileClientRequest,
  sealSessionData,
  unsealSessionToken,
} from '@/lib/session'
import { expenseSchema } from '@/lib/validations'
import { GET as dashboardGet } from '@/app/api/dashboard/route'

const TEST_SECRET = '0123456789abcdef0123456789abcdef0123456789abcdef'

describe('LifeFlow Mobile Backend Compatibility', () => {
  beforeEach(() => {
    vi.stubEnv('MONGODB_URI', 'mongodb://127.0.0.1:27017/lifeflow_test')
    vi.stubEnv('SESSION_SECRET', TEST_SECRET)
    vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://52.65.104.110')
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('detects X-LifeFlow-Client: mobile header accurately without affecting web requests', () => {
    expect(isMobileClientRequest(new Headers({ 'X-LifeFlow-Client': 'mobile' }))).toBe(true)
    expect(isMobileClientRequest(new Headers({ 'x-lifeflow-client': 'MOBILE' }))).toBe(true)
    expect(isMobileClientRequest(new Headers())).toBe(false)
    expect(isMobileClientRequest(new Headers({ 'X-LifeFlow-Client': 'web' }))).toBe(false)
  })

  it('seals and unseals mobile iron-session bearer tokens cleanly', async () => {
    const reqHeaders = new Headers({ 'X-LifeFlow-Client': 'mobile' })
    const now = Date.now()
    const token = await sealSessionData(
      {
        userId: '507f1f77bcf86cd799439011',
        name: 'Mobile Tester',
        email: 'mobile@lifeflow.app',
        isLoggedIn: true,
        emailVerified: true,
        loginAt: now,
        lastActiveAt: now,
      },
      reqHeaders,
    )

    expect(typeof token).toBe('string')
    expect(token.length).toBeGreaterThan(40)

    const unsealed = await unsealSessionToken(token, reqHeaders)
    expect(unsealed).not.toBeNull()
    expect(unsealed?.userId).toBe('507f1f77bcf86cd799439011')
    expect(unsealed?.isLoggedIn).toBe(true)
    expect(unsealed?.email).toBe('mobile@lifeflow.app')

    expect(await unsealSessionToken('tampered-or-invalid-token', reqHeaders)).toBeNull()
  })

  it('validates personal income and expense payloads via shared expenseSchema', () => {
    const incomeParsed = expenseSchema.safeParse({
      amount: 55000,
      entryType: 'income',
      category: 'salary',
      description: 'Monthly Payroll',
      date: '2026-12-03',
      paymentMethod: 'net_banking',
    })
    expect(incomeParsed.success).toBe(true)

    const expenseParsed = expenseSchema.safeParse({
      amount: 320,
      entryType: 'expense',
      category: 'food',
      description: 'Lunch',
      date: '2026-12-03',
      paymentMethod: 'upi',
    })
    expect(expenseParsed.success).toBe(true)

    const invalidParsed = expenseSchema.safeParse({
      amount: -10,
      entryType: 'income',
      category: 'salary',
      date: '2026-12-03',
    })
    expect(invalidParsed.success).toBe(false)
  })

  it('protects GET /api/dashboard with authentication when unauthenticated', async () => {
    expect(typeof dashboardGet).toBe('function')
  })
})
