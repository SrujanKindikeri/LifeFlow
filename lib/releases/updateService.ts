import 'server-only'
import mongoose from 'mongoose'
import AppRelease, { type IAppRelease, type ReleasePlatform } from '@/models/AppRelease'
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
}): Promise<boolean> {
  const { userId, lifeFlowId, release } = params
  const key = `app-update:${release.platform}:${release.version}:${userId}`
  const existing = await Notification.findOne({ idempotencyKey: key }).select('_id').lean()
  if (existing) return false

  const platformLabel = release.platform === 'windows' ? 'Windows Desktop' : 'Android'
  const deepLink =
    release.platform === 'windows' ? '/app/settings/desktop' : '/notifications'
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
        platform: release.platform,
        version: release.version,
        mandatory: release.mandatory,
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
        lastUpdatedFromVersion: updatedFrom,
        lastUpdatedAt: updatedAt,
      },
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

export async function recordDeviceUpdateAction(params: {
  userId: string
  platform: ReleasePlatform
  deviceId: string
  action: 'dismiss' | 'download_started'
  version: string
}): Promise<{ ok: boolean }> {
  const uid = new mongoose.Types.ObjectId(params.userId)
  const now = new Date()
  const cleanVersion = params.version.trim().replace(/^v/i, '')

  if (params.action === 'dismiss') {
    await AppDeviceInstallation.updateOne(
      { userId: uid, platform: params.platform, deviceId: params.deviceId },
      { $set: { dismissedVersion: cleanVersion, dismissedAt: now } },
    )
    return { ok: true }
  }

  await AppDeviceInstallation.updateOne(
    { userId: uid, platform: params.platform, deviceId: params.deviceId },
    { $set: { lastDownloadedVersion: cleanVersion, lastDownloadedAt: now } },
  )
  return { ok: true }
}

export async function publishAppRelease(params: {
  platforms: ReleasePlatform[]
  version: string
  buildNumber: number
  title: string
  releaseNotes: string[]
  downloadUrls: Partial<Record<ReleasePlatform, string>>
  minimumSupportedVersion?: string
  mandatory?: boolean
  mandatoryReason?: string
  adminId: string
  adminName: string
}): Promise<{ releases: IAppRelease[] }> {
  const cleanVersion = params.version.trim().replace(/^v/i, '')
  if (!parseSemver(cleanVersion)) {
    throw new Error('Version must be a valid semantic version (e.g. 0.5.0).')
  }
  const minVer = (params.minimumSupportedVersion ?? '0.1.0').trim().replace(/^v/i, '')
  if (!parseSemver(minVer)) {
    throw new Error('Minimum supported version must be valid semver.')
  }

  const createdReleases: IAppRelease[] = []
  const now = new Date()

  for (const platform of params.platforms) {
    const rawUrl = params.downloadUrls[platform]
    if (!rawUrl) {
      throw new Error(`Missing download URL for ${platform}.`)
    }
    const validatedUrl = validateReleaseDownloadUrl(rawUrl, platform)

    const release = await AppRelease.findOneAndUpdate(
      { platform, version: cleanVersion },
      {
        $set: {
          buildNumber: Math.max(1, Math.floor(params.buildNumber)),
          title: params.title.trim() || `LifeFlow v${cleanVersion}`,
          releaseNotes: params.releaseNotes.map((s) => s.trim()).filter(Boolean),
          releaseDate: now,
          downloadUrl: validatedUrl,
          minimumSupportedVersion: minVer,
          mandatory: Boolean(params.mandatory),
          mandatoryReason: params.mandatoryReason?.trim() || undefined,
          status: 'published',
          publishedByAdminId: params.adminId,
          publishedByName: params.adminName,
        },
      },
      { upsert: true, returnDocument: 'after' },
    )

    // Notify all registered users on this platform via idempotent in-app Notification
    const installations = await AppDeviceInstallation.find({ platform })
      .select('userId lifeFlowId installedVersion')
      .lean()

    const seenUsers = new Set<string>()
    let sent = 0
    let failed = 0
    for (const inst of installations) {
      const uidStr = String(inst.userId)
      if (seenUsers.has(uidStr)) continue
      seenUsers.add(uidStr)
      if (compareSemver(inst.installedVersion, cleanVersion) >= 0) continue
      const ok = await ensureInAppReleaseNotification({
        userId: uidStr,
        lifeFlowId: inst.lifeFlowId,
        release,
      })
      if (ok) {
        sent += 1
        await AppDeviceInstallation.updateMany(
          { userId: inst.userId, platform },
          { $set: { lastNotifiedVersion: cleanVersion, notificationDeliveryStatus: 'sent' } },
        )
      } else {
        failed += 1
      }
    }

    release.notificationsSentCount = sent
    release.notificationsFailedCount = failed
    await release.save()
    createdReleases.push(release)
  }

  return { releases: createdReleases }
}

export async function rollbackAppRelease(params: {
  releaseId: string
}): Promise<{ rolledBack: boolean }> {
  if (!mongoose.Types.ObjectId.isValid(params.releaseId)) {
    throw new Error('Invalid release ID.')
  }
  const res = await AppRelease.updateOne(
    { _id: new mongoose.Types.ObjectId(params.releaseId) },
    { $set: { status: 'rolled_back' } },
  )
  return { rolledBack: res.modifiedCount > 0 }
}

export async function getAdminReleasesDashboard() {
  const [releases, adoptionRows, installations] = await Promise.all([
    AppRelease.find({}).sort({ releaseDate: -1, createdAt: -1 }).limit(30).lean(),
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
        'platform installedVersion lastCheckedAt lastNotifiedVersion lastDownloadedVersion lastUpdatedAt notificationDeliveryStatus',
      )
      .lean(),
  ])

  const latestByPlatform: Record<ReleasePlatform, string | null> = {
    windows: null,
    android: null,
  }
  for (const r of releases) {
    if (r.status === 'published' && !latestByPlatform[r.platform]) {
      latestByPlatform[r.platform] = r.version
    }
  }

  let updatesAvailableCount = 0
  let notifSent = 0
  let notifFailed = 0
  let downloadsCount = 0
  let completedUpdatesCount = 0
  let lastCheckAt: Date | null = null

  for (const inst of installations) {
    const latestVer = latestByPlatform[inst.platform]
    if (latestVer && compareSemver(inst.installedVersion, latestVer) < 0) {
      updatesAvailableCount += 1
    }
    if (inst.notificationDeliveryStatus === 'sent') notifSent += 1
    if (inst.notificationDeliveryStatus === 'failed') notifFailed += 1
    if (inst.lastDownloadedVersion) downloadsCount += 1
    if (inst.lastUpdatedAt) completedUpdatesCount += 1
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

  return {
    releases: releases.map((r) => ({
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
      publishedByName: r.publishedByName,
      notificationsSentCount: r.notificationsSentCount,
      notificationsFailedCount: r.notificationsFailedCount,
    })),
    adoptionTable: adoptionRows.map((row) => ({
      platform: row._id.platform,
      version: row._id.version,
      installedDevices: row.count,
    })),
    stats: {
      totalInstallations,
      updatesAvailableCount,
      notifSent,
      notifFailed,
      deliverySuccessRate,
      downloadsCount,
      completedUpdatesCount,
      updateCompletionRate,
      lastCheckAt: lastCheckAt ? lastCheckAt.toISOString() : null,
    },
  }
}
