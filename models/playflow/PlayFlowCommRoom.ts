import mongoose, { Schema, type Document, type Model } from 'mongoose'

export type PlayFlowCommMode = 'voice' | 'video'

export interface IPlayFlowCommParticipant {
  userId: string
  name: string
  avatar: string | null
  mode: PlayFlowCommMode
  audioEnabled: boolean
  videoEnabled: boolean
  joinedAt: Date
  lastSeenAt: Date
}

export interface IPlayFlowCommRoom extends Document {
  roomId: mongoose.Types.ObjectId
  gameType: string
  maxVideoParticipants: number
  isActive: boolean
  closedReason: string | null
  participants: IPlayFlowCommParticipant[]
  createdAt: Date
  updatedAt: Date
}

const CommParticipantSchema = new Schema<IPlayFlowCommParticipant>(
  {
    userId: { type: String, required: true },
    name: { type: String, required: true },
    avatar: { type: String, default: null },
    mode: { type: String, enum: ['voice', 'video'], default: 'voice' },
    audioEnabled: { type: Boolean, default: true },
    videoEnabled: { type: Boolean, default: false },
    joinedAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { _id: false },
)

const PlayFlowCommRoomSchema = new Schema<IPlayFlowCommRoom>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'GameRoom', required: true, unique: true, index: true },
    gameType: { type: String, required: true },
    maxVideoParticipants: { type: Number, default: 4, min: 2, max: 15 },
    isActive: { type: Boolean, default: true, index: true },
    closedReason: { type: String, default: null },
    participants: { type: [CommParticipantSchema], default: [] },
  },
  { timestamps: true },
)

const PlayFlowCommRoom: Model<IPlayFlowCommRoom> =
  (mongoose.models.PlayFlowCommRoom as Model<IPlayFlowCommRoom>) ||
  mongoose.model<IPlayFlowCommRoom>('PlayFlowCommRoom', PlayFlowCommRoomSchema)

export default PlayFlowCommRoom
