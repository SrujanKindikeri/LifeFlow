export const DEFAULT_PRODUCTION_API_URL = 'http://52.65.104.110'
export const DEFAULT_DEV_ANDROID_API_URL = 'http://10.0.2.2:3000'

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
 * AWS production (http://52.65.104.110) or a configured HTTPS production domain.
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
      : process.env.EXPO_PUBLIC_API_URL?.trim()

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
