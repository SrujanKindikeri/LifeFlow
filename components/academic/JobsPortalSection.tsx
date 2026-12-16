'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  Bell,
  Bookmark,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  FileText,
  MapPin,
  PlusCircle,
  Search,
  Sparkles,
} from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import type { EligibilityEvaluationResult } from '@/lib/academic/placement-eligibility'

export interface PlacementOpportunityRow {
  _id: string
  companyName: string
  companyLogoUrl?: string
  companyWebsite?: string
  title: string
  description: string
  roleCategory: string
  location: string
  workMode: string
  employmentType: string
  ctcDisplay?: string
  minCgpa?: number | null
  eligibleDegrees: string[]
  eligibleBranches: string[]
  eligibleGraduationYears: number[]
  requiredSkills: string[]
  selectionProcess: string[]
  applicationDeadline?: string | null
  driveDate?: string | null
  publishedAt?: string | null
  createdAt?: string | null
  applicationMethod?: 'external' | 'internal' | 'email'
  applicationUrl?: string
  supportingDocuments: Array<{ id?: string; title?: string; name?: string; url: string }>
  announcements: Array<{ id: string; title: string; message: string; createdAt: string }>
  status: string
  isNew?: boolean
  viewedAt?: string | null
  eligibility: EligibilityEvaluationResult
  application?: {
    _id: string
    status: string
    saved: boolean
    appliedAt?: string
    adminRemarks?: string
  } | null
}

type JobFilterMode =
  | 'all'
  | 'internship'
  | 'full_time'
  | 'eligible'
  | 'upcoming_drives'
  | 'closing_soon'
  | 'expired'

const ELIGIBILITY_BADGE = {
  eligible: { label: 'Eligible', cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300', Icon: CheckCircle2 },
  not_eligible: { label: 'Not Eligible', cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-300', Icon: AlertTriangle },
  needs_verification: { label: 'Needs Verification', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300', Icon: Clock },
}

const FILTER_TABS: Array<{ id: JobFilterMode; label: string }> = [
  { id: 'all', label: 'All Jobs' },
  { id: 'eligible', label: 'Eligible Jobs' },
  { id: 'internship', label: 'Internships' },
  { id: 'full_time', label: 'Full-time Jobs' },
  { id: 'upcoming_drives', label: 'Upcoming Drives' },
  { id: 'closing_soon', label: 'Closing Soon' },
  { id: 'expired', label: 'Expired' },
]

export function JobsPortalSection({
  onUnreadCountChange,
  onNavigateToTracking,
}: {
  onUnreadCountChange?: (count: number) => void
  onNavigateToTracking?: () => void
}) {
  const { success, error: toastError } = useToast()
  const [opportunities, setOpportunities] = useState<PlacementOpportunityRow[]>([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [filterMode, setFilterMode] = useState<JobFilterMode>('all')
  const [workModeFilter, setWorkModeFilter] = useState<string>('all')
  const [savedOnly, setSavedOnly] = useState(false)
  const [sortBy, setSortBy] = useState<string>('newest')
  const [submittingId, setSubmittingId] = useState<string | null>(null)
  const [externalConfirmOpp, setExternalConfirmOpp] = useState<PlacementOpportunityRow | null>(null)
  const [nowMs, setNowMs] = useState<number>(0)

  useEffect(() => {
    setNowMs(Date.now())
  }, [opportunities])

  const loadOpportunities = useCallback(async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams()
      if (search.trim()) params.set('q', search.trim())
      if (filterMode === 'eligible') {
        params.set('eligibility', 'eligible')
      } else {
        params.set('eligibility', 'all')
      }
      if (filterMode === 'internship') params.set('employmentType', 'internship')
      if (filterMode === 'full_time') params.set('employmentType', 'full_time')
      if (filterMode === 'upcoming_drives') params.set('deadline', 'upcoming_drives')
      if (filterMode === 'closing_soon') params.set('deadline', 'upcoming_7d')
      if (filterMode === 'expired') params.set('deadline', 'expired')
      if (workModeFilter !== 'all') params.set('workMode', workModeFilter)
      if (savedOnly) params.set('saved', 'true')
      params.set('sort', sortBy)

      const res = await fetch(`/api/academic/placement?${params.toString()}`, { cache: 'no-store' })
      if (!res.ok) {
        setOpportunities([])
        return
      }
      const data = await res.json()
      const list = (data.opportunities ?? []) as PlacementOpportunityRow[]
      const unread = Number(data.unreadCount ?? 0)
      setOpportunities(list)
      setUnreadCount(unread)
      onUnreadCountChange?.(unread)
    } catch {
      setOpportunities([])
    } finally {
      setLoading(false)
    }
  }, [search, filterMode, workModeFilter, savedOnly, sortBy, onUnreadCountChange])

  useEffect(() => {
    void loadOpportunities()
  }, [loadOpportunities])

  const markViewed = async (opportunityId: string) => {
    try {
      await fetch('/api/academic/placement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ opportunityId, action: 'mark_viewed' }),
      })
      setOpportunities((prev) =>
        prev.map((o) => (o._id === opportunityId ? { ...o, isNew: false, viewedAt: new Date().toISOString() } : o)),
      )
      setUnreadCount((c) => {
        const next = Math.max(0, c - 1)
        onUnreadCountChange?.(next)
        return next
      })
    } catch {
      // silent
    }
  }

  const runAction = async (opportunityId: string, action: 'save' | 'unsave' | 'track') => {
    setSubmittingId(opportunityId)
    try {
      const res = await fetch('/api/academic/placement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ opportunityId, action }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Action failed')
      success(
        action === 'save'
          ? 'Job saved'
          : action === 'unsave'
            ? 'Removed from saved'
            : 'Added to Drive Tracking',
      )
      await loadOpportunities()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Request failed')
    } finally {
      setSubmittingId(null)
    }
  }

  const handleApplyClick = (opp: PlacementOpportunityRow) => {
    if (opp.isNew) void markViewed(opp._id)
    if (opp.applicationMethod === 'external' && opp.applicationUrl) {
      setExternalConfirmOpp(opp)
      return
    }
    window.open(`/career/opportunities/${opp._id}`, '_blank', 'noopener,noreferrer')
  }

  const confirmExternalApply = async () => {
    if (!externalConfirmOpp?.applicationUrl) return
    const opp = externalConfirmOpp
    setSubmittingId(opp._id)
    try {
      await fetch(`/api/academic/placement/${opp._id}/track-click`, { method: 'POST' }).catch(() => null)
      window.open(opp.applicationUrl, '_blank', 'noopener,noreferrer')
      setExternalConfirmOpp(null)
    } finally {
      setSubmittingId(null)
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="glass rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Briefcase size={16} className="text-indigo-500" /> Jobs &amp; Placement Drives
            </h2>
            {unreadCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-indigo-600 text-white">
                <Bell size={11} /> {unreadCount} New
              </span>
            )}
          </div>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Published campus jobs, internships, and placement drives from the Placement Administration Portal.
          </p>
        </div>
        {onNavigateToTracking && (
          <button
            type="button"
            onClick={onNavigateToTracking}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold glass-subtle hover:opacity-85 transition-opacity"
          >
            Go to Drive Tracking →
          </button>
        )}
      </div>

      {/* Filter Pills + Search */}
      <div className="glass rounded-2xl p-4 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {FILTER_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilterMode(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                filterMode === t.id ? 'bg-indigo-600 text-white' : 'glass-subtle'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-50" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search company, job title, location, or skills..."
              className="glass-input w-full pl-8 pr-3 py-2 rounded-xl text-xs"
            />
          </div>
          <select
            value={workModeFilter}
            onChange={(e) => setWorkModeFilter(e.target.value)}
            className="glass-input px-3 py-2 rounded-xl text-xs"
          >
            <option value="all">All Work Modes</option>
            <option value="onsite">On-site</option>
            <option value="hybrid">Hybrid</option>
            <option value="remote">Remote</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="glass-input px-3 py-2 rounded-xl text-xs"
          >
            <option value="newest">Newest Published</option>
            <option value="deadline">Earliest Deadline</option>
            <option value="ctc">Highest Package</option>
          </select>
          <button
            type="button"
            onClick={() => setSavedOnly((v) => !v)}
            className={`inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold border transition-all ${
              savedOnly ? 'bg-indigo-600 text-white border-indigo-600' : 'glass-subtle border-black/10'
            }`}
          >
            <Bookmark size={13} /> Saved
          </button>
        </div>
      </div>

      {/* Job Cards */}
      {loading ? (
        <div className="glass rounded-2xl p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          Loading published jobs &amp; placement drives...
        </div>
      ) : opportunities.length === 0 ? (
        <div className="glass rounded-2xl py-10 px-6 text-center space-y-2">
          <Briefcase size={24} className="mx-auto text-indigo-500/70" />
          <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
            No matching jobs found
          </p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Try switching filters to All Jobs or check back when new placement drives are published.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {opportunities.map((opp) => {
            const badge = ELIGIBILITY_BADGE[opp.eligibility.status]
            const BadgeIcon = badge.Icon
            const isExpired =
              opp.status === 'closed' ||
              (opp.applicationDeadline && nowMs > 0
                ? new Date(opp.applicationDeadline).getTime() < nowMs
                : false)
            const publishedDate = (opp.publishedAt || opp.createdAt)?.slice(0, 10)

            return (
              <div
                key={opp._id}
                className={`glass rounded-2xl p-4 border flex flex-col justify-between gap-3 transition-all ${
                  opp.isNew
                    ? 'border-indigo-500/40 ring-1 ring-indigo-500/20'
                    : 'border-black/[0.06] dark:border-white/[0.08]'
                }`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {opp.companyLogoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={opp.companyLogoUrl}
                          alt={opp.companyName}
                          className="w-10 h-10 rounded-xl object-contain bg-white p-0.5 border border-black/10 shrink-0"
                        />
                      ) : (
                        <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-600 font-bold text-xs flex items-center justify-center shrink-0">
                          {opp.companyName.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-xs font-semibold text-indigo-600 dark:text-indigo-300 truncate">
                            {opp.companyName}
                          </span>
                          {opp.isNew && (
                            <span className="inline-flex items-center gap-0.5 text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-600 text-white">
                              <Sparkles size={9} /> NEW
                            </span>
                          )}
                        </div>
                        <h3 className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                          {opp.title}
                        </h3>
                      </div>
                    </div>

                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 shrink-0 ${badge.cls}`}>
                      <BadgeIcon size={11} /> {badge.label}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    <span className="inline-flex items-center gap-1">
                      <MapPin size={11} /> {opp.location} ({opp.workMode})
                    </span>
                    <span>{opp.employmentType.replace(/_/g, ' ')}</span>
                    {opp.ctcDisplay && <span className="font-semibold text-emerald-600">{opp.ctcDisplay}</span>}
                    {opp.driveDate && (
                      <span className="inline-flex items-center gap-1">
                        <Calendar size={11} /> Drive: {opp.driveDate.slice(0, 10)}
                      </span>
                    )}
                  </div>

                  <p className="text-xs line-clamp-2" style={{ color: 'var(--text-secondary)' }}>
                    {opp.description}
                  </p>

                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {opp.eligibility.summary}
                  </p>

                  {opp.requiredSkills.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {opp.requiredSkills.slice(0, 6).map((sk) => (
                        <span key={sk} className="text-[10px] px-2 py-0.5 rounded-md bg-black/[0.05] dark:bg-white/[0.08]">
                          {sk}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-black/[0.06] dark:border-white/[0.08]">
                  <div className="text-[10px] space-y-0.5" style={{ color: 'var(--text-muted)' }}>
                    <div>
                      {opp.applicationDeadline ? `Deadline: ${opp.applicationDeadline.slice(0, 10)}` : 'Open deadline'}
                      {publishedDate ? ` · Posted ${publishedDate}` : ''}
                    </div>
                    <div className="flex items-center gap-2">
                      <span>
                        {opp.applicationMethod === 'external'
                          ? 'External Link'
                          : opp.applicationMethod === 'email'
                            ? 'Email Apply'
                            : 'Internal Apply'}
                      </span>
                      {opp.supportingDocuments?.length > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-indigo-600">
                          <FileText size={10} /> {opp.supportingDocuments.length} attachment(s)
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={submittingId === opp._id}
                      onClick={() => void runAction(opp._id, opp.application?.saved ? 'unsave' : 'save')}
                      className={`p-1.5 rounded-lg glass-subtle ${opp.application?.saved ? 'text-indigo-600' : ''}`}
                      title={opp.application?.saved ? 'Unsave' : 'Save Job'}
                    >
                      <Bookmark size={13} fill={opp.application?.saved ? 'currentColor' : 'none'} />
                    </button>
                    {opp.eligibility.status !== 'not_eligible' && (
                      <button
                        type="button"
                        disabled={submittingId === opp._id}
                        onClick={() => void runAction(opp._id, 'track')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-subtle text-[11px] font-medium hover:opacity-80"
                      >
                        <PlusCircle size={12} /> Track
                      </button>
                    )}
                    <Link
                      href={`/career/opportunities/${opp._id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        if (opp.isNew) void markViewed(opp._id)
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-subtle text-[11px] font-semibold"
                    >
                      Details
                    </Link>
                    {!isExpired && opp.eligibility.status !== 'not_eligible' && (
                      <button
                        type="button"
                        disabled={submittingId === opp._id}
                        onClick={() => handleApplyClick(opp)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-[11px] font-semibold hover:bg-indigo-700 transition-colors"
                      >
                        Apply Now <ExternalLink size={11} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      <Modal
        isOpen={Boolean(externalConfirmOpp)}
        onClose={() => setExternalConfirmOpp(null)}
        title={`Open External Application — ${externalConfirmOpp?.companyName || ''}`}
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            You are leaving LifeFlow to visit the external application portal for{' '}
            <strong>{externalConfirmOpp?.title}</strong>.
          </p>
          <div className="rounded-xl glass-subtle px-3 py-2 text-[11px] font-mono break-all">
            {externalConfirmOpp?.applicationUrl}
          </div>
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Clicking Continue records your visit for analytics, but you will NOT be marked as applied automatically.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setExternalConfirmOpp(null)}
              className="px-3.5 py-2 rounded-xl text-xs font-semibold glass-subtle"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => void confirmExternalApply()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-indigo-600 text-white"
            >
              Continue to Portal <ExternalLink size={12} />
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
