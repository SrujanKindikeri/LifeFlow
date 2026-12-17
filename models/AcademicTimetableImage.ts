import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IAcademicTimetableImage extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  semesterId?: mongoose.Types.ObjectId | null
  vaultDocumentId: mongoose.Types.ObjectId
  filename: string
  mimeType: string
  sizeBytes: number
  sha256: string
  academicTerm?: string
  aiProvider: string
  aiStatus: 'extracted' | 'needs_review' | 'failed'
  aiWarnings: string[]
  extractedCount: number
  confirmedAt?: Date | null
  createdAt: Date
  updatedAt: Date
}

const AcademicTimetableImageSchema = new Schema<IAcademicTimetableImage>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', default: null },
    vaultDocumentId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', required: true },
    filename: { type: String, required: true, trim: true, maxlength: 220 },
    mimeType: { type: String, required: true, trim: true, maxlength: 80 },
    sizeBytes: { type: Number, required: true, min: 1 },
    sha256: { type: String, required: true, trim: true, maxlength: 128 },
    academicTerm: { type: String, trim: true, maxlength: 80 },
    aiProvider: { type: String, trim: true, maxlength: 80, default: 'local' },
    aiStatus: { type: String, enum: ['extracted', 'needs_review', 'failed'], default: 'needs_review' },
    aiWarnings: { type: [String], default: [] },
    extractedCount: { type: Number, default: 0, min: 0 },
    confirmedAt: { type: Date, default: null },
  },
  { timestamps: true },
)

AcademicTimetableImageSchema.index({ userId: 1, semesterId: 1, createdAt: -1 })
AcademicTimetableImageSchema.index({ userId: 1, sha256: 1 })

const AcademicTimetableImage: Model<IAcademicTimetableImage> =
  mongoose.models.AcademicTimetableImage ||
  mongoose.model<IAcademicTimetableImage>('AcademicTimetableImage', AcademicTimetableImageSchema)

export default AcademicTimetableImage
