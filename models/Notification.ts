import mongoose, { Document, Model, Schema } from 'mongoose'

export type NotificationType = 'habit' | 'task' | 'expense' | 'general' | 'reminder' | 'support' | 'project' | 'security'
export type NotificationPriority = 'low' | 'normal' | 'high' | 'urgent'

export interface NotificationTargetMeta {
  module: string
  entityType?: string
  entityId?: string
  action?: string
}

export interface INotification extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  /** Owner's LifeFlow ID (LF-XXXXXXXX). Sourced from User.publicId at creation. */
  lifeFlowId: string
  title: string
  message: string
  type: NotificationType
  priority?: NotificationPriority
  category?: string
  idempotencyKey?: string
  read: boolean
  relatedPersonId?: mongoose.Types.ObjectId
  relatedEntityId?: string
  target?: NotificationTargetMeta
  deepLink?: string
  metadata?: Record<string, string | number | boolean>
  createdAt: Date
}

const NotificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    /** Owner's LifeFlow ID (LF-XXXXXXXX). Server-derived from authenticated session. */
    lifeFlowId: { type: String, required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 100 },
    message: { type: String, required: true, trim: true, maxlength: 500 },
    type: {
      type: String,
      enum: ['habit', 'task', 'expense', 'general', 'reminder', 'support', 'project', 'security'],
      default: 'general',
    },
    priority: {
      type: String,
      enum: ['low', 'normal', 'high', 'urgent'],
      default: 'normal',
    },
    category: { type: String, maxlength: 48 },
    idempotencyKey: { type: String, maxlength: 160 },
    read: { type: Boolean, default: false },
    relatedPersonId: { type: Schema.Types.ObjectId, ref: 'Person' },
    relatedEntityId: { type: String, maxlength: 64 },
    target: {
      module: { type: String, maxlength: 48 },
      entityType: { type: String, maxlength: 48 },
      entityId: { type: String, maxlength: 64 },
      action: { type: String, maxlength: 32 },
    },
    deepLink: { type: String, maxlength: 256 },
    metadata: { type: Schema.Types.Mixed },
  },
  { timestamps: true }
)

NotificationSchema.index({ userId: 1, createdAt: -1 })
NotificationSchema.index({ userId: 1, read: 1 })
NotificationSchema.index({ userId: 1, relatedPersonId: 1 }, { sparse: true })
NotificationSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true, sparse: true })

const Notification: Model<INotification> =
  mongoose.models.Notification ||
  mongoose.model<INotification>('Notification', NotificationSchema)

export default Notification
