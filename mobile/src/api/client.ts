import { resolveApiBaseUrl } from '../config/env'
import {
  mobileConnectionManager,
  type MobileConnectionDiagnostics,
} from '../config/connectionManager'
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
type ConsentRequiredListener = () => void

let onUnauthorizedCallback: UnauthorizedListener | null = null
let onConsentRequiredCallback: ConsentRequiredListener | null = null
let activeApiBaseUrl: string | null = null

mobileConnectionManager.onConnectionChange((nextOrigin) => {
  activeApiBaseUrl = nextOrigin
})

export function setOnSessionExpiredListener(cb: UnauthorizedListener | null): void {
  onUnauthorizedCallback = cb
}

export function setOnConsentRequiredListener(cb: ConsentRequiredListener | null): void {
  onConsentRequiredCallback = cb
}

function notifyIfConsentRequired(data: unknown): void {
  if (!data || typeof data !== 'object') return
  const record = data as Record<string, unknown>
  const nestedError =
    record.error && typeof record.error === 'object'
      ? (record.error as Record<string, unknown>)
      : null
  const code =
    typeof record.code === 'string'
      ? record.code
      : typeof nestedError?.code === 'string'
        ? nestedError.code
        : undefined
  if (code === 'LEGAL_CONSENT_REQUIRED') {
    onConsentRequiredCallback?.()
  }
}

export async function getConfiguredApiBaseUrl(): Promise<string> {
  if (activeApiBaseUrl) return activeApiBaseUrl
  const override = await secureStorage.getServerOverrideUrl()
  if (override?.trim()) {
    const resolvedOverride = resolveApiBaseUrl({ runtimeOverrideUrl: override })
    mobileConnectionManager.setManualOverride(resolvedOverride)
    activeApiBaseUrl = resolvedOverride
    return resolvedOverride
  }
  mobileConnectionManager.setManualOverride(null)
  activeApiBaseUrl = await mobileConnectionManager.resolveBestBaseUrl()
  return activeApiBaseUrl
}

export async function setConfiguredApiOverrideUrl(url: string | null): Promise<string> {
  await secureStorage.setServerOverrideUrl(url)
  if (url?.trim()) {
    const resolved = resolveApiBaseUrl({ runtimeOverrideUrl: url })
    mobileConnectionManager.setManualOverride(resolved)
    activeApiBaseUrl = resolved
    return resolved
  }
  mobileConnectionManager.setManualOverride(null)
  activeApiBaseUrl = await mobileConnectionManager.resolveBestBaseUrl({ force: true })
  return activeApiBaseUrl
}

export async function refreshBackendConnection(): Promise<MobileConnectionDiagnostics> {
  const override = await secureStorage.getServerOverrideUrl()
  if (override?.trim()) {
    const resolved = resolveApiBaseUrl({ runtimeOverrideUrl: override })
    mobileConnectionManager.setManualOverride(resolved)
    activeApiBaseUrl = resolved
    return mobileConnectionManager.selectBestBackend({ force: true })
  }
  mobileConnectionManager.setManualOverride(null)
  const diag = await mobileConnectionManager.selectBestBackend({ force: true })
  activeApiBaseUrl = diag.activeOrigin
  return diag
}

export function getBackendConnectionDiagnostics(): MobileConnectionDiagnostics {
  return mobileConnectionManager.getDiagnostics()
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  headers?: Record<string, string>
  timeoutMs?: number
  usePendingToken?: boolean
  skipAuthVerificationOn401?: boolean
  retries?: number
  _retriedAfterRefresh?: boolean
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms))
}

export async function apiRequest<T = Record<string, unknown>>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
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

  let currentBaseUrl = await getConfiguredApiBaseUrl()
  let failoverAttempted = false
  let attempt = 0
  while (true) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const res = await fetch(`${currentBaseUrl}${path}`, {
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

      // Persist opaque refreshed/created session & refresh tokens in SecureStore automatically
      if (res.ok && typeof data.sessionToken === 'string' && data.sessionToken) {
        if (data.twoFactorRequired) {
          await secureStorage.setPendingAuthToken(data.sessionToken)
        } else {
          await secureStorage.setSessionToken(data.sessionToken)
          await secureStorage.clearPendingAuthToken()
        }
      }
      if (res.ok && !data.twoFactorRequired && typeof data.refreshToken === 'string' && data.refreshToken) {
        await secureStorage.setRefreshToken(data.refreshToken)
      }

      if (res.status === 401) {
        if (!options.skipAuthVerificationOn401 && !options.usePendingToken && !options._retriedAfterRefresh) {
          const refreshed = await tryRefreshMobileSession()
          if (refreshed) {
            return apiRequest<T>(path, { ...options, _retriedAfterRefresh: true })
          }
        }
        const msg = String(data.error ?? 'Session expired. Please sign in again.')
        if (!options.skipAuthVerificationOn401 && !options.usePendingToken && token) {
          await verifyRemoteSessionAndNotify()
        }
        throw new ApiAuthError(msg, typeof data.code === 'string' ? data.code : undefined)
      }

      if (res.status === 403) {
        notifyIfConsentRequired(data)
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

      // Only fail over on transport/network errors (never on 401/403/404/500).
      if (!failoverAttempted && mobileConnectionManager.getMode() === 'auto') {
        failoverAttempted = true
        const nextUrl = await mobileConnectionManager
          .handleNetworkFailure(currentBaseUrl)
          .catch(() => null)
        if (nextUrl && nextUrl !== currentBaseUrl) {
          currentBaseUrl = nextUrl
          activeApiBaseUrl = nextUrl
          attempt = 0
          continue
        }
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
let refreshingInFlight: Promise<boolean> | null = null

export async function tryRefreshMobileSession(): Promise<boolean> {
  if (refreshingInFlight) return refreshingInFlight
  refreshingInFlight = (async () => {
    try {
      const refreshToken = await secureStorage.getRefreshToken()
      if (!refreshToken) return false
      const baseUrl = await getConfiguredApiBaseUrl()
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 12_000)
      try {
        const res = await fetch(`${baseUrl}/api/auth/refresh`, {
          method: 'POST',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
            'X-LifeFlow-Client': 'mobile',
          },
          body: JSON.stringify({ refreshToken }),
          signal: controller.signal,
        })
        clearTimeout(timer)
        const raw = await res.text()
        let data: Record<string, unknown> = {}
        if (raw) {
          try {
            data = JSON.parse(raw) as Record<string, unknown>
          } catch {
            data = {}
          }
        }
        if (res.ok) {
          if (typeof data.sessionToken === 'string' && data.sessionToken) {
            await secureStorage.setSessionToken(data.sessionToken)
          }
          if (typeof data.refreshToken === 'string' && data.refreshToken) {
            await secureStorage.setRefreshToken(data.refreshToken)
          }
          return true
        }
        if (res.status === 401) {
          await secureStorage.clearRefreshToken()
        }
        return false
      } catch {
        clearTimeout(timer)
        return false
      }
    } finally {
      refreshingInFlight = null
    }
  })()
  return refreshingInFlight
}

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

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer)
  let result = ''
  const len = bytes.length
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i]
    const b1 = i + 1 < len ? bytes[i + 1] : 0
    const b2 = i + 2 < len ? bytes[i + 2] : 0
    const triplet = (b0 << 16) | (b1 << 8) | b2
    result += BASE64_CHARS[(triplet >> 18) & 0x3f]
    result += BASE64_CHARS[(triplet >> 12) & 0x3f]
    result += i + 1 < len ? BASE64_CHARS[(triplet >> 6) & 0x3f] : '='
    result += i + 2 < len ? BASE64_CHARS[triplet & 0x3f] : '='
  }
  return result
}

export async function apiMultipartUpload<T = Record<string, unknown>>(
  path: string,
  formData: FormData,
  extraHeaders?: Record<string, string>,
): Promise<T> {
  const token = await secureStorage.getSessionToken()
  const baseUrl = await getConfiguredApiBaseUrl()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 45_000)

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'X-LifeFlow-Client': 'mobile',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...extraHeaders,
      },
      body: formData,
      signal: controller.signal,
    })
    clearTimeout(timer)
    const raw = await res.text()
    let data: Record<string, unknown> = {}
    if (raw) {
      try {
        data = JSON.parse(raw) as Record<string, unknown>
      } catch {
        data = {}
      }
    }
    if (res.status === 401) {
      if (token) await verifyRemoteSessionAndNotify()
      throw new ApiAuthError(String(data.error ?? 'Session expired. Please sign in again.'))
    }
    if (res.status === 403) {
      notifyIfConsentRequired(data)
      throw new ApiForbiddenError(String(data.error ?? 'Access denied'))
    }
    if (!res.ok) {
      throw new ApiHttpError(
        res.status,
        String(data.error ?? `Upload failed (HTTP ${res.status})`),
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
    throw new ApiNetworkError(
      err instanceof Error && err.name === 'AbortError'
        ? 'Upload timed out. Check your connection.'
        : 'Network unavailable while uploading.',
    )
  }
}

export async function apiDownloadBase64(
  path: string,
  extraHeaders?: Record<string, string>,
  useAdminToken = false,
): Promise<{ base64: string; contentType: string; filename: string | null }> {
  const token = useAdminToken
    ? await secureStorage.getAdminSessionToken()
    : await secureStorage.getSessionToken()
  const baseUrl = await getConfiguredApiBaseUrl()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 45_000)

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method: 'GET',
      headers: {
        'X-LifeFlow-Client': 'mobile',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...extraHeaders,
      },
      signal: controller.signal,
    })
    clearTimeout(timer)

    if (!res.ok) {
      const text = await res.text().catch(() => '')
      let errData: Record<string, unknown> = {}
      try {
        errData = JSON.parse(text) as Record<string, unknown>
      } catch {
        errData = {}
      }
      if (res.status === 401) {
        if (token) await verifyRemoteSessionAndNotify()
        throw new ApiAuthError(String(errData.error ?? 'Session expired.'))
      }
      if (res.status === 403) {
        throw new ApiForbiddenError(String(errData.error ?? 'Access denied'))
      }
      throw new ApiHttpError(
        res.status,
        String(errData.error ?? `Download failed (HTTP ${res.status})`),
        typeof errData.code === 'string' ? errData.code : undefined,
        errData,
      )
    }

    const buf = await res.arrayBuffer()
    const contentType = res.headers.get('content-type') || 'application/octet-stream'
    const disposition = res.headers.get('content-disposition') || ''
    const match = /filename="?([^";\n]+)"?/i.exec(disposition)
    return {
      base64: arrayBufferToBase64(buf),
      contentType,
      filename: match?.[1] ?? null,
    }
  } catch (err) {
    clearTimeout(timer)
    if (
      err instanceof ApiAuthError ||
      err instanceof ApiForbiddenError ||
      err instanceof ApiHttpError
    ) {
      throw err
    }
    throw new ApiNetworkError('Unable to download file from LifeFlow server.')
  }
}

export async function adminApiRequest<T = Record<string, unknown>>(
  path: string,
  options: Omit<ApiRequestOptions, 'usePendingToken' | 'skipAuthVerificationOn401'> = {},
): Promise<T> {
  const method = options.method ?? 'GET'
  const timeoutMs = options.timeoutMs ?? 20_000
  const token = await secureStorage.getAdminSessionToken()
  if (!token) {
    throw new ApiAuthError('Admin authentication required', 'ADMIN_UNAUTHENTICATED')
  }

  const baseUrl = await getConfiguredApiBaseUrl()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const res = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Accept: 'application/json',
        'X-LifeFlow-Client': 'mobile',
        Authorization: `Bearer ${token}`,
        ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller.signal,
    })
    clearTimeout(timer)

    const raw = await res.text()
    let data: Record<string, unknown> = {}
    if (raw) {
      try {
        data = JSON.parse(raw) as Record<string, unknown>
      } catch {
        data = {}
      }
    }

    if (res.status === 401) {
      await secureStorage.clearAdminCredentials()
      throw new ApiAuthError(
        extractAdminErrorMessage(data, 'Admin session expired.'),
        'ADMIN_SESSION_EXPIRED',
      )
    }

    if (res.status === 403) {
      notifyIfConsentRequired(data)
      throw new ApiForbiddenError(extractAdminErrorMessage(data, 'Insufficient admin privileges.'))
    }

    if (!res.ok) {
      throw new ApiHttpError(
        res.status,
        extractAdminErrorMessage(data, `Admin request failed (HTTP ${res.status})`),
        undefined,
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
    throw new ApiNetworkError('Unable to reach LifeFlow Admin Command Center.')
  }
}

function extractAdminErrorMessage(data: Record<string, unknown>, fallback: string): string {
  if (typeof data.error === 'string' && data.error) return data.error
  if (data.error && typeof data.error === 'object' && 'message' in data.error) {
    const msg = (data.error as { message?: unknown }).message
    if (typeof msg === 'string' && msg) return msg
  }
  return fallback
}
