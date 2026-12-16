import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { NextRequest } from 'next/server'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { clearDb, startDb, stopDb } from './helpers/db'
import { createUser } from './helpers/factories'
import { loadOrCreateDesktopMasterKey } from '../desktop/src/crypto'
import { DesktopFocusMonitor } from '../desktop/src/focusMonitor'
import { DesktopSqliteStore } from '../desktop/src/sqliteStore'
import { invalidateSettingsCache, getAppSettings, isDesktopIntelligenceEnabled } from '@/lib/settings'
import { runDesktopIntelligenceDailyReports } from '@/lib/desktopIntelligenceReport'
import AcademicProfile from '@/models/AcademicProfile'
import AuditLog from '@/models/AuditLog'
import AdminUser from '@/models/AdminUser'
import AppSetting, { DEFAULT_SETTINGS } from '@/models/AppSetting'
import DesktopFocusSummary from '@/models/DesktopFocusSummary'
import DesktopRemoteCommand from '@/models/DesktopRemoteCommand'

let activeUserAuth = {
  userId: '',
  lifeFlowId: '',
  name: '',
  email: '',
  isLoggedIn: true,
}

let activeAdminAuth: {
  adminId: string
  email: string
  name: string
  role: 'super_admin' | 'admin' | 'moderator'
} | null = null

vi.mock('@/lib/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/session')>()
  return {
    ...actual,
    requireAuth: vi.fn(async () => ({ ...activeUserAuth })),
  }
})

vi.mock('@/lib/admin-auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/admin-auth')>()
  return {
    ...actual,
    requireAdmin: vi.fn(async () => {
      if (!activeAdminAuth) {
        throw new Error('AdminUnauthorized')
      }
      return activeAdminAuth
    }),
  }
})

vi.mock('next/navigation', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/navigation')>()
  return {
    ...actual,
    notFound: vi.fn(() => {
      throw new Error('NEXT_NOT_FOUND')
    }),
    redirect: vi.fn((url: string) => {
      throw new Error(`NEXT_REDIRECT:${url}`)
    }),
  }
})

import { GET as adminSettingsGet, PATCH as adminSettingsPatch } from '@/app/api/admin/settings/route'
import DesktopIntelligencePage from '@/app/app/settings/desktop-intelligence/page'
import { GET as intelligenceGet } from '@/app/api/desktop/intelligence/route'
import { POST as registerPost } from '@/app/api/desktop/intelligence/register/route'
import { POST as heartbeatPost } from '@/app/api/desktop/intelligence/agent/heartbeat/route'
import { POST as commandAckPost } from '@/app/api/desktop/intelligence/agent/command-ack/route'
import { POST as commandsPost } from '@/app/api/desktop/intelligence/commands/route'
import { PATCH as reportConfigPatch, POST as reportConfigPost } from '@/app/api/desktop/intelligence/report-config/route'
import { GET as focusGet, POST as focusPost, PATCH as focusPatch } from '@/app/api/focus/desktop/route'

describe('Admin Global Control for Desktop Intelligence', () => {
  let tmpDir: string
  let store: DesktopSqliteStore

  beforeAll(async () => {
    await startDb()
  })

  afterAll(async () => {
    await stopDb()
  })

  afterEach(async () => {
    if (store && !store.isClosed()) store.close()
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
    activeAdminAuth = null
    invalidateSettingsCache()
    await clearDb()
  })

  async function seedSettingsAndUsers() {
    for (const s of DEFAULT_SETTINGS) {
      await AppSetting.updateOne({ key: s.key }, { $setOnInsert: s }, { upsert: true })
    }
    invalidateSettingsCache()

    const admin = await AdminUser.create({
      email: 'superadmin@lifeflow.test',
      name: 'Super Admin',
      role: 'super_admin',
      isActive: true,
      passwordHash: 'hashed',
    })

    const user1 = await createUser({ email: 'u1@example.com', name: 'User One', verified: true })
    const user2 = await createUser({ email: 'u2@example.com', name: 'User Two', verified: true })

    activeUserAuth = {
      userId: user1._id.toString(),
      lifeFlowId: user1.publicId,
      name: user1.name,
      email: user1.email,
      isLoggedIn: true,
    }

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeflow-admin-di-'))
    const key = loadOrCreateDesktopMasterKey(tmpDir)
    store = new DesktopSqliteStore(path.join(tmpDir, 'test.db'), key)

    return { admin, user1, user2 }
  }

  it('rejects unauthorized and non-super_admin attempts to change global settings', async () => {
    await seedSettingsAndUsers()

    // Unauthenticated
    activeAdminAuth = null
    const resUnauth = await adminSettingsPatch(
      new NextRequest('http://localhost/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ key: 'desktop_intelligence_enabled', value: 'false' }),
      }),
    )
    expect(resUnauth.status).toBe(401)

    // Non-super_admin
    activeAdminAuth = {
      adminId: 'mod-1',
      email: 'mod@lifeflow.test',
      name: 'Mod',
      role: 'moderator',
    }
    const resForbidden = await adminSettingsPatch(
      new NextRequest('http://localhost/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ key: 'desktop_intelligence_enabled', value: 'false' }),
      }),
    )
    expect(resForbidden.status).toBe(403)
  })

  it('enforces OFF across APIs, heartbeat, background workers, and DesktopFocusMonitor while preserving history & user consent', async () => {
    const { admin, user1, user2 } = await seedSettingsAndUsers()
    activeAdminAuth = {
      adminId: admin._id.toString(),
      email: admin.email,
      name: admin.name,
      role: 'super_admin',
    }

    // 1. Admin GET confirms desktop_intelligence_enabled defaults to true
    const getAdminRes = await adminSettingsGet()
    expect(getAdminRes.status).toBe(200)
    const adminJson = await getAdminRes.json()
    const diSetting = adminJson.settings.find((s: { key: string }) => s.key === 'desktop_intelligence_enabled')
    expect(diSetting).toBeDefined()
    expect(diSetting.value).toBe('true')

    // 2. User1 enables monitoring; User2 explicitly has monitoring disabled
    const patchU1 = await focusPatch(
      new NextRequest('http://localhost/api/focus/desktop', {
        method: 'PATCH',
        body: JSON.stringify({ desktopFocusEnabled: true }),
      }),
    )
    expect(patchU1.status).toBe(200)

    await AcademicProfile.create({
      userId: user2._id,
      lifeFlowId: user2.publicId,
      desktopFocusEnabled: false,
    })

    // Register User1's desktop device
    const regRes = await registerPost(
      new NextRequest('http://localhost/api/desktop/intelligence/register', {
        method: 'POST',
        body: JSON.stringify({
          deviceId: 'win-device-001',
          deviceName: 'DESKTOP-TEST',
          platform: 'win32',
          agentVersion: '0.3.0',
        }),
      }),
    )
    expect(regRes.status).toBe(200)
    const regJson = await regRes.json()
    const deviceToken = regJson.deviceToken as string
    expect(deviceToken).toBeTruthy()

    // Ingest historical analytics for User1
    const ingestRes = await focusPost(
      new NextRequest('http://localhost/api/focus/desktop', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-12-16',
          totalActiveSeconds: 1800,
          productiveSeconds: 600,
          studySeconds: 1200,
          websiteStudySeconds: 300,
          distractedSeconds: 0,
          idleSeconds: 120,
          completedFocusSessions: 2,
          totalInterruptions: 0,
          websiteTrackingEnabled: false,
          appBreakdown: [{ appName: 'code', category: 'study', seconds: 1200 }],
        }),
      }),
    )
    expect(ingestRes.status).toBe(200)

    // Queue a pending monitoring-only command AND a Dynamic Island command while enabled
    const monCmdRes = await commandsPost(
      new NextRequest('http://localhost/api/desktop/intelligence/commands', {
        method: 'POST',
        body: JSON.stringify({
          deviceId: 'win-device-001',
          commandType: 'resume_monitoring',
          params: {},
        }),
      }),
    )
    expect(monCmdRes.status).toBe(201)
    const monCmdJson = await monCmdRes.json()
    const queuedMonitoringCmdId = monCmdJson.command.commandId as string

    const islandCmdRes = await commandsPost(
      new NextRequest('http://localhost/api/desktop/intelligence/commands', {
        method: 'POST',
        body: JSON.stringify({
          deviceId: 'win-device-001',
          commandType: 'expand_island',
          params: {},
        }),
      }),
    )
    expect(islandCmdRes.status).toBe(201)
    const islandCmdJson = await islandCmdRes.json()
    const queuedIslandCmdId = islandCmdJson.command.commandId as string

    // 3. Admin turns Desktop Intelligence OFF
    const disableRes = await adminSettingsPatch(
      new NextRequest('http://localhost/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ key: 'desktop_intelligence_enabled', value: 'false' }),
      }),
    )
    expect(disableRes.status).toBe(200)
    const disableJson = await disableRes.json()
    expect(disableJson.setting.value).toBe('false')
    expect(disableJson.setting.lastChangedByName).toBe('Super Admin')

    // Verify audit log recorded the change
    const audit = await AuditLog.findOne({ 'target.id': 'desktop_intelligence_enabled' }).lean()
    expect(audit).toBeTruthy()
    expect(audit?.action).toBe('setting_updated')
    expect(audit?.metadata?.oldValue).toBe('true')
    expect(audit?.metadata?.newValue).toBe('false')

    // Verify monitoring-only command was expired, while Dynamic Island command stays pending
    const expiredCmd = await DesktopRemoteCommand.findOne({ commandId: queuedMonitoringCmdId }).lean()
    expect(expiredCmd?.status).toBe('expired')
    const activeIslandCmd = await DesktopRemoteCommand.findOne({ commandId: queuedIslandCmdId }).lean()
    expect(activeIslandCmd?.status).toBe('pending')

    // 4. Connected desktop agent heartbeat receives disabled monitoring flag, while still dispatching Island commands
    const hbRes = await heartbeatPost(
      new NextRequest('http://localhost/api/desktop/intelligence/agent/heartbeat', {
        method: 'POST',
        headers: {
          'X-LifeFlow-Device-Id': 'win-device-001',
          'X-LifeFlow-Device-Token': deviceToken,
        },
        body: JSON.stringify({
          agentVersion: '0.3.0',
          monitoringState: { desktopFocusEnabled: true, currentApp: 'code' },
        }),
      }),
    )
    expect(hbRes.status).toBe(200)
    const hbJson = await hbRes.json()
    expect(hbJson.desktopIntelligenceEnabled).toBe(false)
    expect(hbJson.dynamicIslandEnabled).toBe(true)
    expect(hbJson.disabledByAdmin).toBe(true)
    expect(hbJson.commands.map((c: { commandType: string }) => c.commandType)).toContain('expand_island')

    // DesktopFocusMonitor stops sampling & refuses syncToServer when adminDisabled
    const monitor = new DesktopFocusMonitor({
      userDataDir: tmpDir,
      store,
      getRemoteOrigin: () => 'http://127.0.0.1:1',
      isMainWindowActive: () => false,
    })
    monitor.saveSettings({ desktopFocusEnabled: true })
    monitor.setAdminDisabled(true)
    expect(monitor.isAdminDisabled()).toBe(true)
    expect(monitor.getDailyState().lastSampleApp).toBeNull()
    monitor.stop()

    // 5. Monitoring-only endpoints reject with 403, while Dynamic Island & Focus timer commands continue working
    const allowedRegister = await registerPost(
      new NextRequest('http://localhost/api/desktop/intelligence/register', {
        method: 'POST',
        body: JSON.stringify({
          deviceId: 'win-device-002',
          deviceName: 'DESKTOP-2',
          platform: 'win32',
          agentVersion: '0.3.0',
        }),
      }),
    )
    expect(allowedRegister.status).toBe(200)

    const blockedIngest = await focusPost(
      new NextRequest('http://localhost/api/focus/desktop', {
        method: 'POST',
        body: JSON.stringify({
          date: '2026-12-16',
          totalActiveSeconds: 100,
          productiveSeconds: 0,
          studySeconds: 100,
          distractedSeconds: 0,
          idleSeconds: 0,
        }),
      }),
    )
    expect(blockedIngest.status).toBe(403)

    const blockedPrefPatch = await focusPatch(
      new NextRequest('http://localhost/api/focus/desktop', {
        method: 'PATCH',
        body: JSON.stringify({ desktopFocusEnabled: true }),
      }),
    )
    expect(blockedPrefPatch.status).toBe(403)

    const blockedMonCmd = await commandsPost(
      new NextRequest('http://localhost/api/desktop/intelligence/commands', {
        method: 'POST',
        body: JSON.stringify({ deviceId: 'win-device-001', commandType: 'resume_monitoring', params: {} }),
      }),
    )
    expect(blockedMonCmd.status).toBe(403)

    const allowedIslandCmd = await commandsPost(
      new NextRequest('http://localhost/api/desktop/intelligence/commands', {
        method: 'POST',
        body: JSON.stringify({ deviceId: 'win-device-001', commandType: 'show_island', params: {} }),
      }),
    )
    expect(allowedIslandCmd.status).toBe(201)

    const allowedAck = await commandAckPost(
      new NextRequest('http://localhost/api/desktop/intelligence/agent/command-ack', {
        method: 'POST',
        headers: {
          'X-LifeFlow-Device-Id': 'win-device-001',
          'X-LifeFlow-Device-Token': deviceToken,
        },
        body: JSON.stringify({ commandId: queuedIslandCmdId, status: 'completed' }),
      }),
    )
    expect(allowedAck.status).toBe(200)

    const blockedReportPatch = await reportConfigPatch(
      new NextRequest('http://localhost/api/desktop/intelligence/report-config', {
        method: 'PATCH',
        body: JSON.stringify({ enabled: true }),
      }),
    )
    expect(blockedReportPatch.status).toBe(403)

    const blockedReportPost = await reportConfigPost()
    expect(blockedReportPost.status).toBe(403)

    // 6. Background daily report worker skips processing
    const workerRes = await runDesktopIntelligenceDailyReports(new Date())
    expect(workerRes.skippedReason).toBe('disabled_by_admin')
    expect(workerRes.sent).toBe(0)

    // 7. Direct page URL and /api/desktop/intelligence return 404/notFound when disabled
    await expect(DesktopIntelligencePage()).rejects.toThrow('NEXT_NOT_FOUND')

    const diGetRes = await intelligenceGet()
    expect(diGetRes.status).toBe(404)
    const diGetJson = await diGetRes.json()
    expect(diGetJson.code).toBe('FEATURE_DISABLED')

    const focusGetRes = await focusGet(new NextRequest('http://localhost/api/focus/desktop?days=30'))
    expect(focusGetRes.status).toBe(200)
    const focusGetJson = await focusGetRes.json()
    expect(focusGetJson.globalEnabled).toBe(false)
    expect(focusGetJson.summaries).toHaveLength(1)
    expect(focusGetJson.summaries[0].studySeconds).toBe(1200)
    expect(focusGetJson.preferences.desktopFocusEnabled).toBe(true)

    const persistedSummary = await DesktopFocusSummary.findOne({ userId: user1._id }).lean()
    expect(persistedSummary?.studySeconds).toBe(1200)

    // 8. Admin turns Desktop Intelligence ON again; User2's consent remains false
    const enableRes = await adminSettingsPatch(
      new NextRequest('http://localhost/api/admin/settings', {
        method: 'PATCH',
        body: JSON.stringify({ key: 'desktop_intelligence_enabled', value: 'true' }),
      }),
    )
    expect(enableRes.status).toBe(200)

    // Concurrent cache reads settle cleanly to true
    const [r1, r2, r3] = await Promise.all([
      isDesktopIntelligenceEnabled(),
      isDesktopIntelligenceEnabled(),
      getAppSettings(),
    ])
    expect(r1).toBe(true)
    expect(r2).toBe(true)
    expect(r3.desktop_intelligence_enabled).toBe(true)

    // User2 who previously disabled monitoring is NOT auto-enabled
    const user2Profile = await AcademicProfile.findOne({ userId: user2._id }).lean()
    expect(user2Profile?.desktopFocusEnabled).toBe(false)
  })
})
