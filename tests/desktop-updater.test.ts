import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect } from 'vitest'
import { DesktopLocalBridge } from '@/desktop/src/localBridge'
import { DesktopSqliteStore } from '@/desktop/src/sqliteStore'
import { DesktopSyncWorker } from '@/desktop/src/syncWorker'

describe('Windows Desktop Auto-Updater & Release Feed', () => {
  it('configures electron-builder.yml for GitHub Releases and preserves AppData on upgrade/uninstall', () => {
    const yml = fs.readFileSync(path.join(process.cwd(), 'electron-builder.yml'), 'utf8')
    expect(yml).toContain('provider: github')
    expect(yml).toContain('owner: SrujanKindikeri')
    expect(yml).toContain('repo: LifeFlow')
    expect(yml).toContain('releaseType: release')
    expect(yml).toContain('deleteAppDataOnUninstall: false')
  })

  it('enforces stable-only, no-downgrade, and safeQuitAndInstall in desktop/src/main.ts', () => {
    const mainSrc = fs.readFileSync(path.join(process.cwd(), 'desktop/src/main.ts'), 'utf8')
    expect(mainSrc).toContain('autoUpdater.allowPrerelease = false')
    expect(mainSrc).toContain('autoUpdater.allowDowngrade = false')
    expect(mainSrc).toContain('autoUpdater.autoDownload = true')
    expect(mainSrc).toContain('safeQuitAndInstall')
  })

  it('serves /api/desktop/updates GET and POST actions through DesktopLocalBridge', async () => {
    const tmpDir = fs.mkdtempSync(path.join(process.cwd(), '.tmp-updater-test-'))
    try {
      const store = new DesktopSqliteStore(
        path.join(tmpDir, 'test.db'),
        crypto.randomBytes(32),
      )
      const worker = new DesktopSyncWorker({
        store,
        remoteOrigin: 'http://127.0.0.1:3999',
      })

      let currentStatus = 'available'
      const bridge = new DesktopLocalBridge({
        store,
        syncWorker: worker,
        remoteOrigin: 'http://127.0.0.1:3999',
        updateHandlers: {
          getState: () => ({
            status: currentStatus,
            isPackaged: true,
            currentVersion: '0.2.0',
            availableVersion: '0.2.1',
            downloadPercent: 0,
            error: null,
          }),
          check: async () => ({ status: 'not-available', currentVersion: '0.2.0' }),
          download: async () => {
            currentStatus = 'downloaded'
            return { status: 'downloaded', currentVersion: '0.2.0', availableVersion: '0.2.1', downloadPercent: 100 }
          },
          install: async () => ({ ok: true }),
        },
      })

      const info = await bridge.start()
      try {
        const getRes = await fetch(`${info.baseUrl}/api/desktop/updates`, {
          headers: { Authorization: `Bearer ${info.token}` },
        })
        expect(getRes.status).toBe(200)
        const getJson = (await getRes.json()) as { desktopManaged: boolean; availableVersion: string }
        expect(getJson.desktopManaged).toBe(true)
        expect(getJson.availableVersion).toBe('0.2.1')

        const dlRes = await fetch(`${info.baseUrl}/api/desktop/updates`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${info.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ action: 'download' }),
        })
        expect(dlRes.status).toBe(200)
        const dlJson = (await dlRes.json()) as { status: string; downloadPercent: number }
        expect(dlJson.status).toBe('downloaded')
        expect(dlJson.downloadPercent).toBe(100)
      } finally {
        await bridge.stop()
        store.close()
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('verifies dist-desktop/latest.yml sha512 matches the referenced installer when built', () => {
    const ymlPath = path.join(process.cwd(), 'dist-desktop', 'latest.yml')
    expect(fs.existsSync(ymlPath)).toBe(true)

    const yml = fs.readFileSync(ymlPath, 'utf8')
    const pathMatch = yml.match(/^path:\s*([^\r\n]+)/m)
    expect(pathMatch).toBeTruthy()
    const installerName = pathMatch![1].trim()

    const exePath = path.join(process.cwd(), 'dist-desktop', installerName)
    const blockmapPath = path.join(process.cwd(), 'dist-desktop', `${installerName}.blockmap`)

    expect(fs.existsSync(exePath)).toBe(true)
    expect(fs.existsSync(blockmapPath)).toBe(true)

    const match = yml.match(/sha512:\s*([^\r\n]+)/)
    expect(match).toBeTruthy()
    const expectedSha512 = match![1].trim()

    const actualSha512 = crypto.createHash('sha512').update(fs.readFileSync(exePath)).digest('base64')
    expect(actualSha512).toBe(expectedSha512)
  })
})
