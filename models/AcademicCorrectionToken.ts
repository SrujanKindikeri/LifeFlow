import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IAcademicCorrectionToken extends Document {
  _id: mongoose.Types.ObjectId
  tokenHash: string
  userId: mongoose.Types.ObjectId
  profileId: mongoose.Types.ObjectId
  submissionVersion: number
  expiresAt: Date
  revoked: boolean
  usedAt?: Date | null
  createdAt: Date
  updatedAt: Date
}

const AcademicCorrectionTokenSchema = new Schema<IAcademicCorrectionToken>(
  {
    tokenHash: { type: String, required: true, unique: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    profileId: { type: Schema.Types.ObjectId, ref: 'AcademicProfile', required: true, index: true },
    submissionVersion: { type: Number, required: true, min: 0 },
    expiresAt: { type: Date, required: true, index: true },
    revoked: { type: Boolean, default: false, index: true },
    usedAt: { type: Date, default: null },
  },
  {
    timestamps: true,
    collection: 'academiccorrectiontokens',
  },
)

const AcademicCorrectionToken: Model<IAcademicCorrectionToken> =
  mongoose.models.AcademicCorrectionToken ||
  mongoose.model<IAcademicCorrectionToken>('AcademicCorrectionToken', AcademicCorrectionTokenSchema)

export default AcademicCorrectionToken
