export const DEFAULT_PRODUCTION_API_URL = 'http://172.198.128.166'
export const DEFAULT_DEV_ANDROID_API_URL = 'http://10.0.2.2:3000'
export const DEFAULT_DEV_TUNNEL_URL = 'https://45s898db-3000.inc1.devtunnels.ms'

export function isLoopbackOrPrivateDevUrl(hostname: string): boolean {
  const clean = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return (
    clean === 'localhost' ||
    clean === '127.0.0.1' ||
    clean === '::1' ||
    clean === '0.0.0.0' ||
    clean === '10.0.2.2'
  )
}

/**
 * Extract an HTTP LAN backend URL on port 3000 from an Expo hostUri
 * (e.g. "172.21.163.101:8081" -> "http://172.21.163.101:3000").
 * Ignores loopback, emulator, and remote tunnel hosts.
 */
export function extractLanApiUrlFromHostUri(
  hostUri: string | null | undefined,
  apiPort = 3000,
): string | null {
  if (!hostUri || typeof hostUri !== 'string') return null
  const trimmed = hostUri.trim()
  if (!trimmed) return null

  const normalized = trimmed.includes('://') ? trimmed : `http://${trimmed}`
  try {
    const parsed = new URL(normalized)
    const host = parsed.hostname.toLowerCase()
    if (!host || isLoopbackOrPrivateDevUrl(host)) return null
    if (
      host.endsWith('.exp.direct') ||
      host.endsWith('.ngrok.io') ||
      host.endsWith('.ngrok-free.app') ||
      host.endsWith('.devtunnels.ms')
    ) {
      return null
    }
    return `http://${host}:${apiPort}`
  } catch {
    return null
  }
}

export function validateApiUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new Error('API base URL cannot be empty.')
  }
  const parsed = new URL(trimmed)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported API URL scheme: ${parsed.protocol}`)
  }
  if (parsed.username || parsed.password) {
    throw new Error('API URL must not contain embedded credentials.')
  }
  return parsed.toString().replace(/\/$/, '')
}

export interface ApiUrlResolutionOptions {
  isDev?: boolean
  envUrl?: string | null
  runtimeOverrideUrl?: string | null
}

/**
 * Resolve the LifeFlow backend URL across development and Android release builds.
 * Release builds strictly reject accidental localhost URLs and default to
 * Azure production (http://172.198.128.166) or a configured HTTPS production domain.
 */
export function resolveApiBaseUrl(options?: ApiUrlResolutionOptions): string {
  const runtimeIsDev =
    typeof options?.isDev === 'boolean'
      ? options.isDev
      : typeof __DEV__ !== 'undefined'
        ? __DEV__
        : process.env.NODE_ENV !== 'production'

  const envUrl =
    options?.envUrl !== undefined
      ? options.envUrl?.trim()
      : process.env.LIFEFLOW_API_URL?.trim() || process.env.EXPO_PUBLIC_API_URL?.trim()

  const overrideUrl = options?.runtimeOverrideUrl?.trim()
  const rawCandidate =
    overrideUrl ||
    envUrl ||
    (runtimeIsDev ? DEFAULT_DEV_ANDROID_API_URL : DEFAULT_PRODUCTION_API_URL)

  const validated = validateApiUrl(rawCandidate)
  const parsed = new URL(validated)

  if (!runtimeIsDev && isLoopbackOrPrivateDevUrl(parsed.hostname)) {
    return DEFAULT_PRODUCTION_API_URL
  }

  return validated
}

export function isHttpsUrl(url: string): boolean {
  try {
    return new URL(url).protocol === 'https:'
  } catch {
    return false
  }
}
