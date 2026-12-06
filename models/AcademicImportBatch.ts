import mongoose, { Document, Model, Schema } from 'mongoose'

export type AcademicDocumentCategory =
  | 'student_id_card'
  | 'admission_document'
  | 'academic_timetable'
  | 'subject_registration'
  | 'attendance_report'
  | 'assignment_sheet'
  | 'project_brief'
  | 'exam_schedule'
  | 'syllabus_document'
  | 'grade_card'
  | 'semester_result'
  | 'transcript'
  | 'certificate'
  | 'resume'
  | 'placement_document'
  | 'study_notes'
  | 'unknown'

export type TargetAcademicModule =
  | 'profile'
  | 'manager'
  | 'timetable'
  | 'attendance'
  | 'assignments'
  | 'exams'
  | 'gpa'
  | 'study'
  | 'career'
  | 'flashcards'
  | 'unassigned'

export type FieldValidationStatus = 'valid' | 'requires_review' | 'invalid' | 'conflict'
export type FieldApprovalStatus = 'pending' | 'approved' | 'edited' | 'rejected'
export type FileProcessingStatus = 'uploaded' | 'processing' | 'classified' | 'failed' | 'removed'

export interface IExtractedAcademicField {
  fieldId: string
  documentId: string
  sourceFilename: string
  pageNumber?: number | null
  sourceText?: string
  targetModule: TargetAcademicModule
  recordGroupKey: string
  fieldName: string
  originalValue: unknown
  editedValue?: unknown
  confidence: number // 0..1
  validationStatus: FieldValidationStatus
  validationMessage?: string
  approvalStatus: FieldApprovalStatus
  conflictWithFieldId?: string
}

export interface IBatchDocumentEntry {
  documentId: string // VaultDocument._id string
  filename: string
  mimeType: string
  sizeBytes: number
  checksumSha256: string
  status: FileProcessingStatus
  errorMessage?: string
  classifications: AcademicDocumentCategory[]
  classificationConfidence: number
  pageCount: number
  ocrEngine?: string
  ocrConfidenceAvg?: number | null
  ocrRegionsCount?: number
  warnings?: string[]
  providerUsed?: string
  modelUsed?: string
  extractedText?: string
  usedVisionFallback?: boolean
  duplicateOfBatchId?: string
}

export interface IApprovalAuditEntry {
  at: Date
  action: 'extracted' | 'reclassified' | 'text_reanalyzed' | 'field_edited' | 'field_approved' | 'field_rejected' | 'batch_committed' | 'retry_requested' | 'batch_cancelled'
  actorUserId: string
  summary: string
  idempotencyKey?: string
}

export interface IAcademicImportBatch extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  semesterId?: mongoose.Types.ObjectId | null
  status: 'processing' | 'in_review' | 'partially_approved' | 'approved' | 'failed' | 'cancelled'
  cancelled: boolean
  batchProgress: {
    totalDocuments: number
    processedDocuments: number
    failedDocuments: number
  }
  documents: IBatchDocumentEntry[]
  fields: IExtractedAcademicField[]
  conflicts: Array<{
    id: string
    message: string
    fieldIds: string[]
    resolved: boolean
  }>
  committedIdempotencyKeys: string[]
  commitSummary?: {
    createdCounts: Record<string, number>
    skippedCounts: Record<string, number>
    committedAt: Date
  }
  auditTrail: IApprovalAuditEntry[]
  createdAt: Date
  updatedAt: Date
}

const ExtractedFieldSchema = new Schema<IExtractedAcademicField>(
  {
    fieldId: { type: String, required: true },
    documentId: { type: String, required: true },
    sourceFilename: { type: String, required: true, maxlength: 220 },
    pageNumber: { type: Number, default: null },
    sourceText: { type: String, maxlength: 600 },
    targetModule: {
      type: String,
      enum: ['profile', 'manager', 'timetable', 'attendance', 'assignments', 'exams', 'gpa', 'study', 'career', 'flashcards', 'unassigned'],
      required: true,
    },
    recordGroupKey: { type: String, required: true, maxlength: 120 },
    fieldName: { type: String, required: true, maxlength: 100 },
    originalValue: { type: Schema.Types.Mixed, required: true },
    editedValue: { type: Schema.Types.Mixed },
    confidence: { type: Number, required: true, min: 0, max: 1 },
    validationStatus: {
      type: String,
      enum: ['valid', 'requires_review', 'invalid', 'conflict'],
      default: 'requires_review',
    },
    validationMessage: { type: String, maxlength: 400 },
    approvalStatus: {
      type: String,
      enum: ['pending', 'approved', 'edited', 'rejected'],
      default: 'pending',
    },
    conflictWithFieldId: { type: String },
  },
  { _id: false },
)

const BatchDocumentSchema = new Schema<IBatchDocumentEntry>(
  {
    documentId: { type: String, required: true },
    filename: { type: String, required: true, maxlength: 220 },
    mimeType: { type: String, required: true, maxlength: 120 },
    sizeBytes: { type: Number, required: true, min: 0 },
    checksumSha256: { type: String, required: true, maxlength: 128 },
    status: {
      type: String,
      enum: ['uploaded', 'processing', 'classified', 'failed', 'removed'],
      default: 'uploaded',
    },
    errorMessage: { type: String, maxlength: 400 },
    classifications: { type: [String], default: ['unknown'] },
    classificationConfidence: { type: Number, default: 0, min: 0, max: 1 },
    pageCount: { type: Number, default: 1, min: 0 },
    ocrEngine: { type: String, maxlength: 60 },
    ocrConfidenceAvg: { type: Number, default: null },
    ocrRegionsCount: { type: Number, default: 0 },
    warnings: { type: [String], default: [] },
    providerUsed: { type: String, maxlength: 80 },
    modelUsed: { type: String, maxlength: 120 },
    extractedText: { type: String, maxlength: 24000 },
    usedVisionFallback: { type: Boolean, default: false },
    duplicateOfBatchId: { type: String },
  },
  { _id: false },
)

const AuditEntrySchema = new Schema<IApprovalAuditEntry>(
  {
    at: { type: Date, default: Date.now },
    action: {
      type: String,
      enum: ['extracted', 'reclassified', 'text_reanalyzed', 'field_edited', 'field_approved', 'field_rejected', 'batch_committed', 'retry_requested', 'batch_cancelled'],
      required: true,
    },
    actorUserId: { type: String, required: true },
    summary: { type: String, required: true, maxlength: 400 },
    idempotencyKey: { type: String, maxlength: 120 },
  },
  { _id: false },
)

const AcademicImportBatchSchema = new Schema<IAcademicImportBatch>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', default: null },
    status: {
      type: String,
      enum: ['processing', 'in_review', 'partially_approved', 'approved', 'failed', 'cancelled'],
      default: 'in_review',
    },
    cancelled: { type: Boolean, default: false },
    batchProgress: {
      type: new Schema(
        {
          totalDocuments: { type: Number, default: 0 },
          processedDocuments: { type: Number, default: 0 },
          failedDocuments: { type: Number, default: 0 },
        },
        { _id: false },
      ),
      default: () => ({ totalDocuments: 0, processedDocuments: 0, failedDocuments: 0 }),
    },
    documents: { type: [BatchDocumentSchema], default: [] },
    fields: { type: [ExtractedFieldSchema], default: [] },
    conflicts: {
      type: [
        new Schema(
          {
            id: { type: String, required: true },
            message: { type: String, required: true, maxlength: 400 },
            fieldIds: { type: [String], default: [] },
            resolved: { type: Boolean, default: false },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    committedIdempotencyKeys: { type: [String], default: [] },
    commitSummary: {
      type: new Schema(
        {
          createdCounts: { type: Schema.Types.Mixed, default: {} },
          skippedCounts: { type: Schema.Types.Mixed, default: {} },
          committedAt: { type: Date },
        },
        { _id: false },
      ),
      default: undefined,
    },
    auditTrail: { type: [AuditEntrySchema], default: [] },
  },
  { timestamps: true },
)

AcademicImportBatchSchema.index({ userId: 1, createdAt: -1 })

const AcademicImportBatch: Model<IAcademicImportBatch> =
  mongoose.models.AcademicImportBatch ||
  mongoose.model<IAcademicImportBatch>('AcademicImportBatch', AcademicImportBatchSchema)

export default AcademicImportBatch
