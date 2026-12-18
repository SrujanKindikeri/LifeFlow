import mongoose, { Document, Model, Schema } from 'mongoose'
import type { ReleasePlatform } from './AppRelease'

export interface IAppDeviceInstallation extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  deviceId: string
  platform: ReleasePlatform
  installedVersion: string
  buildNumber: number
  lastCheckedAt: Date
  dismissedVersion?: string | null
  dismissedAt?: Date | null
  lastNotifiedVersion?: string | null
  lastDownloadedVersion?: string | null
  lastDownloadedAt?: Date | null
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
    lastCheckedAt: { type: Date, required: true, default: () => new Date() },
    dismissedVersion: { type: String, trim: true, maxlength: 32, default: null },
    dismissedAt: { type: Date, default: null },
    lastNotifiedVersion: { type: String, trim: true, maxlength: 32, default: null },
    lastDownloadedVersion: { type: String, trim: true, maxlength: 32, default: null },
    lastDownloadedAt: { type: Date, default: null },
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
