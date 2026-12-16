import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { connectDB } from '@/lib/db'
import { handleAdminAuthError, requireAdmin, writeAuditLog } from '@/lib/admin-auth'
import { resolveVaultStorageBackend } from '@/lib/vault/storage'
import { getVaultUserQuotaBytes } from '@/lib/vault/validation'
import ActivityHeartbeat, { HEARTBEAT_ACTIVE_MINUTES } from '@/models/ActivityHeartbeat'
import Announcement from '@/models/Announcement'
import AppSetting from '@/models/AppSetting'
import { isDesktopIntelligenceEnabled, isDynamicIslandEnabled } from '@/lib/settings'
import AuditLog from '@/models/AuditLog'
import ModuleEvent from '@/models/ModuleEvent'
import NotificationLog from '@/models/NotificationLog'
import SecurityEvent from '@/models/SecurityEvent'
import TransactionProof from '@/models/TransactionProof'
import User from '@/models/User'
import UserSession from '@/models/UserSession'
import VaultAccessLog from '@/models/VaultAccessLog'
import VaultDocument from '@/models/VaultDocument'
import AcademicProfile from '@/models/AcademicProfile'
import PlacementOpportunity from '@/models/PlacementOpportunity'

export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    await connectDB()

    const now = new Date()
    const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000)
    const sinceActive = new Date(now.getTime() - HEARTBEAT_ACTIVE_MINUTES * 60 * 1000)
    const since15m = new Date(now.getTime() - 15 * 60 * 1000)

    const [
      totalUsers,
      activeUsers,
      suspendedUsers,
      deletedUsers,
      newUsers24h,
      activeHeartbeatUsers,
      activeSessionsCount,
      platformAgg,
      moduleEvents24h,
      recentErrors,
      failedLogins24h,
      suspiciousIps,
      recentSecurityEvents,
      revokedSessions24h,
      vaultGlobalAgg,
      vaultPerUserAgg,
      proofGlobalAgg,
      uploadFailures24h,
      notifQueued,
      notifFailed24h,
      maintenanceSetting,
      lastBackupSetting,
      announcements,
      recentAuditLogs,
      desktopIntelligenceEnabled,
      dynamicIslandEnabled,
    ] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ $or: [{ accountStatus: 'active' }, { accountStatus: { $exists: false } }] }),
      User.countDocuments({ accountStatus: 'suspended' }),
      User.countDocuments({ accountStatus: 'deleted' }),
      User.countDocuments({ createdAt: { $gte: since24h } }),
      ActivityHeartbeat.distinct('userId', { lastSeenAt: { $gte: sinceActive } }),
      UserSession.countDocuments({ status: { $in: ['active', 'idle'] } }),
      ActivityHeartbeat.aggregate<{
        _id: string
        activeSessions: number
        recentSessions24h: number
        versions: string[]
      }>([
        { $match: { lastSeenAt: { $gte: since24h } } },
        {
          $group: {
            _id: { $ifNull: ['$platform', 'web'] },
            activeSessions: {
              $sum: { $cond: [{ $gte: ['$lastSeenAt', since15m] }, 1, 0] },
            },
            recentSessions24h: { $sum: 1 },
            versions: { $addToSet: '$appVersion' },
          },
        },
      ]),
      ModuleEvent.aggregate<{ _id: string; count: number }>([
        { $match: { createdAt: { $gte: since24h } } },
        { $group: { _id: '$outcome', count: { $sum: 1 } } },
      ]),
      ModuleEvent.find({
        outcome: 'failure',
      })
        .sort({ createdAt: -1 })
        .limit(15)
        .select('module operation outcome httpStatus errorCategory errorMessage createdAt')
        .lean(),
      SecurityEvent.countDocuments({
        eventType: 'login_failure',
        createdAt: { $gte: since24h },
      }),
      SecurityEvent.aggregate<{ _id: string; count: number }>([
        {
          $match: {
            outcome: 'failure',
            createdAt: { $gte: since24h },
            ip: { $ne: null },
          },
        },
        { $group: { _id: '$ip', count: { $sum: 1 } } },
        { $match: { count: { $gte: 3 } } },
        { $sort: { count: -1 } },
        { $limit: 10 },
      ]),
      SecurityEvent.find()
        .sort({ createdAt: -1 })
        .limit(20)
        .select('publicId eventType outcome ip deviceCategory browser createdAt')
        .lean(),
      UserSession.countDocuments({
        status: 'revoked',
        revokedAt: { $gte: since24h },
      }),
      VaultDocument.aggregate<{
        documentCount: number
        totalPlainBytes: number
        totalEncryptedBytes: number
        pinProtectedCount: number
      }>([
        { $match: { deleted: false } },
        {
          $group: {
            _id: null,
            documentCount: { $sum: 1 },
            totalPlainBytes: { $sum: '$sizeBytes' },
            totalEncryptedBytes: { $sum: '$encryptedSizeBytes' },
            pinProtectedCount: { $sum: { $cond: ['$pinProtected', 1, 0] } },
          },
        },
      ]),
      VaultDocument.aggregate<{
        _id: mongoose.Types.ObjectId
        publicId: string
        documentCount: number
        usedBytes: number
      }>([
        { $match: { deleted: false } },
        {
          $group: {
            _id: '$userId',
            publicId: { $first: '$lifeFlowId' },
            documentCount: { $sum: 1 },
            usedBytes: { $sum: '$sizeBytes' },
          },
        },
        { $sort: { usedBytes: -1 } },
        { $limit: 20 },
      ]),
      TransactionProof.aggregate<{ count: number; totalBytes: number }>([
        { $group: { _id: null, count: { $sum: 1 }, totalBytes: { $sum: '$sizeBytes' } } },
      ]),
      VaultAccessLog.countDocuments({
        action: 'upload_rejected',
        createdAt: { $gte: since24h },
      }),
      NotificationLog.countDocuments({ status: 'pending' }),
      NotificationLog.countDocuments({ status: 'failed', createdAt: { $gte: since24h } }),
      AppSetting.findOne({ key: 'maintenance_mode' }).select('value updatedAt').lean<{ value?: unknown; updatedAt?: Date } | null>(),
      AppSetting.findOne({ key: 'last_backup_verified_at' }).select('value updatedAt').lean<{ value?: unknown; updatedAt?: Date } | null>(),
      Announcement.find().sort({ createdAt: -1 }).limit(8).lean(),
      AuditLog.find().sort({ createdAt: -1 }).limit(30).lean(),
      isDesktopIntelligenceEnabled(),
      isDynamicIslandEnabled(),
    ])

    const schedulerLocks = await mongoose.connection.db
      ?.collection('schedulerlocks')
      .find({})
      .limit(10)
      .toArray()
      .catch(() => [])

    const dbCollections = await mongoose.connection.db
      ?.listCollections()
      .toArray()
      .catch(() => [])

    const platformMap = new Map<string, { activeSessions: number; recentSessions24h: number; versions: string[] }>()
    for (const p of platformAgg) {
      platformMap.set(p._id, {
        activeSessions: p.activeSessions,
        recentSessions24h: p.recentSessions24h,
        versions: (p.versions ?? []).filter((v): v is string => typeof v === 'string' && v.trim().length > 0),
      })
    }

    const totalEvents24h = moduleEvents24h.reduce((acc, r) => acc + r.count, 0)
    const failedEvents24h = moduleEvents24h
      .filter((r) => r._id === 'failure')
      .reduce((acc, r) => acc + r.count, 0)

    const vaultStats = vaultGlobalAgg[0] ?? {
      documentCount: 0,
      totalPlainBytes: 0,
      totalEncryptedBytes: 0,
      pinProtectedCount: 0,
    }
    const proofStats = proofGlobalAgg[0] ?? { count: 0, totalBytes: 0 }
    const userQuota = getVaultUserQuotaBytes()
    const totalVaultAndProofBytes = vaultStats.totalEncryptedBytes + proofStats.totalBytes
    const warnGlobalBytes = Number(process.env.VAULT_GLOBAL_WARN_BYTES) || 2 * 1024 * 1024 * 1024

    if (req.nextUrl.searchParams.get('audit') !== '0') {
      await writeAuditLog({
        actor: admin,
        action: 'command_center_viewed',
        result: 'success',
      })
    }

    return NextResponse.json({
      generatedAt: now.toISOString(),
      overview: {
        users: {
          total: totalUsers,
          active: activeUsers,
          suspended: suspendedUsers,
          deleted: deletedUsers,
          newLast24h: newUsers24h,
          activeNow: activeHeartbeatUsers.length,
          activeSessions: activeSessionsCount,
        },
        health: {
          dbConnected: mongoose.connection.readyState === 1,
          maintenanceMode: maintenanceSetting?.value === true,
          apiEvents24h: totalEvents24h,
          apiFailures24h: failedEvents24h,
          storageBackend: resolveVaultStorageBackend(),
          storageHealthy: true,
        },
        backgroundJobs: {
          pendingNotifications: notifQueued,
          failedNotifications24h: notifFailed24h,
          schedulerLocks: (schedulerLocks ?? []).map((l) => ({
            key: String((l as { _id?: unknown })._id ?? (l as { key?: unknown }).key ?? 'lock'),
            lockedUntil: (l as { lockedUntil?: unknown }).lockedUntil ?? null,
          })),
        },
        systemErrors: recentErrors,
      },
      monitoring: {
        platforms: (['web', 'desktop', 'android'] as const).map((plat) => {
          const item = platformMap.get(plat)
          return {
            platform: plat,
            activeSessions15m: item?.activeSessions ?? 0,
            sessions24h: item?.recentSessions24h ?? 0,
            versions: item?.versions ?? [],
            telemetryAvailable: Boolean(item && item.recentSessions24h > 0),
          }
        }),
      },
      security: {
        failedLogins24h,
        revokedSessions24h,
        suspiciousIps: suspiciousIps.map((s) => ({ ip: s._id, failures24h: s.count })),
        recentEvents: recentSecurityEvents,
      },
      storage: {
        backend: resolveVaultStorageBackend(),
        totalCombinedBytes: totalVaultAndProofBytes,
        vault: {
          documentCount: vaultStats.documentCount,
          plainBytes: vaultStats.totalPlainBytes,
          encryptedBytes: vaultStats.totalEncryptedBytes,
          pinProtectedCount: vaultStats.pinProtectedCount,
        },
        proofs: {
          count: proofStats.count,
          bytes: proofStats.totalBytes,
        },
        uploadFailures24h,
        capacityWarning:
          totalVaultAndProofBytes >= warnGlobalBytes ||
          vaultPerUserAgg.some((u) => u.usedBytes >= userQuota * 0.85),
        userQuotaBytes: userQuota,
        // Strictly aggregated counts & byte totals only — zero document names or contents exposed
        perUserUsage: vaultPerUserAgg.map((u) => ({
          userId: String(u._id),
          publicId: u.publicId,
          documentCount: u.documentCount,
          usedBytes: u.usedBytes,
          quotaPct: userQuota > 0 ? Math.min(100, Math.round((u.usedBytes / userQuota) * 100)) : 0,
        })),
      },
      operations: {
        maintenanceMode: maintenanceSetting?.value === true,
        desktopIntelligenceEnabled,
        dynamicIslandEnabled,
        lastBackupVerifiedAt: lastBackupSetting?.value ?? null,
        collectionCount: dbCollections?.length ?? 0,
        announcements: announcements.map((a) => ({
          id: String(a._id),
          title: a.title,
          type: a.type,
          status: a.status,
          createdAt: a.createdAt,
        })),
      },
      auditLogs: recentAuditLogs,
      academicVerification: {
        pendingCount: await AcademicProfile.countDocuments({ verificationStatus: 'pending' }),
        underReviewCount: await AcademicProfile.countDocuments({ verificationStatus: 'under_review' }),
        changesRequestedCount: await AcademicProfile.countDocuments({ verificationStatus: 'changes_requested' }),
        verifiedCount: await AcademicProfile.countDocuments({ verificationStatus: 'verified' }),
      },
      placement: {
        activeListings: await PlacementOpportunity.countDocuments({ status: 'published' }),
        expiredListings: await PlacementOpportunity.countDocuments({ status: { $in: ['closed', 'archived'] } }),
        notificationsSent: await NotificationLog.countDocuments({
          type: { $in: ['PLACEMENT_NEW_OPPORTUNITY', 'PLACEMENT_FOLLOWUP'] },
          status: 'sent_to_smtp',
        }),
        notificationsFailed: await NotificationLog.countDocuments({
          type: { $in: ['PLACEMENT_NEW_OPPORTUNITY', 'PLACEMENT_FOLLOWUP'] },
          status: { $in: ['failed', 'dead_letter'] },
        }),
      },
    })
  } catch (err) {
    return handleAdminAuthError(err)
  }
}
