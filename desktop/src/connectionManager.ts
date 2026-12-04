import {
  DEFAULT_PRODUCTION_APP_URL,
  type DesktopBackendCandidate,
  type DesktopCandidateLabel,
} from './config'

export interface BackendHealthResult {
  origin: string
  label: DesktopCandidateLabel
  healthy: boolean
  statusCode: number | null
  latencyMs: number
  reason: string
  database?: string
  checkedAt: string
}

export interface DesktopConnectionDiagnostics {
  activeOrigin: string
  activeLabel: DesktopCandidateLabel | 'fallback'
  reachable: boolean
  lastCheckedAt: string | null
  switchesCount: number
  candidates: BackendHealthResult[]
}

/**
 * Probe `<origin>/api/health` without following redirects (`redirect: 'manual'`).
 * A candidate is healthy ONLY when:
 *  - HTTP status === 200
 *  - Content-Type includes application/json
 *  - JSON payload has `status === 'ok'` (confirms LifeFlow API + DB readiness)
 *
 * This rejects 302 GitHub auth redirects (private Dev Tunnels), 502 nginx pages,
 * and 503 DB-disconnected backends cleanly.
 */
export async function checkDesktopBackendHealth(
  candidate: DesktopBackendCandidate,
  fetchImpl: typeof fetch = fetch,
): Promise<BackendHealthResult> {
  const started = Date.now()
  const checkedAt = new Date().toISOString()

  try {
    const res = await fetchImpl(`${candidate.origin}/api/health`, {
      method: 'GET',
      redirect: 'manual',
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-store',
        'X-LifeFlow-Client': 'desktop',
      },
      signal: AbortSignal.timeout(candidate.timeoutMs),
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
    const msg =
      err instanceof Error
        ? err.name === 'TimeoutError' || err.name === 'AbortError'
          ? 'timeout'
          : (err.cause as { code?: string } | undefined)?.code || err.message
        : String(err)
    return {
      origin: candidate.origin,
      label: candidate.label,
      healthy: false,
      statusCode: null,
      latencyMs,
      reason: msg.slice(0, 120),
      checkedAt,
    }
  }
}

export class DesktopConnectionManager {
  private readonly candidates: DesktopBackendCandidate[]
  private readonly fallbackOrigin: string
  private readonly customFetch?: typeof fetch
  private readonly cacheTtlMs: number
  private readonly failoverCooldownMs: number
  private readonly listeners = new Set<(origin: string, diag: DesktopConnectionDiagnostics) => void>()

  private activeOrigin: string
  private activeLabel: DesktopCandidateLabel | 'fallback' = 'fallback'
  private reachable = false
  private lastCheckedAt: string | null = null
  private lastCheckMs = 0
  private lastFailoverMs = 0
  private switchesCount = 0
  private lastResults: BackendHealthResult[] = []
  private inFlight: Promise<DesktopConnectionDiagnostics> | null = null

  constructor(params: {
    candidates: DesktopBackendCandidate[]
    fallbackOrigin?: string
    fetchImpl?: typeof fetch
    cacheTtlMs?: number
    failoverCooldownMs?: number
  }) {
    this.candidates = params.candidates
    this.fallbackOrigin = (
      params.fallbackOrigin ??
      params.candidates[params.candidates.length - 1]?.origin ??
      DEFAULT_PRODUCTION_APP_URL
    ).replace(/\/$/, '')
    this.activeOrigin = this.fallbackOrigin
    this.customFetch = params.fetchImpl
    this.cacheTtlMs = params.cacheTtlMs ?? 60_000
    this.failoverCooldownMs = params.failoverCooldownMs ?? 10_000
  }

  getActiveOrigin(): string {
    return this.activeOrigin
  }

  getDiagnostics(): DesktopConnectionDiagnostics {
    return {
      activeOrigin: this.activeOrigin,
      activeLabel: this.activeLabel,
      reachable: this.reachable,
      lastCheckedAt: this.lastCheckedAt,
      switchesCount: this.switchesCount,
      candidates: [...this.lastResults],
    }
  }

  onOriginChange(
    cb: (origin: string, diag: DesktopConnectionDiagnostics) => void,
  ): () => void {
    this.listeners.add(cb)
    return () => {
      this.listeners.delete(cb)
    }
  }

  async ensureFresh(opts?: { maxAgeMs?: number }): Promise<DesktopConnectionDiagnostics> {
    const ttl = opts?.maxAgeMs ?? this.cacheTtlMs
    if (this.lastCheckMs > 0 && Date.now() - this.lastCheckMs < ttl) {
      return this.getDiagnostics()
    }
    return this.selectBestBackend()
  }

  async selectBestBackend(opts?: {
    force?: boolean
    excludeOrigin?: string
  }): Promise<DesktopConnectionDiagnostics> {
    const force = Boolean(opts?.force)
    if (
      !force &&
      this.lastCheckMs > 0 &&
      Date.now() - this.lastCheckMs < this.cacheTtlMs &&
      this.activeOrigin !== opts?.excludeOrigin
    ) {
      return this.getDiagnostics()
    }

    if (this.inFlight) return this.inFlight

    this.inFlight = (async () => {
      const probeList = opts?.excludeOrigin
        ? this.candidates.filter((c) => c.origin !== opts.excludeOrigin)
        : this.candidates

      const fetchFn = this.customFetch ?? globalThis.fetch
      const results = await Promise.all(
        probeList.map((candidate) => checkDesktopBackendHealth(candidate, fetchFn)),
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
        if (!opts?.excludeOrigin) {
          this.activeOrigin = this.fallbackOrigin
          this.activeLabel = 'fallback'
        }
      }

      const diag = this.getDiagnostics()
      const summary = results
        .map((r) => `${r.label}:${r.healthy ? `ok(${r.latencyMs}ms)` : r.reason}`)
        .join(' | ')

      if (this.activeOrigin !== prevOrigin) {
        this.switchesCount += 1
        console.info(
          `[LifeFlow Connection] Switched backend -> ${this.activeOrigin} (${this.activeLabel}) [${summary}]`,
        )
        for (const listener of this.listeners) {
          try {
            listener(this.activeOrigin, diag)
          } catch {
            // Listener failure must never crash connection selection
          }
        }
      } else {
        console.info(
          `[LifeFlow Connection] Active backend: ${this.activeOrigin} (${this.activeLabel}, reachable=${this.reachable}) [${summary}]`,
        )
      }

      return diag
    })()

    try {
      return await this.inFlight
    } finally {
      this.inFlight = null
    }
  }

  /**
   * Invoked strictly on transport/network failures (timeout, ECONNREFUSED, DNS, socket drop).
   * NEVER invoke for HTTP 401, 403, 404, or 500 responses.
   */
  async handleNetworkFailure(failedOrigin: string): Promise<string | null> {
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

    // Re-probe all candidates (the failed origin might be the only backend and just restarted)
    const fullDiag = await this.selectBestBackend({ force: true })
    return fullDiag.reachable ? fullDiag.activeOrigin : null
  }
}
