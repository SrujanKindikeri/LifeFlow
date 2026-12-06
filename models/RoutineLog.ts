import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IRoutineActivityLogEntry {
  activityId: string
  status: 'completed' | 'skipped' | 'missed'
  completedAt?: string
  note?: string
}

export interface IRoutineLog extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  routineId: mongoose.Types.ObjectId
  date: string // YYYY-MM-DD
  entries: IRoutineActivityLogEntry[]
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const RoutineActivityLogEntrySchema = new Schema<IRoutineActivityLogEntry>(
  {
    activityId: { type: String, required: true },
    status: { type: String, enum: ['completed', 'skipped', 'missed'], default: 'completed' },
    completedAt: { type: String },
    note: { type: String, trim: true, maxlength: 500 },
  },
  { _id: false }
)

const RoutineLogSchema = new Schema<IRoutineLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    routineId: { type: Schema.Types.ObjectId, ref: 'Routine', required: true },
    date: { type: String, required: true },
    entries: { type: [RoutineActivityLogEntrySchema], default: [] },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, sparse: true },
  },
  { timestamps: true }
)

RoutineLogSchema.index({ userId: 1, routineId: 1, date: 1 }, { unique: true })
RoutineLogSchema.index({ userId: 1, date: 1 })

const RoutineLog: Model<IRoutineLog> =
  mongoose.models.RoutineLog || mongoose.model<IRoutineLog>('RoutineLog', RoutineLogSchema)

export default RoutineLog
