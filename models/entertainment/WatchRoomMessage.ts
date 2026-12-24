import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IWatchRoomMessage extends Document {
  roomId: mongoose.Types.ObjectId
  senderId: string
  senderName: string
  senderAvatar: string | null
  type: 'text' | 'system' | 'reaction' | 'youtube_share' | 'video_share'
  content: string
  youtube?: {
    videoId?: string
    playlistId?: string
    url: string
    title: string
    thumbnailUrl?: string
  }
  sharedVideo?: {
    provider: string
    videoId?: string
    playlistId?: string
    url: string
    sourceLabel?: string
    title: string
    thumbnailUrl?: string
    durationSeconds?: number
    status: 'playable' | 'unsupported' | 'failed'
    errorMessage?: string
  }
  createdAt: Date
}

const WatchRoomMessageSchema = new Schema<IWatchRoomMessage>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'WatchRoom', required: true, index: true },
    senderId: { type: String, required: true },
    senderName: { type: String, required: true, maxlength: 80 },
    senderAvatar: { type: String, default: null },
    type: {
      type: String,
      enum: ['text', 'system', 'reaction', 'youtube_share', 'video_share'],
      default: 'text',
    },
    content: { type: String, required: true, trim: true, maxlength: 1000 },
    youtube: {
      videoId: { type: String, maxlength: 32, default: '' },
      playlistId: { type: String, maxlength: 128, default: '' },
      url: { type: String, maxlength: 500 },
      title: { type: String, maxlength: 200 },
      thumbnailUrl: { type: String, maxlength: 500, default: '' },
    },
    sharedVideo: {
      provider: { type: String, maxlength: 32 },
      videoId: { type: String, maxlength: 64, default: '' },
      playlistId: { type: String, maxlength: 128, default: '' },
      url: { type: String, maxlength: 1000 },
      sourceLabel: { type: String, maxlength: 40 },
      title: { type: String, maxlength: 200 },
      thumbnailUrl: { type: String, maxlength: 500, default: '' },
      durationSeconds: { type: Number, min: 0 },
      status: { type: String, enum: ['playable', 'unsupported', 'failed'] },
      errorMessage: { type: String, maxlength: 300 },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)

WatchRoomMessageSchema.index({ roomId: 1, createdAt: -1 })

const existingWatchRoomMsgModel = mongoose.models.WatchRoomMessage
if (
  existingWatchRoomMsgModel &&
  !existingWatchRoomMsgModel.schema.path('sharedVideo.provider')
) {
  delete mongoose.models.WatchRoomMessage
}

const WatchRoomMessage: Model<IWatchRoomMessage> =
  mongoose.models.WatchRoomMessage ||
  mongoose.model<IWatchRoomMessage>('WatchRoomMessage', WatchRoomMessageSchema)

export default WatchRoomMessage
