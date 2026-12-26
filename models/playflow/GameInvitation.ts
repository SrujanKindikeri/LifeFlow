import mongoose, { Document, Model, Schema } from 'mongoose'

import type { PlayFlowGameType } from './GameRoom'

export type GameInvitationStatus = 'pending' | 'accepted' | 'declined' | 'expired'

export interface IGameInvitation extends Document {
  roomId: mongoose.Types.ObjectId
  roomCode: string
  roomName: string
  gameType: PlayFlowGameType
  inviterId: mongoose.Types.ObjectId
  inviterName: string
  inviteeId: mongoose.Types.ObjectId
  status: GameInvitationStatus
  expiresAt: Date
  createdAt: Date
  updatedAt: Date
}

const GameInvitationSchema = new Schema<IGameInvitation>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'GameRoom', required: true, index: true },
    roomCode: { type: String, required: true, uppercase: true, trim: true },
    roomName: { type: String, required: true, maxlength: 100 },
    gameType: { type: String, enum: ['ludo', 'chess', 'tictactoe', 'property_tycoon', 'snakes_ladders', 'blackjack'], default: 'ludo' },
    inviterId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    inviterName: { type: String, required: true, maxlength: 80 },
    inviteeId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    status: {
      type: String,
      enum: ['pending', 'accepted', 'declined', 'expired'],
      default: 'pending',
      index: true,
    },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 2 * 60 * 60 * 1000),
    },
  },
  { timestamps: true },
)

GameInvitationSchema.index(
  { roomId: 1, inviteeId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: 'pending' } },
)

const existingInviteModel = mongoose.models.GameInvitation as Model<IGameInvitation> | undefined
const inviteGameTypePath = existingInviteModel?.schema.path('gameType') as { enumValues?: string[] } | undefined
if (existingInviteModel && !inviteGameTypePath?.enumValues?.includes('blackjack')) {
  delete mongoose.models.GameInvitation
}

const GameInvitation: Model<IGameInvitation> =
  mongoose.models.GameInvitation ||
  mongoose.model<IGameInvitation>('GameInvitation', GameInvitationSchema)

export default GameInvitation
