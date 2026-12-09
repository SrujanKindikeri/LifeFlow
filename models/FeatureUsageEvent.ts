import mongoose, { Document, Model, Schema } from 'mongoose'

export type FeatureUsageCategory = 'personal' | 'expenses' | 'academic'
export type FeatureUsageAction = 'open' | 'create' | 'update' | 'complete' | 'delete'
export type FeatureUsagePlatform = 'web' | 'desktop' | 'android'

export interface IFeatureUsageEvent extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  featureKey: string
  category: FeatureUsageCategory
  action: FeatureUsageAction
  platform: FeatureUsagePlatform
  dedupKey?: string
  timestamp: Date
  createdAt: Date
}

const FeatureUsageEventSchema = new Schema<IFeatureUsageEvent>(
  {
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      index: true,
    },
    featureKey: {
      type: String,
      required: true,
      trim: true,
      maxlength: 64,
      index: true,
    },
    category: {
      type: String,
      enum: ['personal', 'expenses', 'academic'],
      required: true,
      index: true,
    },
    action: {
      type: String,
      enum: ['open', 'create', 'update', 'complete', 'delete'],
      required: true,
    },
    platform: {
      type: String,
      enum: ['web', 'desktop', 'android'],
      default: 'web',
    },
    dedupKey: {
      type: String,
      unique: true,
      sparse: true,
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true,
    },
  },
  {
    timestamps: { createdAt: true, updatedAt: false },
    collection: 'feature_usage_events',
  }
)

FeatureUsageEventSchema.index({ category: 1, timestamp: -1 })
FeatureUsageEventSchema.index({ featureKey: 1, timestamp: -1 })
FeatureUsageEventSchema.index({ userId: 1, timestamp: -1 })

const FeatureUsageEvent: Model<IFeatureUsageEvent> =
  mongoose.models.FeatureUsageEvent ||
  mongoose.model<IFeatureUsageEvent>('FeatureUsageEvent', FeatureUsageEventSchema)

export default FeatureUsageEvent
