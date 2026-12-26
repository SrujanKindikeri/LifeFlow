import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import bcrypt from 'bcryptjs'
import { NextRequest, NextResponse } from 'next/server'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/db', () => ({
  connectDB: vi.fn().mockResolvedValue(undefined),
  invalidateDBCache: vi.fn().mockResolvedValue(undefined),
  isDatabaseUnavailableError: vi.fn(() => false),
}))

let lastOtpCode = ''
vi.mock('@/lib/notifications', () => ({
  getNotificationService: vi.fn(async () => ({
    send: vi.fn(async ({ text }: { text?: string }) => {
      const match = String(text ?? '').match(/\b(\d{6})\b/)
      if (match) lastOtpCode = match[1]
      return { ok: true }
    }),
  })),
}))

let mockSessionStore: Record<string, unknown> = {}
let mockAdminSessionStore: Record<string, unknown> = {}

vi.mock('next/headers', () => ({
  cookies: vi.fn(async () => ({ get: () => undefined, set: () => {} })),
  headers: vi.fn(async () => new Headers({ host: '127.0.0.1:43921' })),
}))

vi.mock('iron-session', async () => {
  const actual = await vi.importActual<typeof import('iron-session')>('iron-session')
  return {
    ...actual,
    getIronSession: vi.fn(async (_store: unknown, opts: { cookieName?: string }) => {
      const isAdmin = opts.cookieName === 'lifeflow_admin_session'
      const target = isAdmin ? mockAdminSessionStore : mockSessionStore
      return {
        ...target,
        updateConfig: () => {},
        save: async function (this: Record<string, unknown>) {
          if (isAdmin) mockAdminSessionStore = { ...this }
          else mockSessionStore = { ...this }
        },
        destroy: function () {
          if (isAdmin) mockAdminSessionStore = {}
          else mockSessionStore = {}
        },
      }
    }),
  }
})

import { POST as loginPost } from '@/app/api/auth/login/route'
import { POST as loginVerifyPost } from '@/app/api/auth/2fa/email/login-verify/route'
import { POST as userLogoutPost } from '@/app/api/auth/logout/route'
import { POST as adminLogoutPost } from '@/app/api/admin/auth/logout/route'
import { GET as adminOverviewGet } from '@/app/api/admin/command-center/overview/route'
import { getAdminSessionOptions } from '@/lib/admin-auth'
import { applyCorsHeaders } from '@/lib/cors'
import { loginSchema } from '@/lib/validations'
import { resolveBackendRuntimeEnv } from '@/desktop/src/runtimeEnv'
import AdminUser from '@/models/AdminUser'
import AuthOtpChallenge from '@/models/AuthOtpChallenge'
import RoleDefinition, { ensureDefaultRolesSeeded } from '@/models/RoleDefinition'
import User from '@/models/User'

let mongod: MongoMemoryServer

describe('Shared Auth, Admin/User Login, CORS & Desktop Runtime', () => {
  const origAppUrl = process.env.NEXT_PUBLIC_APP_URL
  const origSessionSecret = process.env.SESSION_SECRET
  const origAdminSecret = process.env.ADMIN_SESSION_SECRET

  beforeAll(async () => {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect()
    }
    mongod = await MongoMemoryServer.create()
    await mongoose.connect(mongod.getUri())
    process.env.SESSION_SECRET = 'test-session-secret-that-is-over-32-characters-long!'
    process.env.ADMIN_SESSION_SECRET = 'test-admin-session-secret-that-is-over-32-chars!'
    process.env.NEXT_PUBLIC_APP_URL = 'https://lifeflow.example.com'
  })

  afterAll(async () => {
    if (origAppUrl === undefined) delete process.env.NEXT_PUBLIC_APP_URL
    else process.env.NEXT_PUBLIC_APP_URL = origAppUrl
    if (origSessionSecret === undefined) delete process.env.SESSION_SECRET
    else process.env.SESSION_SECRET = origSessionSecret
    if (origAdminSecret === undefined) delete process.env.ADMIN_SESSION_SECRET
    else process.env.ADMIN_SESSION_SECRET = origAdminSecret
    await mongoose.disconnect()
    await mongod.stop()
  })

  beforeEach(async () => {
    mockSessionStore = {}
    mockAdminSessionStore = {}
    lastOtpCode = ''
    await Promise.all([
      User.deleteMany({}),
      AdminUser.deleteMany({}),
      AuthOtpChallenge.deleteMany({}),
      RoleDefinition.deleteMany({}),
    ])
    await ensureDefaultRolesSeeded()
  })

  it('validates both email and LF-XXXX staff login IDs in loginSchema', () => {
    expect(loginSchema.safeParse({ email: 'user@example.com', password: 'pw' }).success).toBe(true)
    expect(loginSchema.safeParse({ email: 'LF-ADMIN01', password: 'pw' }).success).toBe(true)
    expect(loginSchema.safeParse({ email: 'not-an-email', password: 'pw' }).success).toBe(false)
  })

  it('sets Secure=false on admin session cookie for HTTP localhost/desktop even when NEXT_PUBLIC_APP_URL is https', () => {
    const prevEnv = process.env.NODE_ENV
    vi.stubEnv('NODE_ENV', 'production')
    const opts = getAdminSessionOptions(new Headers({ host: '127.0.0.1:43921' }))
    expect(opts.cookieOptions?.secure).toBe(false)
    expect(opts.cookieOptions?.path).toBe('/')
    const httpsOpts = getAdminSessionOptions(
      new Headers({
        host: 'lifeflow.example.com',
        'x-forwarded-for': '1.2.3.4',
        'x-forwarded-proto': 'https',
      }),
    )
    expect(httpsOpts.cookieOptions?.secure).toBe(true)
    vi.unstubAllEnvs()
    if (prevEnv) process.env.NODE_ENV = prevEnv
  })

  it('allows normal user login, blocks normal user from admin endpoints, and supports logout', async () => {
    const hash = await bcrypt.hash('UserPass123!', 10)
    await User.create({
      name: 'Normal User',
      email: 'normal@lifeflow.app',
      passwordHash: hash,
      publicId: 'LF-USR001',
      emailVerified: true,
      accountStatus: 'active',
    })

    const loginRes = await loginPost(
      new NextRequest('http://127.0.0.1:43921/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'normal@lifeflow.app', password: 'UserPass123!' }),
      }),
    )
    expect(loginRes.status).toBe(200)
    const loginJson = await loginRes.json()
    expect(loginJson.redirectTo).toBe('/experience')
    expect(mockSessionStore.isLoggedIn).toBe(true)

    // Normal user cannot access Admin Command Center
    const adminRes = await adminOverviewGet()
    expect(adminRes.status).toBe(401)

    const outRes = await userLogoutPost(new NextRequest('http://127.0.0.1:43921/api/auth/logout', { method: 'POST' }))
    expect(outRes.status).toBe(200)
    expect(mockSessionStore.isLoggedIn).toBeUndefined()
  })

  it('allows admin login via unified /api/auth/login + OTP and grants Command Center access', async () => {
    const hash = await bcrypt.hash('AdminPass123!', 10)
    await AdminUser.create({
      name: 'Super Admin',
      email: 'super@lifeflow.app',
      loginId: 'LF-SUP001',
      passwordHash: hash,
      role: 'super_admin',
      status: 'active',
      isActive: true,
      sessionVersion: 1,
    })

    const loginRes = await loginPost(
      new NextRequest('http://127.0.0.1:43921/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: 'LF-SUP001', password: 'AdminPass123!' }),
      }),
    )
    expect(loginRes.status).toBe(200)
    const loginJson = await loginRes.json()
    expect(loginJson.twoFactorRequired).toBe(true)
    expect(lastOtpCode).toMatch(/^\d{6}$/)

    const verifyRes = await loginVerifyPost(
      new NextRequest('http://127.0.0.1:43921/api/auth/2fa/email/login-verify', {
        method: 'POST',
        body: JSON.stringify({ otp: lastOtpCode }),
      }),
    )
    expect(verifyRes.status).toBe(200)
    const verifyJson = await verifyRes.json()
    expect(verifyJson.redirectTo).toBe('/admin/command-center')
    expect(mockAdminSessionStore.isAdminLoggedIn).toBe(true)

    const logoutRes = await adminLogoutPost()
    expect(logoutRes.status).toBe(200)
    expect(mockAdminSessionStore.isAdminLoggedIn).toBeUndefined()
  })

  it('enforces strict CORS origins and auto-generates desktop session secrets', () => {
    const allowedRes = applyCorsHeaders(
      new NextRequest('http://127.0.0.1:43921/api/health', {
        headers: { origin: 'https://lifeflow.example.com', host: '127.0.0.1:43921' },
      }),
      NextResponse.next(),
    )
    expect(allowedRes.headers.get('access-control-allow-origin')).toBe('https://lifeflow.example.com')

    const blockedRes = applyCorsHeaders(
      new NextRequest('http://127.0.0.1:43921/api/health', {
        headers: { origin: 'https://evil.attacker.com', host: '127.0.0.1:43921' },
      }),
      NextResponse.next(),
    )
    expect(blockedRes.headers.get('access-control-allow-origin')).toBeNull()

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lf-desk-env-'))
    const prevSess = process.env.SESSION_SECRET
    const prevAdminSess = process.env.ADMIN_SESSION_SECRET
    delete process.env.SESSION_SECRET
    delete process.env.ADMIN_SESSION_SECRET
    try {
      const resolved = resolveBackendRuntimeEnv({ userDataDir: tmpDir, isPackaged: true })
      expect(resolved.SESSION_SECRET.length).toBeGreaterThanOrEqual(32)
      expect(resolved.ADMIN_SESSION_SECRET.length).toBeGreaterThanOrEqual(32)
    } finally {
      process.env.SESSION_SECRET = prevSess
      process.env.ADMIN_SESSION_SECRET = prevAdminSess
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
