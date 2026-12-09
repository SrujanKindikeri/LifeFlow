import mongoose, { Document, Model, Schema } from 'mongoose'
import type { LifeFlowFeatureKey } from '@/lib/features/catalog'

export const FEATURE_AI_OPERATIONS = ['read', 'search', 'summarize', 'modify'] as const
export type FeatureAiOperation = (typeof FEATURE_AI_OPERATIONS)[number]
export type FeatureAiPermissionScope = 'request' | 'conversation' | 'persistent'

export interface IFeatureAiPermission extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  featureKey: LifeFlowFeatureKey
  allowedOperations: FeatureAiOperation[]
  scope: FeatureAiPermissionScope
  purpose: string
  granted: boolean
  revokedAt: Date | null
  expiresAt: Date | null
  createdAt: Date
  updatedAt: Date
}

const FeatureAiPermissionSchema = new Schema<IFeatureAiPermission>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    featureKey: { type: String, required: true, index: true },
    allowedOperations: {
      type: [String],
      enum: ['read', 'search', 'summarize', 'modify'],
      default: ['read', 'search', 'summarize'],
    },
    scope: {
      type: String,
      enum: ['request', 'conversation', 'persistent'],
      default: 'request',
    },
    purpose: { type: String, required: true, maxlength: 240, trim: true },
    granted: { type: Boolean, default: true, index: true },
    revokedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'featureaipermissions' },
)

FeatureAiPermissionSchema.index({ userId: 1, featureKey: 1, granted: 1, revokedAt: 1 })

const FeatureAiPermission: Model<IFeatureAiPermission> =
  mongoose.models.FeatureAiPermission ||
  mongoose.model<IFeatureAiPermission>('FeatureAiPermission', FeatureAiPermissionSchema)

export default FeatureAiPermission
