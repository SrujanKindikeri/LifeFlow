'use client'

import { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import Link from 'next/link'
import {
  ArrowLeft,
  AlertTriangle,
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  ExternalLink,
  Eye,
  FileText,
  History,
  Lock,
  Mail,
  Maximize2,
  Paperclip,
  RefreshCw,
  RotateCw,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
  User as UserIcon,
  X,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { AdminCard, LoadingSpinner } from './AdminCard'
import { SendVerificationRequestModal } from './SendVerificationRequestModal'
import { useToast } from '@/components/ui/Toast'
import { extractErrorMessage, parseApiError } from '@/lib/errors/extract-error-message'

interface ReviewDocVersion {
  vaultDocumentId: string
  docSource?: 'vault' | 'verification_upload'
  originalFilename: string
  mimeType: string
  uploadedAt: string
  version: number
  submissionVersions: number[]
  signedPreviewUrl: string
  signedDownloadUrl: string
  directPreviewUrl?: string
  directDownloadUrl?: string
}

interface ReviewDocItem {
  docKey: string
  docType: string
  label: string
  vaultDocumentId: string
  docSource?: 'vault' | 'verification_upload'
  originalFilename: string
  mimeType: string
  sizeBytes: number
  uploadedAt: string
  version: number
  reviewStatus: string
  reviewReason: string | null
  reviewedByAdminName: string | null
  reviewedAt: string | null
  signedPreviewUrl: string
  signedDownloadUrl: string
  directPreviewUrl?: string
  directDownloadUrl?: string
  submissionVersions: number[]
  versionHistory: ReviewDocVersion[]
}

interface ReviewSubmissionItem {
  _id: string
  submissionId: string
  submissionVersion: number
  submittedAt: string
  statusAtSubmission: string
  currentStatus: string
  adminRemarks: string | null
  correctionsRequired: string | null
  reviewedAt: string | null
  reviewedByAdminName: string | null
  documents: Array<{
    docKey: string
    docType: string
    label: string
    vaultDocumentId: string
    originalFilename: string
    mimeType: string
    sizeBytes: number
    uploadedAt: string
    version: number
    reviewStatus: string
    reviewReason: string | null
    signedPreviewUrl: string
    signedDownloadUrl: string
  }>
}

interface ReviewTimelineItem {
  eventType: string
  label: string
  actor?: string
  detail?: string
  at: string
}

interface ReviewMessageItem {
  _id: string
  direction: 'outbound' | 'inbound'
  channel: 'email' | 'in_app'
  senderRole: 'admin' | 'student'
  senderName: string
  subject: string
  bodyText: string
  deliveryStatus?: string | null
  createdAt: string
  attachments: Array<{
    vaultDocumentId: string
    originalFilename: string
    mimeType: string
    sizeBytes: number
    signedPreviewUrl: string
    signedDownloadUrl: string
  }>
}

interface ReviewPayload {
  student: {
    _id: string
    userId: string
    lifeFlowId: string
    email: string | null
    phone: string | null
    fullName: string
    enrollmentNumber: string
    universityName: string
    collegeName: string | null
    degree: string
    department: string
    branch: string | null
    academicYear: string
    currentSemester: string
    expectedGraduationYear: number
    cgpa: number | null
    totalCredits: number
    skills: string[]
    certifications: string[]
    verificationStatus: string
    submissionVersion: number
    submittedAt: string | null
    reviewedAt: string | null
    reviewedByAdminName: string | null
    verificationReason: string | null
    correctionsRequired: string | null
    verificationChecklist: {
      profileInfoReviewed: boolean
      academicDetailsReviewed: boolean
    }
    internalAdminNotes: string
    profileLocked?: boolean
    profileLockedAt?: string | null
    profileLockedByAdminName?: string | null
    profileLockReason?: string | null
    profileUnlockedAt?: string | null
    profileUnlockedByAdminName?: string | null
    profilePhotoSignedUrl: string | null
    profilePhotoDownloadUrl?: string | null
    reuploadRequest?: {
      mode: 'full' | 'selected'
      reason: string
      requiredDocuments: string[]
      requiredDocKeys: string[]
      requestedAt: string
      requestedByAdminName: string
      fulfilledAt?: string | null
    } | null
  }
  documents: ReviewDocItem[]
  approvalChecklist?: {
    canApprove: boolean
    blockingItems: string[]
    checklistSummary: Array<{
      canonicalType: string
      docKey: string | null
      label: string
      mandatory: boolean
      uploaded: boolean
      reviewStatus: string
      submissionVersion: number | null
      blockingReason: string | null
    }>
  }
  submissions: ReviewSubmissionItem[]
  timeline: ReviewTimelineItem[]
  emailDeliveries?: Array<{
    _id: string
    notificationType: string
    emailSubject: string
    recipientEmailMasked?: string | null
    status: string
    lastError?: string | null
    attemptCount: number
    maxAttempts: number
    sentAt?: string | null
    createdAt?: string | null
  }>
  messages: ReviewMessageItem[]
}

const STATUS_STYLE: Record<string, string> = {
  pending: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  under_review: 'bg-sky-500/15 text-sky-700 dark:text-sky-300',
  changes_requested: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
  resubmitted: 'bg-purple-500/15 text-purple-700 dark:text-purple-300',
  verified: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  rejected: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  not_submitted: 'bg-zinc-500/15 text-zinc-500',
}

function isImageMime(mime: string, filename = ''): boolean {
  const m = (mime || '').toLowerCase()
  if (m.startsWith('image/')) return true
  return /\.(png|jpe?g|webp)$/i.test(filename)
}

function isPdfMime(mime: string, filename = ''): boolean {
  const m = (mime || '').toLowerCase()
  if (m === 'application/pdf') return true
  return /\.pdf$/i.test(filename)
}

interface LightboxItem {
  title: string
  filename: string
  mimeType: string
  previewUrl: string
  downloadUrl: string
  newTabUrl?: string
  uploadedAt: string
}

export function AcademicVerificationReviewClient({ reviewId }: { reviewId: string }) {
  const { toast: showToast } = useToast()
  const [data, setData] = useState<ReviewPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [docActionModal, setDocActionModal] = useState<{
    mode: 'revoke' | 'delete'
    doc: ReviewDocItem
  } | null>(null)
  const [docActionReason, setDocActionReason] = useState('')
  const [docActionConfirmed, setDocActionConfirmed] = useState(false)
  const [docActionAllowVerified, setDocActionAllowVerified] = useState(false)
  const [docActionError, setDocActionError] = useState<string | null>(null)
  const [docActionSubmitting, setDocActionSubmitting] = useState(false)

  const [reason, setReason] = useState('')
  const [correctionDocKey, setCorrectionDocKey] = useState('')
  const [correctionText, setCorrectionText] = useState('')
  const [internalNotes, setInternalNotes] = useState('')

  const [emailSubject, setEmailSubject] = useState('Academic Verification Update')
  const [emailBody, setEmailBody] = useState('')
  const [sendingEmail, setSendingEmail] = useState(false)

  const [reuploadModalOpen, setReuploadModalOpen] = useState(false)
  const [reuploadMode, setReuploadMode] = useState<'full' | 'selected'>('full')
  const [reuploadSelectedKeys, setReuploadSelectedKeys] = useState<string[]>([])
  const [reuploadReason, setReuploadReason] = useState('')
  const [reuploadFormError, setReuploadFormError] = useState<string | null>(null)
  const [requestingReupload, setRequestingReupload] = useState(false)
  const [resendingDeliveryId, setResendingDeliveryId] = useState<string | null>(null)
  const [failedPreviewKeys, setFailedPreviewKeys] = useState<Record<string, boolean>>({})
  const [avatarError, setAvatarError] = useState(false)
  const [confirmActionModal, setConfirmActionModal] = useState<
    'approve' | 'reject' | 'request_changes' | 'revoke' | 'request_reverification' | null
  >(null)
  const [confirmActionError, setConfirmActionError] = useState<string | null>(null)
  const [sendInviteOpen, setSendInviteOpen] = useState(false)
  const [invitations, setInvitations] = useState<
    Array<{
      _id: string
      status: string
      requiredDocuments: string[]
      adminInstructions: string
      expiresAt?: string | null
      emailSentAt?: string | null
      linkOpenedAt?: string | null
      submissionCompletedAt?: string | null
      revokedAt?: string | null
      expiredAt?: string | null
      attemptCount: number
      createdAt: string
    }>
  >([])
  const [inviteBusyId, setInviteBusyId] = useState<string | null>(null)

  useEffect(() => {
    if (!reuploadModalOpen) return
    const prevOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !requestingReupload) {
        setReuploadModalOpen(false)
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.body.style.overflow = prevOverflow
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [reuploadModalOpen, requestingReupload])

  const [lightbox, setLightbox] = useState<LightboxItem | null>(null)
  const [lbZoom, setLbZoom] = useState(1)
  const [lbFit, setLbFit] = useState(true)
  const [lbRotation, setLbRotation] = useState(0)
  const [lbError, setLbError] = useState<string | null>(null)

  const openLightbox = (item: LightboxItem) => {
    setLbZoom(1)
    setLbFit(true)
    setLbRotation(0)
    setLbError(null)
    setLightbox(item)
  }

  const submitReuploadRequest = async () => {
    if (!data || requestingReupload) return
    if (!reuploadReason.trim()) {
      setReuploadFormError('Please provide a clear reason for requesting document re-upload.')
      return
    }
    if (reuploadMode === 'selected' && reuploadSelectedKeys.length === 0) {
      setReuploadFormError('Please select at least one document for re-upload.')
      return
    }
    setReuploadFormError(null)
    setRequestingReupload(true)
    setBanner(null)
    try {
      const res = await fetch(`/api/admin/academic-verification/${data.student._id}/request-reupload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: reuploadMode,
          reason: reuploadReason.trim(),
          selectedDocKeys: reuploadSelectedKeys,
          idempotencyKey: `reupload:${data.student._id}:${new Date().toISOString()}`,
        }),
      })
      const json = await res.json()
      if (!res.ok) {
        throw new Error(json.error?.message || 'Failed to request document re-upload')
      }
      const ed = json.emailDelivery as { ok?: boolean; status?: string; error?: string } | undefined
      setBanner(
        ed?.ok
          ? `Document re-upload requested (${reuploadMode}). Notification email status: ${ed.status}.`
          : `Document re-upload requested (${reuploadMode}), but email status is "${ed?.status || 'failed'}"${ed?.error ? `: ${ed.error}` : ''}. You can resend from Email Delivery Status.`,
      )
      setReuploadModalOpen(false)
      setReuploadReason('')
      await load()
    } catch (e) {
      setBanner(e instanceof Error ? e.message : 'Failed to request document re-upload')
    } finally {
      setRequestingReupload(false)
    }
  }

  const resendEmailDelivery = async (deliveryId: string) => {
    if (!data || resendingDeliveryId) return
    setResendingDeliveryId(deliveryId)
    try {
      const res = await fetch(
        `/api/admin/academic-verification/${data.student._id}/email-delivery/${deliveryId}/resend`,
        { method: 'POST' },
      )
      const json = await res.json()
      setBanner(
        json.ok
          ? 'Email resent successfully.'
          : `Email resend attempted (${json.status || 'failed'}): ${json.error || json.warning || 'Delivery failed.'}`,
      )
      await load()
    } catch {
      setBanner('Failed to resend email.')
    } finally {
      setResendingDeliveryId(null)
    }
  }

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch(`/api/admin/academic-verification/review/${encodeURIComponent(reviewId)}`, {
        cache: 'no-store',
      })
      const json = await res.json()
      if (!res.ok) {
        throw new Error(json.error?.message || 'Failed to load verification record')
      }
      setData(json)
      const loadedDocs: ReviewDocItem[] = Array.isArray(json.documents) ? json.documents : []
      setCorrectionDocKey((prev) => {
        if (prev && loadedDocs.some((d) => d.docKey === prev)) return prev
        return loadedDocs[0]?.docKey ?? ''
      })
      setReason(json.student.verificationReason || '')
      setInternalNotes(json.student.internalAdminNotes || '')
      if (json.student?._id) {
        fetch(`/api/admin/academic-verification/${encodeURIComponent(json.student._id)}/verification-request`, {
          cache: 'no-store',
        })
          .then((r) => (r.ok ? r.json() : { requests: [] }))
          .then((vr) => setInvitations(Array.isArray(vr.requests) ? vr.requests : []))
          .catch(() => undefined)
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load verification record')
    } finally {
      setLoading(false)
    }
  }, [reviewId])

  useEffect(() => {
    void load()
  }, [load])

  const updateChecklist = async (patch: { profileInfoReviewed?: boolean; academicDetailsReviewed?: boolean }) => {
    if (!data) return
    const res = await fetch('/api/admin/academic-verification', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profileId: data.student._id,
        action: 'update_checklist',
        ...patch,
      }),
    })
    if (res.ok) await load()
  }

  const reviewDocument = async (doc: ReviewDocItem, status: 'verified' | 'correction_required' | 'invalid') => {
    if (!data) return
    const res = await fetch('/api/admin/academic-verification', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        profileId: data.student._id,
        action: 'review_document',
        docKey: doc.docKey,
        docType: doc.docType,
        label: doc.label,
        vaultDocumentId: doc.vaultDocumentId,
        status,
        reason: status === 'verified' ? undefined : 'Document requires correction or clearer scan',
      }),
    })
    if (res.ok) await load()
  }

  const openDocActionModal = (mode: 'revoke' | 'delete', doc: ReviewDocItem) => {
    setDocActionModal({ mode, doc })
    setDocActionReason('')
    setDocActionConfirmed(false)
    setDocActionAllowVerified(false)
    setDocActionError(null)
  }

  const submitDocAction = async () => {
    if (!data || !docActionModal || docActionSubmitting) return
    const { mode, doc } = docActionModal
    const trimmedReason = docActionReason.trim()
    if (trimmedReason.length < 3) {
      setDocActionError('Please provide a clear reason (at least 3 characters).')
      return
    }
    if (mode === 'delete' && !docActionConfirmed) {
      setDocActionError('Please check the confirmation box to permanently delete this document.')
      return
    }
    setDocActionSubmitting(true)
    setDocActionError(null)
    setBanner(null)
    try {
      const res = await fetch('/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: data.student._id,
          action: mode === 'revoke' ? 'revoke_document' : 'delete_document',
          confirmRevoke: mode === 'revoke',
          confirmDelete: mode === 'delete',
          allowVerifiedDelete: mode === 'delete' ? docActionAllowVerified : false,
          docKey: doc.docKey,
          docType: doc.docType,
          docSource: doc.docSource || 'vault',
          label: doc.label,
          vaultDocumentId: doc.vaultDocumentId,
          reason: trimmedReason,
        }),
      })
      if (!res.ok) {
        const msg = await parseApiError(
          res,
          mode === 'revoke' ? 'Failed to revoke document.' : 'Failed to permanently delete document.',
        )
        setDocActionError(msg)
        showToast(msg, 'error')
        return
      }
      const successMsg =
        mode === 'revoke'
          ? `Document "${doc.label}" revoked and student notified.`
          : `Document "${doc.originalFilename || doc.label}" permanently deleted.`
      setDocActionModal(null)
      setBanner(successMsg)
      showToast(successMsg, 'success')
      await load()
    } catch (err) {
      const msg = extractErrorMessage(
        err,
        mode === 'revoke' ? 'Failed to revoke document.' : 'Failed to permanently delete document.',
      )
      setDocActionError(msg)
      showToast(msg, 'error')
    } finally {
      setDocActionSubmitting(false)
    }
  }

  const requestConfirmedAction = (
    action: 'approve' | 'reject' | 'request_changes' | 'revoke' | 'request_reverification',
  ) => {
    if (action === 'request_changes') {
      const hasDoc = Boolean(data?.documents.some((d) => d.docKey === correctionDocKey))
      if (!hasDoc) {
        setBanner('No uploaded documents available to request corrections for.')
        return
      }
    }
    setConfirmActionError(null)
    setConfirmActionModal(action)
  }

  const handleInvitationAction = async (requestId: string, action: 'regenerate' | 'revoke') => {
    if (!data || inviteBusyId) return
    setInviteBusyId(requestId)
    try {
      const res = await fetch(
        `/api/admin/academic-verification/${encodeURIComponent(data.student._id)}/verification-request/${encodeURIComponent(requestId)}/${action}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(action === 'regenerate' ? { expiryHours: 3 } : {}),
        },
      )
      if (!res.ok) {
        const msg = await parseApiError(res, `Failed to ${action} invitation.`)
        showToast(msg, 'error')
        return
      }
      const msg = action === 'regenerate' ? 'Invitation resent with a fresh 3h link.' : 'Invitation revoked.'
      setBanner(msg)
      showToast(msg, 'success')
      await load()
    } finally {
      setInviteBusyId(null)
    }
  }

  const executeConfirmedAction = async () => {
    if (!confirmActionModal) return
    const needsReason =
      confirmActionModal === 'reject' ||
      confirmActionModal === 'revoke' ||
      confirmActionModal === 'request_reverification'
    if (needsReason && reason.trim().length < 3) {
      setConfirmActionError('Please enter a clear reason (at least 3 characters) before confirming.')
      return
    }
    if (confirmActionModal === 'request_changes' && correctionText.trim().length < 3) {
      setConfirmActionError('Please enter correction instructions (at least 3 characters) before confirming.')
      return
    }
    const target = confirmActionModal
    setConfirmActionModal(null)
    await submitAction(target)
  }

  const submitAction = async (
    action: 'mark_under_review' | 'approve' | 'reject' | 'request_changes' | 'revoke' | 'request_reverification',
  ) => {
    if (!data) return
    setSaving(true)
    setBanner(null)
    try {
      const payload: Record<string, unknown> = {
        profileId: data.student._id,
        action,
        reason: reason.trim() || undefined,
        internalAdminNotes: internalNotes.trim() || undefined,
      }
      if (action === 'request_changes') {
        const text = correctionText.trim()
        if (text.length < 3) {
          setBanner('Please provide a clear explanation for the requested corrections.')
          setSaving(false)
          return
        }
        const matchedDoc = data.documents.find((d) => d.docKey === correctionDocKey)
        if (!matchedDoc) {
          setBanner('Select an uploaded document before requesting corrections.')
          setSaving(false)
          return
        }
        const latestSubmissionId = data.submissions[data.submissions.length - 1]?.submissionId
        payload.correctionsRequired = text
        payload.correctionItems = [
          {
            field: matchedDoc.docKey,
            label: matchedDoc.label,
            vaultDocumentId: matchedDoc.vaultDocumentId,
            docType: matchedDoc.docType,
            originalFilename: matchedDoc.originalFilename,
            version: matchedDoc.version,
            submissionId: latestSubmissionId,
            reason: text,
            instruction: text,
          },
        ]
      }
      const res = await fetch('/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setBanner(json.error?.message || 'Action failed')
        return
      }
      setBanner(`Status updated to ${String(json.verificationStatus).replace(/_/g, ' ')}`)
      setCorrectionText('')
      await load()
    } finally {
      setSaving(false)
    }
  }

  const sendMessage = async () => {
    if (!data || !emailBody.trim()) return
    setSendingEmail(true)
    try {
      const res = await fetch(`/api/admin/academic-verification/${data.student._id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: emailSubject.trim() || 'Academic Verification Update',
          message: emailBody.trim(),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setBanner(json.error?.message || 'Failed to send email')
        return
      }
      setEmailBody('')
      setBanner(`Email sent (delivery status: ${json.deliveryStatus})`)
      await load()
    } finally {
      setSendingEmail(false)
    }
  }

  if (loading && !data) {
    return (
      <div className="py-16 flex justify-center">
        <LoadingSpinner />
      </div>
    )
  }

  if (error || !data) {
    return (
      <AdminCard>
        <div className="space-y-3 text-sm">
          <p className="text-rose-600 font-semibold">{error || 'Verification record not found.'}</p>
          <Link href="/admin/academic-verification" className="inline-flex items-center gap-1.5 text-xs underline">
            <ArrowLeft size={13} /> Back to Academic Verification
          </Link>
        </div>
      </AdminCard>
    )
  }

  const { student, documents, submissions, timeline, messages } = data
  const dedupedTimeline = timeline.filter((item, idx) => {
    if (idx === 0) return true
    const prev = timeline[idx - 1]
    return !(
      prev.label === item.label &&
      (prev.detail || '') === (item.detail || '') &&
      prev.at.slice(0, 16) === item.at.slice(0, 16)
    )
  })

  return (
    <div className="space-y-4 max-w-7xl mx-auto pb-8">
      {/* 1. Compact Sticky Page Header */}
      <div
        className="sticky top-0 z-20 -mx-2 px-3 py-2.5 rounded-xl border backdrop-blur-md flex flex-wrap items-center justify-between gap-2"
        style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
      >
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <Link
            href="/admin/academic-verification"
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border hover:opacity-80"
            style={{ borderColor: 'var(--border)' }}
          >
            <ArrowLeft size={13} /> Back
          </Link>
          <span className="text-sm font-bold truncate">{student.fullName || 'Unnamed Student'}</span>
          <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-black/5 dark:bg-white/10 font-semibold">
            {student.lifeFlowId}
          </span>
          <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold capitalize ${STATUS_STYLE[student.verificationStatus] ?? ''}`}>
            {student.verificationStatus.replace(/_/g, ' ')}
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            setFailedPreviewKeys({})
            setAvatarError(false)
            void load()
          }}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold border hover:opacity-80"
          style={{ borderColor: 'var(--border)' }}
        >
          <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Refresh
        </button>
      </div>

      {banner && (
        <div className="rounded-xl px-3.5 py-2 text-xs font-medium bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20 flex items-center justify-between gap-2">
          <span>{banner}</span>
          <button type="button" onClick={() => setBanner(null)} className="opacity-70 hover:opacity-100">
            <X size={13} />
          </button>
        </div>
      )}

      {/* 2. Compact Student Information Strip */}
      <AdminCard>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-12 h-12 rounded-xl overflow-hidden border shrink-0 flex items-center justify-center bg-black/5 dark:bg-white/5"
              style={{ borderColor: 'var(--border)' }}
            >
              {student.profilePhotoSignedUrl && !avatarError ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={student.profilePhotoSignedUrl}
                  alt={student.fullName}
                  className="w-full h-full object-cover cursor-pointer"
                  onError={() => setAvatarError(true)}
                  onClick={() =>
                    openLightbox({
                      title: 'Profile Photograph',
                      filename: `${student.fullName} Photo`,
                      mimeType: 'image/jpeg',
                      previewUrl: student.profilePhotoSignedUrl!,
                      downloadUrl: student.profilePhotoDownloadUrl || student.profilePhotoSignedUrl!,
                      uploadedAt: student.submittedAt || new Date().toISOString(),
                    })
                  }
                />
              ) : (
                <UserIcon size={20} className="opacity-50" />
              )}
            </div>

            <div className="min-w-0 space-y-0.5 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
                <span className="font-bold text-sm">{student.fullName || 'Unnamed Student'}</span>
                <span style={{ color: 'var(--text-muted)' }}>{student.email || 'No email'}</span>
                <span style={{ color: 'var(--text-muted)' }}>
                  Enrollment: <strong>{student.enrollmentNumber || '—'}</strong>
                </span>
              </div>
              <p className="truncate" style={{ color: 'var(--text-muted)' }}>
                {student.universityName || '—'} · {student.degree} · {student.department} · {student.currentSemester} ({student.academicYear})
                {student.cgpa !== null ? ` · CGPA: ${student.cgpa}` : ''}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap md:flex-col md:items-end gap-x-4 gap-y-0.5 text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
            <span>
              Latest: <strong>{student.submittedAt ? new Date(student.submittedAt).toLocaleString() : '—'}</strong> (v{student.submissionVersion})
            </span>
            {student.reviewedAt && (
              <span>
                Reviewed: <strong>{new Date(student.reviewedAt).toLocaleDateString()}</strong>
                {student.reviewedByAdminName ? ` by ${student.reviewedByAdminName}` : ''}
              </span>
            )}
          </div>
        </div>
      </AdminCard>

      {/* 3 & 4. Main Workspace: Left (Documents + Submission History) | Right (Verification Actions) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <div className="lg:col-span-8 space-y-4">
          {/* Uploaded Documents */}
          <AdminCard>
            <div className="flex items-center justify-between gap-2 mb-3">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Camera size={14} /> Uploaded Documents ({documents.length})
              </h2>
            </div>

            {documents.length === 0 ? (
              <p className="text-xs py-3 text-center rounded-xl border border-dashed" style={{ color: 'var(--text-muted)', borderColor: 'var(--border)' }}>
                {student.verificationStatus === 'verified'
                  ? 'No active documents are attached to this verified record.'
                  : 'No documents uploaded yet.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {documents.map((doc) => {
                  const isImg = isImageMime(doc.mimeType, doc.originalFilename)
                  const isPdf = isPdfMime(doc.mimeType, doc.originalFilename)
                  const previewUrl = doc.directPreviewUrl || doc.signedPreviewUrl
                  const downloadUrl = doc.directDownloadUrl || doc.signedDownloadUrl
                  const previewFailed = Boolean(failedPreviewKeys[doc.docKey])
                  const viewerUrl = `/admin/academic-verification/viewer?docId=${encodeURIComponent(doc.vaultDocumentId)}&profileId=${encodeURIComponent(student._id)}&source=${encodeURIComponent(doc.docSource || 'vault')}&filename=${encodeURIComponent(doc.originalFilename)}&mimeType=${encodeURIComponent(doc.mimeType)}&title=${encodeURIComponent(doc.label)}&version=${encodeURIComponent(String(doc.version))}`
                  return (
                    <div key={doc.docKey} className="rounded-xl border overflow-hidden flex flex-col justify-between" style={{ borderColor: 'var(--border)' }}>
                      <div
                        className="h-32 bg-black/5 dark:bg-white/5 flex items-center justify-center overflow-hidden cursor-pointer relative"
                        onClick={() =>
                          openLightbox({
                            title: doc.label,
                            filename: doc.originalFilename,
                            mimeType: doc.mimeType,
                            previewUrl,
                            downloadUrl,
                            newTabUrl: viewerUrl,
                            uploadedAt: doc.uploadedAt,
                          })
                        }
                      >
                        {previewFailed ? (
                          <div className="text-center p-3 space-y-1">
                            <AlertTriangle size={20} className="mx-auto text-amber-500" />
                            <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              Preview unavailable — use Download or Open in New Tab
                            </p>
                          </div>
                        ) : isImg ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={previewUrl}
                            alt={doc.originalFilename}
                            className="w-full h-full object-cover"
                            onError={() =>
                              setFailedPreviewKeys((prev) => ({ ...prev, [doc.docKey]: true }))
                            }
                          />
                        ) : isPdf ? (
                          <iframe
                            src={`${previewUrl}#toolbar=0&navpanes=0`}
                            title={doc.originalFilename}
                            className="w-full h-full pointer-events-none"
                          />
                        ) : (
                          <div className="text-center p-3 space-y-1">
                            <FileText size={22} className="mx-auto opacity-60" />
                            <p className="text-[11px] opacity-75">{doc.mimeType}</p>
                          </div>
                        )}
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold capitalize bg-black/75 text-white">
                          {doc.reviewStatus.replace(/_/g, ' ')}
                        </span>
                      </div>

                      <div className="p-2.5 space-y-2 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="font-bold truncate">{doc.label} · v{doc.version}</p>
                            <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                              {doc.originalFilename} · {new Date(doc.uploadedAt).toLocaleDateString()}
                            </p>
                          </div>
                        </div>

                        <div className="flex flex-wrap gap-1">
                          <a
                            href={viewerUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium"
                            style={{ borderColor: 'var(--border)' }}
                            title="Open document in a new tab"
                          >
                            <ExternalLink size={11} /> New Tab
                          </a>
                          <button
                            type="button"
                            onClick={() =>
                              openLightbox({
                                title: doc.label,
                                filename: doc.originalFilename,
                                mimeType: doc.mimeType,
                                previewUrl,
                                downloadUrl,
                                newTabUrl: viewerUrl,
                                uploadedAt: doc.uploadedAt,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px]"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            <Eye size={11} /> Preview
                          </button>
                          <a
                            href={downloadUrl}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px]"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            <Download size={11} /> Download
                          </a>
                          <button
                            type="button"
                            onClick={() => void reviewDocument(doc, 'verified')}
                            className="px-2 py-1 rounded bg-emerald-600 text-white text-[11px] font-semibold"
                          >
                            Approve
                          </button>
                          <button
                            type="button"
                            onClick={() => void reviewDocument(doc, 'correction_required')}
                            className="px-2 py-1 rounded bg-amber-500 text-white text-[11px] font-semibold"
                          >
                            Flag
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setCorrectionDocKey(doc.docKey)
                              setCorrectionText(`Please upload a clearer or updated ${doc.label}.`)
                              setBanner(`Selected "${doc.label}" in Verification Actions.`)
                            }}
                            className="px-2 py-1 rounded border border-amber-500/40 text-amber-600 dark:text-amber-400 text-[11px] font-semibold"
                          >
                            Replace
                          </button>
                          <button
                            type="button"
                            disabled={saving || docActionSubmitting}
                            onClick={() => openDocActionModal('revoke', doc)}
                            className="px-2 py-1 rounded border border-amber-500/40 text-amber-600 dark:text-amber-400 text-[11px] font-semibold disabled:opacity-50"
                          >
                            Revoke
                          </button>
                          <button
                            type="button"
                            disabled={saving || docActionSubmitting}
                            onClick={() => openDocActionModal('delete', doc)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-rose-500/40 text-rose-600 dark:text-rose-400 text-[11px] font-semibold disabled:opacity-50"
                          >
                            <Trash2 size={11} /> Delete
                          </button>
                        </div>

                        {doc.versionHistory.length > 0 && (
                          <details className="pt-1 border-t text-[11px]" style={{ borderColor: 'var(--border)' }}>
                            <summary className="cursor-pointer font-semibold" style={{ color: 'var(--text-muted)' }}>
                              Prior Versions ({doc.versionHistory.length})
                            </summary>
                            <ul className="mt-1 space-y-1">
                              {doc.versionHistory.map((hv) => (
                                <li key={hv.vaultDocumentId} className="flex items-center justify-between gap-2">
                                  <span className="truncate">
                                    v{hv.version}: {hv.originalFilename}
                                    {hv.submissionVersions.length > 0 ? ` (Sub v${hv.submissionVersions.join(', v')})` : ''}
                                  </span>
                                  <div className="flex gap-1.5 shrink-0">
                                    <a
                                      href={`/admin/academic-verification/viewer?docId=${encodeURIComponent(hv.vaultDocumentId)}&profileId=${encodeURIComponent(student._id)}&source=${encodeURIComponent(hv.docSource || doc.docSource || 'vault')}&filename=${encodeURIComponent(hv.originalFilename)}&mimeType=${encodeURIComponent(hv.mimeType)}&title=${encodeURIComponent(doc.label)}&version=${encodeURIComponent(String(hv.version))}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="underline"
                                    >
                                      Open
                                    </a>
                                    <a href={hv.directDownloadUrl || hv.signedDownloadUrl} className="underline">
                                      Download
                                    </a>
                                  </div>
                                </li>
                              ))}
                            </ul>
                          </details>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </AdminCard>

          {/* 5. Compact Submission History */}
          <AdminCard>
            <h2 className="text-sm font-bold mb-2.5 flex items-center gap-2">
              <History size={14} /> Submission History ({submissions.length})
            </h2>
            {submissions.length === 0 ? (
              <p className="text-xs py-2" style={{ color: 'var(--text-muted)' }}>
                No submission records found.
              </p>
            ) : (
              <div className="space-y-2 text-xs">
                {submissions.map((sub, idx) => (
                  <details
                    key={sub._id}
                    open={idx === 0}
                    className="rounded-xl border px-3 py-2"
                    style={{ borderColor: 'var(--border)' }}
                  >
                    <summary className="cursor-pointer flex flex-wrap items-center justify-between gap-2 list-none">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold">#{sub.submissionVersion} · {sub.submissionId}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${STATUS_STYLE[sub.currentStatus] ?? ''}`}>
                          {sub.currentStatus.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {new Date(sub.submittedAt).toLocaleString()}
                      </span>
                    </summary>

                    <div className="mt-2 pt-2 border-t space-y-2" style={{ borderColor: 'var(--border)' }}>
                      {(sub.adminRemarks || sub.correctionsRequired || sub.reviewedAt) && (
                        <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                          {sub.reviewedAt ? `Reviewed ${new Date(sub.reviewedAt).toLocaleString()}` : ''}
                          {sub.reviewedByAdminName ? ` by ${sub.reviewedByAdminName}` : ''}
                          {sub.adminRemarks ? ` · Remarks: ${sub.adminRemarks}` : ''}
                          {sub.correctionsRequired ? ` · Corrections: ${sub.correctionsRequired}` : ''}
                        </p>
                      )}
                      {sub.documents.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {sub.documents.map((d) => (
                            <button
                              key={`${sub._id}-${d.vaultDocumentId}`}
                              type="button"
                              onClick={() =>
                                openLightbox({
                                  title: `${sub.submissionId} · ${d.label}`,
                                  filename: d.originalFilename,
                                  mimeType: d.mimeType,
                                  previewUrl: d.signedPreviewUrl,
                                  downloadUrl: d.signedDownloadUrl,
                                  uploadedAt: d.uploadedAt,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px]"
                              style={{ borderColor: 'var(--border)' }}
                            >
                              <Eye size={11} /> {d.label} (v{d.version})
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </details>
                ))}
              </div>
            )}
          </AdminCard>
        </div>

        {/* 4. Verification Actions */}
        <div className="lg:col-span-4 space-y-4">
          <AdminCard>
            <h2 className="text-sm font-bold mb-2.5 flex items-center gap-2">
              <ShieldCheck size={14} /> Verification Actions
            </h2>
            <div className="space-y-2.5 text-xs">
              <div className="space-y-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(student.verificationChecklist?.profileInfoReviewed)}
                    onChange={(e) => void updateChecklist({ profileInfoReviewed: e.target.checked })}
                  />
                  <span>Student identity &amp; profile reviewed</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(student.verificationChecklist?.academicDetailsReviewed)}
                    onChange={(e) => void updateChecklist({ academicDetailsReviewed: e.target.checked })}
                  />
                  <span>Academic details &amp; documents reviewed</span>
                </label>
              </div>

              {data?.approvalChecklist && data.approvalChecklist.checklistSummary.length > 0 && (
                <div
                  className="rounded-xl p-2.5 border space-y-1.5"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                >
                  <p className="text-[11px] font-bold">Mandatory Document Checklist</p>
                  {data.approvalChecklist.checklistSummary.map((item, idx) => (
                    <div key={`${item.canonicalType}-${idx}`} className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="truncate">
                        {item.label}
                        {item.submissionVersion ? ` (v${item.submissionVersion})` : ''}
                      </span>
                      <span
                        className={`shrink-0 font-semibold ${
                          item.reviewStatus === 'verified'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : item.uploaded
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {item.reviewStatus === 'verified'
                          ? 'Verified'
                          : item.blockingReason || (item.uploaded ? 'Awaiting review' : 'Missing')}
                      </span>
                    </div>
                  ))}
                  {!data.approvalChecklist.canApprove && data.approvalChecklist.blockingItems.length > 0 && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300 pt-1 border-t" style={{ borderColor: 'var(--border)' }}>
                      Pending before approval: {data.approvalChecklist.blockingItems.join(', ')}
                    </p>
                  )}
                </div>
              )}

              <div>
                <label className="block font-semibold mb-1">Admin Remarks / Decision Reason</label>
                <textarea
                  rows={2}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Remarks for verification, rejection, or re-verification…"
                  className="w-full rounded-xl p-2 border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                />
              </div>

              <div>
                <label htmlFor="correction-doc-select" className="block font-semibold mb-1">
                  Correction Document &amp; Instructions
                </label>
                <select
                  id="correction-doc-select"
                  value={correctionDocKey}
                  disabled={documents.length === 0}
                  onChange={(e) => setCorrectionDocKey(e.target.value)}
                  className="w-full rounded-lg px-2 py-1.5 border mb-1.5 disabled:opacity-60"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                >
                  {documents.length === 0 ? (
                    <option value="">No uploaded documents available</option>
                  ) : (
                    documents.map((d) => (
                      <option key={`${d.docKey}:${d.vaultDocumentId}`} value={d.docKey}>
                        {d.label} — {d.originalFilename} (v{d.version})
                      </option>
                    ))
                  )}
                </select>
                {(() => {
                  const selectedDoc = documents.find((d) => d.docKey === correctionDocKey)
                  if (!selectedDoc) return null
                  return (
                    <p className="text-[11px] mb-1.5 truncate" style={{ color: 'var(--text-muted)' }}>
                      File: <strong>{selectedDoc.originalFilename}</strong> · v{selectedDoc.version} · ID:{' '}
                      <span className="font-mono">{selectedDoc.vaultDocumentId}</span>
                    </p>
                  )
                })()}
                <textarea
                  rows={2}
                  value={correctionText}
                  onChange={(e) => setCorrectionText(e.target.value)}
                  placeholder="Explain which document needs correction and why…"
                  className="w-full rounded-xl p-2 border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                />
              </div>

              <div className="grid grid-cols-1 gap-1.5 pt-1">
                {student.verificationStatus === 'verified' ? (
                  <>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => requestConfirmedAction('request_reverification')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-amber-500 text-white disabled:opacity-50"
                    >
                      <AlertTriangle size={13} /> Request Re-verification
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => requestConfirmedAction('revoke')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-rose-600 text-white disabled:opacity-50"
                    >
                      <XCircle size={13} /> Revoke Verification
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void submitAction('mark_under_review')}
                      className="w-full px-3 py-1.5 rounded-xl text-xs font-semibold border disabled:opacity-50"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      Mark Under Review
                    </button>
                    <button
                      type="button"
                      disabled={saving || documents.length === 0 || !correctionDocKey}
                      onClick={() => requestConfirmedAction('request_changes')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-500 text-white disabled:opacity-50"
                    >
                      <AlertTriangle size={13} /> Request Corrections
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => requestConfirmedAction('approve')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-emerald-600 text-white disabled:opacity-50"
                    >
                      <CheckCircle2 size={13} /> Verify Submission
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => requestConfirmedAction('reject')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-rose-600 text-white disabled:opacity-50"
                    >
                      <XCircle size={13} /> Reject Submission
                    </button>
                  </>
                )}

                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setSendInviteOpen(true)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white disabled:opacity-50"
                >
                  <Mail size={12} /> Request Re-verification
                </button>
                <button
                  type="button"
                  disabled={saving || requestingReupload}
                  onClick={() => {
                    setReuploadMode('full')
                    setReuploadSelectedKeys(documents.map((d) => d.docKey))
                    setReuploadReason('')
                    setReuploadFormError(null)
                    setReuploadModalOpen(true)
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border border-rose-500/40 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 disabled:opacity-50"
                >
                  <RefreshCw size={12} /> Request Full Document Re-upload
                </button>
              </div>
            </div>
          </AdminCard>

          {/* Academic Profile Access */}
          <AdminCard>
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h2 className="text-sm font-bold flex items-center gap-2">
                {student.profileLocked !== false ? <Lock size={14} /> : <Unlock size={14} />} Academic Profile Access
              </h2>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                  student.profileLocked !== false
                    ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                    : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                }`}
              >
                {student.profileLocked !== false ? 'Locked' : 'Unlocked'}
              </span>
            </div>
            <div className="space-y-1 text-[11px] mb-3" style={{ color: 'var(--text-muted)' }}>
              <p>
                Admin:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  {(student.profileLocked !== false
                    ? student.profileLockedByAdminName
                    : student.profileUnlockedByAdminName) || 'System'}
                </strong>
              </p>
              <p>
                Updated:{' '}
                <strong style={{ color: 'var(--text-primary)' }}>
                  {(() => {
                    const ts =
                      student.profileLocked !== false ? student.profileLockedAt : student.profileUnlockedAt
                    return ts ? new Date(ts).toLocaleString() : '—'
                  })()}
                </strong>
              </p>
              {student.profileLockReason && (
                <p>
                  Reason: <strong style={{ color: 'var(--text-primary)' }}>{student.profileLockReason}</strong>
                </p>
              )}
            </div>
            <div className="grid grid-cols-1 gap-1.5 text-xs">
              {student.profileLocked !== false ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true)
                    try {
                      const res = await fetch('/api/admin/academic-verification', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          profileId: student._id,
                          action: 'unlock_profile',
                          reason: reason.trim() || 'Unlocked by administrator for profile update',
                        }),
                      })
                      if (!res.ok) throw new Error(await parseApiError(res, 'Failed to update profile lock status'))
                      showToast('Academic profile unlocked.', 'success')
                      await load()
                    } catch (err) {
                      showToast(extractErrorMessage(err), 'error')
                    } finally {
                      setSaving(false)
                    }
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
                >
                  <Unlock size={12} /> Unlock Profile
                </button>
              ) : (
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true)
                    try {
                      const res = await fetch('/api/admin/academic-verification', {
                        method: 'PATCH',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          profileId: student._id,
                          action: 'lock_profile',
                          reason: reason.trim() || 'Locked by administrator',
                        }),
                      })
                      if (!res.ok) throw new Error(await parseApiError(res, 'Failed to update profile lock status'))
                      showToast('Academic profile locked.', 'success')
                      await load()
                    } catch (err) {
                      showToast(extractErrorMessage(err), 'error')
                    } finally {
                      setSaving(false)
                    }
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50"
                >
                  <Lock size={12} /> Lock Profile
                </button>
              )}
              <button
                type="button"
                disabled={saving || requestingReupload || documents.length === 0}
                onClick={() => {
                  setReuploadMode('selected')
                  setReuploadSelectedKeys(documents[0] ? [documents[0].docKey] : [])
                  setReuploadReason('')
                  setReuploadFormError(null)
                  setReuploadModalOpen(true)
                }}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold border hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
                style={{ borderColor: 'var(--border)' }}
              >
                <RefreshCw size={12} /> Request Specific Document Re-upload
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => setSendInviteOpen(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold border hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-50"
                style={{ borderColor: 'var(--border)' }}
              >
                <Mail size={12} /> Request Academic Details Update
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => setSendInviteOpen(true)}
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white disabled:opacity-50"
              >
                <Mail size={12} /> Request Full Re-verification
              </button>
            </div>
          </AdminCard>

          {/* Time-Limited Verification Invitations */}
          <AdminCard>
            <div className="flex items-center justify-between gap-2 mb-2.5">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Mail size={14} /> Verification Invitations ({invitations.length})
              </h2>
              <button
                type="button"
                onClick={() => setSendInviteOpen(true)}
                className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 hover:underline"
              >
                + Send New
              </button>
            </div>
            {invitations.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                No invitations sent yet.
              </p>
            ) : (
              <div className="space-y-2 text-xs">
                {invitations.map((inv) => {
                  const displayStatus =
                    inv.status === 'revoked'
                      ? 'Revoked'
                      : inv.status === 'expired'
                        ? 'Expired'
                        : inv.submissionCompletedAt || inv.status === 'submitted_pending_review' || inv.status === 'verified' || inv.status === 'rejected'
                          ? 'Submitted'
                          : inv.linkOpenedAt || inv.status === 'link_opened' || inv.status === 'in_progress'
                            ? 'Opened'
                            : 'Sent'
                  const isTerminal = ['Submitted', 'Expired', 'Revoked'].includes(displayStatus)
                  return (
                    <div key={inv._id} className="rounded-xl border p-2.5 space-y-1.5" style={{ borderColor: 'var(--border)' }}>
                      <div className="flex items-center justify-between gap-2">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-black/5 dark:bg-white/10">
                          {displayStatus}
                        </span>
                        <span className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          {inv.expiresAt ? `Expires ${new Date(inv.expiresAt).toLocaleString()}` : new Date(inv.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                        Docs: {inv.requiredDocuments.join(', ') || 'None'}
                      </p>
                      <div className="flex items-center gap-2 pt-0.5">
                        {displayStatus !== 'Submitted' && (
                          <button
                            type="button"
                            disabled={inviteBusyId === inv._id}
                            onClick={() => void handleInvitationAction(inv._id, 'regenerate')}
                            className="text-[11px] font-semibold text-sky-600 dark:text-sky-400 underline disabled:opacity-50"
                          >
                            Resend
                          </button>
                        )}
                        {!isTerminal && (
                          <button
                            type="button"
                            disabled={inviteBusyId === inv._id}
                            onClick={() => void handleInvitationAction(inv._id, 'revoke')}
                            className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 underline disabled:opacity-50"
                          >
                            Revoke
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </AdminCard>
        </div>
      </div>

      {/* 6. Collapsible Verification Timeline */}
      <AdminCard>
        <details>
          <summary className="cursor-pointer text-sm font-bold flex items-center justify-between gap-2 list-none">
            <span className="flex items-center gap-2">
              <Clock size={14} /> Verification Timeline ({dedupedTimeline.length})
            </span>
            <span className="text-[11px] font-normal" style={{ color: 'var(--text-muted)' }}>
              Click to expand
            </span>
          </summary>
          <div className="mt-3 pt-3 border-t space-y-1.5 text-xs" style={{ borderColor: 'var(--border)' }}>
            {dedupedTimeline.length === 0 ? (
              <p style={{ color: 'var(--text-muted)' }}>No timeline events recorded yet.</p>
            ) : (
              dedupedTimeline.map((t, i) => (
                <div key={i} className="flex flex-wrap items-baseline justify-between gap-2 py-1 border-b last:border-b-0" style={{ borderColor: 'var(--border)' }}>
                  <div>
                    <span className="font-semibold">{t.label}</span>
                    {t.actor && <span className="ml-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>· {t.actor}</span>}
                    {t.detail && <p className="text-[11px] text-amber-600 dark:text-amber-400">{t.detail}</p>}
                  </div>
                  <span className="text-[11px] shrink-0" style={{ color: 'var(--text-muted)' }}>
                    {new Date(t.at).toLocaleString()}
                  </span>
                </div>
              ))
            )}
          </div>
        </details>
      </AdminCard>

      {/* 7. Collapsible Email & Reply History */}
      <AdminCard>
        <details open={(data.emailDeliveries?.length ?? 0) > 0 || messages.length > 0}>
          <summary className="cursor-pointer text-sm font-bold flex items-center justify-between gap-2 list-none">
            <span className="flex items-center gap-2">
              <Mail size={14} /> Email &amp; Reply History ({messages.length} messages · {data.emailDeliveries?.length ?? 0} deliveries)
            </span>
            <span className="text-[11px] font-normal" style={{ color: 'var(--text-muted)' }}>
              Click to toggle
            </span>
          </summary>

          <div className="mt-3 pt-3 border-t grid grid-cols-1 lg:grid-cols-12 gap-4 text-xs" style={{ borderColor: 'var(--border)' }}>
            <div className="lg:col-span-7 space-y-2">
              <p className="font-semibold text-[11px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Messages &amp; Student Replies
              </p>
              {messages.length === 0 ? (
                <p style={{ color: 'var(--text-muted)' }}>No email messages recorded.</p>
              ) : (
                <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                  {messages.map((m) => (
                    <div key={m._id} className="rounded-lg p-2.5 border space-y-1" style={{ borderColor: 'var(--border)' }}>
                      <div className="flex justify-between text-[11px]">
                        <strong>{m.senderName} ({m.senderRole})</strong>
                        <span style={{ color: 'var(--text-muted)' }}>{new Date(m.createdAt).toLocaleString()}</span>
                      </div>
                      <p className="font-semibold">{m.subject}</p>
                      <p className="text-[11px] whitespace-pre-wrap" style={{ color: 'var(--text-muted)' }}>{m.bodyText}</p>
                      {m.attachments.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {m.attachments.map((att) => (
                            <button
                              key={att.vaultDocumentId}
                              type="button"
                              onClick={() =>
                                openLightbox({
                                  title: att.originalFilename,
                                  filename: att.originalFilename,
                                  mimeType: att.mimeType,
                                  previewUrl: att.signedPreviewUrl,
                                  downloadUrl: att.signedDownloadUrl,
                                  uploadedAt: m.createdAt,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[10px]"
                              style={{ borderColor: 'var(--border)' }}
                            >
                              <Paperclip size={10} /> {att.originalFilename}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}

              {(data.emailDeliveries?.length ?? 0) > 0 && (
                <div className="pt-2 space-y-1.5">
                  <p className="font-semibold text-[11px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                    Email Delivery Status
                  </p>
                  {(data.emailDeliveries ?? []).map((ed) => (
                    <div key={ed._id} className="rounded-lg px-2.5 py-2 border flex flex-wrap items-center justify-between gap-2" style={{ borderColor: 'var(--border)' }}>
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{ed.emailSubject}</p>
                        <p className="text-[10.5px]" style={{ color: 'var(--text-muted)' }}>
                          To: {ed.recipientEmailMasked || student.email || 'Student'} · Attempts: {ed.attemptCount}/{ed.maxAttempts}
                          {ed.sentAt ? ` · ${new Date(ed.sentAt).toLocaleString()}` : ''}
                        </p>
                        {ed.lastError && <p className="text-[10.5px] text-rose-500">{ed.lastError}</p>}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-black/5 dark:bg-white/10">
                          {ed.status}
                        </span>
                        {(ed.status === 'failed' || ed.status === 'retrying') && (
                          <button
                            type="button"
                            disabled={resendingDeliveryId === ed._id}
                            onClick={() => void resendEmailDelivery(ed._id)}
                            className="underline font-semibold text-indigo-600 disabled:opacity-50"
                          >
                            {resendingDeliveryId === ed._id ? 'Resending...' : 'Resend'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="lg:col-span-5 space-y-2">
              <p className="font-semibold text-[11px] uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>
                Send Email to {student.email || 'Student'}
              </p>
              <input
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                placeholder="Email subject"
                className="w-full rounded-lg px-2.5 py-1.5 border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
              <textarea
                rows={4}
                value={emailBody}
                onChange={(e) => setEmailBody(e.target.value)}
                placeholder="Write a clear message to the student…"
                className="w-full rounded-lg px-2.5 py-1.5 border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
              <button
                type="button"
                disabled={sendingEmail || !emailBody.trim()}
                onClick={() => void sendMessage()}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-sky-600 text-white font-semibold disabled:opacity-50"
              >
                <Send size={12} /> {sendingEmail ? 'Sending...' : 'Send Email'}
              </button>
            </div>
          </div>
        </details>
      </AdminCard>

      {/* Upgraded Lightbox Document Preview Modal */}
      {lightbox && (() => {
        const docIdx = documents.findIndex((d) => d.originalFilename === lightbox.filename && (d.directPreviewUrl === lightbox.previewUrl || d.signedPreviewUrl === lightbox.previewUrl))
        const prevDoc = docIdx > 0 ? documents[docIdx - 1] : null
        const nextDoc = docIdx >= 0 && docIdx < documents.length - 1 ? documents[docIdx + 1] : null
        const isImg = isImageMime(lightbox.mimeType, lightbox.filename)
        const isPdf = isPdfMime(lightbox.mimeType, lightbox.filename)

        return (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4" onClick={() => setLightbox(null)}>
            <div
              className="w-full max-w-5xl rounded-2xl p-5 border border-[#E5E7EB] shadow-2xl space-y-3 bg-[#FFFFFF] text-[#111827]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-[#111827] truncate">{lightbox.title}</h3>
                  <p className="text-[11px] text-[#6B7280] truncate">
                    {lightbox.filename} · {lightbox.mimeType} · Uploaded {new Date(lightbox.uploadedAt).toLocaleString()}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {isImg && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setLbFit(false)
                          setLbZoom((z) => Math.max(0.25, Math.round((z - 0.25) * 100) / 100))
                        }}
                        className="p-1.5 rounded-lg border"
                        style={{ borderColor: 'var(--border)' }}
                        title="Zoom Out"
                      >
                        <ZoomOut size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLbFit(false)
                          setLbZoom((z) => Math.min(3, Math.round((z + 0.25) * 100) / 100))
                        }}
                        className="p-1.5 rounded-lg border"
                        style={{ borderColor: 'var(--border)' }}
                        title="Zoom In"
                      >
                        <ZoomIn size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLbFit(true)
                          setLbZoom(1)
                        }}
                        className="px-2 py-1 rounded-lg border text-[11px]"
                        style={{ borderColor: 'var(--border)' }}
                        title="Fit to screen"
                      >
                        <Maximize2 size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => setLbRotation((r) => (r + 90) % 360)}
                        className="p-1.5 rounded-lg border"
                        style={{ borderColor: 'var(--border)' }}
                        title="Rotate 90°"
                      >
                        <RotateCw size={13} />
                      </button>
                    </>
                  )}
                  {prevDoc && (
                    <button
                      type="button"
                      onClick={() =>
                        openLightbox({
                          title: prevDoc.label,
                          filename: prevDoc.originalFilename,
                          mimeType: prevDoc.mimeType,
                          previewUrl: prevDoc.directPreviewUrl || prevDoc.signedPreviewUrl,
                          downloadUrl: prevDoc.directDownloadUrl || prevDoc.signedDownloadUrl,
                          uploadedAt: prevDoc.uploadedAt,
                        })
                      }
                      className="p-1.5 rounded-lg border"
                      style={{ borderColor: 'var(--border)' }}
                      title="Previous document"
                    >
                      <ChevronLeft size={14} />
                    </button>
                  )}
                  {nextDoc && (
                    <button
                      type="button"
                      onClick={() =>
                        openLightbox({
                          title: nextDoc.label,
                          filename: nextDoc.originalFilename,
                          mimeType: nextDoc.mimeType,
                          previewUrl: nextDoc.directPreviewUrl || nextDoc.signedPreviewUrl,
                          downloadUrl: nextDoc.directDownloadUrl || nextDoc.signedDownloadUrl,
                          uploadedAt: nextDoc.uploadedAt,
                        })
                      }
                      className="p-1.5 rounded-lg border"
                      style={{ borderColor: 'var(--border)' }}
                      title="Next document"
                    >
                      <ChevronRight size={14} />
                    </button>
                  )}
                  <button type="button" onClick={() => setLightbox(null)} className="p-1.5 rounded-lg border" style={{ borderColor: 'var(--border)' }}>
                    <X size={14} />
                  </button>
                </div>
              </div>

              {lbError ? (
                <div className="p-8 text-center rounded-xl bg-rose-500/10 text-rose-500 text-xs">
                  {lbError}
                </div>
              ) : isImg ? (
                <div className="flex justify-center items-center bg-[#F8FAFC] border border-[#E5E7EB] rounded-xl p-3 overflow-auto max-h-[72vh]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={lightbox.previewUrl}
                    alt={lightbox.filename}
                    onError={() => setLbError('Failed to load image preview. Try downloading the original file.')}
                    style={{
                      transform: `rotate(${lbRotation}deg) scale(${lbFit ? 1 : lbZoom})`,
                      transition: 'transform 150ms ease',
                    }}
                    className={lbFit ? 'max-h-[68vh] w-auto object-contain rounded bg-[#FFFFFF]' : 'rounded bg-[#FFFFFF]'}
                  />
                </div>
              ) : isPdf ? (
                <iframe src={lightbox.previewUrl} title={lightbox.filename} className="w-full h-[72vh] rounded-xl border border-[#E5E7EB] bg-[#FFFFFF]" />
              ) : (
                <div className="p-8 text-center rounded-xl bg-[#F8FAFC] border border-[#E5E7EB] text-xs text-[#6B7280]">
                  Preview not supported for {lightbox.mimeType}. Download to view.
                </div>
              )}

              <div className="flex flex-wrap justify-between items-center gap-2 text-xs">
                <div>
                  {lightbox.newTabUrl && (
                    <a
                      href={lightbox.newTabUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] hover:bg-[#EFF6FF] hover:text-[#2563EB] hover:border-[#BFDBFE] font-semibold"
                    >
                      <ExternalLink size={12} className="text-[#2563EB]" /> Open in New Tab
                    </a>
                  )}
                </div>
                <div className="flex gap-2">
                  <a
                    href={lightbox.downloadUrl}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
                  >
                    <Download size={12} /> Download Original
                  </a>
                  <button
                    type="button"
                    onClick={() => setLightbox(null)}
                    className="px-3 py-1.5 rounded-xl border border-[#E5E7EB] bg-[#FFFFFF] text-[#111827] hover:bg-[#F8FAFC] font-semibold"
                  >
                    Close
                  </button>
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* Request Full Document Re-upload Confirmation Modal (Portal + Solid Light/Dark Surface) */}
      {reuploadModalOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-slate-950/65 p-0 sm:p-4"
            onClick={() => {
              if (!requestingReupload) setReuploadModalOpen(false)
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="reupload-modal-title"
              className="w-full max-w-lg max-h-[90dvh] flex flex-col overflow-hidden rounded-t-2xl sm:rounded-2xl bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-700 shrink-0">
                <h3 id="reupload-modal-title" className="text-sm font-bold text-slate-900 dark:text-slate-100">
                  Request Full Document Re-upload
                </h3>
                <button
                  type="button"
                  disabled={requestingReupload}
                  aria-label="Close modal"
                  onClick={() => setReuploadModalOpen(false)}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                >
                  <X size={14} />
                </button>
              </div>

              {/* Scrollable Body */}
              <div className="overflow-y-auto p-5 space-y-4">
                {/* Student Information */}
                <div className="rounded-xl p-3.5 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 text-xs space-y-1">
                  <p className="font-semibold text-slate-900 dark:text-slate-100 break-words">
                    {student.fullName}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300 break-all">
                    {student.email || 'No email on file'}
                  </p>
                  <p className="text-slate-600 dark:text-slate-300">
                    Existing active documents: <strong>{documents.length}</strong>
                  </p>
                </div>

                {/* Document Selection */}
                <div className="space-y-2 text-xs">
                  <label className="block font-semibold text-slate-900 dark:text-slate-100">
                    Documents to Re-upload
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setReuploadMode('full')
                        setReuploadSelectedKeys(documents.map((d) => d.docKey))
                        setReuploadFormError(null)
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                        reuploadMode === 'full'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      All Documents ({documents.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setReuploadMode('selected')
                        setReuploadFormError(null)
                      }}
                      className={`px-3 py-1.5 rounded-lg border text-xs font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${
                        reuploadMode === 'selected'
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-600'
                      }`}
                    >
                      Select Specific Documents
                    </button>
                  </div>

                  {documents.length > 0 && (
                    <div className="max-h-40 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 p-2.5 space-y-2">
                      {documents.map((d) => {
                        const checked = reuploadMode === 'full' || reuploadSelectedKeys.includes(d.docKey)
                        return (
                          <label
                            key={d.docKey}
                            className="flex items-start gap-2.5 text-xs cursor-pointer text-slate-800 dark:text-slate-200"
                          >
                            <input
                              type="checkbox"
                              disabled={reuploadMode === 'full'}
                              checked={checked}
                              onChange={(e) => {
                                setReuploadFormError(null)
                                if (e.target.checked) {
                                  setReuploadSelectedKeys((prev) => Array.from(new Set([...prev, d.docKey])))
                                } else {
                                  setReuploadSelectedKeys((prev) => prev.filter((k) => k !== d.docKey))
                                }
                              }}
                              className="mt-0.5 h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                            />
                            <div className="min-w-0 flex-1">
                              <span className="font-semibold">{d.label}</span>
                              <span className="block text-[11px] text-slate-500 dark:text-slate-400 truncate">
                                {d.originalFilename} · {d.mimeType}
                              </span>
                            </div>
                          </label>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Admin Reason */}
                <div className="text-xs space-y-1.5">
                  <label htmlFor="reupload-reason-input" className="block font-semibold text-slate-900 dark:text-slate-100">
                    Reason for Requesting Re-upload *
                  </label>
                  <textarea
                    id="reupload-reason-input"
                    rows={3}
                    value={reuploadReason}
                    onChange={(e) => {
                      setReuploadReason(e.target.value)
                      if (reuploadFormError) setReuploadFormError(null)
                    }}
                    placeholder="Explain why the student must upload fresh documents..."
                    className="w-full rounded-xl p-2.5 border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  {reuploadFormError && (
                    <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{reuploadFormError}</p>
                  )}
                </div>

                {/* Confirmation Notice */}
                <div className="rounded-xl p-3 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                  Confirming will change verification status to <strong>Changes Requested</strong>, remove the requested documents from the active submission (preserving all previous versions &amp; audit history), and notify the student via email and in-app notification.
                </div>
              </div>

              {/* Sticky Footer */}
              <div className="flex flex-wrap justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 shrink-0 text-xs">
                <button
                  type="button"
                  disabled={requestingReupload}
                  onClick={() => setReuploadModalOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={requestingReupload}
                  onClick={() => void submitReuploadRequest()}
                  className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 disabled:opacity-50"
                >
                  {requestingReupload ? 'Sending Request...' : 'Confirm & Request Re-upload'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Document Revoke / Permanent Delete Confirmation Modal */}
      {docActionModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="doc-action-modal-title"
            className="fixed inset-0 z-[1000] bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !docActionSubmitting) {
                setDocActionModal(null)
              }
            }}
          >
            <div
              className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden flex flex-col max-h-[calc(100vh-2rem)]"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shrink-0">
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle
                    size={18}
                    className={
                      docActionModal.mode === 'delete'
                        ? 'text-rose-600 dark:text-rose-400 shrink-0'
                        : 'text-amber-600 dark:text-amber-400 shrink-0'
                    }
                  />
                  <h3 id="doc-action-modal-title" className="text-base font-bold truncate">
                    {docActionModal.mode === 'delete' ? 'Permanently Delete Document' : 'Revoke Document'}
                  </h3>
                </div>
                <button
                  type="button"
                  aria-label="Close modal"
                  disabled={docActionSubmitting}
                  onClick={() => setDocActionModal(null)}
                  className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <X size={16} />
                </button>
              </div>

              <div className="p-5 space-y-4 overflow-y-auto flex-1 text-xs">
                <div className="rounded-xl p-3 bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 space-y-1">
                  <p>
                    <strong>Student:</strong> {data?.student.fullName || 'Student'} ({data?.student.email || '—'})
                  </p>
                  <p className="truncate">
                    <strong>Filename:</strong> {docActionModal.doc.originalFilename || docActionModal.doc.label}
                  </p>
                  <p>
                    <strong>Document Type:</strong> {docActionModal.doc.label} ({docActionModal.doc.docType}) ·{' '}
                    <strong>Version:</strong> v{docActionModal.doc.version}
                  </p>
                </div>

                {docActionModal.mode === 'revoke' ? (
                  <div className="rounded-xl p-3 bg-amber-50 dark:bg-amber-950/60 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 leading-relaxed">
                    <strong>Reversible Action:</strong> Revoking removes this file from the student&apos;s active
                    verification submission and marks it invalid, while preserving the file, previous versions, and
                    audit history. The student will be notified to upload a replacement.
                  </div>
                ) : (
                  <div className="rounded-xl p-3 bg-rose-50 dark:bg-rose-950/60 border border-rose-200 dark:border-rose-800 text-rose-900 dark:text-rose-200 leading-relaxed">
                    <strong>Permanent Action:</strong> This will permanently delete the stored file from encrypted
                    storage and mark the document record deleted. Historical submission timelines and audit logs are
                    preserved. If storage deletion fails, the database record remains recoverable so you can retry.
                  </div>
                )}

                <div className="space-y-1.5">
                  <label
                    htmlFor="doc-action-reason-input"
                    className="block font-semibold text-slate-900 dark:text-slate-100"
                  >
                    Reason *
                  </label>
                  <textarea
                    id="doc-action-reason-input"
                    rows={3}
                    value={docActionReason}
                    onChange={(e) => {
                      setDocActionReason(e.target.value)
                      if (docActionError) setDocActionError(null)
                    }}
                    placeholder={
                      docActionModal.mode === 'delete'
                        ? 'Enter why this document must be permanently deleted...'
                        : 'Enter why this document is being revoked...'
                    }
                    className="w-full rounded-xl p-2.5 border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {docActionModal.mode === 'delete' && data?.student.verificationStatus === 'verified' && (
                  <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/50 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={docActionAllowVerified}
                      onChange={(e) => setDocActionAllowVerified(e.target.checked)}
                      className="mt-0.5 rounded accent-rose-600"
                    />
                    <span className="text-[11px] text-amber-900 dark:text-amber-200">
                      <strong>Retention Override:</strong> This student is currently <strong>Verified</strong>. Check to
                      override verified-record retention protection and set verification status to Changes Requested.
                    </span>
                  </label>
                )}

                {docActionModal.mode === 'delete' && (
                  <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/70 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={docActionConfirmed}
                      onChange={(e) => {
                        setDocActionConfirmed(e.target.checked)
                        if (docActionError) setDocActionError(null)
                      }}
                      className="mt-0.5 rounded accent-rose-600"
                    />
                    <span className="text-[11px] font-medium">
                      I understand this permanently deletes the stored file and cannot be undone.
                    </span>
                  </label>
                )}

                {docActionError && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{docActionError}</p>
                )}
              </div>

              <div className="flex flex-wrap justify-end gap-2 px-5 py-3.5 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 shrink-0 text-xs">
                <button
                  type="button"
                  disabled={docActionSubmitting}
                  onClick={() => setDocActionModal(null)}
                  className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={docActionSubmitting}
                  onClick={() => void submitDocAction()}
                  className={`px-4 py-2 rounded-xl text-white font-semibold disabled:opacity-50 ${
                    docActionModal.mode === 'delete'
                      ? 'bg-rose-600 hover:bg-rose-700'
                      : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  {docActionSubmitting
                    ? 'Processing...'
                    : docActionModal.mode === 'delete'
                      ? 'Permanently Delete'
                      : 'Confirm Revoke'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {/* Verification Action Confirmation Modal */}
      {confirmActionModal &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-action-modal-title"
            className="fixed inset-0 z-[1000] bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4"
            onKeyDown={(e) => {
              if (e.key === 'Escape' && !saving) setConfirmActionModal(null)
            }}
          >
            <div className="w-full max-w-md rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden text-xs">
              <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-700">
                <h3 id="confirm-action-modal-title" className="text-sm font-bold">
                  {confirmActionModal === 'approve'
                    ? 'Confirm Verification Approval'
                    : confirmActionModal === 'reject'
                      ? 'Confirm Rejection'
                      : confirmActionModal === 'revoke'
                        ? 'Confirm Revocation'
                        : confirmActionModal === 'request_reverification'
                          ? 'Confirm Re-verification Request'
                          : 'Confirm Correction Request'}
                </h3>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmActionModal(null)}
                  className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
                >
                  <X size={15} />
                </button>
              </div>
              <div className="p-5 space-y-3">
                <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                  {confirmActionModal === 'approve'
                    ? `Verify ${student.fullName}'s academic profile and notify them via email?`
                    : confirmActionModal === 'reject'
                      ? `Reject ${student.fullName}'s submission? The reason below will be sent to the student.`
                      : confirmActionModal === 'revoke'
                        ? `Revoke ${student.fullName}'s verified status? This will notify the student immediately.`
                        : confirmActionModal === 'request_reverification'
                          ? `Place ${student.fullName} under re-verification?`
                          : `Send correction instructions to ${student.fullName} and update status to Changes Requested?`}
                </p>
                {confirmActionModal !== 'approve' && (
                  <div className="rounded-xl p-2.5 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
                    <strong>{confirmActionModal === 'request_changes' ? 'Correction Instructions:' : 'Reason:'}</strong>{' '}
                    {(confirmActionModal === 'request_changes' ? correctionText : reason).trim() || (
                      <span className="text-rose-500">Not provided yet — enter in the Verification Actions panel.</span>
                    )}
                  </div>
                )}
                {confirmActionError && (
                  <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{confirmActionError}</p>
                )}
              </div>
              <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => setConfirmActionModal(null)}
                  className="px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void executeConfirmedAction()}
                  className={`px-4 py-1.5 rounded-xl text-white font-semibold disabled:opacity-50 ${
                    confirmActionModal === 'approve'
                      ? 'bg-emerald-600 hover:bg-emerald-700'
                      : confirmActionModal === 'reject' || confirmActionModal === 'revoke'
                        ? 'bg-rose-600 hover:bg-rose-700'
                        : 'bg-amber-600 hover:bg-amber-700'
                  }`}
                >
                  {saving ? 'Saving...' : 'Confirm'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
      <SendVerificationRequestModal
        isOpen={sendInviteOpen}
        onClose={() => setSendInviteOpen(false)}
        mode="reverify"
        fixedStudent={{
          _id: student._id,
          lifeFlowId: student.lifeFlowId,
          fullName: student.fullName,
          email: student.email,
        }}
        onSuccess={(msg) => {
          setBanner(msg)
          showToast(msg, 'success')
          void load()
        }}
      />
    </div>
  )
}
