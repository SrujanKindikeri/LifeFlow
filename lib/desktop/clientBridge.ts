'use client'

export interface DesktopAppInfo {
  isDesktop: boolean
  version: string
  platform: string
  isPackaged: boolean
}

export interface DesktopUpdateBridgeState {
  desktopManaged: boolean
  status: 'idle' | 'checking' | 'available' | 'not-available' | 'downloading' | 'downloaded' | 'error'
  isPackaged: boolean
  currentVersion: string | null
  availableVersion: string | null
  releaseNotes?: string | null
  downloadPercent: number
  error: string | null
  lastCheckedAt?: string | null
}

export interface DesktopLanBridgeStatus {
  desktopManaged: boolean
  lanModeEnabled: boolean
  port: number
  primaryLanIp: string | null
  lanUrl: string | null
  allLanUrls: string[]
  firewallConfigured: boolean
  backendRunning: boolean
}

export interface DesktopLanTestResult extends DesktopLanBridgeStatus {
  ok: boolean
  reachableUrl?: string
  latencyMs?: number
  error?: string | null
}

interface LifeflowDesktopWindowApi {
  getAppInfo?: () => Promise<DesktopAppInfo>
  updates?: {
    getState: () => Promise<DesktopUpdateBridgeState>
    check: () => Promise<DesktopUpdateBridgeState>
    download: () => Promise<DesktopUpdateBridgeState>
    install: () => Promise<{ ok: boolean; error?: string }>
    onStateChange?: (listener: (state: DesktopUpdateBridgeState) => void) => () => void
  }
  lan?: {
    getStatus: () => Promise<DesktopLanBridgeStatus>
    toggle: (enabled: boolean) => Promise<DesktopLanBridgeStatus>
    configureFirewall: () => Promise<{ ok: boolean; message: string } & DesktopLanBridgeStatus>
    testConnection: () => Promise<DesktopLanTestResult>
  }
  entertainment?: {
    selectLocalMovie: () => Promise<{
      canceled: boolean
      fileName?: string
      fileSize?: number
      sha256?: string
      localStreamUrl?: string
    }>
    selectLocalMusic?: () => Promise<{
      canceled: boolean
      tracks: Array<{
        trackKey: string
        fileName: string
        fileSize: number
        mimeType: string
        localStreamUrl?: string
        missing?: boolean
      }>
    }>
    loadLocalMusicLibrary?: () => Promise<
      Array<{
        trackKey: string
        fileName: string
        fileSize: number
        mimeType: string
        localStreamUrl?: string
        missing?: boolean
      }>
    >
    removeLocalMusicTrack?: (trackKey: string) => Promise<{ ok: boolean }>
  }
}

export function getElectronDesktopBridge(): LifeflowDesktopWindowApi | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as { lifeflowDesktop?: LifeflowDesktopWindowApi }
  return w.lifeflowDesktop ?? null
}

export function isElectronRenderer(): boolean {
  if (typeof navigator === 'undefined') return false
  return navigator.userAgent.includes('Electron') || Boolean(getElectronDesktopBridge())
}

export async function fetchDesktopUpdateState(): Promise<DesktopUpdateBridgeState> {
  const bridge = getElectronDesktopBridge()
  if (bridge?.updates?.getState) {
    try {
      return await bridge.updates.getState()
    } catch {
      // fall through to HTTP fallback
    }
  }
  const res = await fetch('/api/desktop/updates', {
    cache: 'no-store',
    signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(6_000)
      : undefined,
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string }
    throw new Error(err.error || `Desktop update status returned HTTP ${res.status}`)
  }
  return (await res.json()) as DesktopUpdateBridgeState
}

export async function runDesktopUpdateAction(
  action: 'check' | 'download' | 'install',
): Promise<DesktopUpdateBridgeState | { ok: boolean; error?: string }> {
  const bridge = getElectronDesktopBridge()
  if (bridge?.updates) {
    if (action === 'check') return await bridge.updates.check()
    if (action === 'download') return await bridge.updates.download()
    return await bridge.updates.install()
  }
  const res = await fetch('/api/desktop/updates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action }),
    signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
      ? AbortSignal.timeout(20_000)
      : undefined,
  })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
  if (!res.ok) {
    throw new Error(typeof json.error === 'string' ? json.error : `Failed to ${action} update`)
  }
  return json as unknown as DesktopUpdateBridgeState
}
