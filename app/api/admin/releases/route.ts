import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin, handleAdminAuthError, hasRole, writeAuditLog } from '@/lib/admin-auth'
import { connectDB } from '@/lib/db'
import {
  getAdminReleasesDashboard,
  publishAppRelease,
  transitionAppReleaseStatus,
  updateAppRelease,
  verifyReleaseArtifact,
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
      androidBuildNumber?: unknown
      title?: unknown
      releaseNotes?: unknown
      windowsUrl?: unknown
      androidUrl?: unknown
      minimumSupportedVersion?: unknown
      mandatory?: unknown
      mandatoryReason?: unknown
      status?: unknown
      verifyArtifact?: unknown
      allowOlderRelease?: unknown
      preventDuplicates?: unknown
      windowsSha256?: unknown
      windowsSha512?: unknown
      androidSha256?: unknown
      applicationId?: unknown
      signingCertSha256?: unknown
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
    const releaseStatus = body.status === 'draft' ? 'draft' : 'published'

    await connectDB()
    const { releases } = await publishAppRelease({
      platforms,
      version: typeof body.version === 'string' ? body.version : '',
      buildNumber: typeof body.buildNumber === 'number' ? body.buildNumber : Number(body.buildNumber || 1),
      androidBuildNumber:
        typeof body.androidBuildNumber === 'number'
          ? body.androidBuildNumber
          : body.androidBuildNumber
            ? Number(body.androidBuildNumber)
            : undefined,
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
      status: releaseStatus,
      verifyArtifact: body.verifyArtifact === true,
      preventOlderAsLatest: body.allowOlderRelease !== true,
      preventDuplicates: body.preventDuplicates === true,
      sha256: {
        windows: typeof body.windowsSha256 === 'string' ? body.windowsSha256 : undefined,
        android: typeof body.androidSha256 === 'string' ? body.androidSha256 : undefined,
      },
      sha512: {
        windows: typeof body.windowsSha512 === 'string' ? body.windowsSha512 : undefined,
      },
      applicationId: typeof body.applicationId === 'string' ? body.applicationId : undefined,
      signingCertSha256:
        typeof body.signingCertSha256 === 'string' ? body.signingCertSha256 : undefined,
      adminId: admin.adminId,
      adminName: admin.name,
    })

    await writeAuditLog({
      actor: admin,
      action: releaseStatus === 'draft' ? 'create_draft_app_release' : 'publish_app_release',
      result: 'success',
      module: 'releases',
      target: {
        type: 'app_release',
        id: releases.map((r) => `${r.platform}:${r.version}`).join(','),
      },
      metadata: {
        platforms,
        status: releaseStatus,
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
      platform?: unknown
      url?: unknown
      version?: unknown
      buildNumber?: unknown
      title?: unknown
      releaseNotes?: unknown
      downloadUrl?: unknown
      minimumSupportedVersion?: unknown
      mandatory?: unknown
      mandatoryReason?: unknown
      sha256?: unknown
      sha512?: unknown
      applicationId?: unknown
      signingCertSha256?: unknown
      verifyArtifact?: unknown
      allowOlderRelease?: unknown
    }

    if (body.action === 'verify_artifact') {
      const platform = body.platform === 'windows' || body.platform === 'android' ? body.platform : null
      const url = typeof body.url === 'string' ? body.url : ''
      if (!platform || !url) {
        return NextResponse.json({ error: 'platform and url are required.' }, { status: 400 })
      }
      const verification = await verifyReleaseArtifact(url, platform)
      return NextResponse.json(verification, { status: verification.ok ? 200 : 400 })
    }

    if (typeof body.releaseId !== 'string' || !body.releaseId) {
      return NextResponse.json({ error: 'releaseId is required.' }, { status: 400 })
    }

    await connectDB()

    if (body.action === 'edit') {
      const releaseNotes = Array.isArray(body.releaseNotes)
        ? body.releaseNotes.map((s) => String(s))
        : typeof body.releaseNotes === 'string'
          ? body.releaseNotes.split('\n')
          : undefined

      const updated = await updateAppRelease({
        releaseId: body.releaseId,
        version: typeof body.version === 'string' ? body.version : undefined,
        buildNumber:
          typeof body.buildNumber === 'number'
            ? body.buildNumber
            : body.buildNumber !== undefined
              ? Number(body.buildNumber)
              : undefined,
        title: typeof body.title === 'string' ? body.title : undefined,
        releaseNotes,
        downloadUrl: typeof body.downloadUrl === 'string' ? body.downloadUrl : undefined,
        minimumSupportedVersion:
          typeof body.minimumSupportedVersion === 'string'
            ? body.minimumSupportedVersion
            : undefined,
        mandatory: typeof body.mandatory === 'boolean' ? body.mandatory : undefined,
        mandatoryReason:
          typeof body.mandatoryReason === 'string' ? body.mandatoryReason : undefined,
        sha256: typeof body.sha256 === 'string' ? body.sha256 : undefined,
        sha512: typeof body.sha512 === 'string' ? body.sha512 : undefined,
        applicationId: typeof body.applicationId === 'string' ? body.applicationId : undefined,
        signingCertSha256:
          typeof body.signingCertSha256 === 'string' ? body.signingCertSha256 : undefined,
        verifyArtifact: body.verifyArtifact === true,
        adminId: admin.adminId,
        adminName: admin.name,
      })

      await writeAuditLog({
        actor: admin,
        action: 'edit_app_release',
        result: 'success',
        module: 'releases',
        target: { type: 'app_release', id: body.releaseId },
        metadata: {
          platform: updated.platform,
          version: updated.version,
          buildNumber: updated.buildNumber,
          status: updated.status,
        },
      })

      const dashboard = await getAdminReleasesDashboard()
      return NextResponse.json({ ok: true, ...dashboard })
    }

    if (
      body.action !== 'rollback' &&
      body.action !== 'publish' &&
      body.action !== 'unpublish' &&
      body.action !== 'disable'
    ) {
      return NextResponse.json(
        { error: 'action must be edit, publish, unpublish, disable, rollback, or verify_artifact.' },
        { status: 400 },
      )
    }

    const res = await transitionAppReleaseStatus({
      releaseId: body.releaseId,
      action: body.action,
      verifyArtifact: body.verifyArtifact === true,
      preventOlderAsLatest: body.allowOlderRelease !== true,
      adminId: admin.adminId,
      adminName: admin.name,
    })

    await writeAuditLog({
      actor: admin,
      action: `${body.action}_app_release`,
      result: 'success',
      module: 'releases',
      target: {
        type: 'app_release',
        id: body.releaseId,
      },
      metadata: {
        platform: res.release.platform,
        version: res.release.version,
        status: res.release.status,
        changed: res.changed,
      },
    })

    const dashboard = await getAdminReleasesDashboard()
    return NextResponse.json({ ok: true, changed: res.changed, ...dashboard })
  } catch (err) {
    if (err instanceof Error && !err.message.includes('Unauthorized')) {
      return NextResponse.json({ error: err.message }, { status: 400 })
    }
    return handleAdminAuthError(err)
  }
}
