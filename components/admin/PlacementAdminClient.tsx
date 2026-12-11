'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  Archive,
  Briefcase,
  Building2,
  CheckCircle2,
  Eye,
  Megaphone,
  Plus,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassInput, GlassSelect, GlassTextarea } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'

interface OpportunityRow {
  _id: string
  companyName: string
  companyLogoUrl?: string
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
  eligibleDegrees: string[]
  eligibleBranches: string[]
  eligibleGraduationYears: number[]
  requiredSkills: string[]
  maxActiveBacklogs?: number | null
  otherEligibilityConditions?: string
  selectionProcess: string[]
  applicationUrl?: string
  applicationDeadline?: string | null
  driveDate?: string | null
  status: 'draft' | 'scheduled' | 'published' | 'closed' | 'archived'
  applicationCount?: number
}

interface CompanyRow {
  _id: string
  name: string
  industry?: string
  location?: string
  website?: string
  contactEmail?: string
}

interface ApplicationRow {
  _id: string
  status: string
  adminRemarks?: string
  appliedAt?: string
  student?: {
    fullName: string
    enrollmentNumber: string
    degree: string
    branch: string
    expectedGraduationYear: number
    universityName: string
  } | null
  opportunity?: { title: string; companyName: string } | null
}

interface PlacementAnalytics {
  totalPublished: number
  activeOpportunities: number
  upcomingDeadlines: number
  totalApplications: number
  eligibleStudentsBaseline: number
  statusDistribution: Record<string, number>
  companyActivity: Array<{ companyName: string; drivesCount: number; publishedCount: number }>
}

export function PlacementAdminClient({
  adminName,
  adminRole,
}: {
  adminName: string
  adminRole: string
}) {
  const { success, error: toastError } = useToast()
  const [tab, setTab] = useState<'opportunities' | 'applications' | 'companies' | 'analytics'>('opportunities')
  const [opportunities, setOpportunities] = useState<OpportunityRow[]>([])
  const [companies, setCompanies] = useState<CompanyRow[]>([])
  const [applications, setApplications] = useState<ApplicationRow[]>([])
  const [analytics, setAnalytics] = useState<PlacementAnalytics | null>(null)
  const [loading, setLoading] = useState(true)

  const [oppModal, setOppModal] = useState(false)
  const [editingOppId, setEditingOppId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [oppForm, setOppForm] = useState({
    companyName: '',
    companyLogoUrl: '',
    title: '',
    description: '',
    responsibilities: '',
    additionalInstructions: '',
    roleCategory: 'Software Engineering',
    location: 'Bengaluru / Hybrid',
    workMode: 'onsite',
    employmentType: 'full_time',
    ctcDisplay: '',
    minCgpa: '',
    eligibleDegrees: 'B.Tech, MCA',
    eligibleBranches: 'CSE, IT',
    eligibleGraduationYears: '2027',
    requiredSkills: '',
    maxActiveBacklogs: '0',
    otherEligibilityConditions: '',
    selectionProcess: 'Online Assessment, Technical Interview, HR Interview',
    applicationUrl: '',
    applicationDeadline: '',
    driveDate: '',
    status: 'draft',
  })

  const [compModal, setCompModal] = useState(false)
  const [compForm, setCompForm] = useState({
    name: '',
    industry: '',
    location: '',
    website: '',
    contactEmail: '',
  })

  const [annModalOpp, setAnnModalOpp] = useState<OpportunityRow | null>(null)
  const [annForm, setAnnForm] = useState({ title: '', message: '' })

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const [oppRes, compRes, appRes, anaRes] = await Promise.all([
        fetch('/api/admin/placement/opportunities', { cache: 'no-store' }),
        fetch('/api/admin/placement/companies', { cache: 'no-store' }),
        fetch('/api/admin/placement/applications', { cache: 'no-store' }),
        fetch('/api/admin/placement/analytics', { cache: 'no-store' }),
      ])
      if (oppRes.ok) setOpportunities((await oppRes.json()).opportunities ?? [])
      if (compRes.ok) setCompanies((await compRes.json()).companies ?? [])
      if (appRes.ok) setApplications((await appRes.json()).applications ?? [])
      if (anaRes.ok) setAnalytics((await anaRes.json()).analytics ?? null)
    } catch {
      toastError('Failed to load placement admin workspace.')
    } finally {
      setLoading(false)
    }
  }, [toastError])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const openCreateOpp = () => {
    setEditingOppId(null)
    setOppForm({
      companyName: '',
      companyLogoUrl: '',
      title: '',
      description: '',
      responsibilities: '',
      additionalInstructions: '',
      roleCategory: 'Software Engineering',
      location: 'Bengaluru',
      workMode: 'onsite',
      employmentType: 'full_time',
      ctcDisplay: '',
      minCgpa: '',
      eligibleDegrees: 'B.Tech',
      eligibleBranches: 'CSE, IT',
      eligibleGraduationYears: '2027',
      requiredSkills: '',
      maxActiveBacklogs: '0',
      otherEligibilityConditions: '',
      selectionProcess: 'Online Assessment, Technical Interview, HR Interview',
      applicationUrl: '',
      applicationDeadline: '',
      driveDate: '',
      status: 'draft',
    })
    setOppModal(true)
  }

  const openEditOpp = (o: OpportunityRow) => {
    setEditingOppId(o._id)
    setOppForm({
      companyName: o.companyName,
      companyLogoUrl: o.companyLogoUrl || '',
      title: o.title,
      description: o.description,
      responsibilities: (o.responsibilities ?? []).join('\n'),
      additionalInstructions: o.additionalInstructions || '',
      roleCategory: o.roleCategory,
      location: o.location,
      workMode: o.workMode,
      employmentType: o.employmentType,
      ctcDisplay: o.ctcDisplay || '',
      minCgpa: o.minCgpa !== null && o.minCgpa !== undefined ? String(o.minCgpa) : '',
      eligibleDegrees: (o.eligibleDegrees ?? []).join(', '),
      eligibleBranches: (o.eligibleBranches ?? []).join(', '),
      eligibleGraduationYears: (o.eligibleGraduationYears ?? []).join(', '),
      requiredSkills: (o.requiredSkills ?? []).join(', '),
      maxActiveBacklogs: o.maxActiveBacklogs !== null && o.maxActiveBacklogs !== undefined ? String(o.maxActiveBacklogs) : '',
      otherEligibilityConditions: o.otherEligibilityConditions || '',
      selectionProcess: (o.selectionProcess ?? []).join(', '),
      applicationUrl: o.applicationUrl || '',
      applicationDeadline: o.applicationDeadline ? o.applicationDeadline.slice(0, 10) : '',
      driveDate: o.driveDate ? o.driveDate.slice(0, 10) : '',
      status: o.status,
    })
    setOppModal(true)
  }

  const saveOpportunity = async () => {
    setSaving(true)
    try {
      const payload = {
        ...(editingOppId ? { id: editingOppId } : {}),
        ...oppForm,
      }
      const res = await fetch('/api/admin/placement/opportunities', {
        method: editingOppId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save opportunity')
      success(editingOppId ? 'Opportunity updated' : 'Opportunity created')
      setOppModal(false)
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const updateOppStatus = async (id: string, status: string) => {
    try {
      const res = await fetch('/api/admin/placement/opportunities', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, status }),
      })
      if (!res.ok) throw new Error('Failed to update status')
      success(`Opportunity marked ${status}`)
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Status update failed')
    }
  }

  const deleteOpportunity = async (o: OpportunityRow) => {
    if (!window.confirm(`Delete "${o.companyName} — ${o.title}"? This action cannot be undone.`)) {
      return
    }
    try {
      const res = await fetch(`/api/admin/placement/opportunities?id=${encodeURIComponent(o._id)}`, { method: 'DELETE' })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Delete failed')
      success('Opportunity deleted')
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Delete failed')
    }
  }

  const saveCompany = async () => {
    setSaving(true)
    try {
      const res = await fetch('/api/admin/placement/companies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(compForm),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to add company')
      success('Company profile created')
      setCompModal(false)
      setCompForm({ name: '', industry: '', location: '', website: '', contactEmail: '' })
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save company')
    } finally {
      setSaving(false)
    }
  }

  const postAnnouncement = async () => {
    if (!annModalOpp) return
    setSaving(true)
    try {
      const res = await fetch('/api/admin/placement/opportunities', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: annModalOpp._id, announcement: annForm }),
      })
      if (!res.ok) throw new Error('Failed to post announcement')
      success('Announcement published & applicants notified')
      setAnnModalOpp(null)
      setAnnForm({ title: '', message: '' })
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Announcement failed')
    } finally {
      setSaving(false)
    }
  }

  const updateApplicationStatus = async (applicationId: string, status: string) => {
    try {
      const res = await fetch('/api/admin/placement/applications', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ applicationId, status }),
      })
      if (!res.ok) throw new Error('Failed to update application')
      success('Application status updated & student notified')
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Update failed')
    }
  }

  return (
    <div className="min-h-screen p-4 md:p-8 max-w-7xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Placement Administration Portal
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Signed in as <span className="font-semibold">{adminName}</span> ({adminRole}) · Isolated from platform-owner Command Center
          </p>
        </div>
        <div className="flex items-center gap-2">
          <GlassButton size="sm" variant="secondary" icon={<RefreshCw size={13} />} onClick={() => void loadAll()}>
            Refresh
          </GlassButton>
          <GlassButton size="sm" variant="primary" icon={<Plus size={13} />} onClick={openCreateOpp}>
            New Placement Drive
          </GlassButton>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-2">
        {[
          { id: 'opportunities' as const, label: `Opportunities (${opportunities.length})`, Icon: Briefcase },
          { id: 'applications' as const, label: `Applications (${applications.length})`, Icon: Users },
          { id: 'companies' as const, label: `Companies (${companies.length})`, Icon: Building2 },
          { id: 'analytics' as const, label: 'Placement Analytics', Icon: CheckCircle2 },
        ].map(({ id, label, Icon }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all ${
              tab === id ? 'nav-active-pill text-indigo-600' : 'glass-subtle'
            }`}
          >
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>

      {loading ? (
        <GlassCard className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          Loading placement records...
        </GlassCard>
      ) : tab === 'opportunities' ? (
        <div className="space-y-3">
          {opportunities.length === 0 ? (
            <GlassCard className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              No placement drives created yet. Click &ldquo;New Placement Drive&rdquo; to publish or save a draft.
            </GlassCard>
          ) : (
            opportunities.map((o) => (
              <GlassCard key={o._id} className="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                      {o.companyName} — {o.title}
                    </span>
                    <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600">
                      {o.status}
                    </span>
                    {o.ctcDisplay && (
                      <span className="text-[11px] font-semibold text-emerald-600">{o.ctcDisplay}</span>
                    )}
                  </div>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {o.location} · {o.workMode} · {o.employmentType.replace(/_/g, ' ')}
                    {o.minCgpa != null ? ` · Min CGPA ${o.minCgpa}` : ''}
                    {o.applicationDeadline ? ` · Deadline: ${o.applicationDeadline.slice(0, 10)}` : ''}
                    {` · ${o.applicationCount ?? 0} application(s)`}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <Link
                    href={`/career/opportunities/${o._id}?preview=1`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-semibold glass-subtle hover:opacity-80"
                    title="Preview student-facing page"
                  >
                    <Eye size={12} /> Preview
                  </Link>
                  {o.status !== 'published' && o.status !== 'archived' && (
                    <GlassButton size="sm" variant="primary" onClick={() => void updateOppStatus(o._id, 'published')}>
                      Publish
                    </GlassButton>
                  )}
                  {o.status === 'published' && (
                    <>
                      <GlassButton size="sm" variant="secondary" onClick={() => void updateOppStatus(o._id, 'draft')}>
                        Unpublish
                      </GlassButton>
                      <GlassButton size="sm" variant="secondary" onClick={() => void updateOppStatus(o._id, 'closed')}>
                        Close
                      </GlassButton>
                    </>
                  )}
                  {(o.status === 'closed' || o.status === 'draft') && (
                    <GlassButton size="sm" variant="secondary" icon={<Archive size={12} />} onClick={() => void updateOppStatus(o._id, 'archived')}>
                      Archive
                    </GlassButton>
                  )}
                  <GlassButton size="sm" variant="secondary" icon={<Megaphone size={12} />} onClick={() => setAnnModalOpp(o)}>
                    Announce
                  </GlassButton>
                  <GlassButton size="sm" variant="secondary" onClick={() => openEditOpp(o)}>
                    Edit
                  </GlassButton>
                  <button
                    type="button"
                    onClick={() => void deleteOpportunity(o)}
                    className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10"
                    title="Delete opportunity"
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              </GlassCard>
            ))
          )}
        </div>
      ) : tab === 'applications' ? (
        <div className="space-y-2.5">
          {applications.length === 0 ? (
            <GlassCard className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              No student applications submitted yet.
            </GlassCard>
          ) : (
            applications.map((a) => (
              <GlassCard key={a._id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
                    {a.student?.fullName || 'Student'} ({a.student?.enrollmentNumber || 'N/A'})
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {a.opportunity?.companyName} — {a.opportunity?.title} · {a.student?.degree} {a.student?.branch} ({a.student?.expectedGraduationYear})
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <select
                    value={a.status}
                    onChange={(e) => void updateApplicationStatus(a._id, e.target.value)}
                    className="glass-input px-2.5 py-1.5 rounded-xl text-xs"
                  >
                    {['applied', 'shortlisted', 'assessment_scheduled', 'interview_scheduled', 'selected', 'rejected'].map((s) => (
                      <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>
                    ))}
                  </select>
                </div>
              </GlassCard>
            ))
          )}
        </div>
      ) : tab === 'companies' ? (
        <div className="space-y-3">
          <div className="flex justify-end">
            <GlassButton size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => setCompModal(true)}>
              Add Company Profile
            </GlassButton>
          </div>
          {companies.map((c) => (
            <GlassCard key={c._id} className="p-4 flex items-center justify-between">
              <div>
                <p className="text-sm font-bold">{c.name}</p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {[c.industry, c.location, c.contactEmail].filter(Boolean).join(' · ') || 'No metadata'}
                </p>
              </div>
            </GlassCard>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <GlassCard className="p-4">
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Total Published</p>
            <p className="text-2xl font-bold mt-1">{analytics?.totalPublished ?? 0}</p>
          </GlassCard>
          <GlassCard className="p-4">
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Active Drives</p>
            <p className="text-2xl font-bold mt-1 text-emerald-600">{analytics?.activeOpportunities ?? 0}</p>
          </GlassCard>
          <GlassCard className="p-4">
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Upcoming Deadlines (7d)</p>
            <p className="text-2xl font-bold mt-1 text-amber-600">{analytics?.upcomingDeadlines ?? 0}</p>
          </GlassCard>
          <GlassCard className="p-4">
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Total Applications</p>
            <p className="text-2xl font-bold mt-1 text-indigo-600">{analytics?.totalApplications ?? 0}</p>
          </GlassCard>
        </div>
      )}

      {/* Create / Edit Opportunity Modal */}
      <Modal isOpen={oppModal} onClose={() => setOppModal(false)} title={editingOppId ? 'Edit Placement Drive' : 'Create Placement Drive'} size="lg">
        <div className="flex flex-col gap-3 max-h-[70vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <GlassInput label="Company Name" value={oppForm.companyName} onChange={(e) => setOppForm((p) => ({ ...p, companyName: e.target.value }))} />
            <GlassInput label="Company Logo URL (optional)" value={oppForm.companyLogoUrl} onChange={(e) => setOppForm((p) => ({ ...p, companyLogoUrl: e.target.value }))} placeholder="https://..." />
            <GlassInput label="Job / Internship Title" value={oppForm.title} onChange={(e) => setOppForm((p) => ({ ...p, title: e.target.value }))} />
          </div>
          <GlassTextarea label="Job Description" rows={3} value={oppForm.description} onChange={(e) => setOppForm((p) => ({ ...p, description: e.target.value }))} />
          <GlassTextarea label="Responsibilities (one per line, optional)" rows={3} value={oppForm.responsibilities} onChange={(e) => setOppForm((p) => ({ ...p, responsibilities: e.target.value }))} placeholder="Build scalable APIs&#10;Collaborate with product teams" />
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <GlassInput label="Location" value={oppForm.location} onChange={(e) => setOppForm((p) => ({ ...p, location: e.target.value }))} />
            <GlassSelect
              label="Work Mode"
              value={oppForm.workMode}
              onChange={(val) => setOppForm((p) => ({ ...p, workMode: val }))}
              options={[
                { value: 'onsite', label: 'On-site' },
                { value: 'hybrid', label: 'Hybrid' },
                { value: 'remote', label: 'Remote' },
              ]}
            />
            <GlassSelect
              label="Employment Type"
              value={oppForm.employmentType}
              onChange={(val) => setOppForm((p) => ({ ...p, employmentType: val }))}
              options={[
                { value: 'full_time', label: 'Full-Time' },
                { value: 'internship', label: 'Internship' },
                { value: 'intern_to_fte', label: 'Intern + FTE' },
                { value: 'part_time', label: 'Part-Time' },
                { value: 'contract', label: 'Contract' },
              ]}
            />
            <GlassInput label="Salary / Stipend" value={oppForm.ctcDisplay} onChange={(e) => setOppForm((p) => ({ ...p, ctcDisplay: e.target.value }))} placeholder="12 LPA or ₹40k/mo" />
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <GlassInput label="Min CGPA" type="number" step="0.1" value={oppForm.minCgpa} onChange={(e) => setOppForm((p) => ({ ...p, minCgpa: e.target.value }))} />
            <GlassInput label="Max Backlogs" type="number" value={oppForm.maxActiveBacklogs} onChange={(e) => setOppForm((p) => ({ ...p, maxActiveBacklogs: e.target.value }))} />
            <GlassInput label="Deadline" type="date" value={oppForm.applicationDeadline} onChange={(e) => setOppForm((p) => ({ ...p, applicationDeadline: e.target.value }))} />
            <GlassInput label="Drive Date" type="date" value={oppForm.driveDate} onChange={(e) => setOppForm((p) => ({ ...p, driveDate: e.target.value }))} />
            <GlassSelect
              label="Status"
              value={oppForm.status}
              onChange={(val) => setOppForm((p) => ({ ...p, status: val }))}
              options={[
                { value: 'draft', label: 'Draft' },
                { value: 'scheduled', label: 'Scheduled' },
                { value: 'published', label: 'Published' },
                { value: 'closed', label: 'Closed' },
                { value: 'archived', label: 'Archived' },
              ]}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <GlassInput label="Eligible Degrees (comma)" value={oppForm.eligibleDegrees} onChange={(e) => setOppForm((p) => ({ ...p, eligibleDegrees: e.target.value }))} />
            <GlassInput label="Eligible Branches (comma)" value={oppForm.eligibleBranches} onChange={(e) => setOppForm((p) => ({ ...p, eligibleBranches: e.target.value }))} />
            <GlassInput label="Graduation Years (comma)" value={oppForm.eligibleGraduationYears} onChange={(e) => setOppForm((p) => ({ ...p, eligibleGraduationYears: e.target.value }))} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput label="Required Skills (comma-separated)" value={oppForm.requiredSkills} onChange={(e) => setOppForm((p) => ({ ...p, requiredSkills: e.target.value }))} placeholder="TypeScript, React, DSA" />
            <GlassInput label="Application URL (external)" value={oppForm.applicationUrl} onChange={(e) => setOppForm((p) => ({ ...p, applicationUrl: e.target.value }))} placeholder="https://careers.company.com/..." />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput label="Selection Process (comma-separated)" value={oppForm.selectionProcess} onChange={(e) => setOppForm((p) => ({ ...p, selectionProcess: e.target.value }))} />
            <GlassInput label="Other Eligibility Criteria (optional)" value={oppForm.otherEligibilityConditions} onChange={(e) => setOppForm((p) => ({ ...p, otherEligibilityConditions: e.target.value }))} />
          </div>
          <GlassTextarea label="Additional Instructions (optional)" rows={2} value={oppForm.additionalInstructions} onChange={(e) => setOppForm((p) => ({ ...p, additionalInstructions: e.target.value }))} />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setOppModal(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={saveOpportunity}>
              {editingOppId ? 'Save Changes' : 'Save Opportunity'}
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Add Company Modal */}
      <Modal isOpen={compModal} onClose={() => setCompModal(false)} title="Add Company Profile" size="md">
        <div className="flex flex-col gap-3">
          <GlassInput label="Company Name" value={compForm.name} onChange={(e) => setCompForm((p) => ({ ...p, name: e.target.value }))} />
          <GlassInput label="Industry" value={compForm.industry} onChange={(e) => setCompForm((p) => ({ ...p, industry: e.target.value }))} />
          <GlassInput label="Location" value={compForm.location} onChange={(e) => setCompForm((p) => ({ ...p, location: e.target.value }))} />
          <GlassInput label="Contact Email" value={compForm.contactEmail} onChange={(e) => setCompForm((p) => ({ ...p, contactEmail: e.target.value }))} />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setCompModal(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={saveCompany}>Save Company</GlassButton>
          </div>
        </div>
      </Modal>

      {/* Announcement Modal */}
      <Modal isOpen={Boolean(annModalOpp)} onClose={() => setAnnModalOpp(null)} title={`Post Announcement — ${annModalOpp?.companyName || ''}`} size="md">
        <div className="flex flex-col gap-3">
          <GlassInput label="Announcement Title" value={annForm.title} onChange={(e) => setAnnForm((p) => ({ ...p, title: e.target.value }))} />
          <GlassTextarea label="Message" rows={4} value={annForm.message} onChange={(e) => setAnnForm((p) => ({ ...p, message: e.target.value }))} />
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setAnnModalOpp(null)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={postAnnouncement}>Publish & Notify Applicants</GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
