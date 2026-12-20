import mongoose, { Document, Model, Schema } from 'mongoose'
import type { ReleasePlatform } from './AppRelease'

export type DeviceRequestStatus =
  | 'none'
  | 'requested'
  | 'notified'
  | 'opened'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'installed'
  | 'failed'

export type DeviceInstallStatus =
  | 'none'
  | 'pending_user_approval'
  | 'installing'
  | 'installed'
  | 'failed'

export interface IAppDeviceInstallation extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  deviceId: string
  platform: ReleasePlatform
  installedVersion: string
  buildNumber: number
  latestAvailableVersion?: string | null
  targetVersion?: string | null
  activeCampaignId?: mongoose.Types.ObjectId | null
  requestStatus?: DeviceRequestStatus
  lastCheckedAt: Date
  lastSeenAt: Date
  checkCount: number
  dismissedVersion?: string | null
  dismissedAt?: Date | null
  lastNotifiedVersion?: string | null
  notificationDeliveredAt?: Date | null
  notificationOpenedAt?: Date | null
  lastDownloadedVersion?: string | null
  lastDownloadedAt?: Date | null
  lastDownloadStatus?: 'none' | 'started' | 'succeeded' | 'failed'
  lastDownloadError?: string | null
  lastDownloadFailedVersion?: string | null
  lastDownloadFailedAt?: Date | null
  downloadSuccessCount?: number
  downloadFailureCount?: number
  installStatus?: DeviceInstallStatus
  lastInstallFailureReason?: string | null
  lastInstallFailedAt?: Date | null
  reminderCount?: number
  lastReminderSentAt?: Date | null
  nextReminderDueAt?: Date | null
  reminderFailureCount?: number
  reminderDeadLettered?: boolean
  lastUpdatedFromVersion?: string | null
  lastUpdatedAt?: Date | null
  notificationDeliveryStatus: 'none' | 'sent' | 'failed'
  notificationDeliveryError?: string | null
  createdAt: Date
  updatedAt: Date
}

const AppDeviceInstallationSchema = new Schema<IAppDeviceInstallation>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    deviceId: { type: String, required: true, trim: true, maxlength: 128 },
    platform: { type: String, enum: ['windows', 'android'], required: true, index: true },
    installedVersion: { type: String, required: true, trim: true, maxlength: 32 },
    buildNumber: { type: Number, required: true, min: 1, default: 1 },
    latestAvailableVersion: { type: String, trim: true, maxlength: 32, default: null },
    targetVersion: { type: String, trim: true, maxlength: 32, default: null },
    activeCampaignId: { type: Schema.Types.ObjectId, ref: 'AppUpdateCampaign', default: null, index: true },
    requestStatus: {
      type: String,
      enum: ['none', 'requested', 'notified', 'opened', 'downloading', 'downloaded', 'installing', 'installed', 'failed'],
      default: 'none',
    },
    lastCheckedAt: { type: Date, required: true, default: () => new Date() },
    lastSeenAt: { type: Date, required: true, default: () => new Date() },
    checkCount: { type: Number, required: true, min: 0, default: 0 },
    dismissedVersion: { type: String, trim: true, maxlength: 32, default: null },
    dismissedAt: { type: Date, default: null },
    lastNotifiedVersion: { type: String, trim: true, maxlength: 32, default: null },
    notificationDeliveredAt: { type: Date, default: null },
    notificationOpenedAt: { type: Date, default: null },
    lastDownloadedVersion: { type: String, trim: true, maxlength: 32, default: null },
    lastDownloadedAt: { type: Date, default: null },
    lastDownloadStatus: {
      type: String,
      enum: ['none', 'started', 'succeeded', 'failed'],
      default: 'none',
    },
    lastDownloadError: { type: String, maxlength: 300, default: null },
    lastDownloadFailedVersion: { type: String, trim: true, maxlength: 32, default: null },
    lastDownloadFailedAt: { type: Date, default: null },
    downloadSuccessCount: { type: Number, min: 0, default: 0 },
    downloadFailureCount: { type: Number, min: 0, default: 0 },
    installStatus: {
      type: String,
      enum: ['none', 'pending_user_approval', 'installing', 'installed', 'failed'],
      default: 'none',
    },
    lastInstallFailureReason: { type: String, maxlength: 300, default: null },
    lastInstallFailedAt: { type: Date, default: null },
    reminderCount: { type: Number, min: 0, default: 0 },
    lastReminderSentAt: { type: Date, default: null },
    nextReminderDueAt: { type: Date, default: null, index: true },
    reminderFailureCount: { type: Number, min: 0, default: 0 },
    reminderDeadLettered: { type: Boolean, default: false },
    lastUpdatedFromVersion: { type: String, trim: true, maxlength: 32, default: null },
    lastUpdatedAt: { type: Date, default: null },
    notificationDeliveryStatus: {
      type: String,
      enum: ['none', 'sent', 'failed'],
      default: 'none',
    },
    notificationDeliveryError: { type: String, maxlength: 300, default: null },
  },
  { timestamps: true, collection: 'appdeviceinstallations' },
)

AppDeviceInstallationSchema.index({ userId: 1, platform: 1, deviceId: 1 }, { unique: true })
AppDeviceInstallationSchema.index({ platform: 1, installedVersion: 1 })
AppDeviceInstallationSchema.index({ lastCheckedAt: -1 })

const AppDeviceInstallation: Model<IAppDeviceInstallation> =
  mongoose.models.AppDeviceInstallation ||
  mongoose.model<IAppDeviceInstallation>('AppDeviceInstallation', AppDeviceInstallationSchema)

export default AppDeviceInstallation
