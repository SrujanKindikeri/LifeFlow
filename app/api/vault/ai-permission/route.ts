import { NextRequest, NextResponse } from 'next/server'
import { connectDB } from '@/lib/db'
import { requireAuth } from '@/lib/session'
import { handleApiAuthError } from '@/lib/auth/errors'
import {
  getActiveVaultAiPermissions,
  grantVaultAiPermission,
  revokeVaultAiPermissions,
} from '@/lib/vault/ai-permission'
import VaultDocument from '@/models/VaultDocument'

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const auth = await requireAuth({ skipActivityUpdate: true })
    await connectDB()

    const [vaultDocuments, activePermissions] = await Promise.all([
      VaultDocument.find({ userId: auth.userId, deleted: false })
        .sort({ updatedAt: -1 })
        .limit(100)
        .select('_id title extension sizeBytes pinProtected createdAt')
        .lean(),
      getActiveVaultAiPermissions(auth.userId),
    ])

    return NextResponse.json({
      vaultDocuments: vaultDocuments.map((d) => ({
        _id: String(d._id),
        title: d.title,
        extension: d.extension,
        sizeBytes: d.sizeBytes,
        pinProtected: Boolean(d.pinProtected),
      })),
      activePermissions: activePermissions.map((p) => ({
        _id: String(p._id),
        documentIds: p.documentIds,
        allowedOperations: p.allowedOperations ?? ['read'],
        scope: p.scope,
        purpose: p.purpose,
        expiresAt: p.expiresAt,
      })),
    })
  } catch (err) {
    return handleApiAuthError(err)
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const body = await req.json()
    const documentIds = Array.isArray(body?.documentIds)
      ? body.documentIds.map((id: unknown) => String(id))
      : []
    const scope = body?.scope === 'conversation' ? 'conversation' : 'request'
    const purpose = typeof body?.purpose === 'string' ? body.purpose : undefined
    const operations = Array.isArray(body?.operations)
      ? body.operations.map((o: unknown) => String(o))
      : typeof body?.operation === 'string'
        ? [body.operation]
        : ['read']

    await connectDB()
    const { permission, accessToken } = await grantVaultAiPermission({
      userId: auth.userId,
      lifeFlowId: auth.lifeFlowId,
      documentIds,
      operations: operations as import('@/models/VaultAiPermission').VaultAiOperation[],
      scope,
      purpose,
    })

    return NextResponse.json(
      {
        permission: {
          _id: String(permission._id),
          documentIds: permission.documentIds,
          allowedOperations: permission.allowedOperations,
          scope: permission.scope,
          purpose: permission.purpose,
          expiresAt: permission.expiresAt,
        },
        accessToken,
      },
      { status: 201 },
    )
  } catch (err) {
    if (err instanceof Error && /Select at least|not found|another account/i.test(err.message)) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return handleApiAuthError(err)
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAuth()
    const permissionId = req.nextUrl.searchParams.get('permissionId') ?? undefined
    const documentId = req.nextUrl.searchParams.get('documentId') ?? undefined

    await connectDB()
    const revokedCount = await revokeVaultAiPermissions({
      userId: auth.userId,
      permissionId,
      documentId,
    })

    return NextResponse.json({ revoked: true, revokedCount })
  } catch (err) {
    return handleApiAuthError(err)
  }
}
