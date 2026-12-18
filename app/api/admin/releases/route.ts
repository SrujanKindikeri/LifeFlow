import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleAdminAuthError, hasRole, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import {
  getAdminReleasesDashboard,
  publishAppRelease,
  rollbackAppRelease,
} from '@/lib/releases/updateService'
import type { ReleasePlatform } from '@/models/AppRelease'

export const dynamic = 'force-dynamic'

export async function GET(): Promise<NextResponse> {
  try {
    await requireAdmin()
    await connectDB()
    const dashboard = await getAdminReleasesDashboard()
    return NextResponse.json(dashboard)
  } catch (err) {
    return handleAdminAuthError(err)
  }
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: 'Insufficient permissions to publish releases.' },
        { status: 403 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as {
      target?: unknown
      version?: unknown
      buildNumber?: unknown
      title?: unknown
      releaseNotes?: unknown
      windowsUrl?: unknown
      androidUrl?: unknown
      minimumSupportedVersion?: unknown
      mandatory?: unknown
      mandatoryReason?: unknown
    }

    const target =
      body.target === 'windows' || body.target === 'android' || body.target === 'both'
        ? body.target
        : null
    if (!target) {
      return NextResponse.json({ error: 'target must be windows, android, or both.' }, { status: 400 })
    }

    const platforms: ReleasePlatform[] =
      target === 'both' ? ['windows', 'android'] : [target]
    const releaseNotes = Array.isArray(body.releaseNotes)
      ? body.releaseNotes.map((s) => String(s))
      : typeof body.releaseNotes === 'string'
        ? body.releaseNotes.split('\n')
        : []

    await connectDB()
    const { releases } = await publishAppRelease({
      platforms,
      version: typeof body.version === 'string' ? body.version : '',
      buildNumber: typeof body.buildNumber === 'number' ? body.buildNumber : Number(body.buildNumber || 1),
      title: typeof body.title === 'string' ? body.title : '',
      releaseNotes,
      downloadUrls: {
        windows: typeof body.windowsUrl === 'string' ? body.windowsUrl : undefined,
        android: typeof body.androidUrl === 'string' ? body.androidUrl : undefined,
      },
      minimumSupportedVersion:
        typeof body.minimumSupportedVersion === 'string' ? body.minimumSupportedVersion : '0.1.0',
      mandatory: body.mandatory === true,
      mandatoryReason:
        typeof body.mandatoryReason === 'string' ? body.mandatoryReason : undefined,
      adminId: admin.adminId,
      adminName: admin.name,
    })

    await writeAuditLog({
      actor: admin,
      action: 'publish_app_release',
      result: 'success',
      module: 'releases',
      target: {
        type: 'app_release',
        id: releases.map((r) => `${r.platform}:${r.version}`).join(','),
      },
      metadata: {
        platforms,
        version: releases[0]?.version,
        mandatory: body.mandatory === true,
      },
    })

    const dashboard = await getAdminReleasesDashboard()
    return NextResponse.json({ ok: true, ...dashboard }, { status: 201 })
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Unauthorized')) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return handleAdminAuthError(err)
  }
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  try {
    const admin = await requireAdmin()
    if (!hasRole(admin.role, 'admin')) {
      return NextResponse.json(
        { error: 'Insufficient permissions to roll back releases.' },
        { status: 403 },
      )
    }

    const body = (await req.json().catch(() => ({}))) as {
      action?: unknown
      releaseId?: unknown
    }
    if (body.action !== 'rollback' || typeof body.releaseId !== 'string') {
      return NextResponse.json({ error: 'action="rollback" and releaseId are required.' }, { status: 400 })
    }

    await connectDB()
    const res = await rollbackAppRelease({ releaseId: body.releaseId })
    await writeAuditLog({
      actor: admin,
      action: 'rollback_app_release',
      result: 'success',
      module: 'releases',
      target: {
        type: 'app_release',
        id: body.releaseId,
      },
      metadata: res,
    })

    const dashboard = await getAdminReleasesDashboard()
    return NextResponse.json({ ok: res.rolledBack, ...dashboard })
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Unauthorized')) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return handleAdminAuthError(err)
  }
}
