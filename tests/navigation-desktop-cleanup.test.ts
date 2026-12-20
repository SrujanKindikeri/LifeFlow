import { describe, expect, it, vi, afterEach } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'
import { NextRequest } from 'next/server'

const mockRequireAuth = vi.fn()
vi.mock('@/lib/session', () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
}))

import { GET as getDesktopUpdates } from '@/app/api/desktop/updates/route'

const ROOT = process.cwd()

describe('LifeFlow — Navigation Performance, Desktop Version & Sidebar Cleanup', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('removes Desktop & Updates from Sidebar while preserving Profile Settings desktop controls', () => {
    const sidebarSrc = fs.readFileSync(
      path.join(ROOT, 'components/layout/Sidebar.tsx'),
      'utf8',
    )
    expect(sidebarSrc).not.toContain('Desktop & Updates')
    expect(sidebarSrc).not.toContain('/app/settings/desktop\'')
    expect(sidebarSrc).toContain('/app/notifications')
    expect(sidebarSrc).toContain('/app/profile')

    const profileSrc = fs.readFileSync(
      path.join(ROOT, 'components/profile/ProfileClient.tsx'),
      'utf8',
    )
    expect(profileSrc).toContain('Desktop App & Updates')
    expect(profileSrc).toContain('Check for Updates')
    expect(profileSrc).toContain('/app/settings/desktop')
  })

  it('never hardcodes 0.2.0 or 0.3.1 in desktop update route, status UI, or Electron main', async () => {
    const statusClientSrc = fs.readFileSync(
      path.join(ROOT, 'components/desktop/DesktopServiceStatusClient.tsx'),
      'utf8',
    )
    expect(statusClientSrc).not.toContain('0.2.0')
    expect(statusClientSrc).toContain('/api/app-updates/check')

    const mainSrc = fs.readFileSync(
      path.join(ROOT, 'desktop/src/main.ts'),
      'utf8',
    )
    expect(mainSrc).not.toContain("currentVersion: '0.3.1'")
    expect(mainSrc).not.toContain("currentVersion: '0.2.0'")

    const rootPkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
    ) as { version: string }
    const desktopPkg = JSON.parse(
      fs.readFileSync(path.join(ROOT, 'desktop/package.json'), 'utf8'),
    ) as { version: string }
    expect(desktopPkg.version).toBe(rootPkg.version)

    mockRequireAuth.mockResolvedValue({ userId: 'u1', lifeFlowId: 'LF-1' })
    vi.stubEnv('LIFEFLOW_DESKTOP_CONTROL_URL', '')
    vi.stubEnv('LIFEFLOW_DESKTOP_CONTROL_TOKEN', '')
    const resUnattached = await getDesktopUpdates(
      new NextRequest('http://localhost:3000/api/desktop/updates', {
        headers: { host: 'localhost:3000' },
      }),
    )
    expect(resUnattached.status).toBe(200)
    const bodyUnattached = (await resUnattached.json()) as {
      desktopManaged: boolean
      currentVersion: string | null
    }
    expect(bodyUnattached.desktopManaged).toBe(false)
    expect(bodyUnattached.currentVersion).toBeNull()

    vi.stubEnv('LIFEFLOW_DESKTOP_CONTROL_URL', 'http://127.0.0.1:45999')
    vi.stubEnv('LIFEFLOW_DESKTOP_CONTROL_TOKEN', 'secret-token')
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          status: 'available',
          isPackaged: true,
          currentVersion: '0.5.2',
          availableVersion: '0.5.3',
          downloadPercent: 0,
          error: null,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    )
    const resManaged = await getDesktopUpdates(
      new NextRequest('http://localhost:3000/api/desktop/updates', {
        headers: { host: 'localhost:3000' },
      }),
    )
    expect(resManaged.status).toBe(200)
    const bodyManaged = (await resManaged.json()) as {
      desktopManaged: boolean
      currentVersion: string
      availableVersion: string
    }
    expect(bodyManaged.desktopManaged).toBe(true)
    expect(bodyManaged.currentVersion).toBe('0.5.2')
    expect(bodyManaged.availableVersion).toBe('0.5.3')
    fetchSpy.mockRestore()
  })

  it('provides route-level loading skeleton, paginated notifications API, and duplicate-request prevention', () => {
    const loadingExists = fs.existsSync(
      path.join(ROOT, 'app/app/notifications/loading.tsx'),
    )
    expect(loadingExists).toBe(true)

    const notifRouteSrc = fs.readFileSync(
      path.join(ROOT, 'app/api/notifications/route.ts'),
      'utf8',
    )
    expect(notifRouteSrc).toContain('Promise.all')
    expect(notifRouteSrc).toContain('hasMore')
    expect(notifRouteSrc).toContain('skip(offset)')

    const notifClientSrc = fs.readFileSync(
      path.join(ROOT, 'components/notifications/NotificationsClient.tsx'),
      'utf8',
    )
    expect(notifClientSrc).toContain('inFlightInitialFetch')
    expect(notifClientSrc).toContain('invalidateNotificationsCache')
    expect(notifClientSrc).toContain('Load older notifications')
    expect(notifClientSrc).toContain('Retry')
  })
})
