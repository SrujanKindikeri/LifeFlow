import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import { timingSafeEqualStr } from './crypto'

export interface ConnectedLanDevice {
  ip: string
  userAgent: string
  lastSeenAt: string
}

export interface LanStatusSnapshot {
  lanModeEnabled: boolean
  port: number
  primaryLanIp: string | null
  lanUrl: string | null
  allLanUrls: string[]
  firewallConfigured: boolean
  connectedDevices: ConnectedLanDevice[]
  lastIpCheckAt: string
}

function isVirtualAdapter(name: string, address: string): boolean {
  const lower = name.toLowerCase()
  return (
    address.startsWith('192.168.56.') ||
    lower.includes('vethernet') ||
    lower.includes('wsl') ||
    lower.includes('hyper-v') ||
    lower.includes('virtualbox') ||
    lower.includes('vmware') ||
    lower.includes('docker') ||
    lower.includes('loopback')
  )
}

export function detectLanIpv4Addresses(): string[] {
  const interfaces = os.networkInterfaces()
  const wifi: string[] = []
  const physical: string[] = []
  const fallback: string[] = []

  for (const [name, addrs] of Object.entries(interfaces)) {
    if (!addrs) continue
    const lower = name.toLowerCase()
    for (const addr of addrs) {
      if (addr.family !== 'IPv4' || addr.internal) continue
      if (addr.address.startsWith('127.') || addr.address.startsWith('169.254.')) continue
      if (isVirtualAdapter(name, addr.address)) {
        fallback.push(addr.address)
      } else if (
        lower.includes('wi-fi') ||
        lower.includes('wifi') ||
        lower.includes('wlan') ||
        lower.includes('wireless')
      ) {
        wifi.push(addr.address)
      } else {
        physical.push(addr.address)
      }
    }
  }

  const primary = [...wifi, ...physical]
  return primary.length > 0 ? primary : fallback.slice(0, 1)
}

export async function configureWindowsFirewallForPort(port: number): Promise<{
  ok: boolean
  message: string
}> {
  if (process.platform !== 'win32') {
    return { ok: false, message: 'Windows Firewall configuration is only supported on Windows.' }
  }
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    return { ok: false, message: 'Invalid port number for firewall rule.' }
  }

  const ruleName = `LifeFlow Desktop LAN (${port})`
  const psScript = [
    `netsh advfirewall firewall delete rule name="${ruleName}" | Out-Null;`,
    `netsh advfirewall firewall add rule name="${ruleName}" dir=in action=allow protocol=TCP localport=${port} profile=private`,
  ].join(' ')

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Start-Process netsh -Verb RunAs -Wait -ArgumentList 'advfirewall','firewall','add','rule','name="${ruleName}"','dir=in','action=allow','protocol=TCP','localport=${port}','profile=private'`,
      ],
      { windowsHide: true },
      (err) => {
        if (err) {
          resolve({
            ok: false,
            message: `Firewall configuration was cancelled or failed. You can manually allow TCP port ${port} on Private networks.`,
          })
          return
        }
        void psScript
        resolve({
          ok: true,
          message: `Windows Firewall rule "${ruleName}" configured for Private Wi-Fi networks.`,
        })
      }
    )
  })
}

export class DesktopControlServer {
  private server: http.Server | null = null
  private controlPort = 0
  private readonly token = crypto.randomBytes(24).toString('hex')
  private readonly devices = new Map<string, ConnectedLanDevice>()
  private ipMonitorTimer: ReturnType<typeof setInterval> | null = null
  private lastKnownIp: string | null = null

  private readonly getState: () => {
    lanModeEnabled: boolean
    port: number
    firewallConfigured: boolean
    backendRunning: boolean
    logsDir: string
  }
  private readonly onToggleLanMode: (enabled: boolean) => Promise<void>
  private readonly onConfigureFirewall: (port: number) => Promise<{ ok: boolean; message: string }>
  private readonly onGetUpdateState?: () => Record<string, unknown>
  private readonly onCheckUpdates?: () => Promise<Record<string, unknown>>
  private readonly onDownloadUpdate?: () => Promise<Record<string, unknown>>
  private readonly onInstallUpdate?: () => Promise<Record<string, unknown>>

  constructor(params: {
    getState: () => {
      lanModeEnabled: boolean
      port: number
      firewallConfigured: boolean
      backendRunning: boolean
      logsDir: string
    }
    onToggleLanMode: (enabled: boolean) => Promise<void>
    onConfigureFirewall: (port: number) => Promise<{ ok: boolean; message: string }>
    onGetUpdateState?: () => Record<string, unknown>
    onCheckUpdates?: () => Promise<Record<string, unknown>>
    onDownloadUpdate?: () => Promise<Record<string, unknown>>
    onInstallUpdate?: () => Promise<Record<string, unknown>>
  }) {
    this.getState = params.getState
    this.onToggleLanMode = params.onToggleLanMode
    this.onConfigureFirewall = params.onConfigureFirewall
    this.onGetUpdateState = params.onGetUpdateState
    this.onCheckUpdates = params.onCheckUpdates
    this.onDownloadUpdate = params.onDownloadUpdate
    this.onInstallUpdate = params.onInstallUpdate
  }

  getToken(): string {
    return this.token
  }

  getUrl(): string {
    return `http://127.0.0.1:${this.controlPort}`
  }

  getLanStatusSnapshot(): LanStatusSnapshot {
    const state = this.getState()
    const ips = detectLanIpv4Addresses()
    const primaryLanIp = ips[0] ?? null
    const nowMs = Date.now()
    for (const [key, dev] of this.devices.entries()) {
      if (nowMs - new Date(dev.lastSeenAt).getTime() > 15 * 60_000) {
        this.devices.delete(key)
      }
    }
    return {
      lanModeEnabled: state.lanModeEnabled,
      port: state.port,
      primaryLanIp,
      lanUrl: state.lanModeEnabled && primaryLanIp ? `http://${primaryLanIp}:${state.port}` : null,
      allLanUrls: state.lanModeEnabled ? ips.map((ip) => `http://${ip}:${state.port}`) : [],
      firewallConfigured: state.firewallConfigured,
      connectedDevices: Array.from(this.devices.values()),
      lastIpCheckAt: new Date().toISOString(),
    }
  }

  async start(): Promise<{ url: string; token: string }> {
    if (this.server) {
      return { url: this.getUrl(), token: this.token }
    }

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res)
    })

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(0, '127.0.0.1', () => {
        const addr = this.server!.address() as AddressInfo | null
        this.controlPort = addr?.port ?? 0
        resolve()
      })
    })

    this.lastKnownIp = detectLanIpv4Addresses()[0] ?? null
    this.ipMonitorTimer = setInterval(() => {
      const current = detectLanIpv4Addresses()[0] ?? null
      if (current !== this.lastKnownIp) {
        console.info(`[LifeFlow Desktop] LAN IP changed: ${this.lastKnownIp ?? 'none'} -> ${current ?? 'none'}`)
        this.lastKnownIp = current
      }
    }, 15_000)
    if (typeof this.ipMonitorTimer.unref === 'function') this.ipMonitorTimer.unref()

    return { url: this.getUrl(), token: this.token }
  }

  async stop(): Promise<void> {
    if (this.ipMonitorTimer) {
      clearInterval(this.ipMonitorTimer)
      this.ipMonitorTimer = null
    }
    if (!this.server) return
    const srv = this.server
    this.server = null
    await new Promise<void>((resolve) => srv.close(() => resolve()))
  }

  private async handleRequest(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    const auth = req.headers.authorization ?? ''
    const expected = `Bearer ${this.token}`
    if (!timingSafeEqualStr(auth, expected)) {
      res.writeHead(401, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Unauthorized' }))
      return
    }

    const urlPath = (req.url || '/').split('?')[0]

    if (req.method === 'GET' && urlPath === '/updates') {
      const state = this.onGetUpdateState ? this.onGetUpdateState() : { status: 'unsupported' }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(state))
      return
    }

    if (req.method === 'GET' && urlPath === '/status') {
      const state = this.getState()
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(
        JSON.stringify({
          backendRunning: state.backendRunning,
          logsDir: state.logsDir,
          ...this.getLanStatusSnapshot(),
        })
      )
      return
    }

    const chunks: Buffer[] = []
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    let body: Record<string, unknown> = {}
    try {
      const raw = Buffer.concat(chunks).toString('utf8')
      if (raw) body = JSON.parse(raw) as Record<string, unknown>
    } catch {
      res.writeHead(400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'Invalid JSON' }))
      return
    }

    if (req.method === 'POST' && urlPath === '/lan') {
      const enabled = Boolean(body.enabled)
      await this.onToggleLanMode(enabled)
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true, ...this.getLanStatusSnapshot() }))
      return
    }

    if (req.method === 'POST' && urlPath === '/firewall') {
      const state = this.getState()
      const result = await this.onConfigureFirewall(state.port)
      res.writeHead(result.ok ? 200 : 400, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ...result, ...this.getLanStatusSnapshot() }))
      return
    }

    if (req.method === 'POST' && urlPath === '/client-seen') {
      const ip = typeof body.ip === 'string' ? body.ip.slice(0, 64) : 'unknown'
      const userAgent = typeof body.userAgent === 'string' ? body.userAgent.slice(0, 120) : 'Device'
      if (ip && ip !== '127.0.0.1' && ip !== '::1') {
        this.devices.set(ip, { ip, userAgent, lastSeenAt: new Date().toISOString() })
      }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ ok: true }))
      return
    }

    if (req.method === 'POST' && urlPath === '/updates/check') {
      const out = this.onCheckUpdates ? await this.onCheckUpdates() : { ok: false, error: 'Updater unavailable' }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(out))
      return
    }

    if (req.method === 'POST' && urlPath === '/updates/download') {
      const out = this.onDownloadUpdate ? await this.onDownloadUpdate() : { ok: false, error: 'Updater unavailable' }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(out))
      return
    }

    if (req.method === 'POST' && urlPath === '/updates/install') {
      const out = this.onInstallUpdate ? await this.onInstallUpdate() : { ok: false, error: 'Updater unavailable' }
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(out))
      return
    }

    res.writeHead(404, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: 'Not found' }))
  }
}
