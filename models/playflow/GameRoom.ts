import mongoose, { Document, Model, Schema } from 'mongoose'
import type { AiDifficulty, LudoColor, LudoGameState } from '@/lib/playflow/ludoEngine'
import type { ChessGameState, ChessSide, ChessTimeControlKey } from '@/lib/playflow/chessEngine'
import type { XoGameState, XoMark } from '@/lib/playflow/tictactoeEngine'
import type { TycoonGameState } from '@/lib/playflow/propertyTycoonEngine'

export type PlayFlowGameType = 'ludo' | 'chess' | 'tictactoe' | 'property_tycoon'
export type GameRoomMode = 'solo' | 'friends' | 'quick_match'
export type GameRoomPrivacy = 'private' | 'friends' | 'public'
export type GameRoomStatus = 'waiting' | 'playing' | 'finished' | 'expired' | 'closed'

export interface IGameRoomPlayer {
  membershipId: string
  userId: string
  name: string
  publicId: string
  avatar: string | null
  color: LudoColor
  chessSide?: ChessSide
  xoMark?: XoMark
  isAi: boolean
  aiDifficulty?: AiDifficulty
  ready: boolean
  connected: boolean
  joinedAt: Date
  lastSeenAt: Date
}

export interface IGameRoom extends Document {
  gameType: PlayFlowGameType
  roomCode: string
  name: string
  mode: GameRoomMode
  privacy: GameRoomPrivacy
  hostId: mongoose.Types.ObjectId
  maxPlayers: number
  status: GameRoomStatus
  matchNumber: number
  timeControl?: ChessTimeControlKey
  players: IGameRoomPlayer[]
  gameState: LudoGameState | ChessGameState | XoGameState | TycoonGameState
  stateVersion: number
  turnDeadlineAt: Date | null
  startedAt: Date | null
  completedAt: Date | null
  recordedMatchId: string | null
  endedBy: string | null
  endedAt: Date | null
  terminationReason: string | null
  pausedByHostDisconnect: boolean
  expiresAt: Date
  createdAt: Date
  updatedAt: Date
}

const GameRoomPlayerSchema = new Schema<IGameRoomPlayer>(
  {
    membershipId: {
      type: String,
      default: () => new mongoose.Types.ObjectId().toString(),
    },
    userId: { type: String, required: true },
    name: { type: String, required: true, maxlength: 80 },
    publicId: { type: String, default: '' },
    avatar: { type: String, default: null },
    color: { type: String, enum: ['red', 'blue', 'yellow', 'green'], required: true },
    chessSide: { type: String, enum: ['w', 'b'], default: undefined },
    xoMark: { type: String, enum: ['X', 'O'], default: undefined },
    isAi: { type: Boolean, default: false },
    aiDifficulty: { type: String, enum: ['easy', 'medium', 'hard'], default: 'medium' },
    ready: { type: Boolean, default: false },
    connected: { type: Boolean, default: true },
    joinedAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now },
  },
  { _id: false },
)

const GameRoomSchema = new Schema<IGameRoom>(
  {
    gameType: {
      type: String,
      enum: ['ludo', 'chess', 'tictactoe', 'property_tycoon'],
      default: 'ludo',
      index: true,
    },
    roomCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    mode: {
      type: String,
      enum: ['solo', 'friends', 'quick_match'],
      default: 'friends',
      index: true,
    },
    privacy: {
      type: String,
      enum: ['private', 'friends', 'public'],
      default: 'friends',
    },
    hostId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    maxPlayers: { type: Number, min: 2, max: 8, default: 4 },
    status: {
      type: String,
      enum: ['waiting', 'playing', 'finished', 'expired', 'closed'],
      default: 'waiting',
      index: true,
    },
    matchNumber: { type: Number, default: 1, min: 1 },
    timeControl: {
      type: String,
      enum: ['bullet_1', 'blitz_3', 'blitz_5', 'rapid_10', 'rapid_15', 'untimed'],
      default: 'blitz_5',
    },
    players: { type: [GameRoomPlayerSchema], default: [] },
    gameState: { type: Schema.Types.Mixed, required: true },
    stateVersion: { type: Number, default: 1, min: 1 },
    turnDeadlineAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    recordedMatchId: { type: String, default: null },
    endedBy: { type: String, default: null },
    endedAt: { type: Date, default: null },
    terminationReason: { type: String, default: null },
    pausedByHostDisconnect: { type: Boolean, default: false },
    expiresAt: {
      type: Date,
      default: () => new Date(Date.now() + 24 * 60 * 60 * 1000),
      index: true,
    },
  },
  { timestamps: true },
)

GameRoomSchema.index({ gameType: 1, mode: 1, status: 1, createdAt: -1 })

const existingGameRoomModel = mongoose.models.GameRoom as Model<IGameRoom> | undefined
const statusPath = existingGameRoomModel?.schema.path('status') as { enumValues?: string[] } | undefined
const gameTypePath = existingGameRoomModel?.schema.path('gameType') as { enumValues?: string[] } | undefined
const maxPlayersPath = existingGameRoomModel?.schema.path('maxPlayers') as { options?: { max?: number } } | undefined
if (
  existingGameRoomModel &&
  (!statusPath?.enumValues?.includes('closed') ||
    !gameTypePath?.enumValues?.includes('property_tycoon') ||
    (maxPlayersPath?.options?.max ?? 4) < 8 ||
    !existingGameRoomModel.schema.path('timeControl') ||
    !existingGameRoomModel.schema.path('players')?.schema?.path?.('xoMark'))
) {
  delete mongoose.models.GameRoom
}

const GameRoom: Model<IGameRoom> =
  mongoose.models.GameRoom || mongoose.model<IGameRoom>('GameRoom', GameRoomSchema)

export default GameRoom
