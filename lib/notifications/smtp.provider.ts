/**
 * lib/notifications/smtp.provider.ts — SMTP email provider.
 *
 * Activated when: EMAIL_PROVIDER=smtp
 *
 * Required environment variables:
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASSWORD (or SMTP_PASS), EMAIL_FROM
 *
 * Security:
 *   - SMTP credentials are read from environment variables only.
 *   - Credentials are NEVER logged — only safe diagnostics (host, port,
 *     recipient, messageId, errorCode) appear in log output.
 */

import nodemailer from 'nodemailer'
import type { Transporter, SentMessageInfo, TransportOptions } from 'nodemailer'
import type {
  NotificationProvider,
  EmailMessage,
  EmailResult,
  EmailErrorCategory,
} from './index'
import logger from '@/lib/logger'

const SMTP_CONNECTION_TIMEOUT_MS = 10_000
const SMTP_GREETING_TIMEOUT_MS = 10_000
const SMTP_SOCKET_TIMEOUT_MS = 15_000

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function isValidEmailAddress(email: string): boolean {
  const clean = email.trim()
  if (!clean || clean.length > 254) return false
  return EMAIL_RE.test(clean)
}

export function classifySmtpError(err: unknown): {
  category: EmailErrorCategory
  safeMessage: string
} {
  const raw = err instanceof Error ? err.message : String(err)
  const code = String(
    (err as { code?: string; responseCode?: number })?.code ??
      (err as { responseCode?: number })?.responseCode ??
      '',
  ).toUpperCase()
  const lower = raw.toLowerCase()

  if (
    code === 'EAUTH' ||
    code === '535' ||
    code === '534' ||
    lower.includes('invalid login') ||
    lower.includes('authentication failed') ||
    lower.includes('username and password not accepted')
  ) {
    return { category: 'auth', safeMessage: 'SMTP authentication failed' }
  }

  if (
    code === 'ETIMEDOUT' ||
    code === 'ESOCKET' ||
    lower.includes('timeout') ||
    lower.includes('timed out')
  ) {
    return { category: 'timeout', safeMessage: 'SMTP connection or socket timeout' }
  }

  const responseCode = Number((err as { responseCode?: number })?.responseCode ?? 0)
  if (
    (responseCode >= 500 && responseCode < 600 && responseCode !== 535) ||
    lower.includes('no recipients') ||
    lower.includes('invalid address') ||
    lower.includes('user unknown') ||
    lower.includes('mailbox unavailable')
  ) {
    return { category: 'permanent', safeMessage: `SMTP rejected recipient (${responseCode || '5xx'})` }
  }

  return { category: 'transient', safeMessage: 'SMTP temporary delivery failure' }
}

/**
 * Validate that all required SMTP environment variables are present.
 * Throws with a clear message if any are missing.
 */
export function getSmtpConfig(): {
  host: string
  port: number
  secure: boolean
  smtpAuth: { user: string; pass: string }
  from: string
} {
  const host = process.env.SMTP_HOST ?? ''
  const parsedPort = parseInt(process.env.SMTP_PORT ?? '587', 10)
  const port = Number.isFinite(parsedPort) && parsedPort > 0 ? parsedPort : 587
  const user = process.env.SMTP_USER ?? ''
  const credential = process.env.SMTP_PASSWORD ?? process.env.SMTP_PASS ?? ''
  const rawFrom = process.env.EMAIL_FROM ?? user ?? 'noreply@lifeflow.app'
  const fromName = process.env.EMAIL_FROM_NAME?.trim()
  const from =
    fromName && rawFrom && !rawFrom.includes('<')
      ? `"${fromName.replace(/["<>]/g, '')}" <${rawFrom}>`
      : rawFrom || 'noreply@lifeflow.app'

  if (!host) throw new Error('[SMTP] SMTP_HOST environment variable is required')
  if (!user) throw new Error('[SMTP] SMTP_USER environment variable is required')
  if (!credential) throw new Error('[SMTP] SMTP_PASSWORD environment variable is required')

  return {
    host,
    port,
    // Port 465 -> implicit TLS (secure: true); 587 -> STARTTLS (secure: false)
    secure: port === 465,
    smtpAuth: { user, pass: credential },
    from,
  }
}

export function createSmtpTransport(cfg = getSmtpConfig()): Transporter<SentMessageInfo> {
  const transportOptions: TransportOptions & {
    host: string
    port: number
    secure: boolean
    requireTLS: boolean
    connectionTimeout: number
    greetingTimeout: number
    socketTimeout: number
    auth: { user: string; pass: string }
  } = {
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: cfg.port === 587,
    connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
    greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
    socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
    auth: cfg.smtpAuth,
  }
  return nodemailer.createTransport(transportOptions)
}

export async function verifySmtpConnection(): Promise<{ ok: boolean; message: string }> {
  const provider = (process.env.EMAIL_PROVIDER ?? 'none').toLowerCase()
  if (provider !== 'smtp') {
    return {
      ok: false,
      message: `EMAIL_PROVIDER=${provider} (not smtp — SMTP check skipped)`,
    }
  }
  try {
    const cfg = getSmtpConfig()
    const transporter = createSmtpTransport(cfg)
    await transporter.verify()
    return { ok: true, message: `Connected to ${cfg.host}:${cfg.port}` }
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err)
    const safe = raw
      .replace(/pass(word)?[=:\s]+\S+/gi, '[REDACTED]')
      .replace(/auth[=:\s]+\S+/gi, '[REDACTED]')
      .slice(0, 200)
    return { ok: false, message: safe }
  }
}

export class SmtpProvider implements NotificationProvider {
  constructor() {
    // Validate configuration at construction time so misconfigured deployments
    // fail loudly on startup rather than silently on first send.
    getSmtpConfig()

    const smtpReady = !!(process.env.SMTP_USER && (process.env.SMTP_PASSWORD ?? process.env.SMTP_PASS))

    logger.info('[SMTP] Provider configured', {
      smtpHost: process.env.SMTP_HOST,
      smtpPort: process.env.SMTP_PORT ?? '587',
      smtpConfigured: smtpReady,
    })
  }

  async send(message: EmailMessage): Promise<EmailResult> {
    if (!isValidEmailAddress(message.to)) {
      return {
        ok: false,
        error: 'Invalid recipient email address',
        errorCategory: 'validation',
      }
    }

    const cfg = getSmtpConfig()

    try {
      const transporter = createSmtpTransport(cfg)

      const info: SentMessageInfo = await transporter.sendMail({
        from: message.from ?? cfg.from,
        to: message.to.trim(),
        subject: message.subject,
        text: message.text,
        html: message.html,
        ...(message.headers ? { headers: message.headers } : {}),
      })

      logger.info('[SMTP] Message accepted', {
        provider: 'smtp',
        smtpHost: cfg.host,
        smtpPort: cfg.port,
        messageId: info.messageId,
      })

      return { ok: true, messageId: info.messageId }
    } catch (err) {
      const classified = classifySmtpError(err)
      const errorCode =
        (err as { code?: string; responseCode?: number })?.code ??
        (err as { responseCode?: number })?.responseCode

      logger.error('[SMTP] Delivery failed', {
        to: message.to,
        provider: 'smtp',
        smtpHost: cfg.host,
        smtpPort: cfg.port,
        errorCategory: classified.category,
        errorMessage: classified.safeMessage,
        errorCode,
      })

      return {
        ok: false,
        error: classified.safeMessage,
        errorCategory: classified.category,
      }
    }
  }
}
