import {
  DEFAULT_DEV_ANDROID_API_URL,
  DEFAULT_DEV_TUNNEL_URL,
  DEFAULT_PRODUCTION_API_URL,
  extractLanApiUrlFromHostUri,
  isLoopbackOrPrivateDevUrl,
  validateApiUrl,
} from './env'

export type AndroidDeviceKind = 'android-emulator' | 'android-physical' | 'other'
export type MobileCandidateLabel = 'override' | 'emulator' | 'lan' | 'dev-tunnel' | 'env' | 'aws'

export interface MobileBackendCandidate {
  origin: string
  label: MobileCandidateLabel
  timeoutMs: number
}

export interface MobileHealthResult {
  origin: string
  label: MobileCandidateLabel
  healthy: boolean
  statusCode: number | null
  latencyMs: number
  reason: string
  database?: string
  checkedAt: string
}

export interface MobileConnectionDiagnostics {
  activeOrigin: string
  activeLabel: MobileCandidateLabel | 'fallback'
  mode: 'auto' | 'manual'
  reachable: boolean
  deviceKind: AndroidDeviceKind
  lastCheckedAt: string | null
  switchesCount: number
  candidates: MobileHealthResult[]
}

export interface DetectedRuntimeEnv {
  platformOs: string
  deviceKind: AndroidDeviceKind
  isDev: boolean
  hostUri: string | null
  extraLanApiUrl: string | null
  extraDevTunnelUrl: string | null
  extraApiUrl: string | null
}

function looksLikeEmulatorStrings(parts: (string | null | undefined)[]): boolean {
  const joined = parts.filter(Boolean).join(' ').toLowerCase()
  if (!joined) return false
  return (
    joined.includes('sdk_gphone') ||
    joined.includes('emulator') ||
    joined.includes('android sdk built for') ||
    joined.includes('goldfish') ||
    joined.includes('ranchu') ||
    joined.includes('vbox86') ||
    joined.includes('generic')
  )
}

interface NativeDeviceBridge {
  isDevice?: boolean
  modelName?: string | null
  brand?: string | null
  productName?: string | null
  manufacturer?: string | null
  defaultApiUrl?: string | null
  devTunnelUrl?: string | null
  buildLanApiUrl?: string | null
}

export async function detectRuntimeEnvironment(): Promise<DetectedRuntimeEnv> {
  const isDev =
    typeof __DEV__ !== 'undefined' ? Boolean(__DEV__) : process.env.NODE_ENV !== 'production'

  let platformOs = 'android'
  let nativeDevice: NativeDeviceBridge | undefined
  let scriptUrl: string | null = null

  try {
    const rn = await import('react-native')
    if (rn?.Platform?.OS) {
      platformOs = rn.Platform.OS
    }
    const modules = rn?.NativeModules as
      | {
          LifeFlowDevice?: NativeDeviceBridge
          SourceCode?: { scriptURL?: string }
        }
      | undefined
    nativeDevice = modules?.LifeFlowDevice
    scriptUrl =
      typeof modules?.SourceCode?.scriptURL === 'string' ? modules.SourceCode.scriptURL : null
  } catch {
    platformOs = 'node'
  }

  let deviceKind: AndroidDeviceKind = 'other'
  if (platformOs === 'android') {
    const emulatorHint = looksLikeEmulatorStrings([
      nativeDevice?.modelName,
      nativeDevice?.brand,
      nativeDevice?.productName,
      nativeDevice?.manufacturer,
    ])
    const isPhysical = nativeDevice?.isDevice !== false && !emulatorHint
    deviceKind = isPhysical ? 'android-physical' : 'android-emulator'
  }

  const hostUri = scriptUrl && !scriptUrl.startsWith('file://') ? scriptUrl : null
  const extraLanApiUrl =
    typeof nativeDevice?.buildLanApiUrl === 'string' && nativeDevice.buildLanApiUrl.trim()
      ? nativeDevice.buildLanApiUrl.trim()
      : null
  const extraDevTunnelUrl =
    typeof nativeDevice?.devTunnelUrl === 'string' && nativeDevice.devTunnelUrl.trim()
      ? nativeDevice.devTunnelUrl.trim()
      : null
  const extraApiUrl =
    typeof nativeDevice?.defaultApiUrl === 'string' && nativeDevice.defaultApiUrl.trim()
      ? nativeDevice.defaultApiUrl.trim()
      : null

  return {
    platformOs,
    deviceKind,
    isDev,
    hostUri,
    extraLanApiUrl,
    extraDevTunnelUrl,
    extraApiUrl,
  }
}

/**
 * Build prioritized backend candidates according to runtime platform:
 *  - Android Emulator:
 *      10.0.2.2:3000 -> LAN -> Dev Tunnel -> env -> AWS
 *  - Physical Android Device (NEVER uses localhost/127.0.0.1/10.0.2.2):
 *      LAN IP (Expo hostUri / configured LAN) -> Dev Tunnel -> env -> AWS
 *  - Other / Node:
 *      LAN -> Dev Tunnel -> env -> AWS
 */
export function buildMobileBackendCandidates(
  runtime: DetectedRuntimeEnv,
  overrides?: {
    envApiUrl?: string | null
    envLanUrl?: string | null
    envDevTunnelUrl?: string | null
  },
): MobileBackendCandidate[] {
  const list: MobileBackendCandidate[] = []
  const seen = new Set<string>()

  const pushCandidate = (
    rawUrl: string | null | undefined,
    label: MobileCandidateLabel,
    timeoutMs: number,
  ) => {
    const trimmed = rawUrl?.trim()
    if (!trimmed) return
    try {
      const origin = validateApiUrl(trimmed)
      const parsed = new URL(origin)
      const host = parsed.hostname.toLowerCase()

      // Physical Android devices must never resolve localhost / loopback / emulator bridge
      if (runtime.deviceKind === 'android-physical' && isLoopbackOrPrivateDevUrl(host)) {
        return
      }
      // Emulator must never use localhost / 127.0.0.1 (would refer to the emulator itself)
      if (
        runtime.deviceKind === 'android-emulator' &&
        (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0')
      ) {
        return
      }
      if (!runtime.isDev && isLoopbackOrPrivateDevUrl(host) && label !== 'emulator') {
        return
      }

      if (seen.has(origin)) return
      seen.add(origin)
      list.push({ origin, label, timeoutMs })
    } catch {
      // Ignore malformed candidate
    }
  }

  if (runtime.isDev) {
    if (runtime.deviceKind === 'android-emulator') {
      pushCandidate(DEFAULT_DEV_ANDROID_API_URL, 'emulator', 2000)
    }

    const hostUriLan = extractLanApiUrlFromHostUri(runtime.hostUri, 3000)
    pushCandidate(
      overrides?.envLanUrl ?? process.env.EXPO_PUBLIC_LAN_API_URL ?? runtime.extraLanApiUrl,
      'lan',
      2000,
    )
    pushCandidate(hostUriLan, 'lan', 2000)

    pushCandidate(
      overrides?.envDevTunnelUrl ??
        process.env.EXPO_PUBLIC_DEV_TUNNEL_URL ??
        runtime.extraDevTunnelUrl ??
        DEFAULT_DEV_TUNNEL_URL,
      'dev-tunnel',
      3500,
    )
  }

  const envUrl =
    overrides?.envApiUrl ?? process.env.EXPO_PUBLIC_API_URL ?? runtime.extraApiUrl
  const envLabel: MobileCandidateLabel =
    envUrl?.trim().replace(/\/$/, '') === DEFAULT_PRODUCTION_API_URL ? 'aws' : 'env'
  pushCandidate(envUrl, envLabel, 3500)
  pushCandidate(DEFAULT_PRODUCTION_API_URL, 'aws', 3500)

  return list
}

export async function checkMobileBackendHealth(
  candidate: MobileBackendCandidate,
  fetchImpl: typeof fetch = fetch,
): Promise<MobileHealthResult> {
  const started = Date.now()
  const checkedAt = new Date().toISOString()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), candidate.timeoutMs)

  try {
    const res = await fetchImpl(`${candidate.origin}/api/health`, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-store',
        'X-LifeFlow-Client': 'mobile',
      },
      signal: controller.signal,
    })

    const latencyMs = Date.now() - started

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location') ?? 'auth-redirect'
      return {
        origin: candidate.origin,
        label: candidate.label,
        healthy: false,
        statusCode: res.status,
        latencyMs,
        reason: `HTTP ${res.status} redirect (${location.slice(0, 80)})`,
        checkedAt,
      }
    }

    const contentType = (res.headers.get('content-type') ?? '').toLowerCase()
    if (!contentType.includes('application/json')) {
      return {
        origin: candidate.origin,
        label: candidate.label,
        healthy: false,
        statusCode: res.status,
        latencyMs,
        reason: `HTTP ${res.status} non-JSON response`,
        checkedAt,
      }
    }

    const body = (await res.json().catch(() => null)) as
      | { status?: string; database?: string }
      | null

    const healthy = res.status === 200 && body?.status === 'ok'
    return {
      origin: candidate.origin,
      label: candidate.label,
      healthy,
      statusCode: res.status,
      latencyMs,
      reason: healthy ? 'ok' : `HTTP ${res.status} status=${String(body?.status ?? 'unknown')}`,
      database: typeof body?.database === 'string' ? body.database : undefined,
      checkedAt,
    }
  } catch (err) {
    const latencyMs = Date.now() - started
    const reason =
      err instanceof Error
        ? err.name === 'AbortError'
          ? 'timeout'
          : err.message
        : String(err)
    return {
      origin: candidate.origin,
      label: candidate.label,
      healthy: false,
      statusCode: null,
      latencyMs,
      reason: reason.slice(0, 120),
      checkedAt,
    }
  } finally {
    clearTimeout(timer)
  }
}

export class MobileConnectionManager {
  private readonly customFetch?: typeof fetch
  private readonly runtimeDetector: () => Promise<DetectedRuntimeEnv>
  private readonly cacheTtlMs: number
  private readonly failoverCooldownMs: number
  private readonly listeners = new Set<(origin: string, diag: MobileConnectionDiagnostics) => void>()

  private activeOrigin: string = DEFAULT_PRODUCTION_API_URL
  private activeLabel: MobileCandidateLabel | 'fallback' = 'aws'
  private mode: 'auto' | 'manual' = 'auto'
  private manualOverrideOrigin: string | null = null
  private deviceKind: AndroidDeviceKind = 'other'
  private reachable = false
  private lastCheckedAt: string | null = null
  private lastCheckMs = 0
  private lastFailoverMs = 0
  private switchesCount = 0
  private lastResults: MobileHealthResult[] = []
  private inFlight: Promise<MobileConnectionDiagnostics> | null = null

  constructor(params?: {
    fetchImpl?: typeof fetch
    runtimeDetector?: () => Promise<DetectedRuntimeEnv>
    cacheTtlMs?: number
    failoverCooldownMs?: number
  }) {
    this.customFetch = params?.fetchImpl
    this.runtimeDetector = params?.runtimeDetector ?? detectRuntimeEnvironment
    this.cacheTtlMs = params?.cacheTtlMs ?? 60_000
    this.failoverCooldownMs = params?.failoverCooldownMs ?? 10_000
  }

  getMode(): 'auto' | 'manual' {
    return this.mode
  }

  getActiveOriginSync(): string {
    return this.manualOverrideOrigin ?? this.activeOrigin
  }

  setManualOverride(origin: string | null): void {
    if (origin) {
      this.mode = 'manual'
      this.manualOverrideOrigin = origin
      this.activeOrigin = origin
      this.activeLabel = 'override'
      this.lastCheckMs = Date.now()
    } else {
      this.mode = 'auto'
      this.manualOverrideOrigin = null
      this.lastCheckMs = 0
    }
    this.emitChange()
  }

  getDiagnostics(): MobileConnectionDiagnostics {
    return {
      activeOrigin: this.getActiveOriginSync(),
      activeLabel: this.activeLabel,
      mode: this.mode,
      reachable: this.reachable,
      deviceKind: this.deviceKind,
      lastCheckedAt: this.lastCheckedAt,
      switchesCount: this.switchesCount,
      candidates: [...this.lastResults],
    }
  }

  onConnectionChange(
    cb: (origin: string, diag: MobileConnectionDiagnostics) => void,
  ): () => void {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }

  private emitChange(): void {
    const diag = this.getDiagnostics()
    for (const listener of this.listeners) {
      try {
        listener(diag.activeOrigin, diag)
      } catch {
        // Ignore listener errors
      }
    }
  }

  async resolveBestBaseUrl(opts?: {
    force?: boolean
    excludeOrigin?: string
  }): Promise<string> {
    if (this.mode === 'manual' && this.manualOverrideOrigin && !opts?.force) {
      return this.manualOverrideOrigin
    }

    const diag = await this.selectBestBackend(opts)
    return diag.activeOrigin
  }

  async selectBestBackend(opts?: {
    force?: boolean
    excludeOrigin?: string
  }): Promise<MobileConnectionDiagnostics> {
    if (this.mode === 'manual' && this.manualOverrideOrigin && !opts?.force) {
      return this.getDiagnostics()
    }

    if (
      !opts?.force &&
      this.lastCheckMs > 0 &&
      Date.now() - this.lastCheckMs < this.cacheTtlMs &&
      this.activeOrigin !== opts?.excludeOrigin
    ) {
      return this.getDiagnostics()
    }

    if (this.inFlight) return this.inFlight

    this.inFlight = (async () => {
      const runtime = await this.runtimeDetector()
      this.deviceKind = runtime.deviceKind

      const candidates =
        this.mode === 'manual' && this.manualOverrideOrigin
          ? [{ origin: this.manualOverrideOrigin, label: 'override' as const, timeoutMs: 3500 }]
          : buildMobileBackendCandidates(runtime)

      const probeList = opts?.excludeOrigin
        ? candidates.filter((c) => c.origin !== opts.excludeOrigin)
        : candidates

      const fetchFn = this.customFetch ?? globalThis.fetch
      const results = await Promise.all(
        probeList.map((candidate) => checkMobileBackendHealth(candidate, fetchFn)),
      )

      this.lastResults = results
      this.lastCheckMs = Date.now()
      this.lastCheckedAt = new Date().toISOString()

      const winner = results.find((r) => r.healthy) ?? null
      const prevOrigin = this.activeOrigin

      if (winner) {
        this.activeOrigin = winner.origin
        this.activeLabel = winner.label
        this.reachable = true
      } else {
        this.reachable = false
        if (!opts?.excludeOrigin && this.mode === 'auto') {
          this.activeOrigin =
            candidates[candidates.length - 1]?.origin ?? DEFAULT_PRODUCTION_API_URL
          this.activeLabel = 'fallback'
        }
      }

      const summary = results
        .map((r) => `${r.label}:${r.healthy ? `ok(${r.latencyMs}ms)` : r.reason}`)
        .join(' | ')

      if (this.activeOrigin !== prevOrigin) {
        this.switchesCount += 1
        console.info(
          `[LifeFlow Mobile Connection] Switched backend -> ${this.activeOrigin} (${this.activeLabel}, device=${this.deviceKind}) [${summary}]`,
        )
        this.emitChange()
      } else {
        console.info(
          `[LifeFlow Mobile Connection] Active backend: ${this.activeOrigin} (${this.activeLabel}, reachable=${this.reachable}, device=${this.deviceKind}) [${summary}]`,
        )
      }

      return this.getDiagnostics()
    })()

    try {
      return await this.inFlight
    } finally {
      this.inFlight = null
    }
  }

  /**
   * Called strictly when a request fails at the transport layer (DNS/timeout/socket error).
   * NEVER call for HTTP 401, 403, 404, or 500.
   */
  async handleNetworkFailure(failedOrigin: string): Promise<string | null> {
    if (this.mode === 'manual') {
      return null
    }
    const now = Date.now()
    if (now - this.lastFailoverMs < this.failoverCooldownMs && this.activeOrigin !== failedOrigin) {
      return this.reachable ? this.activeOrigin : null
    }
    this.lastFailoverMs = now

    const altDiag = await this.selectBestBackend({
      force: true,
      excludeOrigin: failedOrigin,
    })
    if (altDiag.reachable && altDiag.activeOrigin !== failedOrigin) {
      return altDiag.activeOrigin
    }

    const fullDiag = await this.selectBestBackend({ force: true })
    return fullDiag.reachable ? fullDiag.activeOrigin : null
  }

  resetForTests(): void {
    this.activeOrigin = DEFAULT_PRODUCTION_API_URL
    this.activeLabel = 'aws'
    this.mode = 'auto'
    this.manualOverrideOrigin = null
    this.reachable = false
    this.lastCheckedAt = null
    this.lastCheckMs = 0
    this.lastFailoverMs = 0
    this.switchesCount = 0
    this.lastResults = []
    this.inFlight = null
  }
}

export const mobileConnectionManager = new MobileConnectionManager()
