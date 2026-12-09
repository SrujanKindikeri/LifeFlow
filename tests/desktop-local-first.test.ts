import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('server-only', () => ({}))

const mockRequireAuth = vi.fn()
vi.mock('@/lib/session', () => ({
  requireAuth: (...args: unknown[]) => mockRequireAuth(...args),
}))

vi.mock('@/lib/db', () => ({
  pingDB: vi.fn().mockResolvedValue(true),
  getConnectionStatus: vi.fn().mockReturnValue('connected'),
}))

import { resolveDesktopConfig, resolveDesktopBackendCandidates, DEFAULT_LOCAL_BACKEND_PORT } from '@/desktop/src/config'
import {
  loadDesktopRuntimeSettings,
  saveDesktopRuntimeSettings,
  saveEncryptedRuntimeEnv,
  loadEncryptedRuntimeEnv,
  resolveBackendRuntimeEnv,
} from '@/desktop/src/runtimeEnv'
import { detectLanIpv4Addresses } from '@/desktop/src/lanManager'
import {
  startLocalDesktopWorkers,
  stopLocalDesktopWorkers,
  getLocalWorkerStatus,
} from '@/lib/desktop/local-workers'
import { GET as getServiceStatus } from '@/app/api/desktop/service-status/route'
import { POST as postLanControl } from '@/app/api/desktop/lan/route'

const tmpDirs: string[] = []
function makeTmpDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeflow-desk-test-'))
  tmpDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.clearAllMocks()
  stopLocalDesktopWorkers()
  while (tmpDirs.length > 0) {
    const dir = tmpDirs.pop()!
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('LifeFlow Desktop Local-First Architecture', () => {
  it('1. resolves local-first localhost endpoint even in packaged mode without Azure dependency', () => {
    const tmp = makeTmpDir()
    const cfg = resolveDesktopConfig({ isPackaged: true, userDataDir: tmp })
    expect(cfg.isLoopback).toBe(true)
    expect(cfg.appOrigin).toBe(`http://127.0.0.1:${DEFAULT_LOCAL_BACKEND_PORT}`)
    expect(cfg.appOrigin).not.toContain('20.124.80.67')

    const candidates = resolveDesktopBackendCandidates({ isPackaged: true, userDataDir: tmp })
    expect(candidates[0].label).toBe('localhost')
    expect(candidates.some((c) => c.origin.includes('20.124.80.67'))).toBe(false)
  })

  it('2. persists runtime settings and encrypted backend env in userData without bundling dev secrets', () => {
    const tmp = makeTmpDir()
    const saved = saveDesktopRuntimeSettings(tmp, { port: 44000, lanModeEnabled: true })
    expect(saved.port).toBe(44000)
    expect(saved.lanModeEnabled).toBe(true)
    expect(loadDesktopRuntimeSettings(tmp).port).toBe(44000)

    const fakeSafeStorage = {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(Buffer.from(s, 'utf8').toString('base64'), 'utf8'),
      decryptString: (b: Buffer) => Buffer.from(b.toString('utf8'), 'base64').toString('utf8'),
    }

    saveEncryptedRuntimeEnv(
      tmp,
      { MONGODB_URI: 'mongodb+srv://user:secret@cluster.test/db', SMTP_PASSWORD: 'gmail-app-password' },
      fakeSafeStorage
    )
    const loaded = loadEncryptedRuntimeEnv(tmp, fakeSafeStorage)
    expect(loaded.MONGODB_URI).toBe('mongodb+srv://user:secret@cluster.test/db')
    expect(loaded.SMTP_PASSWORD).toBe('gmail-app-password')

    const devEnvFile = path.join(tmp, '.env.local')
    fs.writeFileSync(devEnvFile, 'GEMINI_API_KEY=dev-only-key\n', 'utf8')

    const packagedEnv = resolveBackendRuntimeEnv({
      userDataDir: tmp,
      isPackaged: true,
      safeStorage: fakeSafeStorage,
      devEnvPath: devEnvFile,
    })
    expect(packagedEnv.MONGODB_URI).toBe('mongodb+srv://user:secret@cluster.test/db')
    expect(packagedEnv.GEMINI_API_KEY).toBeUndefined()
  })

  it('3. detects LAN IPv4 addresses while excluding loopback and virtual adapters', () => {
    const ips = detectLanIpv4Addresses()
    expect(Array.isArray(ips)).toBe(true)
    for (const ip of ips) {
      expect(ip.startsWith('127.')).toBe(false)
      expect(ip.startsWith('169.254.')).toBe(false)
      expect(ip.startsWith('192.168.56.')).toBe(false)
    }
  })

  it('4. enforces loopback-only access and auth on /api/desktop/lan', async () => {
    const lanReq = new NextRequest('http://192.168.1.50:43921/api/desktop/lan', {
      method: 'POST',
      headers: { host: '192.168.1.50:43921', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_lan', enabled: true }),
    })
    const forbiddenRes = await postLanControl(lanReq)
    expect(forbiddenRes.status).toBe(403)

    mockRequireAuth.mockRejectedValueOnce(new Error('Unauthorized'))
    const localUnauthReq = new NextRequest('http://127.0.0.1:43921/api/desktop/lan', {
      method: 'POST',
      headers: { host: '127.0.0.1:43921', 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'toggle_lan', enabled: true }),
    })
    const unauthRes = await postLanControl(localUnauthReq)
    expect(unauthRes.status).toBe(401)
  })

  it('5. starts single-instance background workers and stops cleanly', () => {
    startLocalDesktopWorkers()
    const first = getLocalWorkerStatus()
    expect(first.running).toBe(true)
    expect(first.status).toBe('running')

    // Second call is idempotent (keeps same startedAt)
    startLocalDesktopWorkers()
    const second = getLocalWorkerStatus()
    expect(second.startedAt).toBe(first.startedAt)

    stopLocalDesktopWorkers()
    expect(getLocalWorkerStatus().running).toBe(false)
  })

  it('6. returns desktop service diagnostics without exposing any secrets', async () => {
    mockRequireAuth.mockResolvedValueOnce({ userId: 'u1', lifeFlowId: 'LF-TEST001' })
    process.env.EMAIL_PROVIDER = 'smtp'
    process.env.SMTP_HOST = 'smtp.gmail.com'
    process.env.SMTP_USER = 'test@gmail.com'
    process.env.SMTP_PASSWORD = 'super-secret-smtp-pass'
    process.env.GEMINI_API_KEY = 'super-secret-gemini-key'

    const res = await getServiceStatus(
      new NextRequest('http://127.0.0.1:43921/api/desktop/service-status', {
        headers: { host: '127.0.0.1:43921' },
      })
    )
    expect(res.status).toBe(200)
    const rawText = await res.text()
    expect(rawText).not.toContain('super-secret-smtp-pass')
    expect(rawText).not.toContain('super-secret-gemini-key')

    const body = JSON.parse(rawText)
    expect(body.services.localBackend.status).toBe('running')
    expect(body.services.mongoAtlas.status).toBe('connected')
    expect(body.services.gmailSmtp.status).toBe('configured')
    expect(body.services.lifeflowAi.status).toBe('available')
    expect(body.services.remoteAccess.status).toBe('disabled')
  })
})
