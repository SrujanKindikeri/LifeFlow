import mongoose, { Document, Model, Schema } from 'mongoose'

export type SignalType =
  | 'offer'
  | 'answer'
  | 'ice-candidate'
  | 'media-state'
  | 'stream-offer'
  | 'stream-answer'
  | 'stream-ice'
  | 'request-stream'

export interface IRoomSignal extends Document {
  roomId: mongoose.Types.ObjectId
  fromUserId: string
  toUserId: string
  type: SignalType
  payload: unknown
  createdAt: Date
}

const RoomSignalSchema = new Schema<IRoomSignal>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'WatchRoom', required: true, index: true },
    fromUserId: { type: String, required: true },
    toUserId: { type: String, required: true, index: true },
    type: {
      type: String,
      enum: [
        'offer',
        'answer',
        'ice-candidate',
        'media-state',
        'stream-offer',
        'stream-answer',
        'stream-ice',
        'request-stream',
      ],
      required: true,
    },
    payload: { type: Schema.Types.Mixed, required: true },
    createdAt: { type: Date, default: Date.now, expires: 120 },
  },
  { versionKey: false },
)

RoomSignalSchema.index({ roomId: 1, toUserId: 1, createdAt: 1 })

const RoomSignal: Model<IRoomSignal> =
  mongoose.models.RoomSignal || mongoose.model<IRoomSignal>('RoomSignal', RoomSignalSchema)

export default RoomSignal
