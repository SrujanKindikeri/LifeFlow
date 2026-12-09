import { NextRequest, NextResponse } from 'next/server'
import mongoose from 'mongoose'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import User from '@/models/User'
import FeatureAccessAuditLog from '@/models/FeatureAccessAuditLog'
import {
  ALL_FEATURE_KEYS,
  LIFEFLOW_FEATURES,
  isValidFeatureKey,
  normalizeEnabledFeatures,
} from '@/lib/features/catalog'
import {
  detectFeatureClientPlatform,
  getActiveFeatureAiPermissions,
  getUserEnabledFeatures,
  recordFeatureAudit,
  revokeFeatureAiPermission,
} from '@/lib/features/server'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()

    const [enabledFeatures, aiPermissions, auditLogs] = await Promise.all([
      getUserEnabledFeatures(auth.userId),
      getActiveFeatureAiPermissions(auth.userId),
      FeatureAccessAuditLog.find({ userId: new mongoose.Types.ObjectId(auth.userId) })
        .sort({ createdAt: -1 })
        .limit(30)
        .select('featureKey action outcome scope purpose platform reason createdAt')
        .lean(),
    ])

    const enabledSet = new Set(enabledFeatures)
    const aiMap = new Map<string, (typeof aiPermissions)[number]>()
    for (const p of aiPermissions) {
      if (!aiMap.has(p.featureKey)) aiMap.set(p.featureKey, p)
    }

    return NextResponse.json({
      enabledFeatures,
      features: LIFEFLOW_FEATURES.map((f) => {
        const enabled = enabledSet.has(f.key)
        const perm = aiMap.get(f.key) ?? null
        return {
          ...f,
          enabled,
          aiAccessGranted: enabled && Boolean(perm),
          aiPermission: perm,
        }
      }),
      aiPermissions,
      auditLogs: auditLogs.map((l) => ({
        id: String(l._id),
        featureKey: l.featureKey,
        action: l.action,
        outcome: l.outcome,
        scope: l.scope ?? null,
        purpose: l.purpose ?? null,
        platform: l.platform,
        reason: l.reason ?? null,
        createdAt: l.createdAt instanceof Date ? l.createdAt.toISOString() : String(l.createdAt),
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = (await req.json().catch(() => ({}))) as {
      enabledFeatures?: unknown
      restoreAll?: unknown
      featureKey?: unknown
      enabled?: unknown
    }

    await connectDB()
    const platform = detectFeatureClientPlatform(req.headers)
    const prevEnabled = await getUserEnabledFeatures(auth.userId)
    let nextEnabled = prevEnabled

    if (body.restoreAll === true) {
      nextEnabled = [...ALL_FEATURE_KEYS]
      await User.updateOne(
        { _id: new mongoose.Types.ObjectId(auth.userId) },
        { $set: { enabledFeatures: nextEnabled } },
      )
      await recordFeatureAudit({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        featureKey: 'all',
        action: 'features_restored',
        outcome: 'success',
        platform,
      })
    } else if (isValidFeatureKey(body.featureKey) && typeof body.enabled === 'boolean') {
      const set = new Set(prevEnabled)
      if (body.enabled) {
        set.add(body.featureKey)
      } else {
        set.delete(body.featureKey)
        // Disabling a feature immediately revokes any active AI permissions for it
        await revokeFeatureAiPermission({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          featureKey: body.featureKey,
          platform,
        })
      }
      nextEnabled = Array.from(set)
      await User.updateOne(
        { _id: new mongoose.Types.ObjectId(auth.userId) },
        { $set: { enabledFeatures: nextEnabled } },
      )
      await recordFeatureAudit({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        featureKey: body.featureKey,
        action: body.enabled ? 'feature_enabled' : 'feature_disabled',
        outcome: 'success',
        platform,
      })
    } else if (Array.isArray(body.enabledFeatures)) {
      nextEnabled = normalizeEnabledFeatures(body.enabledFeatures)
      const nextSet = new Set(nextEnabled)
      for (const prevKey of prevEnabled) {
        if (!nextSet.has(prevKey)) {
          await revokeFeatureAiPermission({
            userId: auth.userId,
            lifeFlowId: auth.lifeFlowId,
            featureKey: prevKey,
            platform,
          })
          await recordFeatureAudit({
            userId: auth.userId,
            lifeFlowId: auth.lifeFlowId,
            featureKey: prevKey,
            action: 'feature_disabled',
            outcome: 'success',
            platform,
          })
        }
      }
      const prevSet = new Set(prevEnabled)
      for (const nextKey of nextEnabled) {
        if (!prevSet.has(nextKey)) {
          await recordFeatureAudit({
            userId: auth.userId,
            lifeFlowId: auth.lifeFlowId,
            featureKey: nextKey,
            action: 'feature_enabled',
            outcome: 'success',
            platform,
          })
        }
      }
      await User.updateOne(
        { _id: new mongoose.Types.ObjectId(auth.userId) },
        { $set: { enabledFeatures: nextEnabled } },
      )
    } else {
      return NextResponse.json({ error: 'Invalid feature update payload.' }, { status: 400 })
    }

    return NextResponse.json({ enabledFeatures: nextEnabled })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
