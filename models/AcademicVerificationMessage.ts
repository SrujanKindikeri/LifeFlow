/**
 * models/AcademicVerificationMessage.ts
 *
 * Stores two-way academic verification communication (outbound admin emails,
 * inbound student email replies, and in-app student/admin messages) along with
 * attached VaultDocument references.
 *
 * SECURITY INVARIANTS
 * ───────────────────
 * - Every message is scoped to a single (userId, profileId).
 * - Attachments are stored exclusively in encrypted VaultDocument storage;
 *   never via public URLs.
 * - Inbound email replies are matched using a cryptographic replyToken AND
 *   verified against the student's registered User.email — never by subject or
 *   filename alone.
 * - externalEventId is uniquely indexed (sparse) so retried webhooks never
 *   create duplicate messages or duplicate attachment records.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'

export type VerificationMessageDirection = 'outbound' | 'inbound'
export type VerificationMessageChannel = 'email' | 'in_app'
export type VerificationMessageSenderRole = 'admin' | 'student'

export interface IVerificationMessageAttachment {
  vaultDocumentId: mongoose.Types.ObjectId
  originalFilename: string
  mimeType: string
  sizeBytes: number
  docType: string
  uploadedAt: Date
}

export interface IAcademicVerificationMessage extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  profileId: mongoose.Types.ObjectId
  lifeFlowId: string
  requestId?: mongoose.Types.ObjectId | null
  correctionId?: mongoose.Types.ObjectId | null
  deliveryId?: mongoose.Types.ObjectId | null

  direction: VerificationMessageDirection
  channel: VerificationMessageChannel
  senderRole: VerificationMessageSenderRole
  senderId: string
  senderName: string
  /** Masked or verified sender email snapshot for display */
  senderEmailMasked?: string | null

  subject: string
  bodyText: string
  bodyHtml?: string | null

  /** Outbound delivery status snapshot ('queued' | 'sent' | 'delivered' | 'bounced' | 'failed') */
  deliveryStatus?: string | null
  /** Provider Message-ID header for threading */
  providerMessageId?: string | null
  /** In-Reply-To header from inbound email */
  inReplyTo?: string | null
  /** Cryptographic HMAC reply token embedded in Reply-To address */
  replyToken?: string | null
  /** External webhook event ID for idempotency */
  externalEventId?: string | null

  attachments: IVerificationMessageAttachment[]
  readByAdminAt?: Date | null
  readByStudentAt?: Date | null

  createdAt: Date
  updatedAt: Date
}

const AttachmentSchema = new Schema<IVerificationMessageAttachment>(
  {
    vaultDocumentId:  { type: Schema.Types.ObjectId, ref: 'VaultDocument', required: true },
    originalFilename: { type: String, required: true, trim: true, maxlength: 240 },
    mimeType:         { type: String, required: true, trim: true, maxlength: 120 },
    sizeBytes:        { type: Number, required: true, min: 0 },
    docType:          { type: String, required: true, trim: true, maxlength: 60 },
    uploadedAt:       { type: Date, default: Date.now },
  },
  { _id: false },
)

const AcademicVerificationMessageSchema = new Schema<IAcademicVerificationMessage>(
  {
    userId:       { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    profileId:    { type: Schema.Types.ObjectId, ref: 'AcademicProfile', required: true, index: true },
    lifeFlowId:   { type: String, required: true, index: true },
    requestId:    { type: Schema.Types.ObjectId, ref: 'VerificationRequest', default: null, index: true },
    correctionId: { type: Schema.Types.ObjectId, ref: 'AcademicVerificationCorrection', default: null },
    deliveryId:   { type: Schema.Types.ObjectId, ref: 'AcademicEmailDelivery', default: null },

    direction:  { type: String, enum: ['outbound', 'inbound'], required: true },
    channel:    { type: String, enum: ['email', 'in_app'], required: true },
    senderRole: { type: String, enum: ['admin', 'student'], required: true },
    senderId:   { type: String, required: true, maxlength: 64 },
    senderName: { type: String, required: true, trim: true, maxlength: 140 },
    senderEmailMasked: { type: String, default: null, maxlength: 120 },

    subject:  { type: String, required: true, trim: true, maxlength: 500 },
    bodyText: { type: String, required: true, maxlength: 20000 },
    bodyHtml: { type: String, default: null, maxlength: 50000 },

    deliveryStatus:    { type: String, default: null, maxlength: 40 },
    providerMessageId: { type: String, default: null, maxlength: 256, index: true },
    inReplyTo:         { type: String, default: null, maxlength: 256 },
    replyToken:        { type: String, default: null, maxlength: 256, index: true },
    externalEventId:   { type: String, maxlength: 256 },

    attachments:     { type: [AttachmentSchema], default: [] },
    readByAdminAt:   { type: Date, default: null },
    readByStudentAt: { type: Date, default: null },
  },
  { timestamps: true },
)

AcademicVerificationMessageSchema.index({ profileId: 1, createdAt: 1 })
AcademicVerificationMessageSchema.index({ externalEventId: 1 }, { unique: true, sparse: true })

const AcademicVerificationMessage: Model<IAcademicVerificationMessage> =
  mongoose.models.AcademicVerificationMessage ||
  mongoose.model<IAcademicVerificationMessage>(
    'AcademicVerificationMessage',
    AcademicVerificationMessageSchema,
  )

export default AcademicVerificationMessage
