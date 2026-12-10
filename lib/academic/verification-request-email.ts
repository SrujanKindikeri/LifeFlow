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
}

export interface SendEmailResult {
  ok:        boolean
  status:    string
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

  if (!user || !user.email) {
    logger.warn('[verification-request-email] User not found, skipping email', { userId })
    return { ok: false, status: 'failed', error: 'User not found' }
  }

  // Build verification URL — rawToken goes in the URL only, never persisted
  const verificationUrl = `${input.appBaseUrl}/verify/${input.rawToken}`

  const subject = 'Action Required — Complete Your LifeFlow Academic Verification'

  // Build plain-text body
  const docList = input.requiredDocuments.length > 0
    ? input.requiredDocuments.map((d, i) => `  ${i + 1}. ${labelDocument(d)}`).join('\n')
    : '  (No specific documents required)'

  const fieldList = input.requiredProfileFields.length > 0
    ? input.requiredProfileFields.map((f, i) => `  ${i + 1}. ${f}`).join('\n')
    : '  (No additional profile fields required)'

  const instructionsSection = input.adminInstructions.trim()
    ? `\nAdmin Instructions:\n${input.adminInstructions.trim()}\n`
    : ''

  const text = [
    `Dear ${input.studentName || user.name},`,
    '',
    'Your academic profile at LifeFlow requires verification. Please complete the',
    'verification process within 24 hours by using the link below.',
    '',
    `University: ${input.universityName || 'Your institution'}`,
    `Degree:     ${input.degree || 'Your programme'}`,
    '',
    'Required Documents:',
    docList,
    '',
    'Required Profile Fields:',
    fieldList,
    instructionsSection,
    '── Complete Your Verification ──────────────────────────────────────────────',
    '',
    verificationUrl,
    '',
    '────────────────────────────────────────────────────────────────────────────',
    '',
    'This link expires in 24 hours. After expiry you will need to contact your',
    'administrator to request a new link.',
    '',
    'If you did not expect this email, please contact support@lifeflow.app.',
    '',
    '— LifeFlow Team',
  ].join('\n')

  try {
    const provider = await getNotificationService()
    const result   = await provider.send({
      to:      user.email,
      subject: subject,
      text:    text,
    })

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

      logger.warn('[verification-request-email] Send failed', {
        requestId:     String(input.requestId),
        errorCategory: result.errorCategory,
        safeError,
      })

      return { ok: false, status: 'failed', error: safeError }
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
