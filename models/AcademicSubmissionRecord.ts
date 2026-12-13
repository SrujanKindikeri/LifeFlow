/**
 * models/AcademicSubmissionRecord.ts
 *
 * Immutable-snapshot record of every academic verification submission made by
 * a student (v1, v2, v3, ...). Previous submissions are NEVER overwritten when
 * a student uploads corrected documents and resubmits.
 */

import mongoose, { Document, Model, Schema } from 'mongoose'
import type { VerificationStatus } from '@/lib/academic/verification-status'
import type { AcademicDocType, DocumentReviewStatus, ICorrectionItem } from './AcademicProfile'

export interface ISubmissionDocumentSnapshot {
  docKey: string
  docType: AcademicDocType | string
  label: string
  vaultDocumentId: mongoose.Types.ObjectId
  originalFilename: string
  mimeType: string
  sizeBytes: number
  uploadedAt: Date
  version: number
  reviewStatus: DocumentReviewStatus
  reviewReason?: string | null
  reviewedByAdminName?: string | null
  reviewedAt?: Date | null
}

export interface ISubmissionTimelineEntry {
  status: VerificationStatus | string
  previousStatus?: string
  actorRole: 'student' | 'admin'
  actorId: string
  actorName?: string
  remarks?: string
  at: Date
}

export interface IAcademicSubmissionRecord extends Document {
  _id: mongoose.Types.ObjectId
  submissionId: string
  userId: mongoose.Types.ObjectId
  profileId: mongoose.Types.ObjectId
  lifeFlowId: string
  submissionVersion: number
  submittedAt: Date
  statusAtSubmission: VerificationStatus
  currentStatus: VerificationStatus
  profileSnapshot: {
    fullName: string
    enrollmentNumber: string
    universityName: string
    collegeName?: string
    campus?: string
    country: string
    state: string
    city?: string
    degree: string
    department: string
    branch?: string
    specialization?: string
    academicYear: string
    currentSemester: string
    expectedGraduationYear: number
  }
  documents: ISubmissionDocumentSnapshot[]
  adminRemarks?: string | null
  correctionsRequired?: string | null
  correctionItems: ICorrectionItem[]
  reviewedAt?: Date | null
  reviewedByAdminId?: string | null
  reviewedByAdminName?: string | null
  reviewTimeline: ISubmissionTimelineEntry[]
  createdAt: Date
  updatedAt: Date
}

const SubmissionDocumentSchema = new Schema<ISubmissionDocumentSnapshot>(
  {
    docKey:              { type: String, required: true, trim: true, maxlength: 100 },
    docType:             { type: String, required: true, trim: true, maxlength: 60 },
    label:               { type: String, required: true, trim: true, maxlength: 160 },
    vaultDocumentId:     { type: Schema.Types.ObjectId, ref: 'VaultDocument', required: true },
    originalFilename:    { type: String, required: true, trim: true, maxlength: 240 },
    mimeType:            { type: String, required: true, trim: true, maxlength: 120 },
    sizeBytes:           { type: Number, required: true, min: 0 },
    uploadedAt:          { type: Date, required: true },
    version:             { type: Number, default: 1 },
    reviewStatus: {
      type: String,
      enum: ['not_reviewed', 'verified', 'invalid', 'unreadable', 'missing', 'correction_required'],
      default: 'not_reviewed',
    },
    reviewReason:        { type: String, default: null, maxlength: 600 },
    reviewedByAdminName: { type: String, default: null, maxlength: 120 },
    reviewedAt:          { type: Date, default: null },
  },
  { _id: false },
)

const SubmissionTimelineSchema = new Schema<ISubmissionTimelineEntry>(
  {
    status:         { type: String, required: true, maxlength: 40 },
    previousStatus: { type: String, maxlength: 40 },
    actorRole:      { type: String, enum: ['student', 'admin'], required: true },
    actorId:        { type: String, required: true, maxlength: 64 },
    actorName:      { type: String, maxlength: 140 },
    remarks:        { type: String, maxlength: 1000 },
    at:             { type: Date, default: Date.now },
  },
  { _id: false },
)

const AcademicSubmissionRecordSchema = new Schema<IAcademicSubmissionRecord>(
  {
    submissionId:      { type: String, required: true, unique: true, index: true },
    userId:            { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    profileId:         { type: Schema.Types.ObjectId, ref: 'AcademicProfile', required: true, index: true },
    lifeFlowId:        { type: String, required: true, index: true },
    submissionVersion: { type: Number, required: true, min: 1 },
    submittedAt:       { type: Date, required: true, default: Date.now },
    statusAtSubmission: { type: String, required: true },
    currentStatus:      { type: String, required: true, index: true },
    profileSnapshot: {
      type: Schema.Types.Mixed,
      required: true,
    },
    documents:           { type: [SubmissionDocumentSchema], default: [] },
    adminRemarks:        { type: String, default: null, maxlength: 1000 },
    correctionsRequired: { type: String, default: null, maxlength: 1000 },
    correctionItems:     { type: [Schema.Types.Mixed] as never, default: [] },
    reviewedAt:          { type: Date, default: null },
    reviewedByAdminId:   { type: String, default: null, maxlength: 64 },
    reviewedByAdminName: { type: String, default: null, maxlength: 120 },
    reviewTimeline:      { type: [SubmissionTimelineSchema], default: [] },
  },
  { timestamps: true },
)

AcademicSubmissionRecordSchema.index({ userId: 1, submissionVersion: -1 })
AcademicSubmissionRecordSchema.index({ profileId: 1, submissionVersion: -1 })

const AcademicSubmissionRecord: Model<IAcademicSubmissionRecord> =
  mongoose.models.AcademicSubmissionRecord ||
  mongoose.model<IAcademicSubmissionRecord>(
    'AcademicSubmissionRecord',
    AcademicSubmissionRecordSchema,
  )

export default AcademicSubmissionRecord
