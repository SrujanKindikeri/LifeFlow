import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IStudySession extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  semesterId?: mongoose.Types.ObjectId | null
  subjectId?: mongoose.Types.ObjectId | null
  subjectName?: string
  examId?: mongoose.Types.ObjectId | null
  topic?: string
  date: string // YYYY-MM-DD
  startTime?: string // HH:MM
  endTime?: string // HH:MM
  durationMinutes: number
  plannedMinutes?: number
  breakMinutes: number
  completed: boolean
  interruptions: number
  interruptionNotes: string[]
  mode: 'focus' | 'manual' | 'revision'
  notes?: string
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const StudySessionSchema = new Schema<IStudySession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', default: null },
    subjectId: { type: Schema.Types.ObjectId, ref: 'AcademicSubject', default: null },
    subjectName: { type: String, trim: true, maxlength: 140 },
    examId: { type: Schema.Types.ObjectId, ref: 'AcademicExam', default: null },
    topic: { type: String, trim: true, maxlength: 180 },
    date: { type: String, required: true, maxlength: 10 },
    startTime: { type: String, trim: true, maxlength: 10 },
    endTime: { type: String, trim: true, maxlength: 10 },
    durationMinutes: { type: Number, required: true, min: 1, max: 1440 },
    plannedMinutes: { type: Number, default: 0, min: 0, max: 1440 },
    breakMinutes: { type: Number, default: 0, min: 0, max: 480 },
    completed: { type: Boolean, default: true },
    interruptions: { type: Number, default: 0, min: 0, max: 200 },
    interruptionNotes: { type: [String], default: [] },
    mode: { type: String, enum: ['focus', 'manual', 'revision'], default: 'manual' },
    notes: { type: String, trim: true, maxlength: 500 },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true },
)

StudySessionSchema.index({ userId: 1, date: -1 })
StudySessionSchema.index({ userId: 1, subjectId: 1, date: -1 })

const StudySession: Model<IStudySession> =
  mongoose.models.StudySession ||
  mongoose.model<IStudySession>('StudySession', StudySessionSchema)

export default StudySession
