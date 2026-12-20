import 'server-only'
import mongoose from 'mongoose'
import AppRelease, {
  type IAppRelease,
  type ReleasePlatform,
  type ReleaseStatus,
} from '@/models/AppRelease'
import AppDeviceInstallation from '@/models/AppDeviceInstallation'
import Notification from '@/models/Notification'

export function parseSemver(raw: string): [number, number, number] | null {
  const cleaned = raw.trim().replace(/^v/i, '').split('-')[0]
  const parts = cleaned.split('.')
  if (parts.length < 2 || parts.length > 3) return null
  const major = Number(parts[0])
  const minor = Number(parts[1])
  const patch = parts.length === 3 ? Number(parts[2]) : 0
  if (
    !Number.isInteger(major) ||
    !Number.isInteger(minor) ||
    !Number.isInteger(patch) ||
    major < 0 ||
    minor < 0 ||
    patch < 0
  ) {
    return null
  }
  return [major, minor, patch]
}

export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) {
    if (a === b) return 0
    return a < b ? -1 : 1
  }
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] < pb[i]) return -1
    if (pa[i] > pb[i]) return 1
  }
  return 0
}

const EXPECTED_ANDROID_APP_ID = 'com.lifeflow.app'

export function validateReleaseDownloadUrl(rawUrl: string, platform: ReleasePlatform): string {
  const trimmed = rawUrl.trim()
  if (!trimmed) {
    throw new Error('Download URL is required.')
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error('Invalid download URL format.')
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Download URL must use HTTPS or HTTP.')
  }
  if (platform === 'android' && parsed.protocol !== 'https:') {
    throw new Error('Android release download URL must use HTTPS.')
  }
  const lowerPath = parsed.pathname.toLowerCase()
  if (platform === 'windows' && lowerPath.endsWith('.apk')) {
    throw new Error('Windows release cannot point to an Android .apk file.')
  }
  if (platform === 'android' && (lowerPath.endsWith('.exe') || lowerPath.endsWith('.msi'))) {
    throw new Error('Android release cannot point to a Windows installer.')
  }
  return parsed.toString()
}

export interface ArtifactVerificationResult {
  ok: boolean
  status?: number
  contentLength?: number | null
  contentType?: string | null
  error?: string
}

export async function verifyReleaseArtifact(
  rawUrl: string,
  platform: ReleasePlatform,
): Promise<ArtifactVerificationResult> {
  let validatedUrl: string
  try {
    validatedUrl = validateReleaseDownloadUrl(rawUrl, platform)
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid download URL.' }
  }

  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 7000)
  try {
    let res = await fetch(validatedUrl, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
    })
    if (res.status === 405 || res.status === 501) {
      res = await fetch(validatedUrl, {
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
        redirect: 'follow',
        signal: controller.signal,
      })
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: `Artifact URL returned HTTP ${res.status}.`,
      }
    }
    const contentType = res.headers.get('content-type')
    if (contentType && contentType.toLowerCase().includes('text/html')) {
      return {
        ok: false,
        status: res.status,
        contentType,
        error: 'Artifact URL returned an HTML page instead of a binary installer or APK.',
      }
    }
    const clRaw = res.headers.get('content-length')
    const contentLength = clRaw ? Number(clRaw) : null
    if (contentLength !== null && Number.isFinite(contentLength) && contentLength <= 0) {
      return {
        ok: false,
        status: res.status,
        contentLength,
        error: 'Artifact URL reported an empty file (0 bytes).',
      }
    }
    return {
      ok: true,
      status: res.status,
      contentLength: contentLength !== null && Number.isFinite(contentLength) ? contentLength : null,
      contentType,
    }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? `Artifact check failed: ${err.message}` : 'Artifact unreachable.',
    }
  } finally {
    clearTimeout(timer)
  }
}

export function validateReleaseMetadata(params: {
  platform: ReleasePlatform
  version: string
  buildNumber: number
  downloadUrl: string
  minimumSupportedVersion?: string
  sha256?: string
  sha512?: string
  applicationId?: string
}) {
  const cleanVersion = params.version.trim().replace(/^v/i, '')
  if (!parseSemver(cleanVersion)) {
    throw new Error('Version must be a valid semantic version (e.g. 0.5.2).')
  }
  const minVer = (params.minimumSupportedVersion ?? '0.1.0').trim().replace(/^v/i, '')
  if (!parseSemver(minVer)) {
    throw new Error('Minimum supported version must be valid semver.')
  }
  if (compareSemver(minVer, cleanVersion) > 0) {
    throw new Error(
      `Minimum supported version (${minVer}) cannot be higher than release version (${cleanVersion}).`,
    )
  }
  if (!Number.isFinite(params.buildNumber) || params.buildNumber < 1) {
    throw new Error('Build number / Android versionCode must be a positive integer.')
  }
  const validatedUrl = validateReleaseDownloadUrl(params.downloadUrl, params.platform)

  const sha256 = params.sha256?.trim()
  if (sha256 && !/^[a-f0-9]{64}$/i.test(sha256)) {
    throw new Error('SHA-256 checksum must be a 64-character hexadecimal string.')
  }

  const sha512 = params.sha512?.trim()
  if (sha512 && !/^[a-f0-9]{128}$/i.test(sha512) && !/^[A-Za-z0-9+/=]{86,90}$/.test(sha512)) {
    throw new Error('SHA-512 checksum must be a valid 128-char hex or base64 digest.')
  }

  const applicationId = params.applicationId?.trim()
  if (params.platform === 'android' && applicationId && applicationId !== EXPECTED_ANDROID_APP_ID) {
    throw new Error(`Android application ID must be ${EXPECTED_ANDROID_APP_ID}.`)
  }

  return {
    cleanVersion,
    minVer,
    buildNumber: Math.max(1, Math.floor(params.buildNumber)),
    validatedUrl,
    sha256: sha256?.toLowerCase(),
    sha512,
    applicationId:
      params.platform === 'android' ? applicationId || EXPECTED_ANDROID_APP_ID : undefined,
  }
}

export interface UpdateCheckResult {
  platform: ReleasePlatform
  deviceId: string
  installedVersion: string
  buildNumber: number
  lastCheckedAt: string
  updateAvailable: boolean
  shouldShowPopup: boolean
  mandatory: boolean
  mandatoryReason: string | null
  latestRelease: {
    version: string
    buildNumber: number
    title: string
    releaseNotes: string[]
    releaseDate: string
    downloadUrl: string
    minimumSupportedVersion: string
    mandatory: boolean
  } | null
}

async function ensureInAppReleaseNotification(params: {
  userId: string
  lifeFlowId: string
  release: IAppRelease
  campaignId?: string
}): Promise<boolean> {
  const { userId, lifeFlowId, release, campaignId } = params
  const key = campaignId
    ? `app-update:${release.platform}:${release.version}:${campaignId}:${userId}`
    : `app-update:${release.platform}:${release.version}:${userId}`
  const existing = await Notification.findOne({ idempotencyKey: key }).select('_id').lean()
  if (existing) return false

  const platformLabel = release.platform === 'windows' ? 'Windows Desktop' : 'Android'
  const deepLink = `/app/updates?platform=${release.platform}&version=${encodeURIComponent(release.version)}${campaignId ? `&campaignId=${encodeURIComponent(campaignId)}` : ''}`
  try {
    await Notification.create({
      userId: new mongoose.Types.ObjectId(userId),
      lifeFlowId,
      title: `LifeFlow v${release.version} Available (${platformLabel})`,
      message:
        release.releaseNotes[0] ||
        `A new ${platformLabel} update (v${release.version}) is ready to install.`,
      type: 'general',
      priority: release.mandatory ? 'high' : 'normal',
      category: 'app_update',
      idempotencyKey: key,
      read: false,
      deepLink,
      metadata: {
        action: 'app_update',
        platform: release.platform,
        version: release.version,
        mandatory: release.mandatory,
        ...(campaignId ? { campaignId } : {}),
      },
    })
    return true
  } catch {
    return false
  }
}

export async function checkDeviceUpdate(params: {
  userId: string
  lifeFlowId: string
  platform: ReleasePlatform
  deviceId: string
  installedVersion: string
  buildNumber: number
  manual?: boolean
}): Promise<UpdateCheckResult> {
  const now = new Date()
  const uid = new mongoose.Types.ObjectId(params.userId)
  const cleanVersion = params.installedVersion.trim().replace(/^v/i, '')

  const existingInst = await AppDeviceInstallation.findOne({
    userId: uid,
    platform: params.platform,
    deviceId: params.deviceId,
  })

  let updatedFrom: string | null = existingInst?.lastUpdatedFromVersion ?? null
  let updatedAt: Date | null = existingInst?.lastUpdatedAt ?? null
  if (
    existingInst &&
    compareSemver(cleanVersion, existingInst.installedVersion) > 0
  ) {
    updatedFrom = existingInst.installedVersion
    updatedAt = now
  }

  const inst = await AppDeviceInstallation.findOneAndUpdate(
    { userId: uid, platform: params.platform, deviceId: params.deviceId },
    {
      $set: {
        lifeFlowId: params.lifeFlowId,
        installedVersion: cleanVersion,
        buildNumber: Math.max(1, Math.floor(params.buildNumber)),
        lastCheckedAt: now,
        lastSeenAt: now,
        lastUpdatedFromVersion: updatedFrom,
        lastUpdatedAt: updatedAt,
      },
      $inc: { checkCount: 1 },
    },
    { upsert: true, returnDocument: 'after' },
  )

  // Strictly query published releases for THIS platform only and select highest semver
  const published = await AppRelease.find({
    platform: params.platform,
    status: 'published',
  }).lean<IAppRelease[]>()

  const latest =
    published.sort((a, b) => {
      const sv = compareSemver(b.version, a.version)
      if (sv !== 0) return sv
      return (b.buildNumber ?? 0) - (a.buildNumber ?? 0)
    })[0] ?? null

  if (latest) {
    const isInstalledLatest = compareSemver(cleanVersion, latest.version) >= 0
    await AppDeviceInstallation.updateOne(
      { _id: inst._id },
      {
        $set: {
          latestAvailableVersion: latest.version,
          ...(isInstalledLatest && inst.targetVersion && compareSemver(cleanVersion, inst.targetVersion) >= 0
            ? {
                requestStatus: 'installed',
                installStatus: 'installed',
                nextReminderDueAt: null,
                reminderFailureCount: 0,
                reminderDeadLettered: false,
              }
            : {}),
        },
      },
    )
  }

  if (!latest) {
    return {
      platform: params.platform,
      deviceId: params.deviceId,
      installedVersion: cleanVersion,
      buildNumber: inst.buildNumber,
      lastCheckedAt: now.toISOString(),
      updateAvailable: false,
      shouldShowPopup: false,
      mandatory: false,
      mandatoryReason: null,
      latestRelease: null,
    }
  }

  const updateAvailable = compareSemver(cleanVersion, latest.version) < 0
  const isBelowMin = compareSemver(cleanVersion, latest.minimumSupportedVersion) < 0
  const mandatory = Boolean(latest.mandatory || isBelowMin)
  const dismissedThisVersion = inst.dismissedVersion === latest.version
  const shouldShowPopup =
    updateAvailable && (mandatory || params.manual === true || !dismissedThisVersion)

  if (updateAvailable && inst.lastNotifiedVersion !== latest.version) {
    const created = await ensureInAppReleaseNotification({
      userId: params.userId,
      lifeFlowId: params.lifeFlowId,
      release: latest,
    })
    await AppDeviceInstallation.updateOne(
      { _id: inst._id },
      {
        $set: {
          lastNotifiedVersion: latest.version,
          notificationDeliveryStatus: created ? 'sent' : inst.notificationDeliveryStatus,
        },
      },
    )
  }

  return {
    platform: params.platform,
    deviceId: params.deviceId,
    installedVersion: cleanVersion,
    buildNumber: inst.buildNumber,
    lastCheckedAt: now.toISOString(),
    updateAvailable,
    shouldShowPopup,
    mandatory,
    mandatoryReason:
      latest.mandatoryReason ||
      (isBelowMin
        ? `Your installed version (${cleanVersion}) is below the minimum supported version (${latest.minimumSupportedVersion}).`
        : null),
    latestRelease: {
      version: latest.version,
      buildNumber: latest.buildNumber,
      title: latest.title,
      releaseNotes: latest.releaseNotes,
      releaseDate: new Date(latest.releaseDate).toISOString(),
      downloadUrl: latest.downloadUrl,
      minimumSupportedVersion: latest.minimumSupportedVersion,
      mandatory,
    },
  }
}

export type DeviceUpdateAction =
  | 'dismiss'
  | 'notification_delivered'
  | 'notification_opened'
  | 'download_started'
  | 'download_succeeded'
  | 'download_failed'
  | 'install_started'
  | 'install_succeeded'
  | 'install_failed'

export async function recordDeviceUpdateAction(params: {
  userId: string
  platform: ReleasePlatform
  deviceId: string
  action: DeviceUpdateAction
  version: string
  error?: string
  installedVersion?: string
}): Promise<{ ok: boolean }> {
  const uid = new mongoose.Types.ObjectId(params.userId)
  const now = new Date()
  const cleanVersion = params.version.trim().replace(/^v/i, '')
  const filter = { userId: uid, platform: params.platform, deviceId: params.deviceId }

  if (params.action === 'dismiss') {
    await AppDeviceInstallation.updateOne(filter, {
      $set: { dismissedVersion: cleanVersion, dismissedAt: now, lastSeenAt: now },
    })
    return { ok: true }
  }

  if (params.action === 'notification_delivered') {
    await AppDeviceInstallation.updateOne(filter, {
      $set: {
        notificationDeliveryStatus: 'sent',
        notificationDeliveredAt: now,
        lastNotifiedVersion: cleanVersion,
        lastSeenAt: now,
      },
    })
    return { ok: true }
  }

  if (params.action === 'notification_opened') {
    await AppDeviceInstallation.updateOne(filter, {
      $set: {
        notificationOpenedAt: now,
        requestStatus: 'opened',
        lastSeenAt: now,
      },
    })
    return { ok: true }
  }

  if (params.action === 'download_started') {
    await AppDeviceInstallation.updateOne(filter, {
      $set: {
        lastDownloadedVersion: cleanVersion,
        lastDownloadedAt: now,
        lastDownloadStatus: 'started',
        lastDownloadError: null,
        requestStatus: 'downloading',
        lastSeenAt: now,
      },
    })
    return { ok: true }
  }

  if (params.action === 'download_succeeded') {
    await AppDeviceInstallation.updateOne(filter, {
      $set: {
        lastDownloadedVersion: cleanVersion,
        lastDownloadedAt: now,
        lastDownloadStatus: 'succeeded',
        lastDownloadError: null,
        requestStatus: 'downloaded',
        installStatus: 'pending_user_approval',
        lastSeenAt: now,
      },
      $inc: { downloadSuccessCount: 1 },
    })
    return { ok: true }
  }

  if (params.action === 'download_failed') {
    await AppDeviceInstallation.updateOne(filter, {
      $set: {
        lastDownloadStatus: 'failed',
        lastDownloadFailedVersion: cleanVersion,
        lastDownloadFailedAt: now,
        lastDownloadError: params.error ? params.error.slice(0, 300) : 'Download failed.',
        requestStatus: 'failed',
        lastSeenAt: now,
      },
      $inc: { downloadFailureCount: 1 },
    })
    return { ok: true }
  }

  if (params.action === 'install_started') {
    await AppDeviceInstallation.updateOne(filter, {
      $set: {
        installStatus: 'installing',
        requestStatus: 'installing',
        lastSeenAt: now,
      },
    })
    return { ok: true }
  }

  if (params.action === 'install_failed') {
    await AppDeviceInstallation.updateOne(filter, {
      $set: {
        installStatus: 'failed',
        requestStatus: 'failed',
        lastInstallFailureReason: params.error ? params.error.slice(0, 300) : 'Installation failed.',
        lastInstallFailedAt: now,
        lastSeenAt: now,
      },
    })
    return { ok: true }
  }

  // install_succeeded: only mark installed if verified installedVersion >= target version
  const verifiedInstalled = params.installedVersion?.trim().replace(/^v/i, '')
  if (!verifiedInstalled || compareSemver(verifiedInstalled, cleanVersion) < 0) {
    return { ok: false }
  }
  await AppDeviceInstallation.updateOne(filter, {
    $set: {
      installedVersion: verifiedInstalled,
      installStatus: 'installed',
      requestStatus: 'installed',
      lastUpdatedAt: now,
      lastSeenAt: now,
      nextReminderDueAt: null,
      reminderFailureCount: 0,
      reminderDeadLettered: false,
    },
  })
  return { ok: true }
}

async function notifyRegisteredDevicesForRelease(
  release: IAppRelease,
): Promise<{ sent: number; failed: number }> {
  const installations = await AppDeviceInstallation.find({ platform: release.platform })
    .select('userId lifeFlowId installedVersion')
    .lean()

  const seenUsers = new Set<string>()
  let sent = 0
  let failed = 0
  for (const inst of installations) {
    const uidStr = String(inst.userId)
    if (seenUsers.has(uidStr)) continue
    seenUsers.add(uidStr)
    if (compareSemver(inst.installedVersion, release.version) >= 0) continue
    const ok = await ensureInAppReleaseNotification({
      userId: uidStr,
      lifeFlowId: inst.lifeFlowId,
      release,
    })
    if (ok) {
      sent += 1
      await AppDeviceInstallation.updateMany(
        { userId: inst.userId, platform: release.platform },
        { $set: { lastNotifiedVersion: release.version, notificationDeliveryStatus: 'sent' } },
      )
    } else {
      failed += 1
    }
  }
  return { sent, failed }
}

async function assertCanPublishAsLatest(
  platform: ReleasePlatform,
  cleanVersion: string,
  buildNumber: number,
  excludeReleaseId?: string,
) {
  const published = await AppRelease.find({
    platform,
    status: 'published',
  })
    .select('_id version buildNumber')
    .lean()

  const otherPublished = published.filter((r) => String(r._id) !== excludeReleaseId)
  const highest =
    otherPublished.sort((a, b) => {
      const sv = compareSemver(b.version, a.version)
      if (sv !== 0) return sv
      return (b.buildNumber ?? 0) - (a.buildNumber ?? 0)
    })[0] ?? null

  if (highest && compareSemver(cleanVersion, highest.version) < 0) {
    throw new Error(
      `Cannot publish ${platform} v${cleanVersion} because a newer release (v${highest.version}) is already published.`,
    )
  }

  if (
    platform === 'android' &&
    highest &&
    compareSemver(cleanVersion, highest.version) > 0 &&
    buildNumber <= highest.buildNumber
  ) {
    throw new Error(
      `Android versionCode (${buildNumber}) for v${cleanVersion} must be greater than current latest v${highest.version} (versionCode ${highest.buildNumber}).`,
    )
  }
}

export interface PublishAppReleaseInput {
  platforms: ReleasePlatform[]
  version: string
  buildNumber: number
  androidBuildNumber?: number
  title: string
  releaseNotes: string[]
  downloadUrls: Partial<Record<ReleasePlatform, string>>
  minimumSupportedVersion?: string
  mandatory?: boolean
  mandatoryReason?: string
  status?: 'draft' | 'published'
  verifyArtifact?: boolean
  preventOlderAsLatest?: boolean
  preventDuplicates?: boolean
  sha256?: Partial<Record<ReleasePlatform, string>>
  sha512?: Partial<Record<ReleasePlatform, string>>
  applicationId?: string
  signingCertSha256?: string
  adminId: string
  adminName: string
}

export async function publishAppRelease(
  params: PublishAppReleaseInput,
): Promise<{ releases: IAppRelease[] }> {
  const targetStatus = params.status === 'draft' ? 'draft' : 'published'
  const createdReleases: IAppRelease[] = []
  const now = new Date()

  // Validate all target platforms before writing any database records
  const prepared: Array<{
    platform: ReleasePlatform
    meta: ReturnType<typeof validateReleaseMetadata>
    artifactCheck: ArtifactVerificationResult | null
  }> = []

  for (const platform of params.platforms) {
    const rawUrl = params.downloadUrls[platform]
    if (!rawUrl) {
      throw new Error(`Missing download URL for ${platform}.`)
    }
    const effectiveBuild =
      platform === 'android' && typeof params.androidBuildNumber === 'number'
        ? params.androidBuildNumber
        : params.buildNumber

    const meta = validateReleaseMetadata({
      platform,
      version: params.version,
      buildNumber: effectiveBuild,
      downloadUrl: rawUrl,
      minimumSupportedVersion: params.minimumSupportedVersion,
      sha256: params.sha256?.[platform],
      sha512: params.sha512?.[platform],
      applicationId: platform === 'android' ? params.applicationId : undefined,
    })

    if (params.preventDuplicates) {
      const existing = await AppRelease.findOne({ platform, version: meta.cleanVersion })
        .select('_id status')
        .lean()
      if (existing) {
        throw new Error(
          `A ${platform} release record for v${meta.cleanVersion} already exists (${existing.status}). Edit the existing release instead.`,
        )
      }
    }

    if (targetStatus === 'published' && params.preventOlderAsLatest) {
      await assertCanPublishAsLatest(platform, meta.cleanVersion, meta.buildNumber)
    }

    let artifactCheck: ArtifactVerificationResult | null = null
    if (params.verifyArtifact) {
      artifactCheck = await verifyReleaseArtifact(meta.validatedUrl, platform)
      if (targetStatus === 'published' && !artifactCheck.ok) {
        throw new Error(
          `${platform} artifact check failed: ${artifactCheck.error || 'Artifact unavailable.'}`,
        )
      }
    }

    prepared.push({ platform, meta, artifactCheck })
  }

  for (const { platform, meta, artifactCheck } of prepared) {
    const release = await AppRelease.findOneAndUpdate(
      { platform, version: meta.cleanVersion },
      {
        $set: {
          buildNumber: meta.buildNumber,
          title: params.title.trim() || `LifeFlow v${meta.cleanVersion}`,
          releaseNotes: params.releaseNotes.map((s) => s.trim()).filter(Boolean),
          releaseDate: now,
          downloadUrl: meta.validatedUrl,
          minimumSupportedVersion: meta.minVer,
          mandatory: Boolean(params.mandatory),
          mandatoryReason: params.mandatoryReason?.trim() || undefined,
          status: targetStatus,
          ...(targetStatus === 'published' ? { publishedAt: now } : {}),
          ...(meta.sha256 ? { sha256: meta.sha256 } : {}),
          ...(meta.sha512 ? { sha512: meta.sha512 } : {}),
          ...(meta.applicationId ? { applicationId: meta.applicationId } : {}),
          ...(params.signingCertSha256?.trim()
            ? { signingCertSha256: params.signingCertSha256.trim() }
            : {}),
          ...(artifactCheck
            ? {
                artifactVerifiedAt: now,
                artifactVerificationStatus: artifactCheck.ok ? 'verified' : 'failed',
                artifactVerificationError: artifactCheck.ok ? undefined : artifactCheck.error,
                ...(artifactCheck.contentLength ? { fileSizeBytes: artifactCheck.contentLength } : {}),
              }
            : {}),
          publishedByAdminId: params.adminId,
          publishedByName: params.adminName,
          updatedByAdminId: params.adminId,
          updatedByName: params.adminName,
        },
      },
      { upsert: true, returnDocument: 'after' },
    )

    if (targetStatus === 'published') {
      const { sent, failed } = await notifyRegisteredDevicesForRelease(release)
      release.notificationsSentCount = sent
      release.notificationsFailedCount = failed
      await release.save()
    }
    createdReleases.push(release)
  }

  return { releases: createdReleases }
}

export async function updateAppRelease(params: {
  releaseId: string
  version?: string
  buildNumber?: number
  title?: string
  releaseNotes?: string[]
  downloadUrl?: string
  minimumSupportedVersion?: string
  mandatory?: boolean
  mandatoryReason?: string
  sha256?: string
  sha512?: string
  applicationId?: string
  signingCertSha256?: string
  verifyArtifact?: boolean
  adminId: string
  adminName: string
}): Promise<IAppRelease> {
  if (!mongoose.Types.ObjectId.isValid(params.releaseId)) {
    throw new Error('Invalid release ID.')
  }
  const existing = await AppRelease.findById(params.releaseId)
  if (!existing) {
    throw new Error('Release record not found.')
  }

  const nextVersion = params.version !== undefined ? params.version : existing.version
  const nextBuild = params.buildNumber !== undefined ? params.buildNumber : existing.buildNumber
  const nextUrl = params.downloadUrl !== undefined ? params.downloadUrl : existing.downloadUrl
  const nextMin =
    params.minimumSupportedVersion !== undefined
      ? params.minimumSupportedVersion
      : existing.minimumSupportedVersion

  const meta = validateReleaseMetadata({
    platform: existing.platform,
    version: nextVersion,
    buildNumber: nextBuild,
    downloadUrl: nextUrl,
    minimumSupportedVersion: nextMin,
    sha256: params.sha256 !== undefined ? params.sha256 : existing.sha256,
    sha512: params.sha512 !== undefined ? params.sha512 : existing.sha512,
    applicationId:
      existing.platform === 'android'
        ? params.applicationId !== undefined
          ? params.applicationId
          : existing.applicationId
        : undefined,
  })

  if (meta.cleanVersion !== existing.version) {
    const conflict = await AppRelease.findOne({
      platform: existing.platform,
      version: meta.cleanVersion,
      _id: { $ne: existing._id },
    })
      .select('_id')
      .lean()
    if (conflict) {
      throw new Error(
        `Another ${existing.platform} release already uses version v${meta.cleanVersion}.`,
      )
    }
  }

  let artifactCheck: ArtifactVerificationResult | null = null
  if (params.verifyArtifact) {
    artifactCheck = await verifyReleaseArtifact(meta.validatedUrl, existing.platform)
    if (existing.status === 'published' && !artifactCheck.ok) {
      throw new Error(
        `Artifact check failed: ${artifactCheck.error || 'Artifact unavailable.'}`,
      )
    }
  }

  const now = new Date()
  existing.version = meta.cleanVersion
  existing.buildNumber = meta.buildNumber
  if (params.title !== undefined) {
    existing.title = params.title.trim() || `LifeFlow v${meta.cleanVersion}`
  }
  if (params.releaseNotes !== undefined) {
    existing.releaseNotes = params.releaseNotes.map((s) => s.trim()).filter(Boolean)
  }
  existing.downloadUrl = meta.validatedUrl
  existing.minimumSupportedVersion = meta.minVer
  if (params.mandatory !== undefined) existing.mandatory = Boolean(params.mandatory)
  if (params.mandatoryReason !== undefined) {
    existing.mandatoryReason = params.mandatoryReason.trim() || undefined
  }
  if (params.sha256 !== undefined) existing.sha256 = meta.sha256 || undefined
  if (params.sha512 !== undefined) existing.sha512 = meta.sha512 || undefined
  if (existing.platform === 'android' && meta.applicationId) {
    existing.applicationId = meta.applicationId
  }
  if (params.signingCertSha256 !== undefined) {
    existing.signingCertSha256 = params.signingCertSha256.trim() || undefined
  }
  if (artifactCheck) {
    existing.artifactVerifiedAt = now
    existing.artifactVerificationStatus = artifactCheck.ok ? 'verified' : 'failed'
    existing.artifactVerificationError = artifactCheck.ok ? undefined : artifactCheck.error
    if (artifactCheck.contentLength) existing.fileSizeBytes = artifactCheck.contentLength
  }
  existing.updatedByAdminId = params.adminId
  existing.updatedByName = params.adminName

  await existing.save()
  return existing
}

export async function transitionAppReleaseStatus(params: {
  releaseId: string
  action: 'publish' | 'unpublish' | 'disable' | 'rollback'
  verifyArtifact?: boolean
  preventOlderAsLatest?: boolean
  adminId?: string
  adminName?: string
}): Promise<{ release: IAppRelease; changed: boolean }> {
  if (!mongoose.Types.ObjectId.isValid(params.releaseId)) {
    throw new Error('Invalid release ID.')
  }
  const release = await AppRelease.findById(params.releaseId)
  if (!release) {
    throw new Error('Release record not found.')
  }

  const now = new Date()
  if (params.action === 'publish') {
    const meta = validateReleaseMetadata({
      platform: release.platform,
      version: release.version,
      buildNumber: release.buildNumber,
      downloadUrl: release.downloadUrl,
      minimumSupportedVersion: release.minimumSupportedVersion,
      sha256: release.sha256,
      sha512: release.sha512,
      applicationId: release.applicationId,
    })

    if (params.preventOlderAsLatest) {
      await assertCanPublishAsLatest(
        release.platform,
        meta.cleanVersion,
        meta.buildNumber,
        String(release._id),
      )
    }

    if (params.verifyArtifact) {
      const check = await verifyReleaseArtifact(meta.validatedUrl, release.platform)
      release.artifactVerifiedAt = now
      release.artifactVerificationStatus = check.ok ? 'verified' : 'failed'
      release.artifactVerificationError = check.ok ? undefined : check.error
      if (check.contentLength) release.fileSizeBytes = check.contentLength
      if (!check.ok) {
        await release.save()
        throw new Error(`Artifact check failed: ${check.error || 'Artifact unavailable.'}`)
      }
    }

    const wasPublished = release.status === 'published'
    release.status = 'published'
    release.releaseDate = now
    release.publishedAt = now
    if (params.adminId) release.updatedByAdminId = params.adminId
    if (params.adminName) release.updatedByName = params.adminName
    await release.save()

    if (!wasPublished) {
      const { sent, failed } = await notifyRegisteredDevicesForRelease(release)
      release.notificationsSentCount = sent
      release.notificationsFailedCount = failed
      await release.save()
    }
    return { release, changed: !wasPublished }
  }

  const nextStatus: ReleaseStatus =
    params.action === 'unpublish'
      ? 'draft'
      : params.action === 'disable'
        ? 'disabled'
        : 'rolled_back'
  const changed = release.status !== nextStatus
  release.status = nextStatus
  if (params.adminId) release.updatedByAdminId = params.adminId
  if (params.adminName) release.updatedByName = params.adminName
  await release.save()
  return { release, changed }
}

export async function rollbackAppRelease(params: {
  releaseId: string
}): Promise<{ rolledBack: boolean }> {
  const res = await transitionAppReleaseStatus({
    releaseId: params.releaseId,
    action: 'rollback',
  })
  return { rolledBack: res.changed }
}

function serializeRelease(r: IAppRelease) {
  return {
    _id: String(r._id),
    platform: r.platform,
    version: r.version,
    buildNumber: r.buildNumber,
    title: r.title,
    releaseNotes: r.releaseNotes,
    releaseDate: new Date(r.releaseDate).toISOString(),
    downloadUrl: r.downloadUrl,
    minimumSupportedVersion: r.minimumSupportedVersion,
    mandatory: r.mandatory,
    mandatoryReason: r.mandatoryReason ?? null,
    status: r.status,
    sha256: r.sha256 ?? null,
    sha512: r.sha512 ?? null,
    fileSizeBytes: r.fileSizeBytes ?? null,
    applicationId: r.applicationId ?? null,
    signingCertSha256: r.signingCertSha256 ?? null,
    artifactVerificationStatus: r.artifactVerificationStatus ?? 'unverified',
    artifactVerifiedAt: r.artifactVerifiedAt ? new Date(r.artifactVerifiedAt).toISOString() : null,
    artifactVerificationError: r.artifactVerificationError ?? null,
    publishedByName: r.publishedByName,
    updatedByName: r.updatedByName ?? null,
    notificationsSentCount: r.notificationsSentCount,
    notificationsFailedCount: r.notificationsFailedCount,
  }
}

export async function getAdminReleasesDashboard() {
  const [releases, adoptionRows, installations] = await Promise.all([
    AppRelease.find({}).sort({ releaseDate: -1, createdAt: -1 }).limit(60).lean<IAppRelease[]>(),
    AppDeviceInstallation.aggregate<{
      _id: { platform: ReleasePlatform; version: string }
      count: number
    }>([
      {
        $group: {
          _id: { platform: '$platform', version: '$installedVersion' },
          count: { $sum: 1 },
        },
      },
      { $sort: { '_id.platform': 1, '_id.version': -1 } },
    ]),
    AppDeviceInstallation.find({})
      .select(
        'platform installedVersion checkCount lastCheckedAt lastNotifiedVersion lastDownloadedVersion lastDownloadStatus downloadSuccessCount downloadFailureCount lastUpdatedAt notificationDeliveryStatus',
      )
      .lean(),
  ])

  const sortBySemverDesc = (a: IAppRelease, b: IAppRelease) => {
    const sv = compareSemver(b.version, a.version)
    if (sv !== 0) return sv
    return (b.buildNumber ?? 0) - (a.buildNumber ?? 0)
  }

  const publishedWindows = releases.filter((r) => r.platform === 'windows' && r.status === 'published').sort(sortBySemverDesc)
  const publishedAndroid = releases.filter((r) => r.platform === 'android' && r.status === 'published').sort(sortBySemverDesc)

  const latestByPlatform: Record<ReleasePlatform, string | null> = {
    windows: publishedWindows[0]?.version ?? null,
    android: publishedAndroid[0]?.version ?? null,
  }

  let updatesAvailableCount = 0
  let onLatestCount = 0
  let onOlderCount = 0
  let totalChecksCount = 0
  let notifSent = 0
  let notifFailed = 0
  let downloadsCount = 0
  let downloadSucceededCount = 0
  let downloadFailedCount = 0
  let completedUpdatesCount = 0
  let lastCheckAt: Date | null = null

  const platformMetrics: Record<
    ReleasePlatform,
    {
      totalDevices: number
      onLatestCount: number
      onOlderCount: number
      updateChecksCount: number
      downloadStartedCount: number
      downloadSucceededCount: number
      downloadFailedCount: number
      installCompletedCount: number
    }
  > = {
    windows: {
      totalDevices: 0,
      onLatestCount: 0,
      onOlderCount: 0,
      updateChecksCount: 0,
      downloadStartedCount: 0,
      downloadSucceededCount: 0,
      downloadFailedCount: 0,
      installCompletedCount: 0,
    },
    android: {
      totalDevices: 0,
      onLatestCount: 0,
      onOlderCount: 0,
      updateChecksCount: 0,
      downloadStartedCount: 0,
      downloadSucceededCount: 0,
      downloadFailedCount: 0,
      installCompletedCount: 0,
    },
  }

  for (const inst of installations) {
    const pm = platformMetrics[inst.platform]
    pm.totalDevices += 1
    const checks = typeof inst.checkCount === 'number' && inst.checkCount > 0 ? inst.checkCount : 1
    totalChecksCount += checks
    pm.updateChecksCount += checks

    const latestVer = latestByPlatform[inst.platform]
    if (latestVer) {
      if (compareSemver(inst.installedVersion, latestVer) < 0) {
        updatesAvailableCount += 1
        onOlderCount += 1
        pm.onOlderCount += 1
      } else {
        onLatestCount += 1
        pm.onLatestCount += 1
      }
    }
    if (inst.notificationDeliveryStatus === 'sent') notifSent += 1
    if (inst.notificationDeliveryStatus === 'failed') notifFailed += 1
    if (inst.lastDownloadedVersion) {
      downloadsCount += 1
      pm.downloadStartedCount += 1
    }
    const succ = typeof inst.downloadSuccessCount === 'number' ? inst.downloadSuccessCount : 0
    const fail = typeof inst.downloadFailureCount === 'number' ? inst.downloadFailureCount : 0
    downloadSucceededCount += succ
    downloadFailedCount += fail
    pm.downloadSucceededCount += succ
    pm.downloadFailedCount += fail

    if (inst.lastUpdatedAt) {
      completedUpdatesCount += 1
      pm.installCompletedCount += 1
    }
    if (!lastCheckAt || new Date(inst.lastCheckedAt) > lastCheckAt) {
      lastCheckAt = new Date(inst.lastCheckedAt)
    }
  }

  const totalInstallations = installations.length
  const totalNotifAttempts = notifSent + notifFailed
  const deliverySuccessRate =
    totalNotifAttempts > 0 ? Math.round((notifSent / totalNotifAttempts) * 100) : 100
  const updateCompletionRate =
    downloadsCount > 0 ? Math.round((completedUpdatesCount / downloadsCount) * 100) : 0

  const sortedReleases = [...releases].sort((a, b) => {
    const sv = compareSemver(b.version, a.version)
    if (sv !== 0) return sv
    return new Date(b.releaseDate).getTime() - new Date(a.releaseDate).getTime()
  })

  const serialized = sortedReleases.map(serializeRelease)

  return {
    releases: serialized,
    platforms: {
      windows: {
        latestPublishedVersion: latestByPlatform.windows,
        activeRelease: publishedWindows[0] ? serializeRelease(publishedWindows[0]) : null,
        releases: serialized.filter((r) => r.platform === 'windows'),
        metrics: platformMetrics.windows,
      },
      android: {
        latestPublishedVersion: latestByPlatform.android,
        activeRelease: publishedAndroid[0] ? serializeRelease(publishedAndroid[0]) : null,
        releases: serialized.filter((r) => r.platform === 'android'),
        metrics: platformMetrics.android,
      },
    },
    adoptionTable: adoptionRows.map((row) => ({
      platform: row._id.platform,
      version: row._id.version,
      installedDevices: row.count,
    })),
    stats: {
      totalInstallations,
      onLatestCount,
      onOlderCount,
      totalChecksCount,
      updatesAvailableCount,
      notifSent,
      notifFailed,
      deliverySuccessRate,
      downloadsCount,
      downloadSucceededCount,
      downloadFailedCount,
      completedUpdatesCount,
      updateCompletionRate,
      lastCheckAt: lastCheckAt ? lastCheckAt.toISOString() : null,
    },
  }
}
