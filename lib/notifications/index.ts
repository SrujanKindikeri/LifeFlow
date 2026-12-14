/**
 * lib/notifications/index.ts — Provider-neutral notification service.
 *
 * Application code calls:
 *   const notifier = await getNotificationService()
 *   await notifier.send({ to, subject, text, html })
 *
 * The provider is selected via EMAIL_PROVIDER:
 *   none     — no emails (default; in-app notifications only via Notification model)
 *   resend   — Resend.com  (EMAIL_API_KEY required)
 *   sendgrid — SendGrid    (EMAIL_API_KEY required)
 *   smtp     — SMTP relay  (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS required)
 *
 * In-app notifications (the Notification Mongoose model) are always created
 * by the business logic layer — this service is only for EMAIL delivery.
 */

export interface EmailMessage {
  /** Recipient email address */
  to: string
  /** Email subject line */
  subject: string
  /** Plain-text body */
  text: string
  /** Optional HTML body */
  html?: string
  /** Sender address (defaults to EMAIL_FROM env var or noreply@lifeflow.app) */
  from?: string
  /** Reply-To address (defaults to EMAIL_REPLY_TO / support address) */
  replyTo?: string
  /** Logical email category for diagnostics (e.g. 'academic_verification', 'placement', 'security') */
  category?: string
  /** Optional custom email headers (e.g. List-Unsubscribe) */
  headers?: Record<string, string>
}

export type EmailErrorCategory =
  | 'transient'
  | 'permanent'
  | 'auth'
  | 'timeout'
  | 'validation'

export interface EmailResult {
  ok: boolean
  messageId?: string
  provider?: string
  suppressed?: boolean
  error?: string
  errorCategory?: EmailErrorCategory
}

export interface NotificationProvider {
  send(message: EmailMessage): Promise<EmailResult>
}

// ─── Singleton factory ────────────────────────────────────────────────────────

let _instance: NotificationProvider | null = null

export async function getNotificationService(): Promise<NotificationProvider> {
  if (_instance) return _instance

  const provider = (process.env.EMAIL_PROVIDER ?? 'none').toLowerCase()

  let inner: NotificationProvider
  const providerName = provider

  switch (provider) {
    case 'resend': {
      const { ResendProvider } = await import('./resend.provider')
      inner = new ResendProvider()
      break
    }
    case 'sendgrid': {
      const { SendGridProvider } = await import('./sendgrid.provider')
      inner = new SendGridProvider()
      break
    }
    case 'smtp': {
      const { SmtpProvider } = await import('./smtp.provider')
      inner = new SmtpProvider()
      break
    }
    case 'none':
    default: {
      const { NoOpProvider } = await import('./noop.provider')
      inner = new NoOpProvider()
      break
    }
  }

  _instance = {
    async send(message: EmailMessage): Promise<EmailResult> {
      const { isEmailSuppressed } = await import('@/lib/email/suppression')
      const suppression = await isEmailSuppressed(message.to)
      if (suppression.suppressed) {
        return {
          ok: false,
          provider: providerName,
          suppressed: true,
          errorCategory: 'permanent',
          error: suppression.reason || 'Recipient address is suppressed due to prior bounce or complaint',
        }
      }

      const defaultReplyTo =
        process.env.EMAIL_REPLY_TO?.trim() ||
        process.env.EMAIL_SUPPORT_ADDRESS?.trim() ||
        undefined

      const enrichedHeaders: Record<string, string> = {
        'X-Auto-Response-Suppress': 'OOF, AutoReply',
        ...(message.headers ?? {}),
      }

      const res = await inner.send({
        ...message,
        replyTo: message.replyTo ?? defaultReplyTo,
        headers: enrichedHeaders,
      })

      return {
        ...res,
        provider: res.provider ?? providerName,
      }
    },
  }

  return _instance
}

export function resetNotificationService(): void {
  _instance = null
}

export function setNotificationServiceForTesting(
  provider: NotificationProvider | null
): void {
  _instance = provider
}
