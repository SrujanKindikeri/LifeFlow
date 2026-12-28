import mongoose, { Document, Model, Schema } from 'mongoose'

export type ModerationModule = 'general' | 'entertainment' | 'playflow'

export type ModerationActionType =
  | 'warning'
  | 'room_removal'
  | 'message_removed'
  | 'temporary_suspension'
  | 'account_restored'
  | 'game_restriction'
  | 'game_unrestricted'
  | 'leaderboard_adjustment'
  | 'content_disabled'

export interface IModerationRecord extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  userName: string
  module: ModerationModule
  actionType: ModerationActionType
  targetType: string | null
  targetId: string | null
  gameType: string | null
  reason: string
  details: string | null
  previousState: Record<string, unknown> | null
  newState: Record<string, unknown> | null
  expiresAt: Date | null
  isActive: boolean
  ticketId: mongoose.Types.ObjectId | null
  actorId: string
  actorName: string
  actorRole: string
  createdAt: Date
  updatedAt: Date
}

const ModerationRecordSchema = new Schema<IModerationRecord>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    userName: { type: String, required: true, trim: true, maxlength: 100 },
    module: {
      type: String,
      enum: ['general', 'entertainment', 'playflow'],
      required: true,
      index: true,
    },
    actionType: {
      type: String,
      enum: [
        'warning',
        'room_removal',
        'message_removed',
        'temporary_suspension',
        'account_restored',
        'game_restriction',
        'game_unrestricted',
        'leaderboard_adjustment',
        'content_disabled',
      ],
      required: true,
      index: true,
    },
    targetType: { type: String, default: null, maxlength: 64 },
    targetId: { type: String, default: null, maxlength: 120 },
    gameType: { type: String, default: null, maxlength: 48, index: true },
    reason: { type: String, required: true, trim: true, maxlength: 500 },
    details: { type: String, default: null, maxlength: 2000 },
    previousState: { type: Schema.Types.Mixed, default: null },
    newState: { type: Schema.Types.Mixed, default: null },
    expiresAt: { type: Date, default: null, index: true },
    isActive: { type: Boolean, default: true, index: true },
    ticketId: { type: Schema.Types.ObjectId, ref: 'SupportTicket', default: null },
    actorId: { type: String, required: true },
    actorName: { type: String, required: true, maxlength: 100 },
    actorRole: { type: String, required: true, maxlength: 64 },
  },
  {
    timestamps: true,
    collection: 'moderationrecords',
  },
)

ModerationRecordSchema.index({ userId: 1, module: 1, isActive: 1, createdAt: -1 })
ModerationRecordSchema.index({ userId: 1, gameType: 1, isActive: 1 })

const ModerationRecord: Model<IModerationRecord> =
  mongoose.models.ModerationRecord ||
  mongoose.model<IModerationRecord>('ModerationRecord', ModerationRecordSchema)

export default ModerationRecord
