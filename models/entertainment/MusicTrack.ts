import mongoose, { Document, Model, Schema } from 'mongoose'

export type MusicTrackSourceType = 'local' | 'youtube'

export interface IMusicTrack extends Document {
  userId: mongoose.Types.ObjectId
  trackKey: string
  sourceType: MusicTrackSourceType
  youtubeVideoId?: string
  youtubePlaylistId?: string
  youtubeUrl?: string
  thumbnailUrl?: string
  title: string
  artist: string
  album: string
  durationSeconds: number
  mimeType: string
  fileSize: number
  artworkGradient: string
  isLiked: boolean
  playCount: number
  lastPlayedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const MusicTrackSchema = new Schema<IMusicTrack>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    trackKey: { type: String, required: true, trim: true, maxlength: 200 },
    sourceType: { type: String, enum: ['local', 'youtube'], default: 'local', index: true },
    youtubeVideoId: { type: String, trim: true, maxlength: 32, default: '' },
    youtubePlaylistId: { type: String, trim: true, maxlength: 80, default: '' },
    youtubeUrl: { type: String, trim: true, maxlength: 500, default: '' },
    thumbnailUrl: { type: String, trim: true, maxlength: 500, default: '' },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    artist: { type: String, default: 'Unknown Artist', trim: true, maxlength: 160 },
    album: { type: String, default: 'Local Library', trim: true, maxlength: 160 },
    durationSeconds: { type: Number, min: 0, default: 0 },
    mimeType: { type: String, default: 'audio/mpeg', maxlength: 80 },
    fileSize: { type: Number, min: 0, default: 0 },
    artworkGradient: {
      type: String,
      default: 'linear-gradient(135deg, #2563EB 0%, #7C3AED 100%)',
    },
    isLiked: { type: Boolean, default: false, index: true },
    playCount: { type: Number, min: 0, default: 0 },
    lastPlayedAt: { type: Date, default: null, index: true },
  },
  { timestamps: true },
)

MusicTrackSchema.index({ userId: 1, trackKey: 1 }, { unique: true })
MusicTrackSchema.index({ userId: 1, createdAt: -1 })

const MusicTrack: Model<IMusicTrack> =
  mongoose.models.MusicTrack || mongoose.model<IMusicTrack>('MusicTrack', MusicTrackSchema)

export default MusicTrack
