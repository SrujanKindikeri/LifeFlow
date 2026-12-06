'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Bookmark,
  Briefcase,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  Search,
  Sparkles,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { Modal } from '@/components/ui/Modal'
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
  const [eligibilityFilter, setEligibilityFilter] = useState('all')
  const [workModeFilter, setWorkModeFilter] = useState('all')
  const [savedOnly, setSavedOnly] = useState(false)
  const [sortBy, setSortBy] = useState('deadline')

  const [selectedOpp, setSelectedOpp] = useState<StudentPlacementOpp | null>(null)
  const [coverNote, setCoverNote] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [aiPrepLoading, setAiPrepLoading] = useState(false)
  const [aiPrepResult, setAiPrepResult] = useState<{
    roleFitSummary?: string
    skillGaps?: string[]
    recommendedActions?: string[]
    interviewTopics?: string[]
  } | null>(null)

  const loadOpportunities = useCallback(async () => {
    setLoading(true)
    try {
      const qs = new URLSearchParams({
        q: search,
        eligibility: eligibilityFilter,
        workMode: workModeFilter,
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
  }, [search, eligibilityFilter, workModeFilter, savedOnly, sortBy])

  useEffect(() => {
    void loadOpportunities()
  }, [loadOpportunities])

  const runAction = async (
    opportunityId: string,
    action: 'save' | 'unsave' | 'apply' | 'withdraw' | 'interested' | 'calendar_reminder',
  ) => {
    setSubmitting(true)
    try {
      const res = await fetch('/api/academic/placement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          opportunityId,
          action,
          ...(action === 'apply' && coverNote.trim() ? { coverNote: coverNote.trim() } : {}),
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Action failed')
      if (action === 'calendar_reminder') {
        success('Deadline reminder added to LifeFlow Calendar')
      } else {
        success(
          action === 'apply'
            ? 'Application submitted!'
            : action === 'withdraw'
              ? 'Application withdrawn'
              : action === 'save'
                ? 'Saved opportunity'
                : 'Updated',
        )
      }
      setCoverNote('')
      await loadOpportunities()
      if (selectedOpp && selectedOpp._id === opportunityId) {
        setSelectedOpp(null)
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Request failed')
    } finally {
      setSubmitting(false)
    }
  }

  const runAiCareerPrep = async (opp: StudentPlacementOpp) => {
    setAiPrepLoading(true)
    setAiPrepResult(null)
    try {
      const res = await fetch('/api/academic/ai/career', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ opportunityId: opp._id }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'AI preparation failed')
      setAiPrepResult(d.guidance ?? null)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'AI Career Prep failed')
    } finally {
      setAiPrepLoading(false)
    }
  }

  return (
    <div className="glass rounded-2xl p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-bold flex items-center gap-1.5" style={{ color: 'var(--text-primary)' }}>
            <Briefcase size={15} className="text-indigo-500" /> Centralized Campus Placement Drives
          </h3>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Live opportunities published by Placement Administration with automatic Academic Profile eligibility matching.
          </p>
        </div>
      </div>

      {/* Search, Filters & Sorting */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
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
          value={eligibilityFilter}
          onChange={(e) => setEligibilityFilter(e.target.value)}
          className="glass-input px-2.5 py-1.5 rounded-xl text-xs"
        >
          <option value="all">All Eligibility</option>
          <option value="eligible">Eligible Only</option>
          <option value="needs_verification">Needs Verification</option>
          <option value="not_eligible">Not Eligible</option>
        </select>
        <select
          value={workModeFilter}
          onChange={(e) => setWorkModeFilter(e.target.value)}
          className="glass-input px-2.5 py-1.5 rounded-xl text-xs"
        >
          <option value="all">All Work Modes</option>
          <option value="onsite">On-site</option>
          <option value="hybrid">Hybrid</option>
          <option value="remote">Remote</option>
        </select>
        <div className="flex items-center gap-1.5">
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="glass-input flex-1 px-2.5 py-1.5 rounded-xl text-xs"
          >
            <option value="deadline">Sort: Deadline</option>
            <option value="ctc">Sort: Package</option>
            <option value="newest">Sort: Newest</option>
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
                      onClick={() => void runAction(opp._id, opp.application?.saved ? 'unsave' : 'save')}
                      className={`p-1.5 rounded-lg glass-subtle ${opp.application?.saved ? 'text-indigo-600' : ''}`}
                      title={opp.application?.saved ? 'Unsave' : 'Save'}
                    >
                      <Bookmark size={12} fill={opp.application?.saved ? 'currentColor' : 'none'} />
                    </button>
                    <GlassButton size="sm" variant="secondary" onClick={() => { setSelectedOpp(opp); setAiPrepResult(null) }}>
                      Details & Apply
                    </GlassButton>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* Opportunity Details & Application Modal */}
      <Modal
        isOpen={Boolean(selectedOpp)}
        onClose={() => setSelectedOpp(null)}
        title={selectedOpp ? `${selectedOpp.companyName} — ${selectedOpp.title}` : ''}
        size="lg"
      >
        {selectedOpp && (
          <div className="space-y-4 max-h-[75vh] overflow-y-auto pr-1 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`px-2 py-0.5 rounded-full font-bold ${ELIGIBILITY_BADGE[selectedOpp.eligibility.status].cls}`}>
                {ELIGIBILITY_BADGE[selectedOpp.eligibility.status].label}
              </span>
              {selectedOpp.ctcDisplay && <span className="font-semibold text-emerald-600">{selectedOpp.ctcDisplay}</span>}
              <span style={{ color: 'var(--text-muted)' }}>
                {selectedOpp.location} ({selectedOpp.workMode})
              </span>
            </div>

            <div className="p-3 rounded-xl glass-subtle space-y-1">
              <p className="font-semibold">Eligibility Breakdown</p>
              <p style={{ color: 'var(--text-secondary)' }}>{selectedOpp.eligibility.summary}</p>
              {selectedOpp.eligibility.missingSkills.length > 0 && (
                <p className="text-amber-600">
                  Skill gaps to prepare: {selectedOpp.eligibility.missingSkills.join(', ')}
                </p>
              )}
            </div>

            <div className="space-y-1">
              <p className="font-semibold">Job Description</p>
              <p className="whitespace-pre-wrap leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                {selectedOpp.description}
              </p>
            </div>

            {selectedOpp.selectionProcess.length > 0 && (
              <div>
                <p className="font-semibold mb-1">Selection Process</p>
                <p style={{ color: 'var(--text-secondary)' }}>{selectedOpp.selectionProcess.join(' → ')}</p>
              </div>
            )}

            {selectedOpp.announcements.length > 0 && (
              <div className="space-y-1.5">
                <p className="font-semibold">Drive Announcements</p>
                {selectedOpp.announcements.map((a) => (
                  <div key={a.id} className="p-2.5 rounded-xl bg-indigo-500/[0.07] border border-indigo-500/20">
                    <p className="font-semibold">{a.title}</p>
                    <p style={{ color: 'var(--text-secondary)' }}>{a.message}</p>
                  </div>
                ))}
              </div>
            )}

            {/* AI Career Prep (Nemotron) */}
            <div className="p-3 rounded-xl border border-indigo-500/20 bg-indigo-500/[0.04] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold flex items-center gap-1.5">
                  <Sparkles size={13} className="text-indigo-500" /> AI Role & Interview Prep (Nemotron)
                </span>
                <GlassButton size="sm" variant="secondary" loading={aiPrepLoading} onClick={() => void runAiCareerPrep(selectedOpp)}>
                  Analyze Fit & Prep
                </GlassButton>
              </div>
              {aiPrepResult && (
                <div className="space-y-1.5 text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  {aiPrepResult.roleFitSummary && <p>{aiPrepResult.roleFitSummary}</p>}
                  {aiPrepResult.interviewTopics && aiPrepResult.interviewTopics.length > 0 && (
                    <p><strong>Interview Topics:</strong> {aiPrepResult.interviewTopics.join(', ')}</p>
                  )}
                  {aiPrepResult.recommendedActions && aiPrepResult.recommendedActions.length > 0 && (
                    <p><strong>Next Steps:</strong> {aiPrepResult.recommendedActions.join(' · ')}</p>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-2 pt-2 border-t border-black/10">
              <textarea
                rows={2}
                value={coverNote}
                onChange={(e) => setCoverNote(e.target.value)}
                placeholder="Optional note for placement application..."
                className="glass-input w-full px-3 py-2 rounded-xl text-xs"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap gap-2">
                  {selectedOpp.applicationDeadline && (
                    <GlassButton
                      size="sm"
                      variant="secondary"
                      icon={<Calendar size={12} />}
                      onClick={() => void runAction(selectedOpp._id, 'calendar_reminder')}
                    >
                      Add Deadline to Calendar
                    </GlassButton>
                  )}
                  {selectedOpp.applicationUrl && (
                    <a
                      href={selectedOpp.applicationUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-1.5 rounded-xl glass-subtle font-semibold flex items-center gap-1"
                    >
                      External Link <ExternalLink size={11} />
                    </a>
                  )}
                </div>

                <div className="flex gap-2">
                  {selectedOpp.application && !['not_applied', 'withdrawn'].includes(selectedOpp.application.status) ? (
                    <GlassButton
                      size="sm"
                      variant="secondary"
                      loading={submitting}
                      onClick={() => void runAction(selectedOpp._id, 'withdraw')}
                    >
                      Withdraw Application
                    </GlassButton>
                  ) : (
                    <GlassButton
                      size="sm"
                      variant="primary"
                      loading={submitting}
                      disabled={selectedOpp.status === 'closed'}
                      onClick={() => void runAction(selectedOpp._id, 'apply')}
                    >
                      {selectedOpp.status === 'closed' ? 'Drive Closed' : 'Apply Now'}
                    </GlassButton>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
