import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IWatchRoomMessage extends Document {
  roomId: mongoose.Types.ObjectId
  senderId: string
  senderName: string
  senderAvatar: string | null
  type: 'text' | 'system' | 'reaction' | 'youtube_share'
  content: string
  youtube?: {
    videoId?: string
    playlistId?: string
    url: string
    title: string
    thumbnailUrl?: string
  }
  createdAt: Date
}

const WatchRoomMessageSchema = new Schema<IWatchRoomMessage>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'WatchRoom', required: true, index: true },
    senderId: { type: String, required: true },
    senderName: { type: String, required: true, maxlength: 80 },
    senderAvatar: { type: String, default: null },
    type: { type: String, enum: ['text', 'system', 'reaction', 'youtube_share'], default: 'text' },
    content: { type: String, required: true, trim: true, maxlength: 1000 },
    youtube: {
      videoId: { type: String, maxlength: 32, default: '' },
      playlistId: { type: String, maxlength: 128, default: '' },
      url: { type: String, maxlength: 500 },
      title: { type: String, maxlength: 200 },
      thumbnailUrl: { type: String, maxlength: 500, default: '' },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)

WatchRoomMessageSchema.index({ roomId: 1, createdAt: -1 })

const WatchRoomMessage: Model<IWatchRoomMessage> =
  mongoose.models.WatchRoomMessage ||
  mongoose.model<IWatchRoomMessage>('WatchRoomMessage', WatchRoomMessageSchema)

export default WatchRoomMessage
