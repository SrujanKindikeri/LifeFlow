import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import {
  DEFAULT_DEV_TUNNEL_URL,
  DEFAULT_LOCAL_APP_URL,
  DEFAULT_PRODUCTION_APP_URL,
  isLoopbackHostname,
  resolveDesktopBackendCandidates,
  resolveDesktopConfig,
} from '../desktop/src/config'
import { DesktopConnectionManager } from '../desktop/src/connectionManager'
import { loadOrCreateDesktopMasterKey } from '../desktop/src/crypto'
import {
  DesktopLocalBridge,
  DESKTOP_PENDING_AUTH_COOKIE,
  DESKTOP_SID_COOKIE,
} from '../desktop/src/localBridge'
import { DesktopSqliteStore } from '../desktop/src/sqliteStore'
import { DesktopSyncWorker } from '../desktop/src/syncWorker'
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

  it('exposes only allowlisted preload bridge with strict Electron isolation and no DB/auth secrets', () => {
    const preloadSource = fs.readFileSync(path.join(process.cwd(), 'desktop', 'src', 'preload.ts'), 'utf8')
    expect(preloadSource).toContain("contextBridge.exposeInMainWorld('lifeflowDesktop'")
    expect(preloadSource).not.toContain('require(')
    expect(preloadSource).not.toContain('child_process')
    expect(preloadSource).not.toContain('nodeIntegration')
    expect(preloadSource).not.toMatch(/exposeInMainWorld\s*\(\s*['"][^'"]+['"]\s*,\s*ipcRenderer\b/)

    const securitySource = fs.readFileSync(path.join(process.cwd(), 'desktop', 'src', 'security.ts'), 'utf8')
    expect(securitySource).toContain('contextIsolation: true')
    expect(securitySource).toContain('nodeIntegration: false')
    expect(securitySource).toContain('sandbox: true')
    expect(securitySource).toContain('webSecurity: true')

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
    expect(downloadPageSource).toContain('UniversalDownloadClient')
    expect(profileSource).toContain('WindowsDownloadSection')
  })

  it('resolves AWS production URL by default in packaged builds, blocks accidental localhost, and supports runtime overrides', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeflow-desktop-cfg-'))
    try {
      vi.stubEnv('LIFEFLOW_REMOTE_URL', '')
      vi.stubEnv('LIFEFLOW_DESKTOP_URL', '')
      vi.stubEnv('LIFEFLOW_ALLOW_LOCALHOST', '')
      vi.stubEnv('NODE_ENV', 'development')
      vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost:3000')

      // Even if .env/NEXT_PUBLIC_APP_URL is localhost during dev, packaged builds default/guard away from localhost
      expect(DEFAULT_PRODUCTION_APP_URL).toBe('http://172.198.128.166')
      expect(DEFAULT_LOCAL_APP_URL).toBe('http://localhost:3000')
      expect(isLoopbackHostname('localhost')).toBe(true)
      expect(isLoopbackHostname('127.0.0.1')).toBe(true)
      expect(isLoopbackHostname('172.198.128.166')).toBe(false)

      const packagedCfg = resolveDesktopConfig({ isPackaged: true, userDataDir: tmpDir })
      expect(packagedCfg.appUrl).toBe('http://172.198.128.166')
      expect(packagedCfg.isLoopback).toBe(false)

      // Runtime override file (server-config.json) switches URL (e.g. HTTPS domain) without rebuild
      fs.writeFileSync(
        path.join(tmpDir, 'server-config.json'),
        JSON.stringify({ appUrl: 'https://app.lifeflow.example' }),
        'utf8',
      )
      const overridden = resolveDesktopConfig({ isPackaged: true, userDataDir: tmpDir })
      expect(overridden.appUrl).toBe('https://app.lifeflow.example')
      expect(overridden.isHttps).toBe(true)
      expect(overridden.configSource).toBe('runtime-file')

      // prepare-desktop & GitHub workflow refuse production localhost leaks and default to AWS
      const prepareSource = fs.readFileSync(path.join(process.cwd(), 'scripts', 'prepare-desktop.mjs'), 'utf8')
      expect(prepareSource).toContain('http://172.198.128.166')
      expect(prepareSource).toContain('Refusing to build production desktop package with loopback URL')

      const workflowSource = fs.readFileSync(
        path.join(process.cwd(), '.github', 'workflows', 'windows-desktop-release.yml'),
        'utf8',
      )
      expect(workflowSource).toContain('http://172.198.128.166')
      expect(workflowSource).not.toContain('http://localhost:3000')
    } finally {
      vi.unstubAllEnvs()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('handles AWS 2FA pending cookies, session-status active flag, cookie renewal, offline grace, and app restarts', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeflow-desktop-auth-'))
    const dbPath = path.join(tmpDir, 'lifeflow-offline.db')
    const masterKey = loadOrCreateDesktopMasterKey(tmpDir)

    let remoteOnline = true
    let remoteActive = true
    let cookieGeneration = 1

    const remoteServer = http.createServer(async (req, res) => {
      if (!remoteOnline) {
        req.destroy(new Error('Remote AWS unreachable'))
        return
      }
      const chunks: Buffer[] = []
      for await (const c of req) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c))
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      const cookie = String(req.headers.cookie ?? '')

      if (url.pathname === '/api/auth/login' && req.method === 'POST') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': 'lifeflow_session=pending_2fa_tok; Path=/; HttpOnly',
        })
        res.end(JSON.stringify({ twoFactorRequired: true, twoFactorMethod: 'totp' }))
        return
      }

      if (url.pathname === '/api/auth/verify-2fa' && req.method === 'POST') {
        if (!cookie.includes('lifeflow_session=pending_2fa_tok')) {
          res.writeHead(401, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ error: 'Missing pending 2FA session' }))
          return
        }
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': `lifeflow_session=full_gen_${cookieGeneration}; Path=/; HttpOnly`,
        })
        res.end(JSON.stringify({ message: 'Logged in successfully' }))
        return
      }

      if (!cookie.includes('lifeflow_session=full_gen_')) {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ active: false, reason: 'unauthenticated' }))
        return
      }

      if (url.pathname === '/api/auth/me' && req.method === 'GET') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            user: {
              _id: '507f1f77bcf86cd799439022',
              publicId: 'LF-AWS12345',
              name: 'AWS User',
              email: 'aws@lifeflow.example',
              currency: 'INR',
              timezone: 'Asia/Kolkata',
            },
          }),
        )
        return
      }

      if (url.pathname === '/api/auth/session-status') {
        if (!remoteActive) {
          res.writeHead(200, { 'Content-Type': 'application/json' })
          res.end(JSON.stringify({ active: false, reason: 'idle_expired' }))
          return
        }
        if (req.method === 'POST') {
          cookieGeneration += 1
          res.setHeader(
            'Set-Cookie',
            `lifeflow_session=full_gen_${cookieGeneration}; Path=/; HttpOnly`,
          )
        }
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(
          JSON.stringify({
            active: true,
            idleTimeoutMs: 3_600_000,
            msUntilIdleExpiry: 3_600_000,
            msUntilAbsoluteExpiry: 86_000_000,
            msUntilExpiry: 3_600_000,
          }),
        )
        return
      }

      if (url.pathname === '/api/sync/pull') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ records: [], cursor: '2026-12-03T00:00:00.000Z', hasMore: false }))
        return
      }

      if (url.pathname === '/api/budgets') {
        res.writeHead(401, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: 'Feature 401 should not revoke verified session' }))
        return
      }

      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Unhandled test route' }))
    })

    await new Promise<void>((resolve) => remoteServer.listen(0, '127.0.0.1', () => resolve()))
    const remotePort = (remoteServer.address() as { port: number }).port
    const remoteOrigin = `http://127.0.0.1:${remotePort}`

    let store1: DesktopSqliteStore | null = new DesktopSqliteStore(dbPath, masterKey)
    let bridge1: DesktopLocalBridge | null = new DesktopLocalBridge({
      store: store1,
      syncWorker: new DesktopSyncWorker({ store: store1, remoteOrigin }),
      remoteOrigin,
    })
    const { baseUrl: b1, token: t1 } = await bridge1.start()

    try {
      // 1. Step 1 of 2FA returns pending HttpOnly cookie
      const loginRes = await fetch(`${b1}/api/auth/login`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${t1}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'aws@lifeflow.example', password: 'pw' }),
      })
      expect(loginRes.status).toBe(200)
      const pendingSetCookie = loginRes.headers.get('set-cookie') ?? ''
      expect(pendingSetCookie).toContain(`${DESKTOP_PENDING_AUTH_COOKIE}=`)
      const pendingCookiePair = pendingSetCookie.split(';')[0]

      // 2. Step 2 completes 2FA using the pending cookie and establishes desktop sid
      const verifyRes = await fetch(`${b1}/api/auth/verify-2fa`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${t1}`,
          'Content-Type': 'application/json',
          'X-Desktop-Cookie': pendingCookiePair,
        },
        body: JSON.stringify({ code: '123456' }),
      })
      expect(verifyRes.status).toBe(200)
      const verifySetCookie = (
        verifyRes.headers as unknown as { getSetCookie?: () => string[] }
      ).getSetCookie?.() ?? [verifyRes.headers.get('set-cookie') ?? '']
      const sidLine = verifySetCookie.find((c) => c.startsWith(`${DESKTOP_SID_COOKIE}=`)) ?? ''
      expect(sidLine).toContain(`${DESKTOP_SID_COOKIE}=`)
      const sidCookiePair = sidLine.split(';')[0]

      // 3. GET & POST /api/auth/session-status report active:true and persist rotated remote cookie
      const statusGet = await fetch(`${b1}/api/auth/session-status`, {
        headers: { Authorization: `Bearer ${t1}`, 'X-Desktop-Cookie': sidCookiePair },
      })
      expect(await statusGet.json()).toMatchObject({ active: true, valid: true })

      const statusPost = await fetch(`${b1}/api/auth/session-status`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${t1}`,
          'Content-Type': 'application/json',
          'X-Desktop-Cookie': sidCookiePair,
        },
        body: JSON.stringify({ userActive: true }),
      })
      expect(await statusPost.json()).toMatchObject({ active: true, valid: true })

      // 4. Unexpected 401 on unrelated route checks session-status before revoking desktop session
      const featureRes = await fetch(`${b1}/api/budgets`, {
        headers: { Authorization: `Bearer ${t1}`, 'X-Desktop-Cookie': sidCookiePair },
      })
      expect(featureRes.status).toBe(401)
      expect(store1.getActiveSession()?.remoteCookieHeader).toContain('full_gen_2')

      // 5. Offline disconnect does NOT falsely mark session inactive
      remoteOnline = false
      const offlineStatus = await fetch(`${b1}/api/auth/session-status`, {
        headers: { Authorization: `Bearer ${t1}`, 'X-Desktop-Cookie': sidCookiePair },
      })
      expect(await offlineStatus.json()).toMatchObject({ active: true, valid: true, offline: true })

      // 6. Simulated Electron restart reloads persisted encrypted session + rotated remote cookie
      await bridge1.stop()
      bridge1 = null
      store1.close()
      store1 = null

      remoteOnline = true
      const store2 = new DesktopSqliteStore(dbPath, masterKey)
      const bridge2 = new DesktopLocalBridge({
        store: store2,
        syncWorker: new DesktopSyncWorker({ store: store2, remoteOrigin }),
        remoteOrigin,
      })
      const { baseUrl: b2, token: t2 } = await bridge2.start()

      try {
        const afterRestart = await fetch(`${b2}/api/auth/session-status`, {
          headers: { Authorization: `Bearer ${t2}`, 'X-Desktop-Cookie': sidCookiePair },
        })
        expect(await afterRestart.json()).toMatchObject({ active: true, valid: true })

        // 7. Confirmed server idle expiry revokes local desktop session cleanly
        remoteActive = false
        const expiredRes = await fetch(`${b2}/api/auth/session-status`, {
          headers: { Authorization: `Bearer ${t2}`, 'X-Desktop-Cookie': sidCookiePair },
        })
        expect(await expiredRes.json()).toMatchObject({
          active: false,
          valid: false,
          reason: 'idle_expired',
        })
      } finally {
        await bridge2.stop()
        store2.close()
      }
    } finally {
      if (bridge1) await bridge1.stop()
      if (store1 && !store1.isClosed()) store1.close()
      await new Promise<void>((resolve) => remoteServer.close(() => resolve()))
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })

  it('selects Localhost -> Dev Tunnel -> AWS cleanly, ignores 302 tunnel auth redirects, and fails over only on transport errors', async () => {
    const prevRemoteUrl = process.env.LIFEFLOW_REMOTE_URL
    const prevDesktopUrl = process.env.LIFEFLOW_DESKTOP_URL
    const prevAppUrl = process.env.LIFEFLOW_APP_URL
    const prevPublicAppUrl = process.env.NEXT_PUBLIC_APP_URL
    delete process.env.LIFEFLOW_REMOTE_URL
    delete process.env.LIFEFLOW_DESKTOP_URL
    delete process.env.LIFEFLOW_APP_URL
    delete process.env.NEXT_PUBLIC_APP_URL
    try {
      const candidates = resolveDesktopBackendCandidates({ isPackaged: false, includeLanCandidates: false })
      expect(candidates.map((c) => c.origin)).toEqual([
        DEFAULT_LOCAL_APP_URL,
        DEFAULT_DEV_TUNNEL_URL,
        DEFAULT_PRODUCTION_APP_URL,
      ])

    // 1. Local backend healthy -> selects localhost over Dev Tunnel and AWS
    const mgrLocal = new DesktopConnectionManager({
      candidates,
      fetchImpl: (async (url) => {
        const u = String(url)
        if (u.startsWith(DEFAULT_LOCAL_APP_URL)) {
          return new Response(JSON.stringify({ status: 'ok', database: 'connected' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          })
        }
        return new Response(JSON.stringify({ status: 'ok', database: 'connected' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as typeof fetch,
    })
    const localDiag = await mgrLocal.selectBestBackend({ force: true })
    expect(localDiag.activeOrigin).toBe(DEFAULT_LOCAL_APP_URL)
    expect(localDiag.activeLabel).toBe('localhost')
    expect(localDiag.reachable).toBe(true)

    // 2. Local down, Dev Tunnel healthy -> selects Dev Tunnel
    const mgrTunnel = new DesktopConnectionManager({
      candidates,
      fetchImpl: (async (url) => {
        const u = String(url)
        if (u.startsWith(DEFAULT_LOCAL_APP_URL)) throw new Error('ECONNREFUSED')
        return new Response(JSON.stringify({ status: 'ok', database: 'connected' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as typeof fetch,
    })
    const tunnelDiag = await mgrTunnel.selectBestBackend({ force: true })
    expect(tunnelDiag.activeOrigin).toBe(DEFAULT_DEV_TUNNEL_URL)
    expect(tunnelDiag.activeLabel).toBe('dev-tunnel')

    // 3. Local down, Dev Tunnel returns 302 GitHub auth redirect -> selects AWS
    const mgrAws = new DesktopConnectionManager({
      candidates,
      fetchImpl: (async (url) => {
        const u = String(url)
        if (u.startsWith(DEFAULT_LOCAL_APP_URL)) throw new Error('ECONNREFUSED')
        if (u.startsWith(DEFAULT_DEV_TUNNEL_URL)) {
          return new Response(null, {
            status: 302,
            headers: { Location: 'https://global.rel.tunnels.api.visualstudio.com/auth/github' },
          })
        }
        return new Response(JSON.stringify({ status: 'ok', database: 'connected' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      }) as typeof fetch,
    })
    const awsDiag = await mgrAws.selectBestBackend({ force: true })
    expect(awsDiag.activeOrigin).toBe(DEFAULT_PRODUCTION_APP_URL)
    expect(awsDiag.activeLabel).toBe('aws')

    // 4. Real DesktopLocalBridge live failover + 401/500 non-switch guarantee
    let primaryHits = 0
    let backupHits = 0
    let primaryReturnStatus = 200

    const primaryServer = http.createServer((req, res) => {
      primaryHits++
      if (req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ status: 'ok', database: 'connected' }))
        return
      }
      if (req.url === '/api/auth/login') {
        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Set-Cookie': 'lifeflow_session=srv_a; Path=/; HttpOnly',
        })
        res.end(JSON.stringify({ user: { _id: 'u1', name: 'A', email: 'a@example.com' } }))
        return
      }
      if (req.url === '/api/budgets') {
        res.writeHead(primaryReturnStatus, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify(primaryReturnStatus === 200 ? { budgets: ['local-budget'] } : { error: 'err' }))
        return
      }
      res.writeHead(404).end()
    })

    const backupServer = http.createServer((req, res) => {
      backupHits++
      if (req.url === '/api/health') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ status: 'ok', database: 'connected' }))
        return
      }
      if (req.url === '/api/budgets') {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ budgets: ['backup-budget'] }))
        return
      }
      res.writeHead(404).end()
    })

    await new Promise<void>((r) => primaryServer.listen(0, '127.0.0.1', () => r()))
    await new Promise<void>((r) => backupServer.listen(0, '127.0.0.1', () => r()))

    const primaryOrigin = `http://127.0.0.1:${(primaryServer.address() as { port: number }).port}`
    const backupOrigin = `http://127.0.0.1:${(backupServer.address() as { port: number }).port}`
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeflow-conn-'))
    const store = new DesktopSqliteStore(path.join(tmpDir, 'db.sqlite'), loadOrCreateDesktopMasterKey(tmpDir))
    const connMgr = new DesktopConnectionManager({
      candidates: [
        { origin: primaryOrigin, label: 'localhost', timeoutMs: 1500 },
        { origin: backupOrigin, label: 'aws', timeoutMs: 1500 },
      ],
      failoverCooldownMs: 0,
    })
    await connMgr.selectBestBackend({ force: true })
    const syncWorker = new DesktopSyncWorker({
      store,
      remoteOrigin: connMgr.getActiveOrigin(),
      onNetworkUnavailable: (failed) => connMgr.handleNetworkFailure(failed),
    })
    const bridge = new DesktopLocalBridge({
      store,
      syncWorker,
      remoteOrigin: connMgr.getActiveOrigin(),
      connectionManager: connMgr,
    })
    connMgr.onOriginChange((o) => bridge.setRemoteOrigin(o))
    const { baseUrl, token } = await bridge.start()

    try {
      const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'a@example.com', password: 'x' }),
      })
      const sidCookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0]

      const switchesBefore = connMgr.getDiagnostics().switchesCount

      // 500 error from primary must NOT switch servers
      primaryReturnStatus = 500
      const err500 = await fetch(`${baseUrl}/api/budgets`, {
        headers: { Authorization: `Bearer ${token}`, 'X-Desktop-Cookie': sidCookie },
      })
      expect(err500.status).toBe(500)
      expect(connMgr.getActiveOrigin()).toBe(primaryOrigin)
      expect(connMgr.getDiagnostics().switchesCount).toBe(switchesBefore)

      // Shut down primary -> transport failure triggers automatic failover to backup
      await new Promise<void>((r) => primaryServer.close(() => r()))
      const failoverRes = await fetch(`${baseUrl}/api/budgets`, {
        headers: { Authorization: `Bearer ${token}`, 'X-Desktop-Cookie': sidCookie },
      })
      expect(failoverRes.status).toBe(200)
      expect(await failoverRes.json()).toEqual({ budgets: ['backup-budget'] })
      expect(connMgr.getActiveOrigin()).toBe(backupOrigin)
      expect(connMgr.getDiagnostics().switchesCount).toBe(switchesBefore + 1)
      expect(primaryHits).toBeGreaterThan(0)
      expect(backupHits).toBeGreaterThan(0)
    } finally {
      await bridge.stop()
      store.close()
      await new Promise<void>((r) => backupServer.close(() => r())).catch(() => undefined)
      await new Promise<void>((r) => primaryServer.close(() => r())).catch(() => undefined)
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
    } finally {
      if (prevRemoteUrl !== undefined) process.env.LIFEFLOW_REMOTE_URL = prevRemoteUrl
      else delete process.env.LIFEFLOW_REMOTE_URL
      if (prevDesktopUrl !== undefined) process.env.LIFEFLOW_DESKTOP_URL = prevDesktopUrl
      else delete process.env.LIFEFLOW_DESKTOP_URL
      if (prevAppUrl !== undefined) process.env.LIFEFLOW_APP_URL = prevAppUrl
      else delete process.env.LIFEFLOW_APP_URL
      if (prevPublicAppUrl !== undefined) process.env.NEXT_PUBLIC_APP_URL = prevPublicAppUrl
      else delete process.env.NEXT_PUBLIC_APP_URL
    }
  })

  it('supports offline Calendar CRUD, recurrence expansion, and /api/calendar parity in DesktopLocalBridge', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeflow-cal-bridge-'))
    const store = new DesktopSqliteStore(path.join(tmpDir, 'db.sqlite'), loadOrCreateDesktopMasterKey(tmpDir))
    const syncWorker = new DesktopSyncWorker({
      store,
      remoteOrigin: 'http://127.0.0.1:59999',
    })
    const bridge = new DesktopLocalBridge({
      store,
      syncWorker,
      remoteOrigin: 'http://127.0.0.1:59999',
    })
    const { baseUrl, token } = await bridge.start()

    try {
      store.createOrUpdateSession({
        sid: 'sid-cal-1',
        user: {
          userId: 'user-desktop-cal',
          lifeFlowId: 'LF-DESKCAL',
          name: 'Desktop User',
          email: 'desk@test.com',
          timezone: 'Asia/Kolkata',
        },
        remoteCookieHeader: 'lifeflow_session=offline',
      })

      const cookie = `${DESKTOP_SID_COOKIE}=sid-cal-1`
      const createRes = await fetch(`${baseUrl}/api/calendar/events`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'X-Desktop-Cookie': cookie,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: 'Desktop Weekly Class',
          category: 'class',
          location: 'Room 404',
          startDate: '2026-12-07',
          endDate: '2026-12-07',
          startTime: '11:00',
          endTime: '12:00',
          recurrence: { frequency: 'weekly', interval: 1, daysOfWeek: [1, 3], endDate: '2026-12-16' },
          reminderMinutesBefore: [15],
        }),
      })
      expect(createRes.status).toBe(201)
      const { event } = await createRes.json()

      const calRes = await fetch(`${baseUrl}/api/calendar?from=2026-12-01&to=2026-12-31`, {
        headers: { Authorization: `Bearer ${token}`, 'X-Desktop-Cookie': cookie },
      })
      expect(calRes.status).toBe(200)
      const calJson = await calRes.json()
      expect(calJson.from).toBe('2026-12-01')
      expect(calJson.to).toBe('2026-12-31')
      expect(Object.keys(calJson.byDate).sort()).toEqual(['2026-12-07', '2026-12-09', '2026-12-14', '2026-12-16'])

      const delOcc = await fetch(
        `${baseUrl}/api/calendar/events/${event._id}?scope=occurrence&occurrenceDate=2026-12-09`,
        {
          method: 'DELETE',
          headers: { Authorization: `Bearer ${token}`, 'X-Desktop-Cookie': cookie },
        },
      )
      expect(delOcc.status).toBe(200)

      const calAfter = await fetch(`${baseUrl}/api/calendar?from=2026-12-01&to=2026-12-31`, {
        headers: { Authorization: `Bearer ${token}`, 'X-Desktop-Cookie': cookie },
      })
      const afterJson = await calAfter.json()
      expect(Object.keys(afterJson.byDate).sort()).toEqual(['2026-12-07', '2026-12-14', '2026-12-16'])
      expect(store.countPendingOutbox('user-desktop-cal')).toBe(1)
      const coalesced = store.getDueOutbox('user-desktop-cal')
      expect(coalesced[0]?.operation).toBe('create')
      expect(coalesced[0]?.payload?.title).toBe('Desktop Weekly Class')
      expect(coalesced[0]?.payload?.excludedDates).toEqual(['2026-12-09'])
    } finally {
      await bridge.stop()
      store.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  })
})
