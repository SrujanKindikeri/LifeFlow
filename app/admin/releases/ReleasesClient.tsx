'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Download,
  Edit3,
  EyeOff,
  FileText,
  Monitor,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import type { AdminRole } from '@/models/AdminUser'

interface ReleaseRow {
  _id: string
  platform: 'windows' | 'android'
  version: string
  buildNumber: number
  title: string
  releaseNotes: string[]
  releaseDate: string
  downloadUrl: string
  minimumSupportedVersion: string
  mandatory: boolean
  mandatoryReason?: string | null
  status: 'draft' | 'published' | 'disabled' | 'rolled_back'
  sha256?: string | null
  sha512?: string | null
  fileSizeBytes?: number | null
  applicationId?: string | null
  signingCertSha256?: string | null
  artifactVerificationStatus?: 'unverified' | 'verified' | 'failed'
  artifactVerifiedAt?: string | null
  artifactVerificationError?: string | null
  publishedByName: string
  updatedByName?: string | null
  notificationsSentCount: number
  notificationsFailedCount: number
}

interface PlatformMetrics {
  totalDevices: number
  onLatestCount: number
  onOlderCount: number
  updateChecksCount: number
  downloadStartedCount: number
  downloadSucceededCount: number
  downloadFailedCount: number
  installCompletedCount: number
}

interface PlatformSection {
  latestPublishedVersion: string | null
  activeRelease: ReleaseRow | null
  releases: ReleaseRow[]
  metrics: PlatformMetrics
}

interface AdoptionRow {
  platform: 'windows' | 'android'
  version: string
  installedDevices: number
}

interface ReleaseStats {
  totalInstallations: number
  onLatestCount: number
  onOlderCount: number
  totalChecksCount: number
  updatesAvailableCount: number
  notifSent: number
  notifFailed: number
  deliverySuccessRate: number
  downloadsCount: number
  downloadSucceededCount: number
  downloadFailedCount: number
  completedUpdatesCount: number
  updateCompletionRate: number
  lastCheckAt: string | null
}

interface DashboardResponse {
  releases: ReleaseRow[]
  platforms?: {
    windows: PlatformSection
    android: PlatformSection
  }
  adoptionTable: AdoptionRow[]
  stats: ReleaseStats
}

interface CampaignMetricsSummary {
  totalEligible: number
  requestsSent: number
  notificationsDelivered: number
  notificationsOpened: number
  downloadsStarted: number
  downloadsCompleted: number
  installationsCompleted: number
  installationFailures: number
  pendingDevices: number
  outdatedDevices: number
  completionPct: number
}

interface CampaignRow {
  _id: string
  platform: 'windows' | 'android'
  targetVersion: string
  buildNumber: number
  title: string
  priority: 'normal' | 'high' | 'urgent'
  mandatory: boolean
  targetScope: 'all' | 'selected'
  targetUserCount: number
  status: 'active' | 'paused' | 'disabled' | 'completed'
  reminderIntervalMinutes: number
  createdByName: string
  startedAt: string
}

interface CampaignDeviceRow {
  _id: string
  deviceId: string
  platform: 'windows' | 'android'
  userId: string
  userName: string
  userEmail: string
  lifeFlowId: string
  installedVersion: string
  targetVersion: string | null
  requestStatus: string
  downloadStatus: string
  installStatus: string
  notificationDeliveryStatus: string
  notificationOpenedAt: string | null
  lastReminderSentAt: string | null
  reminderCount: number
  lastSeenAt: string
  failureReason: string | null
}

interface CampaignsDashboardResponse {
  campaigns: CampaignRow[]
  metrics: {
    overall: CampaignMetricsSummary
    windows: CampaignMetricsSummary
    android: CampaignMetricsSummary
  }
  devices: CampaignDeviceRow[]
}

function statusBadgeClass(status: ReleaseRow['status']) {
  if (status === 'published') return 'bg-emerald-50 text-emerald-700 border border-emerald-200'
  if (status === 'draft') return 'bg-slate-100 text-slate-700 border border-slate-200'
  if (status === 'disabled') return 'bg-amber-50 text-amber-700 border border-amber-200'
  return 'bg-rose-50 text-rose-700 border border-rose-200'
}

function formatBytes(bytes?: number | null): string | null {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return null
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export function ReleasesClient({ adminRole }: { adminRole: AdminRole }) {
  const { success, error: toastError } = useToast()
  const canPublish = adminRole === 'super_admin' || adminRole === 'admin'

  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [verifyingUrl, setVerifyingUrl] = useState<'windows' | 'android' | null>(null)
  const [releases, setReleases] = useState<ReleaseRow[]>([])
  const [platforms, setPlatforms] = useState<DashboardResponse['platforms']>()
  const [adoptionTable, setAdoptionTable] = useState<AdoptionRow[]>([])
  const [stats, setStats] = useState<ReleaseStats | null>(null)
  const [platformTab, setPlatformTab] = useState<'all' | 'windows' | 'android'>('all')
  const [campaignsData, setCampaignsData] = useState<CampaignsDashboardResponse | null>(null)
  const [campaignReleaseId, setCampaignReleaseId] = useState('')
  const [campaignScope, setCampaignScope] = useState<'all' | 'selected'>('all')
  const [campaignUserIds, setCampaignUserIds] = useState('')
  const [campaignPriority, setCampaignPriority] = useState<'normal' | 'high' | 'urgent'>('high')
  const [creatingCampaign, setCreatingCampaign] = useState(false)

  // Create / Draft form state
  const [target, setTarget] = useState<'windows' | 'android' | 'both'>('both')
  const [version, setVersion] = useState('')
  const [buildNumber, setBuildNumber] = useState('10')
  const [androidBuildNumber, setAndroidBuildNumber] = useState('10')
  const [title, setTitle] = useState('')
  const [releaseNotes, setReleaseNotes] = useState('')
  const [windowsUrl, setWindowsUrl] = useState('')
  const [androidUrl, setAndroidUrl] = useState('')
  const [windowsSha512, setWindowsSha512] = useState('')
  const [androidSha256, setAndroidSha256] = useState('')
  const [applicationId, setApplicationId] = useState('com.lifeflow.app')
  const [minimumSupportedVersion, setMinimumSupportedVersion] = useState('0.4.0')
  const [mandatory, setMandatory] = useState(false)
  const [mandatoryReason, setMandatoryReason] = useState('')
  const [verifyArtifactOnPublish, setVerifyArtifactOnPublish] = useState(true)

  // Edit existing release modal state
  const [editing, setEditing] = useState<ReleaseRow | null>(null)
  const [editVersion, setEditVersion] = useState('')
  const [editBuildNumber, setEditBuildNumber] = useState('')
  const [editTitle, setEditTitle] = useState('')
  const [editUrl, setEditUrl] = useState('')
  const [editMinSupported, setEditMinSupported] = useState('')
  const [editMandatory, setEditMandatory] = useState(false)
  const [editMandatoryReason, setEditMandatoryReason] = useState('')
  const [editNotes, setEditNotes] = useState('')
  const [editSha256, setEditSha256] = useState('')
  const [editSha512, setEditSha512] = useState('')
  const [editAppId, setEditAppId] = useState('com.lifeflow.app')
  const [savingEdit, setSavingEdit] = useState(false)

  const applyDashboardData = useCallback((data: DashboardResponse) => {
    setReleases(data.releases ?? [])
    setPlatforms(data.platforms)
    setAdoptionTable(data.adoptionTable ?? [])
    setStats(data.stats ?? null)
  }, [])

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    try {
      const [res, campRes] = await Promise.all([
        fetch('/api/admin/releases', { cache: 'no-store' }),
        fetch('/api/admin/releases/campaigns', { cache: 'no-store' }).catch(() => null),
      ])
      if (!res.ok) {
        toastError('Failed to load release dashboard.')
        return
      }
      const data = (await res.json()) as DashboardResponse
      applyDashboardData(data)
      if (campRes?.ok) {
        setCampaignsData((await campRes.json()) as CampaignsDashboardResponse)
      }
    } catch {
      toastError('Network error loading release dashboard.')
    } finally {
      setLoading(false)
    }
  }, [applyDashboardData, toastError])

  useEffect(() => {
    void loadDashboard()
  }, [loadDashboard])

  const verifyUrl = async (platform: 'windows' | 'android', url: string) => {
    if (!url.trim()) {
      toastError(`Enter a ${platform} download URL first.`)
      return
    }
    setVerifyingUrl(platform)
    try {
      const res = await fetch('/api/admin/releases', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'verify_artifact', platform, url }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        contentLength?: number | null
        error?: string
      }
      if (!res.ok || !data.ok) {
        toastError(data.error || `${platform} artifact URL is not reachable.`)
        return
      }
      const sizeText = formatBytes(data.contentLength)
      success(
        `${platform} artifact verified${sizeText ? ` (${sizeText})` : ''}.`,
      )
    } catch {
      toastError(`Network error verifying ${platform} artifact URL.`)
    } finally {
      setVerifyingUrl(null)
    }
  }

  const submitRelease = async (mode: 'draft' | 'published') => {
    if (!canPublish || submitting) return
    if (!version.trim()) {
      toastError('Version is required (e.g. 0.5.3).')
      return
    }
    setSubmitting(true)
    try {
      const res = await fetch('/api/admin/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          version,
          buildNumber: Number(buildNumber || 1),
          androidBuildNumber: Number(androidBuildNumber || buildNumber || 1),
          title: title.trim() || `LifeFlow v${version.trim().replace(/^v/i, '')}`,
          releaseNotes,
          windowsUrl: target === 'android' ? undefined : windowsUrl,
          androidUrl: target === 'windows' ? undefined : androidUrl,
          windowsSha512: target === 'android' || !windowsSha512.trim() ? undefined : windowsSha512,
          androidSha256: target === 'windows' || !androidSha256.trim() ? undefined : androidSha256,
          applicationId: target === 'windows' ? undefined : applicationId,
          minimumSupportedVersion,
          mandatory,
          mandatoryReason: mandatory ? mandatoryReason : undefined,
          status: mode,
          verifyArtifact: mode === 'published' && verifyArtifactOnPublish,
          preventDuplicates: true,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as Partial<DashboardResponse> & {
        error?: string
      }
      if (!res.ok) {
        toastError(data.error || `Failed to ${mode === 'draft' ? 'save draft' : 'publish release'}.`)
        return
      }
      applyDashboardData(data as DashboardResponse)
      success(
        mode === 'draft'
          ? `Saved draft v${version} (${target}).`
          : `Published v${version} (${target}) and notified registered devices.`,
      )
      setVersion('')
      setTitle('')
      setReleaseNotes('')
      setWindowsSha512('')
      setAndroidSha256('')
      setMandatoryReason('')
    } catch {
      toastError('Network error saving release.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleLifecycleAction = async (
    releaseId: string,
    action: 'publish' | 'unpublish' | 'disable' | 'rollback',
  ) => {
    if (!canPublish) return
    try {
      const res = await fetch('/api/admin/releases', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action,
          releaseId,
          verifyArtifact: action === 'publish' && verifyArtifactOnPublish,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as Partial<DashboardResponse> & {
        error?: string
      }
      if (!res.ok) {
        toastError(data.error || `Failed to ${action} release.`)
        return
      }
      applyDashboardData(data as DashboardResponse)
      const label =
        action === 'publish'
          ? 'Release published.'
          : action === 'unpublish'
            ? 'Release moved to draft.'
            : action === 'disable'
              ? 'Release disabled.'
              : 'Release rolled back.'
      success(label)
    } catch {
      toastError(`Failed to ${action} release.`)
    }
  }

  const openEditModal = (rel: ReleaseRow) => {
    setEditing(rel)
    setEditVersion(rel.version)
    setEditBuildNumber(String(rel.buildNumber))
    setEditTitle(rel.title)
    setEditUrl(rel.downloadUrl)
    setEditMinSupported(rel.minimumSupportedVersion)
    setEditMandatory(rel.mandatory)
    setEditMandatoryReason(rel.mandatoryReason ?? '')
    setEditNotes(rel.releaseNotes.join('\n'))
    setEditSha256(rel.sha256 ?? '')
    setEditSha512(rel.sha512 ?? '')
    setEditAppId(rel.applicationId ?? 'com.lifeflow.app')
  }

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!editing || !canPublish || savingEdit) return
    setSavingEdit(true)
    try {
      const res = await fetch('/api/admin/releases', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'edit',
          releaseId: editing._id,
          version: editVersion,
          buildNumber: Number(editBuildNumber || 1),
          title: editTitle,
          downloadUrl: editUrl,
          minimumSupportedVersion: editMinSupported,
          mandatory: editMandatory,
          mandatoryReason: editMandatory ? editMandatoryReason : '',
          releaseNotes: editNotes,
          sha256: editSha256,
          sha512: editSha512,
          applicationId: editing.platform === 'android' ? editAppId : undefined,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as Partial<DashboardResponse> & {
        error?: string
      }
      if (!res.ok) {
        toastError(data.error || 'Failed to save release changes.')
        return
      }
      applyDashboardData(data as DashboardResponse)
      setEditing(null)
      success('Release updated.')
    } catch {
      toastError('Network error updating release.')
    } finally {
      setSavingEdit(false)
    }
  }

  const handleCreateCampaign = async () => {
    if (!campaignReleaseId || creatingCampaign) return
    setCreatingCampaign(true)
    try {
      const targetUserIds = campaignScope === 'selected'
        ? campaignUserIds.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
        : []
      const res = await fetch('/api/admin/releases/campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          releaseId: campaignReleaseId,
          targetScope: campaignScope,
          targetUserIds,
          priority: campaignPriority,
          reminderIntervalMinutes: 120,
        }),
      })
      const json = (await res.json().catch(() => ({}))) as CampaignsDashboardResponse & {
        error?: string
        eligibleDevices?: number
        notificationsSent?: number
      }
      if (!res.ok) {
        toastError(json.error || 'Failed to launch update campaign.')
        return
      }
      setCampaignsData(json)
      success(`Campaign started (${json.eligibleDevices ?? 0} eligible, ${json.notificationsSent ?? 0} notified).`)
    } catch {
      toastError('Network error creating campaign.')
    } finally {
      setCreatingCampaign(false)
    }
  }

  const handleCampaignAction = async (
    action: 'pause' | 'resume' | 'disable' | 'retry_notifications',
    campaignId?: string,
  ) => {
    try {
      const res = await fetch('/api/admin/releases/campaigns', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, campaignId }),
      })
      const json = (await res.json().catch(() => ({}))) as CampaignsDashboardResponse & { error?: string }
      if (!res.ok) {
        toastError(json.error || 'Campaign action failed.')
        return
      }
      setCampaignsData(json)
      success(action === 'retry_notifications' ? 'Eligible reminders processed.' : `Campaign ${action}d.`)
    } catch {
      toastError('Network error updating campaign.')
    }
  }

  const renderPlatformSection = (
    platform: 'windows' | 'android',
    section: PlatformSection | undefined,
  ) => {
    const isWindows = platform === 'windows'
    const platformReleases =
      section?.releases ?? releases.filter((r) => r.platform === platform)
    const active =
      section?.activeRelease ??
      platformReleases.find((r) => r.status === 'published') ??
      null
    const previous = platformReleases.filter((r) => !active || r._id !== active._id)
    const metrics = section?.metrics

    return (
      <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                isWindows ? 'bg-blue-50 text-blue-600' : 'bg-emerald-50 text-emerald-600'
              }`}
            >
              {isWindows ? <Monitor size={18} /> : <Smartphone size={18} />}
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {isWindows ? 'Windows Desktop Releases' : 'Android APK Releases'}
              </h3>
              <p className="text-[11px] text-slate-500">
                Latest published:{' '}
                <span className="font-mono font-semibold text-slate-800">
                  {active ? `v${active.version}` : 'None published'}
                </span>
                {active && !isWindows ? ` (versionCode ${active.buildNumber})` : ''}
              </p>
            </div>
          </div>

          {metrics && (
            <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600">
              <span>
                Latest: <strong className="text-emerald-700">{metrics.onLatestCount}</strong>
              </span>
              <span>
                Older: <strong className="text-amber-700">{metrics.onOlderCount}</strong>
              </span>
              <span>
                Checks: <strong className="text-slate-900">{metrics.updateChecksCount}</strong>
              </span>
              <span>
                Downloads:{' '}
                <strong className="text-slate-900">{metrics.downloadSucceededCount}</strong> ok /{' '}
                <strong className="text-rose-600">{metrics.downloadFailedCount}</strong> failed
              </span>
              <span>
                Installed: <strong className="text-slate-900">{metrics.installCompletedCount}</strong>
              </span>
            </div>
          )}
        </div>

        {/* Active Release Card */}
        {active ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/30 p-3.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-600 text-white">
                  Current Active Release
                </span>
                <span className="text-sm font-bold text-slate-900">
                  {active.title} (v{active.version})
                </span>
                <span className="text-[11px] font-mono text-slate-600">
                  {isWindows ? `build ${active.buildNumber}` : `versionCode ${active.buildNumber}`}
                </span>
                <span className="text-[11px] text-slate-600">
                  Min: <span className="font-mono">v{active.minimumSupportedVersion}</span>
                </span>
                {active.mandatory ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                    <AlertTriangle size={11} /> Mandatory
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-slate-100 text-slate-600">
                    Optional
                  </span>
                )}
                {active.artifactVerificationStatus === 'verified' && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-blue-50 text-blue-700 border border-blue-200">
                    <ShieldCheck size={11} /> Asset Verified
                  </span>
                )}
              </div>

              {canPublish && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openEditModal(active)}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  >
                    <Edit3 size={12} /> Edit
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLifecycleAction(active._id, 'unpublish')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                  >
                    <EyeOff size={12} /> Unpublish
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLifecycleAction(active._id, 'rollback')}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-rose-200 bg-white text-rose-700 hover:bg-rose-50"
                  >
                    <RotateCcw size={12} /> Rollback
                  </button>
                </div>
              )}
            </div>

            <div className="text-[11px] text-slate-600 break-all font-mono">
              {active.downloadUrl}
            </div>

            {active.releaseNotes.length > 0 && (
              <ul className="list-disc list-inside text-xs text-slate-700 space-y-0.5">
                {active.releaseNotes.map((note, idx) => (
                  <li key={idx}>{note}</li>
                ))}
              </ul>
            )}

            <div className="text-[11px] text-slate-500">
              Published {new Date(active.releaseDate).toLocaleString()} by {active.publishedByName} ·
              Notifications: {active.notificationsSentCount} sent, {active.notificationsFailedCount} failed
              {formatBytes(active.fileSizeBytes) ? ` · Size: ${formatBytes(active.fileSizeBytes)}` : ''}
            </div>
          </div>
        ) : (
          <p className="text-xs text-slate-500 py-2">
            No active published release for {isWindows ? 'Windows Desktop' : 'Android'}.
          </p>
        )}

        {/* Previous, Draft, Disabled, Rolled-back Releases */}
        {previous.length > 0 && (
          <div className="space-y-2">
            <h4 className="text-xs font-semibold text-slate-700">
              Previous, Draft & Inactive Releases ({previous.length})
            </h4>
            <div className="space-y-2">
              {previous.map((rel) => (
                <div
                  key={rel._id}
                  className="rounded-xl border border-slate-200/80 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs font-bold text-slate-900">
                        {rel.title} (v{rel.version} ·{' '}
                        {isWindows ? `build ${rel.buildNumber}` : `versionCode ${rel.buildNumber}`})
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold capitalize ${statusBadgeClass(
                          rel.status,
                        )}`}
                      >
                        <CheckCircle2 size={10} /> {rel.status.replace('_', ' ')}
                      </span>
                      {rel.mandatory && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                          Mandatory
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500">
                        Min v{rel.minimumSupportedVersion}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 break-all font-mono truncate">
                      {rel.downloadUrl}
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Updated {new Date(rel.releaseDate).toLocaleString()} by{' '}
                      {rel.updatedByName || rel.publishedByName}
                    </div>
                  </div>

                  {canPublish && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(rel)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-slate-200 text-slate-700 hover:bg-slate-50"
                      >
                        <Edit3 size={12} /> Edit
                      </button>
                      {rel.status !== 'published' && (
                        <button
                          type="button"
                          onClick={() => void handleLifecycleAction(rel._id, 'publish')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium bg-blue-600 text-white hover:bg-blue-700"
                        >
                          <Send size={12} /> Publish
                        </button>
                      )}
                      {rel.status === 'published' && (
                        <button
                          type="button"
                          onClick={() => void handleLifecycleAction(rel._id, 'disable')}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-medium border border-amber-200 text-amber-700 hover:bg-amber-50"
                        >
                          Disable
                        </button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}
      </section>
    )
  }

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-slate-900">
            Centralized Desktop & Android Releases
          </h2>
          <p className="text-xs text-slate-500">
            Single source of truth for Windows Desktop and Android APK updates, direct universal upgrades, and live telemetry.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-1.5 px-3 min-h-[40px] sm:min-h-0 py-1.5 rounded-xl text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 self-start sm:self-auto shrink-0"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {/* Live Adoption & Telemetry KPIs */}
      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">Registered Devices</div>
            <div className="text-xl font-bold text-slate-900 mt-0.5">
              {stats.totalInstallations}
            </div>
            <div className="text-[10px] text-slate-400">
              {stats.totalChecksCount} total checks
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">On Latest / Older</div>
            <div className="text-xl font-bold text-emerald-600 mt-0.5">
              {stats.onLatestCount}{' '}
              <span className="text-sm font-semibold text-amber-600">/ {stats.onOlderCount}</span>
            </div>
            <div className="text-[10px] text-slate-400">
              {stats.updatesAvailableCount} pending updates
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">Downloads (OK / Fail)</div>
            <div className="text-xl font-bold text-slate-900 mt-0.5">
              {stats.downloadSucceededCount}{' '}
              <span className="text-sm font-semibold text-rose-600">/ {stats.downloadFailedCount}</span>
            </div>
            <div className="text-[10px] text-slate-400">
              {stats.downloadsCount} devices started
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">Verified Installs</div>
            <div className="text-xl font-bold text-blue-600 mt-0.5">
              {stats.completedUpdatesCount}
            </div>
            <div className="text-[10px] text-slate-400">
              {stats.updateCompletionRate}% of downloaders
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">In-App Notif Delivery</div>
            <div className="text-xl font-bold text-emerald-600 mt-0.5">
              {stats.deliverySuccessRate}%
            </div>
            <div className="text-[10px] text-slate-400">
              {stats.notifSent} sent · {stats.notifFailed} failed
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">Last Version Check</div>
            <div className="text-xs font-semibold text-slate-800 mt-1.5">
              {stats.lastCheckAt ? new Date(stats.lastCheckAt).toLocaleString() : 'No checks yet'}
            </div>
          </div>
        </div>
      )}

      {/* Platform Filter Tabs */}
      <div className="inline-flex p-1 rounded-xl bg-white border border-slate-200/80 gap-1">
        {(['all', 'windows', 'android'] as const).map((tab) => (
          <button
            key={tab}
            type="button"
            onClick={() => setPlatformTab(tab)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize ${
              platformTab === tab ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-slate-50'
            }`}
          >
            {tab === 'all' ? 'All Platforms' : tab === 'windows' ? 'Windows Desktop' : 'Android APK'}
          </button>
        ))}
      </div>

      {/* Separate Platform Sections */}
      {platformTab !== 'android' && renderPlatformSection('windows', platforms?.windows)}
      {platformTab !== 'windows' && renderPlatformSection('android', platforms?.android)}

      {/* Update Campaigns & 2-Hour Reminder Tracking */}
      <section className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Update Campaigns &amp; 2-Hour Reminder Delivery
            </h3>
            <p className="text-[11px] text-slate-500">
              Track delivered, opened, downloaded, installed, and pending devices across Windows and Android.
            </p>
          </div>
          {canPublish && (
            <button
              type="button"
              onClick={() => void handleCampaignAction('retry_notifications')}
              className="px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 hover:bg-slate-50 self-start sm:self-auto"
            >
              Run Eligible 2h Reminders Now
            </button>
          )}
        </div>

        {campaignsData && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs">
              {(() => {
                const m =
                  platformTab === 'windows'
                    ? campaignsData.metrics.windows
                    : platformTab === 'android'
                      ? campaignsData.metrics.android
                      : campaignsData.metrics.overall
                return (
                  <>
                    <div className="rounded-xl border border-slate-200/80 p-3">
                      <div className="text-[10px] text-slate-500">Eligible / Outdated</div>
                      <div className="text-base font-bold text-slate-900">
                        {m.totalEligible} / <span className="text-amber-600">{m.outdatedDevices}</span>
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200/80 p-3">
                      <div className="text-[10px] text-slate-500">Delivered / Opened</div>
                      <div className="text-base font-bold text-slate-900">
                        {m.notificationsDelivered} / {m.notificationsOpened}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200/80 p-3">
                      <div className="text-[10px] text-slate-500">Downloads (Start/Done)</div>
                      <div className="text-base font-bold text-slate-900">
                        {m.downloadsStarted} / {m.downloadsCompleted}
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200/80 p-3">
                      <div className="text-[10px] text-slate-500">Installs Completed</div>
                      <div className="text-base font-bold text-emerald-600">{m.installationsCompleted}</div>
                    </div>
                    <div className="rounded-xl border border-slate-200/80 p-3">
                      <div className="text-[10px] text-slate-500">Pending / Failures</div>
                      <div className="text-base font-bold text-slate-900">
                        {m.pendingDevices} / <span className="text-rose-600">{m.installationFailures}</span>
                      </div>
                    </div>
                    <div className="rounded-xl border border-slate-200/80 p-3">
                      <div className="text-[10px] text-slate-500">Completion %</div>
                      <div className="text-base font-bold text-blue-600">{m.completionPct}%</div>
                    </div>
                  </>
                )
              })()}
            </div>

            {canPublish && (
              <div className="rounded-xl border border-slate-200/80 p-3 space-y-2.5 bg-slate-50/50">
                <div className="text-xs font-semibold text-slate-800">Send Update Request Campaign</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  <select
                    value={campaignReleaseId}
                    onChange={(e) => setCampaignReleaseId(e.target.value)}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white"
                  >
                    <option value="">Select published release…</option>
                    {releases
                      .filter((r) => r.status === 'published')
                      .map((r) => (
                        <option key={r._id} value={r._id}>
                          {r.platform} v{r.version}
                        </option>
                      ))}
                  </select>
                  <select
                    value={campaignScope}
                    onChange={(e) => setCampaignScope(e.target.value as 'all' | 'selected')}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white"
                  >
                    <option value="all">All Registered Users</option>
                    <option value="selected">Selected User IDs</option>
                  </select>
                  <select
                    value={campaignPriority}
                    onChange={(e) => setCampaignPriority(e.target.value as 'normal' | 'high' | 'urgent')}
                    className="rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white"
                  >
                    <option value="normal">Normal Priority</option>
                    <option value="high">High Priority</option>
                    <option value="urgent">Urgent / Mandatory</option>
                  </select>
                  <button
                    type="button"
                    disabled={!campaignReleaseId || creatingCampaign}
                    onClick={() => void handleCreateCampaign()}
                    className="rounded-xl px-3 py-2 text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {creatingCampaign ? 'Sending…' : 'Send Update Campaign'}
                  </button>
                </div>
                {campaignScope === 'selected' && (
                  <input
                    value={campaignUserIds}
                    onChange={(e) => setCampaignUserIds(e.target.value)}
                    placeholder="Comma-separated User ObjectIds..."
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono bg-white"
                  />
                )}
              </div>
            )}

            {campaignsData.campaigns.length > 0 && (
              <div className="space-y-2">
                {campaignsData.campaigns
                  .filter((c) => platformTab === 'all' || c.platform === platformTab)
                  .slice(0, 6)
                  .map((c) => (
                    <div
                      key={c._id}
                      className="rounded-xl border border-slate-200/80 p-3 flex flex-wrap items-center justify-between gap-2 text-xs"
                    >
                      <div>
                        <span className="font-semibold capitalize">{c.platform}</span>{' '}
                        <span className="font-mono font-bold">v{c.targetVersion}</span> ·{' '}
                        <span className="capitalize">{c.status}</span> ({c.targetScope}) · every{' '}
                        {c.reminderIntervalMinutes}m
                      </div>
                      {canPublish && c.status !== 'completed' && c.status !== 'disabled' && (
                        <div className="flex gap-1.5">
                          {c.status === 'active' ? (
                            <button
                              type="button"
                              onClick={() => void handleCampaignAction('pause', c._id)}
                              className="px-2.5 py-1 rounded-lg border border-slate-200 hover:bg-slate-50"
                            >
                              Pause
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleCampaignAction('resume', c._id)}
                              className="px-2.5 py-1 rounded-lg border border-blue-200 text-blue-700 hover:bg-blue-50"
                            >
                              Resume
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleCampaignAction('disable', c._id)}
                            className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-700 hover:bg-rose-50"
                          >
                            Disable
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
              </div>
            )}
          </>
        )}
      </section>

      {/* Installed Version Distribution Table */}
      <div className="rounded-2xl bg-white border border-slate-200/80 p-4">
        <h3 className="text-sm font-semibold text-slate-900 mb-3">
          Installed Version Distribution
        </h3>
        {adoptionTable.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">
            No registered Windows or Android installations have checked in yet.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4 font-semibold">Platform</th>
                  <th className="py-2 pr-4 font-semibold">Version</th>
                  <th className="py-2 font-semibold">Installed Devices</th>
                </tr>
              </thead>
              <tbody>
                {adoptionTable.map((row) => (
                  <tr
                    key={`${row.platform}-${row.version}`}
                    className="border-b border-slate-100 last:border-0"
                  >
                    <td className="py-2.5 pr-4 font-medium text-slate-800 flex items-center gap-1.5 capitalize">
                      {row.platform === 'windows' ? (
                        <Monitor size={14} className="text-blue-600" />
                      ) : (
                        <Smartphone size={14} className="text-emerald-600" />
                      )}
                      {row.platform}
                    </td>
                    <td className="py-2.5 pr-4 font-mono text-slate-700">{row.version}</td>
                    <td className="py-2.5 font-semibold text-slate-900">
                      {row.installedDevices}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Draft or Publish Release Form */}
      {canPublish && (
        <div className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-4">
          <div className="flex items-center gap-2">
            <Download size={16} className="text-blue-600" />
            <h3 className="text-sm font-semibold text-slate-900">
              Create Draft or Publish New Release
            </h3>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Target Platform
              </label>
              <select
                value={target}
                onChange={(e) => setTarget(e.target.value as 'windows' | 'android' | 'both')}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs bg-white"
              >
                <option value="both">Windows & Android</option>
                <option value="windows">Windows Desktop only</option>
                <option value="android">Android APK only</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Version (Semver)
              </label>
              <input
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="0.5.3"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            {target !== 'android' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Windows Build #
                </label>
                <input
                  type="number"
                  min={1}
                  value={buildNumber}
                  onChange={(e) => setBuildNumber(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
            )}
            {target !== 'windows' && (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Android versionCode
                </label>
                <input
                  type="number"
                  min={1}
                  value={androidBuildNumber}
                  onChange={(e) => setAndroidBuildNumber(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
            )}
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Minimum Supported
              </label>
              <input
                value={minimumSupportedVersion}
                onChange={(e) => setMinimumSupportedVersion(e.target.value)}
                placeholder="0.4.0"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Release Title
              </label>
              <input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="LifeFlow v0.5.3"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
            <div className="flex flex-wrap items-end gap-4 pb-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mandatory}
                  onChange={(e) => setMandatory(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Mandatory Update
              </label>
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={verifyArtifactOnPublish}
                  onChange={(e) => setVerifyArtifactOnPublish(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Verify Artifact URL Before Publishing
              </label>
            </div>
          </div>

          {mandatory && (
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Mandatory Update Explanation
              </label>
              <input
                value={mandatoryReason}
                onChange={(e) => setMandatoryReason(e.target.value)}
                placeholder="Explain why this security or compatibility update is required..."
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>
          )}

          {target !== 'android' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Windows Installer Download URL (.exe)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={windowsUrl}
                    onChange={(e) => setWindowsUrl(e.target.value)}
                    placeholder="https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.3/LifeFlow-Setup-v0.5.3.exe"
                    className="w-full min-w-0 rounded-xl border border-slate-200 px-3 py-2.5 sm:py-2 text-xs font-mono"
                  />
                  <button
                    type="button"
                    disabled={verifyingUrl === 'windows'}
                    onClick={() => void verifyUrl('windows', windowsUrl)}
                    className="px-3 py-2.5 sm:py-2 min-h-[40px] sm:min-h-0 rounded-xl text-xs font-medium border border-slate-200 hover:bg-slate-50 shrink-0"
                  >
                    {verifyingUrl === 'windows' ? 'Checking...' : 'Verify URL'}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Windows SHA-512 (optional)
                </label>
                <input
                  value={windowsSha512}
                  onChange={(e) => setWindowsSha512(e.target.value)}
                  placeholder="Optional SHA-512"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>
          )}

          {target !== 'windows' && (
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Android APK Download URL (HTTPS .apk)
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={androidUrl}
                    onChange={(e) => setAndroidUrl(e.target.value)}
                    placeholder="https://github.com/SrujanKindikeri/LifeFlow/releases/download/v0.5.3/LifeFlow-v0.5.3.apk"
                    className="w-full min-w-0 rounded-xl border border-slate-200 px-3 py-2.5 sm:py-2 text-xs font-mono"
                  />
                  <button
                    type="button"
                    disabled={verifyingUrl === 'android'}
                    onClick={() => void verifyUrl('android', androidUrl)}
                    className="px-3 py-2.5 sm:py-2 min-h-[40px] sm:min-h-0 rounded-xl text-xs font-medium border border-slate-200 hover:bg-slate-50 shrink-0"
                  >
                    {verifyingUrl === 'android' ? 'Checking...' : 'Verify URL'}
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Android SHA-256 / App ID
                </label>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={androidSha256}
                    onChange={(e) => setAndroidSha256(e.target.value)}
                    placeholder="Optional 64-hex SHA-256"
                    className="w-full min-w-0 rounded-xl border border-slate-200 px-3 py-2.5 sm:py-2 text-xs font-mono"
                  />
                  <input
                    value={applicationId}
                    onChange={(e) => setApplicationId(e.target.value)}
                    placeholder="com.lifeflow.app"
                    className="w-full sm:w-36 rounded-xl border border-slate-200 px-2.5 py-2.5 sm:py-2 text-xs font-mono"
                  />
                </div>
              </div>
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">
              Release Notes (one bullet per line)
            </label>
            <textarea
              rows={4}
              value={releaseNotes}
              onChange={(e) => setReleaseNotes(e.target.value)}
              placeholder="Improved performance&#10;Bug fixes"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitRelease('draft')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 disabled:opacity-60"
            >
              <FileText size={14} />
              Save as Draft
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitRelease('published')}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60"
            >
              <Bell size={14} />
              {submitting ? 'Publishing & Notifying...' : 'Publish Release & Notify Devices'}
            </button>
          </div>
        </div>
      )}

      {/* Edit Release Modal */}
      {editing && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit release"
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleSaveEdit}
            className="w-full max-w-xl rounded-2xl bg-white border border-slate-200 p-5 shadow-xl space-y-3 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900 capitalize">
                Edit {editing.platform} Release (v{editing.version})
              </h3>
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="p-1 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X size={16} />
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Version
                </label>
                <input
                  value={editVersion}
                  onChange={(e) => setEditVersion(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  {editing.platform === 'android' ? 'versionCode' : 'Build Number'}
                </label>
                <input
                  type="number"
                  min={1}
                  value={editBuildNumber}
                  onChange={(e) => setEditBuildNumber(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  required
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Minimum Supported
                </label>
                <input
                  value={editMinSupported}
                  onChange={(e) => setEditMinSupported(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Release Title
              </label>
              <input
                value={editTitle}
                onChange={(e) => setEditTitle(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Download URL
              </label>
              <input
                value={editUrl}
                onChange={(e) => setEditUrl(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                required
              />
            </div>

            {editing.platform === 'android' ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Android SHA-256 (optional)
                  </label>
                  <input
                    value={editSha256}
                    onChange={(e) => setEditSha256(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-medium text-slate-600 mb-1">
                    Application ID
                  </label>
                  <input
                    value={editAppId}
                    onChange={(e) => setEditAppId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Windows SHA-512 (optional)
                </label>
                <input
                  value={editSha512}
                  onChange={(e) => setEditSha512(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>
            )}

            <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={editMandatory}
                onChange={(e) => setEditMandatory(e.target.checked)}
                className="rounded border-slate-300"
              />
              Mandatory Update
            </label>

            {editMandatory && (
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Mandatory Reason
                </label>
                <input
                  value={editMandatoryReason}
                  onChange={(e) => setEditMandatoryReason(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>
            )}

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Release Notes (one bullet per line)
              </label>
              <textarea
                rows={4}
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditing(null)}
                className="px-3 py-1.5 rounded-xl text-xs font-medium border border-slate-200 text-slate-700 hover:bg-slate-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60"
              >
                <Save size={13} />
                {savingEdit ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  )
}
