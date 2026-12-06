import mongoose, { Document, Model, Schema } from 'mongoose'

export interface ISyllabusTopic {
  id: string
  title: string
  completed: boolean
  revisionDate?: string
}

export interface IPracticeTest {
  id: string
  title: string
  date: string
  score: number
  maxScore: number
  notes?: string
}

export interface IAcademicExam extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  semesterId: mongoose.Types.ObjectId
  subjectId?: mongoose.Types.ObjectId | null
  examName: string
  examType: 'midterm' | 'final' | 'quiz' | 'practical' | 'viva' | 'entrance' | 'other'
  date: string // YYYY-MM-DD
  startTime?: string // HH:MM
  durationMinutes: number
  location?: string
  mode: 'offline' | 'online'
  syllabusTopics: ISyllabusTopic[]
  practiceTests: IPracticeTest[]
  linkedCalendarEventId?: string | null
  linkedTaskId?: string | null
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const SyllabusTopicSchema = new Schema<ISyllabusTopic>(
  {
    id: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    completed: { type: Boolean, default: false },
    revisionDate: { type: String, trim: true, maxlength: 10 },
  },
  { _id: false },
)

const PracticeTestSchema = new Schema<IPracticeTest>(
  {
    id: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    date: { type: String, required: true, maxlength: 10 },
    score: { type: Number, required: true, min: 0 },
    maxScore: { type: Number, required: true, min: 1 },
    notes: { type: String, trim: true, maxlength: 400 },
  },
  { _id: false },
)

const AcademicExamSchema = new Schema<IAcademicExam>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', required: true },
    subjectId: { type: Schema.Types.ObjectId, ref: 'AcademicSubject', default: null },
    examName: { type: String, required: true, trim: true, maxlength: 160 },
    examType: {
      type: String,
      enum: ['midterm', 'final', 'quiz', 'practical', 'viva', 'entrance', 'other'],
      default: 'midterm',
    },
    date: { type: String, required: true, maxlength: 10 },
    startTime: { type: String, trim: true, maxlength: 10 },
    durationMinutes: { type: Number, default: 120, min: 5, max: 720 },
    location: { type: String, trim: true, maxlength: 160 },
    mode: { type: String, enum: ['offline', 'online'], default: 'offline' },
    syllabusTopics: { type: [SyllabusTopicSchema], default: [] },
    practiceTests: { type: [PracticeTestSchema], default: [] },
    linkedCalendarEventId: { type: String, default: null },
    linkedTaskId: { type: String, default: null },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true },
)

AcademicExamSchema.index({ userId: 1, semesterId: 1, date: 1 })

const AcademicExam: Model<IAcademicExam> =
  mongoose.models.AcademicExam ||
  mongoose.model<IAcademicExam>('AcademicExam', AcademicExamSchema)

export default AcademicExam
