import mongoose, { Document, Model, Schema } from 'mongoose'
import type { AiDifficulty, LudoColor, LudoGameState } from '@/lib/playflow/ludoEngine'
import type { ChessGameState, ChessSide, ChessTimeControlKey } from '@/lib/playflow/chessEngine'
import type { XoGameState, XoMark } from '@/lib/playflow/tictactoeEngine'
import type { TycoonGameState } from '@/lib/playflow/propertyTycoonEngine'
import type { SnakesLaddersGameState } from '@/lib/playflow/snakesLaddersEngine'
import type { BlackjackGameState } from '@/lib/playflow/blackjackEngine'

export type PlayFlowGameType =
  | 'ludo'
  | 'chess'
  | 'tictactoe'
  | 'property_tycoon'
  | 'snakes_ladders'
  | 'blackjack'
export type GameRoomMode = 'solo' | 'friends' | 'quick_match'
export type GameRoomPrivacy = 'private' | 'friends' | 'public'
export type GameRoomStatus = 'waiting' | 'playing' | 'finished' | 'expired' | 'closed'
export type RoomRole = 'HOST' | 'PLAYER' | 'SPECTATOR' | 'PENDING_PLAYER' | 'PENDING_SPECTATOR'

export interface IGameRoomSettings {
  minPlayers: number
  allowFriendsToJoin: boolean
  allowLateJoin: boolean
  allowSeatChanges: boolean
  lockPlayerJoins: boolean
  spectatorsEnabled: boolean
  maxSpectators: number
  allowFriendsToSpectate: boolean
  allowSpectatorRoomCode: boolean
  allowSpectatorRequests: boolean
  requireSpectatorApproval: boolean
  allowRoleSwitching: boolean
  muteSpectatorChat: boolean
}

export const DEFAULT_ROOM_SETTINGS: IGameRoomSettings = {
  minPlayers: 2,
  allowFriendsToJoin: true,
  allowLateJoin: false,
  allowSeatChanges: true,
  lockPlayerJoins: false,
  spectatorsEnabled: true,
  maxSpectators: 20,
  allowFriendsToSpectate: true,
  allowSpectatorRoomCode: true,
  allowSpectatorRequests: true,
  requireSpectatorApproval: false,
  allowRoleSwitching: true,
  muteSpectatorChat: false,
}

export interface IGameRoomPlayer {
  membershipId: string
  userId: string
  name: string
  publicId: string
  avatar: string | null
  seatNumber?: number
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

export interface IGameRoomSpectator {
  membershipId: string
  userId: string
  name: string
  publicId: string
  avatar: string | null
  connected: boolean
  joinedAt: Date
  lastSeenAt: Date
}

export interface IGameRoomEvent {
  id: string
  type: string
  message: string
  actorId: string
  createdAt: Date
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
  spectators: IGameRoomSpectator[]
  pendingSpectators: IGameRoomSpectator[]
  promotionRequests: IGameRoomSpectator[]
  settings: IGameRoomSettings
  roomEvents?: IGameRoomEvent[]
  gameState: LudoGameState | ChessGameState | XoGameState | TycoonGameState | SnakesLaddersGameState | BlackjackGameState
  stateVersion: number
  turnDeadlineAt: Date | null
  startedAt: Date | null
  completedAt: Date | null
  recordedMatchId: string | null
  roundId?: string | null
  autoRestartAt?: Date | null
  autoRestartCancelled?: boolean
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
    seatNumber: { type: Number, min: 1, max: 15, default: undefined },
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

const GameRoomSpectatorSchema = new Schema<IGameRoomSpectator>(
  {
    membershipId: {
      type: String,
      default: () => new mongoose.Types.ObjectId().toString(),
    },
    userId: { type: String, required: true },
    name: { type: String, required: true, maxlength: 80 },
    publicId: { type: String, default: '' },
    avatar: { type: String, default: null },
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
      enum: ['ludo', 'chess', 'tictactoe', 'property_tycoon', 'snakes_ladders', 'blackjack'],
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
    maxPlayers: { type: Number, min: 2, max: 15, default: 4 },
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
    spectators: { type: [GameRoomSpectatorSchema], default: [] },
    pendingSpectators: { type: [GameRoomSpectatorSchema], default: [] },
    promotionRequests: { type: [GameRoomSpectatorSchema], default: [] },
    settings: {
      minPlayers: { type: Number, min: 2, max: 15, default: 2 },
      allowFriendsToJoin: { type: Boolean, default: true },
      allowLateJoin: { type: Boolean, default: false },
      allowSeatChanges: { type: Boolean, default: true },
      lockPlayerJoins: { type: Boolean, default: false },
      spectatorsEnabled: { type: Boolean, default: true },
      maxSpectators: { type: Number, min: 0, max: 100, default: 20 },
      allowFriendsToSpectate: { type: Boolean, default: true },
      allowSpectatorRoomCode: { type: Boolean, default: true },
      allowSpectatorRequests: { type: Boolean, default: true },
      requireSpectatorApproval: { type: Boolean, default: false },
      allowRoleSwitching: { type: Boolean, default: true },
      muteSpectatorChat: { type: Boolean, default: false },
    },
    roomEvents: {
      type: [
        {
          id: { type: String, required: true },
          type: { type: String, required: true },
          message: { type: String, required: true },
          actorId: { type: String, required: true },
          createdAt: { type: Date, default: Date.now },
        },
      ],
      default: [],
    },
    gameState: { type: Schema.Types.Mixed, required: true },
    stateVersion: { type: Number, default: 1, min: 1 },
    turnDeadlineAt: { type: Date, default: null },
    startedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    recordedMatchId: { type: String, default: null },
    roundId: { type: String, default: null },
    autoRestartAt: { type: Date, default: null },
    autoRestartCancelled: { type: Boolean, default: false },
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
    !gameTypePath?.enumValues?.includes('blackjack') ||
    (maxPlayersPath?.options?.max ?? 4) < 8 ||
    !existingGameRoomModel.schema.path('spectators') ||
    !existingGameRoomModel.schema.path('pendingSpectators') ||
    !existingGameRoomModel.schema.path('promotionRequests') ||
    !existingGameRoomModel.schema.path('settings') ||
    !existingGameRoomModel.schema.path('timeControl') ||
    !existingGameRoomModel.schema.path('autoRestartAt') ||
    !existingGameRoomModel.schema.path('players')?.schema?.path?.('xoMark'))
) {
  delete mongoose.models.GameRoom
}

const GameRoom: Model<IGameRoom> =
  mongoose.models.GameRoom || mongoose.model<IGameRoom>('GameRoom', GameRoomSchema)

export default GameRoom
