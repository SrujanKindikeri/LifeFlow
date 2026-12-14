import mongoose, { Document, Model, Schema } from 'mongoose'

export type PlacementApplicationStatus =
  | 'not_applied'
  | 'interested'
  | 'applied'
  | 'shortlisted'
  | 'assessment_scheduled'
  | 'interview_scheduled'
  | 'selected'
  | 'rejected'
  | 'withdrawn'

export interface IApplicationHistoryEntry {
  status: PlacementApplicationStatus
  note?: string
  changedByRole: 'student' | 'placement_admin'
  changedById: string
  at: Date
}

export interface IPlacementApplication extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  opportunityId: mongoose.Types.ObjectId
  status: PlacementApplicationStatus
  saved: boolean
  resumeVaultDocumentId?: string | null
  coverNote?: string
  scheduledAssessmentAt?: Date | null
  scheduledInterviewAt?: Date | null
  adminRemarks?: string
  linkedCalendarEventId?: string | null
  history: IApplicationHistoryEntry[]
  viewedAt?: Date | null
  appliedAt?: Date | null
  createdAt: Date
  updatedAt: Date
}

const PlacementApplicationSchema = new Schema<IPlacementApplication>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    opportunityId: { type: Schema.Types.ObjectId, ref: 'PlacementOpportunity', required: true, index: true },
    status: {
      type: String,
      enum: [
        'not_applied',
        'interested',
        'applied',
        'shortlisted',
        'assessment_scheduled',
        'interview_scheduled',
        'selected',
        'rejected',
        'withdrawn',
      ],
      default: 'not_applied',
      index: true,
    },
    saved: { type: Boolean, default: false },
    resumeVaultDocumentId: { type: String, default: null },
    coverNote: { type: String, trim: true, maxlength: 1500 },
    scheduledAssessmentAt: { type: Date, default: null },
    scheduledInterviewAt: { type: Date, default: null },
    adminRemarks: { type: String, trim: true, maxlength: 1000 },
    linkedCalendarEventId: { type: String, default: null },
    history: {
      type: [
        new Schema(
          {
            status: { type: String, required: true },
            note: { type: String, maxlength: 500 },
            changedByRole: { type: String, enum: ['student', 'placement_admin'], required: true },
            changedById: { type: String, required: true },
            at: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    viewedAt: { type: Date, default: null },
    appliedAt: { type: Date, default: null },
  },
  { timestamps: true },
)

PlacementApplicationSchema.index({ userId: 1, opportunityId: 1 }, { unique: true })
PlacementApplicationSchema.index({ opportunityId: 1, status: 1 })

const PlacementApplication: Model<IPlacementApplication> =
  mongoose.models.PlacementApplication ||
  mongoose.model<IPlacementApplication>('PlacementApplication', PlacementApplicationSchema)

export default PlacementApplication
