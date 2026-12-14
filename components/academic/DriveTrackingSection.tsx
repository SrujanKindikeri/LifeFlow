'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import {
  Bell,
  BellOff,
  Calendar,
  CheckCircle2,
  ClipboardList,
  Clock,
  Edit3,
  ExternalLink,
  FileText,
  History,
  Link2,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect, GlassTextarea } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'

interface PersonalDriveRow {
  _id: string
  companyName: string
  roleTitle: string
  jobDescription?: string
  applicationLink?: string
  appliedDate?: string
  applicationDeadline?: string
  driveDate?: string
  salaryOrStipend?: string
  status: string
  notes?: string
  interviewDetails?: {
    round?: string
    scheduledAt?: string
    locationOrLink?: string
    notes?: string
  }
  attachments?: Array<{ title: string; url?: string; vaultDocumentId?: string }>
  history?: Array<{ status: string; note?: string; at: string }>
  sourceOpportunityId?: string | null
  followUpStopped?: boolean
  updatedAt?: string
}

interface VerifiedApplicationRow {
  _id: string
  opportunityId: string
  status: string
  appliedAt?: string
  scheduledAssessmentAt?: string | null
  scheduledInterviewAt?: string | null
  adminRemarks?: string
  history?: Array<{ status: string; note?: string; changedByRole: string; at: string }>
  opportunity?: {
    _id: string
    companyName: string
    title: string
    applicationDeadline?: string | null
    driveDate?: string | null
    ctcDisplay?: string
    location?: string
  } | null
}

interface ClickedLinkRow {
  _id: string
  placementId: string
  targetHost: string
  targetUrl: string
  clickedAt: string
  opportunity?: {
    _id: string
    companyName: string
    title: string
    applicationDeadline?: string | null
    driveDate?: string | null
  } | null
}

const DRIVE_STATUS_OPTIONS = [
  { value: 'applied', label: 'Applied' },
  { value: 'application_submitted', label: 'Application Submitted' },
  { value: 'assessment', label: 'Assessment' },
  { value: 'shortlisted', label: 'Shortlisted' },
  { value: 'interview_scheduled', label: 'Interview Scheduled' },
  { value: 'interview_completed', label: 'Interview Completed' },
  { value: 'selected', label: 'Selected' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'withdrawn', label: 'Withdrawn' },
  { value: 'interested', label: 'Interested' },
  { value: 'preparing', label: 'Preparing' },
]

const STATUS_BADGE_CLS: Record<string, string> = {
  selected: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300',
  shortlisted: 'bg-sky-500/15 text-sky-600 dark:text-sky-300',
  interview: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
  interview_scheduled: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-300',
  interview_completed: 'bg-violet-500/15 text-violet-600 dark:text-violet-300',
  assessment: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  online_assessment: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  assessment_scheduled: 'bg-amber-500/15 text-amber-600 dark:text-amber-300',
  rejected: 'bg-rose-500/15 text-rose-600 dark:text-rose-300',
  withdrawn: 'bg-slate-500/15 text-slate-500',
}

const INITIAL_DRIVE_FORM = {
  companyName: '',
  roleTitle: '',
  appliedDate: new Date().toISOString().slice(0, 10),
  driveDate: '',
  applicationDeadline: '',
  status: 'applied',
  applicationLink: '',
  salaryOrStipend: '',
  interviewRound: '',
  interviewScheduledAt: '',
  interviewLink: '',
  notes: '',
  attachments: [] as Array<{ title: string; url?: string; vaultDocumentId?: string }>,
}

export function DriveTrackingSection({
  onNavigateToJobs,
}: {
  onNavigateToJobs?: () => void
}) {
  const { success, error: toastError } = useToast()
  const [drives, setDrives] = useState<PersonalDriveRow[]>([])
  const [applications, setApplications] = useState<VerifiedApplicationRow[]>([])
  const [clickedLinks, setClickedLinks] = useState<ClickedLinkRow[]>([])
  const [loading, setLoading] = useState(true)
  const [subTab, setSubTab] = useState<'tracking' | 'calendar'>('tracking')
  const [statusFilter, setStatusFilter] = useState<string>('all')

  const [modalOpen, setModalOpen] = useState(false)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [uploadingVault, setUploadingVault] = useState(false)
  const [form, setForm] = useState(INITIAL_DRIVE_FORM)
  const [historyDrive, setHistoryDrive] = useState<PersonalDriveRow | null>(null)

  const loadAll = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/academic/placement/personal', { cache: 'no-store' })
      if (!res.ok) return
      const d = await res.json()
      setDrives(d.drives ?? [])
      setApplications(d.applications ?? [])
      setClickedLinks(d.clickedLinks ?? [])
    } catch {
      toastError('Failed to load Drive Tracking records.')
    } finally {
      setLoading(false)
    }
  }, [toastError])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const filteredDrives = useMemo(() => {
    if (statusFilter === 'all') return drives
    return drives.filter((d) => d.status === statusFilter)
  }, [drives, statusFilter])

  const filteredApplications = useMemo(() => {
    if (statusFilter === 'all') return applications
    return applications.filter((a) => a.status === statusFilter)
  }, [applications, statusFilter])

  const stats = useMemo(() => {
    const allStatuses = [...drives.map((d) => d.status), ...applications.map((a) => a.status)]
    return {
      total: drives.length + applications.length,
      interviews: allStatuses.filter((s) => s.includes('interview')).length,
      selected: allStatuses.filter((s) => s === 'selected').length,
      clickedNotApplied: clickedLinks.length,
    }
  }, [drives, applications, clickedLinks])

  const calendarEvents = useMemo(() => {
    const items: Array<{
      id: string
      date: string
      kind: 'Drive Date' | 'Interview' | 'Assessment' | 'Deadline' | 'Completed / Selected'
      company: string
      title: string
      status: string
      source: 'Verified Internal' | 'Personal Tracker'
      reminderActive?: boolean
      driveId?: string
    }> = []

    for (const d of drives) {
      if (d.driveDate) {
        items.push({
          id: `d-drive-${d._id}`,
          date: d.driveDate.slice(0, 10),
          kind: d.status === 'selected' ? 'Completed / Selected' : 'Drive Date',
          company: d.companyName,
          title: d.roleTitle,
          status: d.status,
          source: 'Personal Tracker',
          reminderActive: !d.followUpStopped,
          driveId: d._id,
        })
      }
      if (d.interviewDetails?.scheduledAt) {
        items.push({
          id: `d-int-${d._id}`,
          date: d.interviewDetails.scheduledAt.slice(0, 10),
          kind: 'Interview',
          company: d.companyName,
          title: `${d.roleTitle}${d.interviewDetails.round ? ` (${d.interviewDetails.round})` : ''}`,
          status: d.status,
          source: 'Personal Tracker',
          reminderActive: !d.followUpStopped,
          driveId: d._id,
        })
      }
      if (d.applicationDeadline) {
        items.push({
          id: `d-dl-${d._id}`,
          date: d.applicationDeadline.slice(0, 10),
          kind: 'Deadline',
          company: d.companyName,
          title: d.roleTitle,
          status: d.status,
          source: 'Personal Tracker',
          reminderActive: !d.followUpStopped,
          driveId: d._id,
        })
      }
    }

    for (const a of applications) {
      const comp = a.opportunity?.companyName || 'Placement'
      const role = a.opportunity?.title || 'Opportunity'
      if (a.scheduledInterviewAt) {
        items.push({
          id: `a-int-${a._id}`,
          date: a.scheduledInterviewAt.slice(0, 10),
          kind: 'Interview',
          company: comp,
          title: role,
          status: a.status,
          source: 'Verified Internal',
        })
      }
      if (a.scheduledAssessmentAt) {
        items.push({
          id: `a-ass-${a._id}`,
          date: a.scheduledAssessmentAt.slice(0, 10),
          kind: 'Assessment',
          company: comp,
          title: role,
          status: a.status,
          source: 'Verified Internal',
        })
      }
      if (a.opportunity?.driveDate) {
        items.push({
          id: `a-drv-${a._id}`,
          date: a.opportunity.driveDate.slice(0, 10),
          kind: a.status === 'selected' ? 'Completed / Selected' : 'Drive Date',
          company: comp,
          title: role,
          status: a.status,
          source: 'Verified Internal',
        })
      }
    }

    return items.sort((x, y) => x.date.localeCompare(y.date))
  }, [drives, applications])

  const openAddModal = (prefill?: Partial<typeof INITIAL_DRIVE_FORM>) => {
    setEditingId(null)
    setForm({ ...INITIAL_DRIVE_FORM, ...prefill })
    setModalOpen(true)
  }

  const openEditModal = (d: PersonalDriveRow) => {
    setEditingId(d._id)
    setForm({
      companyName: d.companyName,
      roleTitle: d.roleTitle,
      appliedDate: d.appliedDate || '',
      driveDate: d.driveDate || '',
      applicationDeadline: d.applicationDeadline || '',
      status: d.status,
      applicationLink: d.applicationLink || '',
      salaryOrStipend: d.salaryOrStipend || '',
      interviewRound: d.interviewDetails?.round || '',
      interviewScheduledAt: d.interviewDetails?.scheduledAt || '',
      interviewLink: d.interviewDetails?.locationOrLink || '',
      notes: d.notes || '',
      attachments: d.attachments ?? [],
    })
    setModalOpen(true)
  }

  const uploadAttachment = async (file: File) => {
    setUploadingVault(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('title', file.name)
      fd.append('tags', 'academic,drive-tracking')
      const res = await fetch('/api/vault/documents', { method: 'POST', body: fd })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Upload failed')
      setForm((p) => ({
        ...p,
        attachments: [
          ...p.attachments,
          {
            title: file.name,
            vaultDocumentId: d.document?._id,
            url: d.document?._id ? `/api/vault/documents/${d.document._id}/download` : undefined,
          },
        ],
      }))
      success('Document attached via Document Vault')
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Attachment upload failed')
    } finally {
      setUploadingVault(false)
    }
  }

  const saveDrive = async () => {
    if (!form.companyName.trim() || !form.roleTitle.trim()) {
      toastError('Company name and job title are required.')
      return
    }
    setSaving(true)
    try {
      const payload = {
        companyName: form.companyName.trim(),
        roleTitle: form.roleTitle.trim(),
        appliedDate: form.appliedDate || undefined,
        driveDate: form.driveDate || undefined,
        applicationDeadline: form.applicationDeadline || undefined,
        status: form.status,
        applicationLink: form.applicationLink.trim() || undefined,
        salaryOrStipend: form.salaryOrStipend.trim() || undefined,
        notes: form.notes.trim() || undefined,
        interviewDetails:
          form.interviewRound || form.interviewScheduledAt || form.interviewLink
            ? {
                round: form.interviewRound.trim() || undefined,
                scheduledAt: form.interviewScheduledAt || undefined,
                locationOrLink: form.interviewLink.trim() || undefined,
              }
            : undefined,
        attachments: form.attachments,
      }
      const res = await fetch('/api/academic/placement/personal', {
        method: editingId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(editingId ? { id: editingId, data: payload } : payload),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Save failed')
      success(editingId ? 'Tracking record updated' : 'Application added to Drive Tracking')
      setModalOpen(false)
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  const quickUpdateStatus = async (id: string, status: string) => {
    try {
      const res = await fetch('/api/academic/placement/personal', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, data: { status } }),
      })
      if (!res.ok) throw new Error('Update failed')
      success('Status updated')
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Update failed')
    }
  }

  const toggleReminder = async (d: PersonalDriveRow) => {
    try {
      const res = await fetch('/api/academic/placement/personal', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: d._id,
          data: { status: d.status },
          stopReminders: !d.followUpStopped,
        }),
      })
      if (!res.ok) throw new Error('Failed to update reminder')
      success(d.followUpStopped ? 'Drive reminders enabled' : 'Drive reminders paused')
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to update reminder')
    }
  }

  const deleteDrive = async (d: PersonalDriveRow) => {
    if (!window.confirm(`Remove "${d.companyName} — ${d.roleTitle}" from Drive Tracking?`)) return
    try {
      const res = await fetch(`/api/academic/placement/personal?id=${encodeURIComponent(d._id)}`, {
        method: 'DELETE',
      })
      if (!res.ok) throw new Error('Delete failed')
      success('Tracking record removed')
      await loadAll()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Delete failed')
    }
  }

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="glass rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <ClipboardList size={16} className="text-indigo-500" /> Drive Tracking &amp; Placement Calendar
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Track your applications, interview schedules, notes, documents, and upcoming drive dates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {onNavigateToJobs && (
            <button
              type="button"
              onClick={onNavigateToJobs}
              className="px-3 py-1.5 rounded-xl text-xs font-semibold glass-subtle hover:opacity-85"
            >
              Browse Jobs →
            </button>
          )}
          <GlassButton size="sm" variant="primary" icon={<Plus size={14} />} onClick={() => openAddModal()}>
            Add Application
          </GlassButton>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="glass rounded-2xl p-3.5">
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Tracked Applications</p>
          <p className="text-xl font-bold mt-0.5">{stats.total}</p>
        </div>
        <div className="glass rounded-2xl p-3.5">
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Interviews</p>
          <p className="text-xl font-bold mt-0.5 text-indigo-600">{stats.interviews}</p>
        </div>
        <div className="glass rounded-2xl p-3.5">
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Selected</p>
          <p className="text-xl font-bold mt-0.5 text-emerald-600">{stats.selected}</p>
        </div>
        <div className="glass rounded-2xl p-3.5">
          <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>External Links Clicked</p>
          <p className="text-xl font-bold mt-0.5 text-amber-600">{stats.clickedNotApplied}</p>
        </div>
      </div>

      {/* Sub-navigation: Tracking vs Calendar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSubTab('tracking')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 ${
              subTab === 'tracking' ? 'bg-indigo-600 text-white' : 'glass-subtle'
            }`}
          >
            <ClipboardList size={13} /> Applications &amp; Drives
          </button>
          <button
            type="button"
            onClick={() => setSubTab('calendar')}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 ${
              subTab === 'calendar' ? 'bg-indigo-600 text-white' : 'glass-subtle'
            }`}
          >
            <Calendar size={13} /> Placement Drive Calendar ({calendarEvents.length})
          </button>
        </div>

        {subTab === 'tracking' && (
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="glass-input px-3 py-1.5 rounded-xl text-xs"
          >
            <option value="all">All Statuses</option>
            {DRIVE_STATUS_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        )}
      </div>

      {loading ? (
        <div className="glass rounded-2xl p-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
          Loading Drive Tracking records...
        </div>
      ) : subTab === 'calendar' ? (
        <div className="glass rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold flex items-center gap-1.5">
              <Calendar size={14} className="text-indigo-500" /> Upcoming Placement Drives, Assessments &amp; Deadlines
            </h3>
            <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Uses your Account &amp; Settings notification preferences
            </span>
          </div>

          {calendarEvents.length === 0 ? (
            <div className="py-8 text-center text-xs" style={{ color: 'var(--text-muted)' }}>
              No drive dates, interview dates, or deadlines scheduled yet. Add a drive date or interview date to any tracking record to see it here.
            </div>
          ) : (
            <div className="space-y-2">
              {calendarEvents.map((ev) => (
                <div key={ev.id} className="glass-subtle rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="px-2.5 py-1.5 rounded-lg bg-indigo-500/10 text-indigo-600 text-xs font-bold tabular-nums shrink-0">
                      {ev.date}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold">{ev.company} — {ev.title}</span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-indigo-500/15 text-indigo-600">
                          {ev.kind}
                        </span>
                        <span className="text-[10px] px-2 py-0.5 rounded-full glass-subtle">
                          {ev.source}
                        </span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${STATUS_BADGE_CLS[ev.status] || 'bg-slate-500/10 text-slate-600'}`}>
                      {ev.status.replace(/_/g, ' ')}
                    </span>
                    {ev.driveId && (
                      <span className="text-[10px] inline-flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                        {ev.reminderActive ? <Bell size={11} className="text-emerald-600" /> : <BellOff size={11} />}
                        {ev.reminderActive ? 'Reminder On' : 'Paused'}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {/* 1. Verified Internal Applications */}
          {filteredApplications.length > 0 && (
            <div className="glass rounded-2xl p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-600 flex items-center gap-1.5">
                <CheckCircle2 size={13} /> Verified Internal LifeFlow Applications ({filteredApplications.length})
              </h3>
              <div className="space-y-2.5">
                {filteredApplications.map((a) => (
                  <div key={a._id} className="glass-subtle rounded-xl p-3.5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold">
                          {a.opportunity?.companyName || 'Company'} — {a.opportunity?.title || 'Placement Role'}
                        </span>
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600">
                          Verified Internal
                        </span>
                        <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${STATUS_BADGE_CLS[a.status] || 'bg-indigo-500/15 text-indigo-600'}`}>
                          {a.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {a.appliedAt ? `Applied: ${a.appliedAt.slice(0, 10)}` : ''}
                        {a.opportunity?.driveDate ? ` · Drive: ${a.opportunity.driveDate.slice(0, 10)}` : ''}
                        {a.scheduledInterviewAt ? ` · Interview: ${a.scheduledInterviewAt.slice(0, 10)}` : ''}
                        {a.adminRemarks ? ` · Remarks: ${a.adminRemarks}` : ''}
                      </p>
                    </div>
                    {a.opportunityId && (
                      <Link
                        href={`/career/opportunities/${a.opportunityId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold glass-subtle shrink-0"
                      >
                        View Drive <ExternalLink size={11} />
                      </Link>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* 2. Personal / Manually Tracked Applications */}
          <div className="glass rounded-2xl p-4 space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-indigo-600 flex items-center gap-1.5">
              <ClipboardList size={13} /> Personal &amp; Tracked Applications ({filteredDrives.length})
            </h3>
            {filteredDrives.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  No tracked applications yet
                </p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  Add an external or off-campus application manually, or click Track on any job in the Jobs tab.
                </p>
                <GlassButton size="sm" variant="primary" icon={<Plus size={13} />} onClick={() => openAddModal()}>
                  Add Application
                </GlassButton>
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredDrives.map((d) => (
                  <div key={d._id} className="glass-subtle rounded-xl p-3.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-bold">{d.companyName} — {d.roleTitle}</span>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-500/10 text-slate-600">
                          {d.sourceOpportunityId ? 'Tracked from Jobs' : 'Manual Entry'}
                        </span>
                        <span className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${STATUS_BADGE_CLS[d.status] || 'bg-indigo-500/15 text-indigo-600'}`}>
                          {d.status.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {d.appliedDate ? `Applied: ${d.appliedDate}` : ''}
                        {d.driveDate ? ` · Drive: ${d.driveDate}` : ''}
                        {d.interviewDetails?.scheduledAt ? ` · Interview: ${d.interviewDetails.scheduledAt}` : ''}
                        {d.salaryOrStipend ? ` · ${d.salaryOrStipend}` : ''}
                      </p>
                      {d.notes && (
                        <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                          {d.notes}
                        </p>
                      )}
                      {d.attachments && d.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-2 pt-1">
                          {d.attachments.map((att, idx) => (
                            <a
                              key={idx}
                              href={att.url || '#'}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-indigo-600 hover:underline"
                            >
                              <FileText size={11} /> {att.title}
                            </a>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <select
                        value={d.status}
                        onChange={(e) => void quickUpdateStatus(d._id, e.target.value)}
                        className="glass-input px-2.5 py-1.5 rounded-xl text-xs"
                      >
                        {DRIVE_STATUS_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void toggleReminder(d)}
                        className="p-1.5 rounded-lg glass-subtle"
                        title={d.followUpStopped ? 'Enable drive reminders' : 'Pause drive reminders'}
                      >
                        {d.followUpStopped ? <BellOff size={13} /> : <Bell size={13} className="text-emerald-600" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistoryDrive(d)}
                        className="p-1.5 rounded-lg glass-subtle"
                        title="View application history"
                      >
                        <History size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(d)}
                        className="p-1.5 rounded-lg glass-subtle"
                        title="Edit record"
                      >
                        <Edit3 size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => void deleteDrive(d)}
                        className="p-1.5 rounded-lg glass-subtle text-rose-500"
                        title="Remove record"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 3. Externally Clicked Application Links (Distinct from Applied) */}
          {clickedLinks.length > 0 && (
            <div className="glass rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-amber-600 flex items-center gap-1.5">
                  <Link2 size={13} /> Externally Clicked Links ({clickedLinks.length})
                </h3>
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  External link clicks are NOT marked as applied automatically. Add to Drive Tracking once you submit.
                </span>
              </div>
              <div className="space-y-2">
                {clickedLinks.map((c) => (
                  <div key={c._id} className="glass-subtle rounded-xl p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold">
                        {c.opportunity?.companyName || c.targetHost} — {c.opportunity?.title || 'External Application'}
                      </p>
                      <p className="text-[11px] flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
                        <Clock size={11} /> Clicked {c.clickedAt.slice(0, 10)} · {c.targetHost}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        openAddModal({
                          companyName: c.opportunity?.companyName || c.targetHost,
                          roleTitle: c.opportunity?.title || 'Software Role',
                          applicationLink: c.targetUrl,
                          applicationDeadline: c.opportunity?.applicationDeadline?.slice(0, 10) || '',
                          driveDate: c.opportunity?.driveDate?.slice(0, 10) || '',
                          status: 'applied',
                        })
                      }
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 text-white"
                    >
                      <Plus size={12} /> Add to Drive Tracking
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Add / Edit Drive Tracking Modal */}
      <Modal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingId ? 'Edit Tracked Application' : 'Add Application to Drive Tracking'}
        size="lg"
      >
        <div className="space-y-3 max-h-[70vh] overflow-y-auto pr-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput
              label="Company Name *"
              value={form.companyName}
              onChange={(e) => setForm((p) => ({ ...p, companyName: e.target.value }))}
            />
            <GlassInput
              label="Job Title *"
              value={form.roleTitle}
              onChange={(e) => setForm((p) => ({ ...p, roleTitle: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <GlassSelect
              label="Current Status"
              value={form.status}
              onChange={(val) => setForm((p) => ({ ...p, status: val }))}
              options={DRIVE_STATUS_OPTIONS}
            />
            <GlassInput
              label="Application Date"
              type="date"
              value={form.appliedDate}
              onChange={(e) => setForm((p) => ({ ...p, appliedDate: e.target.value }))}
            />
            <GlassInput
              label="Drive Date"
              type="date"
              value={form.driveDate}
              onChange={(e) => setForm((p) => ({ ...p, driveDate: e.target.value }))}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput
              label="Application URL"
              value={form.applicationLink}
              onChange={(e) => setForm((p) => ({ ...p, applicationLink: e.target.value }))}
              placeholder="https://..."
            />
            <GlassInput
              label="Package / Stipend"
              value={form.salaryOrStipend}
              onChange={(e) => setForm((p) => ({ ...p, salaryOrStipend: e.target.value }))}
              placeholder="e.g. 12 LPA"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <GlassInput
              label="Interview Round"
              value={form.interviewRound}
              onChange={(e) => setForm((p) => ({ ...p, interviewRound: e.target.value }))}
              placeholder="e.g. Technical Round 1"
            />
            <GlassInput
              label="Interview Date"
              type="date"
              value={form.interviewScheduledAt}
              onChange={(e) => setForm((p) => ({ ...p, interviewScheduledAt: e.target.value }))}
            />
            <GlassInput
              label="Interview Link / Location"
              value={form.interviewLink}
              onChange={(e) => setForm((p) => ({ ...p, interviewLink: e.target.value }))}
            />
          </div>
          <GlassTextarea
            label="Personal Notes"
            rows={3}
            value={form.notes}
            onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
            placeholder="Referral details, prep topics, recruiter contact..."
          />

          <div className="glass-subtle rounded-xl p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">Relevant Documents (Resume, Offer, JD)</span>
              <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-indigo-600 text-white">
                <Upload size={12} /> {uploadingVault ? 'Uploading...' : 'Attach File'}
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) void uploadAttachment(f)
                  }}
                />
              </label>
            </div>
            {form.attachments.map((att, idx) => (
              <div key={idx} className="flex items-center justify-between text-xs px-2 py-1 rounded bg-black/5 dark:bg-white/5">
                <span className="truncate">{att.title}</span>
                <button
                  type="button"
                  onClick={() => setForm((p) => ({ ...p, attachments: p.attachments.filter((_, i) => i !== idx) }))}
                  className="text-rose-500 text-[11px]"
                >
                  Remove
                </button>
              </div>
            ))}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <GlassButton variant="secondary" onClick={() => setModalOpen(false)}>
              Cancel
            </GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={saveDrive}>
              {editingId ? 'Save Changes' : 'Save Application'}
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Application History Modal */}
      <Modal
        isOpen={Boolean(historyDrive)}
        onClose={() => setHistoryDrive(null)}
        title={`Application History — ${historyDrive?.companyName || ''}`}
        size="md"
      >
        <div className="space-y-2.5 max-h-[60vh] overflow-y-auto">
          {(historyDrive?.history ?? []).length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Created with status: <strong>{historyDrive?.status.replace(/_/g, ' ')}</strong>
            </p>
          ) : (
            (historyDrive?.history ?? []).map((h, idx) => (
              <div key={idx} className="glass-subtle rounded-xl p-3 text-xs space-y-0.5">
                <div className="flex items-center justify-between">
                  <span className="font-bold uppercase">{h.status.replace(/_/g, ' ')}</span>
                  <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    {new Date(h.at).toLocaleString()}
                  </span>
                </div>
                {h.note && <p style={{ color: 'var(--text-secondary)' }}>{h.note}</p>}
              </div>
            ))
          )}
        </div>
      </Modal>
    </div>
  )
}
