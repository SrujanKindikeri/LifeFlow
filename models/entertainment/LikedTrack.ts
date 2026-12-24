import mongoose, { Document, Model, Schema } from 'mongoose'

export interface ILikedTrack extends Document {
  userId: mongoose.Types.ObjectId
  trackId: mongoose.Types.ObjectId
  likedAt: Date
}

const LikedTrackSchema = new Schema<ILikedTrack>({
  userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  trackId: { type: Schema.Types.ObjectId, ref: 'MusicTrack', required: true, index: true },
  likedAt: { type: Date, default: Date.now },
})

LikedTrackSchema.index({ userId: 1, trackId: 1 }, { unique: true })

const LikedTrack: Model<ILikedTrack> =
  mongoose.models.LikedTrack || mongoose.model<ILikedTrack>('LikedTrack', LikedTrackSchema)

export default LikedTrack
