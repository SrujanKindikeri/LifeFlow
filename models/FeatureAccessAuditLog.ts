import mongoose, { Document, Model, Schema } from 'mongoose'

export type FeatureAuditAction =
  | 'feature_enabled'
  | 'feature_disabled'
  | 'features_restored'
  | 'feature_route_blocked'
  | 'ai_permission_granted'
  | 'ai_permission_revoked'
  | 'ai_access_allowed'
  | 'ai_access_denied'

export interface IFeatureAccessAuditLog extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  featureKey: string
  action: FeatureAuditAction
  outcome: 'success' | 'denied'
  scope?: string | null
  purpose?: string | null
  platform: 'web' | 'desktop' | 'android'
  reason?: string | null
  createdAt: Date
}

const FeatureAccessAuditLogSchema = new Schema<IFeatureAccessAuditLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true },
    featureKey: { type: String, required: true, index: true },
    action: {
      type: String,
      enum: [
        'feature_enabled',
        'feature_disabled',
        'features_restored',
        'feature_route_blocked',
        'ai_permission_granted',
        'ai_permission_revoked',
        'ai_access_allowed',
        'ai_access_denied',
      ],
      required: true,
      index: true,
    },
    outcome: { type: String, enum: ['success', 'denied'], required: true, index: true },
    scope: { type: String, default: null, maxlength: 40 },
    purpose: { type: String, default: null, maxlength: 240 },
    platform: { type: String, enum: ['web', 'desktop', 'android'], default: 'web' },
    reason: { type: String, default: null, maxlength: 240 },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'featureaccessauditlogs' },
)

FeatureAccessAuditLogSchema.index({ userId: 1, createdAt: -1 })

const FeatureAccessAuditLog: Model<IFeatureAccessAuditLog> =
  mongoose.models.FeatureAccessAuditLog ||
  mongoose.model<IFeatureAccessAuditLog>('FeatureAccessAuditLog', FeatureAccessAuditLogSchema)

export default FeatureAccessAuditLog
