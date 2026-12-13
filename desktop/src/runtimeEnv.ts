import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

export interface SafeStorageLike {
  isEncryptionAvailable: () => boolean
  encryptString: (plainText: string) => Buffer
  decryptString: (encrypted: Buffer) => string
}

export interface DesktopRuntimeSettings {
  port: number
  lanModeEnabled: boolean
  firewallConfigured: boolean
  mongoUriConfigured?: boolean
  smtpConfigured?: boolean
  aiConfigured?: boolean
}

export const DEFAULT_LOCAL_BACKEND_PORT = 43921

const RUNTIME_ENV_KEYS = [
  'MONGODB_URI',
  'MONGODB_DB_NAME',
  'SESSION_SECRET',
  'ADMIN_SESSION_SECRET',
  'TOTP_ENCRYPTION_KEY',
  'ENCRYPTION_KEY',
  'CRON_SECRET',
  'SCHEDULER_SECRET',
  'EMAIL_PROVIDER',
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_SECURE',
  'SMTP_USER',
  'SMTP_PASSWORD',
  'EMAIL_FROM',
  'GEMINI_API_KEY',
  'OPENAI_API_KEY',
  'LIFEFLOW_AI_PROVIDER',
  'LIFEFLOW_AI_MODEL',
] as const

export function getRuntimeSettingsPath(userDataDir: string): string {
  return path.join(userDataDir, 'desktop-runtime-settings.json')
}

export function getEncryptedEnvPath(userDataDir: string): string {
  return path.join(userDataDir, 'runtime-env.enc')
}

export function loadDesktopRuntimeSettings(userDataDir: string): DesktopRuntimeSettings {
  const filePath = getRuntimeSettingsPath(userDataDir)
  try {
    if (fs.existsSync(filePath)) {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Partial<DesktopRuntimeSettings>
      const port = Number(parsed.port)
      return {
        port: Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : DEFAULT_LOCAL_BACKEND_PORT,
        lanModeEnabled: Boolean(parsed.lanModeEnabled),
        firewallConfigured: Boolean(parsed.firewallConfigured),
      }
    }
  } catch {
    // Fall back to safe defaults on malformed file
  }
  return {
    port: DEFAULT_LOCAL_BACKEND_PORT,
    lanModeEnabled: false,
    firewallConfigured: false,
  }
}

export function saveDesktopRuntimeSettings(
  userDataDir: string,
  next: Partial<DesktopRuntimeSettings>
): DesktopRuntimeSettings {
  const current = loadDesktopRuntimeSettings(userDataDir)
  const merged: DesktopRuntimeSettings = {
    port:
      next.port !== undefined && Number.isInteger(next.port) && next.port >= 1024 && next.port <= 65535
        ? next.port
        : current.port,
    lanModeEnabled: next.lanModeEnabled !== undefined ? Boolean(next.lanModeEnabled) : current.lanModeEnabled,
    firewallConfigured:
      next.firewallConfigured !== undefined ? Boolean(next.firewallConfigured) : current.firewallConfigured,
  }
  fs.mkdirSync(userDataDir, { recursive: true })
  fs.writeFileSync(getRuntimeSettingsPath(userDataDir), JSON.stringify(merged, null, 2), 'utf8')
  return merged
}

/**
 * Parse a .env file into key-value pairs without mutating process.env.
 */
export function parseEnvFile(filePath: string): Record<string, string> {
  const out: Record<string, string> = {}
  if (!fs.existsSync(filePath)) return out
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const eq = trimmed.indexOf('=')
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let val = trimmed.slice(eq + 1).trim()
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1)
    }
    if (key) out[key] = val
  }
  return out
}

/**
 * Persist backend secrets (MongoDB Atlas URI, Gmail SMTP, AI keys, session secrets)
 * inside userData encrypted with Electron safeStorage (DPAPI on Windows).
 */
export function saveEncryptedRuntimeEnv(
  userDataDir: string,
  envMap: Record<string, string>,
  safeStorage?: SafeStorageLike
): void {
  const filtered: Record<string, string> = {}
  for (const k of RUNTIME_ENV_KEYS) {
    const v = envMap[k]?.trim()
    if (v) filtered[k] = v
  }
  fs.mkdirSync(userDataDir, { recursive: true })
  const payload = JSON.stringify(filtered)
  const target = getEncryptedEnvPath(userDataDir)
  if (safeStorage && safeStorage.isEncryptionAvailable()) {
    const enc = safeStorage.encryptString(payload)
    fs.writeFileSync(target, enc)
  } else {
    fs.writeFileSync(target, Buffer.from(payload, 'utf8'))
  }
}

export function loadEncryptedRuntimeEnv(
  userDataDir: string,
  safeStorage?: SafeStorageLike
): Record<string, string> {
  const target = getEncryptedEnvPath(userDataDir)
  try {
    if (!fs.existsSync(target)) return {}
    const buf = fs.readFileSync(target)
    const raw =
      safeStorage && safeStorage.isEncryptionAvailable()
        ? safeStorage.decryptString(buf)
        : buf.toString('utf8')
    const parsed = JSON.parse(raw) as Record<string, unknown>
    const out: Record<string, string> = {}
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string' && v.trim()) out[k] = v.trim()
    }
    return out
  } catch {
    return {}
  }
}

/**
 * Resolve runtime backend environment variables for the local Next.js server:
 * Priority:
 *  1. Encrypted userData store (runtime-env.enc)
 *  2. Current process.env (e.g. dev mode)
 *  3. Local .env.local (ONLY in non-packaged development mode)
 */
export function resolveBackendRuntimeEnv(params: {
  userDataDir: string
  isPackaged: boolean
  safeStorage?: SafeStorageLike
  devEnvPath?: string
}): Record<string, string> {
  const merged: Record<string, string> = {}

  if (!params.isPackaged) {
    const devPath = params.devEnvPath ?? path.join(process.cwd(), '.env.local')
    const fromDevFile = parseEnvFile(devPath)
    for (const k of RUNTIME_ENV_KEYS) {
      if (fromDevFile[k]) merged[k] = fromDevFile[k]
    }
  }

  for (const k of RUNTIME_ENV_KEYS) {
    const v = process.env[k]?.trim()
    if (v) merged[k] = v
  }

  const stored = loadEncryptedRuntimeEnv(params.userDataDir, params.safeStorage)
  for (const k of RUNTIME_ENV_KEYS) {
    if (stored[k]) merged[k] = stored[k]
  }

  // Also check optional userData/backend.env (for IT/admin provisioning without dev tools)
  const userBackendEnv = parseEnvFile(path.join(params.userDataDir, 'backend.env'))
  for (const k of RUNTIME_ENV_KEYS) {
    if (userBackendEnv[k] && !stored[k]) merged[k] = userBackendEnv[k]
  }

  // Ensure local desktop backend always has valid 64-char session secrets so
  // user and admin authentication never fail on a fresh Windows install.
  let generated = false
  if (!merged.SESSION_SECRET || merged.SESSION_SECRET.length < 32) {
    merged.SESSION_SECRET = crypto.randomBytes(32).toString('hex')
    generated = true
  }
  if (!merged.ADMIN_SESSION_SECRET || merged.ADMIN_SESSION_SECRET.length < 32) {
    merged.ADMIN_SESSION_SECRET = crypto.randomBytes(32).toString('hex')
    generated = true
  }
  if (generated) {
    try {
      saveEncryptedRuntimeEnv(params.userDataDir, merged, params.safeStorage)
    } catch {
      // Best-effort persistence
    }
  }

  return merged
}
