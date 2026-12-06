'use client'

import { useCallback, useEffect, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileText,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'

interface BatchDoc {
  documentId: string
  filename: string
  mimeType: string
  sizeBytes: number
  status: 'uploaded' | 'processing' | 'classified' | 'failed' | 'removed'
  errorMessage?: string
  classifications: string[]
  classificationConfidence: number
  pageCount: number
  ocrEngine?: string
  ocrConfidenceAvg?: number | null
  ocrRegionsCount?: number
  warnings?: string[]
  providerUsed?: string
  modelUsed?: string
  extractedText?: string
  usedVisionFallback?: boolean
  duplicateOfBatchId?: string
}

interface ExtractedField {
  fieldId: string
  documentId: string
  sourceFilename: string
  pageNumber?: number | null
  sourceText?: string
  targetModule: string
  recordGroupKey: string
  fieldName: string
  originalValue: unknown
  editedValue?: unknown
  confidence: number
  validationStatus: 'valid' | 'requires_review' | 'invalid' | 'conflict'
  validationMessage?: string
  approvalStatus: 'pending' | 'approved' | 'edited' | 'rejected'
}

interface ImportBatch {
  _id: string
  status: 'in_review' | 'partially_approved' | 'approved' | 'failed'
  documents: BatchDoc[]
  fields: ExtractedField[]
  conflicts: Array<{ id: string; message: string; fieldIds: string[]; resolved: boolean }>
  commitSummary?: { createdCounts: Record<string, number>; skippedCounts: Record<string, number> }
}

const CATEGORY_OPTIONS = [
  'student_id_card',
  'admission_document',
  'academic_timetable',
  'subject_registration',
  'attendance_report',
  'assignment_sheet',
  'project_brief',
  'exam_schedule',
  'syllabus_document',
  'grade_card',
  'semester_result',
  'transcript',
  'certificate',
  'resume',
  'placement_document',
  'study_notes',
  'unknown',
]

export function DocumentIntelligencePanel({
  activeSemesterId,
  onCommitted,
}: {
  activeSemesterId: string
  onCommitted: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [open, setOpen] = useState(false)
  const [batches, setBatches] = useState<ImportBatch[]>([])
  const [activeBatch, setActiveBatch] = useState<ImportBatch | null>(null)
  const [providerInfo, setProviderInfo] = useState<{ configured: boolean; message: string } | null>(null)
  const [uploading, setUploading] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [confirmOverwrite, setConfirmOverwrite] = useState(false)
  const [editingValues, setEditingValues] = useState<Record<string, string>>({})
  const [inputMode, setInputMode] = useState<'upload' | 'text'>('upload')
  const [manualTitle, setManualTitle] = useState('')
  const [manualText, setManualText] = useState('')
  const [expandedTextDocId, setExpandedTextDocId] = useState<string | null>(null)
  const [editedDocTexts, setEditedDocTexts] = useState<Record<string, string>>({})
  const [reanalyzingDocId, setReanalyzingDocId] = useState<string | null>(null)

  const loadBatches = useCallback(async () => {
    try {
      const res = await fetch('/api/academic/document-intelligence')
      if (!res.ok) return
      const d = await res.json()
      setBatches(d.batches ?? [])
      setProviderInfo(d.provider ?? null)
      if (!activeBatch && d.batches?.[0]) {
        setActiveBatch(d.batches[0])
      }
    } catch {
      // ignore offline
    }
  }, [activeBatch])

  useEffect(() => {
    if (open) void loadBatches()
  }, [open, loadBatches])

  async function handleBatchUpload(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return
    setUploading(true)
    try {
      const fd = new FormData()
      if (activeSemesterId) fd.append('semesterId', activeSemesterId)
      Array.from(fileList).forEach((f) => fd.append('files', f))
      const res = await fetch('/api/academic/document-intelligence', { method: 'POST', body: fd })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Upload failed')
      setActiveBatch(d.batch)
      setBatches((prev) => [d.batch, ...prev])
      if (d.rejectedFiles?.length > 0) {
        toastError(`${d.rejectedFiles.length} file(s) skipped: ${d.rejectedFiles[0].reason}`)
      } else {
        success(`Processed ${d.batch.documents.length} document(s) — review before saving`)
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Batch upload failed')
    } finally {
      setUploading(false)
    }
  }

  async function patchBatch(payload: Record<string, unknown>) {
    if (!activeBatch) return
    try {
      const res = await fetch(`/api/academic/document-intelligence/${activeBatch._id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Update failed')
      setActiveBatch(d.batch)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to update')
    }
  }

  async function handleManualTextSubmit() {
    if (manualText.trim().length < 15) {
      toastError('Please enter at least 15 characters of academic text.')
      return
    }
    setUploading(true)
    try {
      const res = await fetch('/api/academic/document-intelligence', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawText: manualText,
          title: manualTitle.trim() || undefined,
          semesterId: activeSemesterId || undefined,
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Text analysis failed')
      setActiveBatch(d.batch)
      setBatches((prev) => [d.batch, ...prev])
      setManualText('')
      setManualTitle('')
      success('Text analyzed with Nemotron — review extracted fields below')
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Text analysis failed')
    } finally {
      setUploading(false)
    }
  }

  async function handleReanalyzeDocText(docId: string, fallbackText: string) {
    const textToAnalyze = (editedDocTexts[docId] ?? fallbackText).trim()
    if (textToAnalyze.length < 10) {
      toastError('Edited text must be at least 10 characters.')
      return
    }
    setReanalyzingDocId(docId)
    try {
      await patchBatch({
        action: 'reanalyze_text',
        documentId: docId,
        editedText: textToAnalyze,
      })
      success('Re-analyzed edited text with Nemotron')
    } finally {
      setReanalyzingDocId(null)
    }
  }

  async function commitBatch(moduleFilter?: string) {
    if (!activeBatch) return
    setCommitting(true)
    try {
      const idempotencyKey = `commit_${activeBatch._id}_${moduleFilter || 'all'}_${Date.now()}`
      const res = await fetch(`/api/academic/document-intelligence/${activeBatch._id}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idempotencyKey, moduleFilter, confirmOverwrite }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Approval commit failed')
      setActiveBatch(d.batch)
      success('Approved academic records saved safely')
      await onCommitted()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to commit batch')
    } finally {
      setCommitting(false)
    }
  }

  const fieldsByModule = new Map<string, ExtractedField[]>()
  for (const f of activeBatch?.fields ?? []) {
    const arr = fieldsByModule.get(f.targetModule) ?? []
    arr.push(f)
    fieldsByModule.set(f.targetModule, arr)
  }

  return (
    <>
      <GlassButton size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Sparkles size={13} /> Batch Import Docs
      </GlassButton>

      <Modal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Batch Academic Document Intelligence"
        size="xl"
      >
        <div className="flex flex-col gap-4 max-h-[75vh] overflow-y-auto pr-1">
          {providerInfo && (
            <div className="text-[11px] px-3 py-2 rounded-xl bg-indigo-500/10 text-indigo-700">
              {providerInfo.message}
            </div>
          )}

          {/* Mode Toggle: File Upload vs Direct Text Input */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setInputMode('upload')}
              className={cn(
                'px-3 py-1.5 rounded-xl text-xs font-semibold transition-all',
                inputMode === 'upload' ? 'bg-indigo-500 text-white' : 'bg-black/[0.04]',
              )}
            >
              Upload Documents (OCR + AI)
            </button>
            <button
              type="button"
              onClick={() => setInputMode('text')}
              className={cn(
                'px-3 py-1.5 rounded-xl text-xs font-semibold transition-all',
                inputMode === 'text' ? 'bg-indigo-500 text-white' : 'bg-black/[0.04]',
              )}
            >
              Paste / Enter Academic Text
            </button>
          </div>

          {inputMode === 'upload' ? (
            <label className="flex flex-col items-center justify-center gap-1.5 p-4 rounded-2xl border border-dashed border-black/20 cursor-pointer hover:bg-black/[0.02]">
              <Upload size={18} className="text-indigo-600" />
              <span className="text-xs font-semibold">
                {uploading ? 'Encrypting to Vault & Extracting…' : 'Upload Multiple Academic Documents (PDF, JPG, JPEG, PNG)'}
              </span>
              <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Timetables, Grade Cards, Attendance Reports, Exam Schedules, Syllabus, Assignments
              </span>
              <input
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png"
                className="hidden"
                disabled={uploading}
                onChange={(e) => void handleBatchUpload(e.target.files)}
              />
            </label>
          ) : (
            <div className="p-3.5 rounded-2xl border border-black/10 bg-black/[0.02] space-y-2.5">
              <input
                value={manualTitle}
                onChange={(e) => setManualTitle(e.target.value)}
                placeholder="Optional label (e.g. LPU Autumn Timetable or Attendance Summary)"
                className="glass-input w-full px-3 py-1.5 rounded-xl text-xs"
              />
              <textarea
                rows={5}
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder="Paste timetable text, attendance report, grade card, assignment instructions, syllabus units, or exam schedule here..."
                className="glass-input w-full px-3 py-2 rounded-xl text-xs font-mono"
              />
              <div className="flex justify-end">
                <GlassButton
                  size="sm"
                  variant="primary"
                  loading={uploading}
                  onClick={() => void handleManualTextSubmit()}
                >
                  <Sparkles size={13} /> Analyze Text with Nemotron
                </GlassButton>
              </div>
            </div>
          )}

          {/* Batch selector if multiple */}
          {batches.length > 1 && (
            <div className="flex flex-wrap gap-1.5">
              {batches.slice(0, 6).map((b, i) => (
                <button
                  key={b._id}
                  type="button"
                  onClick={() => setActiveBatch(b)}
                  className={cn(
                    'text-[11px] px-2.5 py-1 rounded-lg border',
                    activeBatch?._id === b._id ? 'bg-indigo-500 text-white border-indigo-500' : 'border-black/10',
                  )}
                >
                  Batch #{batches.length - i} ({b.documents.length} files · {b.status})
                </button>
              ))}
            </div>
          )}

          {activeBatch && (
            <>
              {/* Uploaded Documents Status */}
              <div className="flex flex-col gap-2">
                <p className="text-xs font-bold uppercase" style={{ color: 'var(--text-muted)' }}>
                  Documents ({activeBatch.documents.length})
                </p>
                {activeBatch.documents.map((doc) => (
                  <div key={doc.documentId} className="p-3 rounded-xl bg-black/[0.03] flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <FileText size={13} />
                        <span className="font-semibold truncate">{doc.filename}</span>
                        <span
                          className={cn(
                            'text-[10px] px-1.5 py-0.5 rounded font-semibold',
                            doc.status === 'failed'
                              ? 'bg-rose-500/15 text-rose-700'
                              : doc.status === 'removed'
                                ? 'bg-black/10 text-gray-600'
                                : 'bg-emerald-500/15 text-emerald-700',
                          )}
                        >
                          {doc.status}
                        </span>
                        {doc.duplicateOfBatchId && (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-700">
                            Duplicate file detected
                          </span>
                        )}
                      </div>
                      {doc.errorMessage && <p className="text-[11px] text-rose-600 mt-0.5">{doc.errorMessage}</p>}
                      <p className="text-[10px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
                        OCR: {doc.ocrEngine || 'local'}
                        {typeof doc.ocrConfidenceAvg === 'number' ? ` (${Math.round(doc.ocrConfidenceAvg * 100)}% avg conf)` : ''}
                        {doc.pageCount > 0 ? ` · ${doc.pageCount} page(s)` : ''}
                        {doc.modelUsed ? ` · AI: ${doc.modelUsed}` : ''}
                      </p>
                      {doc.warnings && doc.warnings.length > 0 && (
                        <p className="text-[10px] text-amber-700 mt-0.5">{doc.warnings.join(' · ')}</p>
                      )}
                      {typeof doc.extractedText === 'string' && doc.extractedText.length > 0 && (
                        <div className="mt-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              const next = expandedTextDocId === doc.documentId ? null : doc.documentId
                              setExpandedTextDocId(next)
                              if (next && editedDocTexts[doc.documentId] === undefined) {
                                setEditedDocTexts((p) => ({ ...p, [doc.documentId]: doc.extractedText || '' }))
                              }
                            }}
                            className="text-[10px] font-semibold text-indigo-600 hover:underline"
                          >
                            {expandedTextDocId === doc.documentId ? 'Hide Extracted Text' : 'View / Edit Extracted Text'}
                          </button>
                          {expandedTextDocId === doc.documentId && (
                            <div className="mt-1.5 space-y-1.5">
                              <textarea
                                rows={5}
                                value={editedDocTexts[doc.documentId] ?? doc.extractedText}
                                onChange={(e) =>
                                  setEditedDocTexts((p) => ({ ...p, [doc.documentId]: e.target.value }))
                                }
                                className="glass-input w-full px-2.5 py-1.5 rounded-lg text-[11px] font-mono"
                              />
                              <GlassButton
                                size="sm"
                                variant="secondary"
                                loading={reanalyzingDocId === doc.documentId}
                                onClick={() => void handleReanalyzeDocText(doc.documentId, doc.extractedText || '')}
                              >
                                Re-run Nemotron on Edited Text
                              </GlassButton>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <select
                        value={doc.classifications[0] || 'unknown'}
                        onChange={(e) =>
                          void patchBatch({
                            action: 'reclassify_document',
                            documentId: doc.documentId,
                            classifications: [e.target.value],
                          })
                        }
                        className="text-[11px] px-2 py-1 rounded border border-black/15 bg-transparent"
                        aria-label={`Classify ${doc.filename}`}
                      >
                        {CATEGORY_OPTIONS.map((c) => (
                          <option key={c} value={c}>{c.replace(/_/g, ' ')}</option>
                        ))}
                      </select>
                      {doc.status === 'failed' && (
                        <button
                          type="button"
                          onClick={() => void patchBatch({ action: 'retry_document', documentId: doc.documentId })}
                          className="text-indigo-600 p-1"
                          title="Retry extraction"
                        >
                          <RefreshCw size={13} />
                        </button>
                      )}
                      {doc.status !== 'removed' && (
                        <button
                          type="button"
                          onClick={() => void patchBatch({ action: 'remove_document', documentId: doc.documentId })}
                          className="text-red-500 p-1"
                          title="Remove from batch"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Cross-Document Conflicts */}
              {activeBatch.conflicts.length > 0 && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 flex flex-col gap-1">
                  <div className="flex items-center gap-1.5 text-xs font-bold text-rose-700">
                    <AlertTriangle size={14} /> Conflicts Detected — Edit or Reject before Approval
                  </div>
                  {activeBatch.conflicts.map((c) => (
                    <p key={c.id} className="text-[11px] text-rose-700">{c.message}</p>
                  ))}
                </div>
              )}

              {/* Extracted Fields Grouped by Module */}
              {Array.from(fieldsByModule.entries()).map(([mod, modFields]) => (
                <div key={mod} className="rounded-2xl border border-black/10 p-3 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase text-indigo-600">
                      Module: {mod} ({modFields.length})
                    </span>
                    <GlassButton size="sm" variant="secondary" loading={committing} onClick={() => void commitBatch(mod)}>
                      Approve {mod}
                    </GlassButton>
                  </div>
                  {modFields.map((f) => {
                    const currentVal = String(editingValues[f.fieldId] ?? f.editedValue ?? f.originalValue ?? '')
                    return (
                      <div key={f.fieldId} className="p-2.5 rounded-xl bg-black/[0.03] flex flex-col gap-1.5 text-xs">
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div>
                            <span className="font-semibold">{f.fieldName}</span>
                            <span className="ml-2 text-[10px]" style={{ color: 'var(--text-muted)' }}>
                              {f.sourceFilename}{f.pageNumber ? ` (p.${f.pageNumber})` : ''} · {Math.round(f.confidence * 100)}% conf
                            </span>
                          </div>
                          <span
                            className={cn(
                              'text-[10px] px-1.5 py-0.5 rounded font-semibold',
                              f.validationStatus === 'valid'
                                ? 'bg-emerald-500/15 text-emerald-700'
                                : f.validationStatus === 'requires_review'
                                  ? 'bg-amber-500/15 text-amber-700'
                                  : 'bg-rose-500/15 text-rose-700',
                            )}
                          >
                            {f.validationStatus}
                          </span>
                        </div>
                        {f.validationMessage && (
                          <p className="text-[11px] text-amber-700">{f.validationMessage}</p>
                        )}
                        <div className="flex items-center gap-2">
                          <input
                            value={currentVal}
                            onChange={(e) => setEditingValues((p) => ({ ...p, [f.fieldId]: e.target.value }))}
                            className="flex-1 px-2 py-1 rounded border border-black/15 text-xs bg-transparent"
                          />
                          <button
                            type="button"
                            onClick={() => void patchBatch({ action: 'edit_field', fieldId: f.fieldId, editedValue: currentVal })}
                            className="px-2 py-1 rounded bg-indigo-500/15 text-indigo-700 text-[11px] font-semibold"
                          >
                            Save Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void patchBatch({ action: 'set_field_status', fieldId: f.fieldId, approvalStatus: 'approved' })}
                            className={cn('p-1 rounded', f.approvalStatus === 'approved' ? 'bg-emerald-500 text-white' : 'bg-emerald-500/15 text-emerald-700')}
                            title="Approve field"
                          >
                            <Check size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={() => void patchBatch({ action: 'set_field_status', fieldId: f.fieldId, approvalStatus: 'rejected' })}
                            className={cn('p-1 rounded', f.approvalStatus === 'rejected' ? 'bg-rose-500 text-white' : 'bg-rose-500/15 text-rose-700')}
                            title="Reject field"
                          >
                            <X size={12} />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              ))}

              {/* Batch Approval Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-black/10">
                <label className="flex items-center gap-2 text-xs" style={{ color: 'var(--text-muted)' }}>
                  <input type="checkbox" checked={confirmOverwrite} onChange={(e) => setConfirmOverwrite(e.target.checked)} />
                  Allow overwriting conflicting existing values
                </label>
                <GlassButton variant="primary" loading={committing} onClick={() => void commitBatch()}>
                  <CheckCircle2 size={14} /> Approve &amp; Save Batch
                </GlassButton>
              </div>
            </>
          )}
        </div>
      </Modal>
    </>
  )
}
