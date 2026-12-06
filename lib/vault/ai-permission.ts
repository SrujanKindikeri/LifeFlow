import 'server-only'
import crypto from 'node:crypto'
import { isValidObjectId } from 'mongoose'
import VaultAiPermission, {
  type IVaultAiPermission,
  type VaultAiPermissionScope,
} from '@/models/VaultAiPermission'
import VaultDocument from '@/models/VaultDocument'

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

export async function grantVaultAiPermission(params: {
  userId: string
  lifeFlowId: string
  documentIds: string[]
  scope?: VaultAiPermissionScope
  purpose?: string
}): Promise<{ permission: IVaultAiPermission; accessToken: string }> {
  const uniqueIds = Array.from(new Set(params.documentIds.map((id) => id.trim()).filter((id) => isValidObjectId(id))))
  if (uniqueIds.length === 0) {
    throw new Error('Select at least one valid Vault document to grant AI access.')
  }

  // Strictly verify ownership of EVERY selected Vault document
  const ownedDocs = await VaultDocument.find({
    _id: { $in: uniqueIds },
    userId: params.userId,
    deleted: false,
  })
    .select('_id')
    .lean()

  if (ownedDocs.length !== uniqueIds.length) {
    throw new Error('One or more selected Vault documents were not found or belong to another account.')
  }

  const scope: VaultAiPermissionScope = params.scope === 'conversation' ? 'conversation' : 'request'
  const ttlMs = scope === 'conversation' ? 2 * 60 * 60_000 : 10 * 60_000
  const rawToken = crypto.randomBytes(24).toString('hex')
  const purpose = (params.purpose || 'Analyze selected Vault document(s) in LifeFlow AI').trim().slice(0, 240)

  const permission = await VaultAiPermission.create({
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    documentIds: ownedDocs.map((d) => String(d._id)),
    scope,
    purpose,
    tokenHash: hashToken(rawToken),
    revoked: false,
    expiresAt: new Date(Date.now() + ttlMs),
    auditEvents: [
      {
        action: 'granted',
        reason: `Granted ${scope} access to ${ownedDocs.length} document(s): ${purpose}`,
        at: new Date(),
      },
    ],
  })

  return { permission, accessToken: rawToken }
}

export async function getActiveVaultAiPermissions(userId: string): Promise<IVaultAiPermission[]> {
  return VaultAiPermission.find({
    userId,
    revoked: false,
    expiresAt: { $gt: new Date() },
  })
    .sort({ createdAt: -1 })
    .lean<IVaultAiPermission[]>()
}

export async function verifyVaultAiAccess(params: {
  userId: string
  documentId: string
  accessToken?: string
}): Promise<{ allowed: boolean; permission?: IVaultAiPermission; reason?: string }> {
  if (!isValidObjectId(params.documentId)) {
    return { allowed: false, reason: 'Invalid Vault document ID.' }
  }

  const owned = await VaultDocument.findOne({
    _id: params.documentId,
    userId: params.userId,
    deleted: false,
  })
    .select('_id')
    .lean()

  if (!owned) {
    return { allowed: false, reason: 'Document not found in your Document Vault.' }
  }

  const now = new Date()
  const filter: Record<string, unknown> = {
    userId: params.userId,
    revoked: false,
    expiresAt: { $gt: now },
    documentIds: params.documentId,
  }
  if (params.accessToken) {
    filter.tokenHash = hashToken(params.accessToken)
  }

  const perm = await VaultAiPermission.findOne(filter).sort({ createdAt: -1 })
  if (!perm) {
    return {
      allowed: false,
      reason: 'Vault access denied by default. Explicit user permission is required for this document.',
    }
  }

  perm.auditEvents.push({
    action: 'accessed',
    documentId: params.documentId,
    at: now,
  })
  await perm.save()

  return { allowed: true, permission: perm }
}

export async function revokeVaultAiPermissions(params: {
  userId: string
  permissionId?: string
  documentId?: string
}): Promise<number> {
  const now = new Date()
  const filter: Record<string, unknown> = { userId: params.userId, revoked: false }
  if (params.permissionId && isValidObjectId(params.permissionId)) {
    filter._id = params.permissionId
  }
  if (params.documentId) {
    filter.documentIds = params.documentId
  }

  const res = await VaultAiPermission.updateMany(filter, {
    $set: { revoked: true, revokedAt: now },
    $push: {
      auditEvents: {
        action: 'revoked',
        documentId: params.documentId,
        reason: 'Revoked by user',
        at: now,
      },
    },
  })

  return res.modifiedCount ?? 0
}
