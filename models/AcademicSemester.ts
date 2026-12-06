import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IAcademicSemester extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  institutionId?: mongoose.Types.ObjectId | null
  academicYear: string
  name: string
  startDate?: string
  endDate?: string
  status: 'active' | 'completed' | 'upcoming' | 'archived'
  isActive: boolean
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const AcademicSemesterSchema = new Schema<IAcademicSemester>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    institutionId: { type: Schema.Types.ObjectId, ref: 'AcademicInstitution', default: null },
    academicYear: { type: String, required: true, trim: true, maxlength: 30 },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    startDate: { type: String, trim: true, maxlength: 10 },
    endDate: { type: String, trim: true, maxlength: 10 },
    status: {
      type: String,
      enum: ['active', 'completed', 'upcoming', 'archived'],
      default: 'active',
    },
    isActive: { type: Boolean, default: false },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true },
)

AcademicSemesterSchema.index({ userId: 1, isActive: -1, createdAt: -1 })

const AcademicSemester: Model<IAcademicSemester> =
  mongoose.models.AcademicSemester ||
  mongoose.model<IAcademicSemester>('AcademicSemester', AcademicSemesterSchema)

export default AcademicSemester
