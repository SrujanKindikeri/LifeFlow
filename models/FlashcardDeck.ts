import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IFlashcard {
  id: string
  front: string
  back: string
  topic?: string
  aiGenerated: boolean
  repetitions: number
  intervalDays: number
  easeFactor: number
  nextReviewDate: string // YYYY-MM-DD
  lastReviewedAt?: string
  totalReviews: number
  correctReviews: number
}

export interface IFlashcardDeck extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  semesterId?: mongoose.Types.ObjectId | null
  subjectId?: mongoose.Types.ObjectId | null
  title: string
  topic?: string
  description?: string
  linkedNoteIds: string[]
  cards: IFlashcard[]
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const FlashcardSchema = new Schema<IFlashcard>(
  {
    id: { type: String, required: true },
    front: { type: String, required: true, trim: true, maxlength: 1000 },
    back: { type: String, required: true, trim: true, maxlength: 2000 },
    topic: { type: String, trim: true, maxlength: 100 },
    aiGenerated: { type: Boolean, default: false },
    repetitions: { type: Number, default: 0, min: 0 },
    intervalDays: { type: Number, default: 1, min: 1 },
    easeFactor: { type: Number, default: 2.5, min: 1.3 },
    nextReviewDate: { type: String, required: true, maxlength: 10 },
    lastReviewedAt: { type: String },
    totalReviews: { type: Number, default: 0, min: 0 },
    correctReviews: { type: Number, default: 0, min: 0 },
  },
  { _id: false },
)

const FlashcardDeckSchema = new Schema<IFlashcardDeck>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    semesterId: { type: Schema.Types.ObjectId, ref: 'AcademicSemester', default: null },
    subjectId: { type: Schema.Types.ObjectId, ref: 'AcademicSubject', default: null },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    topic: { type: String, trim: true, maxlength: 120 },
    description: { type: String, trim: true, maxlength: 500 },
    linkedNoteIds: { type: [String], default: [] },
    cards: { type: [FlashcardSchema], default: [] },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true },
)

FlashcardDeckSchema.index({ userId: 1, subjectId: 1, updatedAt: -1 })

const FlashcardDeck: Model<IFlashcardDeck> =
  mongoose.models.FlashcardDeck ||
  mongoose.model<IFlashcardDeck>('FlashcardDeck', FlashcardDeckSchema)

export default FlashcardDeck
