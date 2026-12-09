import mongoose, { Document, Model, Schema } from 'mongoose'

export type VaultAiPermissionScope = 'request' | 'conversation'
export type VaultAiOperation = 'open' | 'view' | 'read' | 'search' | 'summarize' | 'extract' | 'analyze'

export const VAULT_AI_OPERATIONS: VaultAiOperation[] = [
  'open',
  'view',
  'read',
  'search',
  'summarize',
  'extract',
  'analyze',
]

export interface IVaultAiAuditEvent {
  action: 'granted' | 'accessed' | 'revoked' | 'denied'
  documentId?: string
  operation?: VaultAiOperation
  reason?: string
  at: Date
}

export interface IVaultAiPermission extends Document {
  _id: mongoose.Types.ObjectId
  userId: mongoose.Types.ObjectId
  lifeFlowId: string
  documentIds: string[]
  allowedOperations: VaultAiOperation[]
  scope: VaultAiPermissionScope
  purpose: string
  tokenHash: string
  revoked: boolean
  revokedAt?: Date | null
  expiresAt: Date
  auditEvents: IVaultAiAuditEvent[]
  createdAt: Date
  updatedAt: Date
}

const VaultAiPermissionSchema = new Schema<IVaultAiPermission>(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    lifeFlowId: { type: String, required: true, index: true },
    documentIds: { type: [String], required: true, default: [] },
    allowedOperations: {
      type: [String],
      enum: VAULT_AI_OPERATIONS,
      required: true,
      default: ['read'],
    },
    scope: { type: String, enum: ['request', 'conversation'], default: 'request' },
    purpose: { type: String, required: true, trim: true, maxlength: 240 },
    tokenHash: { type: String, required: true, index: true },
    revoked: { type: Boolean, default: false, index: true },
    revokedAt: { type: Date, default: null },
    expiresAt: { type: Date, required: true, index: true },
    auditEvents: {
      type: [
        new Schema(
          {
            action: { type: String, enum: ['granted', 'accessed', 'revoked', 'denied'], required: true },
            documentId: { type: String },
            operation: { type: String, enum: VAULT_AI_OPERATIONS },
            reason: { type: String, maxlength: 300 },
            at: { type: Date, default: Date.now },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
)

VaultAiPermissionSchema.index({ userId: 1, revoked: 1, expiresAt: 1 })

const VaultAiPermission: Model<IVaultAiPermission> =
  mongoose.models.VaultAiPermission ||
  mongoose.model<IVaultAiPermission>('VaultAiPermission', VaultAiPermissionSchema)

export default VaultAiPermission
