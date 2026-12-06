import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IGradeScaleEntry {
  letter: string
  minPercent: number
  points: number
}

export interface IAcademicInstitution extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  name: string
  department?: string
  program?: string
  courseDurationYears?: number
  enrollmentNumber?: string
  startDate?: string
  endDate?: string
  academicYears: string[]
  isCurrent: boolean
  attendanceTargetPercent: number
  countExcusedAsPresent: boolean
  maxGpaScale: number
  gradeScale: IGradeScaleEntry[]
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const GradeScaleEntrySchema = new Schema<IGradeScaleEntry>(
  {
    letter: { type: String, required: true, trim: true, maxlength: 8 },
    minPercent: { type: Number, required: true, min: 0, max: 100 },
    points: { type: Number, required: true, min: 0, max: 100 },
  },
  { _id: false },
)

const AcademicInstitutionSchema = new Schema<IAcademicInstitution>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 180 },
    department: { type: String, trim: true, maxlength: 140 },
    program: { type: String, trim: true, maxlength: 140 },
    courseDurationYears: { type: Number, min: 1, max: 12 },
    enrollmentNumber: { type: String, trim: true, maxlength: 80 },
    startDate: { type: String, trim: true, maxlength: 10 },
    endDate: { type: String, trim: true, maxlength: 10 },
    academicYears: { type: [String], default: [] },
    isCurrent: { type: Boolean, default: true },
    attendanceTargetPercent: { type: Number, default: 75, min: 1, max: 100 },
    countExcusedAsPresent: { type: Boolean, default: false },
    maxGpaScale: { type: Number, default: 10, min: 1, max: 100 },
    gradeScale: { type: [GradeScaleEntrySchema], default: [] },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true },
)

AcademicInstitutionSchema.index({ userId: 1, isCurrent: -1, createdAt: -1 })

const AcademicInstitution: Model<IAcademicInstitution> =
  mongoose.models.AcademicInstitution ||
  mongoose.model<IAcademicInstitution>('AcademicInstitution', AcademicInstitutionSchema)

export default AcademicInstitution
