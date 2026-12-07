import mongoose, { Document, Model, Schema } from 'mongoose'
import type { SyncEntityType } from '@/types/sync'

export interface ITombstoneLog extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  entityType: SyncEntityType
  entityId: string
  deletedAt: Date
  mutationId?: string
}

const TombstoneLogSchema = new Schema<ITombstoneLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    entityType: {
      type: String,
      enum: [
        'note',
        'task',
        'habit',
        'habitLog',
        'expense',
        'subscription',
        'project',
        'person',
        'moneyRecord',
        'moneyPayment',
        'groupBill',
        'projectMessage',
        'profileSettings',
        'calendarEvent',
        'routine',
        'routineLog',
        'attendanceRecord',
        'academicAssignment',
        'studySession',
        'flashcardDeck',
      ],
      required: true,
    },
    entityId: { type: String, required: true },
    deletedAt: { type: Date, required: true, default: Date.now },
    mutationId: { type: String },
  },
  { timestamps: false },
)

TombstoneLogSchema.index({ userId: 1, entityType: 1, deletedAt: 1 })
TombstoneLogSchema.index({ userId: 1, entityType: 1, entityId: 1 }, { unique: true })

const TombstoneLog: Model<ITombstoneLog> =
  mongoose.models.TombstoneLog ||
  mongoose.model<ITombstoneLog>('TombstoneLog', TombstoneLogSchema)

export default TombstoneLog
