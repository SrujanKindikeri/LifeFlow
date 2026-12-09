import 'server-only'
import mongoose, { isValidObjectId } from 'mongoose'
import { NextResponse } from 'next/server'
import User from '@/models/User'
import FeatureAiPermission, {
  FEATURE_AI_OPERATIONS,
  type FeatureAiOperation,
  type FeatureAiPermissionScope,
} from '@/models/FeatureAiPermission'
import FeatureAccessAuditLog, { type FeatureAuditAction } from '@/models/FeatureAccessAuditLog'
import {
  ALL_FEATURE_KEYS,
  FEATURE_MAP,
  isValidFeatureKey,
  normalizeEnabledFeatures,
  type LifeFlowFeatureKey,
} from './catalog'

export function detectFeatureClientPlatform(headers?: Pick<Headers, 'get'>): 'web' | 'desktop' | 'android' {
  if (!headers) return 'web'
  const client = headers.get('x-lifeflow-client')?.trim().toLowerCase()
  if (client === 'mobile') return 'android'
  const ua = headers.get('user-agent') ?? ''
  if (ua.includes('LifeFlowDesktop')) return 'desktop'
  return 'web'
}

export async function recordFeatureAudit(params: {
  userId: string
  lifeFlowId: string
  featureKey: string
  action: FeatureAuditAction
  outcome: 'success' | 'denied'
  scope?: string | null
  purpose?: string | null
  platform?: 'web' | 'desktop' | 'android'
  reason?: string | null
}): Promise<void> {
  try {
    if (!isValidObjectId(params.userId)) return
    await FeatureAccessAuditLog.create({
      userId: new mongoose.Types.ObjectId(params.userId),
      lifeFlowId: params.lifeFlowId || 'UNKNOWN',
      featureKey: params.featureKey,
      action: params.action,
      outcome: params.outcome,
      scope: params.scope ?? null,
      purpose: params.purpose ? params.purpose.slice(0, 240) : null,
      platform: params.platform ?? 'web',
      reason: params.reason ? params.reason.slice(0, 240) : null,
    })
  } catch {
    // Non-fatal audit write
  }
}

/**
 * Returns the authenticated user's enabled features.
 * Fails closed (returns []) if the database query fails.
 */
export async function getUserEnabledFeatures(userId: string): Promise<LifeFlowFeatureKey[]> {
  try {
    if (!isValidObjectId(userId)) return []
    const user = await User.findById(userId)
      .select('enabledFeatures accountStatus')
      .lean<{ enabledFeatures?: string[]; accountStatus?: string } | null>()
    if (!user || (user.accountStatus ?? 'active') !== 'active') return []
    if (user.enabledFeatures === undefined) return [...ALL_FEATURE_KEYS]
    return normalizeEnabledFeatures(user.enabledFeatures)
  } catch {
    // Fail closed
    return []
  }
}

export async function isFeatureEnabledForUser(
  userId: string,
  featureKey: LifeFlowFeatureKey,
): Promise<boolean> {
  const enabled = await getUserEnabledFeatures(userId)
  return enabled.includes(featureKey)
}

/**
 * Backend guard for direct feature API calls. Returns a 403 NextResponse if disabled,
 * or null if the feature is enabled.
 */
export async function enforceFeatureEnabled(params: {
  userId: string
  lifeFlowId: string
  featureKey: LifeFlowFeatureKey
  headers?: Pick<Headers, 'get'>
}): Promise<NextResponse | null> {
  try {
    const enabled = await isFeatureEnabledForUser(params.userId, params.featureKey)
    if (enabled) return null

    await recordFeatureAudit({
      userId: params.userId,
      lifeFlowId: params.lifeFlowId,
      featureKey: params.featureKey,
      action: 'feature_route_blocked',
      outcome: 'denied',
      platform: detectFeatureClientPlatform(params.headers),
      reason: 'feature_disabled_in_profile',
    })

    const meta = FEATURE_MAP.get(params.featureKey)
    return NextResponse.json(
      {
        error: `${meta?.label ?? params.featureKey} is disabled in your Profile → My Features settings. Enable it there to access this feature.`,
        code: 'FEATURE_DISABLED',
        featureKey: params.featureKey,
      },
      { status: 403 },
    )
  } catch {
    return NextResponse.json(
      { error: 'Unable to verify feature availability.', code: 'AUTHORIZATION_UNAVAILABLE' },
      { status: 503 },
    )
  }
}

export async function getActiveFeatureAiPermissions(userId: string): Promise<
  Array<{
    id: string
    featureKey: LifeFlowFeatureKey
    allowedOperations: FeatureAiOperation[]
    scope: FeatureAiPermissionScope
    purpose: string
    expiresAt: string | null
    createdAt: string
  }>
> {
  try {
    if (!isValidObjectId(userId)) return []
    const now = new Date()
    const rows = await FeatureAiPermission.find({
      userId: new mongoose.Types.ObjectId(userId),
      granted: true,
      revokedAt: null,
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    })
      .sort({ createdAt: -1 })
      .lean()

    return rows
      .filter((r) => isValidFeatureKey(r.featureKey))
      .map((r) => ({
        id: String(r._id),
        featureKey: r.featureKey as LifeFlowFeatureKey,
        allowedOperations: (Array.isArray(r.allowedOperations) ? r.allowedOperations : ['read']) as FeatureAiOperation[],
        scope: r.scope as FeatureAiPermissionScope,
        purpose: r.purpose,
        expiresAt: r.expiresAt instanceof Date ? r.expiresAt.toISOString() : null,
        createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : String(r.createdAt),
      }))
  } catch {
    return []
  }
}

/**
 * Returns the set of features for which LifeFlow AI currently has BOTH:
 * 1) the feature enabled in Profile -> My Features, AND
 * 2) an active, non-revoked, non-expired AI permission grant.
 */
export async function getGrantedAiFeatureSet(userId: string): Promise<Set<LifeFlowFeatureKey>> {
  try {
    const [enabled, perms] = await Promise.all([
      getUserEnabledFeatures(userId),
      getActiveFeatureAiPermissions(userId),
    ])
    const enabledSet = new Set(enabled)
    const grantedSet = new Set<LifeFlowFeatureKey>()
    for (const p of perms) {
      if (enabledSet.has(p.featureKey)) {
        grantedSet.add(p.featureKey)
      }
    }
    return grantedSet
  } catch {
    return new Set()
  }
}

export async function checkFeatureAiAccess(params: {
  userId: string
  lifeFlowId: string
  featureKey: LifeFlowFeatureKey
  operation?: FeatureAiOperation
  purpose?: string
  platform?: 'web' | 'desktop' | 'android'
}): Promise<{ allowed: boolean; reason: 'ok' | 'feature_disabled' | 'permission_required' | 'authorization_unavailable' }> {
  try {
    if (!isValidObjectId(params.userId)) {
      return { allowed: false, reason: 'authorization_unavailable' }
    }
    const enabled = await isFeatureEnabledForUser(params.userId, params.featureKey)
    if (!enabled) {
      await recordFeatureAudit({
        userId: params.userId,
        lifeFlowId: params.lifeFlowId,
        featureKey: params.featureKey,
        action: 'ai_access_denied',
        outcome: 'denied',
        purpose: params.purpose,
        platform: params.platform,
        reason: 'feature_disabled',
      })
      return { allowed: false, reason: 'feature_disabled' }
    }

    const op: FeatureAiOperation =
      params.operation && (FEATURE_AI_OPERATIONS as readonly string[]).includes(params.operation)
        ? params.operation
        : 'read'

    const now = new Date()
    const perm = await FeatureAiPermission.findOne({
      userId: new mongoose.Types.ObjectId(params.userId),
      featureKey: params.featureKey,
      granted: true,
      revokedAt: null,
      allowedOperations: op,
      $or: [{ expiresAt: null }, { expiresAt: { $gt: now } }],
    })
      .select('_id')
      .lean()

    if (!perm) {
      await recordFeatureAudit({
        userId: params.userId,
        lifeFlowId: params.lifeFlowId,
        featureKey: params.featureKey,
        action: 'ai_access_denied',
        outcome: 'denied',
        purpose: params.purpose,
        platform: params.platform,
        reason: `missing_${op}_permission`,
      })
      return { allowed: false, reason: 'permission_required' }
    }

    await recordFeatureAudit({
      userId: params.userId,
      lifeFlowId: params.lifeFlowId,
      featureKey: params.featureKey,
      action: 'ai_access_allowed',
      outcome: 'success',
      purpose: params.purpose,
      platform: params.platform,
    })
    return { allowed: true, reason: 'ok' }
  } catch {
    return { allowed: false, reason: 'authorization_unavailable' }
  }
}

export async function grantFeatureAiPermission(params: {
  userId: string
  lifeFlowId: string
  featureKey: LifeFlowFeatureKey
  operations?: FeatureAiOperation[]
  scope?: FeatureAiPermissionScope
  purpose?: string
  platform?: 'web' | 'desktop' | 'android'
}) {
  if (!isValidObjectId(params.userId)) {
    throw new Error('Invalid user account.')
  }
  const enabled = await isFeatureEnabledForUser(params.userId, params.featureKey)
  if (!enabled) {
    const meta = FEATURE_MAP.get(params.featureKey)
    throw new Error(`Enable ${meta?.label ?? params.featureKey} in My Features before granting AI access.`)
  }

  const scope: FeatureAiPermissionScope =
    params.scope === 'persistent' || params.scope === 'conversation' ? params.scope : 'request'
  const expiresAt =
    scope === 'persistent'
      ? null
      : new Date(Date.now() + (scope === 'conversation' ? 2 * 60 * 60_000 : 10 * 60_000))

  const ops = Array.from(
    new Set(
      (params.operations && params.operations.length > 0 ? params.operations : ['read', 'search', 'summarize', 'modify']).filter(
        (o): o is FeatureAiOperation => (FEATURE_AI_OPERATIONS as readonly string[]).includes(o),
      ),
    ),
  )

  const meta = FEATURE_MAP.get(params.featureKey)
  const purpose = (params.purpose || `Allow LifeFlow AI access to ${meta?.label ?? params.featureKey}`).trim().slice(0, 240)

  const perm = await FeatureAiPermission.create({
    userId: new mongoose.Types.ObjectId(params.userId),
    lifeFlowId: params.lifeFlowId,
    featureKey: params.featureKey,
    allowedOperations: ops.length > 0 ? ops : ['read'],
    scope,
    purpose,
    granted: true,
    revokedAt: null,
    expiresAt,
  })

  await recordFeatureAudit({
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    featureKey: params.featureKey,
    action: 'ai_permission_granted',
    outcome: 'success',
    scope,
    purpose,
    platform: params.platform,
  })

  return perm
}

export async function revokeFeatureAiPermission(params: {
  userId: string
  lifeFlowId: string
  featureKey?: LifeFlowFeatureKey | 'all'
  platform?: 'web' | 'desktop' | 'android'
}) {
  if (!isValidObjectId(params.userId)) return 0
  const filter: Record<string, unknown> = {
    userId: new mongoose.Types.ObjectId(params.userId),
    revokedAt: null,
  }
  if (params.featureKey && params.featureKey !== 'all') {
    filter.featureKey = params.featureKey
  }
  const res = await FeatureAiPermission.updateMany(filter, {
    $set: { granted: false, revokedAt: new Date() },
  })
  await recordFeatureAudit({
    userId: params.userId,
    lifeFlowId: params.lifeFlowId,
    featureKey: params.featureKey ?? 'all',
    action: 'ai_permission_revoked',
    outcome: 'success',
    platform: params.platform,
  })
  return res.modifiedCount ?? 0
}
