import mongoose, { Document, Model, Schema } from 'mongoose'
import type { PlayFlowGameType } from './GameRoom'

export interface IPlayerStats extends Document {
  userId: mongoose.Types.ObjectId
  userName: string
  publicId: string
  avatar: string | null
  gameType: PlayFlowGameType
  totalMatches: number
  wins: number
  losses: number
  draws: number
  pushes?: number
  blackjacks?: number
  coinsWon?: number
  coinsLost?: number
  friendsGames: number
  currentStreak: number
  bestStreak: number
  ratings?: {
    bullet: number
    blitz: number
    rapid: number
  }
  highestRatings?: {
    bullet: number
    blitz: number
    rapid: number
  }
  ratingStats?: {
    bullet: { games: number; wins: number; losses: number; draws: number }
    blitz: { games: number; wins: number; losses: number; draws: number }
    rapid: { games: number; wins: number; losses: number; draws: number }
  }
  xoBreakdown?: {
    easy: { games: number; wins: number; losses: number; draws: number }
    medium: { games: number; wins: number; losses: number; draws: number }
    hard: { games: number; wins: number; losses: number; draws: number }
    multiplayer: { games: number; wins: number; losses: number; draws: number }
  }
  tycoonBreakdown?: {
    easy: { games: number; wins: number; losses: number }
    medium: { games: number; wins: number; losses: number }
    hard: { games: number; wins: number; losses: number }
    multiplayer: { games: number; wins: number; losses: number }
  }
  achievements: string[]
  lastPlayedAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const PlayerStatsSchema = new Schema<IPlayerStats>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    userName: { type: String, required: true, maxlength: 80 },
    publicId: { type: String, default: '' },
    avatar: { type: String, default: null },
    gameType: { type: String, enum: ['ludo', 'chess', 'tictactoe', 'property_tycoon', 'snakes_ladders', 'blackjack'], default: 'ludo' },
    totalMatches: { type: Number, default: 0, min: 0 },
    wins: { type: Number, default: 0, min: 0 },
    losses: { type: Number, default: 0, min: 0 },
    draws: { type: Number, default: 0, min: 0 },
    pushes: { type: Number, default: 0, min: 0 },
    blackjacks: { type: Number, default: 0, min: 0 },
    coinsWon: { type: Number, default: 0, min: 0 },
    coinsLost: { type: Number, default: 0, min: 0 },
    friendsGames: { type: Number, default: 0, min: 0 },
    currentStreak: { type: Number, default: 0, min: 0 },
    bestStreak: { type: Number, default: 0, min: 0 },
    ratings: {
      bullet: { type: Number, default: 1200 },
      blitz: { type: Number, default: 1200 },
      rapid: { type: Number, default: 1200 },
    },
    highestRatings: {
      bullet: { type: Number, default: 1200 },
      blitz: { type: Number, default: 1200 },
      rapid: { type: Number, default: 1200 },
    },
    ratingStats: {
      bullet: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
        draws: { type: Number, default: 0 },
      },
      blitz: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
        draws: { type: Number, default: 0 },
      },
      rapid: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
        draws: { type: Number, default: 0 },
      },
    },
    xoBreakdown: {
      easy: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
        draws: { type: Number, default: 0 },
      },
      medium: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
        draws: { type: Number, default: 0 },
      },
      hard: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
        draws: { type: Number, default: 0 },
      },
      multiplayer: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
        draws: { type: Number, default: 0 },
      },
    },
    tycoonBreakdown: {
      easy: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
      },
      medium: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
      },
      hard: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
      },
      multiplayer: {
        games: { type: Number, default: 0 },
        wins: { type: Number, default: 0 },
        losses: { type: Number, default: 0 },
      },
    },
    achievements: { type: [String], default: [] },
    lastPlayedAt: { type: Date, default: null },
  },
  { timestamps: true },
)

PlayerStatsSchema.index({ userId: 1, gameType: 1 }, { unique: true })
PlayerStatsSchema.index({ gameType: 1, wins: -1, bestStreak: -1 })

const existingPlayerStatsModel = mongoose.models.PlayerStats as Model<IPlayerStats> | undefined
const playerStatsGameTypePath = existingPlayerStatsModel?.schema.path('gameType') as { enumValues?: string[] } | undefined
if (
  existingPlayerStatsModel &&
  (!existingPlayerStatsModel.schema.path('ratings.blitz') ||
    !existingPlayerStatsModel.schema.path('xoBreakdown.easy.games') ||
    !existingPlayerStatsModel.schema.path('tycoonBreakdown.easy.games') ||
    !playerStatsGameTypePath?.enumValues?.includes('blackjack'))
) {
  delete mongoose.models.PlayerStats
}

const PlayerStats: Model<IPlayerStats> =
  mongoose.models.PlayerStats || mongoose.model<IPlayerStats>('PlayerStats', PlayerStatsSchema)

export default PlayerStats
