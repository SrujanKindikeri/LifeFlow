import mongoose, { Document, Model, Schema } from 'mongoose'

export type WatchHistoryStatus = 'watching' | 'paused' | 'watched'
export type WatchHistorySource = 'catalog' | 'watch_together' | 'watchlist'

export interface IWatchHistory extends Document {
  userId: mongoose.Types.ObjectId
  movieId: string
  title: string
  genres: string[]
  releaseYear: number
  durationMinutes: number
  durationSeconds: number
  rating: number
  posterGradient: string
  posterUrl: string
  streamUrl: string
  sourceType: WatchHistorySource
  roomId: string
  status: WatchHistoryStatus
  playbackPositionSeconds: number
  totalWatchDurationSeconds: number
  completionPercent: number
  startedAt: Date
  lastWatchedAt: Date
  completedAt: Date | null
  lastClientTimestamp: number
  createdAt: Date
  updatedAt: Date
}

const WatchHistorySchema = new Schema<IWatchHistory>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    movieId: { type: String, required: true, trim: true, maxlength: 120 },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    genres: { type: [String], default: [] },
    releaseYear: { type: Number, default: 2024 },
    durationMinutes: { type: Number, min: 0, default: 0 },
    durationSeconds: { type: Number, min: 0, default: 0 },
    rating: { type: Number, min: 0, max: 10, default: 8.0 },
    posterGradient: {
      type: String,
      default: 'linear-gradient(135deg, #1e1b4b 0%, #881337 100%)',
    },
    posterUrl: { type: String, trim: true, maxlength: 1000, default: '' },
    streamUrl: { type: String, trim: true, maxlength: 1000, default: '' },
    sourceType: {
      type: String,
      enum: ['catalog', 'watch_together', 'watchlist'],
      default: 'catalog',
    },
    roomId: { type: String, trim: true, maxlength: 120, default: '' },
    status: {
      type: String,
      enum: ['watching', 'paused', 'watched'],
      default: 'watching',
      index: true,
    },
    playbackPositionSeconds: { type: Number, min: 0, default: 0 },
    totalWatchDurationSeconds: { type: Number, min: 0, default: 0 },
    completionPercent: { type: Number, min: 0, max: 100, default: 0 },
    startedAt: { type: Date, default: Date.now },
    lastWatchedAt: { type: Date, default: Date.now, index: true },
    completedAt: { type: Date, default: null },
    lastClientTimestamp: { type: Number, min: 0, default: 0 },
  },
  { timestamps: true },
)

WatchHistorySchema.index({ userId: 1, movieId: 1 }, { unique: true })
WatchHistorySchema.index({ userId: 1, lastWatchedAt: -1 })

const WatchHistory: Model<IWatchHistory> =
  mongoose.models.WatchHistory ||
  mongoose.model<IWatchHistory>('WatchHistory', WatchHistorySchema)

export default WatchHistory
