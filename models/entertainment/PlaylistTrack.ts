import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IPlaylistTrack extends Document {
  playlistId: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  trackId: mongoose.Types.ObjectId
  position: number
  createdAt: Date
}

const PlaylistTrackSchema = new Schema<IPlaylistTrack>(
  {
    playlistId: { type: Schema.Types.ObjectId, ref: 'MusicPlaylist', required: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    trackId: { type: Schema.Types.ObjectId, ref: 'MusicTrack', required: true, index: true },
    position: { type: Number, min: 0, default: 0 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)

PlaylistTrackSchema.index({ playlistId: 1, trackId: 1 }, { unique: true })

const PlaylistTrack: Model<IPlaylistTrack> =
  mongoose.models.PlaylistTrack ||
  mongoose.model<IPlaylistTrack>('PlaylistTrack', PlaylistTrackSchema)

export default PlaylistTrack
