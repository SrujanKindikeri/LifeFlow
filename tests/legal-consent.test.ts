import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@/lib/settings', () => ({
  isSignupEnabled: vi.fn().mockResolvedValue(true),
  getMaxUsers: vi.fn().mockResolvedValue(0),
}))
vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn(async () => ({
    send: vi.fn().mockResolvedValue({ ok: true, messageId: '<msg-legal@lifeflow.app>' }),
  })),
}))

let currentStudent: { userId: string; lifeFlowId: string; email: string } | null = null
vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    requireAuth: vi.fn(async () => {
      if (!currentStudent) throw new Error('Unauthorized')
      return currentStudent
    }),
  }
})

import User from '@/models/User'
import AdminUser from '@/models/AdminUser'
import LegalConsent from '@/models/LegalConsent'
import { CURRENT_PRIVACY_VERSION, CURRENT_TERMS_VERSION } from '@/lib/legal/documents'
import { computeNeedsReacceptance } from '@/lib/legal/consent'
import { handleApiAuthError } from '@/lib/auth/errors'
import { handleAdminAuthError } from '@/lib/admin-auth'
import { GET as getLegalDocs } from '@/app/api/legal/documents/route'
import { GET as getConsent, POST as postConsent } from '@/app/api/legal/consent/route'
import { GET as getAdminConsent, POST as postAdminConsent } from '@/app/api/admin/legal/consent/route'
import { POST as signupPost } from '@/app/api/auth/signup/route'

let currentAdmin: { adminId: string; name: string; email: string; role: string } | null = null
vi.mock('@/lib/admin-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/admin-auth')>('@/lib/admin-auth')
  return {
    ...actual,
    requireAdmin: vi.fn(async (opts?: { allowMissingConsent?: boolean }) => {
      if (!currentAdmin) throw new Error('AdminUnauthorized')
      if (!opts?.allowMissingConsent) {
        const adm = await AdminUser.findById(currentAdmin.adminId)
          .select('acceptedTermsVersion acceptedPrivacyVersion')
          .lean<{ acceptedTermsVersion?: string | null; acceptedPrivacyVersion?: string | null } | null>()
        if (computeNeedsReacceptance(adm?.acceptedTermsVersion ?? null, adm?.acceptedPrivacyVersion ?? null)) {
          throw new Error('AdminConsentRequired')
        }
      }
      return currentAdmin
    }),
  }
})

describe('LifeFlow Legal Documents & Mandatory Signup Consent', () => {
  let mongod: MongoMemoryServer

  beforeAll(async () => {
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
  }, 60000)

  afterAll(async () => {
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    await Promise.all([User.deleteMany({}), AdminUser.deleteMany({}), LegalConsent.deleteMany({})])
    currentStudent = null
    currentAdmin = null
  })

  it('serves all 4 canonical legal documents with versions and effective dates', async () => {
    const res = await getLegalDocs(new NextRequest('http://localhost/api/legal/documents'))
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.versions.terms).toBe(CURRENT_TERMS_VERSION)
    expect(json.versions.privacy).toBe(CURRENT_PRIVACY_VERSION)
    expect(json.documents.map((d: { key: string }) => d.key)).toEqual([
      'terms',
      'privacy',
      'cookies',
      'retention',
    ])
    expect(json.versionHistory.length).toBeGreaterThanOrEqual(4)
  })

  it('rejects direct API signup when acceptLegal is missing or false', async () => {
    const resMissing = await signupPost(
      new NextRequest('http://localhost/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Test User',
          email: 'noconsent@example.com',
          password: 'Password123',
          confirmPassword: 'Password123',
        }),
      }),
    )
    expect(resMissing.status).toBe(400)
    expect(await User.countDocuments({})).toBe(0)
    expect(await LegalConsent.countDocuments({})).toBe(0)

    const resFalse = await signupPost(
      new NextRequest('http://localhost/api/auth/signup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: 'Test User',
          email: 'falseconsent@example.com',
          password: 'Password123',
          confirmPassword: 'Password123',
          acceptLegal: false,
        }),
      }),
    )
    expect(resFalse.status).toBe(400)
    expect(await User.countDocuments({})).toBe(0)
  })

  it('creates user and stores backend LegalConsent records for Web, Windows, and Android signups', async () => {
    const cases: Array<{ email: string; headers: Record<string, string>; expected: string }> = [
      { email: 'web@example.com', headers: {}, expected: 'web' },
      {
        email: 'win@example.com',
        headers: { 'User-Agent': 'Mozilla/5.0 LifeFlowDesktop/0.2.0' },
        expected: 'windows',
      },
      {
        email: 'and@example.com',
        headers: { 'X-LifeFlow-Client': 'mobile' },
        expected: 'android',
      },
    ]

    for (const c of cases) {
      const res = await signupPost(
        new NextRequest('http://localhost/api/auth/signup', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...c.headers },
          body: JSON.stringify({
            name: 'Valid User',
            email: c.email,
            password: 'Password123',
            confirmPassword: 'Password123',
            acceptLegal: true,
          }),
        }),
      )
      expect(res.status).toBe(201)
      const json = await res.json()
      expect(json.consentRecordId).toMatch(/^LFC-/)

      const user = await User.findOne({ email: c.email }).lean()
      expect(user).toBeTruthy()
      expect(user?.acceptedTermsVersion).toBe(CURRENT_TERMS_VERSION)
      expect(user?.acceptedPrivacyVersion).toBe(CURRENT_PRIVACY_VERSION)
      expect(user?.latestConsentId).toBe(json.consentRecordId)

      const record = await LegalConsent.findOne({ consentRecordId: json.consentRecordId }).lean()
      expect(record).toBeTruthy()
      expect(record?.signupSource).toBe(c.expected)
      expect(record?.consentStatus).toBe('accepted')
      expect(record?.eventType).toBe('signup')
    }
  })

  it('requires mandatory reacceptance for existing users without or with outdated consent and records history', async () => {
    const legacyUser = await User.create({
      name: 'Legacy User',
      email: 'legacy@example.com',
      passwordHash: 'hash',
      publicId: 'LF-LEG12345',
      emailVerified: true,
      accountStatus: 'active',
    })

    currentStudent = {
      userId: legacyUser._id.toString(),
      lifeFlowId: legacyUser.publicId,
      email: legacyUser.email,
    }

    const initialRes = await getConsent()
    expect(initialRes.status).toBe(200)
    const initialJson = await initialRes.json()
    expect(initialJson.needsReacceptance).toBe(true)
    expect(initialJson.consentHistory).toHaveLength(0)

    // Outdated or missing consent must be flagged; current consent passes
    expect(computeNeedsReacceptance(null, null)).toBe(true)
    expect(computeNeedsReacceptance('0.9.0', CURRENT_PRIVACY_VERSION)).toBe(true)
    expect(computeNeedsReacceptance(CURRENT_TERMS_VERSION, CURRENT_PRIVACY_VERSION)).toBe(false)
    expect(computeNeedsReacceptance('1.0.0', '1.0.0', '1.1.0', '1.0.0')).toBe(true)
    expect(computeNeedsReacceptance('1.1.0', '1.0.0', '1.1.0', '1.0.0')).toBe(false)

    // Verify backend error mapping returns 403 LEGAL_CONSENT_REQUIRED
    const blockedRes = handleApiAuthError(new Error('ConsentRequired'))
    expect(blockedRes.status).toBe(403)
    expect((await blockedRes.json()).code).toBe('LEGAL_CONSENT_REQUIRED')

    // Record first and second consent -> previous becomes 'superseded' while preserved in history
    const first = await postConsent(
      new NextRequest('http://localhost/api/legal/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acceptLegal: true, signupSource: 'web' }),
      }),
    )
    expect(first.status).toBe(200)
    const firstJson = await first.json()
    expect(firstJson.needsReacceptance).toBe(false)

    const second = await postConsent(
      new NextRequest('http://localhost/api/legal/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ acceptLegal: true, signupSource: 'android' }),
      }),
    )
    expect(second.status).toBe(200)
    const secondJson = await second.json()
    expect(secondJson.consentHistory).toHaveLength(2)
    expect(secondJson.consentHistory[0].consentStatus).toBe('accepted')
    expect(secondJson.consentHistory[1].consentStatus).toBe('superseded')
  })

  it('enforces mandatory consent for Admin and Staff accounts and stores admin consent records', async () => {
    const staffAdmin = await AdminUser.create({
      name: 'Staff Reviewer',
      email: 'staff@lifeflow.app',
      role: 'support',
      status: 'active',
      isActive: true,
    })

    currentAdmin = {
      adminId: staffAdmin._id.toString(),
      name: staffAdmin.name,
      email: staffAdmin.email,
      role: staffAdmin.role,
    }

    const blockedRes = handleAdminAuthError(new Error('AdminConsentRequired'))
    expect(blockedRes.status).toBe(403)
    expect((await blockedRes.json()).error.code).toBe('LEGAL_CONSENT_REQUIRED')

    const beforeRes = await getAdminConsent()
    expect(beforeRes.status).toBe(200)
    const beforeJson = await beforeRes.json()
    expect(beforeJson.needsReacceptance).toBe(true)

    const acceptRes = await postAdminConsent(
      new NextRequest('http://localhost/api/admin/legal/consent', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': 'LifeFlowDesktop/0.2.0' },
        body: JSON.stringify({ acceptLegal: true }),
      }),
    )
    expect(acceptRes.status).toBe(200)
    const acceptJson = await acceptRes.json()
    expect(acceptJson.needsReacceptance).toBe(false)
    expect(acceptJson.consentRecordId).toMatch(/^LFC-/)

    const updatedAdmin = await AdminUser.findById(staffAdmin._id).lean()
    expect(updatedAdmin?.acceptedTermsVersion).toBe(CURRENT_TERMS_VERSION)
    expect(updatedAdmin?.acceptedPrivacyVersion).toBe(CURRENT_PRIVACY_VERSION)
  })
})
