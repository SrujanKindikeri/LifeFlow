import { resolveApiBaseUrl } from '../config/env'
import { secureStorage } from '../security/secureStorage'

export class ApiNetworkError extends Error {
  constructor(message = 'Unable to reach LifeFlow server.') {
    super(message)
    this.name = 'ApiNetworkError'
  }
}

export class ApiAuthError extends Error {
  readonly code?: string
  constructor(message = 'Authentication required', code?: string) {
    super(message)
    this.name = 'ApiAuthError'
    this.code = code
  }
}

export class ApiForbiddenError extends Error {
  constructor(message = 'Permission denied') {
    super(message)
    this.name = 'ApiForbiddenError'
  }
}

export class ApiHttpError extends Error {
  readonly status: number
  readonly code?: string
  readonly details?: Record<string, unknown>
  constructor(status: number, message: string, code?: string, details?: Record<string, unknown>) {
    super(message)
    this.name = 'ApiHttpError'
    this.status = status
    this.code = code
    this.details = details
  }
}

type UnauthorizedListener = (reason: 'idle_expired' | 'absolute_expired' | 'session_expired') => void

let onUnauthorizedCallback: UnauthorizedListener | null = null
let activeApiBaseUrl: string | null = null

export function setOnSessionExpiredListener(cb: UnauthorizedListener | null): void {
  onUnauthorizedCallback = cb
}

export async function getConfiguredApiBaseUrl(): Promise<string> {
  if (activeApiBaseUrl) return activeApiBaseUrl
  const override = await secureStorage.getServerOverrideUrl()
  activeApiBaseUrl = resolveApiBaseUrl({ runtimeOverrideUrl: override })
  return activeApiBaseUrl
}

export async function setConfiguredApiOverrideUrl(url: string | null): Promise<string> {
  await secureStorage.setServerOverrideUrl(url)
  activeApiBaseUrl = resolveApiBaseUrl({ runtimeOverrideUrl: url })
  return activeApiBaseUrl
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  headers?: Record<string, string>
  timeoutMs?: number
  usePendingToken?: boolean
  skipAuthVerificationOn401?: boolean
  retries?: number
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const baseUrl = await getConfiguredApiBaseUrl()
  const method = options.method ?? 'GET'
  const timeoutMs = options.timeoutMs ?? 15_000
  const maxRetries = options.retries ?? (method === 'GET' ? 2 : 0)

  const token = options.usePendingToken
    ? await secureStorage.getPendingAuthToken()
    : await secureStorage.getSessionToken()

  const headers: Record<string, string> = {
    Accept: 'application/json',
    'X-LifeFlow-Client': 'mobile',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...options.headers,
  }

  let attempt = 0
  while (true) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const res = await fetch(`${baseUrl}${path}`, {
        method,
        headers,
        body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
        signal: controller.signal,
      })

      clearTimeout(timer)

      const rawText = await res.text()
      let data: Record<string, unknown> = {}
      if (rawText) {
        try {
          data = JSON.parse(rawText) as Record<string, unknown>
        } catch {
          data = {}
        }
      }

      // Persist opaque refreshed/created session tokens in SecureStore automatically
      if (res.ok && typeof data.sessionToken === 'string' && data.sessionToken) {
        if (data.twoFactorRequired) {
          await secureStorage.setPendingAuthToken(data.sessionToken)
        } else {
          await secureStorage.setSessionToken(data.sessionToken)
          await secureStorage.clearPendingAuthToken()
        }
      }

      if (res.status === 401) {
        const msg = String(data.error ?? 'Session expired. Please sign in again.')
        if (!options.skipAuthVerificationOn401 && !options.usePendingToken && token) {
          await verifyRemoteSessionAndNotify()
        }
        throw new ApiAuthError(msg, typeof data.code === 'string' ? data.code : undefined)
      }

      if (res.status === 403) {
        throw new ApiForbiddenError(String(data.error ?? 'Access denied'))
      }

      // Retry transient 502/503/504 errors cleanly for idempotent requests
      if (res.status >= 502 && res.status <= 504 && attempt < maxRetries) {
        attempt += 1
        await sleep(500 * Math.pow(2, attempt - 1))
        continue
      }

      if (!res.ok) {
        throw new ApiHttpError(
          res.status,
          String(data.error ?? `Request failed (HTTP ${res.status})`),
          typeof data.code === 'string' ? data.code : undefined,
          data,
        )
      }

      return data as T
    } catch (err) {
      clearTimeout(timer)
      if (
        err instanceof ApiAuthError ||
        err instanceof ApiForbiddenError ||
        err instanceof ApiHttpError
      ) {
        throw err
      }

      if (attempt < maxRetries) {
        attempt += 1
        await sleep(500 * Math.pow(2, attempt - 1))
        continue
      }

      throw new ApiNetworkError(
        err instanceof Error && err.name === 'AbortError'
          ? 'Connection timed out. Check your internet connection.'
          : 'Network unavailable. Changes stay saved safely offline.',
      )
    }
  }
}

let verifying401InFlight: Promise<void> | null = null

async function verifyRemoteSessionAndNotify(): Promise<void> {
  if (verifying401InFlight) return verifying401InFlight
  verifying401InFlight = (async () => {
    try {
      const status = await apiRequest<{ active?: boolean; reason?: string }>(
        '/api/auth/session-status',
        { method: 'GET', skipAuthVerificationOn401: true, retries: 0 },
      )
      if (status.active === false) {
        await secureStorage.clearAuthCredentials()
        const reason =
          status.reason === 'absolute_expired'
            ? 'absolute_expired'
            : status.reason === 'idle_expired'
              ? 'idle_expired'
              : 'session_expired'
        onUnauthorizedCallback?.(reason)
      }
    } catch {
      // Network offline or transient 5xx — never force logout on transient error
    } finally {
      verifying401InFlight = null
    }
  })()
  return verifying401InFlight
}
