import { afterAll, afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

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
import { POST as postAppUpdatesCheck } from '@/app/api/app-updates/check/route'
import { POST as postAppUpdatesAction } from '@/app/api/app-updates/action/route'
import {
  GET as getAdminReleases,
  PATCH as patchAdminReleases,
  POST as postAdminReleases,
} from '@/app/api/admin/releases/route'
import { MongoMemoryServer } from 'mongodb-memory-server'
import mongoose from 'mongoose'
import { connectDB, closeDB } from '@/lib/db'
import AppRelease from '@/models/AppRelease'
import AppDeviceInstallation from '@/models/AppDeviceInstallation'
import Notification from '@/models/Notification'
import {
  checkDeviceUpdate,
  getAdminReleasesDashboard,
  publishAppRelease,
  recordDeviceUpdateAction,
  rollbackAppRelease,
  validateReleaseDownloadUrl,
} from '@/lib/releases/updateService'

describe('LifeFlow — Centralized Desktop & Android Update Notification System', () => {
  let mongod: MongoMemoryServer | null = null

  afterEach(async () => {
    vi.unstubAllEnvs()
    if (mongoose.connection.readyState === 1) {
      await Promise.all([
        AppRelease.deleteMany({}),
        AppDeviceInstallation.deleteMany({}),
        Notification.deleteMany({}),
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
    vi.stubEnv('MONGODB_DB_NAME', 'lifeflow_app_updates_test')
    vi.stubEnv('SESSION_SECRET', 'test-session-secret-that-is-at-least-32-chars')
    await connectDB()
  }

  it('rejects mismatched platform installer/APK URLs', () => {
    expect(() =>
      validateReleaseDownloadUrl('https://example.com/LifeFlow.apk', 'windows'),
    ).toThrow(/Windows release cannot point to an Android/)
    expect(() =>
      validateReleaseDownloadUrl('https://example.com/LifeFlow-Setup.exe', 'android'),
    ).toThrow(/Android release cannot point to a Windows/)
  })

  it('detects platform-isolated updates, handles Remind Me Later, new releases, multi-device, and live adoption stats', async () => {
    await ensureDb()
    const userId = new mongoose.Types.ObjectId().toString()

    // Register 2 Windows devices & 2 Android devices before release
    await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD1',
      platform: 'windows',
      deviceId: 'win-dev-1',
      installedVersion: '0.4.0',
      buildNumber: 4,
    })
    await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD1',
      platform: 'windows',
      deviceId: 'win-dev-2',
      installedVersion: '0.4.0',
      buildNumber: 4,
    })
    await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD1',
      platform: 'android',
      deviceId: 'and-dev-1',
      installedVersion: '0.4.0',
      buildNumber: 6,
    })

    // Publish Windows 0.5.0 and Android 0.5.0
    const { releases } = await publishAppRelease({
      platforms: ['windows', 'android'],
      version: '0.5.0',
      buildNumber: 7,
      title: 'LifeFlow v0.5.0',
      releaseNotes: ['Continuous AI conversations', 'Better chat history'],
      downloadUrls: {
        windows: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.0/LifeFlow-Setup.exe',
        android: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.0/LifeFlow-v0.5.0-release.apk',
      },
      adminId: 'admin-1',
      adminName: 'Release Admin',
    })
    expect(releases).toHaveLength(2)

    // 1. Windows 0.4.0 detects Windows 0.5.0 (.exe only)
    const winCheck1 = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD1',
      platform: 'windows',
      deviceId: 'win-dev-1',
      installedVersion: '0.4.0',
      buildNumber: 4,
    })
    expect(winCheck1.updateAvailable).toBe(true)
    expect(winCheck1.shouldShowPopup).toBe(true)
    expect(winCheck1.latestRelease?.downloadUrl).toContain('LifeFlow-Setup.exe')
    expect(winCheck1.latestRelease?.downloadUrl).not.toContain('.apk')

    // 2. Android 0.4.0 detects Android 0.5.0 (.apk only)
    const andCheck1 = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD1',
      platform: 'android',
      deviceId: 'and-dev-1',
      installedVersion: '0.4.0',
      buildNumber: 6,
    })
    expect(andCheck1.updateAvailable).toBe(true)
    expect(andCheck1.shouldShowPopup).toBe(true)
    expect(andCheck1.latestRelease?.downloadUrl).toContain('.apk')
    expect(andCheck1.latestRelease?.downloadUrl).not.toContain('.exe')

    // 3. In-app Notification records were created for offline/missed discovery
    const notifs = await Notification.find({
      userId: new mongoose.Types.ObjectId(userId),
      category: 'app_update',
    }).lean()
    expect(notifs).toHaveLength(2)

    // 4. Remind Me Later on win-dev-1 suppresses popup on win-dev-1 only
    await recordDeviceUpdateAction({
      userId,
      platform: 'windows',
      deviceId: 'win-dev-1',
      action: 'dismiss',
      version: '0.5.0',
    })
    const winCheckDismissed = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD1',
      platform: 'windows',
      deviceId: 'win-dev-1',
      installedVersion: '0.4.0',
      buildNumber: 4,
    })
    expect(winCheckDismissed.updateAvailable).toBe(true)
    expect(winCheckDismissed.shouldShowPopup).toBe(false)

    // Manual check still opens popup
    const winCheckManual = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD1',
      platform: 'windows',
      deviceId: 'win-dev-1',
      installedVersion: '0.4.0',
      buildNumber: 4,
      manual: true,
    })
    expect(winCheckManual.shouldShowPopup).toBe(true)

    // win-dev-2 (same account) still sees popup independently
    const winDev2Check = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD1',
      platform: 'windows',
      deviceId: 'win-dev-2',
      installedVersion: '0.4.0',
      buildNumber: 4,
    })
    expect(winDev2Check.shouldShowPopup).toBe(true)

    // 5. Simulate win-dev-2 downloading and upgrading to 0.5.0
    await recordDeviceUpdateAction({
      userId,
      platform: 'windows',
      deviceId: 'win-dev-2',
      action: 'download_started',
      version: '0.5.0',
    })
    const winDev2Upgraded = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD1',
      platform: 'windows',
      deviceId: 'win-dev-2',
      installedVersion: '0.5.0',
      buildNumber: 5,
    })
    expect(winDev2Upgraded.updateAvailable).toBe(false)

    // 6. Publishing a genuinely newer release (0.5.1) shows popup again even on win-dev-1
    await publishAppRelease({
      platforms: ['windows'],
      version: '0.5.1',
      buildNumber: 8,
      title: 'LifeFlow v0.5.1 Hotfix',
      releaseNotes: ['Security & stability fix'],
      downloadUrls: {
        windows: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.1/LifeFlow-Setup.exe',
      },
      mandatory: true,
      mandatoryReason: 'Important security fix.',
      adminId: 'admin-1',
      adminName: 'Release Admin',
    })
    const winNewerCheck = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD1',
      platform: 'windows',
      deviceId: 'win-dev-1',
      installedVersion: '0.4.0',
      buildNumber: 4,
    })
    expect(winNewerCheck.shouldShowPopup).toBe(true)
    expect(winNewerCheck.mandatory).toBe(true)

    // 7. Live Admin adoption dashboard reflects real counts
    const dashboard = await getAdminReleasesDashboard()
    expect(dashboard.stats.totalInstallations).toBe(3)
    expect(dashboard.stats.downloadsCount).toBe(1)
    expect(dashboard.stats.completedUpdatesCount).toBe(1)
    expect(dashboard.stats.updateCompletionRate).toBe(100)
    expect(dashboard.adoptionTable).toEqual(
      expect.arrayContaining([
        { platform: 'windows', version: '0.5.0', installedDevices: 1 },
        { platform: 'windows', version: '0.4.0', installedDevices: 1 },
        { platform: 'android', version: '0.4.0', installedDevices: 1 },
      ]),
    )

    // 8. Rollback deactivates release
    const win051 = dashboard.releases.find((r) => r.platform === 'windows' && r.version === '0.5.1')
    expect(win051).toBeTruthy()
    const rb = await rollbackAppRelease({ releaseId: win051!._id })
    expect(rb.rolledBack).toBe(true)
  })

  it('rejects insecure HTTP Android APK URLs, selects highest semver over releaseDate, and enforces minimumSupportedVersion', async () => {
    await ensureDb()
    const userId = new mongoose.Types.ObjectId().toString()

    expect(() =>
      validateReleaseDownloadUrl('http://example.com/LifeFlow-v0.5.2.apk', 'android'),
    ).toThrow(/Android release download URL must use HTTPS/)

    // Publish 0.5.2 first, then re-publish 0.5.1 later: 0.5.2 must still be selected
    await publishAppRelease({
      platforms: ['android'],
      version: '0.5.2',
      buildNumber: 9,
      title: 'LifeFlow v0.5.2',
      releaseNotes: ['Native APK updater'],
      downloadUrls: {
        android: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.2/LifeFlow-v0.5.2.apk',
      },
      minimumSupportedVersion: '0.5.0',
      adminId: 'admin-1',
      adminName: 'Release Admin',
    })
    await publishAppRelease({
      platforms: ['android'],
      version: '0.5.1',
      buildNumber: 8,
      title: 'LifeFlow v0.5.1',
      releaseNotes: ['Older patch'],
      downloadUrls: {
        android: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.1/LifeFlow-v0.5.1.apk',
      },
      adminId: 'admin-1',
      adminName: 'Release Admin',
    })

    const belowMin = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD2',
      platform: 'android',
      deviceId: 'and-old-1',
      installedVersion: '0.4.9',
      buildNumber: 6,
    })
    expect(belowMin.updateAvailable).toBe(true)
    expect(belowMin.latestRelease?.version).toBe('0.5.2')
    expect(belowMin.mandatory).toBe(true)

    const onLatest = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UPD2',
      platform: 'android',
      deviceId: 'and-new-1',
      installedVersion: '0.5.2',
      buildNumber: 9,
    })
    expect(onLatest.updateAvailable).toBe(false)
    expect(onLatest.shouldShowPopup).toBe(false)
  })

  it('enforces auth (401), validation (400), and admin-only access (403) on /api/app-updates/check and /api/admin/releases', async () => {
    await ensureDb()

    mockRequireAuth.mockRejectedValueOnce(new Error('Unauthorized'))
    const unauthCheck = await postAppUpdatesCheck(
      new NextRequest('http://localhost/api/app-updates/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: 'windows',
          installedVersion: '0.5.1',
          deviceId: 'win-1',
        }),
      }),
    )
    expect(unauthCheck.status).toBe(401)

    mockRequireAuth.mockResolvedValueOnce({
      userId: new mongoose.Types.ObjectId().toString(),
      lifeFlowId: 'LF-TEST1',
      name: 'Tester',
      email: 't@lifeflow.test',
    })
    const badVerCheck = await postAppUpdatesCheck(
      new NextRequest('http://localhost/api/app-updates/check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          platform: 'windows',
          installedVersion: 'not-a-semver',
          deviceId: 'win-1',
        }),
      }),
    )
    expect(badVerCheck.status).toBe(400)

    mockRequireAdmin.mockRejectedValueOnce(new Error('AdminUnauthorized'))
    const unauthAdminGet = await getAdminReleases()
    expect(unauthAdminGet.status).toBe(401)

    // Non-admin role (e.g. support) cannot publish releases -> 403
    mockRequireAdmin.mockResolvedValueOnce({
      adminId: 'staff-1',
      name: 'Support Staff',
      role: 'support',
    })
    const forbiddenAdminPost = await postAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ target: 'windows', version: '0.5.2' }),
      }),
    )
    expect(forbiddenAdminPost.status).toBe(403)
  })

  it('supports universal direct upgrades (0.4.0, 0.5.0, 0.5.1 -> 0.5.2) without intermediate hops or downgrades', async () => {
    await ensureDb()
    const userId = new mongoose.Types.ObjectId().toString()

    await publishAppRelease({
      platforms: ['windows', 'android'],
      version: '0.5.2',
      buildNumber: 9,
      title: 'LifeFlow v0.5.2',
      releaseNotes: ['Universal upgrade support'],
      downloadUrls: {
        windows: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.2/LifeFlow-Setup-v0.5.2.exe',
        android: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.2/LifeFlow-v0.5.2.apk',
      },
      minimumSupportedVersion: '0.5.0',
      adminId: 'admin-1',
      adminName: 'Release Admin',
    })

    for (const platform of ['windows', 'android'] as const) {
      for (const oldVer of ['0.4.0', '0.5.0', '0.5.1']) {
        const res = await checkDeviceUpdate({
          userId,
          lifeFlowId: 'LF-UNIV',
          platform,
          deviceId: `${platform}-${oldVer}`,
          installedVersion: oldVer,
          buildNumber: 5,
        })
        expect(res.updateAvailable).toBe(true)
        expect(res.shouldShowPopup).toBe(true)
        expect(res.latestRelease?.version).toBe('0.5.2')
        expect(res.mandatory).toBe(oldVer === '0.4.0')
      }

      // Already on 0.5.2 -> no update
      const onLatest = await checkDeviceUpdate({
        userId,
        lifeFlowId: 'LF-UNIV',
        platform,
        deviceId: `${platform}-0.5.2`,
        installedVersion: '0.5.2',
        buildNumber: 9,
      })
      expect(onLatest.updateAvailable).toBe(false)
      expect(onLatest.shouldShowPopup).toBe(false)

      // Newer installed version (0.6.0) -> never downgrade
      const onNewer = await checkDeviceUpdate({
        userId,
        lifeFlowId: 'LF-UNIV',
        platform,
        deviceId: `${platform}-0.6.0`,
        installedVersion: '0.6.0',
        buildNumber: 12,
      })
      expect(onNewer.updateAvailable).toBe(false)
      expect(onNewer.shouldShowPopup).toBe(false)
    }

    // Direct jump 0.4.0 -> 0.5.2 records lastUpdatedFromVersion cleanly
    const upgraded = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-UNIV',
      platform: 'android',
      deviceId: 'android-0.4.0',
      installedVersion: '0.5.2',
      buildNumber: 9,
    })
    expect(upgraded.updateAvailable).toBe(false)
    const inst = await AppDeviceInstallation.findOne({
      userId: new mongoose.Types.ObjectId(userId),
      platform: 'android',
      deviceId: 'android-0.4.0',
    }).lean()
    expect(inst?.lastUpdatedFromVersion).toBe('0.4.0')
    expect(inst?.installedVersion).toBe('0.5.2')
  })

  it('supports drafts, editing, unpublish/disable lifecycle, artifact verification, older-version guards, and genuine telemetry', async () => {
    await ensureDb()
    const userId = new mongoose.Types.ObjectId().toString()
    mockRequireAdmin.mockResolvedValue({
      adminId: 'admin-rel-1',
      name: 'Release Admin',
      role: 'admin',
      email: 'admin@lifeflow.app',
    })
    mockRequireAuth.mockResolvedValue({
      userId,
      lifeFlowId: 'LF-CEN1',
    })

    // 1. Create Android 0.5.3 draft (must NOT be served to clients yet)
    const draftRes = await postAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'POST',
        body: JSON.stringify({
          target: 'android',
          version: '0.5.3',
          buildNumber: 10,
          title: 'LifeFlow v0.5.3 Draft',
          releaseNotes: ['Initial draft note'],
          androidUrl: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.3/LifeFlow-v0.5.3.apk',
          minimumSupportedVersion: '0.4.0',
          applicationId: 'com.lifeflow.app',
          status: 'draft',
          preventDuplicates: true,
        }),
      }),
    )
    expect(draftRes.status).toBe(201)

    const checkBeforePublish = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-CEN1',
      platform: 'android',
      deviceId: 'and-cen-1',
      installedVersion: '0.5.1',
      buildNumber: 8,
    })
    expect(checkBeforePublish.updateAvailable).toBe(false)

    // 2. Duplicate creation on same (platform, version) is rejected
    const dupRes = await postAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'POST',
        body: JSON.stringify({
          target: 'android',
          version: '0.5.3',
          buildNumber: 10,
          androidUrl: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.3/LifeFlow-v0.5.3.apk',
          status: 'draft',
          preventDuplicates: true,
        }),
      }),
    )
    expect(dupRes.status).toBe(400)

    // 3. Edit the draft notes & mandatory flag
    const draftDoc = await AppRelease.findOne({ platform: 'android', version: '0.5.3' }).lean()
    expect(draftDoc?.status).toBe('draft')

    const editRes = await patchAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'edit',
          releaseId: String(draftDoc!._id),
          releaseNotes: ['Edited bullet 1', 'Edited bullet 2'],
          mandatory: true,
          mandatoryReason: 'Critical sync update',
        }),
      }),
    )
    expect(editRes.status).toBe(200)

    // 4. Artifact verification blocks publishing when URL returns 404
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, { status: 404 }),
    )
    const blockedPub = await patchAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'publish',
          releaseId: String(draftDoc!._id),
          verifyArtifact: true,
        }),
      }),
    )
    expect(blockedPub.status).toBe(400)
    const stillDraft = await AppRelease.findById(draftDoc!._id).lean()
    expect(stillDraft?.status).toBe('draft')
    fetchSpy.mockRestore()

    // 5. Artifact verification succeeds when binary asset is reachable
    const okSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(null, {
        status: 200,
        headers: {
          'content-type': 'application/vnd.android.package-archive',
          'content-length': '24500000',
        },
      }),
    )
    const okPub = await patchAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'publish',
          releaseId: String(draftDoc!._id),
          verifyArtifact: true,
        }),
      }),
    )
    expect(okPub.status).toBe(200)
    okSpy.mockRestore()

    // 6. Publishing an older version (0.5.0) as latest is blocked
    const olderRes = await postAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'POST',
        body: JSON.stringify({
          target: 'android',
          version: '0.5.0',
          buildNumber: 7,
          androidUrl: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.0/LifeFlow-v0.5.0.apk',
          status: 'published',
        }),
      }),
    )
    expect(olderRes.status).toBe(400)

    // 7. Invalid minSupported > version and invalid applicationId are rejected
    const badMinRes = await postAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'POST',
        body: JSON.stringify({
          target: 'windows',
          version: '0.5.3',
          buildNumber: 10,
          windowsUrl: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.3/LifeFlow-Setup.exe',
          minimumSupportedVersion: '0.6.0',
        }),
      }),
    )
    expect(badMinRes.status).toBe(400)

    const badAppIdRes = await postAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'POST',
        body: JSON.stringify({
          target: 'android',
          version: '0.5.4',
          buildNumber: 11,
          androidUrl: 'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.4/LifeFlow-v0.5.4.apk',
          applicationId: 'com.evil.spoof',
        }),
      }),
    )
    expect(badAppIdRes.status).toBe(400)

    // 8. Client telemetry records download_succeeded and download_failed cleanly
    const dlOk = await postAppUpdatesAction(
      new NextRequest('http://localhost/api/app-updates/action', {
        method: 'POST',
        body: JSON.stringify({
          platform: 'android',
          deviceId: 'and-cen-1',
          action: 'download_succeeded',
          version: '0.5.3',
        }),
      }),
    )
    expect(dlOk.status).toBe(200)

    const dlFail = await postAppUpdatesAction(
      new NextRequest('http://localhost/api/app-updates/action', {
        method: 'POST',
        body: JSON.stringify({
          platform: 'android',
          deviceId: 'and-cen-1',
          action: 'download_failed',
          version: '0.5.3',
          error: 'Checksum mismatch',
        }),
      }),
    )
    expect(dlFail.status).toBe(200)

    const dash = await getAdminReleasesDashboard()
    expect(dash.platforms.android.latestPublishedVersion).toBe('0.5.3')
    expect(dash.platforms.android.activeRelease?.releaseNotes).toEqual([
      'Edited bullet 1',
      'Edited bullet 2',
    ])
    expect(dash.platforms.android.metrics.onOlderCount).toBe(1)
    expect(dash.platforms.android.metrics.downloadSucceededCount).toBe(1)
    expect(dash.platforms.android.metrics.downloadFailedCount).toBe(1)
    expect(dash.stats.downloadSucceededCount).toBe(1)
    expect(dash.stats.downloadFailedCount).toBe(1)

    // 9. Disable & Unpublish lifecycle
    const disableRes = await patchAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'PATCH',
        body: JSON.stringify({
          action: 'disable',
          releaseId: String(draftDoc!._id),
        }),
      }),
    )
    expect(disableRes.status).toBe(200)
    const afterDisable = await checkDeviceUpdate({
      userId,
      lifeFlowId: 'LF-CEN1',
      platform: 'android',
      deviceId: 'and-cen-1',
      installedVersion: '0.5.1',
      buildNumber: 8,
    })
    expect(afterDisable.updateAvailable).toBe(false)

    // 10. Non-admin role cannot PATCH releases
    mockRequireAdmin.mockResolvedValueOnce({
      adminId: 'viewer-1',
      name: 'Viewer',
      role: 'viewer',
      email: 'viewer@lifeflow.app',
    })
    const viewerPatch = await patchAdminReleases(
      new NextRequest('http://localhost/api/admin/releases', {
        method: 'PATCH',
        body: JSON.stringify({ action: 'unpublish', releaseId: String(draftDoc!._id) }),
      }),
    )
    expect(viewerPatch.status).toBe(403)
  })
})
