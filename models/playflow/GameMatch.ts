import mongoose, { Document, Model, Schema } from 'mongoose'
import type { GameRoomMode, PlayFlowGameType } from './GameRoom'
import type { LudoColor } from '@/lib/playflow/ludoEngine'

export interface IGameMatchParticipant {
  userId: string
  name: string
  avatar: string | null
  color: LudoColor
  chessSide?: 'w' | 'b'
  xoMark?: 'X' | 'O'
  isAi: boolean
  rank: number
}

export type GameMatchOutcome = 'completed' | 'ended_by_host' | 'aborted'

export interface IGameMatch extends Document {
  roomId: mongoose.Types.ObjectId
  roomCode: string
  matchNumber: number
  gameType: PlayFlowGameType
  mode: GameRoomMode
  outcome: GameMatchOutcome
  terminationReason: string | null
  endedBy: string | null
  endedByName: string | null
  terminatedAt: Date | null
  timeControl?: string | null
  ratingCategory?: 'bullet' | 'blitz' | 'rapid' | null
  resultReason?: string | null
  isDraw?: boolean
  moveCount?: number
  moves?: unknown[]
  ratingChanges?: Record<string, { before: number; after: number; delta: number }>
  participants: IGameMatchParticipant[]
  winnerId: string | null
  winnerName: string
  winnerColor: LudoColor | null
  rankings: LudoColor[]
  durationSeconds: number
  startedAt: Date
  completedAt: Date
  createdAt: Date
}

const GameMatchParticipantSchema = new Schema<IGameMatchParticipant>(
  {
    userId: { type: String, required: true },
    name: { type: String, required: true, maxlength: 80 },
    avatar: { type: String, default: null },
    color: { type: String, enum: ['red', 'blue', 'yellow', 'green'], required: true },
    chessSide: { type: String, enum: ['w', 'b'], default: undefined },
    xoMark: { type: String, enum: ['X', 'O'], default: undefined },
    isAi: { type: Boolean, default: false },
    rank: { type: Number, required: true, min: 1 },
  },
  { _id: false },
)

const GameMatchSchema = new Schema<IGameMatch>(
  {
    roomId: { type: Schema.Types.ObjectId, ref: 'GameRoom', required: true },
    roomCode: { type: String, required: true },
    matchNumber: { type: Number, required: true, min: 1 },
    gameType: { type: String, enum: ['ludo', 'chess', 'tictactoe', 'property_tycoon', 'snakes_ladders', 'blackjack'], default: 'ludo', index: true },
    mode: { type: String, enum: ['solo', 'friends', 'quick_match'], required: true },
    outcome: {
      type: String,
      enum: ['completed', 'ended_by_host', 'aborted'],
      default: 'completed',
      index: true,
    },
    terminationReason: { type: String, default: null },
    endedBy: { type: String, default: null },
    endedByName: { type: String, default: null },
    terminatedAt: { type: Date, default: null },
    timeControl: { type: String, default: null },
    ratingCategory: { type: String, enum: ['bullet', 'blitz', 'rapid', null], default: null },
    resultReason: { type: String, default: null },
    isDraw: { type: Boolean, default: false },
    moveCount: { type: Number, default: 0 },
    moves: { type: [Schema.Types.Mixed], default: [] },
    ratingChanges: { type: Schema.Types.Mixed, default: {} },
    participants: { type: [GameMatchParticipantSchema], required: true },
    winnerId: { type: String, default: null },
    winnerName: { type: String, default: '', maxlength: 80 },
    winnerColor: { type: String, enum: ['red', 'blue', 'yellow', 'green', null], default: null },
    rankings: { type: [String], default: [] },
    durationSeconds: { type: Number, min: 0, default: 0 },
    startedAt: { type: Date, required: true },
    completedAt: { type: Date, required: true, index: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
)

GameMatchSchema.index({ roomId: 1, matchNumber: 1 }, { unique: true })
GameMatchSchema.index({ 'participants.userId': 1, completedAt: -1 })

const existingGameMatchModel = mongoose.models.GameMatch as Model<IGameMatch> | undefined
if (
  existingGameMatchModel &&
  (!existingGameMatchModel.schema.path('outcome') || !existingGameMatchModel.schema.path('ratingChanges'))
) {
  delete mongoose.models.GameMatch
}

const GameMatch: Model<IGameMatch> =
  mongoose.models.GameMatch || mongoose.model<IGameMatch>('GameMatch', GameMatchSchema)

export default GameMatch
