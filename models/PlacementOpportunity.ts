import mongoose, { Document, Model, Schema } from 'mongoose'

export type PlacementWorkMode = 'onsite' | 'hybrid' | 'remote'
export type PlacementEmploymentType = 'full_time' | 'internship' | 'intern_to_fte' | 'part_time' | 'contract'
export type PlacementOpportunityStatus = 'draft' | 'scheduled' | 'published' | 'closed' | 'archived'

export interface IPlacementAnnouncement {
  id: string
  title: string
  message: string
  createdAt: Date
  createdBy: string
}

export interface IPlacementSupportingDoc {
  title: string
  url: string
  mimeType?: string
}

export interface IPlacementOpportunity extends Document {
  _id: mongoose.Types.ObjectId
  companyId?: mongoose.Types.ObjectId | null
  companyName: string
  companyLogoUrl?: string
  title: string
  description: string
  responsibilities: string[]
  additionalInstructions?: string
  roleCategory: string
  location: string
  workMode: PlacementWorkMode
  employmentType: PlacementEmploymentType
  ctcDisplay?: string
  ctcMinLpa?: number | null
  ctcMaxLpa?: number | null
  minCgpa?: number | null
  maxCgpa?: number | null
  eligibleDegrees: string[]
  eligibleBranches: string[]
  eligibleGraduationYears: number[]
  requiredSkills: string[]
  maxActiveBacklogs?: number | null
  otherEligibilityConditions?: string
  selectionProcess: string[]
  applicationOpenAt?: Date | null
  applicationDeadline?: Date | null
  driveDate?: Date | null
  applicationUrl?: string
  internalApplyEnabled: boolean
  contactInfo?: string
  supportingDocuments: IPlacementSupportingDoc[]
  announcements: IPlacementAnnouncement[]
  status: PlacementOpportunityStatus
  publishedAt?: Date | null
  createdByAdminId: string
  updatedByAdminId?: string
  createdAt: Date
  updatedAt: Date
}

const PlacementOpportunitySchema = new Schema<IPlacementOpportunity>(
  {
    companyId: { type: Schema.Types.ObjectId, ref: 'PlacementCompany', default: null },
    companyName: { type: String, required: true, trim: true, maxlength: 160, index: true },
    companyLogoUrl: { type: String, trim: true, maxlength: 500 },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    description: { type: String, required: true, trim: true, maxlength: 8000 },
    responsibilities: { type: [String], default: [] },
    additionalInstructions: { type: String, trim: true, maxlength: 4000 },
    roleCategory: { type: String, trim: true, maxlength: 100, default: 'Software Engineering' },
    location: { type: String, trim: true, maxlength: 160, default: 'India' },
    workMode: { type: String, enum: ['onsite', 'hybrid', 'remote'], default: 'onsite' },
    employmentType: {
      type: String,
      enum: ['full_time', 'internship', 'intern_to_fte', 'part_time', 'contract'],
      default: 'full_time',
    },
    ctcDisplay: { type: String, trim: true, maxlength: 120 },
    ctcMinLpa: { type: Number, min: 0, default: null },
    ctcMaxLpa: { type: Number, min: 0, default: null },
    minCgpa: { type: Number, min: 0, max: 10, default: null },
    maxCgpa: { type: Number, min: 0, max: 10, default: null },
    eligibleDegrees: { type: [String], default: [] },
    eligibleBranches: { type: [String], default: [] },
    eligibleGraduationYears: { type: [Number], default: [] },
    requiredSkills: { type: [String], default: [] },
    maxActiveBacklogs: { type: Number, min: 0, default: null },
    otherEligibilityConditions: { type: String, trim: true, maxlength: 1000 },
    selectionProcess: { type: [String], default: [] },
    applicationOpenAt: { type: Date, default: null },
    applicationDeadline: { type: Date, default: null, index: true },
    driveDate: { type: Date, default: null },
    applicationUrl: { type: String, trim: true, maxlength: 500 },
    internalApplyEnabled: { type: Boolean, default: true },
    contactInfo: { type: String, trim: true, maxlength: 300 },
    supportingDocuments: {
      type: [
        new Schema(
          {
            title: { type: String, required: true, trim: true, maxlength: 160 },
            url: { type: String, required: true, trim: true, maxlength: 500 },
            mimeType: { type: String, trim: true, maxlength: 100 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    announcements: {
      type: [
        new Schema(
          {
            id: { type: String, required: true },
            title: { type: String, required: true, trim: true, maxlength: 160 },
            message: { type: String, required: true, trim: true, maxlength: 1500 },
            createdAt: { type: Date, default: Date.now },
            createdBy: { type: String, required: true },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    status: {
      type: String,
      enum: ['draft', 'scheduled', 'published', 'closed', 'archived'],
      default: 'draft',
      index: true,
    },
    publishedAt: { type: Date, default: null },
    createdByAdminId: { type: String, required: true },
    updatedByAdminId: { type: String },
  },
  { timestamps: true },
)

PlacementOpportunitySchema.index({ status: 1, applicationDeadline: 1 })
PlacementOpportunitySchema.index({ companyName: 1, status: 1 })

const PlacementOpportunity: Model<IPlacementOpportunity> =
  mongoose.models.PlacementOpportunity ||
  mongoose.model<IPlacementOpportunity>('PlacementOpportunity', PlacementOpportunitySchema)

export default PlacementOpportunity
