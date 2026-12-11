'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  Bookmark,
  Briefcase,
  CheckCircle2,
  Clock,
  ExternalLink,
  PlusCircle,
  Search,
} from 'lucide-react'
import { useToast } from '@/components/ui/Toast'
import type { EligibilityEvaluationResult } from '@/lib/academic/placement-eligibility'

interface StudentPlacementOpp {
  _id: string
  companyName: string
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
  applicationUrl?: string
  supportingDocuments: Array<{ title: string; url: string }>
  announcements: Array<{ id: string; title: string; message: string; createdAt: string }>
  status: string
  eligibility: EligibilityEvaluationResult
  application?: {
    _id: string
    status: string
    saved: boolean
    appliedAt?: string
    adminRemarks?: string
  } | null
}

const ELIGIBILITY_BADGE = {
  eligible: { label: 'Eligible', cls: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300', Icon: CheckCircle2 },
  not_eligible: { label: 'Not Eligible', cls: 'bg-rose-500/15 text-rose-600 dark:text-rose-300', Icon: AlertTriangle },
  needs_verification: { label: 'Needs Verification', cls: 'bg-amber-500/15 text-amber-600 dark:text-amber-300', Icon: Clock },
}

export function PlacementPortalSection() {
  const { success, error: toastError } = useToast()
  const [opportunities, setOpportunities] = useState<StudentPlacementOpp[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [eligibilityFilter, setEligibilityFilter] = useState('eligible')
  const [employmentFilter, setEmploymentFilter] = useState('all')
  const [workModeFilter, setWorkModeFilter] = useState('all')
  const [deadlineFilter, setDeadlineFilter] = useState('all')
  const [savedOnly, setSavedOnly] = useState(false)
  const [sortBy, setSortBy] = useState('deadline')
  const [submittingId, setSubmittingId] = useState<string | null>(null)

  const loadOpportunities = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams({
        q: search,
        eligibility: eligibilityFilter,
        employmentType: employmentFilter,
        workMode: workModeFilter,
        deadline: deadlineFilter,
        saved: String(savedOnly),
        sort: sortBy,
      })
      const res = await fetch(`/api/academic/placement?${qs.toString()}`, { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json()
      setOpportunities(d.opportunities ?? [])
    } catch {
      // ignore offline
    } finally {
      setLoading(false)
    }
  }, [search, eligibilityFilter, employmentFilter, workModeFilter, deadlineFilter, savedOnly, sortBy])

  useEffect(() => {
    void loadOpportunities()
  }, [loadOpportunities])

  const runAction = async (
    opportunityId: string,
    action: 'save' | 'unsave' | 'track',
  ) => {
    setSubmittingId(opportunityId)
    try {
      const res = await fetch('/api/academic/placement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          opportunityId,
          action,
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Action failed')
      success(
        action === 'save'
          ? 'Saved opportunity'
          : action === 'unsave'
            ? 'Removed from saved'
            : 'Added to My Placement Tracker',
      )
      await loadOpportunities()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Request failed')
    } finally {
      setSubmittingId(null)
    }
  }

  return (
    <div className="glass rounded-2xl p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
            <Briefcase size={15} className="text-indigo-500" /> Available Opportunities
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Published placement drives and internships matched against your verified Academic Profile.
          </p>
        </div>
      </div>

      {/* Search, Filters & Sorting */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2">
        <div className="relative lg:col-span-2">
          <Search size={13} className="absolute left-3 top-2.5 opacity-50" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search company, role, location, or skill..."
            className="glass-input w-full pl-8 pr-3 py-1.5 rounded-xl text-xs"
          />
        </div>
        <select
          value={employmentFilter}
          onChange={(e) => setEmploymentFilter(e.target.value)}
          className="glass-input px-2.5 py-1.5 rounded-xl text-xs"
        >
          <option value="all">All Types (Jobs &amp; Internships)</option>
          <option value="full_time">Full-Time Jobs</option>
          <option value="internship">Internships</option>
          <option value="intern_to_fte">Intern + FTE</option>
        </select>
        <select
          value={eligibilityFilter}
          onChange={(e) => setEligibilityFilter(e.target.value)}
          className="glass-input px-2.5 py-1.5 rounded-xl text-xs"
        >
          <option value="eligible">Eligible Only (Default)</option>
          <option value="all">All Published</option>
          <option value="needs_verification">Needs Verification</option>
          <option value="not_eligible">Not Eligible</option>
        </select>
        <select
          value={deadlineFilter}
          onChange={(e) => setDeadlineFilter(e.target.value)}
          className="glass-input px-2.5 py-1.5 rounded-xl text-xs"
        >
          <option value="all">Any Deadline</option>
          <option value="open">Open Drives</option>
          <option value="upcoming_7d">Due in 7 Days</option>
        </select>
        <div className="flex items-center gap-1.5">
          <select
            value={workModeFilter}
            onChange={(e) => setWorkModeFilter(e.target.value)}
            className="glass-input flex-1 px-2.5 py-1.5 rounded-xl text-xs"
          >
            <option value="all">All Modes</option>
            <option value="onsite">On-site</option>
            <option value="hybrid">Hybrid</option>
            <option value="remote">Remote</option>
          </select>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="glass-input flex-1 px-2.5 py-1.5 rounded-xl text-xs"
          >
            <option value="deadline">Deadline</option>
            <option value="ctc">Package</option>
            <option value="newest">Newest</option>
          </select>
          <button
            type="button"
            onClick={() => setSavedOnly((v) => !v)}
            className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold border transition-all ${
              savedOnly ? 'bg-indigo-500 text-white border-indigo-500' : 'glass-subtle border-black/10'
            }`}
            title="Saved opportunities"
          >
            <Bookmark size={13} />
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
          Matching published placement drives against your Academic Profile...
        </p>
      ) : opportunities.length === 0 ? (
        <div className="rounded-xl p-6 text-center bg-black/[0.02] dark:bg-white/[0.02]">
          <p className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
            No matching placement opportunities published right now.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {opportunities.map((opp) => {
            const badge = ELIGIBILITY_BADGE[opp.eligibility.status]
            const BadgeIcon = badge.Icon
            const appStatus = opp.application?.status
            return (
              <div key={opp._id} className="rounded-2xl p-4 glass-subtle border border-black/[0.06] dark:border-white/[0.08] flex flex-col justify-between gap-3">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-indigo-600 dark:text-indigo-300 truncate">
                        {opp.companyName}
                      </p>
                      <h4 className="text-sm font-bold truncate" style={{ color: 'var(--text-primary)' }}>
                        {opp.title}
                      </h4>
                    </div>
                    <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 shrink-0 ${badge.cls}`}>
                      <BadgeIcon size={11} /> {badge.label}
                    </span>
                  </div>

                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {opp.location} · {opp.workMode} · {opp.employmentType.replace(/_/g, ' ')}
                    {opp.ctcDisplay ? ` · ${opp.ctcDisplay}` : ''}
                  </p>

                  <p className="text-[11px] leading-snug" style={{ color: 'var(--text-secondary)' }}>
                    {opp.eligibility.summary}
                  </p>

                  {opp.requiredSkills.length > 0 && (
                    <div className="flex flex-wrap gap-1">
                      {opp.requiredSkills.slice(0, 5).map((sk) => (
                        <span key={sk} className="text-[10px] px-1.5 py-0.5 rounded bg-black/[0.05] dark:bg-white/[0.08]">
                          {sk}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                  <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                    {opp.applicationDeadline ? `Deadline: ${opp.applicationDeadline.slice(0, 10)}` : 'Open drive'}
                    {appStatus && appStatus !== 'not_applied' ? ` · Status: ${appStatus.replace(/_/g, ' ')}` : ''}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={submittingId === opp._id}
                      onClick={() => void runAction(opp._id, opp.application?.saved ? 'unsave' : 'save')}
                      className={`p-1.5 rounded-lg glass-subtle ${opp.application?.saved ? 'text-indigo-600' : ''}`}
                      title={opp.application?.saved ? 'Unsave' : 'Save Opportunity'}
                    >
                      <Bookmark size={12} fill={opp.application?.saved ? 'currentColor' : 'none'} />
                    </button>
                    {opp.eligibility.status !== 'not_eligible' && (
                      <button
                        type="button"
                        disabled={submittingId === opp._id}
                        onClick={() => void runAction(opp._id, 'track')}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg glass-subtle text-[11px] font-medium hover:opacity-80"
                        title="Add to My Placement Tracker"
                      >
                        <PlusCircle size={12} /> Track
                      </button>
                    )}
                    <Link
                      href={`/career/opportunities/${opp._id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-indigo-600 text-white text-[11px] font-semibold hover:bg-indigo-700 transition-colors"
                    >
                      View Details <ExternalLink size={11} />
                    </Link>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
