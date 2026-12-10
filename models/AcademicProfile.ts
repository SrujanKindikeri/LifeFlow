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

  // Student ID card (stored privately in Secure Document Vault)
  idCardFrontDocId?: mongoose.Types.ObjectId | null
  idCardBackDocId?: mongoose.Types.ObjectId | null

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

    idCardFrontDocId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', default: null },
    idCardBackDocId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', default: null },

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
