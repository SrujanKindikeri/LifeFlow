import mongoose from 'mongoose'
import VaultAccessLog, { type VaultAuditAction } from '@/models/VaultAccessLog'
import VaultDocument from '@/models/VaultDocument'
import VaultFolder from '@/models/VaultFolder'
import VaultSetting from '@/models/VaultSetting'
import { resolveVaultStorageBackend } from './storage'
import { getVaultMaxFileBytes, getVaultUserQuotaBytes } from './validation'

export function detectVaultPlatform(reqHeaders: Pick<Headers, 'get'>): 'web' | 'desktop' | 'android' {
  const client = reqHeaders.get('x-lifeflow-client')?.trim().toLowerCase()
  if (client === 'mobile') return 'android'
  const ua = reqHeaders.get('user-agent') ?? ''
  if (ua.includes('LifeFlowDesktop')) return 'desktop'
  return 'web'
}

export async function recordVaultAccess(params: {
  userId: string
  lifeFlowId: string
  documentId?: string | null
  folderId?: string | null
  action: VaultAuditAction
  outcome: 'success' | 'failure' | 'denied'
  platform: 'web' | 'desktop' | 'android'
  reason?: string | null
  sizeBytes?: number | null
}): Promise<void> {
  try {
    await VaultAccessLog.create({
      userId: new mongoose.Types.ObjectId(params.userId),
      lifeFlowId: params.lifeFlowId,
      documentId:
        params.documentId && mongoose.Types.ObjectId.isValid(params.documentId)
          ? new mongoose.Types.ObjectId(params.documentId)
          : null,
      folderId:
        params.folderId && mongoose.Types.ObjectId.isValid(params.folderId)
          ? new mongoose.Types.ObjectId(params.folderId)
          : null,
      action: params.action,
      outcome: params.outcome,
      platform: params.platform,
      reason: params.reason ?? null,
      sizeBytes: params.sizeBytes ?? null,
    })
  } catch {
    // Non-fatal logging
  }
}

export async function getUserVaultSettings(userId: string, lifeFlowId: string): Promise<{
  autoLockMinutes: number
}> {
  const doc = await VaultSetting.findOne({ userId: new mongoose.Types.ObjectId(userId) })
    .select('autoLockMinutes')
    .lean<{ autoLockMinutes?: number } | null>()
  if (!doc) {
    await VaultSetting.findOneAndUpdate(
      { userId: new mongoose.Types.ObjectId(userId) },
      { $setOnInsert: { lifeFlowId, autoLockMinutes: 5 } },
      { upsert: true },
    ).catch(() => undefined)
    return { autoLockMinutes: 5 }
  }
  return { autoLockMinutes: doc.autoLockMinutes ?? 5 }
}

export async function getUserVaultUsage(userId: string, lifeFlowId: string) {
  const uid = new mongoose.Types.ObjectId(userId)
  const [agg, folderCount, protectedFolderCount, deletedCount, settings] = await Promise.all([
    VaultDocument.aggregate<{
      documentCount: number
      usedBytes: number
      encryptedUsedBytes: number
      protectedCount: number
    }>([
      { $match: { userId: uid, deleted: false } },
      {
        $group: {
          _id: null,
          documentCount: { $sum: 1 },
          usedBytes: { $sum: '$sizeBytes' },
          encryptedUsedBytes: { $sum: '$encryptedSizeBytes' },
          protectedCount: { $sum: { $cond: ['$pinProtected', 1, 0] } },
        },
      },
    ]),
    VaultFolder.countDocuments({ userId: uid, deleted: false }),
    VaultFolder.countDocuments({ userId: uid, deleted: false, pinProtected: true }),
    VaultDocument.countDocuments({ userId: uid, deleted: true }),
    getUserVaultSettings(userId, lifeFlowId),
  ])

  const stats = agg[0] ?? {
    documentCount: 0,
    usedBytes: 0,
    encryptedUsedBytes: 0,
    protectedCount: 0,
  }
  const quotaBytes = getVaultUserQuotaBytes()
  const maxFileBytes = getVaultMaxFileBytes()

  return {
    documentCount: stats.documentCount,
    folderCount,
    protectedCount: stats.protectedCount,
    protectedFolderCount,
    deletedCount,
    usedBytes: stats.usedBytes,
    encryptedUsedBytes: stats.encryptedUsedBytes,
    quotaBytes,
    maxFileBytes,
    utilizationPct: quotaBytes > 0 ? Math.min(100, Math.round((stats.usedBytes / quotaBytes) * 100)) : 0,
    autoLockMinutes: settings.autoLockMinutes,
    storageProvider: resolveVaultStorageBackend(),
  }
}

export function serializeVaultDocument(
  doc: {
    _id: unknown
    folderId?: unknown
    title: string
    originalFilename: string
    extension: string
    mimeType: string
    sizeBytes: number
    checksumSha256: string
    tags?: string[]
    description?: string
    textPreview?: string | null
    pinProtected: boolean
    pinVersion: number
    isFavorite?: boolean
    deleted?: boolean
    deletedAt?: Date | string | null
    createdAt: Date | string
    updatedAt: Date | string
  },
  folderPinProtected = false,
) {
  const locked = Boolean(doc.pinProtected || folderPinProtected)
  return {
    id: String(doc._id),
    folderId: doc.folderId ? String(doc.folderId) : null,
    title: doc.title,
    originalFilename: doc.originalFilename,
    extension: doc.extension,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    checksumSha256: doc.checksumSha256,
    tags: Array.isArray(doc.tags) ? doc.tags : [],
    description: doc.description ?? '',
    // Never expose textPreview while a document or its parent folder is PIN-protected
    textPreview: locked ? null : (doc.textPreview ?? null),
    pinProtected: Boolean(doc.pinProtected),
    folderPinProtected,
    pinVersion: doc.pinVersion ?? 0,
    isFavorite: Boolean(doc.isFavorite),
    deleted: Boolean(doc.deleted),
    deletedAt: doc.deletedAt
      ? doc.deletedAt instanceof Date
        ? doc.deletedAt.toISOString()
        : String(doc.deletedAt)
      : null,
    createdAt: doc.createdAt instanceof Date ? doc.createdAt.toISOString() : String(doc.createdAt),
    updatedAt: doc.updatedAt instanceof Date ? doc.updatedAt.toISOString() : String(doc.updatedAt),
  }
}
