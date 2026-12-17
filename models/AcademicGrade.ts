import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IAcademicGrade extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  semesterId: mongoose.Types.ObjectId
  subjectId?: mongoose.Types.ObjectId | null
  subjectName: string
  credits: number
  marksObtained?: number
  maxMarks?: number
  gradeLetter?: string
  gradePoints: number
  isEstimated: boolean
  includeInGpa: boolean
  scaleLabel?: string
  courseType?: 'theory' | 'theory_practical' | 'practical'
  assessments?: {
    caObtained?: number
    caMax?: number
    attendanceObtained?: number
    attendanceMax?: number
    mteObtained?: number
    mteMax?: number
    eteObtained?: number
    eteMax?: number
    practicalEteObtained?: number
    practicalEteMax?: number
  }
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const AcademicGradeSchema = new Schema<IAcademicGrade>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'AcademicSubject', default: null },
    subjectName: { type: String, required: true, trim: true, maxlength: 140 },
    credits: { type: Number, required: true, min: 0, max: 30 },
    marksObtained: { type: Number, min: 0 },
    maxMarks: { type: Number, min: 1 },
    gradeLetter: { type: String, trim: true, maxlength: 10 },
    gradePoints: { type: Number, required: true, min: 0, max: 100 },
    isEstimated: { type: Boolean, default: false },
    includeInGpa: { type: Boolean, default: true },
    scaleLabel: { type: String, trim: true, maxlength: 40 },
    courseType: {
      type: String,
      enum: ['theory', 'theory_practical', 'practical'],
      default: 'theory',
    },
    assessments: {
      type: new Schema(
        {
          caObtained: { type: Number, min: 0 },
          caMax: { type: Number, min: 1 },
          attendanceObtained: { type: Number, min: 0 },
          attendanceMax: { type: Number, min: 1 },
          mteObtained: { type: Number, min: 0 },
          mteMax: { type: Number, min: 1 },
          eteObtained: { type: Number, min: 0 },
          eteMax: { type: Number, min: 1 },
          practicalEteObtained: { type: Number, min: 0 },
          practicalEteMax: { type: Number, min: 1 },
        },
        { _id: false },
      ),
      default: undefined,
    },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true },
)

AcademicGradeSchema.index({ userId: 1, semesterId: 1 })

const AcademicGrade: Model<IAcademicGrade> =
  mongoose.models.AcademicGrade ||
  mongoose.model<IAcademicGrade>('AcademicGrade', AcademicGradeSchema)

export default AcademicGrade
