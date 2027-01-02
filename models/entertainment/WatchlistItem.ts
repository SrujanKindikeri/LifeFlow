import mongoose, { Document, Model, Schema } from 'mongoose'

export type WatchlistStatus = 'want_to_watch' | 'watching' | 'watched'

export interface IWatchlistItem extends Document {
  userId: mongoose.Types.ObjectId
  movieId: string
  title: string
  genres: string[]
  releaseYear: number
  durationMinutes: number
  rating: number
  posterGradient: string
  posterUrl?: string
  language?: string
  releaseDate?: string
  releaseStatus?: string
  streamUrl: string
  status: WatchlistStatus
  isFavorite: boolean
  userRating?: number | null
  notes?: string
  progressSeconds: number
  reminderEnabled: boolean
  reminderSentAt?: Date | null
  createdAt: Date
  updatedAt: Date
}

const WatchlistItemSchema = new Schema<IWatchlistItem>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    movieId: { type: String, required: true, trim: true, maxlength: 120 },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    genres: { type: [String], default: [] },
    releaseYear: { type: Number, default: 2020 },
    durationMinutes: { type: Number, default: 10 },
    rating: { type: Number, default: 7.5 },
    posterGradient: { type: String, default: 'linear-gradient(135deg, #1e1b4b 0%, #881337 100%)' },
    posterUrl: { type: String, default: '', trim: true, maxlength: 1000 },
    language: { type: String, default: '', trim: true, maxlength: 40 },
    releaseDate: { type: String, default: '', trim: true, maxlength: 20 },
    releaseStatus: { type: String, default: '', trim: true, maxlength: 30 },
    streamUrl: { type: String, default: '', trim: true, maxlength: 1000 },
    status: {
      type: String,
      enum: ['want_to_watch', 'watching', 'watched'],
      default: 'want_to_watch',
      index: true,
    },
    isFavorite: { type: Boolean, default: false },
    userRating: { type: Number, min: 1, max: 10, default: null },
    notes: { type: String, maxlength: 500, default: '' },
    progressSeconds: { type: Number, min: 0, default: 0 },
    reminderEnabled: { type: Boolean, default: false, index: true },
    reminderSentAt: { type: Date, default: null },
  },
  { timestamps: true },
)

WatchlistItemSchema.index({ userId: 1, movieId: 1 }, { unique: true })

const WatchlistItem: Model<IWatchlistItem> =
  mongoose.models.WatchlistItem ||
  mongoose.model<IWatchlistItem>('WatchlistItem', WatchlistItemSchema)

export default WatchlistItem
