import 'server-only'
import mongoose from 'mongoose'
import AppRelease, { type ReleasePlatform } from '@/models/AppRelease'
import AppDeviceInstallation, { type IAppDeviceInstallation } from '@/models/AppDeviceInstallation'
import AppUpdateCampaign, {
  type IAppUpdateCampaign,
  type UpdateCampaignPriority,
  type UpdateCampaignTargetScope,
} from '@/models/AppUpdateCampaign'
import Notification from '@/models/Notification'
import NotificationLog from '@/models/NotificationLog'
import User from '@/models/User'
import { compareSemver } from './updateService'

const TWO_HOURS_MS = 120 * 60 * 1000
const MAX_CONSECUTIVE_FAILURES = 5

function formatReminderTime(date: Date, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: timeZone || 'Asia/Kolkata',
    }).format(date)
  } catch {
    return date.toISOString().slice(11, 16) + ' UTC'
  }
}

async function sendCampaignReminderToDevice(params: {
  campaign: IAppUpdateCampaign
  inst: IAppDeviceInstallation
  now: Date
  timezone?: string
}): Promise<{ sent: boolean; skipped: boolean; failed: boolean; error?: string }> {
  const { campaign, inst, now, timezone } = params
  const intervalMs = Math.max(15, campaign.reminderIntervalMinutes || 120) * 60 * 1000
  const bucket = Math.floor(now.getTime() / intervalMs)
  const idempotencyKey = `app-update-reminder:${String(campaign._id)}:${inst.deviceId}:${bucket}`
  const logKey = `${String(inst.userId)}:APP_UPDATE_REMINDER:${bucket}:${inst.deviceId}`

  const existingNotif = await Notification.findOne({ idempotencyKey }).select('_id').lean()
  if (existingNotif) {
    return { sent: false, skipped: true, failed: false }
  }

  const platformLabel = campaign.platform === 'windows' ? 'Windows Desktop' : 'Android'
  const deepLink = `/app/updates?platform=${campaign.platform}&version=${encodeURIComponent(campaign.targetVersion)}&campaignId=${encodeURIComponent(String(campaign._id))}`
  const localTime = formatReminderTime(now, timezone)
  const isFirst = (inst.reminderCount ?? 0) === 0
  const title = isFirst
    ? `Update Required: LifeFlow v${campaign.targetVersion} (${platformLabel})`
    : `Reminder: Install LifeFlow v${campaign.targetVersion} (${platformLabel})`
  const message =
    campaign.releaseNotes[0] ||
    `Your ${platformLabel} device is on v${inst.installedVersion}. Update to v${campaign.targetVersion} (${localTime}).`

  try {
    await NotificationLog.create({
      key: logKey,
      userId: inst.userId,
      type: 'APP_UPDATE_REMINDER',
      forDate: now.toISOString().slice(0, 10),
      status: 'delivered',
      sentAt: now,
    }).catch((err) => {
      if ((err as { code?: number })?.code === 11000) {
        throw new Error('DUPLICATE_INTERVAL')
      }
      throw err
    })

    await Notification.create({
      userId: inst.userId,
      lifeFlowId: inst.lifeFlowId,
      title,
      message,
      type: 'general',
      priority: campaign.priority === 'urgent' ? 'urgent' : campaign.mandatory ? 'high' : 'normal',
      category: 'app_update',
      idempotencyKey,
      read: false,
      deepLink,
      metadata: {
        action: 'app_update',
        platform: campaign.platform,
        version: campaign.targetVersion,
        mandatory: campaign.mandatory,
        campaignId: String(campaign._id),
      },
    })

    const nextDue = new Date(now.getTime() + intervalMs)
    await AppDeviceInstallation.updateOne(
      { _id: inst._id },
      {
        $set: {
          activeCampaignId: campaign._id,
          targetVersion: campaign.targetVersion,
          lastNotifiedVersion: campaign.targetVersion,
          notificationDeliveryStatus: 'sent',
          notificationDeliveredAt: now,
          lastReminderSentAt: now,
          nextReminderDueAt: nextDue,
          reminderFailureCount: 0,
          reminderDeadLettered: false,
          ...(inst.requestStatus === 'none' || inst.requestStatus === 'requested'
            ? { requestStatus: 'notified' }
            : {}),
        },
        $inc: { reminderCount: 1 },
      },
    )
    return { sent: true, skipped: false, failed: false }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    if (msg === 'DUPLICATE_INTERVAL') {
      return { sent: false, skipped: true, failed: false }
    }
    const nextFailures = (inst.reminderFailureCount ?? 0) + 1
    const backoffMinutes = Math.min(120, 15 * Math.pow(2, nextFailures - 1))
    const deadLettered = nextFailures >= MAX_CONSECUTIVE_FAILURES
    await AppDeviceInstallation.updateOne(
      { _id: inst._id },
      {
        $set: {
          notificationDeliveryStatus: 'failed',
          notificationDeliveryError: msg.slice(0, 300),
          reminderFailureCount: nextFailures,
          reminderDeadLettered: deadLettered,
          nextReminderDueAt: deadLettered ? null : new Date(now.getTime() + backoffMinutes * 60_000),
        },
      },
    )
    return { sent: false, skipped: false, failed: true, error: msg }
  }
}

export async function createUpdateCampaign(params: {
  releaseId: string
  targetScope: UpdateCampaignTargetScope
  targetUserIds?: string[]
  priority?: UpdateCampaignPriority
  mandatory?: boolean
  reminderIntervalMinutes?: number
  adminId: string
  adminName: string
}): Promise<{
  campaign: IAppUpdateCampaign
  eligibleDevices: number
  notificationsSent: number
  notificationsFailed: number
}> {
  if (!mongoose.Types.ObjectId.isValid(params.releaseId)) {
    throw new Error('Invalid release ID.')
  }
  const release = await AppRelease.findById(params.releaseId).lean()
  if (!release || release.status !== 'published') {
    throw new Error('Campaigns can only target a published release.')
  }

  const targetUserObjectIds =
    params.targetScope === 'selected'
      ? (params.targetUserIds ?? [])
          .filter((id) => mongoose.Types.ObjectId.isValid(id))
          .map((id) => new mongoose.Types.ObjectId(id))
      : []

  if (params.targetScope === 'selected' && targetUserObjectIds.length === 0) {
    throw new Error('Select at least one valid user for a targeted update campaign.')
  }

  const now = new Date()
  const intervalMinutes = Math.max(15, Math.min(1440, params.reminderIntervalMinutes ?? 120))

  const campaign = await AppUpdateCampaign.create({
    platform: release.platform,
    releaseId: release._id,
    targetVersion: release.version,
    buildNumber: release.buildNumber,
    title: release.title,
    releaseNotes: release.releaseNotes,
    priority: params.priority ?? (release.mandatory ? 'high' : 'normal'),
    mandatory: params.mandatory ?? release.mandatory,
    targetScope: params.targetScope,
    targetUserIds: targetUserObjectIds,
    status: 'active',
    reminderIntervalMinutes: intervalMinutes,
    maxRemindersPerDevice: 12,
    createdByAdminId: params.adminId,
    createdByName: params.adminName,
    startedAt: now,
  })

  const deviceFilter: Record<string, unknown> = { platform: release.platform }
  if (params.targetScope === 'selected') {
    deviceFilter.userId = { $in: targetUserObjectIds }
  }

  const devices = await AppDeviceInstallation.find(deviceFilter)
  const userDocs = await User.find({
    _id: { $in: devices.map((d) => d.userId) },
  })
    .select('_id timezone notificationPreferences')
    .lean()
  const userMap = new Map(userDocs.map((u) => [String(u._id), u]))

  let eligibleDevices = 0
  let notificationsSent = 0
  let notificationsFailed = 0

  for (const inst of devices) {
    if (compareSemver(inst.installedVersion, release.version) >= 0) {
      await AppDeviceInstallation.updateOne(
        { _id: inst._id },
        {
          $set: {
            activeCampaignId: campaign._id,
            targetVersion: release.version,
            requestStatus: 'installed',
            installStatus: 'installed',
            nextReminderDueAt: null,
          },
        },
      )
      continue
    }

    eligibleDevices += 1
    await AppDeviceInstallation.updateOne(
      { _id: inst._id },
      {
        $set: {
          activeCampaignId: campaign._id,
          targetVersion: release.version,
          requestStatus: 'requested',
          installStatus: 'none',
          reminderCount: 0,
          reminderFailureCount: 0,
          reminderDeadLettered: false,
          nextReminderDueAt: now,
        },
      },
    )

    const user = userMap.get(String(inst.userId))
    const systemUpdatesEnabled = user?.notificationPreferences?.systemUpdates !== false
    if (!campaign.mandatory && !systemUpdatesEnabled) {
      continue
    }

    const res = await sendCampaignReminderToDevice({
      campaign,
      inst,
      now,
      timezone: user?.timezone,
    })
    if (res.sent) notificationsSent += 1
    if (res.failed) notificationsFailed += 1
  }

  return { campaign, eligibleDevices, notificationsSent, notificationsFailed }
}

export async function runUpdateCampaignReminders(now = new Date()): Promise<{
  campaignsChecked: number
  remindersSent: number
  remindersSkipped: number
  remindersFailed: number
  markedInstalled: number
}> {
  const activeCampaigns = await AppUpdateCampaign.find({ status: 'active' })
  let remindersSent = 0
  let remindersSkipped = 0
  let remindersFailed = 0
  let markedInstalled = 0

  for (const campaign of activeCampaigns) {
    const filter: Record<string, unknown> = { platform: campaign.platform }
    if (campaign.targetScope === 'selected' && campaign.targetUserIds.length > 0) {
      filter.userId = { $in: campaign.targetUserIds }
    }

    const devices = await AppDeviceInstallation.find(filter)
    const userDocs = await User.find({
      _id: { $in: devices.map((d) => d.userId) },
    })
      .select('_id timezone notificationPreferences')
      .lean()
    const userMap = new Map(userDocs.map((u) => [String(u._id), u]))

    let stillPending = 0
    for (const inst of devices) {
      if (compareSemver(inst.installedVersion, campaign.targetVersion) >= 0) {
        if (inst.requestStatus !== 'installed' || inst.nextReminderDueAt) {
          await AppDeviceInstallation.updateOne(
            { _id: inst._id },
            {
              $set: {
                requestStatus: 'installed',
                installStatus: 'installed',
                nextReminderDueAt: null,
                reminderFailureCount: 0,
                reminderDeadLettered: false,
              },
            },
          )
          markedInstalled += 1
        }
        continue
      }

      stillPending += 1
      if (inst.reminderDeadLettered || (inst.reminderCount ?? 0) >= campaign.maxRemindersPerDevice) {
        remindersSkipped += 1
        continue
      }

      const lastSent = inst.lastReminderSentAt ? new Date(inst.lastReminderSentAt) : null
      const intervalMs = Math.max(15, campaign.reminderIntervalMinutes || 120) * 60 * 1000
      const dueAt =
        inst.nextReminderDueAt
          ? new Date(inst.nextReminderDueAt)
          : lastSent
            ? new Date(lastSent.getTime() + intervalMs)
            : now

      if (now < dueAt) {
        remindersSkipped += 1
        continue
      }

      const user = userMap.get(String(inst.userId))
      if (!campaign.mandatory && user?.notificationPreferences?.systemUpdates === false) {
        remindersSkipped += 1
        continue
      }

      const res = await sendCampaignReminderToDevice({
        campaign,
        inst,
        now,
        timezone: user?.timezone,
      })
      if (res.sent) remindersSent += 1
      else if (res.failed) remindersFailed += 1
      else remindersSkipped += 1
    }

    if (devices.length > 0 && stillPending === 0) {
      campaign.status = 'completed'
      campaign.completedAt = now
      await campaign.save()
    }
  }

  return {
    campaignsChecked: activeCampaigns.length,
    remindersSent,
    remindersSkipped,
    remindersFailed,
    markedInstalled,
  }
}

export async function transitionUpdateCampaign(params: {
  campaignId: string
  action: 'pause' | 'resume' | 'disable'
}): Promise<IAppUpdateCampaign> {
  if (!mongoose.Types.ObjectId.isValid(params.campaignId)) {
    throw new Error('Invalid campaign ID.')
  }
  const campaign = await AppUpdateCampaign.findById(params.campaignId)
  if (!campaign) {
    throw new Error('Campaign not found.')
  }
  const now = new Date()
  if (params.action === 'pause') {
    campaign.status = 'paused'
    campaign.pausedAt = now
  } else if (params.action === 'resume') {
    campaign.status = 'active'
    campaign.pausedAt = null
  } else {
    campaign.status = 'disabled'
    campaign.disabledAt = now
    await AppDeviceInstallation.updateMany(
      { activeCampaignId: campaign._id },
      { $set: { nextReminderDueAt: null } },
    )
  }
  await campaign.save()
  return campaign
}

export async function getAdminCampaignsDashboard(platformFilter?: ReleasePlatform) {
  const campaignQuery = platformFilter ? { platform: platformFilter } : {}
  const deviceQuery = platformFilter ? { platform: platformFilter } : {}

  const [campaigns, devices] = await Promise.all([
    AppUpdateCampaign.find(campaignQuery).sort({ createdAt: -1 }).limit(30).lean(),
    AppDeviceInstallation.find(deviceQuery)
      .sort({ lastSeenAt: -1, lastCheckedAt: -1 })
      .limit(200)
      .lean(),
  ])

  const userIds = Array.from(new Set(devices.map((d) => String(d.userId)))).map(
    (id) => new mongoose.Types.ObjectId(id),
  )
  const users = await User.find({ _id: { $in: userIds } })
    .select('_id name email publicId')
    .lean()
  const userMap = new Map(users.map((u) => [String(u._id), u]))

  const computeMetrics = (platform?: ReleasePlatform) => {
    const subset = platform ? devices.filter((d) => d.platform === platform) : devices
    const totalEligible = subset.length
    const requestsSent = subset.filter((d) => d.requestStatus && d.requestStatus !== 'none').length
    const notificationsDelivered = subset.filter((d) => d.notificationDeliveredAt || d.notificationDeliveryStatus === 'sent').length
    const notificationsOpened = subset.filter((d) => Boolean(d.notificationOpenedAt)).length
    const downloadsStarted = subset.filter((d) => Boolean(d.lastDownloadedAt)).length
    const downloadsCompleted = subset.filter((d) => d.lastDownloadStatus === 'succeeded').length
    const installationsCompleted = subset.filter((d) => d.installStatus === 'installed' || d.requestStatus === 'installed').length
    const installationFailures = subset.filter((d) => d.installStatus === 'failed').length
    const outdatedDevices = subset.filter((d) => {
      const target = d.targetVersion || d.latestAvailableVersion
      return Boolean(target && compareSemver(d.installedVersion, target) < 0)
    }).length
    const pendingDevices = Math.max(0, totalEligible - installationsCompleted)
    const completionPct =
      totalEligible > 0 ? Math.round((installationsCompleted / totalEligible) * 100) : 0

    return {
      totalEligible,
      requestsSent,
      notificationsDelivered,
      notificationsOpened,
      downloadsStarted,
      downloadsCompleted,
      installationsCompleted,
      installationFailures,
      pendingDevices,
      outdatedDevices,
      completionPct,
    }
  }

  return {
    campaigns: campaigns.map((c) => ({
      _id: String(c._id),
      platform: c.platform,
      targetVersion: c.targetVersion,
      buildNumber: c.buildNumber,
      title: c.title,
      priority: c.priority,
      mandatory: c.mandatory,
      targetScope: c.targetScope,
      targetUserCount: c.targetUserIds.length,
      status: c.status,
      reminderIntervalMinutes: c.reminderIntervalMinutes,
      createdByName: c.createdByName,
      startedAt: new Date(c.startedAt).toISOString(),
    })),
    metrics: {
      overall: computeMetrics(),
      windows: computeMetrics('windows'),
      android: computeMetrics('android'),
    },
    devices: devices.map((d) => {
      const u = userMap.get(String(d.userId))
      return {
        _id: String(d._id),
        deviceId: d.deviceId,
        platform: d.platform,
        userId: String(d.userId),
        userName: u?.name ?? 'User',
        userEmail: u?.email ?? '',
        lifeFlowId: d.lifeFlowId || u?.publicId || '',
        installedVersion: d.installedVersion,
        targetVersion: d.targetVersion ?? d.latestAvailableVersion ?? null,
        requestStatus: d.requestStatus ?? 'none',
        downloadStatus: d.lastDownloadStatus ?? 'none',
        installStatus: d.installStatus ?? 'none',
        notificationDeliveryStatus: d.notificationDeliveryStatus,
        notificationOpenedAt: d.notificationOpenedAt ? new Date(d.notificationOpenedAt).toISOString() : null,
        lastReminderSentAt: d.lastReminderSentAt ? new Date(d.lastReminderSentAt).toISOString() : null,
        reminderCount: d.reminderCount ?? 0,
        lastSeenAt: new Date(d.lastSeenAt || d.lastCheckedAt).toISOString(),
        failureReason: d.lastInstallFailureReason ?? d.lastDownloadError ?? null,
      }
    }),
  }
}

export { TWO_HOURS_MS }
