import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import mongoose from 'mongoose'
import { MongoMemoryServer } from 'mongodb-memory-server'

const mockGetSession = vi.fn()
vi.mock('@/lib/session', async () => {
  const actual = await vi.importActual<typeof import('@/lib/session')>('@/lib/session')
  return {
    ...actual,
    getSession: (...args: unknown[]) => mockGetSession(...args),
  }
})

import { GET as getAuthMe } from '@/app/api/auth/me/route'
import { connectDB, closeDB, invalidateDBCache, isDatabaseUnavailableError } from '@/lib/db'
import User from '@/models/User'
import Notification from '@/models/Notification'
import AppRelease from '@/models/AppRelease'
import AppDeviceInstallation from '@/models/AppDeviceInstallation'
import { checkDeviceUpdate, publishAppRelease, recordDeviceUpdateAction } from '@/lib/releases/updateService'
import { isUpdateNotificationItem } from '@/components/notifications/NotificationsClient'

const ROOT = process.cwd()

describe('LifeFlow — Profile Loading & Update Notification Click Flow', () => {
  let mongod: MongoMemoryServer | null = null

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        User.deleteMany({}),
        Notification.deleteMany({}),
        AppRelease.deleteMany({}),
        AppDeviceInstallation.deleteMany({}),
      ])
    }
  })

  afterAll(async () => {
    await closeDB().catch(() => {})
    if (mongod) await mongod.stop().catch(() => {})
  })

  async function ensureDb() {
    if (!mongod) mongod = await MongoMemoryServer.create()
    vi.stubEnv('MONGODB_URI', mongod.getUri())
    vi.stubEnv('MONGODB_DB_NAME', 'lifeflow_profile_notif_test')
    vi.stubEnv('SESSION_SECRET', 'test-session-secret-that-is-at-least-32-chars')
    await connectDB()
  }

  it('returns 401 for unauthenticated and expired sessions on GET /api/auth/me', async () => {
    mockGetSession.mockResolvedValueOnce({ isLoggedIn: false })
    const resUnauth = await getAuthMe()
    expect(resUnauth.status).toBe(401)

    mockGetSession.mockResolvedValueOnce({
      isLoggedIn: true,
      userId: new mongoose.Types.ObjectId().toString(),
      emailVerified: true,
      rememberMe: false,
      loginAt: Date.now() - 1000 * 60 * 60 * 24 * 30,
      lastActiveAt: Date.now() - 1000 * 60 * 60 * 5,
    })
    const resExpired = await getAuthMe()
    expect(resExpired.status).toBe(401)
    const expBody = (await resExpired.json()) as { error?: string }
    expect(expBody.error).toMatch(/Session expired/i)
  })

  it('loads authenticated user profile safely even if legacy timestamps are missing', async () => {
    await ensureDb()
    const userId = new mongoose.Types.ObjectId()
    await mongoose.connection.collection('users').insertOne({
      _id: userId,
      publicId: 'LF-PROF1',
      name: 'Profile User',
      email: 'profile@lifeflow.app',
      password: 'hashed-password',
      currency: 'INR',
      timezone: 'Asia/Kolkata',
      emailVerified: true,
      accountStatus: 'active',
      // intentionally omit createdAt / updatedAt to simulate legacy document
    })

    mockGetSession.mockResolvedValueOnce({
      isLoggedIn: true,
      userId: userId.toString(),
      emailVerified: true,
      rememberMe: true,
      loginAt: Date.now(),
      lastActiveAt: Date.now(),
    })

    const res = await getAuthMe()
    expect(res.status).toBe(200)
    const data = (await res.json()) as { user: { publicId: string; name: string; createdAt: string } }
    expect(data.user.publicId).toBe('LF-PROF1')
    expect(data.user.name).toBe('Profile User')
    expect(typeof data.user.createdAt).toBe('string')
  })

  it('ProfileClient deduplicates /api/auth/me via fetchAuthMeOnce, handles 401 & retry', () => {
    const profileSrc = fs.readFileSync(
      path.join(ROOT, 'components/profile/ProfileClient.tsx'),
      'utf8',
    )
    expect(profileSrc).toContain('fetchAuthMeOnce')
    expect(profileSrc).toContain('invalidateAuthMeCache')
    expect(profileSrc).toContain('fetchInFlightRef')
    expect(profileSrc).toContain("status === 401")
    expect(profileSrc).toContain('void fetchUser(true)')
  })

  it('distinguishes update notifications from normal notifications and preserves click-to-open across Desktop & Android', async () => {
    await ensureDb()
    const userId = new mongoose.Types.ObjectId().toString()

    // Register old Windows and Android devices
    await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPN1',
      platform: 'windows',
      deviceId: 'win-n-1',
      installedVersion: '0.4.0',
      buildNumber: 4,
    })
    await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPN1',
      platform: 'android',
      deviceId: 'and-n-1',
      installedVersion: '0.5.0',
      buildNumber: 7,
    })

    await publishAppRelease({
      platforms: ['windows', 'android'],
      version: '0.5.2',
      buildNumber: 9,
      title: 'LifeFlow v0.5.2',
      releaseNotes: ['Update notification click fix'],
      downloadUrls: {
        windows: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.2/LifeFlow-Setup-v0.5.2.exe',
        android: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.2/LifeFlow-v0.5.2.apk',
      },
      adminId: 'admin-1',
      adminName: 'Admin',
    })

    const createdNotifs = await Notification.find({
      userId: new mongoose.Types.ObjectId(userId),
      category: 'app_update',
    }).lean()
    expect(createdNotifs).toHaveLength(2)

    const winNotif = createdNotifs.find((n) => n.metadata?.platform === 'windows')!
    const andNotif = createdNotifs.find((n) => n.metadata?.platform === 'android')!
    expect(winNotif.deepLink).toContain('/app/updates')
    expect(andNotif.deepLink).toContain('/app/updates')
    expect(isUpdateNotificationItem(winNotif as never)).toBe(true)
    expect(isUpdateNotificationItem(andNotif as never)).toBe(true)

    // Normal task notification must NOT be treated as an update notification
    expect(
      isUpdateNotificationItem({
        _id: 'n-task-1',
        userId,
        title: 'Task due',
        message: 'Finish report',
        type: 'task',
        read: false,
        createdAt: new Date().toISOString(),
      } as never),
    ).toBe(false)

    // Dismissing does not permanently hide availability when user manually clicks / checks
    await recordDeviceUpdateAction({
      userId,
      platform: 'windows',
      deviceId: 'win-n-1',
      action: 'dismiss',
      version: '0.5.2',
    })
    const manualRecheck = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPN1',
      platform: 'windows',
      deviceId: 'win-n-1',
      installedVersion: '0.4.0',
      buildNumber: 4,
      manual: true,
    })
    expect(manualRecheck.updateAvailable).toBe(true)
    expect(manualRecheck.shouldShowPopup).toBe(true)

    // Latest version device does not receive update availability
    const onLatest = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPN1',
      platform: 'android',
      deviceId: 'and-n-latest',
      installedVersion: '0.5.2',
      buildNumber: 9,
    })
    expect(onLatest.updateAvailable).toBe(false)
    expect(onLatest.shouldShowPopup).toBe(false)

    // Verify DesktopBanner & Mobile NotificationsScreen wire update click handlers
    const bannerSrc = fs.readFileSync(
      path.join(ROOT, 'components/desktop/DesktopUpdateBanner.tsx'),
      'utf8',
    )
    expect(bannerSrc).toContain('lifeflow:open-app-update')

    const mobileNotifSrc = fs.readFileSync(
      path.join(ROOT, 'mobile/app/notifications.tsx'),
      'utf8',
    )
    expect(mobileNotifSrc).toContain('openAppUpdateModal')
    expect(mobileNotifSrc).toContain('checkForAppUpdates(true)')
  })

  it('prevents mid-flight MongoDB close races, handles #441 AppLayout DB errors safely, and enforces fetch timeouts', async () => {
    await ensureDb()
    expect(
      isDatabaseUnavailableError(new Error('Operation interrupted because client was closed')),
    ).toBe(true)

    const closeSpy = vi.spyOn(mongoose.connection, 'close')
    await invalidateDBCache()
    expect(closeSpy).not.toHaveBeenCalled()
    closeSpy.mockRestore()

    const layoutSrc = fs.readFileSync(path.join(ROOT, 'app/app/layout.tsx'), 'utf8')
    expect(layoutSrc).toContain('consent check skipped on transient DB error')

    const meCacheSrc = fs.readFileSync(path.join(ROOT, 'lib/auth/clientMeCache.ts'), 'utf8')
    expect(meCacheSrc).toContain('AbortSignal.timeout')
  })

  it('distinguishes timeout vs network errors in clientMeCache and retries transient status 0/503 in ProfileClient', async () => {
    const { fetchAuthMeOnce, invalidateAuthMeCache } = await import('@/lib/auth/clientMeCache')
    invalidateAuthMeCache()

    const timeoutErr = Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' })
    const fetchMock = vi.fn().mockRejectedValueOnce(timeoutErr)
    const origFetch = globalThis.fetch
    globalThis.fetch = fetchMock as unknown as typeof fetch

    try {
      const timedOut = await fetchAuthMeOnce(true)
      expect(timedOut.status).toBe(0)
      expect(timedOut.data).toBeNull()
      expect(timedOut.error).toBe('Profile request timed out. Please retry.')

      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ error: 'Database unavailable' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      const serverErr = await fetchAuthMeOnce(true)
      expect(serverErr.status).toBe(500)
      expect(serverErr.data).toBeNull()
      expect(serverErr.error).toBe('Database unavailable')
    } finally {
      globalThis.fetch = origFetch
      invalidateAuthMeCache()
    }

    const profileClientSrc = fs.readFileSync(
      path.join(ROOT, 'components/profile/ProfileClient.tsx'),
      'utf8',
    )
    expect(profileClientSrc).toContain('status === 503 || status === 0')
    expect(profileClientSrc).toContain('20_000')
  })
})
