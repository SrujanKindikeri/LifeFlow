import mongoose, { Document, Model, Schema } from 'mongoose'

export type CareerItemKind = 'skill' | 'certification' | 'resume' | 'application'

export interface ICareerItem extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  kind: CareerItemKind
  title: string // skill name / cert name / resume version / job role
  category?: string // skill category / industry
  proficiency?: 'beginner' | 'intermediate' | 'advanced' | 'expert' | 'to_learn'
  issuerOrCompany?: string // cert issuer or company name
  datePrimary?: string // issueDate / updatedDate / applicationDate
  dateSecondary?: string // expiryDate / interviewDate
  status?: string // skill status / application status (applied, interviewing, offer, rejected, saved)
  url?: string // credentialUrl / applicationUrl
  description?: string // jobDescription / versionNotes / interviewNotes
  feedbackOrOutcome?: string // interview feedback / outcome
  vaultDocumentId?: string | null // encrypted Document Vault ref for certificate / resume
  linkedCalendarEventId?: string | null // interview schedule event
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const CareerItemSchema = new Schema<ICareerItem>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    kind: {
      type: String,
      enum: ['skill', 'certification', 'resume', 'application'],
      required: true,
    },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    category: { type: String, trim: true, maxlength: 100 },
    proficiency: {
      type: String,
      enum: ['beginner', 'intermediate', 'advanced', 'expert', 'to_learn'],
    },
    issuerOrCompany: { type: String, trim: true, maxlength: 160 },
    datePrimary: { type: String, trim: true, maxlength: 10 },
    dateSecondary: { type: String, trim: true, maxlength: 10 },
    status: { type: String, trim: true, maxlength: 60 },
    url: { type: String, trim: true, maxlength: 500 },
    description: { type: String, trim: true, maxlength: 2000 },
    feedbackOrOutcome: { type: String, trim: true, maxlength: 1000 },
    vaultDocumentId: { type: String, default: null },
    linkedCalendarEventId: { type: String, default: null },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true },
)

CareerItemSchema.index({ userId: 1, kind: 1, updatedAt: -1 })

const CareerItem: Model<ICareerItem> =
  mongoose.models.CareerItem || mongoose.model<ICareerItem>('CareerItem', CareerItemSchema)

export default CareerItem
