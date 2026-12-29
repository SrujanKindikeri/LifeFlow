import mongoose, { Document, Model, Schema } from 'mongoose'
import type { PlayFlowGameType } from './GameRoom'
import { PLAYFLOW_GAMES } from '@/lib/playflow/games'

export interface IGameConfig extends Document {
  _id: mongoose.Types.ObjectId
  gameType: PlayFlowGameType
  label: string
  enabled: boolean
  minPlayers: number
  maxPlayers: number
  defaultTurnTimerSeconds: number
  allowSpectators: boolean
  allowQuickMatch: boolean
  customRules: Record<string, unknown>
  updatedBy: string | null
  createdAt: Date
  updatedAt: Date
}

const GameConfigSchema = new Schema<IGameConfig>(
  {
    gameType: {
      type: String,
      enum: ['ludo', 'chess', 'tictactoe', 'property_tycoon', 'snakes_ladders', 'blackjack'],
      required: true,
      unique: true,
    },
    label: { type: String, required: true, trim: true, maxlength: 100 },
    enabled: { type: Boolean, default: true, index: true },
    minPlayers: { type: Number, default: 2, min: 1, max: 15 },
    maxPlayers: { type: Number, default: 4, min: 1, max: 15 },
    defaultTurnTimerSeconds: { type: Number, default: 60, min: 10, max: 600 },
    allowSpectators: { type: Boolean, default: true },
    allowQuickMatch: { type: Boolean, default: true },
    customRules: { type: Schema.Types.Mixed, default: {} },
    updatedBy: { type: String, default: null },
  },
  {
    timestamps: true,
    collection: 'playflowgameconfigs',
  },
)

const GameConfig: Model<IGameConfig> =
  mongoose.models.GameConfig ||
  mongoose.model<IGameConfig>('GameConfig', GameConfigSchema)

const DEFAULT_MAX_PLAYERS: Record<PlayFlowGameType, number> = {
  chess: 2,
  tictactoe: 2,
  ludo: 4,
  snakes_ladders: 4,
  property_tycoon: 6,
  blackjack: 6,
}

const DEFAULT_MIN_PLAYERS: Record<PlayFlowGameType, number> = {
  chess: 2,
  tictactoe: 2,
  ludo: 2,
  snakes_ladders: 2,
  property_tycoon: 2,
  blackjack: 1,
}

export async function ensureGameConfigsSeeded(): Promise<void> {
  await Promise.all(
    PLAYFLOW_GAMES.map((g) =>
      GameConfig.updateOne(
        { gameType: g.id },
        {
          $setOnInsert: {
            gameType: g.id,
            label: g.label,
            enabled: true,
            minPlayers: DEFAULT_MIN_PLAYERS[g.id as PlayFlowGameType] ?? 2,
            maxPlayers: DEFAULT_MAX_PLAYERS[g.id as PlayFlowGameType] ?? 4,
            defaultTurnTimerSeconds: 60,
            allowSpectators: g.supportedModes.includes('spectator'),
            allowQuickMatch: g.supportedModes.includes('quick_match'),
            customRules: {},
            updatedBy: null,
          },
        },
        { upsert: true },
      ),
    ),
  )
}

export default GameConfig
