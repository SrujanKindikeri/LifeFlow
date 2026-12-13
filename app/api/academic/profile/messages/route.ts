/**
 * GET  /api/academic/profile/messages
 *   — Student fetches their own academic verification email/in-app conversation
 *     with time-limited authenticated attachment links.
 *
 * POST /api/academic/profile/messages
 *   — Student sends a secure in-app reply (text + optional PDF/JPG/JPEG/PNG
 *     attachments) to the academic verification team.
 */

import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { buildSignedDocumentUrl } from '@/lib/academic/document-links'
import {
  notifyAdminsOfStudentReply,
  storeVerificationAttachments,
  type RawAttachmentInput,
} from '@/lib/academic/verification-messages'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicVerificationMessage from '@/models/AcademicVerificationMessage'
import AuditLog from '@/models/AuditLog'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId: auth.userId })
      .select('_id')
      .lean()
    if (!profile) {
      return NextResponse.json({ messages: [], inboundEmailConfigured: Boolean(process.env.ACADEMIC_INBOUND_EMAIL_DOMAIN) })
    }

    const messages = await AcademicVerificationMessage.find({
      profileId: profile._id,
      userId: auth.userId,
    })
      .sort({ createdAt: 1 })
      .lean()

    const profileIdStr = String(profile._id)

    return NextResponse.json({
      inboundEmailConfigured: Boolean(process.env.ACADEMIC_INBOUND_EMAIL_DOMAIN),
      messages: messages.map((m) => ({
        _id: String(m._id),
        direction: m.direction,
        channel: m.channel,
        senderRole: m.senderRole,
        senderName: m.senderName,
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
            profileId: profileIdStr,
            viewerRole: 'student',
            viewerId: auth.userId,
            mode: 'preview',
          }),
          signedDownloadUrl: buildSignedDocumentUrl({
            docId: String(att.vaultDocumentId),
            profileId: profileIdStr,
            viewerRole: 'student',
            viewerId: auth.userId,
            mode: 'download',
          }),
        })),
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()

    const profile = await AcademicProfile.findOne({ userId: auth.userId })
      .select('_id userId lifeFlowId fullName assignedReviewerId')
      .lean<{
        _id: mongoose.Types.ObjectId
        userId: mongoose.Types.ObjectId
        lifeFlowId: string
        fullName: string
        assignedReviewerId?: string | null
      } | null>()

    if (!profile) {
      return NextResponse.json({ error: 'Academic profile not found.' }, { status: 404 })
    }

    let subject = 'Student Reply: Academic Verification'
    let bodyText = ''
    const rawAttachments: RawAttachmentInput[] = []

    const contentType = req.headers.get('content-type') || ''
    if (contentType.includes('multipart/form-data')) {
      const fd = await req.formData()
      subject = String(fd.get('subject') ?? subject).trim().slice(0, 500) || subject
      bodyText = String(fd.get('bodyText') ?? fd.get('message') ?? '').trim().slice(0, 20000)
      const files = fd.getAll('files').concat(fd.getAll('file'))
      for (const f of files) {
        if (f instanceof File && f.size > 0) {
          rawAttachments.push({
            filename: f.name,
            mimeType: f.type,
            buffer: Buffer.from(await f.arrayBuffer()),
          })
        }
      }
    } else {
      const body = await req.json().catch(() => ({}))
      subject = String(body.subject ?? subject).trim().slice(0, 500) || subject
      bodyText = String(body.bodyText ?? body.message ?? '').trim().slice(0, 20000)
    }

    if (!bodyText && rawAttachments.length === 0) {
      return NextResponse.json({ error: 'Please enter a message or attach at least one document.' }, { status: 400 })
    }

    const { stored, rejected } = await storeVerificationAttachments({
      userId: auth.userId,
      profileId: String(profile._id),
      lifeFlowId: profile.lifeFlowId,
      attachments: rawAttachments,
      sourceLabel: 'Student Reply Attachment',
    })

    if (rawAttachments.length > 0 && stored.length === 0 && !bodyText) {
      return NextResponse.json(
        { error: rejected[0]?.reason || 'All attachments were rejected.' },
        { status: 400 },
      )
    }

    const msg = await AcademicVerificationMessage.create({
      userId: profile.userId,
      profileId: profile._id,
      lifeFlowId: profile.lifeFlowId,
      direction: 'inbound',
      channel: 'in_app',
      senderRole: 'student',
      senderId: auth.userId,
      senderName: profile.fullName || 'Student',
      subject,
      bodyText: bodyText || `Uploaded ${stored.length} attachment(s).`,
      attachments: stored,
    })

    await Promise.all([
      notifyAdminsOfStudentReply({
        studentName: profile.fullName || 'Student',
        lifeFlowId: profile.lifeFlowId,
        profileId: String(profile._id),
        attachmentCount: stored.length,
        assignedReviewerId: profile.assignedReviewerId ?? null,
      }),
      AuditLog.create({
        actorId: auth.userId,
        actorRole: 'student',
        actorName: profile.fullName || 'Student',
        action: 'academic_in_app_reply_sent' as never,
        module: 'academic_verification',
        result: 'success',
        target: { type: 'academic_profile', id: String(profile._id) },
        metadata: {
          messageId: String(msg._id),
          attachmentCount: stored.length,
        },
      }).catch(() => {}),
    ])

    return NextResponse.json(
      {
        ok: true,
        messageId: String(msg._id),
        storedAttachments: stored.length,
        rejectedAttachments: rejected,
      },
      { status: 201 },
    )
  } catch (err) {
    return handleApiAuthError(err)
  }
}
