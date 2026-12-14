import mongoose, { Document, Model, Schema } from 'mongoose'

export type PersonalDriveStatus =
  | 'interested'
  | 'preparing'
  | 'applied'
  | 'application_submitted'
  | 'assessment'
  | 'online_assessment'
  | 'shortlisted'
  | 'interview'
  | 'interview_scheduled'
  | 'interview_completed'
  | 'selected'
  | 'rejected'
  | 'withdrawn'

export interface IInterviewDetails {
  round?: string
  scheduledAt?: string
  locationOrLink?: string
  notes?: string
}

export interface IPersonalDriveAttachment {
  title: string
  url?: string
  vaultDocumentId?: string
}

export interface IPersonalDriveHistoryEntry {
  status: PersonalDriveStatus
  note?: string
  at: Date
}

export interface IPersonalPlacementDrive extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  companyName: string
  roleTitle: string
  jobDescription?: string
  applicationLink?: string
  appliedDate?: string
  applicationDeadline?: string
  driveDate?: string
  salaryOrStipend?: string
  eligibilityCriteria?: string
  status: PersonalDriveStatus
  notes?: string
  interviewDetails?: IInterviewDetails
  attachments?: IPersonalDriveAttachment[]
  history?: IPersonalDriveHistoryEntry[]
  sourceOpportunityId?: mongoose.Types.ObjectId | null
  followUpNextMorningDate?: string | null
  followUpStopped: boolean
  lastFollowUpSentDate?: string | null
  lastUpdatedByUserAt?: Date | null
  createdAt: Date
  updatedAt: Date
}

const PersonalPlacementDriveSchema = new Schema<IPersonalPlacementDrive>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    companyName: { type: String, required: true, trim: true, maxlength: 160 },
    roleTitle: { type: String, required: true, trim: true, maxlength: 180 },
    jobDescription: { type: String, trim: true, maxlength: 6000 },
    applicationLink: { type: String, trim: true, maxlength: 500 },
    appliedDate: { type: String, trim: true, maxlength: 10 },
    applicationDeadline: { type: String, trim: true, maxlength: 10 },
    driveDate: { type: String, trim: true, maxlength: 10 },
    salaryOrStipend: { type: String, trim: true, maxlength: 120 },
    eligibilityCriteria: { type: String, trim: true, maxlength: 1000 },
    status: {
      type: String,
      enum: [
        'interested',
        'preparing',
        'applied',
        'application_submitted',
        'assessment',
        'online_assessment',
        'shortlisted',
        'interview',
        'interview_scheduled',
        'interview_completed',
        'selected',
        'rejected',
        'withdrawn',
      ],
      default: 'applied',
      index: true,
    },
    notes: { type: String, trim: true, maxlength: 2000 },
    interviewDetails: {
      type: new Schema(
        {
          round: { type: String, trim: true, maxlength: 100 },
          scheduledAt: { type: String, trim: true, maxlength: 40 },
          locationOrLink: { type: String, trim: true, maxlength: 300 },
          notes: { type: String, trim: true, maxlength: 1000 },
        },
        { _id: false },
      ),
      default: undefined,
    },
    attachments: {
      type: [
        new Schema(
          {
            title: { type: String, required: true, trim: true, maxlength: 200 },
            url: { type: String, trim: true, maxlength: 500 },
            vaultDocumentId: { type: String, trim: true, maxlength: 100 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    history: {
      type: [
        new Schema(
          {
            status: { type: String, required: true },
            note: { type: String, trim: true, maxlength: 500 },
            at: { type: Date, default: () => new Date() },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    sourceOpportunityId: { type: Schema.Types.ObjectId, ref: 'PlacementOpportunity', default: null },
    followUpNextMorningDate: { type: String, default: null, index: true },
    followUpStopped: { type: Boolean, default: false, index: true },
    lastFollowUpSentDate: { type: String, default: null },
    lastUpdatedByUserAt: { type: Date, default: null },
  },
  { timestamps: true },
)

PersonalPlacementDriveSchema.index({ userId: 1, updatedAt: -1 })
PersonalPlacementDriveSchema.index({ followUpStopped: 1, followUpNextMorningDate: 1 })

const PersonalPlacementDrive: Model<IPersonalPlacementDrive> =
  mongoose.models.PersonalPlacementDrive ||
  mongoose.model<IPersonalPlacementDrive>('PersonalPlacementDrive', PersonalPlacementDriveSchema)

export default PersonalPlacementDrive
