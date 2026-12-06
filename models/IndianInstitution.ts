import mongoose, { Document, Model, Schema } from 'mongoose'
import type { InstitutionType } from './AcademicProfile'

export type InstitutionVerificationStatus = 'official_ugc' | 'official_aishe' | 'admin_verified' | 'manual_unverified'

export interface IIndianInstitution extends Document {
  _id: mongoose.Types.ObjectId
  name: string
  shortName?: string
  type: InstitutionType
  state: string
  city: string
  country: string
  aisheCode?: string
  ugcId?: string
  affiliatedUniversityId?: mongoose.Types.ObjectId | null
  affiliatedUniversityName?: string
  source: string
  verificationStatus: InstitutionVerificationStatus
  isActive: boolean
  normalizedKey: string
  submittedByUserId?: mongoose.Types.ObjectId | null
  createdAt: Date
  updatedAt: Date
}

const IndianInstitutionSchema = new Schema<IIndianInstitution>(
  {
    name: { type: String, required: true, trim: true, maxlength: 220 },
    shortName: { type: String, trim: true, maxlength: 60 },
    type: {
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
      required: true,
      index: true,
    },
    state: { type: String, required: true, trim: true, maxlength: 80, index: true },
    city: { type: String, default: '', trim: true, maxlength: 80 },
    country: { type: String, default: 'India', trim: true, maxlength: 80 },
    aisheCode: { type: String, trim: true, maxlength: 40 },
    ugcId: { type: String, trim: true, maxlength: 40 },
    affiliatedUniversityId: { type: Schema.Types.ObjectId, ref: 'IndianInstitution', default: null, index: true },
    affiliatedUniversityName: { type: String, trim: true, maxlength: 220 },
    source: { type: String, default: 'UGC / AISHE Directory', trim: true, maxlength: 120 },
    verificationStatus: {
      type: String,
      enum: ['official_ugc', 'official_aishe', 'admin_verified', 'manual_unverified'],
      default: 'official_ugc',
      index: true,
    },
    isActive: { type: Boolean, default: true, index: true },
    normalizedKey: { type: String, required: true, unique: true, index: true },
    submittedByUserId: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
)

IndianInstitutionSchema.index({ name: 'text', shortName: 'text', city: 'text', state: 'text', affiliatedUniversityName: 'text' })
IndianInstitutionSchema.index({ state: 1, type: 1, isActive: 1 })

const IndianInstitution: Model<IIndianInstitution> =
  mongoose.models.IndianInstitution ||
  mongoose.model<IIndianInstitution>('IndianInstitution', IndianInstitutionSchema)

export default IndianInstitution
