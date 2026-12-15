import mongoose, { Document, Model, Schema } from 'mongoose'

export type DeliveryStatus =
  | 'created'
  | 'queued'
  | 'sent_to_provider'
  | 'provider_accepted'
  | 'device_received'
  | 'displayed'
  | 'clicked'
  | 'failed'
  | 'retrying'
  | 'dead_lettered'

export type DeliveryPlatform = 'web' | 'windows' | 'android'
export type DeliveryProvider = 'web-push' | 'expo-push' | 'fcm' | 'electron-native' | 'android-local'

export interface INotificationDelivery extends Document {
  _id: mongoose.Types.ObjectId
  notificationId: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  subscriptionId?: mongoose.Types.ObjectId
  deviceKey: string
  platform: DeliveryPlatform
  provider: DeliveryProvider
  idempotencyKey: string
  status: DeliveryStatus
  attemptCount: number
  nextRetryAt?: Date | null
  lastAttemptAt?: Date | null
  providerAcceptedAt?: Date | null
  deviceReceivedAt?: Date | null
  displayedAt?: Date | null
  clickedAt?: Date | null
  providerStatusCode?: number
  failureReason?: string
  createdAt: Date
  updatedAt: Date
}

const NotificationDeliverySchema = new Schema<INotificationDelivery>(
  {
    notificationId: {
      type: Schema.Types.ObjectId,
      ref: 'Notification',
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    subscriptionId: { type: Schema.Types.ObjectId, ref: 'PushSubscription' },
    deviceKey: { type: String, required: true, maxlength: 160 },
    platform: {
      type: String,
      enum: ['web', 'windows', 'android'],
      required: true,
      index: true,
    },
    provider: {
      type: String,
      enum: ['web-push', 'expo-push', 'fcm', 'electron-native', 'android-local'],
      required: true,
    },
    idempotencyKey: { type: String, required: true, unique: true, maxlength: 240 },
    status: {
      type: String,
      enum: [
        'created',
        'queued',
        'sent_to_provider',
        'provider_accepted',
        'device_received',
        'displayed',
        'clicked',
        'failed',
        'retrying',
        'dead_lettered',
      ],
      default: 'created',
      index: true,
    },
    attemptCount: { type: Number, default: 0 },
    nextRetryAt: { type: Date, default: null, index: true },
    lastAttemptAt: { type: Date, default: null },
    providerAcceptedAt: { type: Date, default: null },
    deviceReceivedAt: { type: Date, default: null },
    displayedAt: { type: Date, default: null },
    clickedAt: { type: Date, default: null },
    providerStatusCode: { type: Number },
    failureReason: { type: String, maxlength: 240 },
  },
  { timestamps: true },
)

NotificationDeliverySchema.index({ userId: 1, notificationId: 1 })
NotificationDeliverySchema.index({ status: 1, nextRetryAt: 1 })
NotificationDeliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: 30 * 24 * 60 * 60 })

const NotificationDelivery: Model<INotificationDelivery> =
  mongoose.models.NotificationDelivery ||
  mongoose.model<INotificationDelivery>('NotificationDelivery', NotificationDeliverySchema)

export default NotificationDelivery
