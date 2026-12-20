import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'

const mockRequireAuth = vi.fn()
const mockRequireAdmin = vi.fn()
vi.mock('@/lib/session', () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
}))
vi.mock('@/lib/admin-auth', async () => {
  const actual = await vi.importActual<typeof import('@/lib/admin-auth')>('@/lib/admin-auth')
  return {
    ...actual,
    requireAdmin: (...args: unknown[]) => mockRequireAdmin(...args),
    writeAuditLog: vi.fn(),
  }
})

import { POST as postRegisterDevice } from '@/app/api/app-updates/register/route'
import { POST as postUpdateAction } from '@/app/api/app-updates/action/route'
import {
  GET as getAdminCampaigns,
  POST as postAdminCampaigns,
  PATCH as patchAdminCampaigns,
} from '@/app/api/admin/releases/campaigns/route'
import { connectDB, closeDB } from '@/lib/db'
import User from '@/models/User'
import AppRelease from '@/models/AppRelease'
import AppDeviceInstallation from '@/models/AppDeviceInstallation'
import AppUpdateCampaign from '@/models/AppUpdateCampaign'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import { publishAppRelease, checkDeviceUpdate } from '@/lib/releases/updateService'
import {
  createUpdateCampaign,
  getAdminCampaignsDashboard,
  runUpdateCampaignReminders,
  transitionUpdateCampaign,
} from '@/lib/releases/updateReminderScheduler'

const ROOT = process.cwd()

describe('LifeFlow — Complete Update Management, 2h Reminders, Update Center & LAN', () => {
  let mongod: MongoMemoryServer | null = null

  afterEach(async () => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        User.deleteMany({}),
        AppRelease.deleteMany({}),
        AppDeviceInstallation.deleteMany({}),
        AppUpdateCampaign.deleteMany({}),
        Notification.deleteMany({}),
        NotificationLog.deleteMany({}),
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
    vi.stubEnv('MONGODB_DB_NAME', 'lifeflow_campaigns_test')
    vi.stubEnv('SESSION_SECRET', 'test-session-secret-that-is-at-least-32-chars')
    await connectDB()
  }

  it('tracks multiple devices per user independently, runs targeted campaigns, sends 2h reminders without duplicates, and stops after install', async () => {
    await ensureDb()
    const user1 = new mongoose.Types.ObjectId()
    const user2 = new mongoose.Types.ObjectId()
    await User.insertMany([
      {
        _id: user1,
        publicId: 'LF-U1',
        name: 'User One',
        email: 'u1@lifeflow.app',
        passwordHash: 'hash',
        emailVerified: true,
        timezone: 'Asia/Kolkata',
      },
      {
        _id: user2,
        publicId: 'LF-U2',
        name: 'User Two',
        email: 'u2@lifeflow.app',
        passwordHash: 'hash',
        emailVerified: true,
        timezone: 'America/New_York',
      },
    ])

    // User1 has both Windows (0.5.0) and Android (0.5.1); User2 has Windows (0.5.0)
    await checkDeviceUpdate({
      userId: user1.toString(),
      lifeFlowId: 'LF-U1',
      platform: 'windows',
      deviceId: 'u1-win',
      installedVersion: '0.5.0',
      buildNumber: 7,
    })
    await checkDeviceUpdate({
      userId: user1.toString(),
      lifeFlowId: 'LF-U1',
      platform: 'android',
      deviceId: 'u1-and',
      installedVersion: '0.5.1',
      buildNumber: 8,
    })
    await checkDeviceUpdate({
      userId: user2.toString(),
      lifeFlowId: 'LF-U2',
      platform: 'windows',
      deviceId: 'u2-win',
      installedVersion: '0.5.0',
      buildNumber: 7,
    })

    const { releases } = await publishAppRelease({
      platforms: ['windows'],
      version: '0.5.3',
      buildNumber: 10,
      title: 'LifeFlow v0.5.3',
      releaseNotes: ['Complete update system'],
      downloadUrls: {
        windows: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.3/LifeFlow-Setup-v0.5.3.exe',
      },
      mandatory: true,
      adminId: 'admin-1',
      adminName: 'Admin',
    })

    // Targeted campaign ONLY for user1
    const campRes = await createUpdateCampaign({
      releaseId: String(releases[0]._id),
      targetScope: 'selected',
      targetUserIds: [user1.toString()],
      priority: 'urgent',
      mandatory: true,
      reminderIntervalMinutes: 120,
      adminId: 'admin-1',
      adminName: 'Admin',
    })
    expect(campRes.eligibleDevices).toBe(1)
    expect(campRes.notificationsSent).toBe(1)

    // User1 Android device was NOT affected by Windows campaign
    const u1And = await AppDeviceInstallation.findOne({ deviceId: 'u1-and' }).lean()
    expect(u1And?.activeCampaignId).toBeNull()

    // Immediate re-run (< 2h) must NOT send duplicate reminder
    const soonRun = await runUpdateCampaignReminders(new Date(Date.now() + 30 * 60_000))
    expect(soonRun.remindersSent).toBe(0)

    // After 2 hours (+121 min) -> sends 1 reminder; offline reconnect at +6h sends only 1 (no backlog)
    const twoHoursLater = new Date(Date.now() + 121 * 60_000)
    const twoHourRun = await runUpdateCampaignReminders(twoHoursLater)
    expect(twoHourRun.remindersSent).toBe(1)

    const sixHoursLater = new Date(Date.now() + 365 * 60_000)
    const offlineReconnectRun = await runUpdateCampaignReminders(sixHoursLater)
    expect(offlineReconnectRun.remindersSent).toBe(1)

    // Simulate download succeeded -> NOT yet installed!
    mockRequireAuth.mockResolvedValue({ userId: user1.toString(), lifeFlowId: 'LF-U1' })
    await postUpdateAction(
      new NextRequest('http://localhost/api/app-updates/action', {
        method: 'POST',
        body: JSON.stringify({
          platform: 'windows',
          deviceId: 'u1-win',
          action: 'notification_opened',
          version: '0.5.3',
        }),
      }),
    )
    await postUpdateAction(
      new NextRequest('http://localhost/api/app-updates/action', {
        method: 'POST',
        body: JSON.stringify({
          platform: 'windows',
          deviceId: 'u1-win',
          action: 'download_succeeded',
          version: '0.5.3',
        }),
      }),
    )

    const midDash = await getAdminCampaignsDashboard('windows')
    expect(midDash.metrics.windows.notificationsOpened).toBe(1)
    expect(midDash.metrics.windows.downloadsCompleted).toBe(1)
    expect(midDash.metrics.windows.installationsCompleted).toBe(0)

    // Install confirmed when u1-win launches v0.5.3 and checks in
    await postRegisterDevice(
      new NextRequest('http://localhost/api/app-updates/register', {
        method: 'POST',
        body: JSON.stringify({
          platform: 'windows',
          deviceId: 'u1-win',
          installedVersion: '0.5.3',
          buildNumber: 10,
        }),
      }),
    )

    // Reminders stop immediately & campaign completes
    const afterInstallRun = await runUpdateCampaignReminders(new Date(Date.now() + 600 * 60_000))
    expect(afterInstallRun.remindersSent).toBe(0)

    const finalCamp = await AppUpdateCampaign.findById(campRes.campaign._id).lean()
    expect(finalCamp?.status).toBe('completed') // all targeted devices (user1) updated to 0.5.3
    const u1Win = await AppDeviceInstallation.findOne({ deviceId: 'u1-win' }).lean()
    expect(u1Win?.installStatus).toBe('installed')
    expect(u1Win?.nextReminderDueAt).toBeNull()
  })

  it('enforces admin RBAC and pause/disable on /api/admin/releases/campaigns', async () => {
    await ensureDb()
    mockRequireAdmin.mockRejectedValueOnce(new Error('AdminUnauthorized'))
    const unauth = await getAdminCampaigns(new NextRequest('http://localhost/api/admin/releases/campaigns'))
    expect(unauth.status).toBe(401)

    mockRequireAdmin.mockResolvedValue({
      adminId: 'viewer-1',
      name: 'Viewer',
      role: 'viewer',
      email: 'v@lifeflow.app',
    })
    const forbidden = await postAdminCampaigns(
      new NextRequest('http://localhost/api/admin/releases/campaigns', {
        method: 'POST',
        body: JSON.stringify({ releaseId: new mongoose.Types.ObjectId().toString(), targetScope: 'all' }),
      }),
    )
    expect(forbidden.status).toBe(403)

    const { releases } = await publishAppRelease({
      platforms: ['android'],
      version: '0.5.3',
      buildNumber: 10,
      title: 'Android v0.5.3',
      releaseNotes: ['APK update'],
      downloadUrls: {
        android: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.3/LifeFlow-v0.5.3.apk',
      },
      adminId: 'admin-1',
      adminName: 'Admin',
    })

    mockRequireAdmin.mockResolvedValue({
      adminId: 'admin-1',
      name: 'Admin',
      role: 'admin',
      email: 'a@lifeflow.app',
    })
    const created = await postAdminCampaigns(
      new NextRequest('http://localhost/api/admin/releases/campaigns', {
        method: 'POST',
        body: JSON.stringify({ releaseId: String(releases[0]._id), targetScope: 'all' }),
      }),
    )
    expect(created.status).toBe(201)
    const camp = await AppUpdateCampaign.findOne({}).lean()
    await transitionUpdateCampaign({ campaignId: String(camp!._id), action: 'pause' })
    const paused = await AppUpdateCampaign.findById(camp!._id).lean()
    expect(paused?.status).toBe('paused')

    const disabledRes = await patchAdminCampaigns(
      new NextRequest('http://localhost/api/admin/releases/campaigns', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'disable', campaignId: String(camp!._id) }),
      }),
    )
    expect(disabledRes.status).toBe(200)
  })

  it('exposes secure Electron preload IPC for version, updates, and LAN test without Node APIs', () => {
    const preloadSrc = fs.readFileSync(path.join(ROOT, 'desktop/src/preload.ts'), 'utf8')
    expect(preloadSrc).toContain("contextBridge.exposeInMainWorld('lifeflowDesktop'")
    expect(preloadSrc).toContain('lifeflow:desktop:app-info')
    expect(preloadSrc).toContain('lifeflow:desktop:lan-test')
    expect(preloadSrc).not.toContain('child_process')

    const updateCenterSrc = fs.readFileSync(path.join(ROOT, 'components/updates/UpdateCenter.tsx'), 'utf8')
    expect(updateCenterSrc).toContain('Installed Version')
    expect(updateCenterSrc).toContain('Latest Available')
    expect(updateCenterSrc).toContain('Install and Restart')
  })
})
