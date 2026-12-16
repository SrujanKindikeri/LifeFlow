import mongoose, { Document, Model, Schema } from 'mongoose'
import type { VerificationStatus } from '@/lib/academic/verification-status'

export type InstitutionType =
  | 'central_university'
  | 'state_university'
  | 'private_university'
  | 'deemed_university'
  | 'institute_of_national_importance'
  | 'autonomous_college'
  | 'affiliated_college'
  | 'other'

export type StudentStatus = 'active' | 'on_leave' | 'graduated' | 'dropped_out' | 'alumni'

export type GradingSystemType = 'cgpa_10' | 'cgpa_4' | 'percentage' | 'letter_grade' | 'custom'

export interface IPreviousAcademicRecord {
  id: string
  level: string
  institutionName: string
  boardOrUniversity?: string
  yearOfPassing?: string
  scoreOrGpa?: string
  notes?: string
}

export interface IInstitutionHistoryEntry {
  institutionId?: mongoose.Types.ObjectId | null
  universityName: string
  collegeName?: string
  state?: string
  degree?: string
  department?: string
  changedAt: Date
  reason?: string
}

// Canonical status set lives in lib/academic/verification-status.ts.
export type AcademicVerificationStatus = VerificationStatus

export interface ICorrectionItem {
  targetType?: 'field' | 'document'
  field: string
  label: string
  reason: string
  instruction: string
  additionalNotes?: string
  previousValue?: string
  newValue?: string
  resolved?: boolean
  resolvedAt?: Date | null
}

export interface ILastCorrectionRequestSummary {
  requestedAt: Date
  requestedByAdminId: string
  requestedByAdminName: string
  itemCount: number
  emailSent: boolean
  emailStatus: 'sent' | 'failed' | 'pending'
  emailError?: string
  resubmittedAt?: Date | null
}

export interface IVerificationHistoryEntry {
  status: AcademicVerificationStatus
  previousStatus?: AcademicVerificationStatus
  profileVersion?: number
  actionByRole: 'student' | 'admin'
  actorId: string
  actorName?: string
  reason?: string
  correctionsRequired?: string
  correctionItems?: ICorrectionItem[]
  at: Date
}

export interface ICvVersionEntry {
  vaultDocumentId: mongoose.Types.ObjectId
  filename: string
  uploadedAt: Date
}

export type AcademicDocType =
  | 'profile_photo'
  | 'resume'
  | 'id_card_front'
  | 'id_card_back'
  | 'identity_document'
  | 'marksheet_10th'
  | 'marksheet_12th'
  | 'marksheet_semester'
  | 'diploma_certificate'
  | 'degree_certificate'
  | 'internship_certificate'
  | 'course_certificate'
  | 'other'

export type DocumentReviewStatus =
  | 'not_reviewed'
  | 'verified'
  | 'invalid'
  | 'unreadable'
  | 'missing'
  | 'correction_required'
  | 'replacement_required'

export interface IAcademicReuploadRequest {
  mode: 'full' | 'selected'
  reason: string
  requiredDocuments: string[]
  requiredDocKeys: string[]
  requestedAt: Date
  requestedByAdminId: string
  requestedByAdminName: string
  fulfilledAt?: Date | null
}

export interface ISupportingAcademicDoc {
  id: string
  docType: AcademicDocType
  label: string
  vaultDocumentId: mongoose.Types.ObjectId
  originalFilename: string
  mimeType: string
  sizeBytes: number
  uploadedAt: Date
  isMandatory: boolean
  version: number
  versionHistory: Array<{
    vaultDocumentId: mongoose.Types.ObjectId
    originalFilename: string
    uploadedAt: Date
    version: number
  }>
}

export interface IDocumentReviewEntry {
  docKey: string
  docType: AcademicDocType
  label: string
  vaultDocumentId?: string | null
  status: DocumentReviewStatus
  reason?: string
  reviewedByAdminId?: string | null
  reviewedByAdminName?: string | null
  reviewedAt?: Date | null
}

export interface IVerificationChecklist {
  profileInfoReviewed: boolean
  academicDetailsReviewed: boolean
}

export interface ISubmittedProfileSnapshot {
  submissionVersion: number
  submittedAt: Date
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
  admissionYear: number
  expectedGraduationYear: number
  academicYear: string
  currentSemester: string
  sectionOrBatch?: string
  studentStatus: StudentStatus
  gradingSystem: GradingSystemType
  maxGpaScale: number
  profilePhotoDocId?: mongoose.Types.ObjectId | null
  cvVaultDocId?: mongoose.Types.ObjectId | null
  idCardFrontDocId?: mongoose.Types.ObjectId | null
  idCardBackDocId?: mongoose.Types.ObjectId | null
  supportingDocuments: ISupportingAcademicDoc[]
  previousRecords: IPreviousAcademicRecord[]
}

export interface IAcademicProfile extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string

  // Onboarding state
  onboardingCompleted: boolean
  onboardingStep: number
  completedAt?: Date | null

  // Institution information
  country: string
  state: string
  city?: string
  directoryInstitutionId?: mongoose.Types.ObjectId | null
  parentUniversityId?: mongoose.Types.ObjectId | null
  institutionType: InstitutionType
  universityName: string
  collegeName?: string
  campus?: string
  isManualInstitution: boolean
  institutionVerified: boolean
  currentInstitutionId?: mongoose.Types.ObjectId | null

  // Student information
  fullName: string
  enrollmentNumber: string
  degree: string
  department: string
  branch?: string
  specialization?: string
  admissionYear: number
  expectedGraduationYear: number

  // Academic information
  academicYear: string
  currentSemester: string
  currentSemesterId?: mongoose.Types.ObjectId | null
  sectionOrBatch?: string
  studentStatus: StudentStatus
  gradingSystem: GradingSystemType
  maxGpaScale: number
  attendanceTargetPercent: number

  // Student profile photo, ID card & CV (stored privately in Secure Document Vault — single source of truth)
  profilePhotoDocId?: mongoose.Types.ObjectId | null
  profilePhotoVersionHistory: ICvVersionEntry[]
  idCardFrontDocId?: mongoose.Types.ObjectId | null
  idCardBackDocId?: mongoose.Types.ObjectId | null
  cvVaultDocId?: mongoose.Types.ObjectId | null
  cvVersionHistory: ICvVersionEntry[]
  supportingDocuments: ISupportingAcademicDoc[]
  documentReviews: IDocumentReviewEntry[]
  verificationChecklist: IVerificationChecklist
  submittedSnapshot?: ISubmittedProfileSnapshot | null

  // Manual Academic Verification workflow
  submissionVersion: number
  verifiedVersion?: number | null
  assignedReviewerId?: string | null
  assignedReviewerName?: string | null
  reviewedAt?: Date | null
  reviewedByAdminId?: string | null
  verificationReason?: string
  correctionsRequired?: string
  correctionItems: ICorrectionItem[]
  lastCorrectionRequest?: ILastCorrectionRequestSummary | null
  reuploadRequest?: IAcademicReuploadRequest | null
  previousSubmittedSnapshot?: ISubmittedProfileSnapshot | null
  internalAdminNotes?: string
  verificationHistory: IVerificationHistoryEntry[]

  // Admin-controlled Academic Profile lock
  profileLocked?: boolean
  profileLockedAt?: Date | null
  profileLockedByAdminId?: string | null
  profileLockedByAdminName?: string | null
  profileLockReason?: string | null
  profileUnlockedAt?: Date | null
  profileUnlockedByAdminId?: string | null
  profileUnlockedByAdminName?: string | null

  // Transparent Study Analytics privacy controls
  studyTrackingPaused: boolean
  studyAnalyticsEnabled: boolean
  desktopFocusEnabled?: boolean
  websiteTrackingEnabled?: boolean
  excludedApps?: string[]
  dailyStudyGoalMinutes?: number
  weeklyStudyGoalMinutes?: number
  focusRetentionDays?: number
  idleThresholdSeconds?: number
  appCategories?: Record<string, string>

  // ── Academic profile verification ─────────────────────────────────────────
  /**
   * Admin-managed verification lifecycle status.
   * Defaults to 'not_submitted'.  Only changes via admin API.
   * Uses the canonical set from lib/academic/verification-status.ts.
   */
  verificationStatus: VerificationStatus
  /**
   * UTC timestamp of the most recent status transition.
   * Updated atomically with every verificationStatus write.
   */
  verificationStatusUpdatedAt: Date | null
  /**
   * AdminUser ObjectId string of the last admin who changed verificationStatus.
   */
  verificationReviewedBy: string | null
  /**
   * Optional admin note stored with the last status change.
   */
  verificationNote: string | null
  /**
   * UTC timestamp when the student submitted (or first transitioned from not_submitted).
   */
  submittedAt: Date | null

  // Historical preservation
  previousRecords: IPreviousAcademicRecord[]
  institutionHistory: IInstitutionHistoryEntry[]

  serverRevision: number
  createdAt: Date
  updatedAt: Date
}

const PreviousAcademicRecordSchema = new Schema<IPreviousAcademicRecord>(
  {
    id: { type: String, required: true, trim: true, maxlength: 64 },
    level: { type: String, required: true, trim: true, maxlength: 80 },
    institutionName: { type: String, required: true, trim: true, maxlength: 180 },
    boardOrUniversity: { type: String, trim: true, maxlength: 180 },
    yearOfPassing: { type: String, trim: true, maxlength: 16 },
    scoreOrGpa: { type: String, trim: true, maxlength: 40 },
    notes: { type: String, trim: true, maxlength: 400 },
  },
  { _id: false },
)

const InstitutionHistoryEntrySchema = new Schema<IInstitutionHistoryEntry>(
  {
    institutionId: { type: Schema.Types.ObjectId, ref: 'AcademicInstitution', default: null },
    universityName: { type: String, required: true, trim: true, maxlength: 180 },
    collegeName: { type: String, trim: true, maxlength: 180 },
    state: { type: String, trim: true, maxlength: 80 },
    degree: { type: String, trim: true, maxlength: 120 },
    department: { type: String, trim: true, maxlength: 120 },
    changedAt: { type: Date, default: Date.now },
    reason: { type: String, trim: true, maxlength: 240 },
  },
  { _id: false },
)

const AcademicProfileSchema = new Schema<IAcademicProfile>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },

    onboardingCompleted: { type: Boolean, default: false },
    onboardingStep: { type: Number, default: 1, min: 1, max: 5 },
    completedAt: { type: Date, default: null },

    country: { type: String, default: 'India', trim: true, maxlength: 80 },
    state: { type: String, default: '', trim: true, maxlength: 80 },
    city: { type: String, default: '', trim: true, maxlength: 80 },
    directoryInstitutionId: { type: Schema.Types.ObjectId, ref: 'IndianInstitution', default: null },
    parentUniversityId: { type: Schema.Types.ObjectId, ref: 'IndianInstitution', default: null },
    institutionType: {
      type: String,
      enum: [
        'central_university',
        'state_university',
        'private_university',
        'deemed_university',
        'institute_of_national_importance',
        'autonomous_college',
        'affiliated_college',
        'other',
      ],
      default: 'state_university',
    },
    universityName: { type: String, default: '', trim: true, maxlength: 200 },
    collegeName: { type: String, default: '', trim: true, maxlength: 200 },
    campus: { type: String, default: '', trim: true, maxlength: 120 },
    isManualInstitution: { type: Boolean, default: false },
    institutionVerified: { type: Boolean, default: false },
    currentInstitutionId: { type: Schema.Types.ObjectId, ref: 'AcademicInstitution', default: null },

    fullName: { type: String, default: '', trim: true, maxlength: 140 },
    enrollmentNumber: { type: String, default: '', trim: true, maxlength: 80 },
    degree: { type: String, default: '', trim: true, maxlength: 120 },
    department: { type: String, default: '', trim: true, maxlength: 140 },
    branch: { type: String, default: '', trim: true, maxlength: 140 },
    specialization: { type: String, default: '', trim: true, maxlength: 140 },
    admissionYear: { type: Number, default: () => new Date().getFullYear(), min: 1970, max: 2100 },
    expectedGraduationYear: { type: Number, default: () => new Date().getFullYear() + 4, min: 1970, max: 2100 },

    academicYear: { type: String, default: '', trim: true, maxlength: 30 },
    currentSemester: { type: String, default: '', trim: true, maxlength: 80 },
    currentSemesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', default: null },
    sectionOrBatch: { type: String, default: '', trim: true, maxlength: 60 },
    studentStatus: {
      type: String,
      enum: ['active', 'on_leave', 'graduated', 'dropped_out', 'alumni'],
      default: 'active',
    },
    gradingSystem: {
      type: String,
      enum: ['cgpa_10', 'cgpa_4', 'percentage', 'letter_grade', 'custom'],
      default: 'cgpa_10',
    },
    maxGpaScale: { type: Number, default: 10, min: 1, max: 100 },
    attendanceTargetPercent: { type: Number, default: 75, min: 1, max: 100 },

    profilePhotoDocId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', default: null },
    profilePhotoVersionHistory: {
      type: [
        new Schema(
          {
            vaultDocumentId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', required: true },
            filename: { type: String, required: true, trim: true, maxlength: 200 },
            uploadedAt: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    idCardFrontDocId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', default: null },
    idCardBackDocId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', default: null },
    cvVaultDocId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', default: null },
    cvVersionHistory: {
      type: [
        new Schema(
          {
            vaultDocumentId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', required: true },
            filename: { type: String, required: true, trim: true, maxlength: 200 },
            uploadedAt: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    supportingDocuments: {
      type: [
        new Schema(
          {
            id: { type: String, required: true, trim: true, maxlength: 80 },
            docType: { type: String, required: true, trim: true, maxlength: 60 },
            label: { type: String, required: true, trim: true, maxlength: 160 },
            vaultDocumentId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', required: true },
            originalFilename: { type: String, required: true, trim: true, maxlength: 240 },
            mimeType: { type: String, required: true, trim: true, maxlength: 120 },
            sizeBytes: { type: Number, required: true, min: 0 },
            uploadedAt: { type: Date, default: Date.now },
            isMandatory: { type: Boolean, default: false },
            version: { type: Number, default: 1 },
            versionHistory: { type: [Schema.Types.Mixed], default: [] },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    documentReviews: {
      type: [
        new Schema(
          {
            docKey: { type: String, required: true, trim: true, maxlength: 100 },
            docType: { type: String, required: true, trim: true, maxlength: 60 },
            label: { type: String, required: true, trim: true, maxlength: 160 },
            vaultDocumentId: { type: String, default: null },
            status: {
              type: String,
              enum: ['not_reviewed', 'verified', 'invalid', 'unreadable', 'missing', 'correction_required', 'replacement_required'],
              default: 'not_reviewed',
            },
            reason: { type: String, trim: true, maxlength: 600 },
            reviewedByAdminId: { type: String, default: null },
            reviewedByAdminName: { type: String, default: null },
            reviewedAt: { type: Date, default: null },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    verificationChecklist: {
      type: new Schema(
        {
          profileInfoReviewed: { type: Boolean, default: false },
          academicDetailsReviewed: { type: Boolean, default: false },
        },
        { _id: false },
      ),
      default: () => ({ profileInfoReviewed: false, academicDetailsReviewed: false }),
    },
    submittedSnapshot: {
      type: Schema.Types.Mixed,
      default: null,
    },

    submissionVersion: { type: Number, default: 0, min: 0 },
    verifiedVersion: { type: Number, default: null },
    assignedReviewerId: { type: String, default: null },
    assignedReviewerName: { type: String, default: null },
    reviewedAt: { type: Date, default: null },
    reviewedByAdminId: { type: String, default: null },
    verificationReason: { type: String, trim: true, maxlength: 1000 },
    correctionsRequired: { type: String, trim: true, maxlength: 1000 },
    correctionItems: {
      type: [
        new Schema(
          {
            targetType: { type: String, enum: ['field', 'document'], default: 'field' },
            field: { type: String, required: true, trim: true, maxlength: 80 },
            label: { type: String, required: true, trim: true, maxlength: 120 },
            reason: { type: String, required: true, trim: true, maxlength: 400 },
            instruction: { type: String, required: true, trim: true, maxlength: 600 },
            additionalNotes: { type: String, trim: true, maxlength: 400 },
            previousValue: { type: String, trim: true, maxlength: 400 },
            newValue: { type: String, trim: true, maxlength: 400 },
            resolved: { type: Boolean, default: false },
            resolvedAt: { type: Date, default: null },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    lastCorrectionRequest: {
      type: Schema.Types.Mixed,
      default: null,
    },
    previousSubmittedSnapshot: {
      type: Schema.Types.Mixed,
      default: null,
    },
    internalAdminNotes: { type: String, trim: true, maxlength: 2000 },
    verificationHistory: {
      type: [
        new Schema(
          {
            status: { type: String, required: true },
            previousStatus: { type: String },
            profileVersion: { type: Number },
            actionByRole: { type: String, enum: ['student', 'admin'], required: true },
            actorId: { type: String, required: true },
            actorName: { type: String, trim: true, maxlength: 120 },
            reason: { type: String, trim: true, maxlength: 1000 },
            correctionsRequired: { type: String, trim: true, maxlength: 1000 },
            correctionItems: { type: [Schema.Types.Mixed], default: [] },
            at: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },

    studyTrackingPaused: { type: Boolean, default: false },
    profileLocked: { type: Boolean, default: undefined },
    profileLockedAt: { type: Date, default: null },
    profileLockedByAdminId: { type: String, default: null },
    profileLockedByAdminName: { type: String, default: null },
    profileLockReason: { type: String, default: null, maxlength: 500 },
    profileUnlockedAt: { type: Date, default: null },
    profileUnlockedByAdminId: { type: String, default: null },
    profileUnlockedByAdminName: { type: String, default: null },
    studyAnalyticsEnabled: { type: Boolean, default: true },
    desktopFocusEnabled: { type: Boolean, default: false },
    websiteTrackingEnabled: { type: Boolean, default: false },
    excludedApps: { type: [String], default: [] },
    dailyStudyGoalMinutes: { type: Number, default: 120, min: 0, max: 1440 },
    weeklyStudyGoalMinutes: { type: Number, default: 600, min: 0, max: 10080 },
    focusRetentionDays: { type: Number, default: 90, min: 7, max: 365 },
    idleThresholdSeconds: { type: Number, default: 120, min: 30, max: 1800 },
    appCategories: { type: Schema.Types.Mixed, default: {} },
    reuploadRequest: {
      type: new Schema(
        {
          mode: { type: String, enum: ['full', 'selected'], required: true },
          reason: { type: String, required: true, trim: true, maxlength: 1000 },
          requiredDocuments: { type: [String], default: [] },
          requiredDocKeys: { type: [String], default: [] },
          requestedAt: { type: Date, required: true },
          requestedByAdminId: { type: String, required: true },
          requestedByAdminName: { type: String, required: true },
          fulfilledAt: { type: Date, default: null },
        },
        { _id: false },
      ),
      default: null,
    },

    // ── Academic profile verification ───────────────────────────────────────
    verificationStatus: {
      type: String,
      enum: ['not_submitted', 'pending', 'under_review', 'changes_requested', 'resubmitted', 'verified', 'rejected'],
      default: 'not_submitted',
      index: true,
    },
    verificationStatusUpdatedAt: { type: Date, default: null },
    verificationReviewedBy:      { type: String, default: null, maxlength: 64 },
    verificationNote:            { type: String, default: null, maxlength: 500 },
    submittedAt:                 { type: Date, default: null },

    previousRecords: { type: [PreviousAcademicRecordSchema], default: [] },
    institutionHistory: { type: [InstitutionHistoryEntrySchema], default: [] },

    serverRevision: { type: Number, default: 0 },
  },
  { timestamps: true },
)

const AcademicProfile: Model<IAcademicProfile> =
  mongoose.models.AcademicProfile ||
  mongoose.model<IAcademicProfile>('AcademicProfile', AcademicProfileSchema)

export default AcademicProfile
