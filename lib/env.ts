/**
 * lib/env.ts — Centralized environment variable validation.
 *
 * Design: build-safe, runtime-strict.
 *
 * During `next build` the module may be imported (e.g. by static analysis of
 * route files) without the production secrets being present.  To avoid build
 * failures in Docker / CI where MONGODB_URI and SESSION_SECRET are intentionally
 * absent, this module NO LONGER validates at import time.
 *
 * Instead:
 *   - `serverEnv`      — lazy object whose properties read `process.env` on
 *                        every access; safe to import at build time.
 *   - `getServerEnv()` — validates ALL required variables and throws clearly
 *                        if any are missing; call this inside request handlers,
 *                        connectDB(), getSession(), etc. — never at module level.
 *
 * NEXT_PUBLIC_* variables are safe to expose to the browser.
 * All other variables here are SERVER-ONLY and must never be sent to the client.
 *
 * Usage (runtime — API routes, server components, utilities):
 *   import { getServerEnv } from '@/lib/env'
 *   const env = getServerEnv()   // validates & returns typed snapshot
 *   env.MONGODB_URI              // guaranteed non-empty at runtime
 *
 * Usage (build-safe lazy access — avoid for required vars):
 *   import { serverEnv } from '@/lib/env'
 *   serverEnv.DEFAULT_TIMEZONE   // reads process.env on access, no validation
 */

// ─── Variable lists (documentation / startup check only) ─────────────────────

const REQUIRED_SERVER_VARS = [
  'MONGODB_URI',
  'SESSION_SECRET',
] as const

const OPTIONAL_SERVER_VARS = [
  'MONGODB_DB_NAME',
  'SESSION_IDLE_TIMEOUT_MINUTES',
  'SESSION_ABSOLUTE_TIMEOUT_HOURS',
  'SCHEDULER_SECRET',
  'CRON_SECRET',
  'STORAGE_PROVIDER',
  'STORAGE_BUCKET',
  'STORAGE_REGION',
  'STORAGE_ACCESS_KEY_ID',
  'STORAGE_SECRET_ACCESS_KEY',
  'STORAGE_ENDPOINT',
  'AZURE_STORAGE_ACCOUNT_NAME',
  'AZURE_STORAGE_ACCOUNT_KEY',
  'AZURE_STORAGE_CONTAINER',
  'OCR_PROVIDER',
  'GOOGLE_VISION_API_KEY',
  'OCR_API_KEY',
  'EMAIL_PROVIDER',
  'EMAIL_API_KEY',
  'EMAIL_FROM',
  'EMAIL_FROM_NAME',
  // SMTP relay (required when EMAIL_PROVIDER=smtp)
  'SMTP_HOST',
  'SMTP_PORT',
  'SMTP_USER',
  'SMTP_PASSWORD',
  // TOTP secret encryption key (required when 2FA is in use)
  'TOTP_ENCRYPTION_KEY',
  'DEFAULT_TIMEZONE',
  // Web Push / VAPID (required when push notifications are enabled)
  'VAPID_PRIVATE_KEY',
  'VAPID_SUBJECT',
] as const

// ─── Public variables (NEXT_PUBLIC_*) ─────────────────────────────────────────
// These ARE included in the browser bundle — never put secrets here.

const PUBLIC_VARS = [
  'NEXT_PUBLIC_APP_URL',
  'NEXT_PUBLIC_CURRENCY',
  // VAPID public key — deliberately public, browsers need it to subscribe
  'NEXT_PUBLIC_VAPID_PUBLIC_KEY',
] as const

// ─── Runtime validation ───────────────────────────────────────────────────────

/**
 * Validate all required server-side environment variables and return a
 * fully-typed, immutable snapshot.
 *
 * Call this INSIDE request handlers, connectDB(), getSession(), etc.
 * NEVER call it at module level — doing so would break `next build` in
 * environments where secrets are not available (e.g. Docker build stage).
 *
 * @throws {Error} with a clear list of missing/invalid variables.
 */
export function getSessionSecret(): string {
  if (typeof window !== 'undefined') {
    throw new Error('[LifeFlow] getSessionSecret() must only be called on the server.')
  }
  const secret = process.env.SESSION_SECRET?.trim() ?? ''
  if (!secret) {
    throw new Error(
      '[LifeFlow] Missing required environment variable:\n  - SESSION_SECRET\n\nCopy .env.example to .env.local and fill in the values.',
    )
  }
  if (secret.length < 32) {
    throw new Error(
      '[LifeFlow] SESSION_SECRET must be at least 32 characters long.\nGenerate a secure value with: openssl rand -base64 32',
    )
  }
  return secret
}

export function getServerEnv() {
  // Guard: only valid on the server
  if (typeof window !== 'undefined') {
    throw new Error('[LifeFlow] getServerEnv() must only be called on the server.')
  }

  const missing: string[] = []

  for (const key of REQUIRED_SERVER_VARS) {
    const value = process.env[key]
    if (!value || value.trim() === '') {
      missing.push(key)
    }
  }

  if (missing.length > 0) {
    throw new Error(
      `[LifeFlow] Missing required environment variables:\n` +
      missing.map((k) => `  - ${k}`).join('\n') +
      `\n\nCopy .env.example to .env.local and fill in the values.`
    )
  }

  // SESSION_SECRET length check — iron-session requires ≥ 32 characters
  const sessionSecret = process.env.SESSION_SECRET!
  if (sessionSecret.trim().length < 32) {
    throw new Error(
      `[LifeFlow] SESSION_SECRET must be at least 32 characters long.\n` +
      `Generate a secure value with: openssl rand -base64 32`
    )
  }

  return {
    // Database
    MONGODB_URI:      process.env.MONGODB_URI!,
    // Default to 'test' — that is the Atlas database where LifeFlow data lives
    // when no explicit database name was provided during initial cluster setup.
    // Both local (.env.local) and AWS (.env) must set MONGODB_DB_NAME=test.
    // If the variable is absent, 'test' is the safe fallback that matches
    // what Atlas created by default; 'lifeflow' would silently connect to
    // an empty database and cause UserNotFound on every login.
    MONGODB_DB_NAME:  process.env.MONGODB_DB_NAME ?? 'test',

    // Auth
    SESSION_SECRET: process.env.SESSION_SECRET!,

    // Session inactivity timeout in minutes. Defaults to 60 (1 hour).
    // Set SESSION_IDLE_TIMEOUT_MINUTES=0 to disable the inactivity timeout.
    SESSION_IDLE_TIMEOUT_MINUTES: parseInt(
      process.env.SESSION_IDLE_TIMEOUT_MINUTES ?? '60',
      10
    ),

    // Absolute session lifetime in hours measured from login time.
    // After this many hours the session is rejected regardless of activity.
    // Defaults to 24 hours. Set to 0 to disable (not recommended).
    SESSION_ABSOLUTE_TIMEOUT_HOURS: parseInt(
      process.env.SESSION_ABSOLUTE_TIMEOUT_HOURS ?? '24',
      10
    ),

    // Scheduler / Cron
    SCHEDULER_SECRET: process.env.SCHEDULER_SECRET ?? process.env.CRON_SECRET ?? '',
    CRON_SECRET:      process.env.CRON_SECRET ?? process.env.SCHEDULER_SECRET ?? '',

    // Storage
    STORAGE_PROVIDER:              (process.env.STORAGE_PROVIDER ?? 'mongodb') as StorageProvider,
    STORAGE_BUCKET:                process.env.STORAGE_BUCKET ?? '',
    STORAGE_REGION:                process.env.STORAGE_REGION ?? 'ap-south-1',
    STORAGE_ACCESS_KEY_ID:         process.env.STORAGE_ACCESS_KEY_ID ?? '',
    STORAGE_SECRET_ACCESS_KEY:     process.env.STORAGE_SECRET_ACCESS_KEY ?? '',
    STORAGE_ENDPOINT:              process.env.STORAGE_ENDPOINT ?? '',
    AZURE_STORAGE_ACCOUNT_NAME:    process.env.AZURE_STORAGE_ACCOUNT_NAME ?? '',
    AZURE_STORAGE_ACCOUNT_KEY:     process.env.AZURE_STORAGE_ACCOUNT_KEY ?? '',
    AZURE_STORAGE_CONTAINER:       process.env.AZURE_STORAGE_CONTAINER ?? '',

    // OCR
    OCR_PROVIDER:          (process.env.OCR_PROVIDER ?? 'auto') as OcrProvider,
    GOOGLE_VISION_API_KEY: process.env.GOOGLE_VISION_API_KEY ?? '',
    OCR_API_KEY:           process.env.OCR_API_KEY ?? '',

    // Email / Notifications
    EMAIL_PROVIDER: (process.env.EMAIL_PROVIDER ?? 'none') as EmailProvider,
    EMAIL_API_KEY:  process.env.EMAIL_API_KEY ?? '',
    EMAIL_FROM:     process.env.EMAIL_FROM ?? 'noreply@lifeflow.app',
    EMAIL_FROM_NAME: process.env.EMAIL_FROM_NAME ?? 'LifeFlow',

    // SMTP relay (used when EMAIL_PROVIDER=smtp)
    SMTP_HOST:     process.env.SMTP_HOST ?? '',
    SMTP_PORT:     parseInt(process.env.SMTP_PORT ?? '587', 10),
    SMTP_USER:     process.env.SMTP_USER ?? '',
    SMTP_PASSWORD: process.env.SMTP_PASSWORD ?? process.env.SMTP_PASS ?? '',

    // TOTP 2FA — AES-256-GCM encryption key for stored secrets
    // Must be a 32-byte (256-bit) hex string.
    // Generate with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
    TOTP_ENCRYPTION_KEY: process.env.TOTP_ENCRYPTION_KEY ?? '',

    // App
    DEFAULT_TIMEZONE: process.env.DEFAULT_TIMEZONE ?? 'Asia/Kolkata',
    NODE_ENV:         process.env.NODE_ENV ?? 'development',

    // Web Push / VAPID — server-only (VAPID_PRIVATE_KEY must NEVER be exposed to the browser)
    VAPID_PRIVATE_KEY: process.env.VAPID_PRIVATE_KEY ?? '',
    VAPID_SUBJECT:     process.env.VAPID_SUBJECT ?? `mailto:${process.env.EMAIL_FROM ?? 'noreply@lifeflow.app'}`,
  } as const
}

// ─── Lazy build-safe accessor ─────────────────────────────────────────────────

/**
 * Build-safe lazy accessor for server environment variables.
 *
 * Each property reads `process.env` at access time — importing this object
 * does NOT validate or throw, so it is safe to import during `next build`.
 *
 * For required variables (MONGODB_URI, SESSION_SECRET) prefer `getServerEnv()`
 * inside your handler/function body so you get a clear error if they are absent.
 *
 * Optional and defaulted variables are fine to read here at any time.
 */
function parseNonNegativeInt(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === '') return fallback
  const parsed = Number.parseInt(raw, 10)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback
}

export const serverEnv = {
  // Database
  get MONGODB_URI()      { return process.env.MONGODB_URI ?? '' },
  // Default to 'test' — matches the Atlas default and what docker-compose uses.
  // See getServerEnv() comment above for why 'lifeflow' would be wrong.
  get MONGODB_DB_NAME()  { return process.env.MONGODB_DB_NAME ?? 'test' },

  // Auth
  get SESSION_SECRET()   { return process.env.SESSION_SECRET ?? '' },

  // Session inactivity timeout in minutes. 0 = disabled. Default 60.
  get SESSION_IDLE_TIMEOUT_MINUTES() {
    return parseNonNegativeInt(process.env.SESSION_IDLE_TIMEOUT_MINUTES, 60)
  },
  // Absolute session lifetime in hours from login. 0 = disabled. Default 24.
  get SESSION_ABSOLUTE_TIMEOUT_HOURS() {
    return parseNonNegativeInt(process.env.SESSION_ABSOLUTE_TIMEOUT_HOURS, 24)
  },

  // Scheduler / Cron
  get SCHEDULER_SECRET() { return process.env.SCHEDULER_SECRET ?? process.env.CRON_SECRET ?? '' },
  get CRON_SECRET()      { return process.env.CRON_SECRET ?? process.env.SCHEDULER_SECRET ?? '' },

  // Storage
  get STORAGE_PROVIDER()           { return (process.env.STORAGE_PROVIDER ?? 'mongodb') as StorageProvider },
  get STORAGE_BUCKET()             { return process.env.STORAGE_BUCKET ?? '' },
  get STORAGE_REGION()             { return process.env.STORAGE_REGION ?? 'ap-south-1' },
  get STORAGE_ACCESS_KEY_ID()      { return process.env.STORAGE_ACCESS_KEY_ID ?? '' },
  get STORAGE_SECRET_ACCESS_KEY()  { return process.env.STORAGE_SECRET_ACCESS_KEY ?? '' },
  get STORAGE_ENDPOINT()           { return process.env.STORAGE_ENDPOINT ?? '' },
  get AZURE_STORAGE_ACCOUNT_NAME() { return process.env.AZURE_STORAGE_ACCOUNT_NAME ?? '' },
  get AZURE_STORAGE_ACCOUNT_KEY()  { return process.env.AZURE_STORAGE_ACCOUNT_KEY ?? '' },
  get AZURE_STORAGE_CONTAINER()    { return process.env.AZURE_STORAGE_CONTAINER ?? '' },

  // OCR
  get OCR_PROVIDER()          { return (process.env.OCR_PROVIDER ?? 'auto') as OcrProvider },
  get GOOGLE_VISION_API_KEY() { return process.env.GOOGLE_VISION_API_KEY ?? '' },
  get OCR_API_KEY()           { return process.env.OCR_API_KEY ?? '' },

  // Email / Notifications
  get EMAIL_PROVIDER() { return (process.env.EMAIL_PROVIDER ?? 'none') as EmailProvider },
  get EMAIL_API_KEY()  { return process.env.EMAIL_API_KEY ?? '' },
  get EMAIL_FROM()     { return process.env.EMAIL_FROM ?? 'noreply@lifeflow.app' },
  get EMAIL_FROM_NAME() { return process.env.EMAIL_FROM_NAME ?? 'LifeFlow' },

  // SMTP relay
  get SMTP_HOST()     { return process.env.SMTP_HOST ?? '' },
  get SMTP_PORT()     { return parseInt(process.env.SMTP_PORT ?? '587', 10) },
  get SMTP_USER()     { return process.env.SMTP_USER ?? '' },
  get SMTP_PASSWORD() { return process.env.SMTP_PASSWORD ?? process.env.SMTP_PASS ?? '' },

  // TOTP 2FA encryption key
  get TOTP_ENCRYPTION_KEY() { return process.env.TOTP_ENCRYPTION_KEY ?? '' },

  // App
  get DEFAULT_TIMEZONE() { return process.env.DEFAULT_TIMEZONE ?? 'Asia/Kolkata' },
  get NODE_ENV()         { return process.env.NODE_ENV ?? 'development' },

  // Web Push / VAPID — server-only
  get VAPID_PRIVATE_KEY() { return process.env.VAPID_PRIVATE_KEY ?? '' },
  get VAPID_SUBJECT()     { return process.env.VAPID_SUBJECT ?? `mailto:${process.env.EMAIL_FROM ?? 'noreply@lifeflow.app'}` },
}

// ─── Public variables (safe for browser) ─────────────────────────────────────

/**
 * Public environment variables (safe for browser use).
 * These must all be prefixed with NEXT_PUBLIC_.
 */
export const publicEnv = {
  APP_URL:           process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000',
  CURRENCY:          process.env.NEXT_PUBLIC_CURRENCY ?? 'INR',
  VAPID_PUBLIC_KEY:  process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '',
} as const

// ─── App URL helper (server-side email / notification use) ───────────────────

/**
 * Return the canonical application URL for use in server-generated links
 * (emails, push notifications, redirects).
 *
 * Rules:
 *  - Reads NEXT_PUBLIC_APP_URL from the environment at call time.
 *  - Always strips a trailing slash so callers can safely do `getAppUrl() + '/path'`.
 *  - In production (NODE_ENV === 'production') a localhost URL is treated as a
 *    misconfiguration: a console.error is emitted and the function throws so the
 *    problem surfaces immediately rather than silently sending bad links.
 *  - In development/test a localhost fallback is acceptable and no warning is
 *    emitted unless the env var is missing entirely.
 *
 * SERVER-ONLY. Never import this from a client component.
 */
export function getAppUrl(): string {
  const raw = process.env.NEXT_PUBLIC_APP_URL

  const isProduction = process.env.NODE_ENV === 'production'

  if (!raw || raw.trim() === '') {
    if (isProduction) {
      // Log without exposing any secrets — the variable name is enough.
      console.error(
        '[LifeFlow] CRITICAL: NEXT_PUBLIC_APP_URL is not set. ' +
        'Email links cannot be generated correctly. ' +
        'Set NEXT_PUBLIC_APP_URL in your production .env file and recreate the container.',
      )
      throw new Error(
        '[LifeFlow] NEXT_PUBLIC_APP_URL is required in production but is not set. ' +
        'Configure it in .env and recreate the Docker container.',
      )
    }
    // Development fallback — acceptable, just makes the link work locally.
    return 'http://localhost:3000'
  }

  const url = raw.trim().replace(/\/$/, '')

  // Validate that the URL is absolute (starts with http:// or https://).
  if (!/^https?:\/\//i.test(url)) {
    throw new Error(
      `[LifeFlow] NEXT_PUBLIC_APP_URL must be an absolute URL starting with http:// or https://. ` +
      `Current value does not match (check your .env).`,
    )
  }

  if (isProduction && /^https?:\/\/localhost/i.test(url)) {
    console.error(
      '[LifeFlow] CRITICAL: NEXT_PUBLIC_APP_URL is set to a localhost URL in production. ' +
      'Email links will not work for recipients. ' +
      'Set NEXT_PUBLIC_APP_URL to the public host (e.g. https://yourdomain.com or http://<EC2-IP>:3000) ' +
      'in your production .env file and recreate the container.',
    )
    throw new Error(
      '[LifeFlow] NEXT_PUBLIC_APP_URL points to localhost in a production environment. ' +
      'Email links would be unreachable by recipients. Update .env and recreate the container.',
    )
  }

  return url
}

// ─── Type exports ─────────────────────────────────────────────────────────────

export type StorageProvider = 'mongodb' | 's3' | 'azure' | 'local'
export type OcrProvider     = 'google_vision' | 'tesseract' | 'auto'
export type EmailProvider   = 'resend' | 'sendgrid' | 'smtp' | 'none'

// Suppress unused-variable lint warnings for documentation-only arrays
void OPTIONAL_SERVER_VARS
void PUBLIC_VARS
