'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  AlertTriangle,
  Camera,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  History,
  Mail,
  Paperclip,
  RefreshCw,
  Send,
  ShieldCheck,
  User as UserIcon,
  X,
  XCircle,
} from 'lucide-react'
import { AdminCard, LoadingSpinner } from './AdminCard'

interface ReviewDocVersion {
  vaultDocumentId: string
  originalFilename: string
  mimeType: string
  uploadedAt: string
  version: number
  submissionVersions: number[]
  signedPreviewUrl: string
  signedDownloadUrl: string
}

interface ReviewDocItem {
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
  reviewedByAdminName: string | null
  reviewedAt: string | null
  signedPreviewUrl: string
  signedDownloadUrl: string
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
    profilePhotoSignedUrl: string | null
  }
  documents: ReviewDocItem[]
  submissions: ReviewSubmissionItem[]
  timeline: ReviewTimelineItem[]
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

function isImageMime(mime: string): boolean {
  return mime.startsWith('image/')
}

function isPdfMime(mime: string): boolean {
  return mime === 'application/pdf'
}

export function AcademicVerificationReviewClient({ reviewId }: { reviewId: string }) {
  const [data, setData] = useState<ReviewPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [banner, setBanner] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const [reason, setReason] = useState('')
  const [correctionDocKey, setCorrectionDocKey] = useState('resume')
  const [correctionText, setCorrectionText] = useState('')
  const [internalNotes, setInternalNotes] = useState('')

  const [emailSubject, setEmailSubject] = useState('Academic Verification Update')
  const [emailBody, setEmailBody] = useState('')
  const [sendingEmail, setSendingEmail] = useState(false)

  const [lightbox, setLightbox] = useState<{
    title: string
    filename: string
    mimeType: string
    previewUrl: string
    downloadUrl: string
    uploadedAt: string
  } | null>(null)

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
      setReason(json.student.verificationReason || '')
      setInternalNotes(json.student.internalAdminNotes || '')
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

  const revokeDocument = async (doc: ReviewDocItem) => {
    if (!data) return
    const inputReason = window.prompt(
      `Enter the mandatory reason for revoking "${doc.label}". The student will be notified to upload a replacement:`,
    )
    if (!inputReason || inputReason.trim().length < 3) return
    const confirmed = window.confirm(
      `Confirm revoking "${doc.label}"? Previous versions will be preserved in audit history and the student's verification will require a replacement upload.`,
    )
    if (!confirmed) return
    setSaving(true)
    setBanner(null)
    try {
      const res = await fetch('/api/admin/academic-verification', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          profileId: data.student._id,
          action: 'revoke_document',
          confirmRevoke: true,
          docKey: doc.docKey,
          docType: doc.docType,
          label: doc.label,
          vaultDocumentId: doc.vaultDocumentId,
          reason: inputReason.trim(),
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setBanner(json?.error?.message || 'Failed to revoke document.')
      } else {
        setBanner(`Document "${doc.label}" revoked and student notified.`)
        await load()
      }
    } finally {
      setSaving(false)
    }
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
        payload.correctionsRequired = text
        payload.correctionItems = [
          {
            field: correctionDocKey,
            label: matchedDoc?.label ?? correctionDocKey,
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

  return (
    <div className="space-y-5 max-w-7xl mx-auto">
      {/* Top Navigation Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href="/admin/academic-verification"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
        >
          <ArrowLeft size={13} /> Back to Verification
        </Link>

        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border"
          style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
        >
          <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh Record
        </button>
      </div>

      {banner && (
        <div className="rounded-xl px-4 py-2.5 text-xs font-medium bg-sky-500/10 text-sky-700 dark:text-sky-300 border border-sky-500/20">
          {banner}
        </div>
      )}

      {/* A. Student Information Header */}
      <AdminCard>
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-16 h-16 rounded-2xl overflow-hidden border shrink-0 flex items-center justify-center bg-black/5 dark:bg-white/5" style={{ borderColor: 'var(--border)' }}>
              {student.profilePhotoSignedUrl ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img
                  src={student.profilePhotoSignedUrl}
                  alt={student.fullName}
                  className="w-full h-full object-cover cursor-pointer"
                  onClick={() =>
                    setLightbox({
                      title: 'Profile Photograph',
                      filename: `${student.fullName} Photo`,
                      mimeType: 'image/jpeg',
                      previewUrl: student.profilePhotoSignedUrl!,
                      downloadUrl: student.profilePhotoSignedUrl!,
                      uploadedAt: student.submittedAt || new Date().toISOString(),
                    })
                  }
                />
              ) : (
                <UserIcon size={26} className="opacity-50" />
              )}
            </div>

            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-lg font-bold">{student.fullName || 'Unnamed Student'}</h1>
                <span className="font-mono text-xs px-2 py-0.5 rounded bg-black/5 dark:bg-white/10 font-semibold">
                  {student.lifeFlowId}
                </span>
                <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold capitalize ${STATUS_STYLE[student.verificationStatus] ?? ''}`}>
                  {student.verificationStatus.replace(/_/g, ' ')}
                </span>
              </div>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {student.email || 'No email'} · Enrollment: <strong>{student.enrollmentNumber || '—'}</strong> · {student.universityName || '—'}
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {student.degree} · {student.department} · {student.currentSemester} ({student.academicYear})
                {student.cgpa !== null ? ` · CGPA: ${student.cgpa}` : ''}
              </p>
            </div>
          </div>

          <div className="text-xs space-y-1 md:text-right" style={{ color: 'var(--text-muted)' }}>
            <p>Latest Submission: <strong>{student.submittedAt ? new Date(student.submittedAt).toLocaleString() : '—'}</strong></p>
            <p>Submission Version: <strong>v{student.submissionVersion}</strong></p>
            {student.reviewedAt && (
              <p>
                Reviewed: <strong>{new Date(student.reviewedAt).toLocaleString()}</strong>
                {student.reviewedByAdminName ? ` by ${student.reviewedByAdminName}` : ''}
              </p>
            )}
          </div>
        </div>
      </AdminCard>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left 8 cols: Document Gallery, Version History, Submission History */}
        <div className="lg:col-span-8 space-y-5">
          {/* C. Uploaded Document Gallery + D. Version History */}
          <AdminCard>
            <h2 className="text-sm font-bold mb-3 flex items-center gap-2">
              <Camera size={15} /> Uploaded Documents &amp; Previews ({documents.length})
            </h2>
            {documents.length === 0 ? (
              <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
                {student.verificationStatus === 'verified'
                  ? 'No archived documents were attached to this legacy verified record.'
                  : 'No documents uploaded yet.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {documents.map((doc) => {
                  const isImg = isImageMime(doc.mimeType)
                  const isPdf = isPdfMime(doc.mimeType)
                  return (
                    <div key={doc.docKey} className="rounded-xl border overflow-hidden flex flex-col justify-between" style={{ borderColor: 'var(--border)' }}>
                      <div
                        className="h-44 bg-black/5 dark:bg-white/5 flex items-center justify-center overflow-hidden cursor-pointer relative"
                        onClick={() =>
                          setLightbox({
                            title: doc.label,
                            filename: doc.originalFilename,
                            mimeType: doc.mimeType,
                            previewUrl: doc.signedPreviewUrl,
                            downloadUrl: doc.signedDownloadUrl,
                            uploadedAt: doc.uploadedAt,
                          })
                        }
                      >
                        {isImg ? (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img src={doc.signedPreviewUrl} alt={doc.originalFilename} className="w-full h-full object-cover" />
                        ) : isPdf ? (
                          <iframe src={`${doc.signedPreviewUrl}#toolbar=0&navpanes=0`} title={doc.originalFilename} className="w-full h-full pointer-events-none" />
                        ) : (
                          <div className="text-center p-4 space-y-1">
                            <FileText size={26} className="mx-auto opacity-60" />
                            <p className="text-[11px] opacity-75">Preview unavailable for {doc.mimeType}</p>
                          </div>
                        )}
                        <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold capitalize bg-black/70 text-white">
                          {doc.reviewStatus.replace(/_/g, ' ')}
                        </span>
                      </div>

                      <div className="p-3 space-y-2 text-xs">
                        <div>
                          <p className="font-bold truncate">{doc.label} (v{doc.version})</p>
                          <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                            {doc.originalFilename} · {new Date(doc.uploadedAt).toLocaleDateString()}
                          </p>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            onClick={() =>
                              setLightbox({
                                title: doc.label,
                                filename: doc.originalFilename,
                                mimeType: doc.mimeType,
                                previewUrl: doc.signedPreviewUrl,
                                downloadUrl: doc.signedDownloadUrl,
                                uploadedAt: doc.uploadedAt,
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px]"
                            style={{ borderColor: 'var(--border)' }}
                          >
                            <Eye size={11} /> Preview
                          </button>
                          <a
                            href={doc.signedDownloadUrl}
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
                              setBanner(`Selected "${doc.label}" in Request Corrections panel on the right.`)
                            }}
                            className="px-2 py-1 rounded border border-amber-500/40 text-amber-600 dark:text-amber-400 text-[11px] font-semibold"
                          >
                            Request Replacement
                          </button>
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void revokeDocument(doc)}
                            className="px-2 py-1 rounded border border-rose-500/40 text-rose-600 dark:text-rose-400 text-[11px] font-semibold disabled:opacity-50"
                          >
                            Revoke Doc
                          </button>
                        </div>

                        {doc.versionHistory.length > 0 && (
                          <details className="pt-1.5 border-t text-[11px]" style={{ borderColor: 'var(--border)' }}>
                            <summary className="cursor-pointer font-semibold" style={{ color: 'var(--text-muted)' }}>
                              Document Version History ({doc.versionHistory.length} prior)
                            </summary>
                            <ul className="mt-1.5 space-y-1">
                              {doc.versionHistory.map((hv) => (
                                <li key={hv.vaultDocumentId} className="flex items-center justify-between gap-2">
                                  <span className="truncate">
                                    v{hv.version}: {hv.originalFilename}
                                    {hv.submissionVersions.length > 0 ? ` (Sub v${hv.submissionVersions.join(', v')})` : ''}
                                  </span>
                                  <div className="flex gap-1.5 shrink-0">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setLightbox({
                                          title: `${doc.label} (v${hv.version})`,
                                          filename: hv.originalFilename,
                                          mimeType: hv.mimeType,
                                          previewUrl: hv.signedPreviewUrl,
                                          downloadUrl: hv.signedDownloadUrl,
                                          uploadedAt: hv.uploadedAt,
                                        })
                                      }
                                      className="underline"
                                    >
                                      Preview
                                    </button>
                                    <a href={hv.signedDownloadUrl} className="underline">Download</a>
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

          {/* B. Complete Submission History */}
          <AdminCard>
            <h2 className="text-sm font-bold mb-3 flex items-center gap-2">
              <History size={15} /> Complete Submission History ({submissions.length})
            </h2>
            {submissions.length === 0 ? (
              <p className="text-xs py-4" style={{ color: 'var(--text-muted)' }}>No submission records found.</p>
            ) : (
              <div className="space-y-3 text-xs">
                {submissions.map((sub) => (
                  <div key={sub._id} className="rounded-xl border p-3.5 space-y-2" style={{ borderColor: 'var(--border)' }}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold">{sub.submissionId}</span>
                        <span className="px-2 py-0.5 rounded bg-black/5 dark:bg-white/10">Submission #{sub.submissionVersion}</span>
                        <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold capitalize ${STATUS_STYLE[sub.currentStatus] ?? ''}`}>
                          {sub.currentStatus.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <span style={{ color: 'var(--text-muted)' }}>
                        Submitted {new Date(sub.submittedAt).toLocaleString()}
                      </span>
                    </div>

                    {(sub.adminRemarks || sub.correctionsRequired || sub.reviewedAt) && (
                      <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                        {sub.reviewedAt ? `Reviewed ${new Date(sub.reviewedAt).toLocaleString()}` : ''}
                        {sub.reviewedByAdminName ? ` by ${sub.reviewedByAdminName}` : ''}
                        {sub.adminRemarks ? ` · Remarks: ${sub.adminRemarks}` : ''}
                        {sub.correctionsRequired ? ` · Corrections: ${sub.correctionsRequired}` : ''}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-1.5">
                      {sub.documents.map((d) => (
                        <button
                          key={`${sub._id}-${d.vaultDocumentId}`}
                          type="button"
                          onClick={() =>
                            setLightbox({
                              title: `${sub.submissionId} · ${d.label}`,
                              filename: d.originalFilename,
                              mimeType: d.mimeType,
                              previewUrl: d.signedPreviewUrl,
                              downloadUrl: d.signedDownloadUrl,
                              uploadedAt: d.uploadedAt,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px]"
                          style={{ borderColor: 'var(--border)' }}
                        >
                          <Eye size={11} /> {d.label} (v{d.version})
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </AdminCard>
        </div>

        {/* Right 4 cols: Review Actions, Verification Timeline, Email Thread */}
        <div className="lg:col-span-4 space-y-5">
          {/* Admin Review Actions */}
          <AdminCard>
            <h2 className="text-sm font-bold mb-3 flex items-center gap-2">
              <ShieldCheck size={15} /> Admin Review Actions
            </h2>
            <div className="space-y-3 text-xs">
              <div className="space-y-1.5">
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
                <label className="block font-semibold mb-1">Request Corrections (Document &amp; Explanation)</label>
                <select
                  value={correctionDocKey}
                  onChange={(e) => setCorrectionDocKey(e.target.value)}
                  className="w-full rounded-lg px-2 py-1.5 border mb-1.5"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                >
                  {documents.map((d) => (
                    <option key={d.docKey} value={d.docKey}>{d.label}</option>
                  ))}
                  {documents.length === 0 && <option value="resume">Resume / CV</option>}
                </select>
                <textarea
                  rows={2}
                  value={correctionText}
                  onChange={(e) => setCorrectionText(e.target.value)}
                  placeholder="Explain which document needs correction and why…"
                  className="w-full rounded-xl p-2 border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                />
              </div>

              <div className="flex flex-col gap-2 pt-1">
                {student.verificationStatus === 'verified' ? (
                  <>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void submitAction('request_reverification')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-amber-500 text-white disabled:opacity-50"
                    >
                      <AlertTriangle size={13} /> Request Re-verification
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void submitAction('revoke')}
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
                      className="w-full px-3 py-2 rounded-xl text-xs font-semibold border disabled:opacity-50"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      Mark Under Review
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void submitAction('request_changes')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-amber-500 text-white disabled:opacity-50"
                    >
                      <AlertTriangle size={13} /> Request Corrections
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void submitAction('approve')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-emerald-600 text-white disabled:opacity-50"
                    >
                      <CheckCircle2 size={13} /> Verify Submission
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void submitAction('reject')}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-rose-600 text-white disabled:opacity-50"
                    >
                      <XCircle size={13} /> Reject Submission
                    </button>
                  </>
                )}
              </div>
            </div>
          </AdminCard>

          {/* E. Verification Timeline */}
          <AdminCard>
            <h2 className="text-sm font-bold mb-3 flex items-center gap-2">
              <Clock size={15} /> Verification Timeline ({timeline.length})
            </h2>
            {timeline.length === 0 ? (
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No timeline events recorded yet.</p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto text-xs pr-1">
                {timeline.map((t, i) => (
                  <div key={i} className="rounded-lg p-2 border space-y-0.5" style={{ borderColor: 'var(--border)' }}>
                    <p className="font-semibold">{t.label}</p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {new Date(t.at).toLocaleString()} {t.actor ? `· ${t.actor}` : ''}
                    </p>
                    {t.detail && <p className="text-[11px] text-amber-600">{t.detail}</p>}
                  </div>
                ))}
              </div>
            )}
          </AdminCard>

          {/* Two-Way Email & Reply History */}
          <AdminCard>
            <h2 className="text-sm font-bold mb-3 flex items-center gap-2">
              <Mail size={15} /> Email &amp; Reply History ({messages.length})
            </h2>
            <div className="space-y-2 max-h-56 overflow-y-auto text-xs mb-3">
              {messages.length === 0 ? (
                <p style={{ color: 'var(--text-muted)' }}>No email messages recorded.</p>
              ) : (
                messages.map((m) => (
                  <div key={m._id} className="rounded-lg p-2 border space-y-1" style={{ borderColor: 'var(--border)' }}>
                    <div className="flex justify-between text-[10.5px]">
                      <strong>{m.senderName} ({m.senderRole})</strong>
                      <span style={{ color: 'var(--text-muted)' }}>{new Date(m.createdAt).toLocaleDateString()}</span>
                    </div>
                    <p className="font-medium">{m.subject}</p>
                    <p className="text-[11px] whitespace-pre-wrap" style={{ color: 'var(--text-muted)' }}>{m.bodyText}</p>
                    {m.attachments.length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {m.attachments.map((att) => (
                          <button
                            key={att.vaultDocumentId}
                            type="button"
                            onClick={() =>
                              setLightbox({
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
                ))
              )}
            </div>
            <div className="space-y-1.5 text-xs">
              <input
                value={emailSubject}
                onChange={(e) => setEmailSubject(e.target.value)}
                placeholder="Email subject"
                className="w-full rounded-lg px-2.5 py-1.5 border"
                style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
              />
              <div className="flex gap-1.5">
                <input
                  value={emailBody}
                  onChange={(e) => setEmailBody(e.target.value)}
                  placeholder="Write an email to student…"
                  className="flex-1 rounded-lg px-2.5 py-1.5 border"
                  style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}
                />
                <button
                  type="button"
                  disabled={sendingEmail || !emailBody.trim()}
                  onClick={() => void sendMessage()}
                  className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-sky-600 text-white font-semibold disabled:opacity-50"
                >
                  <Send size={11} /> Send
                </button>
              </div>
            </div>
          </AdminCard>
        </div>
      </div>

      {/* Lightbox Document Preview Modal */}
      {lightbox && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
          <div className="w-full max-w-4xl rounded-2xl p-5 border shadow-2xl space-y-3" style={{ background: 'var(--bg-surface)', borderColor: 'var(--border)' }}>
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">{lightbox.title}</h3>
                <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {lightbox.filename} · Uploaded {new Date(lightbox.uploadedAt).toLocaleString()}
                </p>
              </div>
              <button type="button" onClick={() => setLightbox(null)} className="p-1.5 rounded-lg border" style={{ borderColor: 'var(--border)' }}>
                <X size={14} />
              </button>
            </div>
            {isImageMime(lightbox.mimeType) ? (
              <div className="flex justify-center bg-black/5 rounded-xl p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={lightbox.previewUrl} alt={lightbox.filename} className="max-h-[70vh] w-auto object-contain rounded" />
              </div>
            ) : isPdfMime(lightbox.mimeType) ? (
              <iframe src={lightbox.previewUrl} title={lightbox.filename} className="w-full h-[70vh] rounded-xl border" style={{ borderColor: 'var(--border)' }} />
            ) : (
              <div className="p-8 text-center rounded-xl bg-black/5 text-xs">
                Preview not supported for {lightbox.mimeType}. Download to view.
              </div>
            )}
            <div className="flex justify-end gap-2 text-xs">
              <a href={lightbox.downloadUrl} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border font-semibold" style={{ borderColor: 'var(--border)' }}>
                <Download size={12} /> Download Original
              </a>
              <button type="button" onClick={() => setLightbox(null)} className="px-3 py-1.5 rounded-xl border font-semibold" style={{ borderColor: 'var(--border)' }}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
