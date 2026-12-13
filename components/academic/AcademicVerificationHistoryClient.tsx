'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileText,
  History,
  Image as ImageIcon,
  RefreshCw,
  ShieldCheck,
  AlertTriangle,
  Upload,
  XCircle,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { Modal } from '@/components/ui/Modal'

interface SignedDocVersion {
  vaultDocumentId: string
  originalFilename: string
  mimeType: string
  uploadedAt: string
  version: number
  signedPreviewUrl: string
  signedDownloadUrl: string
}

interface CurrentDocItem {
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
  reviewedAt: string | null
  signedPreviewUrl: string
  signedDownloadUrl: string
  versionHistory: SignedDocVersion[]
}

interface SubmissionDocItem {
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
}

interface SubmissionRecordItem {
  _id: string
  submissionId: string
  submissionVersion: number
  submittedAt: string
  statusAtSubmission: string
  currentStatus: string
  profileSnapshot: {
    fullName: string
    enrollmentNumber: string
    universityName: string
    collegeName?: string
    degree: string
    department: string
    academicYear: string
    currentSemester: string
    expectedGraduationYear: number
  }
  adminRemarks: string | null
  correctionsRequired: string | null
  correctionItems: Array<{
    field: string
    label: string
    reason: string
    instruction: string
  }>
  reviewedAt: string | null
  reviewedByAdminName: string | null
  reviewTimeline: Array<{
    status: string
    previousStatus?: string
    actorRole: 'student' | 'admin'
    actorName?: string
    remarks?: string
    at: string
  }>
  documents: SubmissionDocItem[]
}

interface HistoryPayload {
  overview: {
    overallStatus: string
    totalSubmissions: number
    pendingSubmissions: number
    verifiedDocuments: number
    correctionRequiredDocuments: number
    lastSubmissionDate: string | null
    latestReviewDate: string | null
    adminRemarks: string | null
    correctionsRequired: string | null
    correctionItems: Array<{
      field: string
      label: string
      reason: string
      instruction: string
    }>
  }
  currentDocuments: CurrentDocItem[]
  submissions: SubmissionRecordItem[]
}

const STATUS_BADGE: Record<string, { label: string; cls: string }> = {
  not_submitted:     { label: 'Not Submitted', cls: 'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300' },
  pending:           { label: 'Submitted', cls: 'bg-amber-500/15 text-amber-700 dark:text-amber-300' },
  under_review:      { label: 'Under Review', cls: 'bg-sky-500/15 text-sky-700 dark:text-sky-300' },
  changes_requested: { label: 'Changes Required', cls: 'bg-orange-500/15 text-orange-700 dark:text-orange-300' },
  resubmitted:       { label: 'Resubmitted', cls: 'bg-purple-500/15 text-purple-700 dark:text-purple-300' },
  verified:          { label: 'Verified', cls: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' },
  rejected:          { label: 'Rejected', cls: 'bg-rose-500/15 text-rose-700 dark:text-rose-300' },
}

const DOC_STATUS_CLS: Record<string, string> = {
  not_reviewed:        'bg-zinc-500/15 text-zinc-600 dark:text-zinc-300',
  verified:            'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  correction_required: 'bg-orange-500/15 text-orange-700 dark:text-orange-300',
  invalid:             'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  unreadable:          'bg-rose-500/15 text-rose-700 dark:text-rose-300',
  missing:             'bg-rose-500/15 text-rose-700 dark:text-rose-300',
}

function isImageMime(mime: string): boolean {
  return mime.startsWith('image/')
}

function isPdfMime(mime: string): boolean {
  return mime === 'application/pdf'
}

export function AcademicVerificationHistoryClient() {
  const [data, setData] = useState<HistoryPayload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [previewDoc, setPreviewDoc] = useState<{
    title: string
    mimeType: string
    previewUrl: string
    downloadUrl: string
    filename: string
    uploadedAt: string
  } | null>(null)
  const [selectedSubmission, setSelectedSubmission] = useState<SubmissionRecordItem | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/academic/verification/history', { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok) throw new Error(json.error || 'Failed to load verification history')
      setData(json)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load verification history')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  if (loading && !data) {
    return (
      <div className="glass rounded-2xl p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
        Loading Academic Verification History…
      </div>
    )
  }

  if (error || !data) {
    return (
      <div className="glass rounded-2xl p-6 text-sm text-rose-600">
        {error || 'Unable to load verification history.'}
      </div>
    )
  }

  const { overview, currentDocuments, submissions } = data
  const badge = STATUS_BADGE[overview.overallStatus] ?? STATUS_BADGE.not_submitted

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs mb-1" style={{ color: 'var(--text-muted)' }}>
            <Link href="/app/academic?tab=profile" className="inline-flex items-center gap-1 hover:underline">
              <ArrowLeft size={12} /> Back to Academic Profile
            </Link>
          </div>
          <h1 className="text-xl font-bold tracking-tight flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <ShieldCheck size={20} /> Academic Verification &amp; Document History
          </h1>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Review all submitted documents, image previews, version history, and admin decisions
          </p>
        </div>

        <div className="flex items-center gap-2">
          <GlassButton size="sm" variant="secondary" onClick={() => void load()}>
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} /> Refresh
          </GlassButton>
          <Link href="/app/academic?tab=profile">
            <GlassButton size="sm" variant="primary">
              Manage / Resubmit Docs
            </GlassButton>
          </Link>
        </div>
      </div>

      {/* Overall Status & Metrics */}
      <div className="glass rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-bold">Overall Verification Status:</span>
            <span className={`px-3 py-1 rounded-full text-xs font-bold ${badge.cls}`}>{badge.label}</span>
          </div>
          <div className="text-xs flex flex-wrap gap-4" style={{ color: 'var(--text-muted)' }}>
            <span>
              Last Submission: <strong>{overview.lastSubmissionDate ? new Date(overview.lastSubmissionDate).toLocaleString() : '—'}</strong>
            </span>
            <span>
              Latest Review: <strong>{overview.latestReviewDate ? new Date(overview.latestReviewDate).toLocaleString() : '—'}</strong>
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl p-3 bg-black/[0.03] dark:bg-white/[0.04]">
            <p style={{ color: 'var(--text-muted)' }}>Total Submissions</p>
            <p className="text-lg font-bold mt-0.5">{overview.totalSubmissions}</p>
          </div>
          <div className="rounded-xl p-3 bg-black/[0.03] dark:bg-white/[0.04]">
            <p style={{ color: 'var(--text-muted)' }}>Pending Submissions</p>
            <p className="text-lg font-bold mt-0.5">{overview.pendingSubmissions}</p>
          </div>
          <div className="rounded-xl p-3 bg-emerald-500/10">
            <p className="text-emerald-700 dark:text-emerald-300">Verified Documents</p>
            <p className="text-lg font-bold text-emerald-700 dark:text-emerald-300 mt-0.5">{overview.verifiedDocuments}</p>
          </div>
          <div className="rounded-xl p-3 bg-orange-500/10">
            <p className="text-orange-700 dark:text-orange-300">Needs Correction</p>
            <p className="text-lg font-bold text-orange-700 dark:text-orange-300 mt-0.5">{overview.correctionRequiredDocuments}</p>
          </div>
        </div>

        {(overview.adminRemarks || overview.correctionsRequired || overview.correctionItems.length > 0) && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs space-y-1.5">
            <p className="font-bold flex items-center gap-1.5 text-amber-800 dark:text-amber-200">
              <AlertTriangle size={14} /> Administrator Feedback
            </p>
            {overview.adminRemarks && <p>{overview.adminRemarks}</p>}
            {overview.correctionsRequired && <p>Requested corrections: {overview.correctionsRequired}</p>}
            {overview.correctionItems.length > 0 && (
              <ul className="list-disc pl-5 space-y-0.5">
                {overview.correctionItems.map((item, idx) => (
                  <li key={idx}>
                    <strong>{item.label}:</strong> {item.reason} ({item.instruction})
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Document & Image Gallery */}
      <div className="glass rounded-2xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold flex items-center gap-2">
            <ImageIcon size={16} /> Current Uploaded Documents &amp; Image Previews ({currentDocuments.length})
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Click any image or PDF to open a full-size preview or download the original file
          </p>
        </div>

        {currentDocuments.length === 0 ? (
          <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
            No documents uploaded yet. Visit your Academic Profile to upload your photograph, CV, and certificates.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {currentDocuments.map((doc) => {
              const isImg = isImageMime(doc.mimeType)
              const isPdf = isPdfMime(doc.mimeType)
              const docCls = DOC_STATUS_CLS[doc.reviewStatus] ?? DOC_STATUS_CLS.not_reviewed

              return (
                <div
                  key={doc.docKey}
                  className="rounded-xl border border-black/[0.08] dark:border-white/[0.1] overflow-hidden flex flex-col justify-between bg-background/60"
                >
                  {/* Visual Preview Area */}
                  <div
                    className="h-44 bg-black/[0.04] dark:bg-white/[0.04] flex items-center justify-center overflow-hidden cursor-pointer relative"
                    onClick={() =>
                      setPreviewDoc({
                        title: doc.label,
                        mimeType: doc.mimeType,
                        previewUrl: doc.signedPreviewUrl,
                        downloadUrl: doc.signedDownloadUrl,
                        filename: doc.originalFilename,
                        uploadedAt: doc.uploadedAt,
                      })
                    }
                  >
                    {isImg ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={doc.signedPreviewUrl}
                        alt={doc.originalFilename}
                        className="w-full h-full object-cover"
                      />
                    ) : isPdf ? (
                      <iframe
                        src={`${doc.signedPreviewUrl}#toolbar=0&navpanes=0`}
                        title={doc.originalFilename}
                        className="w-full h-full pointer-events-none"
                      />
                    ) : (
                      <div className="flex flex-col items-center gap-1.5 p-4 text-center">
                        <FileText size={28} className="opacity-60" />
                        <span className="text-[11px] font-medium opacity-75">
                          Inline preview unavailable for {doc.mimeType || 'this file type'}
                        </span>
                      </div>
                    )}
                    <span className={`absolute top-2 right-2 px-2 py-0.5 rounded-full text-[10px] font-bold capitalize ${docCls}`}>
                      {doc.reviewStatus.replace(/_/g, ' ')}
                    </span>
                  </div>

                  {/* Metadata & Actions */}
                  <div className="p-3 space-y-2 text-xs">
                    <div>
                      <p className="font-bold truncate">{doc.label} (v{doc.version})</p>
                      <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {doc.originalFilename} · {new Date(doc.uploadedAt).toLocaleDateString()}
                      </p>
                      {doc.reviewReason && (
                        <p className="text-[11px] text-amber-600 mt-0.5">{doc.reviewReason}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            title: doc.label,
                            mimeType: doc.mimeType,
                            previewUrl: doc.signedPreviewUrl,
                            downloadUrl: doc.signedDownloadUrl,
                            filename: doc.originalFilename,
                            uploadedAt: doc.uploadedAt,
                          })
                        }
                        className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <Eye size={12} /> Preview
                      </button>
                      <a
                        href={doc.signedDownloadUrl}
                        className="inline-flex items-center justify-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        <Download size={12} /> Download
                      </a>
                    </div>
                    {['correction_required', 'invalid', 'unreadable', 'missing'].includes(doc.reviewStatus) && (
                      <Link
                        href="/app/academic"
                        className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500 text-white text-[11px] font-semibold"
                      >
                        <Upload size={12} /> Upload Replacement
                      </Link>
                    )}

                    {doc.versionHistory.length > 0 && (
                      <details className="pt-1 border-t border-black/[0.06] dark:border-white/[0.08]">
                        <summary className="cursor-pointer text-[11px] font-semibold" style={{ color: 'var(--text-muted)' }}>
                          Previous Versions ({doc.versionHistory.length})
                        </summary>
                        <ul className="mt-1.5 space-y-1">
                          {doc.versionHistory.map((hv) => (
                            <li key={hv.vaultDocumentId} className="flex items-center justify-between gap-2 text-[11px]">
                              <span className="truncate">
                                v{hv.version}: {hv.originalFilename}
                              </span>
                              <div className="flex gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setPreviewDoc({
                                      title: `${doc.label} (v${hv.version})`,
                                      mimeType: hv.mimeType,
                                      previewUrl: hv.signedPreviewUrl,
                                      downloadUrl: hv.signedDownloadUrl,
                                      filename: hv.originalFilename,
                                      uploadedAt: hv.uploadedAt,
                                    })
                                  }
                                  className="underline"
                                >
                                  View
                                </button>
                                <a href={hv.signedDownloadUrl} className="underline">
                                  Save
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
      </div>

      {/* Complete Submission History */}
      <div className="glass rounded-2xl p-5 space-y-4">
        <div>
          <h2 className="text-sm font-bold flex items-center gap-2">
            <History size={16} /> Submission History ({submissions.length})
          </h2>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            Click any submission to inspect its full snapshot, uploaded files, and review timeline
          </p>
        </div>

        {submissions.length === 0 ? (
          <p className="text-xs py-6 text-center" style={{ color: 'var(--text-muted)' }}>
            You have not submitted your academic profile for verification yet.
          </p>
        ) : (
          <div className="space-y-3">
            {submissions.map((sub) => {
              const subBadge = STATUS_BADGE[sub.currentStatus] ?? STATUS_BADGE.pending
              return (
                <div
                  key={sub._id}
                  onClick={() => setSelectedSubmission(sub)}
                  className="rounded-xl border border-black/[0.08] dark:border-white/[0.1] p-4 hover:bg-black/[0.02] dark:hover:bg-white/[0.03] cursor-pointer transition space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold">{sub.submissionId}</span>
                      <span className="text-[11px] px-2 py-0.5 rounded bg-black/5 dark:bg-white/10">
                        v{sub.submissionVersion}
                      </span>
                      <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${subBadge.cls}`}>
                        {subBadge.label}
                      </span>
                    </div>
                    <span className="text-[11px] flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
                      <Clock size={11} /> Submitted {new Date(sub.submittedAt).toLocaleString()}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                    <span>
                      {sub.documents.length} document(s): {sub.documents.map((d) => d.label).join(', ')}
                    </span>
                    {sub.reviewedAt && (
                      <span>Reviewed {new Date(sub.reviewedAt).toLocaleDateString()}</span>
                    )}
                  </div>

                  {(sub.adminRemarks || sub.correctionsRequired) && (
                    <p className="text-[11px] text-amber-700 dark:text-amber-300">
                      Remarks: {sub.adminRemarks || sub.correctionsRequired}
                    </p>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Document / Image Lightbox Preview Modal */}
      {previewDoc && (
        <Modal
          isOpen={Boolean(previewDoc)}
          onClose={() => setPreviewDoc(null)}
          title={previewDoc.title}
          size="xl"
        >
          <div className="space-y-3 text-xs">
            <p style={{ color: 'var(--text-muted)' }}>
              {previewDoc.filename} · Uploaded {new Date(previewDoc.uploadedAt).toLocaleString()}
            </p>
            {isImageMime(previewDoc.mimeType) ? (
              <div className="flex justify-center bg-black/5 rounded-xl p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewDoc.previewUrl}
                  alt={previewDoc.filename}
                  className="max-h-[70vh] w-auto object-contain rounded-lg"
                />
              </div>
            ) : isPdfMime(previewDoc.mimeType) ? (
              <iframe
                src={previewDoc.previewUrl}
                title={previewDoc.filename}
                className="w-full h-[70vh] rounded-xl border border-black/10"
              />
            ) : (
              <div className="p-8 text-center rounded-xl bg-black/5 space-y-2">
                <FileText size={32} className="mx-auto opacity-60" />
                <p>Browser preview is not supported for {previewDoc.mimeType}. Download the file to view it.</p>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <a
                href={previewDoc.downloadUrl}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border font-semibold"
              >
                <Download size={12} /> Download Original
              </a>
              <GlassButton size="sm" variant="secondary" onClick={() => setPreviewDoc(null)}>
                Close
              </GlassButton>
            </div>
          </div>
        </Modal>
      )}

      {/* Submission Details Modal */}
      {selectedSubmission && (
        <Modal
          isOpen={Boolean(selectedSubmission)}
          onClose={() => setSelectedSubmission(null)}
          title={`Submission ${selectedSubmission.submissionId} (v${selectedSubmission.submissionVersion})`}
          size="xl"
        >
          <div className="space-y-4 text-xs max-h-[75vh] overflow-y-auto pr-1">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl p-3 bg-black/[0.03] dark:bg-white/[0.04]">
              <div>
                <p className="font-bold">Student Snapshot</p>
                <p>{selectedSubmission.profileSnapshot.fullName} · {selectedSubmission.profileSnapshot.enrollmentNumber}</p>
                <p style={{ color: 'var(--text-muted)' }}>
                  {selectedSubmission.profileSnapshot.universityName} · {selectedSubmission.profileSnapshot.degree} ({selectedSubmission.profileSnapshot.department})
                </p>
              </div>
              <div>
                <p className="font-bold">Status &amp; Timestamps</p>
                <p>Submitted: {new Date(selectedSubmission.submittedAt).toLocaleString()}</p>
                <p>
                  Status at submission: <strong>{STATUS_BADGE[selectedSubmission.statusAtSubmission]?.label ?? selectedSubmission.statusAtSubmission}</strong>
                  {' → '}Current: <strong>{STATUS_BADGE[selectedSubmission.currentStatus]?.label ?? selectedSubmission.currentStatus}</strong>
                </p>
                {selectedSubmission.reviewedAt && (
                  <p>Reviewed: {new Date(selectedSubmission.reviewedAt).toLocaleString()} {selectedSubmission.reviewedByAdminName ? `by ${selectedSubmission.reviewedByAdminName}` : ''}</p>
                )}
              </div>
            </div>

            {(selectedSubmission.adminRemarks || selectedSubmission.correctionsRequired) && (
              <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-1">
                <p className="font-bold">Admin Feedback</p>
                {selectedSubmission.adminRemarks && <p>{selectedSubmission.adminRemarks}</p>}
                {selectedSubmission.correctionsRequired && <p>{selectedSubmission.correctionsRequired}</p>}
              </div>
            )}

            <div className="space-y-2">
              <p className="font-bold">Submitted Documents ({selectedSubmission.documents.length})</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {selectedSubmission.documents.map((d) => (
                  <div key={`${d.docKey}-${d.vaultDocumentId}`} className="rounded-xl border border-black/[0.08] dark:border-white/[0.1] p-2.5 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold truncate">{d.label} (v{d.version})</p>
                        <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                          {d.originalFilename} · {new Date(d.uploadedAt).toLocaleDateString()}
                        </p>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold capitalize shrink-0 ${DOC_STATUS_CLS[d.reviewStatus] ?? DOC_STATUS_CLS.not_reviewed}`}>
                        {d.reviewStatus.replace(/_/g, ' ')}
                      </span>
                    </div>
                    {isImageMime(d.mimeType) && (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={d.signedPreviewUrl}
                        alt={d.originalFilename}
                        className="w-full h-28 object-cover rounded-lg cursor-pointer"
                        onClick={() =>
                          setPreviewDoc({
                            title: d.label,
                            mimeType: d.mimeType,
                            previewUrl: d.signedPreviewUrl,
                            downloadUrl: d.signedDownloadUrl,
                            filename: d.originalFilename,
                            uploadedAt: d.uploadedAt,
                          })
                        }
                      />
                    )}
                    {d.reviewReason && <p className="text-[11px] text-amber-600">{d.reviewReason}</p>}
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewDoc({
                            title: d.label,
                            mimeType: d.mimeType,
                            previewUrl: d.signedPreviewUrl,
                            downloadUrl: d.signedDownloadUrl,
                            filename: d.originalFilename,
                            uploadedAt: d.uploadedAt,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px]"
                      >
                        <Eye size={11} /> Preview
                      </button>
                      <a href={d.signedDownloadUrl} className="inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px]">
                        <Download size={11} /> Download
                      </a>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {selectedSubmission.reviewTimeline.length > 0 && (
              <div className="space-y-1.5">
                <p className="font-bold">Review Timeline</p>
                <div className="space-y-1">
                  {selectedSubmission.reviewTimeline.map((t, idx) => (
                    <div key={idx} className="rounded-lg px-2.5 py-1.5 bg-black/[0.03] dark:bg-white/[0.04] flex justify-between gap-2">
                      <span>
                        <strong className="capitalize">{t.status.replace(/_/g, ' ')}</strong>
                        {t.actorName ? ` by ${t.actorName}` : ` (${t.actorRole})`}
                        {t.remarks ? ` — ${t.remarks}` : ''}
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>{new Date(t.at).toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </Modal>
      )}
    </div>
  )
}
