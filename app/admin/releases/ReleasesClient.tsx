'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  Download,
  RefreshCw,
  RotateCcw,
  CheckCircle2,
  AlertTriangle,
  Smartphone,
  Monitor,
  Bell,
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
  status: 'published' | 'rolled_back'
  publishedByName: string
  notificationsSentCount: number
  notificationsFailedCount: number
}

interface AdoptionRow {
  platform: 'windows' | 'android'
  version: string
  installedDevices: number
}

interface ReleaseStats {
  totalInstallations: number
  updatesAvailableCount: number
  notifSent: number
  notifFailed: number
  deliverySuccessRate: number
  downloadsCount: number
  completedUpdatesCount: number
  updateCompletionRate: number
  lastCheckAt: string | null
}

export function ReleasesClient({ adminRole }: { adminRole: AdminRole }) {
  const { success, error: toastError } = useToast()
  const canPublish = adminRole === 'super_admin' || adminRole === 'admin'

  const [loading, setLoading] = useState(true)
  const [publishing, setPublishing] = useState(false)
  const [releases, setReleases] = useState<ReleaseRow[]>([])
  const [adoptionTable, setAdoptionTable] = useState<AdoptionRow[]>([])
  const [stats, setStats] = useState<ReleaseStats | null>(null)

  const [target, setTarget] = useState<'windows' | 'android' | 'both'>('both')
  const [version, setVersion] = useState('0.5.0')
  const [buildNumber, setBuildNumber] = useState('7')
  const [title, setTitle] = useState('LifeFlow v0.5.0')
  const [releaseNotes, setReleaseNotes] = useState(
    [
      'Improved LifeFlow AI conversations.',
      'Continuous multi-message conversations.',
      'Better chat history management.',
      '30-day automatic chat deletion.',
      'UI and performance improvements.',
    ].join('\n'),
  )
  const [windowsUrl, setWindowsUrl] = useState(
    'https://github.com/SrujanKindikeri/LifeFlow/releases/latest/download/LifeFlow-Setup.exe',
  )
  const [androidUrl, setAndroidUrl] = useState(
    'https://github.com/SrujanKindikeri/LifeFlow/releases/latest/download/LifeFlow-v0.5.0-release.apk',
  )
  const [minimumSupportedVersion, setMinimumSupportedVersion] = useState('0.1.0')
  const [mandatory, setMandatory] = useState(false)
  const [mandatoryReason, setMandatoryReason] = useState('')

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/admin/releases', { cache: 'no-store' })
      if (!res.ok) {
        toastError('Failed to load release dashboard.')
        return
      }
      const data = (await res.json()) as {
        releases: ReleaseRow[]
        adoptionTable: AdoptionRow[]
        stats: ReleaseStats
      }
      setReleases(data.releases ?? [])
      setAdoptionTable(data.adoptionTable ?? [])
      setStats(data.stats ?? null)
    } catch {
      toastError('Network error loading release dashboard.')
    } finally {
      setLoading(false)
    }
  }, [toastError])

  useEffect(() => {
    void loadDashboard()
  }, [loadDashboard])

  const handlePublish = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canPublish || publishing) return
    setPublishing(true)
    try {
      const res = await fetch('/api/admin/releases', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          target,
          version,
          buildNumber: Number(buildNumber || 1),
          title,
          releaseNotes,
          windowsUrl: target === 'android' ? undefined : windowsUrl,
          androidUrl: target === 'windows' ? undefined : androidUrl,
          minimumSupportedVersion,
          mandatory,
          mandatoryReason: mandatory ? mandatoryReason : undefined,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        releases?: ReleaseRow[]
        adoptionTable?: AdoptionRow[]
        stats?: ReleaseStats
      }
      if (!res.ok) {
        toastError(data.error || 'Failed to publish release.')
        return
      }
      setReleases(data.releases ?? [])
      setAdoptionTable(data.adoptionTable ?? [])
      setStats(data.stats ?? null)
      success(`Published v${version} (${target}) and notified registered devices.`)
    } catch {
      toastError('Network error publishing release.')
    } finally {
      setPublishing(false)
    }
  }

  const handleRollback = async (releaseId: string) => {
    if (!canPublish) return
    try {
      const res = await fetch('/api/admin/releases', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'rollback', releaseId }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        error?: string
        releases?: ReleaseRow[]
        adoptionTable?: AdoptionRow[]
        stats?: ReleaseStats
      }
      if (!res.ok) {
        toastError(data.error || 'Failed to roll back release.')
        return
      }
      setReleases(data.releases ?? [])
      setAdoptionTable(data.adoptionTable ?? [])
      setStats(data.stats ?? null)
      success('Release rolled back.')
    } catch {
      toastError('Failed to roll back release.')
    }
  }

  return (
    <div className="space-y-6 max-w-6xl">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-900">
            Centralized Desktop & Android Releases
          </h2>
          <p className="text-xs text-slate-500">
            Publish platform-specific updates, notify registered devices, and monitor live version adoption.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadDashboard()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium bg-white border border-slate-200 text-slate-700 hover:bg-slate-50"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
          Refresh
        </button>
      </div>

      {/* Live Adoption KPIs */}
      {stats && (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">Registered Devices</div>
            <div className="text-xl font-bold text-slate-900 mt-0.5">
              {stats.totalInstallations}
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">Updates Available</div>
            <div className="text-xl font-bold text-blue-600 mt-0.5">
              {stats.updatesAvailableCount}
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">Notif Delivery</div>
            <div className="text-xl font-bold text-emerald-600 mt-0.5">
              {stats.deliverySuccessRate}%
            </div>
            <div className="text-[10px] text-slate-400">
              {stats.notifSent} sent · {stats.notifFailed} failed
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">Update Downloads</div>
            <div className="text-xl font-bold text-slate-900 mt-0.5">
              {stats.downloadsCount}
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">Completion Rate</div>
            <div className="text-xl font-bold text-slate-900 mt-0.5">
              {stats.updateCompletionRate}%
            </div>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200/80 p-3.5">
            <div className="text-[11px] text-slate-500">Last Version Check</div>
            <div className="text-xs font-semibold text-slate-800 mt-1.5">
              {stats.lastCheckAt
                ? new Date(stats.lastCheckAt).toLocaleString()
                : 'No checks yet'}
            </div>
          </div>
        </div>
      )}

      {/* Version Adoption Table */}
      <div className="rounded-2xl bg-white border border-slate-200/80 p-4">
        <h3 className="text-sm font-semibold text-slate-900 mb-3">
          Version Adoption by Platform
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

      {/* Publish Release Form */}
      {canPublish && (
        <form
          onSubmit={handlePublish}
          className="rounded-2xl bg-white border border-slate-200/80 p-4 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Download size={16} className="text-blue-600" />
            <h3 className="text-sm font-semibold text-slate-900">Publish New Release</h3>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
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
                Version
              </label>
              <input
                value={version}
                onChange={(e) => setVersion(e.target.value)}
                placeholder="0.5.0"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Build Number
              </label>
              <input
                type="number"
                min={1}
                value={buildNumber}
                onChange={(e) => setBuildNumber(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Minimum Supported
              </label>
              <input
                value={minimumSupportedVersion}
                onChange={(e) => setMinimumSupportedVersion(e.target.value)}
                placeholder="0.1.0"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                required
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
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                required
              />
            </div>
            <div className="flex items-end gap-4 pb-1">
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={mandatory}
                  onChange={(e) => setMandatory(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Mandatory Update (Security / Breaking)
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
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Windows Installer Download URL (.exe)
              </label>
              <input
                value={windowsUrl}
                onChange={(e) => setWindowsUrl(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                required
              />
            </div>
          )}

          {target !== 'windows' && (
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">
                Android APK Download URL (.apk)
              </label>
              <input
                value={androidUrl}
                onChange={(e) => setAndroidUrl(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                required
              />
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
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
            />
          </div>

          <button
            type="submit"
            disabled={publishing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60"
          >
            <Bell size={14} />
            {publishing ? 'Publishing & Notifying...' : 'Publish Release & Notify Devices'}
          </button>
        </form>
      )}

      {/* Published Releases History */}
      <div className="rounded-2xl bg-white border border-slate-200/80 p-4">
        <h3 className="text-sm font-semibold text-slate-900 mb-3">Release History</h3>
        {releases.length === 0 ? (
          <p className="text-xs text-slate-500 py-4">No releases published yet.</p>
        ) : (
          <div className="space-y-3">
            {releases.map((rel) => (
              <div
                key={rel._id}
                className="rounded-xl border border-slate-200/80 p-3 flex flex-col md:flex-row md:items-center justify-between gap-3"
              >
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-100 text-slate-800 capitalize">
                      {rel.platform}
                    </span>
                    <span className="text-xs font-bold text-slate-900">
                      {rel.title} (v{rel.version} · build {rel.buildNumber})
                    </span>
                    {rel.mandatory && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                        <AlertTriangle size={11} /> Mandatory
                      </span>
                    )}
                    <span
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                        rel.status === 'published'
                          ? 'bg-emerald-50 text-emerald-700'
                          : 'bg-rose-50 text-rose-700'
                      }`}
                    >
                      <CheckCircle2 size={11} /> {rel.status}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Published {new Date(rel.releaseDate).toLocaleString()} by {rel.publishedByName} ·
                    Notified: {rel.notificationsSentCount} sent, {rel.notificationsFailedCount} failed
                  </div>
                </div>

                {canPublish && rel.status === 'published' && (
                  <button
                    type="button"
                    onClick={() => void handleRollback(rel._id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-medium border border-rose-200 text-rose-700 hover:bg-rose-50 shrink-0"
                  >
                    <RotateCcw size={13} />
                    Rollback
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
