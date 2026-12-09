import 'server-only'
import crypto from 'node:crypto'
import mongoose, { isValidObjectId } from 'mongoose'
import VaultAccessLog from '@/models/VaultAccessLog'
import VaultAiPermission, {
  VAULT_AI_OPERATIONS,
  type IVaultAiPermission,
  type VaultAiOperation,
  type VaultAiPermissionScope,
} from '@/models/VaultAiPermission'
import VaultDocument from '@/models/VaultDocument'

const VALID_OPS = new Set<string>(VAULT_AI_OPERATIONS)

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex')
}

export function normalizeVaultAiOperation(op?: unknown): VaultAiOperation {
  if (typeof op === 'string') {
    const clean = op.trim().toLowerCase()
    if (VALID_OPS.has(clean)) return clean as VaultAiOperation
  }
  return 'read'
}

function normalizeOperations(ops?: unknown[]): VaultAiOperation[] {
  if (!Array.isArray(ops) || ops.length === 0) return ['read']
  const clean = Array.from(
    new Set(
      ops
        .map((o) => (typeof o === 'string' ? o.trim().toLowerCase() : ''))
        .filter((o): o is VaultAiOperation => VALID_OPS.has(o)),
    ),
  )
  return clean.length > 0 ? clean : ['read']
}

async function logVaultAiAudit(params: {
  userId: string
  lifeFlowId: string
  documentId?: string | null
  action: 'ai_permission_granted' | 'ai_permission_denied' | 'ai_permission_revoked' | 'ai_document_accessed'
  outcome: 'success' | 'denied'
  reason?: string
}): Promise<void> {
  try {
    await VaultAccessLog.create({
      userId: new mongoose.Types.ObjectId(params.userId),
      lifeFlowId: params.lifeFlowId || 'UNKNOWN',
      documentId: params.documentId && isValidObjectId(params.documentId)
        ? new mongoose.Types.ObjectId(params.documentId)
        : null,
      folderId: null,
      action: params.action,
      outcome: params.outcome,
      platform: 'web',
      reason: params.reason ? params.reason.slice(0, 240) : null,
      sizeBytes: null,
    })
  } catch {
    // Non-fatal audit write
  }
}

export async function grantVaultAiPermission(params: {
  userId: string
  lifeFlowId: string
  documentIds: string[]
  operations?: VaultAiOperation[]
  scope?: VaultAiPermissionScope
  purpose?: string
}): Promise<{ permission: IVaultAiPermission; accessToken: string }> {
  const uniqueIds = Array.from(
    new Set(params.documentIds.map((id) => id.trim()).filter((id) => isValidObjectId(id))),
  )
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

  const allowedOperations = normalizeOperations(params.operations)
  const scope: VaultAiPermissionScope = params.scope === 'conversation' ? 'conversation' : 'request'
  const ttlMs = scope === 'conversation' ? 2 * 60 * 60_000 : 10 * 60_000
  const rawToken = crypto.randomBytes(24).toString('hex')
  const purpose = (params.purpose || 'Analyze selected Vault document(s) in LifeFlow AI').trim().slice(0, 240)

  const permission = await VaultAiPermission.create({
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    documentIds: ownedDocs.map((d) => String(d._id)),
    allowedOperations,
    scope,
    purpose,
    tokenHash: hashToken(rawToken),
    revoked: false,
    expiresAt: new Date(Date.now() + ttlMs),
    auditEvents: [
      {
        action: 'granted',
        operation: allowedOperations[0],
        reason: `Granted ${scope} [${allowedOperations.join(', ')}] access to ${ownedDocs.length} document(s): ${purpose}`,
        at: new Date(),
      },
    ],
  })

  await logVaultAiAudit({
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    documentId: String(ownedDocs[0]._id),
    action: 'ai_permission_granted',
    outcome: 'success',
    reason: `${scope} [${allowedOperations.join(',')}] (${ownedDocs.length} doc): ${purpose}`,
  })

  return { permission, accessToken: rawToken }
}

export async function recordVaultAiDenial(params: {
  userId: string
  lifeFlowId: string
  documentIds?: string[]
  operation?: VaultAiOperation
  purpose?: string
  reason?: string
}): Promise<void> {
  const op = normalizeVaultAiOperation(params.operation)
  const firstDoc = params.documentIds?.find((id) => isValidObjectId(id)) ?? null
  await logVaultAiAudit({
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    documentId: firstDoc,
    action: 'ai_permission_denied',
    outcome: 'denied',
    reason: params.reason || `User denied ${op}: ${params.purpose || 'Vault AI request'}`,
  })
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
  operation?: VaultAiOperation
  accessToken?: string
}): Promise<{
  allowed: boolean
  permission?: IVaultAiPermission
  reason?: string
  insufficientOperation?: boolean
}> {
  if (!isValidObjectId(params.documentId)) {
    return { allowed: false, reason: 'Invalid Vault document ID.' }
  }

  const owned = await VaultDocument.findOne({
    _id: params.documentId,
    userId: params.userId,
    deleted: false,
  })
    .select('_id lifeFlowId')
    .lean<{ _id: mongoose.Types.ObjectId; lifeFlowId: string } | null>()

  if (!owned) {
    return { allowed: false, reason: 'Document not found in your Document Vault.' }
  }

  const op = normalizeVaultAiOperation(params.operation)
  const now = new Date()
  const baseFilter: Record<string, unknown> = {
    userId: params.userId,
    revoked: false,
    expiresAt: { $gt: now },
    documentIds: params.documentId,
  }
  if (params.accessToken) {
    baseFilter.tokenHash = hashToken(params.accessToken)
  }

  // First check if a permission matches both document AND requested operation
  const perm = await VaultAiPermission.findOne({
    ...baseFilter,
    allowedOperations: op,
  }).sort({ createdAt: -1 })

  if (!perm) {
    // Check if user granted a different operation on this document
    const otherOpPerm = await VaultAiPermission.findOne(baseFilter).sort({ createdAt: -1 })
    if (otherOpPerm) {
      otherOpPerm.auditEvents.push({
        action: 'denied',
        documentId: params.documentId,
        operation: op,
        reason: `Requested "${op}" not in approved operations [${otherOpPerm.allowedOperations.join(', ')}]`,
        at: now,
      })
      await otherOpPerm.save()
      await logVaultAiAudit({
        userId: params.userId,
        lifeFlowId: owned.lifeFlowId,
        documentId: params.documentId,
        action: 'ai_permission_denied',
        outcome: 'denied',
        reason: `Operation "${op}" not permitted (approved: ${otherOpPerm.allowedOperations.join(',')})`,
      })
      return {
        allowed: false,
        insufficientOperation: true,
        reason: `Permission for this document only allows [${otherOpPerm.allowedOperations.join(', ')}], not "${op}". Explicit approval is required.`,
      }
    }

    await logVaultAiAudit({
      userId: params.userId,
      lifeFlowId: owned.lifeFlowId,
      documentId: params.documentId,
      action: 'ai_permission_denied',
      outcome: 'denied',
      reason: `No active permission for operation "${op}"`,
    })
    return {
      allowed: false,
      reason: 'Vault access denied by default. Explicit user permission is required for this document.',
    }
  }

  perm.auditEvents.push({
    action: 'accessed',
    documentId: params.documentId,
    operation: op,
    at: now,
  })
  await perm.save()

  await logVaultAiAudit({
    userId: params.userId,
    lifeFlowId: owned.lifeFlowId,
    documentId: params.documentId,
    action: 'ai_document_accessed',
    outcome: 'success',
    reason: `AI ${op} on permitted document`,
  })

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

  if ((res.modifiedCount ?? 0) > 0) {
    await logVaultAiAudit({
      userId: params.userId,
      lifeFlowId: 'REVOCATION',
      documentId: params.documentId ?? null,
      action: 'ai_permission_revoked',
      outcome: 'success',
      reason: `Revoked ${res.modifiedCount} Vault AI permission(s)`,
    })
  }

  return res.modifiedCount ?? 0
}
