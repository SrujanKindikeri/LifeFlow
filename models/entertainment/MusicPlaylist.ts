import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IMusicPlaylist extends Document {
  userId: mongoose.Types.ObjectId
  name: string
  description: string
  coverGradient: string
  createdAt: Date
  updatedAt: Date
}

const MusicPlaylistSchema = new Schema<IMusicPlaylist>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', trim: true, maxlength: 400 },
    coverGradient: {
      type: String,
      default: 'linear-gradient(135deg, #0ea5e9 0%, #6366f1 100%)',
    },
  },
  { timestamps: true },
)

MusicPlaylistSchema.index({ userId: 1, createdAt: -1 })

const MusicPlaylist: Model<IMusicPlaylist> =
  mongoose.models.MusicPlaylist ||
  mongoose.model<IMusicPlaylist>('MusicPlaylist', MusicPlaylistSchema)

export default MusicPlaylist
