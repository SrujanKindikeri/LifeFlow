import mongoose, { Document, Model, Schema } from 'mongoose'

export interface IRoutineActivity {
  id: string
  title: string
  icon?: string
  durationMinutes?: number
  preferredTime?: string
  order: number
  habitId?: string
}

export interface IRoutine extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  name: string
  type: 'morning' | 'evening' | 'custom'
  description?: string
  icon: string
  preferredTime?: string
  reminderEnabled: boolean
  reminderTime?: string
  scheduledDays: number[]
  paused: boolean
  activities: IRoutineActivity[]
  serverRevision: number
  lastMutationId?: string
  createdAt: Date
  updatedAt: Date
}

const RoutineActivitySchema = new Schema<IRoutineActivity>(
  {
    id: { type: String, required: true },
    title: { type: String, required: true, trim: true, maxlength: 140 },
    icon: { type: String, default: '✨', maxlength: 10 },
    durationMinutes: { type: Number, min: 1, max: 480 },
    preferredTime: { type: String, trim: true, maxlength: 10 },
    order: { type: Number, required: true, default: 0 },
    habitId: { type: String, trim: true },
  },
  { _id: false }
)

const RoutineSchema = new Schema<IRoutine>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    type: { type: String, enum: ['morning', 'evening', 'custom'], default: 'morning' },
    description: { type: String, trim: true, maxlength: 500 },
    icon: { type: String, default: '🌅', maxlength: 10 },
    preferredTime: { type: String, trim: true, maxlength: 10 },
    reminderEnabled: { type: Boolean, default: false },
    reminderTime: { type: String, trim: true, maxlength: 10 },
    scheduledDays: { type: [Number], default: [] },
    paused: { type: Boolean, default: false },
    activities: { type: [RoutineActivitySchema], default: [] },
    serverRevision: { type: Number, default: 0 },
    lastMutationId: { type: String, index: true, sparse: true },
  },
  { timestamps: true }
)

RoutineSchema.index({ userId: 1, type: 1, createdAt: 1 })

const Routine: Model<IRoutine> =
  mongoose.models.Routine || mongoose.model<IRoutine>('Routine', RoutineSchema)

export default Routine
