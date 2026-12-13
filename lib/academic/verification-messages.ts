/**
 * lib/academic/verification-messages.ts
 *
 * Shared helpers for two-way academic verification communication:
 * - Cryptographic HMAC-SHA256 Reply-To token generation & verification
 * - Recording outbound admin emails & inbound student replies
 * - Securely encrypting & storing email/in-app attachments in VaultDocument
 * - Notifying admins when a student replies
 */

import 'server-only'
import crypto from 'node:crypto'
import mongoose from 'mongoose'
import { sniffVerificationMimeType } from '@/lib/academic/verification-file-sniff'
import { encryptVaultBuffer, generateDocumentDek, wrapDocumentDek } from '@/lib/vault/crypto'
import { writeEncryptedVaultBlob } from '@/lib/vault/storage'
import AcademicProfile from '@/models/AcademicProfile'
import AcademicVerificationMessage, {
  type IVerificationMessageAttachment,
} from '@/models/AcademicVerificationMessage'
import { maskEmail } from '@/models/AcademicEmailDelivery'
import AdminUser from '@/models/AdminUser'
import Notification from '@/models/Notification'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'

export interface EmailReplyTokenPayload {
  userId: string
  profileId: string
  requestId?: string | null
  iat: number
}

function getReplyTokenSecret(): string {
  return (
    process.env.ACADEMIC_REPLY_TOKEN_SECRET ||
    process.env.SESSION_SECRET ||
    process.env.ADMIN_SESSION_SECRET ||
    'lifeflow-dev-reply-token-secret-32chars'
  )
}

export function createEmailReplyToken(input: {
  userId: string
  profileId: string
  requestId?: string | null
}): string {
  const payload: EmailReplyTokenPayload = {
    userId: input.userId,
    profileId: input.profileId,
    requestId: input.requestId ?? null,
    iat: Date.now(),
  }
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const sig = crypto
    .createHmac('sha256', getReplyTokenSecret())
    .update(encoded)
    .digest('base64url')
  return `${encoded}.${sig}`
}

export function verifyEmailReplyToken(token: string): EmailReplyTokenPayload | null {
  if (!token || typeof token !== 'string') return null
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [encoded, sig] = parts
  if (!encoded || !sig) return null

  const expectedSig = crypto
    .createHmac('sha256', getReplyTokenSecret())
    .update(encoded)
    .digest('base64url')

  const sigBuf = Buffer.from(sig, 'utf8')
  const expBuf = Buffer.from(expectedSig, 'utf8')
  if (sigBuf.length !== expBuf.length) return null
  if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as EmailReplyTokenPayload
    if (!parsed?.userId || !parsed?.profileId) return null
    return parsed
  } catch {
    return null
  }
}

export function buildReplyToAddress(token: string): string | undefined {
  const domain = process.env.ACADEMIC_INBOUND_EMAIL_DOMAIN?.trim()
  if (!domain) return undefined
  return `verify+${token}@${domain}`
}

export function extractReplyTokenFromAddresses(addresses: string[]): string | null {
  for (const addr of addresses) {
    const match = addr.match(/verify\+([A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)@/i)
    if (match?.[1]) return match[1]
  }
  return null
}

const ALLOWED_ATTACHMENT_EXT = new Set(['pdf', 'jpg', 'jpeg', 'png'])
const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024 // 10 MB

async function getOrCreateReplyAttachmentFolder(userId: string, lifeFlowId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  let folder = await VaultFolder.findOne({
    userId: uid,
    name: 'Academic Verification Documents',
    deleted: false,
  })
  if (!folder) {
    folder = await VaultFolder.create({
      userId: uid,
      lifeFlowId,
      name: 'Academic Verification Documents',
      parentId: null,
      color: '#6366F1',
    })
  }
  return folder
}

export interface RawAttachmentInput {
  filename: string
  mimeType?: string
  buffer: Buffer
}

export async function storeVerificationAttachments(params: {
  userId: string
  profileId: string
  lifeFlowId: string
  attachments: RawAttachmentInput[]
  sourceLabel: string
}): Promise<{
  stored: IVerificationMessageAttachment[]
  rejected: Array<{ filename: string; reason: string }>
}> {
  const stored: IVerificationMessageAttachment[] = []
  const rejected: Array<{ filename: string; reason: string }> = []

  if (params.attachments.length === 0) return { stored, rejected }

  const profile = await AcademicProfile.findById(params.profileId)
  if (!profile) {
    return {
      stored: [],
      rejected: params.attachments.map((a) => ({ filename: a.filename, reason: 'Profile not found' })),
    }
  }

  const folder = await getOrCreateReplyAttachmentFolder(params.userId, params.lifeFlowId)
  const now = new Date()

  for (const att of params.attachments.slice(0, 10)) {
    const safeName = (att.filename || 'attachment').replace(/["\\\r\n]/g, '_').slice(0, 200)
    const ext = safeName.split('.').pop()?.toLowerCase() ?? ''
    if (!ALLOWED_ATTACHMENT_EXT.has(ext)) {
      rejected.push({ filename: safeName, reason: 'Only PDF, JPG, JPEG, and PNG attachments are accepted.' })
      continue
    }
    if (att.buffer.length <= 0 || att.buffer.length > MAX_ATTACHMENT_BYTES) {
      rejected.push({ filename: safeName, reason: 'Attachment size must be between 1 byte and 10 MB.' })
      continue
    }
    const sniffed = sniffVerificationMimeType(att.buffer)
    if (!sniffed || sniffed === 'image/webp') {
      rejected.push({ filename: safeName, reason: 'Attachment signature does not match PDF, JPG, or PNG.' })
      continue
    }
    if (ext === 'pdf' && sniffed !== 'application/pdf') {
      rejected.push({ filename: safeName, reason: 'PDF signature mismatch.' })
      continue
    }
    if ((ext === 'jpg' || ext === 'jpeg') && sniffed !== 'image/jpeg') {
      rejected.push({ filename: safeName, reason: 'JPEG signature mismatch.' })
      continue
    }
    if (ext === 'png' && sniffed !== 'image/png') {
      rejected.push({ filename: safeName, reason: 'PNG signature mismatch.' })
      continue
    }

    const dek = generateDocumentDek()
    const encryptedEnvelope = encryptVaultBuffer(att.buffer, dek)
    const wrappedDek = wrapDocumentDek(dek)
    const checksumSha256 = crypto.createHash('sha256').update(att.buffer).digest('hex')
    const storageKey = `academic-docs/${params.userId}/${crypto.randomUUID()}`

    const storageProvider = await writeEncryptedVaultBlob({
      userId: params.userId,
      storageKey,
      encryptedBuffer: encryptedEnvelope,
    })

    const vaultDoc = await VaultDocument.create({
      userId: new mongoose.Types.ObjectId(params.userId),
      lifeFlowId: params.lifeFlowId,
      folderId: folder._id,
      title: `${params.sourceLabel}: ${safeName}`,
      description: `Academic Verification Reply Attachment (${safeName})`,
      tags: ['academic-verification', 'reply-attachment'],
      originalFilename: safeName,
      mimeType: sniffed,
      extension: ext,
      sizeBytes: att.buffer.length,
      encryptedSizeBytes: encryptedEnvelope.length,
      storageKey,
      storageProvider,
      checksumSha256,
      wrappedDek,
      deleted: false,
    })

    const docId = crypto.randomUUID()
    profile.supportingDocuments = [
      ...(profile.supportingDocuments ?? []),
      {
        id: docId,
        docType: 'other',
        label: `${params.sourceLabel}: ${safeName}`.slice(0, 160),
        vaultDocumentId: vaultDoc._id,
        originalFilename: safeName,
        mimeType: sniffed,
        sizeBytes: att.buffer.length,
        uploadedAt: now,
        isMandatory: false,
        version: 1,
        versionHistory: [],
      },
    ]

    profile.documentReviews = [
      ...(profile.documentReviews ?? []),
      {
        docKey: `supporting:${docId}`,
        docType: 'other',
        label: `${params.sourceLabel}: ${safeName}`.slice(0, 160),
        vaultDocumentId: String(vaultDoc._id),
        status: 'not_reviewed',
      },
    ]

    stored.push({
      vaultDocumentId: vaultDoc._id,
      originalFilename: safeName,
      mimeType: sniffed,
      sizeBytes: att.buffer.length,
      docType: 'other',
      uploadedAt: now,
    })
  }

  if (stored.length > 0) {
    profile.serverRevision += 1
    await profile.save()
  }

  return { stored, rejected }
}

export async function recordOutboundVerificationMessage(input: {
  userId: mongoose.Types.ObjectId | string
  profileId: mongoose.Types.ObjectId | string
  lifeFlowId: string
  requestId?: mongoose.Types.ObjectId | string | null
  correctionId?: mongoose.Types.ObjectId | string | null
  deliveryId?: mongoose.Types.ObjectId | string | null
  adminId: string
  adminName: string
  studentEmail?: string | null
  subject: string
  bodyText: string
  bodyHtml?: string | null
  deliveryStatus?: string | null
  providerMessageId?: string | null
  replyToken?: string | null
  channel?: 'email' | 'in_app'
}) {
  return AcademicVerificationMessage.create({
    userId: input.userId,
    profileId: input.profileId,
    lifeFlowId: input.lifeFlowId,
    requestId: input.requestId ?? null,
    correctionId: input.correctionId ?? null,
    deliveryId: input.deliveryId ?? null,
    direction: 'outbound',
    channel: input.channel ?? 'email',
    senderRole: 'admin',
    senderId: input.adminId,
    senderName: input.adminName,
    senderEmailMasked: input.studentEmail ? maskEmail(input.studentEmail) : null,
    subject: input.subject.slice(0, 500),
    bodyText: input.bodyText.slice(0, 20000),
    bodyHtml: input.bodyHtml ? input.bodyHtml.slice(0, 50000) : null,
    deliveryStatus: input.deliveryStatus ?? null,
    providerMessageId: input.providerMessageId ?? null,
    replyToken: input.replyToken ?? null,
    attachments: [],
  })
}

export async function notifyAdminsOfStudentReply(params: {
  studentName: string
  lifeFlowId: string
  profileId: string
  attachmentCount: number
  assignedReviewerId?: string | null
}) {
  const admins = await AdminUser.find({
    status: 'active',
    isActive: true,
    role: { $in: ['super_admin', 'admin', 'academic_reviewer'] },
  })
    .select('_id')
    .lean()

  // Also create an in-app notification record if any admin has a linked userId or log for admin center
  const msg =
    params.attachmentCount > 0
      ? `${params.studentName} (${params.lifeFlowId}) replied to academic verification with ${params.attachmentCount} attachment(s).`
      : `${params.studentName} (${params.lifeFlowId}) sent a reply regarding academic verification.`

  if (admins.length > 0) {
    // Store a Notification entry keyed to assigned reviewer or first admin for dashboard visibility
    await Notification.create({
      userId: params.assignedReviewerId && mongoose.Types.ObjectId.isValid(params.assignedReviewerId)
        ? new mongoose.Types.ObjectId(params.assignedReviewerId)
        : admins[0]._id,
      lifeFlowId: params.lifeFlowId,
      type: 'general',
      title: 'New Academic Verification Reply',
      message: msg,
      read: false,
    }).catch(() => {})
  }
}
