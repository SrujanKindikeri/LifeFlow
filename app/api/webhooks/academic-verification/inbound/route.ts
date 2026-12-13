/**
 * POST /api/webhooks/academic-verification/inbound
 *
 * Secure inbound email webhook for capturing student replies and attachments
 * to academic verification emails.
 *
 * SECURITY REQUIREMENTS
 * ─────────────────────
 * 1. Verifies provider webhook HMAC-SHA256 signature (`x-lifeflow-signature`
 *    or `x-webhook-signature`) against ACADEMIC_INBOUND_WEBHOOK_SECRET.
 *    Returns 401 if secret is not configured, 403 if signature is invalid.
 * 2. NEVER matches by email subject or filename alone:
 *    - Extracts cryptographic `replyToken` from `replyTo`/`to` (`verify+<token>@...`),
 *      `x-lifeflow-reply-token`, or `inReplyTo` matching an outbound
 *      `AcademicVerificationMessage.providerMessageId`.
 *    - Verifies that the `from` email address matches `User.email` (case-insensitive)
 *      for the account referenced by the token.
 * 3. Idempotent via `externalEventId` (provider eventId or messageId) so
 *    webhook retries never create duplicate messages or attachments.
 * 4. Validates every attachment (PDF, JPG, JPEG, PNG; <= 10 MB; magic-byte sniff)
 *    and stores it in encrypted VaultDocument storage linked to the student's
 *    AcademicProfile.
 */

import crypto from 'node:crypto'
import mongoose from 'mongoose'
import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import {
  extractReplyTokenFromAddresses,
  notifyAdminsOfStudentReply,
  storeVerificationAttachments,
  verifyEmailReplyToken,
  type RawAttachmentInput,
} from '@/lib/academic/verification-messages'
import { maskEmail } from '@/models/AcademicEmailDelivery'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicVerificationMessage from '@/models/AcademicVerificationMessage'
import AuditLog from '@/models/AuditLog'
import User from '@/models/User'
import logger from '@/lib/logger'

export const dynamic = 'force-dynamic'

function verifyWebhookSignature(rawBody: string, signatureHeader: string | null, secret: string): boolean {
  if (!signatureHeader || !secret) return false
  const cleanSig = signatureHeader.replace(/^sha256=/i, '').trim()
  const expected = crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex')
  const a = Buffer.from(cleanSig, 'utf8')
  const b = Buffer.from(expected, 'utf8')
  if (a.length !== b.length) return false
  return crypto.timingSafeEqual(a, b)
}

function normalizeEmailAddress(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  const match = raw.match(/<([^>]+)>/)
  const addr = (match?.[1] ?? raw).trim().toLowerCase()
  return addr
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  const secret = process.env.ACADEMIC_INBOUND_WEBHOOK_SECRET || ''
  if (!secret) {
    return NextResponse.json(
      { error: { code: 'WEBHOOK_NOT_CONFIGURED', message: 'Inbound email webhook secret is not configured.' } },
      { status: 401 },
    )
  }

  const rawBody = await req.text()
  const sigHeader =
    req.headers.get('x-lifeflow-signature') ||
    req.headers.get('x-webhook-signature') ||
    req.headers.get('x-signature')

  if (!verifyWebhookSignature(rawBody, sigHeader, secret)) {
    return NextResponse.json(
      { error: { code: 'INVALID_SIGNATURE', message: 'Webhook signature verification failed.' } },
      { status: 403 },
    )
  }

  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(rawBody) as Record<string, unknown>
  } catch {
    return NextResponse.json({ error: { code: 'INVALID_JSON', message: 'Malformed JSON payload.' } }, { status: 400 })
  }

  const senderEmail = normalizeEmailAddress(payload.from ?? payload.sender)
  if (!senderEmail || !senderEmail.includes('@')) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Valid sender email is required.' } }, { status: 400 })
  }

  const externalEventId = String(payload.eventId ?? payload.messageId ?? '').trim().slice(0, 256)
  if (!externalEventId) {
    return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'eventId or messageId is required for idempotency.' } }, { status: 400 })
  }

  await connectDB()

  // Idempotency check
  const existing = await AcademicVerificationMessage.findOne({ externalEventId })
    .select('_id profileId')
    .lean()
  if (existing) {
    return NextResponse.json({ ok: true, deduplicated: true, messageId: String(existing._id) })
  }

  // Extract cryptographic reply token (never match by subject or filename alone)
  const toList: string[] = []
  if (typeof payload.to === 'string') toList.push(payload.to)
  if (Array.isArray(payload.to)) toList.push(...payload.to.map(String))
  if (typeof payload.replyTo === 'string') toList.push(payload.replyTo)

  const headersObj = (payload.headers && typeof payload.headers === 'object' ? payload.headers : {}) as Record<string, unknown>
  const explicitToken =
    typeof payload.replyToken === 'string'
      ? payload.replyToken.trim()
      : typeof headersObj['x-lifeflow-reply-token'] === 'string'
        ? String(headersObj['x-lifeflow-reply-token']).trim()
        : null

  let replyToken = explicitToken || extractReplyTokenFromAddresses(toList)
  let tokenPayload = replyToken ? verifyEmailReplyToken(replyToken) : null

  // Fallback: match via In-Reply-To header to a recorded outbound providerMessageId
  const inReplyTo = typeof payload.inReplyTo === 'string'
    ? payload.inReplyTo.trim()
    : typeof headersObj['in-reply-to'] === 'string'
      ? String(headersObj['in-reply-to']).trim()
      : null

  if (!tokenPayload && inReplyTo) {
    const parentMsg = await AcademicVerificationMessage.findOne({
      providerMessageId: inReplyTo,
      direction: 'outbound',
    })
      .select('userId profileId requestId replyToken')
      .lean()
    if (parentMsg) {
      tokenPayload = {
        userId: String(parentMsg.userId),
        profileId: String(parentMsg.profileId),
        requestId: parentMsg.requestId ? String(parentMsg.requestId) : null,
        iat: Date.now(),
      }
      replyToken = parentMsg.replyToken ?? null
    }
  }

  if (!tokenPayload) {
    logger.warn('[inbound-email] Rejected inbound email without valid reply token or In-Reply-To match', {
      senderMasked: maskEmail(senderEmail),
    })
    return NextResponse.json(
      { error: { code: 'UNVERIFIED_THREAD', message: 'Cannot securely associate email without a valid reply token.' } },
      { status: 403 },
    )
  }

  // Verify sender email matches the registered student account
  const user = await User.findById(tokenPayload.userId)
    .select('email name publicId')
    .lean<{ _id: mongoose.Types.ObjectId; email: string; name: string; publicId: string } | null>()

  if (!user || user.email.trim().toLowerCase() !== senderEmail) {
    logger.warn('[inbound-email] Sender email mismatch rejected', {
      expectedUserId: tokenPayload.userId,
      senderMasked: maskEmail(senderEmail),
    })
    return NextResponse.json(
      { error: { code: 'SENDER_MISMATCH', message: 'Sender email does not match the registered student account.' } },
      { status: 403 },
    )
  }

  const profile = await AcademicProfile.findOne({
    _id: tokenPayload.profileId,
    userId: user._id,
  })
    .select('_id lifeFlowId fullName assignedReviewerId')
    .lean<{ _id: mongoose.Types.ObjectId; lifeFlowId: string; fullName: string; assignedReviewerId?: string | null } | null>()

  if (!profile) {
    return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Academic profile not found.' } }, { status: 404 })
  }

  // Parse attachments
  const rawAttachments: RawAttachmentInput[] = []
  if (Array.isArray(payload.attachments)) {
    for (const item of payload.attachments) {
      if (!item || typeof item !== 'object') continue
      const att = item as Record<string, unknown>
      const filename = String(att.filename ?? att.name ?? '').trim()
      const contentB64 = typeof att.content === 'string' ? att.content : typeof att.contentBase64 === 'string' ? att.contentBase64 : ''
      if (!filename || !contentB64) continue
      const buffer = Buffer.from(contentB64, 'base64')
      rawAttachments.push({
        filename,
        mimeType: typeof att.mimeType === 'string' ? att.mimeType : typeof att.contentType === 'string' ? att.contentType : undefined,
        buffer,
      })
    }
  }

  const { stored, rejected } = await storeVerificationAttachments({
    userId: String(user._id),
    profileId: String(profile._id),
    lifeFlowId: profile.lifeFlowId,
    attachments: rawAttachments,
    sourceLabel: 'Email Reply Attachment',
  })

  const subject = String(payload.subject ?? 'Re: Academic Verification').trim().slice(0, 500) || 'Re: Academic Verification'
  const bodyText = String(payload.text ?? payload.bodyText ?? '').trim().slice(0, 20000) || '(No text body)'

  const msg = await AcademicVerificationMessage.create({
    userId: user._id,
    profileId: profile._id,
    lifeFlowId: profile.lifeFlowId,
    requestId: tokenPayload.requestId ?? null,
    direction: 'inbound',
    channel: 'email',
    senderRole: 'student',
    senderId: String(user._id),
    senderName: profile.fullName || user.name,
    senderEmailMasked: maskEmail(senderEmail),
    subject,
    bodyText,
    bodyHtml: typeof payload.html === 'string' ? payload.html.slice(0, 50000) : null,
    providerMessageId: typeof payload.messageId === 'string' ? payload.messageId.slice(0, 256) : null,
    inReplyTo,
    replyToken,
    externalEventId,
    attachments: stored,
  })

  await Promise.all([
    notifyAdminsOfStudentReply({
      studentName: profile.fullName || user.name,
      lifeFlowId: profile.lifeFlowId,
      profileId: String(profile._id),
      attachmentCount: stored.length,
      assignedReviewerId: profile.assignedReviewerId ?? null,
    }),
    AuditLog.create({
      actorId: String(user._id),
      actorRole: 'student',
      actorName: profile.fullName || user.name,
      action: 'academic_inbound_email_received' as never,
      module: 'academic_verification',
      result: 'success',
      target: { type: 'academic_profile', id: String(profile._id) },
      metadata: {
        messageId: String(msg._id),
        storedAttachments: stored.length,
        rejectedAttachments: rejected.length,
      },
    }).catch(() => {}),
  ])

  return NextResponse.json({
    ok: true,
    messageId: String(msg._id),
    storedAttachments: stored.length,
    rejectedAttachments: rejected,
  })
}
