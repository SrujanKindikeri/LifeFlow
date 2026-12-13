/**
 * GET  /api/admin/academic-verification/[profileId]/messages
 *   — Admin fetches the full two-way email & in-app conversation history for a
 *     student's academic verification record, with time-limited signed URLs.
 *
 * POST /api/admin/academic-verification/[profileId]/messages
 *   — Admin sends an email (and records it in the conversation thread) to the
 *     student's registered email address.
 */

import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requirePermission, handleAdminAuthError, writeAuditLog } from '@/lib/admin-auth'
import { buildSignedDocumentUrl } from '@/lib/academic/document-links'
import {
  buildReplyToAddress,
  createEmailReplyToken,
  recordOutboundVerificationMessage,
} from '@/lib/academic/verification-messages'
import { getNotificationService } from '@/lib/notifications'
import { createNotificationForUser } from '@/lib/createNotification'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicVerificationMessage from '@/models/AcademicVerificationMessage'
import User from '@/models/User'

export const dynamic = 'force-dynamic'

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ profileId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requirePermission('academic_verification', 'view', { skipActivityUpdate: true })
    const { profileId } = await params
    if (!mongoose.Types.ObjectId.isValid(profileId)) {
      return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid profileId.' } }, { status: 400 })
    }

    await connectDB()
    const messages = await AcademicVerificationMessage.find({ profileId })
      .sort({ createdAt: 1 })
      .lean()

    return NextResponse.json({
      inboundEmailConfigured: Boolean(process.env.ACADEMIC_INBOUND_EMAIL_DOMAIN),
      messages: messages.map((m) => ({
        _id: String(m._id),
        direction: m.direction,
        channel: m.channel,
        senderRole: m.senderRole,
        senderName: m.senderName,
        senderEmailMasked: m.senderEmailMasked ?? null,
        subject: m.subject,
        bodyText: m.bodyText,
        deliveryStatus: m.deliveryStatus ?? null,
        createdAt: m.createdAt instanceof Date ? m.createdAt.toISOString() : String(m.createdAt),
        attachments: (m.attachments ?? []).map((att) => ({
          vaultDocumentId: String(att.vaultDocumentId),
          originalFilename: att.originalFilename,
          mimeType: att.mimeType,
          sizeBytes: att.sizeBytes,
          signedPreviewUrl: buildSignedDocumentUrl({
            docId: String(att.vaultDocumentId),
            profileId,
            viewerRole: 'admin',
            viewerId: admin.adminId,
            mode: 'preview',
          }),
          signedDownloadUrl: buildSignedDocumentUrl({
            docId: String(att.vaultDocumentId),
            profileId,
            viewerRole: 'admin',
            viewerId: admin.adminId,
            mode: 'download',
          }),
        })),
      })),
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ profileId: string }> },
): Promise<NextResponse> {
  try {
    const admin = await requirePermission('academic_verification', 'approve')
    const { profileId } = await params
    if (!mongoose.Types.ObjectId.isValid(profileId)) {
      return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Invalid profileId.' } }, { status: 400 })
    }

    const body = await req.json().catch(() => ({}))
    const subject = String(body.subject ?? 'Academic Verification Update').trim().slice(0, 500)
    const message = String(body.message ?? body.bodyText ?? '').trim().slice(0, 20000)

    if (!message) {
      return NextResponse.json({ error: { code: 'VALIDATION_ERROR', message: 'Message body is required.' } }, { status: 400 })
    }

    await connectDB()
    const profile = await AcademicProfile.findById(profileId)
      .select('userId lifeFlowId fullName')
      .lean<{ _id: unknown; userId: unknown; lifeFlowId: string; fullName: string } | null>()
    if (!profile) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Academic profile not found.' } }, { status: 404 })
    }

    const user = await User.findById(profile.userId)
      .select('email name')
      .lean<{ email: string; name: string } | null>()

    const replyToken = createEmailReplyToken({
      userId: String(profile.userId),
      profileId,
    })
    const replyTo = buildReplyToAddress(replyToken)

    let deliveryStatus = 'failed'
    let providerMessageId: string | null = null
    let emailError: string | null = null

    if (user?.email) {
      try {
        const provider = await getNotificationService()
        const sendRes = await provider.send({
          to: user.email,
          subject,
          text: `${message}\n\n— ${admin.name}, LifeFlow Academic Verification`,
          ...(replyTo ? { replyTo } : {}),
          headers: { 'X-LifeFlow-Reply-Token': replyToken },
        } as never)
        if (sendRes.ok) {
          deliveryStatus = 'sent'
          providerMessageId = (sendRes as { messageId?: string }).messageId ?? null
        } else {
          emailError = sendRes.error ?? 'Email send failed'
        }
      } catch (err) {
        emailError = err instanceof Error ? err.message : 'Email send error'
      }
    } else {
      emailError = 'Student email not found'
    }

    const msgDoc = await recordOutboundVerificationMessage({
      userId: String(profile.userId),
      profileId,
      lifeFlowId: profile.lifeFlowId,
      adminId: admin.adminId,
      adminName: admin.name,
      studentEmail: user?.email ?? null,
      subject,
      bodyText: message,
      deliveryStatus,
      providerMessageId,
      replyToken,
      channel: 'email',
    })

    await Promise.all([
      createNotificationForUser({
        userId: String(profile.userId),
        type: 'general',
        title: subject,
        message: message.slice(0, 300),
      }).catch(() => {}),
      writeAuditLog({
        actor: admin,
        action: 'academic_verification_email_sent' as never,
        module: 'academic_verification',
        result: deliveryStatus === 'sent' ? 'success' : 'failure',
        target: { type: 'academic_profile', id: profileId },
        metadata: { messageId: String(msgDoc._id), deliveryStatus, emailError },
      }),
    ])

    return NextResponse.json(
      {
        ok: true,
        messageId: String(msgDoc._id),
        deliveryStatus,
        emailError,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
