import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IScheduleSlot {
  dayOfWeek: number // 0=Sun..6=Sat
  startTime: string // HH:MM
  endTime: string // HH:MM
  room?: string
  classType?: 'lecture' | 'tutorial' | 'practical'
  section?: string
}

export interface IAcademicSubject extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  semesterId: mongoose.Types.ObjectId
  name: string
  code: string
  subjectType: 'core' | 'elective' | 'lab' | 'project' | 'seminar' | 'other'
  credits: number
  facultyName?: string
  facultyContact?: string
  description?: string
  classSchedule?: string
  scheduleSlots?: IScheduleSlot[]
  attendanceTargetOverride?: number | null
  section?: string
  progressPercent: number
  status: 'active' | 'completed' | 'archived'
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const AcademicSubjectSchema = new Schema<IAcademicSubject>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', required: true },
    name: { type: String, required: true, trim: true, maxlength: 140 },
    code: { type: String, required: true, trim: true, uppercase: true, maxlength: 32 },
    subjectType: {
      type: String,
      enum: ['core', 'elective', 'lab', 'project', 'seminar', 'other'],
      default: 'core',
    },
    credits: { type: Number, default: 3, min: 0, max: 30 },
    facultyName: { type: String, trim: true, maxlength: 120 },
    facultyContact: { type: String, trim: true, maxlength: 160 },
    description: { type: String, trim: true, maxlength: 1000 },
    classSchedule: { type: String, trim: true, maxlength: 240 },
    scheduleSlots: {
      type: [
        new Schema(
          {
            dayOfWeek: { type: Number, required: true, min: 0, max: 6 },
            startTime: { type: String, required: true, trim: true, maxlength: 5 },
            endTime: { type: String, required: true, trim: true, maxlength: 5 },
            room: { type: String, trim: true, maxlength: 80 },
            classType: { type: String, enum: ['lecture', 'tutorial', 'practical'], default: 'lecture' },
            section: { type: String, trim: true, maxlength: 40 },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    attendanceTargetOverride: { type: Number, min: 1, max: 100, default: null },
    section: { type: String, trim: true, maxlength: 60 },
    progressPercent: { type: Number, default: 0, min: 0, max: 100 },
    status: { type: String, enum: ['active', 'completed', 'archived'], default: 'active' },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true },
)

AcademicSubjectSchema.index({ userId: 1, semesterId: 1, code: 1 }, { unique: true })
AcademicSubjectSchema.index({ userId: 1, status: 1 })

const AcademicSubject: Model<IAcademicSubject> =
  mongoose.models.AcademicSubject ||
  mongoose.model<IAcademicSubject>('AcademicSubject', AcademicSubjectSchema)

export default AcademicSubject
