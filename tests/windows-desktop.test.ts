import fs from 'node:fs'
import path from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  classifyNavigationTarget,
  DESKTOP_PARTITION,
  getBrowserWindowWebPreferences,
  parseAllowedHttpUrl,
} from '../desktop/src/security'
import {
  DESKTOP_INSTALLER_FILENAME,
  DESKTOP_LATEST_DOWNLOAD_URL,
  formatBytes,
  getLatestDesktopRelease,
  resetDesktopReleaseCacheForTests,
} from '@/lib/desktopRelease'
import { GET as getDesktopReleaseRoute } from '@/app/api/desktop/release/route'

describe('Windows Desktop Application — Security, Release API & UI Integration', () => {
  beforeEach(() => {
    resetDesktopReleaseCacheForTests()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    delete process.env.NEXT_PUBLIC_WINDOWS_DOWNLOAD_URL
  })

  it('enforces hardened BrowserWindow security settings and persistent session partition', () => {
    const prefs = getBrowserWindowWebPreferences('/app/desktop/dist/preload.js')

    expect(prefs.contextIsolation).toBe(true)
    expect(prefs.nodeIntegration).toBe(false)
    expect(prefs.nodeIntegrationInWorker).toBe(false)
    expect(prefs.nodeIntegrationInSubFrames).toBe(false)
    expect(prefs.sandbox).toBe(true)
    expect(prefs.webSecurity).toBe(true)
    expect(prefs.allowRunningInsecureContent).toBe(false)
    expect(prefs.webviewTag).toBe(false)
    expect(prefs.partition).toBe(DESKTOP_PARTITION)
  })

  it('validates configured app URLs and blocks embedded credentials or unsafe protocols', () => {
    expect(parseAllowedHttpUrl('https://app.example.com/').toString()).toBe('https://app.example.com/')
    expect(parseAllowedHttpUrl('http://localhost:3000').origin).toBe('http://localhost:3000')

    expect(() => parseAllowedHttpUrl('')).toThrow()
    expect(() => parseAllowedHttpUrl('file:///C:/secret.html')).toThrow()
    expect(() => parseAllowedHttpUrl('javascript:alert(1)')).toThrow()
    expect(() => parseAllowedHttpUrl('https://user:pass@app.example.com')).toThrow()
  })

  it('restricts internal navigation to configured origin and safely routes external links', () => {
    const appOrigin = 'https://lifeflow.example.com'

    expect(classifyNavigationTarget('https://lifeflow.example.com/app/expenses?tab=money-tracker', appOrigin)).toEqual({
      action: 'allow-internal',
      url: 'https://lifeflow.example.com/app/expenses?tab=money-tracker',
    })

    expect(classifyNavigationTarget('https://github.com/SrujanKindikeri/LifeFlow/releases', appOrigin)).toEqual({
      action: 'open-external',
      url: 'https://github.com/SrujanKindikeri/LifeFlow/releases',
    })

    expect(classifyNavigationTarget('mailto:support@lifeflow.app', appOrigin)).toEqual({
      action: 'open-external',
      url: 'mailto:support@lifeflow.app',
    })

    expect(classifyNavigationTarget('javascript:alert(1)', appOrigin).action).toBe('block')
    expect(classifyNavigationTarget('data:text/html,<script>alert(1)</script>', appOrigin).action).toBe('block')
    expect(classifyNavigationTarget('file:///C:/Windows/System32/cmd.exe', appOrigin).action).toBe('block')
  })

  it('exposes zero Node or Electron APIs in preload and bundles no DB/auth secrets', () => {
    const preloadSource = fs.readFileSync(path.join(process.cwd(), 'desktop', 'src', 'preload.ts'), 'utf8')
    expect(preloadSource).not.toContain('contextBridge')
    expect(preloadSource).not.toContain('ipcRenderer')
    expect(preloadSource).not.toContain('require(')

    const prepareSource = fs.readFileSync(path.join(process.cwd(), 'scripts', 'prepare-desktop.mjs'), 'utf8')
    expect(prepareSource).not.toContain('MONGODB_URI')
    expect(prepareSource).not.toContain('SESSION_SECRET')
    expect(prepareSource).not.toContain('SMTP_PASSWORD')
  })

  it('resolves published GitHub Release metadata and falls back honestly when unpublished', async () => {
    expect(formatBytes(88_473_600)).toBe('84.4 MB')
    expect(formatBytes(null)).toBeNull()

    const unpublishedFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 }),
    )
    const fallbackRes = await getDesktopReleaseRoute()
    const fallbackJson = await fallbackRes.json()
    expect(unpublishedFetch).toHaveBeenCalledTimes(1)
    expect(fallbackJson.published).toBe(false)
    expect(fallbackJson.fileName).toBe(DESKTOP_INSTALLER_FILENAME)
    expect(fallbackJson.fileSizeBytes).toBeNull()
    expect(fallbackJson.downloadUrl).toBe(DESKTOP_LATEST_DOWNLOAD_URL)

    resetDesktopReleaseCacheForTests()
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          tag_name: 'v1.2.0',
          published_at: '2026-12-01T10:00:00Z',
          html_url: 'https://github.com/SrujanKindikeri/LifeFlow/releases/tag/v1.2.0',
          assets: [
            {
              name: 'LifeFlow-Setup.exe',
              size: 92_274_688,
              browser_download_url:
                'https://github.com/SrujanKindikeri/LifeFlow/releases/download/v1.2.0/LifeFlow-Setup.exe',
            },
          ],
        }),
        { status: 200 },
      ),
    )

    const published = await getLatestDesktopRelease()
    expect(published.published).toBe(true)
    expect(published.version).toBe('1.2.0')
    expect(published.fileSizeBytes).toBe(92_274_688)
    expect(published.fileSizeFormatted).toBe('88.0 MB')
    expect(published.downloadUrl).toContain('LifeFlow-Setup.exe')
  })

  it('wires the LifeFlow for Windows download section across website entry and profile pages', () => {
    const componentSource = fs.readFileSync(
      path.join(process.cwd(), 'components', 'desktop', 'WindowsDownloadSection.tsx'),
      'utf8',
    )
    const loginSource = fs.readFileSync(path.join(process.cwd(), 'app', '(auth)', 'login', 'page.tsx'), 'utf8')
    const downloadPageSource = fs.readFileSync(path.join(process.cwd(), 'app', 'download', 'page.tsx'), 'utf8')
    const profileSource = fs.readFileSync(path.join(process.cwd(), 'components', 'profile', 'ProfileClient.tsx'), 'utf8')

    expect(componentSource).toContain('LifeFlow for Windows')
    expect(componentSource).toContain('Your complete LifeFlow workspace, available directly on your desktop.')
    expect(componentSource).toContain('Release Notes')
    expect(loginSource).not.toContain('WindowsDownloadSection')
    expect(downloadPageSource).toContain('WindowsDownloadSection')
    expect(profileSource).toContain('WindowsDownloadSection')
  })
})
