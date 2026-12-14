'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  Bookmark,
  BookmarkCheck,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  GraduationCap,
  Info,
  ListChecks,
  Lock,
  MapPin,
  PlusCircle,
  ShieldAlert,
  Sparkles,
} from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'

interface OpportunityDetail {
  _id: string
  companyName: string
  companyLogoUrl?: string
  companyWebsite?: string
  companyDescription?: string
  industry?: string
  openingsCount?: number | null
  title: string
  description: string
  responsibilities?: string[]
  additionalInstructions?: string
  roleCategory: string
  location: string
  workMode: string
  employmentType: string
  ctcDisplay?: string
  minCgpa?: number | null
  maxCgpa?: number | null
  eligibleDegrees: string[]
  eligibleBranches: string[]
  eligibleGraduationYears: number[]
  requiredSkills: string[]
  maxActiveBacklogs?: number | null
  otherEligibilityConditions?: string
  selectionProcess: string[]
  applicationDeadline?: string | null
  driveDate?: string | null
  applicationMethod?: 'external' | 'internal' | 'email'
  applicationUrl?: string
  applicationEmail?: string
  contactInfo?: string
  supportingDocuments?: { id?: string; title?: string; name?: string; url: string; type?: string }[]
  announcements?: { id: string; title: string; message: string; createdAt: string; createdBy: string }[]
  status: string
}

interface EligibilityResult {
  status: 'eligible' | 'not_eligible' | 'needs_profile'
  reasons: string[]
}

const EMPLOYMENT_LABELS: Record<string, string> = {
  full_time: 'Full-Time',
  internship: 'Internship',
  intern_to_fte: 'Intern + FTE',
  part_time: 'Part-Time',
  contract: 'Contract',
}

function isSafeHttpUrl(url?: string): boolean {
  if (!url) return false
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:'
  } catch {
    return false
  }
}

function isSafeAssetUrl(url?: string): boolean {
  if (!url) return false
  if (url.startsWith('/api/academic/placement/files/')) return true
  return isSafeHttpUrl(url)
}

export function OpportunityDetailsClient({
  placementId,
  isPreview,
}: {
  placementId: string
  isPreview: boolean
}) {
  const { success, error: toastError } = useToast()
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [restrictedInfo, setRestrictedInfo] = useState<{
    eligibility?: EligibilityResult
    summary?: { companyName: string; title: string; employmentType: string; status: string }
  } | null>(null)

  const [opp, setOpp] = useState<OpportunityDetail | null>(null)
  const [eligibility, setEligibility] = useState<EligibilityResult | null>(null)
  const [application, setApplication] = useState<{ status: string; saved: boolean; appliedAt?: string | null } | null>(null)
  const [personalDrive, setPersonalDrive] = useState<{ _id: string; status: string } | null>(null)
  const [externalOpened, setExternalOpened] = useState(false)
  const [externalConfirmOpen, setExternalConfirmOpen] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)

  const loadDetails = useCallback(async () => {
    setLoading(true)
    setError(null)
    setRestrictedInfo(null)
    try {
      const res = await fetch(`/api/academic/placement/${placementId}${isPreview ? '?preview=1' : ''}`, {
        cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (res.status === 403 && data?.restricted) {
        setRestrictedInfo({
          eligibility: data.eligibility,
          summary: data.opportunitySummary,
        })
        setError(data.error || 'You do not meet the eligibility criteria for this placement opportunity.')
        return
      }
      if (!res.ok) {
        setError(data?.error || 'Unable to load placement opportunity details.')
        return
      }
      setOpp(data.opportunity)
      setEligibility(data.eligibility)
      setApplication(data.application)
      setPersonalDrive(data.personalDrive)
    } catch {
      setError('Network error while loading placement details.')
    } finally {
      setLoading(false)
    }
  }, [placementId, isPreview])

  useEffect(() => {
    void loadDetails()
  }, [loadDetails])

  const handleAction = async (action: 'save' | 'unsave' | 'apply' | 'track') => {
    if (!opp || isPreview) return
    setBusyAction(action)
    try {
      const res = await fetch('/api/academic/placement', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ opportunityId: opp._id, action }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toastError(data?.error || 'Action failed')
        return
      }
      if (data.application) setApplication(data.application)
      if (data.personalDrive) setPersonalDrive(data.personalDrive)
      if (action === 'save') success('Opportunity saved')
      if (action === 'unsave') success('Removed from saved opportunities')
      if (action === 'track') success('Added to My Placement Tracker')
      if (action === 'apply') {
        setExternalOpened(false)
        success('Application confirmed and synced to My Placement Tracker')
      }
    } catch {
      toastError('Network error while updating opportunity')
    } finally {
      setBusyAction(null)
    }
  }

  const handleOpenExternalApply = () => {
    if (!opp) return
    if (isSafeHttpUrl(opp.applicationUrl)) {
      setExternalConfirmOpen(true)
    } else if (opp.applicationMethod === 'email' && opp.applicationEmail) {
      window.location.href = `mailto:${encodeURIComponent(opp.applicationEmail)}?subject=${encodeURIComponent(`Application: ${opp.title}`)}`
      setExternalOpened(true)
    } else {
      void handleAction('apply')
    }
  }

  const confirmAndLaunchExternalUrl = async () => {
    if (!opp || !isSafeHttpUrl(opp.applicationUrl)) return
    setBusyAction('track-click')
    try {
      await fetch(`/api/academic/placement/${opp._id}/track-click`, {
        method: 'POST',
      }).catch(() => null)
      window.open(opp.applicationUrl, '_blank', 'noopener,noreferrer')
      setExternalOpened(true)
      setExternalConfirmOpen(false)
    } finally {
      setBusyAction(null)
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-12">
        <div className="space-y-4">
          <div className="h-8 w-48 animate-pulse rounded-lg bg-muted" />
          <div className="h-44 animate-pulse rounded-2xl bg-muted" />
          <div className="h-64 animate-pulse rounded-2xl bg-muted" />
        </div>
      </div>
    )
  }

  if (restrictedInfo || error || !opp) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-12">
        <div className="rounded-2xl border border-border/70 bg-card p-6 shadow-sm">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/10 text-amber-600">
              <Lock className="h-5 w-5" />
            </div>
            <div className="space-y-2">
              <h1 className="text-lg font-semibold text-foreground">
                {restrictedInfo?.summary
                  ? `${restrictedInfo.summary.companyName} — ${restrictedInfo.summary.title}`
                  : 'Opportunity Unavailable'}
              </h1>
              <p className="text-sm text-muted-foreground">{error}</p>
              {restrictedInfo?.eligibility?.reasons && restrictedInfo.eligibility.reasons.length > 0 && (
                <ul className="mt-2 list-disc space-y-1 pl-4 text-xs text-muted-foreground">
                  {restrictedInfo.eligibility.reasons.map((r, idx) => (
                    <li key={idx}>{r}</li>
                  ))}
                </ul>
              )}
              <div className="pt-3">
                <Link
                  href="/app/academic"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-medium text-primary-foreground"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Career &amp; Placement
                </Link>
              </div>
            </div>
          </div>
        </div>
      </div>
    )
  }

  const isRemovedOrArchived = opp.status === 'archived' || opp.status === 'deleted'
  const isClosed = isRemovedOrArchived || opp.status === 'closed' || (opp.applicationDeadline ? new Date(opp.applicationDeadline) < new Date() : false)
  const hasApplied = Boolean(application && !['not_applied', 'interested', 'withdrawn'].includes(application.status))
  const isSaved = Boolean(application?.saved)
  const hasExternalUrl = isSafeHttpUrl(opp.applicationUrl)

  return (
    <div className="min-h-screen bg-background">
      <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <Link
            href={isPreview ? '/admin/placement' : '/app/academic'}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {isPreview ? 'Back to Admin Placement Management' : 'Back to Career & Placement'}
          </Link>
          <span className="text-xs text-muted-foreground">LifeFlow Career &amp; Placement</span>
        </div>

        {isPreview && (
          <div className="mb-4 flex items-center gap-2 rounded-2xl border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-xs text-blue-700 dark:text-blue-300">
            <Info className="h-4 w-4 shrink-0" />
            <span>
              <strong>Administrator Preview Mode</strong> — Status: <strong className="uppercase">{opp.status}</strong>. Student actions are disabled in preview.
            </span>
          </div>
        )}

        {isRemovedOrArchived && (
          <div className="mb-4 flex items-center gap-2 rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-300">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>
              This placement has been {opp.status === 'deleted' ? 'removed from active listings' : 'archived'}. Your historical application record is preserved below and in Drive Tracking.
            </span>
          </div>
        )}

        {!isRemovedOrArchived && isClosed && (
          <div className="mb-4 flex items-center gap-2 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-700 dark:text-amber-300">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <span>Applications for this opportunity are closed or the deadline has passed.</span>
          </div>
        )}

        {/* Header Card */}
        <div className="rounded-2xl border border-border/70 bg-card p-6 shadow-sm">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-4">
              {isSafeAssetUrl(opp.companyLogoUrl) ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={opp.companyLogoUrl}
                  alt={opp.companyName}
                  className="h-14 w-14 rounded-2xl border border-border/60 object-contain bg-white p-1"
                />
              ) : (
                <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-lg font-bold text-primary">
                  {opp.companyName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground">
                    <Building2 className="h-3.5 w-3.5" />
                    {opp.companyName}
                  </span>
                  <span className="rounded-full bg-primary/10 px-2.5 py-0.5 text-[11px] font-medium text-primary">
                    {EMPLOYMENT_LABELS[opp.employmentType] || opp.employmentType}
                  </span>
                  {eligibility?.status === 'eligible' && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="h-3 w-3" />
                      Eligible
                    </span>
                  )}
                </div>
                <h1 className="mt-1.5 text-2xl font-bold tracking-tight text-foreground">{opp.title}</h1>
                <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
                  <span className="inline-flex items-center gap-1">
                    <MapPin className="h-3.5 w-3.5" />
                    {opp.location} ({opp.workMode})
                  </span>
                  {opp.ctcDisplay && (
                    <span className="inline-flex items-center gap-1 font-medium text-foreground">
                      <Briefcase className="h-3.5 w-3.5 text-muted-foreground" />
                      {opp.ctcDisplay}
                    </span>
                  )}
                  {opp.applicationDeadline && (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3.5 w-3.5" />
                      Deadline: {new Date(opp.applicationDeadline).toLocaleDateString()}
                    </span>
                  )}
                  {opp.driveDate && (
                    <span className="inline-flex items-center gap-1">
                      <Calendar className="h-3.5 w-3.5" />
                      Drive Date: {new Date(opp.driveDate).toLocaleDateString()}
                    </span>
                  )}
                </div>
              </div>
            </div>

            {!isPreview && (
              <div className="flex flex-wrap items-center gap-2 sm:justify-end">
                <button
                  type="button"
                  onClick={() => void handleAction(isSaved ? 'unsave' : 'save')}
                  disabled={busyAction !== null}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted/60 disabled:opacity-50"
                >
                  {isSaved ? <BookmarkCheck className="h-3.5 w-3.5 text-primary" /> : <Bookmark className="h-3.5 w-3.5" />}
                  {isSaved ? 'Saved' : 'Save Opportunity'}
                </button>

                <button
                  type="button"
                  onClick={() => void handleAction('track')}
                  disabled={busyAction !== null || Boolean(personalDrive)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-background px-3.5 py-2 text-xs font-medium text-foreground hover:bg-muted/60 disabled:opacity-60"
                >
                  <PlusCircle className="h-3.5 w-3.5 text-primary" />
                  {personalDrive ? 'In My Placement Tracker' : 'Add to My Placement Tracker'}
                </button>

                {hasApplied ? (
                  <span className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Applied
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={handleOpenExternalApply}
                    disabled={isClosed || busyAction !== null}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground shadow-sm hover:opacity-90 disabled:opacity-50"
                  >
                    Apply Now
                    {hasExternalUrl && <ExternalLink className="h-3.5 w-3.5" />}
                  </button>
                )}
              </div>
            )}
          </div>

          {/* External Application Confirmation Prompt */}
          {!isPreview && hasExternalUrl && !hasApplied && (
            <div className="mt-5 rounded-xl border border-border/70 bg-muted/40 p-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1 text-xs">
                  <p className="font-medium text-foreground">
                    External Application Portal
                  </p>
                  <p className="text-muted-foreground">
                    {externalOpened
                      ? 'You opened the external application link. Once you finish submitting on their portal, confirm your application below to record it in your Personal Placement Tracker.'
                      : 'Clicking Apply Now opens the employer’s external application URL in a new tab. We do not mark you as applied automatically.'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleAction('apply')}
                  disabled={isClosed || busyAction !== null}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {busyAction === 'apply' ? 'Confirming...' : 'Confirm Application'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Main Content Grid */}
        <div className="mt-5 grid gap-5 md:grid-cols-3">
          <div className="space-y-5 md:col-span-2">
            {/* Description */}
            <section className="rounded-2xl border border-border/70 bg-card p-6 shadow-sm">
              <h2 className="text-sm font-semibold text-foreground">Job Description</h2>
              <p className="mt-2.5 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
                {opp.description}
              </p>
            </section>

            {/* Responsibilities */}
            {opp.responsibilities && opp.responsibilities.length > 0 && (
              <section className="rounded-2xl border border-border/70 bg-card p-6 shadow-sm">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <ListChecks className="h-4 w-4 text-primary" />
                  Responsibilities
                </h2>
                <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-muted-foreground">
                  {opp.responsibilities.map((item, idx) => (
                    <li key={idx}>{item}</li>
                  ))}
                </ul>
              </section>
            )}

            {/* Required Skills */}
            {opp.requiredSkills && opp.requiredSkills.length > 0 && (
              <section className="rounded-2xl border border-border/70 bg-card p-6 shadow-sm">
                <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Sparkles className="h-4 w-4 text-primary" />
                  Required Skills
                </h2>
                <div className="mt-3 flex flex-wrap gap-2">
                  {opp.requiredSkills.map((skill) => (
                    <span
                      key={skill}
                      className="rounded-lg border border-border bg-muted/50 px-2.5 py-1 text-xs font-medium text-foreground"
                    >
                      {skill}
                    </span>
                  ))}
                </div>
              </section>
            )}

            {/* Additional Instructions */}
            {opp.additionalInstructions && (
              <section className="rounded-2xl border border-border/70 bg-card p-6 shadow-sm">
                <h2 className="text-sm font-semibold text-foreground">Additional Instructions</h2>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-muted-foreground">
                  {opp.additionalInstructions}
                </p>
              </section>
            )}
          </div>

          <div className="space-y-5">
            {/* Eligibility Requirements */}
            <section className="rounded-2xl border border-border/70 bg-card p-5 shadow-sm">
              <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <GraduationCap className="h-4 w-4 text-primary" />
                Eligibility Requirements
              </h2>
              <dl className="mt-3 space-y-2.5 text-xs">
                <div>
                  <dt className="text-muted-foreground">Courses / Degrees</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {opp.eligibleDegrees?.length ? opp.eligibleDegrees.join(', ') : 'All degrees'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Branches</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {opp.eligibleBranches?.length ? opp.eligibleBranches.join(', ') : 'All branches'}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Graduation Years</dt>
                  <dd className="mt-0.5 font-medium text-foreground">
                    {opp.eligibleGraduationYears?.length ? opp.eligibleGraduationYears.join(', ') : 'All batches'}
                  </dd>
                </div>
                {opp.minCgpa !== null && opp.minCgpa !== undefined && (
                  <div>
                    <dt className="text-muted-foreground">Minimum CGPA</dt>
                    <dd className="mt-0.5 font-medium text-foreground">{opp.minCgpa}</dd>
                  </div>
                )}
                {opp.maxActiveBacklogs !== null && opp.maxActiveBacklogs !== undefined && (
                  <div>
                    <dt className="text-muted-foreground">Backlog Policy</dt>
                    <dd className="mt-0.5 font-medium text-foreground">Max {opp.maxActiveBacklogs} active backlog(s)</dd>
                  </div>
                )}
                {opp.otherEligibilityConditions && (
                  <div>
                    <dt className="text-muted-foreground">Other Conditions</dt>
                    <dd className="mt-0.5 font-medium text-foreground">{opp.otherEligibilityConditions}</dd>
                  </div>
                )}
              </dl>
            </section>

            {/* Selection Process */}
            {opp.selectionProcess && opp.selectionProcess.length > 0 && (
              <section className="rounded-2xl border border-border/70 bg-card p-5 shadow-sm">
                <h2 className="text-sm font-semibold text-foreground">Selection Process</h2>
                <ol className="mt-3 space-y-2 text-xs text-muted-foreground">
                  {opp.selectionProcess.map((step, idx) => (
                    <li key={idx} className="flex items-start gap-2">
                      <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[10px] font-semibold text-primary">
                        {idx + 1}
                      </span>
                      <span className="pt-0.5 text-foreground">{step}</span>
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {/* Contact / Supporting Docs */}
            {(opp.contactInfo || (opp.supportingDocuments && opp.supportingDocuments.length > 0)) && (
              <section className="rounded-2xl border border-border/70 bg-card p-5 shadow-sm">
                <h2 className="text-sm font-semibold text-foreground">Additional Resources</h2>
                {opp.contactInfo && (
                  <p className="mt-2 text-xs text-muted-foreground">Contact: {opp.contactInfo}</p>
                )}
                {opp.supportingDocuments && opp.supportingDocuments.length > 0 && (
                  <ul className="mt-2.5 space-y-2">
                    {opp.supportingDocuments.map((doc, idx) =>
                      isSafeAssetUrl(doc.url) ? (
                        <li key={doc.id || idx} className="flex items-center justify-between gap-2">
                          <a
                            href={doc.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline truncate"
                          >
                            {doc.name || doc.title || `Attachment ${idx + 1}`}
                            <ExternalLink className="h-3 w-3 shrink-0" />
                          </a>
                          {doc.url.startsWith('/api/academic/placement/files/') && (
                            <a
                              href={`${doc.url}?download=1`}
                              className="text-[11px] font-medium text-muted-foreground hover:text-foreground shrink-0"
                            >
                              Download
                            </a>
                          )}
                        </li>
                      ) : null,
                    )}
                  </ul>
                )}
                {isSafeHttpUrl(opp.companyWebsite) && (
                  <p className="mt-2.5 text-xs">
                    <a
                      href={opp.companyWebsite}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                    >
                      Company Website <ExternalLink className="h-3 w-3" />
                    </a>
                  </p>
                )}
              </section>
            )}
          </div>
        </div>
      </div>

      <Modal
        isOpen={externalConfirmOpen}
        onClose={() => setExternalConfirmOpen(false)}
        title={`Open External Application — ${opp.companyName}`}
        size="sm"
      >
        <div className="space-y-4">
          <p className="text-xs leading-relaxed text-muted-foreground">
            You are leaving LifeFlow to visit the employer&apos;s external application portal for{' '}
            <strong className="text-foreground">{opp.title}</strong>.
          </p>
          <div className="rounded-xl bg-muted/60 px-3 py-2 text-[11px] font-mono break-all text-foreground">
            {opp.applicationUrl}
          </div>
          <p className="text-[11px] text-muted-foreground">
            Opening this link records your visit for placement analytics, but does not automatically mark your application as submitted.
          </p>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setExternalConfirmOpen(false)}
              className="rounded-xl border border-border px-3.5 py-2 text-xs font-medium hover:bg-muted/60"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busyAction === 'track-click'}
              onClick={() => void confirmAndLaunchExternalUrl()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2 text-xs font-semibold text-primary-foreground hover:opacity-90 disabled:opacity-50"
            >
              {busyAction === 'track-click' ? 'Opening...' : 'Continue to External Portal'}
              <ExternalLink className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </Modal>
    </div>
  )
}
