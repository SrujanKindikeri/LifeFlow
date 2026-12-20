import mongoose, { Document, Model, Schema } from 'mongoose'
import type { ReleasePlatform } from './AppRelease'

export type UpdateCampaignStatus = 'active' | 'paused' | 'disabled' | 'completed'
export type UpdateCampaignPriority = 'normal' | 'high' | 'urgent'
export type UpdateCampaignTargetScope = 'all' | 'selected'

export interface IAppUpdateCampaign extends Document {
  _id: mongoose.Types.ObjectId
  platform: ReleasePlatform
  releaseId: mongoose.Types.ObjectId
  targetVersion: string
  buildNumber: number
  title: string
  releaseNotes: string[]
  priority: UpdateCampaignPriority
  mandatory: boolean
  targetScope: UpdateCampaignTargetScope
  targetUserIds: mongoose.Types.ObjectId[]
  status: UpdateCampaignStatus
  reminderIntervalMinutes: number
  maxRemindersPerDevice: number
  createdByAdminId: string
  createdByName: string
  startedAt: Date
  pausedAt?: Date | null
  disabledAt?: Date | null
  completedAt?: Date | null
  createdAt: Date
  updatedAt: Date
}

const AppUpdateCampaignSchema = new Schema<IAppUpdateCampaign>(
  {
    platform: {
      type: String,
      enum: ['windows', 'android'],
      required: true,
      index: true,
    },
    releaseId: {
      type: Schema.Types.ObjectId,
      ref: 'AppRelease',
      required: true,
      index: true,
    },
    targetVersion: {
      type: String,
      required: true,
      trim: true,
      maxlength: 32,
    },
    buildNumber: {
      type: Number,
      required: true,
      min: 1,
    },
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    releaseNotes: {
      type: [String],
      default: [],
    },
    priority: {
      type: String,
      enum: ['normal', 'high', 'urgent'],
      default: 'normal',
    },
    mandatory: {
      type: Boolean,
      default: false,
    },
    targetScope: {
      type: String,
      enum: ['all', 'selected'],
      default: 'all',
    },
    targetUserIds: {
      type: [Schema.Types.ObjectId],
      ref: 'User',
      default: [],
    },
    status: {
      type: String,
      enum: ['active', 'paused', 'disabled', 'completed'],
      default: 'active',
      index: true,
    },
    reminderIntervalMinutes: {
      type: Number,
      default: 120,
      min: 15,
      max: 1440,
    },
    maxRemindersPerDevice: {
      type: Number,
      default: 12,
      min: 1,
      max: 100,
    },
    createdByAdminId: {
      type: String,
      required: true,
      maxlength: 64,
    },
    createdByName: {
      type: String,
      required: true,
      maxlength: 120,
    },
    startedAt: {
      type: Date,
      default: () => new Date(),
    },
    pausedAt: {
      type: Date,
      default: null,
    },
    disabledAt: {
      type: Date,
      default: null,
    },
    completedAt: {
      type: Date,
      default: null,
    },
  },
  { timestamps: true, collection: 'appupdatecampaigns' },
)

AppUpdateCampaignSchema.index({ platform: 1, status: 1, createdAt: -1 })

const AppUpdateCampaign: Model<IAppUpdateCampaign> =
  mongoose.models.AppUpdateCampaign ||
  mongoose.model<IAppUpdateCampaign>('AppUpdateCampaign', AppUpdateCampaignSchema)

export default AppUpdateCampaign
