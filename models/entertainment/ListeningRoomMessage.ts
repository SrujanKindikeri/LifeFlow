import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IListeningRoomMessage extends Document {
  roomId: mongoose.Types.ObjectId
  senderId: string
  senderName: string
  type: 'text' | 'reaction' | 'system' | 'youtube_share'
  content: string
  youtube?: {
    videoId?: string
    playlistId?: string
    url: string
    title: string
    thumbnailUrl?: string
    sourceLabel?: string
  }
  createdAt: Date
}

const ListeningRoomMessageSchema = new Schema<IListeningRoomMessage>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'ListeningRoom', required: true, index: true },
    senderId: { type: String, required: true },
    senderName: { type: String, required: true, maxlength: 80 },
    type: { type: String, enum: ['text', 'reaction', 'system', 'youtube_share'], default: 'text' },
    content: { type: String, required: true, trim: true, maxlength: 1000 },
    youtube: {
      videoId: { type: String, maxlength: 32 },
      playlistId: { type: String, maxlength: 80 },
      url: { type: String, maxlength: 500 },
      title: { type: String, maxlength: 200 },
      thumbnailUrl: { type: String, maxlength: 500 },
      sourceLabel: { type: String, maxlength: 40 },
    },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)

ListeningRoomMessageSchema.index({ roomId: 1, createdAt: -1 })

const existingMessageModel = mongoose.models.ListeningRoomMessage
if (
  existingMessageModel &&
  !existingMessageModel.schema.path('type')?.options?.enum?.includes('youtube_share')
) {
  delete mongoose.models.ListeningRoomMessage
}

const ListeningRoomMessage: Model<IListeningRoomMessage> =
  mongoose.models.ListeningRoomMessage ||
  mongoose.model<IListeningRoomMessage>('ListeningRoomMessage', ListeningRoomMessageSchema)

export default ListeningRoomMessage
