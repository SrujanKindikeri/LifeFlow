import mongoose, { Document, Model, Schema } from 'mongoose'

export type VaultAuditAction =
  | 'upload'
  | 'upload_rejected'
  | 'preview'
  | 'download'
  | 'unlock_success'
  | 'unlock_failed'
  | 'pin_set'
  | 'pin_changed'
  | 'pin_removed'
  | 'rename'
  | 'move'
  | 'favorite'
  | 'delete'
  | 'restore'
  | 'permanent_delete'
  | 'folder_created'
  | 'folder_updated'
  | 'folder_deleted'
  | 'settings_updated'
  | 'ai_permission_granted'
  | 'ai_permission_denied'
  | 'ai_permission_revoked'
  | 'ai_document_accessed'

export interface IVaultAccessLog extends Document {
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  documentId: mongoose.Types.ObjectId | null
  folderId: mongoose.Types.ObjectId | null
  action: VaultAuditAction
  outcome: 'success' | 'failure' | 'denied'
  platform: 'web' | 'desktop' | 'android'
  reason: string | null
  sizeBytes: number | null
  createdAt: Date
}

const VaultAccessLogSchema = new Schema<IVaultAccessLog>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true },
    documentId: { type: Schema.Types.ObjectId, ref: 'VaultDocument', default: null },
    folderId: { type: Schema.Types.ObjectId, ref: 'VaultFolder', default: null },
    action: {
      type: String,
      enum: [
        'upload',
        'upload_rejected',
        'preview',
        'download',
        'unlock_success',
        'unlock_failed',
        'pin_set',
        'pin_changed',
        'pin_removed',
        'rename',
        'move',
        'favorite',
        'delete',
        'restore',
        'permanent_delete',
        'folder_created',
        'folder_updated',
        'folder_deleted',
        'settings_updated',
        'ai_permission_granted',
        'ai_permission_denied',
        'ai_permission_revoked',
        'ai_document_accessed',
      ],
      required: true,
      index: true,
    },
    outcome: { type: String, enum: ['success', 'failure', 'denied'], required: true, index: true },
    platform: { type: String, enum: ['web', 'desktop', 'android'], default: 'web' },
    reason: { type: String, default: null, maxlength: 200 },
    sizeBytes: { type: Number, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'vaultaccesslogs' },
)

VaultAccessLogSchema.index({ userId: 1, createdAt: -1 })
VaultAccessLogSchema.index({ outcome: 1, action: 1, createdAt: -1 })

const VaultAccessLog: Model<IVaultAccessLog> =
  mongoose.models.VaultAccessLog ||
  mongoose.model<IVaultAccessLog>('VaultAccessLog', VaultAccessLogSchema)

export default VaultAccessLog
