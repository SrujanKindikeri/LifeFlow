import mongoose, { Schema, type Document, type Model } from 'mongoose'

export type PlayFlowCommSignalType = 'offer' | 'answer' | 'ice-candidate' | 'media-state'

export interface IPlayFlowCommSignal extends Document {
  roomId: mongoose.Types.ObjectId
  fromUserId: string
  toUserId: string
  type: PlayFlowCommSignalType
  payload: unknown
  createdAt: Date
}

const PlayFlowCommSignalSchema = new Schema<IPlayFlowCommSignal>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'GameRoom', required: true, index: true },
    fromUserId: { type: String, required: true },
    toUserId: { type: String, required: true, index: true },
    type: {
      type: String,
      enum: ['offer', 'answer', 'ice-candidate', 'media-state'],
      required: true,
    },
    payload: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: Date, default: Date.now, expires: 120 },
  },
  { timestamps: false },
)

PlayFlowCommSignalSchema.index({ roomId: 1, toUserId: 1, createdAt: 1 })

const PlayFlowCommSignal: Model<IPlayFlowCommSignal> =
  (mongoose.models.PlayFlowCommSignal as Model<IPlayFlowCommSignal>) ||
  mongoose.model<IPlayFlowCommSignal>('PlayFlowCommSignal', PlayFlowCommSignalSchema)

export default PlayFlowCommSignal
