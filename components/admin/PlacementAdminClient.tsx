'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Archive,
  ArchiveRestore,
  Briefcase,
  Building2,
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Globe,
  Megaphone,
  MousePointerClick,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassCard } from '@/components/ui/GlassCard'
import { GlassInput, GlassSelect, GlassTextarea } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { extractErrorMessage, parseApiError } from '@/lib/errors/extract-error-message'

interface SupportingDoc {
  id: string
  name: string
  url: string
  type: 'jd' | 'brochure' | 'slides' | 'other'
}

interface OpportunityRow {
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
  eligibleDegrees: string[]
  eligibleBranches: string[]
  eligibleGraduationYears: number[]
  requiredSkills: string[]
  maxActiveBacklogs?: number | null
  otherEligibilityConditions?: string
  selectionProcess: string[]
  applicationMethod?: 'external' | 'internal' | 'email'
  applicationUrl?: string
  applicationEmail?: string
  applicationOpenAt?: string | null
  applicationDeadline?: string | null
  driveDate?: string | null
  supportingDocuments?: SupportingDoc[]
  viewCount?: number
  applyClickCount?: number
  status: 'draft' | 'scheduled' | 'published' | 'closed' | 'archived'
  applicationCount?: number
  createdAt?: string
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
  totalOpportunities: number
  totalPublished: number
  activeOpportunities: number
  upcomingDrives: number
  upcomingDeadlines: number
  expiredOpportunities: number
  draftOpportunities: number
  totalApplications: number
  totalViews: number
  totalApplyClicks: number
  ctrPct: number
  eligibleStudentsBaseline: number
  statusDistribution: Record<string, number>
  companyActivity: Array<{ companyName: string; drivesCount: number; publishedCount: number }>
  opportunityEngagement: Array<{
    id: string
    companyName: string
    title: string
    status: string
    applicationMethod: string
    views: number
    applyClicks: number
    ctrPct: number
  }>
}

const INITIAL_OPP_FORM = {
  companyName: '',
  companyLogoUrl: '',
  companyWebsite: '',
  companyDescription: '',
  industry: '',
  openingsCount: '',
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
  eligibleDegrees: 'B.Tech, MCA',
  eligibleBranches: 'CSE, IT',
  eligibleGraduationYears: '2027',
  requiredSkills: '',
  maxActiveBacklogs: '0',
  otherEligibilityConditions: '',
  selectionProcess: 'Online Assessment, Technical Interview, HR Interview',
  applicationMethod: 'external' as 'external' | 'internal' | 'email',
  applicationUrl: '',
  applicationEmail: '',
  applicationOpenAt: '',
  applicationDeadline: '',
  driveDate: '',
  supportingDocuments: [] as SupportingDoc[],
  status: 'draft',
}

export function PlacementAdminClient({
  adminName,
  adminRole,
}: {
  adminName: string
  adminRole: string
}) {
  const { success, error: toastError, warning: toastWarning } = useToast()
  const [tab, setTab] = useState<'opportunities' | 'applications' | 'companies' | 'analytics'>('opportunities')
  const [opportunities, setOpportunities] = useState<OpportunityRow[]>([])
  const [companies, setCompanies] = useState<CompanyRow[]>([])
  const [applications, setApplications] = useState<ApplicationRow[]>([])
  const [analytics, setAnalytics] = useState<PlacementAnalytics | null>(null)
  const [loading, setLoading] = useState(true)

  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<'all' | 'published' | 'scheduled' | 'draft' | 'closed' | 'archived'>('all')

  const [oppModal, setOppModal] = useState(false)
  const [modalStep, setModalStep] = useState<1 | 2 | 3 | 4>(1)
  const [editingOppId, setEditingOppId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [uploadingLogo, setUploadingLogo] = useState(false)
  const [uploadingDoc, setUploadingDoc] = useState(false)
  const [oppForm, setOppForm] = useState(INITIAL_OPP_FORM)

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

  const [deleteTargetOpp, setDeleteTargetOpp] = useState<OpportunityRow | null>(null)
  const [deleteReason, setDeleteReason] = useState('')
  const [deleting, setDeleting] = useState(false)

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

  const filteredOpportunities = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return opportunities.filter((o) => {
      if (statusFilter !== 'all' && o.status !== statusFilter) return false
      if (!q) return true
      return (
        o.companyName.toLowerCase().includes(q) ||
        o.title.toLowerCase().includes(q) ||
        o.location.toLowerCase().includes(q)
      )
    })
  }, [opportunities, searchQuery, statusFilter])

  const openCreateOpp = () => {
    setEditingOppId(null)
    setModalStep(1)
    setOppForm(INITIAL_OPP_FORM)
    setOppModal(true)
  }

  const openEditOpp = (o: OpportunityRow) => {
    setEditingOppId(o._id)
    setModalStep(1)
    setOppForm({
      companyName: o.companyName,
      companyLogoUrl: o.companyLogoUrl || '',
      companyWebsite: o.companyWebsite || '',
      companyDescription: o.companyDescription || '',
      industry: o.industry || '',
      openingsCount: o.openingsCount != null ? String(o.openingsCount) : '',
      title: o.title,
      description: o.description,
      responsibilities: (o.responsibilities ?? []).join('\n'),
      additionalInstructions: o.additionalInstructions || '',
      roleCategory: o.roleCategory,
      location: o.location,
      workMode: o.workMode,
      employmentType: o.employmentType,
      ctcDisplay: o.ctcDisplay || '',
      minCgpa: o.minCgpa != null ? String(o.minCgpa) : '',
      eligibleDegrees: o.eligibleDegrees.join(', '),
      eligibleBranches: o.eligibleBranches.join(', '),
      eligibleGraduationYears: o.eligibleGraduationYears.join(', '),
      requiredSkills: o.requiredSkills.join(', '),
      maxActiveBacklogs: o.maxActiveBacklogs != null ? String(o.maxActiveBacklogs) : '',
      otherEligibilityConditions: o.otherEligibilityConditions || '',
      selectionProcess: o.selectionProcess.join(', '),
      applicationMethod: o.applicationMethod || (o.applicationUrl ? 'external' : 'internal'),
      applicationUrl: o.applicationUrl || '',
      applicationEmail: o.applicationEmail || '',
      applicationOpenAt: o.applicationOpenAt ? o.applicationOpenAt.slice(0, 10) : '',
      applicationDeadline: o.applicationDeadline ? o.applicationDeadline.slice(0, 10) : '',
      driveDate: o.driveDate ? o.driveDate.slice(0, 10) : '',
      supportingDocuments: o.supportingDocuments ?? [],
      status: o.status,
    })
    setOppModal(true)
  }

  const uploadPlacementAsset = async (file: File, kind: 'logo' | 'document', docType: SupportingDoc['type'] = 'jd') => {
    if (kind === 'logo') setUploadingLogo(true)
    else setUploadingDoc(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('kind', kind)
      const res = await fetch('/api/admin/placement/upload', { method: 'POST', body: fd })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Upload failed')

      if (kind === 'logo') {
        setOppForm((p) => ({ ...p, companyLogoUrl: d.url }))
        success('Company logo uploaded')
      } else {
        setOppForm((p) => ({
          ...p,
          supportingDocuments: [
            ...p.supportingDocuments,
            { id: d.fileId, name: d.name, url: d.url, type: docType },
          ],
        }))
        success(`Attached ${d.name}`)
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      if (kind === 'logo') setUploadingLogo(false)
      else setUploadingDoc(false)
    }
  }

  const externalUrlError = useMemo(() => {
    if (oppForm.applicationMethod !== 'external' && !oppForm.applicationUrl.trim()) return ''
    const raw = oppForm.applicationUrl.trim()
    if (!raw) return 'External application URL is required.'
    try {
      const parsed = new URL(raw)
      if (parsed.protocol !== 'https:') return 'Public external application links must use HTTPS (https://...).'
      if (!parsed.hostname.includes('.')) return 'Enter a valid public domain name.'
      return ''
    } catch {
      return 'Enter a valid HTTPS URL (e.g. https://careers.company.com/apply).'
    }
  }, [oppForm.applicationMethod, oppForm.applicationUrl])

  const saveOpportunity = async (targetStatus?: 'draft' | 'scheduled' | 'published') => {
    if (!oppForm.companyName.trim() || !oppForm.title.trim() || !oppForm.description.trim()) {
      toastError('Company name, job title, and job description are required.')
      return
    }
    if (oppForm.applicationMethod === 'external' && externalUrlError) {
      toastError(externalUrlError)
      setModalStep(3)
      return
    }

    setSaving(true)
    try {
      const payload = {
        ...oppForm,
        status: targetStatus ?? oppForm.status,
      }
      const res = await fetch('/api/admin/placement/opportunities', {
        method: editingOppId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingOppId ? { id: editingOppId, ...payload } : payload),
      })
      if (!res.ok) throw new Error(await parseApiError(res, 'Failed to save placement opportunity.'))
      const d = await res.json()
      success(
        targetStatus === 'published'
          ? `Published!${d.notifiedCount ? ` Notified ${d.notifiedCount} eligible student(s).` : ''}`
          : editingOppId
            ? 'Placement updated'
            : 'Placement saved',
      )
      setOppModal(false)
      await loadAll()
    } catch (e) {
      toastError(extractErrorMessage(e, 'Unable to save placement. Please try again.'))
    } finally {
      setSaving(false)
    }
  }

  const duplicateOpportunity = async (o: OpportunityRow) => {
    try {
      const res = await fetch('/api/admin/placement/opportunities', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'duplicate', sourceId: o._id }),
      })
      if (!res.ok) throw new Error(await parseApiError(res, 'Unable to duplicate placement.'))
      success(`Duplicated "${o.title}" as draft`)
      await loadAll()
    } catch (e) {
      toastError(extractErrorMessage(e, 'Unable to duplicate placement. Please try again.'))
    }
  }

  const updateOppStatus = async (o: OpportunityRow, status: string) => {
    if (status === 'archived') {
      if (!window.confirm(`Archive "${o.companyName} — ${o.title}"? Historical records will be preserved.`)) {
        return
      }
    }
    try {
      const res = await fetch('/api/admin/placement/opportunities', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: o._id, status }),
      })
      if (!res.ok) throw new Error(await parseApiError(res, 'Unable to update placement status.'))
      success(`Placement marked ${status}`)
      await loadAll()
    } catch (e) {
      toastError(extractErrorMessage(e, 'Unable to update placement status. Please try again.'))
    }
  }

  const unarchiveOpportunity = async (o: OpportunityRow) => {
    try {
      const res = await fetch('/api/admin/placement/opportunities', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: o._id, action: 'unarchive' }),
      })
      if (!res.ok) throw new Error(await parseApiError(res, 'Unable to unarchive placement.'))
      const d = await res.json()
      success(`Restored to ${d.restoredStatus || d.opportunity?.status || 'previous status'}`)
      await loadAll()
    } catch (e) {
      toastError(extractErrorMessage(e, 'Unable to unarchive placement. Please try again.'))
    }
  }

  const confirmDeleteOpportunity = async () => {
    if (!deleteTargetOpp || deleting) return
    setDeleting(true)
    try {
      const res = await fetch(`/api/admin/placement/opportunities?id=${encodeURIComponent(deleteTargetOpp._id)}`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: deleteReason.trim() || undefined }),
      })
      if (!res.ok) {
        const msg = await parseApiError(res, 'Unable to delete placement. Please try again.')
        throw new Error(msg)
      }
      const d = await res.json()
      const ns = d.notificationSummary as
        | { totalRecipients?: number; inAppSent?: number; emailSentToSmtp?: number; emailSkipped?: number; emailFailed?: number }
        | undefined
      const msg =
        ns && (ns.totalRecipients ?? 0) > 0
          ? `Placement removed. Notified ${ns.totalRecipients} applicant(s) — In-app: ${ns.inAppSent ?? 0}, Email: ${ns.emailSentToSmtp ?? 0} sent / ${ns.emailSkipped ?? 0} skipped / ${ns.emailFailed ?? 0} failed.`
          : 'Placement removed from active listings.'
      if (d.notificationWarning) {
        toastWarning(`${msg} ${String(d.notificationWarning)}`)
      } else {
        success(msg)
      }
      setDeleteTargetOpp(null)
      setDeleteReason('')
      await loadAll()
    } catch (e) {
      toastError(extractErrorMessage(e, 'Unable to delete placement. Please try again.'))
    } finally {
      setDeleting(false)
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
      if (!res.ok) throw new Error(await parseApiError(res, 'Failed to add company profile.'))
      success('Company profile created')
      setCompModal(false)
      setCompForm({ name: '', industry: '', location: '', website: '', contactEmail: '' })
      await loadAll()
    } catch (e) {
      toastError(extractErrorMessage(e, 'Failed to save company profile.'))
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
    <div className="min-h-screen w-full min-w-0 overflow-x-hidden px-4 py-5 sm:px-6 lg:px-8 lg:py-6 space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
            Placement Administration Portal
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Signed in as <span className="font-semibold">{adminName}</span> ({adminRole}) · Campus Placement Management
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <GlassButton size="sm" variant="secondary" icon={<RefreshCw size={13} />} onClick={() => void loadAll()}>
            Refresh
          </GlassButton>
          <GlassButton size="sm" variant="primary" icon={<Plus size={14} />} onClick={openCreateOpp}>
            + Add Placement
          </GlassButton>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3.5">
        <GlassCard className="p-4 h-full flex flex-col justify-between">
          <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>Total Placements</p>
          <p className="text-xl font-bold mt-1">{analytics?.totalOpportunities ?? opportunities.filter((o) => o.status !== 'archived').length}</p>
        </GlassCard>
        <GlassCard className="p-4 h-full flex flex-col justify-between">
          <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>Active Drives</p>
          <p className="text-xl font-bold mt-1 text-emerald-600">{analytics?.activeOpportunities ?? 0}</p>
        </GlassCard>
        <GlassCard className="p-4 h-full flex flex-col justify-between">
          <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>Upcoming Drives</p>
          <p className="text-xl font-bold mt-1 text-sky-600">{analytics?.upcomingDrives ?? 0}</p>
        </GlassCard>
        <GlassCard className="p-4 h-full flex flex-col justify-between">
          <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>Expired / Closed</p>
          <p className="text-xl font-bold mt-1 text-amber-600">{analytics?.expiredOpportunities ?? 0}</p>
        </GlassCard>
        <GlassCard className="p-4 h-full flex flex-col justify-between">
          <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>Drafts</p>
          <p className="text-xl font-bold mt-1 text-slate-500">{analytics?.draftOpportunities ?? 0}</p>
        </GlassCard>
        <GlassCard className="p-4 h-full flex flex-col justify-between">
          <p className="text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>Apply Clicks (CTR)</p>
          <p className="text-xl font-bold mt-1 text-indigo-600">
            {analytics?.totalApplyClicks ?? 0} <span className="text-xs font-medium">({analytics?.ctrPct ?? 0}%)</span>
          </p>
        </GlassCard>
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'opportunities' as const, label: `Placements (${opportunities.length})`, Icon: Briefcase },
          { id: 'applications' as const, label: `Applications (${applications.length})`, Icon: Users },
          { id: 'companies' as const, label: `Companies (${companies.length})`, Icon: Building2 },
          { id: 'analytics' as const, label: 'Engagement & Analytics', Icon: CheckCircle2 },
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
        <div className="space-y-4 w-full min-w-0">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {(['all', 'published', 'scheduled', 'draft', 'closed', 'archived'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold capitalize transition-all ${
                    statusFilter === st ? 'bg-indigo-600 text-white' : 'glass-subtle'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
            <div className="relative w-full lg:flex-1 lg:max-w-md xl:max-w-lg min-w-0">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search company, role, location..."
                className="w-full pl-8 pr-3 py-2 rounded-xl text-xs glass-subtle outline-none"
              />
            </div>
          </div>

          {filteredOpportunities.length === 0 ? (
            <GlassCard className="py-10 px-6 flex flex-col items-center justify-center text-center">
              <div className="w-11 h-11 rounded-2xl bg-indigo-500/10 text-indigo-600 flex items-center justify-center mb-3">
                <Briefcase size={20} />
              </div>
              <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                {opportunities.length === 0 ? 'No placements yet' : 'No matching placements'}
              </h3>
              <p className="text-xs mt-1 max-w-md" style={{ color: 'var(--text-muted)' }}>
                {opportunities.length === 0
                  ? 'Create your first campus placement drive or internship opportunity so eligible students can view and apply.'
                  : 'Try adjusting your status filter or search query to see other placement drives.'}
              </p>
              <div className="mt-4 flex items-center gap-2">
                {opportunities.length > 0 && (searchQuery || statusFilter !== 'all') && (
                  <GlassButton
                    size="sm"
                    variant="secondary"
                    onClick={() => {
                      setSearchQuery('')
                      setStatusFilter('all')
                    }}
                  >
                    Clear Filters
                  </GlassButton>
                )}
                <GlassButton size="sm" variant="primary" icon={<Plus size={14} />} onClick={openCreateOpp}>
                  Add Placement
                </GlassButton>
              </div>
            </GlassCard>
          ) : (
            filteredOpportunities.map((o) => (
              <GlassCard key={o._id} className="p-4 w-full flex flex-col xl:flex-row xl:items-center justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  {o.companyLogoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={o.companyLogoUrl}
                      alt={o.companyName}
                      className="w-10 h-10 rounded-xl object-contain bg-white/80 p-1 border border-slate-200/50 shrink-0"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-600 font-bold text-sm flex items-center justify-center shrink-0">
                      {o.companyName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                        {o.companyName} — {o.title}
                      </span>
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600">
                        {o.status}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-500/10 text-slate-600">
                        {o.applicationMethod === 'external'
                          ? 'External Link'
                          : o.applicationMethod === 'email'
                            ? 'Email Apply'
                            : 'Internal LifeFlow'}
                      </span>
                      {o.ctcDisplay && (
                        <span className="text-[11px] font-semibold text-emerald-600">{o.ctcDisplay}</span>
                      )}
                    </div>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {o.location} · {o.workMode} · {o.employmentType.replace(/_/g, ' ')}
                      {o.minCgpa != null ? ` · Min CGPA ${o.minCgpa}` : ''}
                      {o.applicationDeadline ? ` · Deadline: ${o.applicationDeadline.slice(0, 10)}` : ''}
                      {` · ${o.viewCount ?? 0} views · ${o.applyClickCount ?? 0} link clicks · ${o.applicationCount ?? 0} internal apps`}
                    </p>
                  </div>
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
                    <GlassButton size="sm" variant="primary" onClick={() => void updateOppStatus(o, 'published')}>
                      Publish
                    </GlassButton>
                  )}
                  {o.status === 'published' && (
                    <>
                      <GlassButton size="sm" variant="secondary" onClick={() => void updateOppStatus(o, 'draft')}>
                        Unpublish
                      </GlassButton>
                      <GlassButton size="sm" variant="secondary" onClick={() => void updateOppStatus(o, 'closed')}>
                        Close
                      </GlassButton>
                    </>
                  )}
                  {o.status !== 'archived' ? (
                    <GlassButton size="sm" variant="secondary" icon={<Archive size={12} />} onClick={() => void updateOppStatus(o, 'archived')}>
                      Archive
                    </GlassButton>
                  ) : (
                    <GlassButton size="sm" variant="primary" icon={<ArchiveRestore size={12} />} onClick={() => void unarchiveOpportunity(o)}>
                      Unarchive
                    </GlassButton>
                  )}
                  <GlassButton size="sm" variant="secondary" icon={<Copy size={12} />} onClick={() => void duplicateOpportunity(o)}>
                    Duplicate
                  </GlassButton>
                  <GlassButton size="sm" variant="secondary" icon={<Megaphone size={12} />} onClick={() => setAnnModalOpp(o)}>
                    Announce
                  </GlassButton>
                  <GlassButton size="sm" variant="secondary" onClick={() => openEditOpp(o)}>
                    Edit
                  </GlassButton>
                  <GlassButton
                    size="sm"
                    variant="danger"
                    icon={<Trash2 size={12} />}
                    onClick={() => {
                      setDeleteTargetOpp(o)
                      setDeleteReason('')
                    }}
                  >
                    Delete
                  </GlassButton>
                </div>
              </GlassCard>
            ))
          )}
        </div>
      ) : tab === 'applications' ? (
        <div className="space-y-2.5">
          {applications.length === 0 ? (
            <GlassCard className="p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              No student applications yet.
            </GlassCard>
          ) : (
            applications.map((a) => (
              <GlassCard key={a._id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                    {a.student?.fullName || 'Student'} ({a.student?.enrollmentNumber || '—'})
                  </p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {a.opportunity?.companyName} — {a.opportunity?.title} · {a.student?.degree} {a.student?.branch} ({a.student?.expectedGraduationYear})
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <GlassSelect
                    value={a.status}
                    onChange={(val) => void updateApplicationStatus(a._id, val)}
                    options={[
                      { value: 'applied', label: 'Applied' },
                      { value: 'shortlisted', label: 'Shortlisted' },
                      { value: 'interview', label: 'Interview' },
                      { value: 'selected', label: 'Selected' },
                      { value: 'rejected', label: 'Rejected' },
                    ]}
                  />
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
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <GlassCard className="p-4">
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Total Views</p>
              <p className="text-2xl font-bold mt-1">{analytics?.totalViews ?? 0}</p>
            </GlassCard>
            <GlassCard className="p-4">
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Application Link Clicks</p>
              <p className="text-2xl font-bold mt-1 text-indigo-600">{analytics?.totalApplyClicks ?? 0}</p>
            </GlassCard>
            <GlassCard className="p-4">
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Click-Through Rate</p>
              <p className="text-2xl font-bold mt-1 text-emerald-600">{analytics?.ctrPct ?? 0}%</p>
            </GlassCard>
            <GlassCard className="p-4">
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Internal Applications</p>
              <p className="text-2xl font-bold mt-1 text-amber-600">{analytics?.totalApplications ?? 0}</p>
            </GlassCard>
          </div>

          <GlassCard className="p-4 space-y-3">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <MousePointerClick size={14} /> Opportunity Engagement Breakdown
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b border-slate-200/40" style={{ color: 'var(--text-muted)' }}>
                    <th className="py-2 pr-3">Placement</th>
                    <th className="py-2 pr-3">Method</th>
                    <th className="py-2 pr-3">Views</th>
                    <th className="py-2 pr-3">Apply Clicks</th>
                    <th className="py-2">CTR</th>
                  </tr>
                </thead>
                <tbody>
                  {(analytics?.opportunityEngagement ?? []).map((row) => (
                    <tr key={row.id} className="border-b border-slate-200/20">
                      <td className="py-2 pr-3 font-medium">{row.companyName} — {row.title}</td>
                      <td className="py-2 pr-3 capitalize">{row.applicationMethod}</td>
                      <td className="py-2 pr-3">{row.views}</td>
                      <td className="py-2 pr-3">{row.applyClicks}</td>
                      <td className="py-2 font-semibold">{row.ctrPct}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </GlassCard>
        </div>
      )}

      {/* Multi-Step Create / Edit Placement Modal */}
      <Modal
        isOpen={oppModal}
        onClose={() => setOppModal(false)}
        title={editingOppId ? 'Edit Placement Drive' : 'Add New Placement Drive'}
        size="lg"
      >
        <div className="space-y-4">
          {/* Stepper */}
          <div className="grid grid-cols-4 gap-2">
            {[
              { step: 1 as const, label: '1. Company' },
              { step: 2 as const, label: '2. Role & Eligibility' },
              { step: 3 as const, label: '3. Apply & Docs' },
              { step: 4 as const, label: '4. Preview & Publish' },
            ].map((s) => (
              <button
                key={s.step}
                type="button"
                onClick={() => setModalStep(s.step)}
                className={`py-2 px-2 rounded-xl text-[11px] font-semibold text-center transition-all ${
                  modalStep === s.step ? 'bg-indigo-600 text-white' : 'glass-subtle'
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="max-h-[60vh] overflow-y-auto pr-1 space-y-3">
            {modalStep === 1 && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <GlassInput
                    label="Company Name *"
                    value={oppForm.companyName}
                    onChange={(e) => setOppForm((p) => ({ ...p, companyName: e.target.value }))}
                  />
                  <GlassInput
                    label="Industry"
                    value={oppForm.industry}
                    onChange={(e) => setOppForm((p) => ({ ...p, industry: e.target.value }))}
                    placeholder="e.g. Cloud & AI, FinTech"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
                  <GlassInput
                    label="Company Website"
                    value={oppForm.companyWebsite}
                    onChange={(e) => setOppForm((p) => ({ ...p, companyWebsite: e.target.value }))}
                    placeholder="https://company.com"
                  />
                  <div>
                    <label className="block text-xs font-semibold mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                      Company Logo (PNG/JPG/WebP, max 2 MB)
                    </label>
                    <div className="flex items-center gap-2">
                      <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold glass-subtle hover:opacity-80">
                        <Upload size={13} /> {uploadingLogo ? 'Uploading...' : 'Upload Logo'}
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const f = e.target.files?.[0]
                            if (f) void uploadPlacementAsset(f, 'logo')
                          }}
                        />
                      </label>
                      {oppForm.companyLogoUrl && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={oppForm.companyLogoUrl}
                          alt="Logo preview"
                          className="w-9 h-9 rounded-lg object-contain bg-white p-0.5 border border-slate-200"
                        />
                      )}
                    </div>
                  </div>
                </div>
                <GlassTextarea
                  label="Company Description"
                  rows={3}
                  value={oppForm.companyDescription}
                  onChange={(e) => setOppForm((p) => ({ ...p, companyDescription: e.target.value }))}
                  placeholder="Brief overview of the company, culture, and products..."
                />
              </>
            )}

            {modalStep === 2 && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <GlassInput
                    label="Job / Internship Title *"
                    value={oppForm.title}
                    onChange={(e) => setOppForm((p) => ({ ...p, title: e.target.value }))}
                  />
                  <GlassInput
                    label="Number of Openings"
                    type="number"
                    min="1"
                    value={oppForm.openingsCount}
                    onChange={(e) => setOppForm((p) => ({ ...p, openingsCount: e.target.value }))}
                    placeholder="e.g. 10"
                  />
                </div>
                <GlassTextarea
                  label="Job Description *"
                  rows={3}
                  value={oppForm.description}
                  onChange={(e) => setOppForm((p) => ({ ...p, description: e.target.value }))}
                />
                <GlassTextarea
                  label="Responsibilities (one per line)"
                  rows={2}
                  value={oppForm.responsibilities}
                  onChange={(e) => setOppForm((p) => ({ ...p, responsibilities: e.target.value }))}
                />
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <GlassInput
                    label="Location"
                    value={oppForm.location}
                    onChange={(e) => setOppForm((p) => ({ ...p, location: e.target.value }))}
                  />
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
                    label="Job Type"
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
                  <GlassInput
                    label="Package / Stipend"
                    value={oppForm.ctcDisplay}
                    onChange={(e) => setOppForm((p) => ({ ...p, ctcDisplay: e.target.value }))}
                    placeholder="12 LPA or ₹40k/mo"
                  />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <GlassInput
                    label="Min CGPA"
                    type="number"
                    step="0.1"
                    value={oppForm.minCgpa}
                    onChange={(e) => setOppForm((p) => ({ ...p, minCgpa: e.target.value }))}
                  />
                  <GlassInput
                    label="Max Backlogs"
                    type="number"
                    value={oppForm.maxActiveBacklogs}
                    onChange={(e) => setOppForm((p) => ({ ...p, maxActiveBacklogs: e.target.value }))}
                  />
                  <GlassInput
                    label="Graduation Years"
                    value={oppForm.eligibleGraduationYears}
                    onChange={(e) => setOppForm((p) => ({ ...p, eligibleGraduationYears: e.target.value }))}
                  />
                  <GlassInput
                    label="Required Skills"
                    value={oppForm.requiredSkills}
                    onChange={(e) => setOppForm((p) => ({ ...p, requiredSkills: e.target.value }))}
                    placeholder="React, Node.js, SQL"
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <GlassInput
                    label="Eligible Degrees (comma-separated)"
                    value={oppForm.eligibleDegrees}
                    onChange={(e) => setOppForm((p) => ({ ...p, eligibleDegrees: e.target.value }))}
                  />
                  <GlassInput
                    label="Eligible Branches (comma-separated)"
                    value={oppForm.eligibleBranches}
                    onChange={(e) => setOppForm((p) => ({ ...p, eligibleBranches: e.target.value }))}
                  />
                </div>
              </>
            )}

            {modalStep === 3 && (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <GlassSelect
                    label="Application Method"
                    value={oppForm.applicationMethod}
                    onChange={(val) =>
                      setOppForm((p) => ({
                        ...p,
                        applicationMethod: val as 'external' | 'internal' | 'email',
                      }))
                    }
                    options={[
                      { value: 'external', label: 'External Application Link (HTTPS)' },
                      { value: 'internal', label: 'Internal LifeFlow Application' },
                      { value: 'email', label: 'Email Application' },
                    ]}
                  />
                  {oppForm.applicationMethod === 'email' ? (
                    <GlassInput
                      label="Application Email *"
                      type="email"
                      value={oppForm.applicationEmail}
                      onChange={(e) => setOppForm((p) => ({ ...p, applicationEmail: e.target.value }))}
                      placeholder="campus-hiring@company.com"
                    />
                  ) : (
                    <div>
                      <GlassInput
                        label={oppForm.applicationMethod === 'external' ? 'External Application URL (HTTPS) *' : 'Optional Reference URL (HTTPS)'}
                        value={oppForm.applicationUrl}
                        onChange={(e) => setOppForm((p) => ({ ...p, applicationUrl: e.target.value }))}
                        placeholder="https://careers.company.com/apply"
                      />
                      {externalUrlError && oppForm.applicationMethod === 'external' && (
                        <p className="text-[11px] text-rose-500 mt-1">{externalUrlError}</p>
                      )}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <GlassInput
                    label="Scheduled Open Date"
                    type="date"
                    value={oppForm.applicationOpenAt}
                    onChange={(e) => setOppForm((p) => ({ ...p, applicationOpenAt: e.target.value }))}
                  />
                  <GlassInput
                    label="Application Deadline"
                    type="date"
                    value={oppForm.applicationDeadline}
                    onChange={(e) => setOppForm((p) => ({ ...p, applicationDeadline: e.target.value }))}
                  />
                  <GlassInput
                    label="Drive Date"
                    type="date"
                    value={oppForm.driveDate}
                    onChange={(e) => setOppForm((p) => ({ ...p, driveDate: e.target.value }))}
                  />
                </div>

                <GlassInput
                  label="Selection Process (comma-separated)"
                  value={oppForm.selectionProcess}
                  onChange={(e) => setOppForm((p) => ({ ...p, selectionProcess: e.target.value }))}
                />
                <GlassTextarea
                  label="Additional Instructions"
                  rows={2}
                  value={oppForm.additionalInstructions}
                  onChange={(e) => setOppForm((p) => ({ ...p, additionalInstructions: e.target.value }))}
                />

                {/* Drag & Drop Document Upload */}
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault()
                    const f = e.dataTransfer.files?.[0]
                    if (f) void uploadPlacementAsset(f, 'document', 'jd')
                  }}
                  className="p-4 rounded-xl border border-dashed border-indigo-400/50 glass-subtle space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-semibold">Job Description PDF, Brochures & Supporting Docs</p>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        Drag & drop or choose PDF, DOC, DOCX, PNG, JPG (max 10 MB)
                      </p>
                    </div>
                    <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 text-white hover:opacity-90">
                      <Upload size={12} /> {uploadingDoc ? 'Uploading...' : 'Attach File'}
                      <input
                        type="file"
                        accept=".pdf,.doc,.docx,.png,.jpg,.jpeg"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0]
                          if (f) void uploadPlacementAsset(f, 'document', 'jd')
                        }}
                      />
                    </label>
                  </div>
                  {oppForm.supportingDocuments.length > 0 && (
                    <div className="space-y-1.5 pt-2">
                      {oppForm.supportingDocuments.map((doc) => (
                        <div key={doc.id} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/40 dark:bg-slate-900/40 text-xs">
                          <a
                            href={doc.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 font-medium text-indigo-600 hover:underline truncate"
                          >
                            <FileText size={12} /> {doc.name}
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              setOppForm((p) => ({
                                ...p,
                                supportingDocuments: p.supportingDocuments.filter((d) => d.id !== doc.id),
                              }))
                            }
                            className="text-rose-500 hover:opacity-75"
                          >
                            <X size={13} />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}

            {modalStep === 4 && (
              <GlassCard className="p-4 space-y-3">
                <div className="flex items-start gap-3">
                  {oppForm.companyLogoUrl && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={oppForm.companyLogoUrl} alt={oppForm.companyName} className="w-12 h-12 rounded-xl object-contain bg-white p-1 border" />
                  )}
                  <div>
                    <h4 className="text-base font-bold">{oppForm.companyName || 'Company Name'} — {oppForm.title || 'Job Title'}</h4>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      {oppForm.location} · {oppForm.workMode} · {oppForm.employmentType.replace(/_/g, ' ')} {oppForm.ctcDisplay ? `· ${oppForm.ctcDisplay}` : ''}
                    </p>
                  </div>
                </div>
                <p className="text-xs whitespace-pre-line">{oppForm.description || 'No description entered yet.'}</p>
                <div className="flex flex-wrap gap-2 text-[11px]">
                  <span className="px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600 font-semibold inline-flex items-center gap-1">
                    {oppForm.applicationMethod === 'external' ? <ExternalLink size={11} /> : <Globe size={11} />}
                    Method: {oppForm.applicationMethod}
                  </span>
                  {oppForm.applicationDeadline && (
                    <span className="px-2 py-0.5 rounded-full glass-subtle">Deadline: {oppForm.applicationDeadline}</span>
                  )}
                  <span className="px-2 py-0.5 rounded-full glass-subtle">
                    Attachments: {oppForm.supportingDocuments.length}
                  </span>
                </div>
              </GlassCard>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200/30">
            <div className="flex gap-2">
              {modalStep > 1 && (
                <GlassButton variant="secondary" size="sm" onClick={() => setModalStep((s) => (s - 1) as 1 | 2 | 3 | 4)}>
                  Back
                </GlassButton>
              )}
              {modalStep < 4 && (
                <GlassButton variant="secondary" size="sm" onClick={() => setModalStep((s) => (s + 1) as 1 | 2 | 3 | 4)}>
                  Next Step
                </GlassButton>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <GlassButton variant="secondary" size="sm" loading={saving} onClick={() => void saveOpportunity('draft')}>
                Save Draft
              </GlassButton>
              {oppForm.applicationOpenAt && (
                <GlassButton variant="secondary" size="sm" loading={saving} onClick={() => void saveOpportunity('scheduled')}>
                  Schedule
                </GlassButton>
              )}
              <GlassButton variant="primary" size="sm" loading={saving} onClick={() => void saveOpportunity('published')}>
                Publish Now
              </GlassButton>
            </div>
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

      {/* Safe Delete Confirmation Modal */}
      <Modal
        isOpen={Boolean(deleteTargetOpp)}
        onClose={() => {
          if (!deleting) setDeleteTargetOpp(null)
        }}
        title="Delete Placement Opportunity"
        size="md"
      >
        {deleteTargetOpp && (
          <div className="space-y-4">
            <div className="glass-subtle rounded-xl p-3.5 space-y-1">
              <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                {deleteTargetOpp.companyName} — {deleteTargetOpp.title}
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Active / historical applicants: <strong>{deleteTargetOpp.applicationCount ?? 0}</strong>
              </p>
            </div>

            {(deleteTargetOpp.applicationCount ?? 0) > 0 ? (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200 space-y-1">
                <p className="font-semibold">
                  {deleteTargetOpp.applicationCount} student(s) have applied to this placement.
                </p>
                <p>
                  All {deleteTargetOpp.applicationCount} student(s) will be notified individually via Push/In-app and verified Email before removing this listing from active student Jobs. Their application history and analytics will be preserved.
                </p>
              </div>
            ) : (
              <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                This placement will be removed from active student listings. Historical records and audit logs will be preserved.
              </p>
            )}

            <GlassTextarea
              label="Admin Reason (optional — included in student notifications & audit log)"
              rows={2}
              value={deleteReason}
              onChange={(e) => setDeleteReason(e.target.value)}
              placeholder="e.g. Drive cancelled by recruiter / role filled"
            />

            <div className="flex justify-end gap-2 pt-1">
              <GlassButton variant="secondary" disabled={deleting} onClick={() => setDeleteTargetOpp(null)}>
                Cancel
              </GlassButton>
              <GlassButton variant="danger" loading={deleting} onClick={() => void confirmDeleteOpportunity()}>
                {(deleteTargetOpp.applicationCount ?? 0) > 0
                  ? `Notify ${deleteTargetOpp.applicationCount} & Delete`
                  : 'Confirm Delete'}
              </GlassButton>
            </div>
          </div>
        )}
      </Modal>
    </div>
  )
}
