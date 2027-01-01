'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Download,
  FileEdit,
  FlaskConical,
  Loader2,
  Mail,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Sparkles,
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

interface DashboardStats {
  totalCampaigns: number
  draftCampaigns: number
  scheduledCampaigns: number
  totalRecipients: number
  emailsSent: number
  emailsDelivered: number
  emailsFailed: number
  pendingEmails: number
  deliveryRate: number
}

interface CampaignTemplatePreset {
  id: string
  occasion: string
  campaignCategory: 'promotional' | 'service_announcement'
  name: string
  subject: string
  previewText: string
  bodyTemplate: string
}

interface SelectableUser {
  userId: string
  name: string
  email: string
  accountStatus: string
  emailVerified: boolean
  emailNotificationsEnabled: boolean
  emailConsentStatus?: 'not_set' | 'granted' | 'revoked'
  emailConsentAt?: string | null
  emailConsentSource?: string | null
  emailPreferenceUpdatedAt?: string | null
  createdAt: string | null
  eligible: boolean
  exclusionReason: string | null
}

interface CampaignSummary {
  _id: string
  campaignKey: string
  name: string
  occasion?: string
  campaignCategory?: 'promotional' | 'service_announcement'
  description: string
  subject: string
  senderName?: string
  senderEmail?: string
  previewText?: string
  logoUrl?: string
  bodyTemplate: string
  htmlBody?: string
  status: 'draft' | 'scheduled' | 'queued' | 'sending' | 'paused' | 'completed' | 'completed_with_errors' | 'cancelled'
  isTestRun: boolean
  createdByName: string
  totalRecipients: number
  pendingCount: number
  sentCount: number
  deliveredCount?: number
  failedCount: number
  skippedCount: number
  scheduledFor?: string | null
  startedAt: string | null
  completedAt: string | null
  createdAt: string
}

interface RecipientItem {
  _id: string
  userId: string
  name: string
  email: string
  status: 'pending' | 'sending' | 'sent' | 'delivered' | 'failed' | 'skipped'
  attempts: number
  maxAttempts: number
  lastError: string | null
  sentAt: string | null
}

const STATUS_BADGE: Record<string, { bg: string; color: string; label: string }> = {
  pending: { bg: 'var(--warning-dim)', color: 'var(--warning-text)', label: 'Pending' },
  sending: { bg: 'var(--info-dim)', color: 'var(--info)', label: 'Processing' },
  sent: { bg: 'var(--success-dim)', color: 'var(--success-text)', label: 'Sent (SMTP)' },
  delivered: { bg: 'var(--success-dim)', color: 'var(--success-text)', label: 'Delivered' },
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
  const [draftOccasion, setDraftOccasion] = useState('New Year')
  const [draftCategory, setDraftCategory] = useState<'promotional' | 'service_announcement'>('promotional')
  const [draftDescription, setDraftDescription] = useState(
    'Personalized New Year 2027 wishes sent to all eligible, verified LifeFlow users.',
  )
  const [draftSubject, setDraftSubject] = useState(
    'Happy New Year 2027! 🎉 Wishing You a Wonderful Year Ahead',
  )
  const [draftSenderName, setDraftSenderName] = useState('Team LifeFlow')
  const [draftSenderEmail, setDraftSenderEmail] = useState('')
  const [draftPreviewText, setDraftPreviewText] = useState('')
  const [draftLogoUrl, setDraftLogoUrl] = useState('')
  const [draftBody, setDraftBody] = useState('')
  const [draftHtmlBody, setDraftHtmlBody] = useState('')
  const [aiPrompt, setAiPrompt] = useState('')
  const [aiGenerating, setAiGenerating] = useState(false)
  const [templates, setTemplates] = useState<CampaignTemplatePreset[]>([])
  const [scheduleInput, setScheduleInput] = useState('')
  const [scheduleOpen, setScheduleOpen] = useState(false)

  // Recipient selection & full user directory
  const [recipientMode, setRecipientMode] = useState<'all' | 'filtered' | 'selected'>('all')
  const [showDirectory, setShowDirectory] = useState(true)
  const [recipientSearch, setRecipientSearch] = useState('')
  const [recipientAccountStatus, setRecipientAccountStatus] = useState('all')
  const [recipientVerifiedFilter, setRecipientVerifiedFilter] = useState('all')
  const [recipientNotifFilter, setRecipientNotifFilter] = useState('all')
  const [recipientEligibilityFilter, setRecipientEligibilityFilter] = useState('all')
  const [dirPage, setDirPage] = useState(1)
  const [dirTotalPages, setDirTotalPages] = useState(1)
  const [dirCounts, setDirCounts] = useState({
    totalRegisteredUsers: 0,
    eligibleCount: 0,
    excludedCount: 0,
    notificationsOnCount: 0,
    notificationsOffCount: 0,
    verifiedCount: 0,
    unverifiedCount: 0,
  })
  const [inviteConfirmUsers, setInviteConfirmUsers] = useState<SelectableUser[] | null>(null)
  const [inviteCustomMessage, setInviteCustomMessage] = useState('')
  const [matchingUsers, setMatchingUsers] = useState<SelectableUser[]>([])
  const [matchingTotal, setMatchingTotal] = useState<number | null>(null)
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([])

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
  const [dashboardStats, setDashboardStats] = useState<DashboardStats>({
    totalCampaigns: 0,
    draftCampaigns: 0,
    scheduledCampaigns: 0,
    totalRecipients: 0,
    emailsSent: 0,
    emailsDelivered: 0,
    emailsFailed: 0,
    pendingEmails: 0,
    deliveryRate: 100,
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
      if (Array.isArray(json.templates)) setTemplates(json.templates)
      if (json.template) {
        setTemplate(json.template)
        setDraftBody((prev) => prev || json.template.bodyTemplate || '')
      }
      if (json.audience) setAudience(json.audience)
      if (json.dashboardStats) setDashboardStats(json.dashboardStats)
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

  const loadMatchingUsers = useCallback(async () => {
    try {
      const qs = new URLSearchParams({
        view: 'recipients_preview',
        accountStatus: recipientAccountStatus,
        emailVerified: recipientVerifiedFilter,
        emailNotifications: recipientNotifFilter,
        eligibility: recipientEligibilityFilter,
        campaignCategory: draftCategory,
        page: String(dirPage),
        limit: '50',
      })
      if (recipientSearch.trim()) qs.set('search', recipientSearch.trim())
      const res = await fetch(`/api/admin/email-campaigns?${qs.toString()}`, { cache: 'no-store' })
      if (!res.ok) return
      const json = await res.json()
      setMatchingUsers(Array.isArray(json.users) ? json.users : [])
      setMatchingTotal(typeof json.totalMatching === 'number' ? json.totalMatching : null)
      setDirTotalPages(typeof json.totalPages === 'number' ? json.totalPages : 1)
      setDirCounts({
        totalRegisteredUsers: json.totalRegisteredUsers ?? 0,
        eligibleCount: json.eligibleCount ?? 0,
        excludedCount: json.excludedCount ?? 0,
        notificationsOnCount: json.notificationsOnCount ?? 0,
        notificationsOffCount: json.notificationsOffCount ?? 0,
        verifiedCount: json.verifiedCount ?? 0,
        unverifiedCount: json.unverifiedCount ?? 0,
      })
    } catch {
      // Non-fatal
    }
  }, [
    recipientAccountStatus,
    recipientVerifiedFilter,
    recipientNotifFilter,
    recipientEligibilityFilter,
    draftCategory,
    dirPage,
    recipientSearch,
  ])

  const handleSendInvitations = async () => {
    if (!inviteConfirmUsers || inviteConfirmUsers.length === 0) return
    setBusy(true)
    try {
      const res = await fetch('/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'send_preference_invitations',
          confirmed: true,
          userIds: inviteConfirmUsers.map((u) => u.userId),
          customMessage: inviteCustomMessage.trim() || undefined,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? 'Failed to send invitations')
      success(
        `Opt-in invitations sent: ${json.sent ?? 0} sent, ${json.skipped ?? 0} skipped, ${json.failed ?? 0} failed.`,
      )
      setInviteConfirmUsers(null)
      setInviteCustomMessage('')
      await Promise.all([loadData(), loadMatchingUsers()])
    } catch (err) {
      error(err instanceof Error ? err.message : 'Failed to send invitations')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    if (showDirectory || recipientMode !== 'all') {
      void loadMatchingUsers()
    }
  }, [showDirectory, recipientMode, loadMatchingUsers])

  const handlePauseOrResume = async (campaignId: string, action: 'pause' | 'resume') => {
    setBusy(true)
    try {
      const res = await fetch('/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, campaignId }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? 'Action failed')
      success(action === 'pause' ? 'Campaign paused.' : 'Campaign resumed.')
      await loadData()
    } catch (err) {
      error(err instanceof Error ? err.message : 'Action failed')
    } finally {
      setBusy(false)
    }
  }

  const buildRecipientSelectionPayload = () => ({
    mode: recipientMode,
    ...(recipientMode === 'selected' ? { selectedUserIds } : {}),
    accountStatus: recipientAccountStatus,
    ...(recipientSearch.trim() ? { search: recipientSearch.trim() } : {}),
  })

  const effectiveRecipientCount =
    recipientMode === 'all'
      ? dirCounts.eligibleCount
      : recipientMode === 'selected'
        ? selectedUserIds.length
        : matchingTotal ?? dirCounts.eligibleCount

  const handleAiGenerate = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!aiPrompt.trim()) return
    setAiGenerating(true)
    try {
      const res = await fetch('/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ai_generate',
          prompt: aiPrompt.trim(),
          occasion: draftOccasion,
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? 'AI generation failed')
      const g = json.generated
      if (g) {
        setDraftId(null)
        setDraftName(g.name)
        setDraftOccasion(g.occasion)
        setDraftCategory(g.campaignCategory)
        setDraftSubject(g.subject)
        setDraftPreviewText(g.previewText ?? '')
        setDraftBody(g.bodyTemplate)
        setIsEditing(true)
        success('AI generated your campaign draft. Review and edit before sending.')
      }
    } catch (err) {
      error(err instanceof Error ? err.message : 'AI generation failed')
    } finally {
      setAiGenerating(false)
    }
  }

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
          occasion: draftOccasion,
          campaignCategory: draftCategory,
          description: draftDescription,
          subject: draftSubject,
          senderName: draftSenderName,
          ...(draftSenderEmail.trim() ? { senderEmail: draftSenderEmail.trim() } : {}),
          previewText: draftPreviewText,
          logoUrl: draftLogoUrl,
          bodyTemplate: draftBody || template.bodyTemplate,
          htmlBody: draftHtmlBody,
          recipientSelection: buildRecipientSelectionPayload(),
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

  const handleScheduleCampaign = async () => {
    if (!scheduleInput) return
    setBusy(true)
    try {
      const res = await fetch('/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'schedule',
          ...(draftId ? { campaignId: draftId } : {}),
          name: draftName.trim() || template.name,
          occasion: draftOccasion.trim() || 'General Announcement',
          campaignCategory: draftCategory,
          description: draftDescription.trim(),
          subject: draftSubject.trim() || template.subject,
          senderName: draftSenderName.trim() || 'Team LifeFlow',
          ...(draftSenderEmail.trim() ? { senderEmail: draftSenderEmail.trim() } : {}),
          previewText: draftPreviewText.trim(),
          logoUrl: draftLogoUrl.trim(),
          bodyTemplate: draftBody.trim() || template.bodyTemplate,
          htmlBody: draftHtmlBody,
          recipientSelection: buildRecipientSelectionPayload(),
          scheduledFor: new Date(scheduleInput).toISOString(),
        }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? 'Failed to schedule campaign')
      setScheduleOpen(false)
      if (json.campaign?._id) setSelectedCampaignId(json.campaign._id)
      success(`Campaign scheduled for ${new Date(scheduleInput).toLocaleString()}.`)
      await loadData()
    } catch (e) {
      error(e instanceof Error ? e.message : 'Failed to schedule campaign')
    } finally {
      setBusy(false)
    }
  }

  const handleCancelCampaign = async (campaignId: string) => {
    setBusy(true)
    try {
      const res = await fetch('/api/admin/email-campaigns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'cancel', campaignId }),
      })
      const json = await res.json()
      if (!res.ok) throw new Error(json?.error?.message ?? json?.error ?? 'Failed to cancel campaign')
      success('Campaign cancelled.')
      await loadData()
    } catch (e) {
      error(e instanceof Error ? e.message : 'Failed to cancel campaign')
    } finally {
      setBusy(false)
    }
  }

  const handleLaunchCampaign = async () => {
    setBusy(true)
    try {
      const isCustom =
        draftId !== null ||
        recipientMode !== 'all' ||
        draftName.trim() !== template.name.trim() ||
        draftSubject.trim() !== template.subject.trim() ||
        Boolean(draftHtmlBody.trim()) ||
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
                occasion: draftOccasion.trim() || 'General Announcement',
                campaignCategory: draftCategory,
                description: draftDescription.trim(),
                subject: draftSubject.trim() || template.subject,
                senderName: draftSenderName.trim() || 'Team LifeFlow',
                ...(draftSenderEmail.trim() ? { senderEmail: draftSenderEmail.trim() } : {}),
                previewText: draftPreviewText.trim(),
                logoUrl: draftLogoUrl.trim(),
                bodyTemplate: draftBody.trim() || template.bodyTemplate,
                htmlBody: draftHtmlBody,
                recipientSelection: buildRecipientSelectionPayload(),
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
      {/* KPI Row — 8 Dashboard Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3">
        <StatCard
          label="Total Campaigns"
          value={dashboardStats.totalCampaigns}
          sub={`${audience.totalRegisteredUsers} users`}
          icon={<Mail size={16} />}
          loading={loading}
        />
        <StatCard
          label="Draft Campaigns"
          value={dashboardStats.draftCampaigns}
          sub="Editable"
          icon={<FileEdit size={16} />}
          loading={loading}
        />
        <StatCard
          label="Scheduled"
          value={dashboardStats.scheduledCampaigns}
          sub="Queued for later"
          icon={<CalendarClock size={16} />}
          color="info"
          loading={loading}
        />
        <StatCard
          label="Total Recipients"
          value={dashboardStats.totalRecipients}
          sub={`${audience.eligibleUsersCount} eligible`}
          icon={<Users size={16} />}
          loading={loading}
        />
        <StatCard
          label="Emails Sent"
          value={dashboardStats.emailsSent}
          sub="SMTP accepted"
          icon={<CheckCircle2 size={16} />}
          color="success"
          loading={loading}
        />
        <StatCard
          label="Emails Delivered"
          value={dashboardStats.emailsDelivered}
          sub={`${dashboardStats.deliveryRate}% rate`}
          icon={<CheckCircle2 size={16} />}
          color="success"
          loading={loading}
        />
        <StatCard
          label="Emails Failed"
          value={dashboardStats.emailsFailed}
          sub={`${activeCampaign?.failedCount ?? 0} active`}
          icon={<XCircle size={16} />}
          color={dashboardStats.emailsFailed > 0 ? 'danger' : 'default'}
          loading={loading}
        />
        <StatCard
          label="Pending Emails"
          value={dashboardStats.pendingEmails}
          sub="In worker queue"
          icon={<Clock size={16} />}
          color={dashboardStats.pendingEmails > 0 ? 'warning' : 'default'}
          loading={loading}
        />
      </div>

      {/* AI Email Assistant & Reusable Templates */}
      <AdminCard className="space-y-3">
        <form onSubmit={(e) => void handleAiGenerate(e)} className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1.5 text-xs font-bold" style={{ color: 'var(--text-primary)' }}>
            <Sparkles size={14} style={{ color: 'var(--accent)' }} />
            <span>AI Email Assistant:</span>
          </div>
          <input
            type="text"
            value={aiPrompt}
            onChange={(e) => setAiPrompt(e.target.value)}
            placeholder='e.g. "Create a professional Diwali greeting email for all LifeFlow users."'
            className="flex-1 min-w-[240px] rounded-xl px-3 py-1.5 text-xs"
            style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
          />
          <GlassButton type="submit" variant="primary" size="xs" disabled={aiGenerating || !aiPrompt.trim()}>
            {aiGenerating ? 'Generating...' : 'Generate with AI'}
          </GlassButton>
        </form>
        {templates.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span style={{ color: 'var(--text-muted)' }}>Templates:</span>
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                onClick={() => {
                  setDraftId(null)
                  setDraftName(tpl.name)
                  setDraftOccasion(tpl.occasion)
                  setDraftCategory(tpl.campaignCategory)
                  setDraftSubject(tpl.subject)
                  setDraftPreviewText(tpl.previewText)
                  setDraftBody(tpl.bodyTemplate)
                  setIsEditing(true)
                }}
                className="rounded-full px-2.5 py-0.5 font-medium cursor-pointer"
                style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)', color: 'var(--text-secondary)' }}
              >
                {tpl.occasion}
              </button>
            ))}
          </div>
        )}
      </AdminCard>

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
                  variant="secondary"
                  size="xs"
                  disabled={busy || effectiveRecipientCount === 0}
                  onClick={() => setScheduleOpen((v) => !v)}
                  icon={<CalendarClock size={13} />}
                >
                  Schedule
                </GlassButton>
                <GlassButton
                  variant="primary"
                  size="sm"
                  disabled={busy || effectiveRecipientCount === 0}
                  onClick={() => setConfirmOpen(true)}
                  icon={<Send size={14} />}
                >
                  Send Campaign ({effectiveRecipientCount})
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
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    Sender Name
                  </span>
                  <input
                    type="text"
                    value={draftSenderName}
                    onChange={(e) => setDraftSenderName(e.target.value)}
                    placeholder="Team LifeFlow"
                    className="w-full rounded-xl px-3 py-2 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    Sender Email (optional override)
                  </span>
                  <input
                    type="email"
                    value={draftSenderEmail}
                    onChange={(e) => setDraftSenderEmail(e.target.value)}
                    placeholder="Uses configured SMTP sender by default"
                    className="w-full rounded-xl px-3 py-2 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  />
                </label>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                    Preview Text (inbox preheader)
                  </span>
                  <input
                    type="text"
                    value={draftPreviewText}
                    onChange={(e) => setDraftPreviewText(e.target.value)}
                    placeholder="Wishing you a joyful and productive 2027..."
                    className="w-full rounded-xl px-3 py-2 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  />
                </label>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                <span>Insert variable:</span>
                <button
                  type="button"
                  onClick={() => setDraftBody((b) => `${b || template.bodyTemplate} {{user_name}}`)}
                  className="rounded-lg px-2 py-0.5 font-mono cursor-pointer"
                  style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                >
                  {'{{user_name}}'}
                </button>
                <button
                  type="button"
                  onClick={() => setDraftBody((b) => `${b || template.bodyTemplate} {{user_email}}`)}
                  className="rounded-lg px-2 py-0.5 font-mono cursor-pointer"
                  style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                >
                  {'{{user_email}}'}
                </button>
                <button
                  type="button"
                  onClick={() => setDraftBody((b) => `${b || template.bodyTemplate} {{registration_date}}`)}
                  className="rounded-lg px-2 py-0.5 font-mono cursor-pointer"
                  style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                >
                  {'{{registration_date}}'}
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <label className="space-y-1 block">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    Occasion / Purpose
                  </span>
                  <input
                    type="text"
                    value={draftOccasion}
                    onChange={(e) => setDraftOccasion(e.target.value)}
                    placeholder="e.g. Diwali, Product Update, Security"
                    className="w-full rounded-xl px-3 py-2 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  />
                </label>
                <label className="space-y-1 block">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    Campaign Type (Consent)
                  </span>
                  <select
                    value={draftCategory}
                    onChange={(e) =>
                      setDraftCategory(e.target.value as 'promotional' | 'service_announcement')
                    }
                    className="w-full rounded-xl px-3 py-2 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  >
                    <option value="promotional">Promotional / Greetings (respects opt-out)</option>
                    <option value="service_announcement">Essential Service Announcement</option>
                  </select>
                </label>
                <label className="space-y-1 block">
                  <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                    Header Logo URL (optional)
                  </span>
                  <input
                    type="text"
                    value={draftLogoUrl}
                    onChange={(e) => setDraftLogoUrl(e.target.value)}
                    placeholder="https://... or /logo.png"
                    className="w-full rounded-xl px-3 py-2 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  />
                </label>
              </div>
              <label className="space-y-1 block">
                <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  Plain-Text Email Body (supports {'{{user_name}}'} and {'{{user_email}}'})
                </span>
                <textarea
                  rows={9}
                  value={draftBody || template.bodyTemplate}
                  onChange={(e) => setDraftBody(e.target.value)}
                  className="w-full rounded-xl px-3 py-2 text-xs font-sans leading-relaxed"
                  style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                />
              </label>
              <label className="space-y-1 block">
                <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                  Custom HTML Body (optional — sanitized server-side; leave empty to use responsive LifeFlow card)
                </span>
                <textarea
                  rows={4}
                  value={draftHtmlBody}
                  onChange={(e) => setDraftHtmlBody(e.target.value)}
                  placeholder="<p>Dear {{user_name}}, ...</p>"
                  className="w-full rounded-xl px-3 py-2 text-xs font-mono leading-relaxed"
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

          {/* Schedule Bar */}
          {scheduleOpen && (
            <div
              className="rounded-2xl p-3.5 flex flex-wrap items-center gap-2.5"
              style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}
            >
              <CalendarClock size={14} style={{ color: 'var(--accent)' }} />
              <span className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Schedule Send:
              </span>
              <input
                type="datetime-local"
                value={scheduleInput}
                onChange={(e) => setScheduleInput(e.target.value)}
                className="rounded-xl px-3 py-1.5 text-xs"
                style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
              />
              <GlassButton
                variant="primary"
                size="xs"
                disabled={busy || !scheduleInput}
                onClick={() => void handleScheduleCampaign()}
              >
                Confirm Schedule ({effectiveRecipientCount} recipients)
              </GlassButton>
            </div>
          )}

          {/* Recipient Management & Full User Directory */}
          <div
            className="rounded-2xl p-3.5 space-y-3"
            style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <div className="flex items-center gap-1.5 text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                  <Users size={14} style={{ color: 'var(--accent)' }} />
                  <span>
                    Recipients — Total: {dirCounts.totalRegisteredUsers || audience.totalRegisteredUsers} · Eligible:{' '}
                    {dirCounts.eligibleCount || audience.eligibleUsersCount} · Excluded: {dirCounts.excludedCount} · Selected:{' '}
                    {effectiveRecipientCount}
                  </span>
                </div>
                <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                  Saving a draft or previewing a campaign does not send any email. Selecting All Eligible Users includes every eligible user across all pages.
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowDirectory((v) => !v)}
                  className="px-2.5 py-1 rounded-lg text-[11px] font-semibold cursor-pointer"
                  style={{
                    background: 'var(--bg-primary)',
                    color: 'var(--text-secondary)',
                    border: '1px solid var(--border)',
                  }}
                >
                  {showDirectory ? 'Hide Directory' : 'Review Recipients'}
                </button>
                {(['all', 'filtered', 'selected'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setRecipientMode(m)}
                    className="px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize cursor-pointer"
                    style={{
                      background: recipientMode === m ? 'var(--accent)' : 'var(--bg-primary)',
                      color: recipientMode === m ? '#fff' : 'var(--text-secondary)',
                      border: '1px solid var(--border)',
                    }}
                  >
                    {m === 'all' ? 'All Eligible Users' : m === 'filtered' ? 'Filter Users' : 'Select Individual'}
                  </button>
                ))}
              </div>
            </div>

            {(showDirectory || recipientMode !== 'all') && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-1 sm:grid-cols-6 gap-2">
                  <div className="relative sm:col-span-2">
                    <Search size={12} className="absolute left-2.5 top-2.5" style={{ color: 'var(--text-muted)' }} />
                    <input
                      type="text"
                      value={recipientSearch}
                      onChange={(e) => {
                        setRecipientSearch(e.target.value)
                        setDirPage(1)
                      }}
                      placeholder="Search name or email..."
                      className="w-full rounded-xl pl-7 pr-3 py-1.5 text-xs"
                      style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                    />
                  </div>
                  <select
                    value={recipientAccountStatus}
                    onChange={(e) => {
                      setRecipientAccountStatus(e.target.value)
                      setDirPage(1)
                    }}
                    className="rounded-xl px-2 py-1.5 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  >
                    <option value="all">All Statuses</option>
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                    <option value="deleted">Deleted</option>
                  </select>
                  <select
                    value={recipientVerifiedFilter}
                    onChange={(e) => {
                      setRecipientVerifiedFilter(e.target.value)
                      setDirPage(1)
                    }}
                    className="rounded-xl px-2 py-1.5 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  >
                    <option value="all">All Verification</option>
                    <option value="verified">Email Verified</option>
                    <option value="unverified">Email Not Verified</option>
                  </select>
                  <select
                    value={recipientNotifFilter}
                    onChange={(e) => {
                      setRecipientNotifFilter(e.target.value)
                      setDirPage(1)
                    }}
                    className="rounded-xl px-2 py-1.5 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  >
                    <option value="all">All Preferences</option>
                    <option value="on">Notifications ON</option>
                    <option value="off">Notifications OFF</option>
                  </select>
                  <select
                    value={recipientEligibilityFilter}
                    onChange={(e) => {
                      setRecipientEligibilityFilter(e.target.value)
                      setDirPage(1)
                    }}
                    className="rounded-xl px-2 py-1.5 text-xs"
                    style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
                  >
                    <option value="all">All Eligibility</option>
                    <option value="eligible">Eligible Only</option>
                    <option value="excluded">Excluded Only</option>
                  </select>
                </div>

                {/* Email Preference & Eligibility Summary */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap gap-2">
                    <span className="px-2 py-0.5 rounded-full" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)' }}>
                      Total: <strong>{dirCounts.totalRegisteredUsers}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded-full" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--success-text)' }}>
                      Notifs ON: <strong>{dirCounts.notificationsOnCount}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded-full" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--danger-text)' }}>
                      Notifs OFF: <strong>{dirCounts.notificationsOffCount}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded-full" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--success-text)' }}>
                      Eligible: <strong>{dirCounts.eligibleCount}</strong>
                    </span>
                    <span className="px-2 py-0.5 rounded-full" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--warning-text)' }}>
                      Excluded: <strong>{dirCounts.excludedCount}</strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      disabled={busy}
                      onClick={() => void Promise.all([loadData(), loadMatchingUsers()])}
                    >
                      Refresh Eligibility
                    </GlassButton>
                    <GlassButton
                      variant="secondary"
                      size="xs"
                      disabled={
                        busy ||
                        matchingUsers.filter(
                          (u) =>
                            u.accountStatus === 'active' &&
                            u.emailVerified &&
                            !u.emailNotificationsEnabled,
                        ).length === 0
                      }
                      onClick={() =>
                        setInviteConfirmUsers(
                          matchingUsers.filter(
                            (u) =>
                              u.accountStatus === 'active' &&
                              u.emailVerified &&
                              !u.emailNotificationsEnabled,
                          ),
                        )
                      }
                    >
                      Invite Visible Opted-Out
                    </GlassButton>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-xl" style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)' }}>
                  <table className="w-full text-left text-[11px]">
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                        {recipientMode === 'selected' && <th className="py-1.5 px-2">Pick</th>}
                        <th className="py-1.5 px-2">User</th>
                        <th className="py-1.5 px-2">Email</th>
                        <th className="py-1.5 px-2">Account</th>
                        <th className="py-1.5 px-2">Verification</th>
                        <th className="py-1.5 px-2">Email Pref</th>
                        <th className="py-1.5 px-2">Consent</th>
                        <th className="py-1.5 px-2">Eligibility</th>
                        <th className="py-1.5 px-2 text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {matchingUsers.length === 0 ? (
                        <tr>
                          <td colSpan={recipientMode === 'selected' ? 9 : 8} className="py-4 text-center" style={{ color: 'var(--text-muted)' }}>
                            No registered users match the current filters.
                          </td>
                        </tr>
                      ) : (
                        matchingUsers.map((u) => {
                          const checked = selectedUserIds.includes(u.userId)
                          const canInvite =
                            u.accountStatus === 'active' &&
                            u.emailVerified &&
                            !u.emailNotificationsEnabled
                          return (
                            <tr key={u.userId} style={{ borderBottom: '1px solid var(--border)' }}>
                              {recipientMode === 'selected' && (
                                <td className="py-1.5 px-2">
                                  <input
                                    type="checkbox"
                                    disabled={!u.eligible}
                                    checked={checked}
                                    onChange={(e) =>
                                      setSelectedUserIds((prev) =>
                                        e.target.checked ? [...prev, u.userId] : prev.filter((id) => id !== u.userId),
                                      )
                                    }
                                  />
                                </td>
                              )}
                              <td className="py-1.5 px-2 font-semibold" style={{ color: 'var(--text-primary)' }}>
                                {u.name}
                              </td>
                              <td className="py-1.5 px-2 font-mono">{u.email || '—'}</td>
                              <td className="py-1.5 px-2 capitalize">{u.accountStatus}</td>
                              <td className="py-1.5 px-2">
                                <span style={{ color: u.emailVerified ? 'var(--success-text)' : 'var(--warning-text)' }}>
                                  {u.emailVerified ? 'Verified' : 'Not verified'}
                                </span>
                              </td>
                              <td className="py-1.5 px-2">
                                <span style={{ color: u.emailNotificationsEnabled ? 'var(--success-text)' : 'var(--danger-text)' }}>
                                  {u.emailNotificationsEnabled ? 'ON' : 'OFF'}
                                </span>
                              </td>
                              <td className="py-1.5 px-2" style={{ color: 'var(--text-muted)' }}>
                                <div>
                                  {u.emailConsentStatus ?? (u.emailNotificationsEnabled ? 'granted' : 'not_set')}
                                  {u.emailConsentSource ? ` (${u.emailConsentSource.replace(/_/g, ' ')})` : ''}
                                </div>
                                {u.emailConsentAt && (
                                  <div className="text-[10px]">
                                    {new Date(u.emailConsentAt).toLocaleDateString()}
                                  </div>
                                )}
                              </td>
                              <td className="py-1.5 px-2">
                                {u.eligible ? (
                                  <span style={{ color: 'var(--success-text)' }}>Eligible</span>
                                ) : (
                                  <span style={{ color: 'var(--danger-text)' }}>{u.exclusionReason}</span>
                                )}
                              </td>
                              <td className="py-1.5 px-2 text-right">
                                {canInvite ? (
                                  <GlassButton
                                    variant="secondary"
                                    size="xs"
                                    disabled={busy}
                                    onClick={() => setInviteConfirmUsers([u])}
                                  >
                                    Invite
                                  </GlassButton>
                                ) : (
                                  <span style={{ color: 'var(--text-muted)' }}>—</span>
                                )}
                              </td>
                            </tr>
                          )
                        })
                      )}
                    </tbody>
                  </table>
                </div>

                {dirTotalPages > 1 && (
                  <div className="flex items-center justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    <span>
                      Page {dirPage} / {dirTotalPages} ({matchingTotal ?? matchingUsers.length} matching)
                    </span>
                    <div className="flex gap-1.5">
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        disabled={dirPage <= 1}
                        onClick={() => setDirPage((p) => Math.max(1, p - 1))}
                      >
                        Prev
                      </GlassButton>
                      <GlassButton
                        variant="secondary"
                        size="xs"
                        disabled={dirPage >= dirTotalPages}
                        onClick={() => setDirPage((p) => Math.min(dirTotalPages, p + 1))}
                      >
                        Next
                      </GlassButton>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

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

              {(activeCampaign.status === 'queued' || activeCampaign.status === 'sending') && (
                <GlassButton
                  variant="secondary"
                  size="sm"
                  fullWidth
                  disabled={busy}
                  onClick={() => void handlePauseOrResume(activeCampaign._id, 'pause')}
                >
                  Pause Campaign
                </GlassButton>
              )}

              {activeCampaign.status === 'paused' && (
                <GlassButton
                  variant="primary"
                  size="sm"
                  fullWidth
                  disabled={busy}
                  onClick={() => void handlePauseOrResume(activeCampaign._id, 'resume')}
                >
                  Resume Campaign
                </GlassButton>
              )}

              {(activeCampaign.status === 'draft' ||
                activeCampaign.status === 'scheduled' ||
                activeCampaign.status === 'queued' ||
                activeCampaign.status === 'sending' ||
                activeCampaign.status === 'paused') && (
                <GlassButton
                  variant="secondary"
                  size="sm"
                  fullWidth
                  disabled={busy}
                  onClick={() => void handleCancelCampaign(activeCampaign._id)}
                >
                  Cancel Campaign
                </GlassButton>
              )}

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
              <div className="flex flex-wrap items-center gap-1.5">
                <a
                  href={`/api/admin/email-campaigns?campaignId=${encodeURIComponent(activeCampaign._id)}&format=csv`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold"
                  style={{
                    background: 'var(--glass-subtle-bg)',
                    color: 'var(--text-primary)',
                    border: '1px solid var(--border)',
                  }}
                >
                  <Download size={12} /> Export CSV
                </a>
                {['all', 'sent', 'delivered', 'pending', 'failed', 'skipped'].map((st) => (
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
              Confirm Campaign Delivery
            </h3>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              Please review the campaign details and recipient counts before queuing email delivery.
            </p>
            <div
              className="rounded-xl p-3 text-xs space-y-1.5"
              style={{ background: 'var(--glass-subtle-bg)', border: '1px solid var(--border)' }}
            >
              <p>
                Campaign: <strong>{draftName || template.name}</strong>
              </p>
              <p>
                Category:{' '}
                <strong>
                  {draftCategory === 'service_announcement'
                    ? 'Service Announcement (Welcome / Essential)'
                    : 'Promotional (Opt-In Only)'}
                </strong>
              </p>
              <p>
                Subject: <strong>{draftSubject || template.subject}</strong>
              </p>
              <p>
                Eligible recipients: <strong>{effectiveRecipientCount}</strong>
              </p>
              <p>
                Excluded recipients: <strong>{dirCounts.excludedCount}</strong>
              </p>
              <p style={{ color: 'var(--text-muted)' }}>
                {draftCategory === 'service_announcement'
                  ? 'Active users with valid, non-suppressed email addresses are included. Deleted, suspended, invalid, and suppressed addresses are excluded.'
                  : 'Opted-out, unverified, invalid, suppressed, suspended, and deleted accounts are automatically excluded. Duplicates are prevented.'}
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
                Send Campaign
              </GlassButton>
            </div>
          </AdminCard>
        </div>
      )}

      {/* Opt-In Invitation Confirmation Dialog */}
      {inviteConfirmUsers && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
        >
          <AdminCard className="w-full max-w-md space-y-4">
            <h3 className="text-base font-bold" style={{ color: 'var(--text-primary)' }}>
              Send Email Notification Opt-In Invitation?
            </h3>
            <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
              This sends an email asking {inviteConfirmUsers.length} user(s) to visit their Email Preference settings and explicitly enable notifications. User preferences are never changed automatically.
            </p>
            <label className="space-y-1 block">
              <span className="text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                Optional Note
              </span>
              <textarea
                rows={3}
                value={inviteCustomMessage}
                onChange={(e) => setInviteCustomMessage(e.target.value)}
                placeholder="Optional note explaining what updates they will receive if they opt in..."
                className="w-full rounded-xl px-3 py-2 text-xs"
                style={{ background: 'var(--bg-primary)', border: '1px solid var(--border)', color: 'var(--text-primary)' }}
              />
            </label>
            <div className="flex justify-end gap-2">
              <GlassButton
                variant="secondary"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setInviteConfirmUsers(null)
                  setInviteCustomMessage('')
                }}
              >
                Cancel
              </GlassButton>
              <GlassButton
                variant="primary"
                size="sm"
                loading={busy}
                disabled={busy}
                onClick={() => void handleSendInvitations()}
              >
                Send Invitation ({inviteConfirmUsers.length})
              </GlassButton>
            </div>
          </AdminCard>
        </div>
      )}
    </div>
  )
}
