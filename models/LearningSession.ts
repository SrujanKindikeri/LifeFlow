import mongoose, { Document, Model, Schema } from 'mongoose'
import type { LearningDifficulty, LearningModeId, WordLimitOption } from '@/lib/ai/learning'

export interface ILearningMessage {
  role: 'user' | 'assistant'
  content: string
  wordCount: number
  truncated: boolean
  groundedInUpload: boolean
  createdAt: Date
}

export interface ILearningActiveQuestion {
  id: string
  question: string
  topicTag: string
  difficulty: LearningDifficulty
  expectedKeyPoints?: string
}

export interface ILearningWeakTopic {
  topic: string
  misses: number
  lastMissedAt: Date
}

export interface ILearningQuizAttempt {
  question: string
  userAnswer: string
  isCorrect: boolean
  feedback: string
  topicTag: string
  attemptedAt: Date
}

export interface ILearningSession extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  title: string
  mode: LearningModeId
  topic: string
  subject: string
  difficulty: LearningDifficulty
  studyGoal: string
  availableHoursPerDay: number | null
  examDate: string | null
  wordLimit: WordLimitOption
  sourceLabel: string | null
  sourceText: string | null
  hasUploadedMaterial: boolean
  messages: ILearningMessage[]
  quizState: {
    activeQuestion: ILearningActiveQuestion | null
    questionsAsked: number
    correctCount: number
    weakTopics: ILearningWeakTopic[]
    strongTopics: string[]
    attempts: ILearningQuizAttempt[]
  }
  status: 'active' | 'completed'
  lastActiveAt: Date
  createdAt: Date
  updatedAt: Date
}

const LearningMessageSchema = new Schema<ILearningMessage>(
  {
    role: { type: String, enum: ['user', 'assistant'], required: true },
    content: { type: String, required: true },
    wordCount: { type: Number, default: 0 },
    truncated: { type: Boolean, default: false },
    groundedInUpload: { type: Boolean, default: false },
    createdAt: { type: Date, default: () => new Date() },
  },
  { _id: false },
)

const LearningSessionSchema = new Schema<ILearningSession>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 180 },
    mode: {
      type: String,
      enum: [
        'learn_from_scratch',
        'study_notes',
        'explain_concepts',
        'study_timetable',
        'memory_techniques',
        'practice_questions',
        'exam_prep',
        'find_weak_areas',
        'active_recall',
        'quick_revision',
      ],
      required: true,
      index: true,
    },
    topic: { type: String, default: '', trim: true, maxlength: 240 },
    subject: { type: String, default: '', trim: true, maxlength: 140 },
    difficulty: {
      type: String,
      enum: ['beginner', 'intermediate', 'advanced'],
      default: 'intermediate',
    },
    studyGoal: { type: String, default: '', trim: true, maxlength: 300 },
    availableHoursPerDay: { type: Number, default: null },
    examDate: { type: String, default: null, maxlength: 20 },
    wordLimit: { type: Schema.Types.Mixed, default: 1000 },
    sourceLabel: { type: String, default: null, maxlength: 200 },
    sourceText: { type: String, default: null },
    hasUploadedMaterial: { type: Boolean, default: false },
    messages: { type: [LearningMessageSchema], default: [] },
    quizState: {
      activeQuestion: { type: Schema.Types.Mixed, default: null },
      questionsAsked: { type: Number, default: 0 },
      correctCount: { type: Number, default: 0 },
      weakTopics: {
        type: [
          new Schema(
            {
              topic: { type: String, required: true },
              misses: { type: Number, default: 1 },
              lastMissedAt: { type: Date, default: () => new Date() },
            },
            { _id: false },
          ),
        ],
        default: [],
      },
      strongTopics: { type: [String], default: [] },
      attempts: {
        type: [
          new Schema(
            {
              question: { type: String, required: true },
              userAnswer: { type: String, required: true },
              isCorrect: { type: Boolean, required: true },
              feedback: { type: String, required: true },
              topicTag: { type: String, default: 'General' },
              attemptedAt: { type: Date, default: () => new Date() },
            },
            { _id: false },
          ),
        ],
        default: [],
      },
    },
    status: { type: String, enum: ['active', 'completed'], default: 'active' },
    lastActiveAt: { type: Date, default: () => new Date(), index: true },
  },
  { timestamps: true },
)

LearningSessionSchema.index({ userId: 1, lastActiveAt: -1 })

const LearningSession: Model<ILearningSession> =
  mongoose.models.LearningSession ||
  mongoose.model<ILearningSession>('LearningSession', LearningSessionSchema)

export default LearningSession
