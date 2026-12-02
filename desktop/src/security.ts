export type NavigationDecision =
  | { action: 'allow-internal'; url: string }
  | { action: 'open-external'; url: string }
  | { action: 'block'; reason: string }

export interface DesktopWebPreferencesConfig {
  preload: string
  contextIsolation: true
  nodeIntegration: false
  nodeIntegrationInWorker: false
  nodeIntegrationInSubFrames: false
  sandbox: true
  webSecurity: true
  allowRunningInsecureContent: false
  webviewTag: false
  spellcheck: boolean
  partition: string
}

export const DESKTOP_PARTITION = 'persist:lifeflow'

/**
 * Validate an HTTP or HTTPS URL configured for the LifeFlow server.
 * Rejects embedded credentials and non-HTTP(S) schemes.
 */
export function parseAllowedHttpUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new Error('LifeFlow Desktop app URL cannot be empty.')
  }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`Invalid LifeFlow Desktop URL: "${trimmed}"`)
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported protocol "${parsed.protocol}" for LifeFlow Desktop URL.`)
  }

  if (parsed.username || parsed.password) {
    throw new Error('LifeFlow Desktop URL must not contain embedded credentials.')
  }

  return parsed
}

/**
 * Determine how Electron should handle a navigation or popup target URL.
 * Only same-origin HTTP(S) URLs stay inside the desktop BrowserWindow.
 * Safe external HTTPS/HTTP/mailto links are routed to the OS browser.
 * Dangerous schemes (javascript:, data:, file:, vbscript:, etc.) are blocked.
 */
export function classifyNavigationTarget(
  targetUrl: string,
  appOrigin: string,
): NavigationDecision {
  if (!targetUrl || typeof targetUrl !== 'string') {
    return { action: 'block', reason: 'Empty URL' }
  }

  let parsed: URL
  try {
    parsed = new URL(targetUrl)
  } catch {
    return { action: 'block', reason: 'Malformed URL' }
  }

  if (parsed.protocol === 'mailto:') {
    return { action: 'open-external', url: parsed.toString() }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { action: 'block', reason: `Blocked scheme: ${parsed.protocol}` }
  }

  if (parsed.origin === appOrigin) {
    return { action: 'allow-internal', url: parsed.toString() }
  }

  return { action: 'open-external', url: parsed.toString() }
}

/**
 * Hardened Electron BrowserWindow WebPreferences:
 * - contextIsolation enabled
 * - nodeIntegration disabled
 * - Chromium sandbox enabled
 * - webviewTag disabled
 * - webSecurity enabled
 * - persistent Chromium partition for cookie/session continuity
 */
export function getBrowserWindowWebPreferences(
  preloadPath: string,
): DesktopWebPreferencesConfig {
  return {
    preload: preloadPath,
    contextIsolation: true,
    nodeIntegration: false,
    nodeIntegrationInWorker: false,
    nodeIntegrationInSubFrames: false,
    sandbox: true,
    webSecurity: true,
    allowRunningInsecureContent: false,
    webviewTag: false,
    spellcheck: true,
    partition: DESKTOP_PARTITION,
  }
}
