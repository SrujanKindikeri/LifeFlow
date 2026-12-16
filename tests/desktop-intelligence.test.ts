import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { DesktopAgentClient } from '../desktop/src/desktopAgent'
import { loadOrCreateDesktopMasterKey } from '../desktop/src/crypto'
import { DesktopSqliteStore } from '../desktop/src/sqliteStore'
import { hashDeviceToken, isDeviceOnline } from '../lib/desktopIntelligenceAuth'

describe('LifeFlow Desktop Intelligence — Security, Agent, Health & Remote Commands', () => {
  let tmpDir: string
  let store: DesktopSqliteStore

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lifeflow-intel-test-'))
    const key = loadOrCreateDesktopMasterKey(tmpDir)
    store = new DesktopSqliteStore(path.join(tmpDir, 'test.db'), key)
  })

  afterEach(() => {
    store.close()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('hashes device tokens deterministically and enforces heartbeat/revocation online checks', () => {
    const h1 = hashDeviceToken('secret_tok_123')
    const h2 = hashDeviceToken('secret_tok_123')
    expect(h1).toBe(h2)
    expect(h1).toHaveLength(64)
    expect(h1).not.toBe('secret_tok_123')

    expect(isDeviceOnline({ revoked: false, lastHeartbeatAt: new Date() })).toBe(true)
    expect(isDeviceOnline({ revoked: true, lastHeartbeatAt: new Date() })).toBe(false)
    expect(isDeviceOnline({ revoked: false, lastHeartbeatAt: new Date(Date.now() - 120_000) })).toBe(false)
    expect(isDeviceOnline({ revoked: false, lastHeartbeatAt: null })).toBe(false)
  })

  it('samples real Windows system health metrics cleanly', async () => {
    const agent = new DesktopAgentClient({
      store,
      callbacks: {
        getOrigin: () => 'http://127.0.0.1:1',
        getAgentVersion: () => '0.2.0',
        getIslandState: () => ({}),
        getMonitoringState: () => ({}),
        getLastSyncAt: () => null,
        isSystemHealthEnabled: () => true,
        executeCommand: async () => ({}),
      },
    })

    const snap = await agent.sampleSystemHealth()
    expect(snap.cpuPercent).toBeGreaterThanOrEqual(0)
    expect(snap.cpuPercent).toBeLessThanOrEqual(100)
    expect(snap.ramTotalMb).toBeGreaterThan(0)
    expect(snap.ramPercent).toBeGreaterThanOrEqual(0)
    expect(snap.ramPercent).toBeLessThanOrEqual(100)
    if (process.platform === 'win32') {
      expect(snap.diskTotalGb).toBeGreaterThan(0)
    }
    agent.stop()
  })

  it('verifies security guards in agent auth, command routes, and daily report scheduler', () => {
    const authSrc = fs.readFileSync(
      path.join(process.cwd(), 'lib', 'desktopIntelligenceAuth.ts'),
      'utf8',
    )
    expect(authSrc).toContain('timingSafeEqual')
    expect(authSrc).toContain('device.revoked')
    expect(authSrc).toContain('tokenExpiresAt')

    const cmdRoute = fs.readFileSync(
      path.join(process.cwd(), 'app', 'api', 'desktop', 'intelligence', 'commands', 'route.ts'),
      'utf8',
    )
    expect(cmdRoute).toContain('isDeviceOnline')
    expect(cmdRoute).toContain('expiresAt')

    const ackRoute = fs.readFileSync(
      path.join(process.cwd(), 'app', 'api', 'desktop', 'intelligence', 'agent', 'command-ack', 'route.ts'),
      'utf8',
    )
    expect(ackRoute).toContain('userId: device.userId')
    expect(ackRoute).toContain('deviceId: device.deviceId')

    const reportLib = fs.readFileSync(
      path.join(process.cwd(), 'lib', 'desktopIntelligenceReport.ts'),
      'utf8',
    )
    expect(reportLib).toContain("status = 'smtp_accepted'")
    expect(reportLib).toContain('smtpMessageId')
  })
})
