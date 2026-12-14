/**
 * lib/academic/verification-request-email.ts
 *
 * Sends the student-facing verification request email and records a
 * lightweight EmailDeliveryEvent.  This is distinct from the correction
 * request email (lib/academic/verification-email.ts).
 *
 * SECURITY RULES
 * ──────────────
 * - rawToken is NEVER logged or stored.
 * - Email failure does NOT abort the caller — the function always returns
 *   without throwing.
 * - Credentials and sensitive values are stripped by sanitizeError().
 *
 * SERVER-ONLY — never import from client components.
 */

import 'server-only'

import { connectDB }              from '@/lib/db'
import { getNotificationService } from '@/lib/notifications'
import { renderLifeFlowEmail } from '@/lib/email/design-system'
import EmailDeliveryEvent         from '@/models/EmailDeliveryEvent'
import User                       from '@/models/User'
import logger                     from '@/lib/logger'
import type mongoose              from 'mongoose'
import { sanitizeError }          from '@/lib/academic/verification-email'

export interface SendVerificationRequestEmailInput {
  userId:               mongoose.Types.ObjectId | string
  profileId:            mongoose.Types.ObjectId | string
  requestId:            mongoose.Types.ObjectId | string
  /** Raw URL token — embed in URL only, discard immediately after, NEVER log */
  rawToken:             string
  studentName:          string
  universityName:       string
  degree:               string
  requiredDocuments:    string[]
  requiredProfileFields: string[]
  adminInstructions:    string
  appBaseUrl:           string
  expiresAt?:           Date
  linkMode?:            'verify' | 'reverify'
}

export interface SendEmailResult {
  ok:        boolean
  status:    string
  errorCode?: string
  error?:    string
}

// Human-friendly labels for required document codes
const DOCUMENT_LABELS: Record<string, string> = {
  resume_cv:            'Résumé / CV',
  student_id_front:     'Student ID Card (Front)',
  student_id_back:      'Student ID Card (Back)',
  marksheet_latest:     'Latest Mark Sheet',
  marksheet_all:        'All Mark Sheets',
  bonafide_certificate: 'Bonafide Certificate',
}

function labelDocument(code: string): string {
  return DOCUMENT_LABELS[code] ?? code
}

/**
 * Send the academic verification request email to the student.
 *
 * Creates an EmailDeliveryEvent record (eventType 'sent' or 'failed').
 * Returns a result that the caller may surface to admins, but email failure
 * MUST NOT block saving the VerificationRequest.
 */
export async function sendVerificationRequestEmail(
  input: SendVerificationRequestEmailInput,
): Promise<SendEmailResult> {
  await connectDB()

  const userId = String(input.userId)

  // Resolve student email server-side — never from client input
  const user = await User.findById(userId)
    .select('email name accountStatus')
    .lean<{ email: string; name: string; accountStatus?: string } | null>()

  if (!user || !user.email?.trim()) {
    logger.warn('[verification-request-email] Student email missing, skipping email', { userId })
    return {
      ok: false,
      status: 'failed',
      errorCode: 'STUDENT_EMAIL_MISSING',
      error: 'Student email address is missing.',
    }
  }

  // Build verification URL — rawToken goes in the URL only, never persisted
  const isReverify = input.linkMode === 'reverify'
  const verificationUrl = isReverify
    ? `${input.appBaseUrl}/app/academic?tab=profile&reverifyToken=${encodeURIComponent(input.rawToken)}`
    : `${input.appBaseUrl}/verify/${input.rawToken}`

  const subject = isReverify
    ? 'Action Required — Update Your LifeFlow Academic Profile'
    : 'Action Required — Complete Your LifeFlow Academic Verification'

  // Build plain-text body
  const docList = input.requiredDocuments.length > 0
    ? input.requiredDocuments.map((d, i) => `  ${i + 1}. ${labelDocument(d)}`).join('\n')
    : '  (No specific documents required)'

  const fieldList = input.requiredProfileFields.length > 0
    ? input.requiredProfileFields.map((f, i) => `  ${i + 1}. ${f}`).join('\n')
    : '  (No additional profile fields required)'

  const expiryLabel = input.expiresAt
    ? input.expiresAt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) + ' IST'
    : '6 hours from receipt'

  const rendered = renderLifeFlowEmail({
    subject,
    preheader: `Submit your requested academic documents before ${expiryLabel}.`,
    badge: { text: 'Verification Invitation', tone: 'brand' },
    heading: 'Submit Academic Documents',
    greeting: `Hello ${input.studentName || user.name},`,
    intro:
      'An administrator has invited you to submit or update your academic verification documents on LifeFlow. This invitation is single-use and time-limited.',
    details: [
      { label: 'Institution', value: input.universityName || 'Your institution' },
      { label: 'Programme', value: input.degree || 'Your programme' },
      { label: 'Link Expires', value: expiryLabel },
    ],
    callout: input.adminInstructions.trim()
      ? { title: 'Administrator Instructions', body: input.adminInstructions.trim(), tone: 'brand' }
      : undefined,
    items:
      input.requiredDocuments.length > 0
        ? input.requiredDocuments.map((d) => ({
            title: labelDocument(d),
            description: 'Required for this verification submission.',
          }))
        : undefined,
    cta: {
      label: isReverify ? 'Update Academic Profile' : 'Upload Academic Documents',
      url: verificationUrl,
    },
    secondaryNote:
      'This link can only be used once and expires automatically at the time shown above. If it expires before you submit, contact your administrator to request a new invitation.',
    footerReason: 'You received this transactional email because a LifeFlow administrator sent you an academic verification invitation.',
  })

  try {
    const provider = await getNotificationService()
    const result   = await provider.send({
      to:      user.email,
      subject: rendered.subject,
      text:    rendered.text,
      html:    rendered.html,
    })

    if (result.ok && result.messageId === 'noop') {
      await EmailDeliveryEvent.create({
        requestId:         input.requestId,
        userId:            input.userId,
        eventType:         'failed',
        timestamp:         new Date(),
        providerReference: null,
      }).catch(() => undefined)

      logger.warn('[verification-request-email] Email service not configured (NoOpProvider)', {
        requestId: String(input.requestId),
      })

      return {
        ok: false,
        status: 'failed',
        errorCode: 'EMAIL_NOT_CONFIGURED',
        error: 'Email service is not configured.',
      }
    }

    if (result.ok) {
      // Record 'sent' event
      await EmailDeliveryEvent.create({
        requestId:         input.requestId,
        userId:            input.userId,
        eventType:         'sent',
        timestamp:         new Date(),
        providerReference: result.messageId ?? null,
      }).catch((err) => {
        logger.error('[verification-request-email] Failed to create EmailDeliveryEvent', {
          requestId:    String(input.requestId),
          errorMessage: err instanceof Error ? err.message : String(err),
        })
      })

      logger.info('[verification-request-email] Email sent', {
        requestId: String(input.requestId),
        userId,
      })

      return { ok: true, status: 'sent' }
    } else {
      const safeError = sanitizeError(result.error ?? 'Unknown error')

      await EmailDeliveryEvent.create({
        requestId:         input.requestId,
        userId:            input.userId,
        eventType:         'failed',
        timestamp:         new Date(),
        providerReference: null,
      }).catch((err) => {
        logger.error('[verification-request-email] Failed to create EmailDeliveryEvent (failure path)', {
          requestId:    String(input.requestId),
          errorMessage: err instanceof Error ? err.message : String(err),
        })
      })

      const mappedMessage =
        result.errorCategory === 'auth'
          ? 'Email service authentication failed. Please check SMTP configuration.'
          : result.errorCategory === 'timeout'
            ? 'Email service timed out while connecting. Please retry.'
            : result.errorCategory === 'validation' || result.errorCategory === 'permanent'
              ? 'Email provider rejected the recipient.'
              : 'Email delivery failed; please retry.'

      logger.warn('[verification-request-email] Send failed', {
        requestId:     String(input.requestId),
        errorCategory: result.errorCategory,
        safeError,
      })

      return {
        ok: false,
        status: 'failed',
        errorCode: result.errorCategory === 'auth' ? 'SMTP_AUTH_FAILED' : 'EMAIL_DELIVERY_FAILED',
        error: mappedMessage,
      }
    }
  } catch (err) {
    const safeError = sanitizeError(err instanceof Error ? err.message : String(err))

    await EmailDeliveryEvent.create({
      requestId:         input.requestId,
      userId:            input.userId,
      eventType:         'failed',
      timestamp:         new Date(),
      providerReference: null,
    }).catch(() => { /* best-effort */ })

    logger.error('[verification-request-email] Unexpected error', {
      requestId: String(input.requestId),
      error:     safeError,
    })

    return { ok: false, status: 'failed', error: safeError }
  }
}
