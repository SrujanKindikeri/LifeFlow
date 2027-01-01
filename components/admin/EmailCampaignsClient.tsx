'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  FlaskConical,
  Loader2,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Send,
  Users,
  XCircle,
} from 'lucide-react'
import { AdminCard, SectionHeader, StatCard } from '@/components/admin/AdminCard'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'

interface AudienceStats {
  totalRegisteredUsers: number
  validEmailUsers: number
  eligibleUsersCount: number
}

interface CampaignSummary {
  _id: string
  campaignKey: string
  name: string
  description: string
  subject: string
  bodyTemplate: string
  status: 'draft' | 'queued' | 'sending' | 'completed' | 'completed_with_errors'
  isTestRun: boolean
  createdByName: string
  totalRecipients: number
  pendingCount: number
  sentCount: number
  failedCount: number
  skippedCount: number
  startedAt: string | null
  completedAt: string | null
  createdAt: string
}

interface RecipientItem {
  _id: string
  userId: string
  name: string
  email: string
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'skipped'
  attempts: number
  maxAttempts: number
  lastError: string | null
  sentAt: string | null
}

const STATUS_BADGE: Record<string, { bg: string; color: string; label: string }> = {
  pending: { bg: 'var(--warning-dim)', color: 'var(--warning-text)', label: 'Pending' },
  sending: { bg: 'var(--info-dim)', color: 'var(--info)', label: 'Sending' },
  sent: { bg: 'var(--success-dim)', color: 'var(--success-text)', label: 'SMTP Accepted' },
  failed: { bg: 'var(--danger-dim)', color: 'var(--danger-text)', label: 'Failed' },
  skipped: { bg: 'var(--glass-subtle-bg)', color: 'var(--text-muted)', label: 'Skipped' },
}

export function EmailCampaignsClient() {
  const { success, error } = useToast()

  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [adminEmail, setAdminEmail] = useState('')
  const [testEmailsInput, setTestEmailsInput] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [selectedCampaignId, setSelectedCampaignId] = useState('')
  const [page, setPage] = useState(1)
  const [isEditing, setIsEditing] = useState(false)
  const [draftId, setDraftId] = useState<string | null>(null)
  const [draftName, setDraftName] = useState('Happy New Year 2027')
  const [draftDescription, setDraftDescription] = useState(
    'Personalized New Year 2027 wishes sent to all eligible, verified LifeFlow users.',
  )
  const [draftSubject, setDraftSubject] = useState(
    'Happy New Year 2027! 🎉 Wishing You a Wonderful Year Ahead',
  )
  const [draftBody, setDraftBody] = useState('')

  const [template, setTemplate] = useState({
    name: 'Happy New Year 2027',
    description: 'Personalized New Year 2027 wishes sent to all eligible, verified LifeFlow users.',
    subject: 'Happy New Year 2027! 🎉 Wishing You a Wonderful Year Ahead',
    bodyTemplate: '',
  })
  const [audience, setAudience] = useState<AudienceStats>({
    totalRegisteredUsers: 0,
    validEmailUsers: 0,
    eligibleUsersCount: 0,
  })
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([])
  const [activeCampaign, setActiveCampaign] = useState<CampaignSummary | null>(null)
  const [recipients, setRecipients] = useState<RecipientItem[]>([])
  const [totalPages, setTotalPages] = useState(1)

  const loadData = useCallback(async () => {
    try {
      const qs = new URLSearchParams()
      if (selectedCampaignId) qs.set('campaignId', selectedCampaignId)
      if (statusFilter !== 'all') qs.set('status', statusFilter)
      qs.set('page', String(page))
      const res = await fetch(`/api/admin/email-campaigns?${qs.toString()}`, { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? 'Failed to load email campaigns')
      if (typeof json.adminEmail === 'string') setAdminEmail(json.adminEmail)
      if (json.template) {
        setTemplate(json.template)
        setDraftBody((prev) => prev || json.template.bodyTemplate || '')
      }
      if (json.audience) setAudience(json.audience)
      if (Array.isArray(json.campaigns)) setCampaigns(json.campaigns)
      setActiveCampaign(json.activeCampaign ?? null)
      if (Array.isArray(json.recipients)) setRecipients(json.recipients)
      setTotalPages(json.pagination?.totalPages ?? 1)
    } catch (e) {
      error(e instanceof Error ? e.message : 'Failed to load email campaigns')
    } finally {
      setLoading(false)
    }
  }, [selectedCampaignId, statusFilter, page, error])

  useEffect(() => {
    void loadData()
  }, [loadData])

  // Auto-poll and advance batches while a campaign is queued or sending
  useEffect(() => {
    if (!activeCampaign) return
    if (activeCampaign.status !== 'queued' && activeCampaign.status !== 'sending') return
    const timer = setInterval(() => {
      void fetch('/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'process_batch', campaignId: activeCampaign._id }),
      }).finally(() => void loadData())
    }, 4500)
    return () => clearInterval(timer)
  }, [activeCampaign, loadData])

  const handleSaveDraft = async () => {
    setBusy(true)
    try {
      const res = await fetch('/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'save_draft',
          ...(draftId ? { campaignId: draftId } : {}),
          name: draftName,
          description: draftDescription,
          subject: draftSubject,
          bodyTemplate: draftBody || template.bodyTemplate,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? 'Failed to save draft')
      if (json.campaign?._id) {
        setDraftId(json.campaign._id)
        setSelectedCampaignId(json.campaign._id)
      }
      setIsEditing(false)
      success('Campaign draft saved.')
      await loadData()
    } catch (e) {
      error(e instanceof Error ? e.message : 'Failed to save draft')
    } finally {
      setBusy(false)
    }
  }

  const handleLaunchCampaign = async () => {
    setBusy(true)
    try {
      const isCustom =
        draftId !== null ||
        draftName.trim() !== template.name.trim() ||
        draftSubject.trim() !== template.subject.trim() ||
        (draftBody.trim() && draftBody.trim() !== template.bodyTemplate.trim())

      const res = await fetch('/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'launch',
          confirmed: true,
          ...(draftId ? { campaignId: draftId } : {}),
          ...(isCustom
            ? {
                name: draftName.trim() || template.name,
                description: draftDescription.trim(),
                subject: draftSubject.trim() || template.subject,
                bodyTemplate: draftBody.trim() || template.bodyTemplate,
              }
            : {}),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? 'Failed to launch campaign')
      setConfirmOpen(false)
      if (json.campaign?._id) setSelectedCampaignId(json.campaign._id)
      success(
        json.alreadyLaunched
          ? 'Campaign is already queued or completed (duplicate launch prevented).'
          : `Queued ${json.campaign?.name ?? template.name} for ${json.campaign?.totalRecipients ?? 0} users.`,
      )
      await loadData()
    } catch (e) {
      error(e instanceof Error ? e.message : 'Failed to launch campaign')
    } finally {
      setBusy(false)
    }
  }

  const handleSendTest = async (e?: React.FormEvent, useAdminEmailOnly = false) => {
    e?.preventDefault()
    const emails = useAdminEmailOnly
      ? adminEmail
        ? [adminEmail]
        : []
      : testEmailsInput
          .split(/[\s,;]+/)
          .map((s) => s.trim())
          .filter(Boolean)
    if (emails.length === 0 && !adminEmail) return

    setBusy(true)
    try {
      const res = await fetch('/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_test',
          ...(emails.length > 0 ? { testEmails: emails } : {}),
          name: draftName.trim() || template.name,
          subject: draftSubject.trim() || template.subject,
          bodyTemplate: draftBody.trim() || template.bodyTemplate,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? 'Failed to send test email')
      if (json.campaign?._id) setSelectedCampaignId(json.campaign._id)
      success(`Test email processed: ${json.batch?.sent ?? 0} accepted by SMTP, ${json.batch?.failed ?? 0} failed.`)
      await loadData()
    } catch (e) {
      error(e instanceof Error ? e.message : 'Failed to send test emails')
    } finally {
      setBusy(false)
    }
  }

  const handleRetryFailed = async () => {
    if (!activeCampaign) return
    setBusy(true)
    try {
      const res = await fetch('/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'retry_failed', campaignId: activeCampaign._id }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? 'Failed to retry recipients')
      success(`Re-queued ${json.requeuedCount ?? 0} failed recipient(s).`)
      await loadData()
    } catch (e) {
      error(e instanceof Error ? e.message : 'Retry failed')
    } finally {
      setBusy(false)
    }
  }

  const progressPct =
    activeCampaign && activeCampaign.totalRecipients > 0
      ? Math.round(
          ((activeCampaign.sentCount + activeCampaign.failedCount + activeCampaign.skippedCount) /
            activeCampaign.totalRecipients) *
            100,
        )
      : 0

  return (
    <div className="space-y-5">
      {/* KPI Row */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <StatCard
          label="Total Registered Users"
          value={audience.totalRegisteredUsers}
          sub={`${audience.validEmailUsers} with valid email`}
          icon={<Users size={18} />}
          loading={loading}
        />
        <StatCard
          label="Eligible Recipients"
          value={audience.eligibleUsersCount}
          sub="Verified, active & opted-in"
          icon={<Mail size={18} />}
          color="info"
          loading={loading}
        />
        <StatCard
          label="Successfully Sent"
          value={activeCampaign?.sentCount ?? 0}
          sub={activeCampaign ? `SMTP accepted · of ${activeCampaign.totalRecipients}` : 'Not launched yet'}
          icon={<CheckCircle2 size={18} />}
          color="success"
          loading={loading}
        />
        <StatCard
          label="Pending Emails"
          value={activeCampaign?.pendingCount ?? 0}
          sub={activeCampaign ? `${activeCampaign.status.replace(/_/g, ' ')}` : 'Waiting to queue'}
          icon={<Clock size={18} />}
          color={(activeCampaign?.pendingCount ?? 0) > 0 ? 'warning' : 'default'}
          loading={loading}
        />
        <StatCard
          label="Failed Emails"
          value={activeCampaign?.failedCount ?? 0}
          sub={`${activeCampaign?.skippedCount ?? 0} skipped`}
          icon={<XCircle size={18} />}
          color={(activeCampaign?.failedCount ?? 0) > 0 ? 'danger' : 'default'}
          loading={loading}
        />
      </div>

      {/* Main Campaign & Email Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5 items-start">
        <AdminCard className="lg:col-span-2 space-y-4">
          <SectionHeader
            title={draftName || template.name}
            subtitle={draftDescription || template.description}
            action={
              <div className="flex flex-wrap items-center gap-2">
                <GlassButton
                  variant="secondary"
                  size="xs"
                  onClick={() => void loadData()}
                  icon={<RefreshCw size={13} />}
                >
                  Refresh
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    if (!draftBody && template.bodyTemplate) setDraftBody(template.bodyTemplate)
                    setIsEditing((v) => !v)
                  }}
                  icon={<Pencil size={13} />}
                >
                  {isEditing ? 'Preview' : 'Edit'}
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    setDraftId(null)
                    setDraftName('')
                    setDraftDescription('')
                    setDraftSubject('')
                    setDraftBody('Dear {{user_name}},\n\n\n\nWarm regards,\nTeam LifeFlow\nYour Life, Better Flow.')
                    setIsEditing(true)
                  }}
                  icon={<Plus size={13} />}
                >
                  New Campaign
                </GlassButton>
                <GlassButton
                  variant="secondary"
                  size="xs"
                  disabled={busy || !adminEmail}
                  onClick={() => void handleSendTest(undefined, true)}
                  icon={<FlaskConical size={13} />}
                >
                  Test Email
                </GlassButton>
                <GlassButton
                  variant="primary"
                  size="sm"
                  disabled={busy || audience.eligibleUsersCount === 0}
                  onClick={() => setConfirmOpen(true)}
                  icon={<Send size={14} />}
                >
                  Send to All Users
                </GlassButton>
              </div>
            }
          />

          {isEditing ? (
            <div
              className="rounded-2xl p-4 space-y-3"
              style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    Campaign Name
                  </span>
                  <input
                    type="text"
                    value={draftName}
                    onChange={(e) => setDraftName(e.target.value)}
                    placeholder="Happy New Year 2027"
                    className="w-full rounded-xl px-3 py-2 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    Email Subject
                  </span>
                  <input
                    type="text"
                    value={draftSubject}
                    onChange={(e) => setDraftSubject(e.target.value)}
                    placeholder="Happy New Year 2027! 🎉 Wishing You a Wonderful Year Ahead"
                    className="w-full rounded-xl px-3 py-2 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  />
                </label>
              </div>
              <label className="space-y-1 block">
                <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  Description
                </span>
                <input
                  type="text"
                  value={draftDescription}
                  onChange={(e) => setDraftDescription(e.target.value)}
                  placeholder="Short description for campaign history"
                  className="w-full rounded-xl px-3 py-2 text-xs"
                  style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  Email Body Template (supports {'{{user_name}}'})
                </span>
                <textarea
                  rows={10}
                  value={draftBody || template.bodyTemplate}
                  onChange={(e) => setDraftBody(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-xs font-sans leading-relaxed"
                  style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
              </label>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <GlassButton
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    setDraftId(null)
                    setDraftName(template.name)
                    setDraftDescription(template.description)
                    setDraftSubject(template.subject)
                    setDraftBody(template.bodyTemplate)
                    setIsEditing(false)
                  }}
                >
                  Reset to New Year 2027
                </GlassButton>
                <GlassButton
                  variant="primary"
                  size="xs"
                  disabled={busy || !draftName.trim() || !draftSubject.trim() || !(draftBody || template.bodyTemplate).trim()}
                  onClick={() => void handleSaveDraft()}
                  icon={<Save size={13} />}
                >
                  Save Draft
                </GlassButton>
              </div>
            </div>
          ) : (
            <div
              className="rounded-2xl p-4 space-y-3"
              style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2" style={{ borderBottom: '1px solid var(--border)' }}>
                <span className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                  Personalized Email Preview
                </span>
                <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  Subject: {draftSubject || template.subject}
                </span>
              </div>
              <pre
                className="whitespace-pre-wrap font-sans text-xs leading-relaxed"
                style={{ color: 'var(--text-secondary)' }}
              >
                {draftBody || template.bodyTemplate || 'Loading template...'}
              </pre>
            </div>
          )}

          {/* Test Email Form */}
          <form
            onSubmit={(e) => void handleSendTest(e, false)}
            className="rounded-2xl p-3.5 flex flex-wrap items-center gap-2.5"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}
          >
            <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
              <FlaskConical size={14} style={{ color: 'var(--accent)' }} />
              <span>Test Email:</span>
            </div>
            <input
              type="text"
              value={testEmailsInput}
              onChange={(e) => setTestEmailsInput(e.target.value)}
              placeholder={adminEmail ? `Leave blank for ${adminEmail}, or enter emails` : 'Enter test email address(es)'}
              className="flex-1 min-w-[220px] rounded-xl px-3 py-1.5 text-xs"
              style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
            />
            <GlassButton
              type="submit"
              variant="secondary"
              size="xs"
              disabled={busy || (!testEmailsInput.trim() && !adminEmail)}
            >
              Send Test Email
            </GlassButton>
          </form>
        </AdminCard>

        {/* Progress & Campaign History */}
        <AdminCard className="space-y-4">
          <SectionHeader
            title="Campaign Progress"
            subtitle={activeCampaign ? `ID: ${activeCampaign._id}` : 'No campaign run selected'}
          />

          {activeCampaign ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span style={{ color: 'var(--text-secondary)' }}>Status</span>
                <span className="font-bold capitalize" style={{ color: 'var(--text-primary)' }}>
                  {activeCampaign.status.replace(/_/g, ' ')}
                </span>
              </div>

              <div className="w-full h-2.5 rounded-full overflow-hidden" style={{ background: 'var(--border)' }}>
                <div
                  className="h-full transition-all duration-300"
                  style={{ width: `${progressPct}%`, background: 'var(--accent)' }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <span>{progressPct}% processed</span>
                <span>
                  {activeCampaign.sentCount} sent · {activeCampaign.failedCount} failed · {activeCampaign.pendingCount} pending
                </span>
              </div>

              <div className="space-y-1 text-[11px] pt-2" style={{ borderTop: '1px solid var(--border)', color: 'var(--text-secondary)' }}>
                <p>Created by: <strong>{activeCampaign.createdByName}</strong></p>
                <p>Created: {new Date(activeCampaign.createdAt).toLocaleString()}</p>
                {activeCampaign.completedAt && (
                  <p>Completed: {new Date(activeCampaign.completedAt).toLocaleString()}</p>
                )}
              </div>

              {activeCampaign.failedCount > 0 && (
                <GlassButton
                  variant="danger"
                  size="sm"
                  fullWidth
                  disabled={busy}
                  onClick={() => void handleRetryFailed()}
                  icon={<RotateCcw size={13} />}
                >
                  Retry {activeCampaign.failedCount} Failed Email(s)
                </GlassButton>
              )}
            </div>
          ) : (
            <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>
              Click &ldquo;Send New Year Wishes&rdquo; or run a test batch to begin tracking.
            </p>
          )}

          {campaigns.length > 0 && (
            <div className="space-y-1.5 pt-3" style={{ borderTop: '1px solid var(--border)' }}>
              <p className="text-[11px] font-bold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Campaign History
              </p>
              {campaigns.map((c) => (
                <button
                  key={c._id}
                  type="button"
                  onClick={() => {
                    setSelectedCampaignId(c._id)
                    setPage(1)
                  }}
                  className="w-full text-left rounded-xl px-3 py-2 text-xs transition cursor-pointer flex items-center justify-between gap-2"
                  style={{
                    background:
                      activeCampaign?._id === c._id ? 'var(--accent-dim)' : 'var(--glass-subtle-bg)',
                    border: '1px solid var(--border)',
                    color: 'var(--text-primary)',
                  }}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-semibold">{c.name}</span>
                      <span
                        className="rounded-full px-1.5 py-0.5 text-[9.5px] font-bold uppercase shrink-0"
                        style={{
                          background: c.isTestRun ? 'var(--warning-dim)' : 'var(--info-dim)',
                          color: c.isTestRun ? 'var(--warning-text)' : 'var(--info)',
                        }}
                      >
                        {c.isTestRun ? 'Test' : 'Live'}
                      </span>
                    </div>
                    <p className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                      {new Date(c.createdAt).toLocaleDateString()} · {c.status.replace(/_/g, ' ')}
                    </p>
                  </div>
                  <span className="text-[10.5px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {c.sentCount}/{c.totalRecipients}
                  </span>
                </button>
              ))}
            </div>
          )}
        </AdminCard>
      </div>

      {/* Per-Recipient Delivery Table */}
      {activeCampaign && (
        <AdminCard className="space-y-3">
          <SectionHeader
            title="Per-Recipient Delivery Log"
            subtitle={`Tracking ${activeCampaign.totalRecipients} recipient(s) for ${activeCampaign.name}`}
            action={
              <div className="flex flex-wrap gap-1.5">
                {['all', 'sent', 'pending', 'failed', 'skipped'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => {
                      setStatusFilter(st)
                      setPage(1)
                    }}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize cursor-pointer"
                    style={{
                      background: statusFilter === st ? 'var(--accent)' : 'var(--glass-subtle-bg)',
                      color: statusFilter === st ? '#fff' : 'var(--text-secondary)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {st}
                  </button>
                ))}
              </div>
            }
          />

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                  <th className="py-2 pr-3 font-semibold">User</th>
                  <th className="py-2 pr-3 font-semibold">Email</th>
                  <th className="py-2 pr-3 font-semibold">Status</th>
                  <th className="py-2 pr-3 font-semibold">Attempts</th>
                  <th className="py-2 pr-3 font-semibold">Sent At</th>
                  <th className="py-2 font-semibold">Last Error</th>
                </tr>
              </thead>
              <tbody>
                {recipients.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                      No recipients match this filter.
                    </td>
                  </tr>
                ) : (
                  recipients.map((r) => {
                    const badge = STATUS_BADGE[r.status] ?? STATUS_BADGE.pending
                    return (
                      <tr key={r._id} style={{ borderBottom: '1px solid var(--border)' }}>
                        <td className="py-2.5 pr-3 font-semibold" style={{ color: 'var(--text-primary)' }}>
                          {r.name}
                        </td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                          {r.email}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold"
                            style={{ background: badge.bg, color: badge.color }}
                          >
                            {r.status === 'sending' && <Loader2 size={10} className="animate-spin" />}
                            {r.status === 'pending' && <Clock size={10} />}
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-2.5 pr-3" style={{ color: 'var(--text-secondary)' }}>
                          {r.attempts}/{r.maxAttempts}
                        </td>
                        <td className="py-2.5 pr-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {r.sentAt ? new Date(r.sentAt).toLocaleString() : '—'}
                        </td>
                        <td className="py-2.5 text-[11px]" style={{ color: 'var(--danger-text)' }}>
                          {r.lastError || '—'}
                        </td>
                      </tr>
                    )
                  })
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center justify-end gap-2 pt-2">
              <GlassButton
                variant="secondary"
                size="xs"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                Previous
              </GlassButton>
              <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                Page {page} / {totalPages}
              </span>
              <GlassButton
                variant="secondary"
                size="xs"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next
              </GlassButton>
            </div>
          )}
        </AdminCard>
      )}

      {/* Confirmation Dialog */}
      {confirmOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <AdminCard className="w-full max-w-md space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Happy New Year 2027 Campaign
            </h3>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              You&apos;re about to send personalized New Year wishes to all eligible LifeFlow users.
            </p>
            <div
              className="rounded-xl p-3 text-xs space-y-1"
              style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}
            >
              <p>
                Eligible recipients: <strong>{audience.eligibleUsersCount}</strong>
              </p>
              <p style={{ color: 'var(--text-muted)' }}>
                Verified, active users with valid emails and email notifications enabled. Duplicates are automatically prevented.
              </p>
            </div>
            <div className="flex justify-end gap-2">
              <GlassButton
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => setConfirmOpen(false)}
              >
                Cancel
              </GlassButton>
              <GlassButton
                variant="primary"
                size="sm"
                loading={busy}
                disabled={busy}
                onClick={() => void handleLaunchCampaign()}
              >
                Send to All Users
              </GlassButton>
            </div>
          </AdminCard>
        </div>
      )}
    </div>
  )
}
