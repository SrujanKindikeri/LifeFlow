import mongoose, { Document, Model, Schema } from 'mongoose'

export type DesktopRemoteCommandType =
  | 'show_island'
  | 'hide_island'
  | 'expand_island'
  | 'collapse_island'
  | 'move_island'
  | 'reset_island_position'
  | 'change_appearance'
  | 'change_sections'
  | 'start_focus'
  | 'pause_focus'
  | 'resume_focus'
  | 'stop_focus'
  | 'pause_monitoring'
  | 'resume_monitoring'
  | 'update_preferences'
  | 'refresh_analytics'

export type DesktopRemoteCommandStatus =
  | 'pending'
  | 'acknowledged'
  | 'executing'
  | 'completed'
  | 'failed'
  | 'expired'

export interface IDesktopRemoteCommand extends Document {
  _id: mongoose.Types.ObjectId
  commandId: string
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  deviceId: string
  commandType: DesktopRemoteCommandType
  params: Record<string, unknown>
  status: DesktopRemoteCommandStatus
  expiresAt: Date
  acknowledgedAt?: Date | null
  completedAt?: Date | null
  result?: Record<string, unknown> | null
  error?: string | null
  createdAt: Date
  updatedAt: Date
}

const DesktopRemoteCommandSchema = new Schema<IDesktopRemoteCommand>(
  {
    commandId: { type: String, required: true, unique: true, index: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true },
    deviceId: { type: String, required: true, index: true },
    commandType: {
      type: String,
      required: true,
      enum: [
        'show_island',
        'hide_island',
        'expand_island',
        'collapse_island',
        'move_island',
        'reset_island_position',
        'change_appearance',
        'change_sections',
        'start_focus',
        'pause_focus',
        'resume_focus',
        'stop_focus',
        'pause_monitoring',
        'resume_monitoring',
        'update_preferences',
        'refresh_analytics',
      ],
    },
    params: { type: Schema.Types.Mixed, default: {} },
    status: {
      type: String,
      enum: ['pending', 'acknowledged', 'executing', 'completed', 'failed', 'expired'],
      default: 'pending',
      index: true,
    },
    expiresAt: { type: Date, required: true, index: true },
    acknowledgedAt: { type: Date, default: null },
    completedAt: { type: Date, default: null },
    result: { type: Schema.Types.Mixed, default: null },
    error: { type: String, default: null, maxlength: 500 },
  },
  { timestamps: true },
)

DesktopRemoteCommandSchema.index({ userId: 1, deviceId: 1, createdAt: -1 })

const DesktopRemoteCommand: Model<IDesktopRemoteCommand> =
  mongoose.models.DesktopRemoteCommand ||
  mongoose.model<IDesktopRemoteCommand>('DesktopRemoteCommand', DesktopRemoteCommandSchema)

export default DesktopRemoteCommand
