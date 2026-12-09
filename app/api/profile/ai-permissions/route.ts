import { NextRequest, NextResponse } from 'next/server'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import { connectDB } from '@/lib/db'
import { isValidFeatureKey } from '@/lib/features/catalog'
import type { FeatureAiOperation, FeatureAiPermissionScope } from '@/models/FeatureAiPermission'
import {
  detectFeatureClientPlatform,
  getActiveFeatureAiPermissions,
  grantFeatureAiPermission,
  revokeFeatureAiPermission,
} from '@/lib/features/server'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    await connectDB()
    const aiPermissions = await getActiveFeatureAiPermissions(auth.userId)
    return NextResponse.json({ aiPermissions })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const auth = await requireAuth()
    const body = (await req.json().catch(() => ({}))) as {
      action?: 'grant' | 'revoke'
      featureKey?: string
      operations?: FeatureAiOperation[]
      scope?: FeatureAiPermissionScope
      purpose?: string
    }

    await connectDB()
    const platform = detectFeatureClientPlatform(req.headers)

    if (body.action === 'revoke') {
      if (body.featureKey !== 'all' && !isValidFeatureKey(body.featureKey)) {
        return NextResponse.json({ error: 'Invalid featureKey.' }, { status: 400 })
      }
      const revokedCount = await revokeFeatureAiPermission({
        userId: auth.userId,
        lifeFlowId: auth.lifeFlowId,
        featureKey: body.featureKey === 'all' ? 'all' : body.featureKey,
        platform,
      })
      const aiPermissions = await getActiveFeatureAiPermissions(auth.userId)
      return NextResponse.json({ ok: true, revokedCount, aiPermissions })
    }

    if (body.action === 'grant') {
      if (!isValidFeatureKey(body.featureKey)) {
        return NextResponse.json({ error: 'Invalid featureKey.' }, { status: 400 })
      }
      try {
        const perm = await grantFeatureAiPermission({
          userId: auth.userId,
          lifeFlowId: auth.lifeFlowId,
          featureKey: body.featureKey,
          operations: Array.isArray(body.operations) ? body.operations : undefined,
          scope: body.scope ?? 'persistent',
          purpose: body.purpose,
          platform,
        })
        const aiPermissions = await getActiveFeatureAiPermissions(auth.userId)
        return NextResponse.json({ ok: true, permissionId: String(perm._id), aiPermissions }, { status: 201 })
      } catch (err) {
        return NextResponse.json(
          { error: err instanceof Error ? err.message : 'Unable to grant AI permission.' },
          { status: 400 },
        )
      }
    }

    return NextResponse.json({ error: 'Unsupported action. Use "grant" or "revoke".' }, { status: 400 })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
