'use client'

import { useEffect, useState } from 'react'
import {
  Award,
  Building2,
  CheckCircle2,
  History,
  Lock,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import {
  INDIAN_STATES_AND_UTS,
  INSTITUTION_TYPE_OPTIONS,
} from '@/lib/academic/constants'
import type {
  AcademicProfileItem,
  AcademicSemesterItem,
  IdCardDocMeta,
  InstitutionType,
} from './types'

export function AcademicProfileManager({
  profile,
  idCards,
  semesters,
  onRefresh,
  onIdCardsChange,
}: {
  profile: AcademicProfileItem
  idCards: { front: IdCardDocMeta | null; back: IdCardDocMeta | null }
  semesters: AcademicSemesterItem[]
  onRefresh: () => Promise<void>
  onIdCardsChange: (next: { front: IdCardDocMeta | null; back: IdCardDocMeta | null }) => void
}) {
  const { success, error: toastError } = useToast()
  const [saving, setSaving] = useState(false)
  const [uploadingSide, setUploadingSide] = useState<'front' | 'back' | null>(null)
  const [uploadingCv, setUploadingCv] = useState(false)
  const [submittingVerify, setSubmittingVerify] = useState(false)
  const [uploadingDoc, setUploadingDoc] = useState(false)
  const [newDocType, setNewDocType] = useState('marksheet_10th')
  const [newDocLabel, setNewDocLabel] = useState('')
  const [correctionDrafts, setCorrectionDrafts] = useState<Record<string, string>>({})
  const [savingCorrections, setSavingCorrections] = useState(false)
  const [correctionDirty, setCorrectionDirty] = useState(false)

  useEffect(() => {
    if (!correctionDirty) return
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ''
    }
    window.addEventListener('beforeunload', handler)
    return () => window.removeEventListener('beforeunload', handler)
  }, [correctionDirty])

  const saveCorrectionDraft = async () => {
    if (Object.keys(correctionDrafts).length === 0) return
    setSavingCorrections(true)
    try {
      const payload: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(correctionDrafts)) {
        payload[k] = k === 'expectedGraduationYear' ? Number(v) : v
      }
      const res = await fetch('/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_details', data: payload }),
      })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Failed to save draft')
      success('Correction draft saved')
      setCorrectionDirty(false)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Save failed')
    } finally {
      setSavingCorrections(false)
    }
  }
  const [changeInstModal, setChangeInstModal] = useState(false)
  const [prevSemModal, setPrevSemModal] = useState(false)
  const [prevRecModal, setPrevRecModal] = useState(false)

  const [details, setDetails] = useState({
    fullName: profile.fullName,
    enrollmentNumber: profile.enrollmentNumber,
    degree: profile.degree,
    department: profile.department,
    branch: profile.branch || '',
    specialization: profile.specialization || '',
    admissionYear: String(profile.admissionYear),
    expectedGraduationYear: String(profile.expectedGraduationYear),
    academicYear: profile.academicYear,
    currentSemester: profile.currentSemester,
    sectionOrBatch: profile.sectionOrBatch || '',
    studentStatus: profile.studentStatus,
    gradingSystem: profile.gradingSystem,
    attendanceTargetPercent: String(profile.attendanceTargetPercent),
    maxGpaScale: String(profile.maxGpaScale),
  })

  const [instChange, setInstChange] = useState({
    state: profile.state,
    institutionType: profile.institutionType,
    universityName: profile.universityName,
    collegeName: profile.collegeName || '',
    campus: profile.campus || '',
    reason: '',
    confirmChange: false,
  })

  const [prevSem, setPrevSem] = useState({
    academicYear: '',
    name: '',
    startDate: '',
    endDate: '',
  })

  const [prevRec, setPrevRec] = useState({
    level: 'Class 12 / Higher Secondary',
    institutionName: '',
    boardOrUniversity: '',
    yearOfPassing: '',
    scoreOrGpa: '',
  })

  async function saveDetails() {
    setSaving(true)
    try {
      const res = await fetch('/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_details',
          data: {
            ...details,
            admissionYear: Number(details.admissionYear) || profile.admissionYear,
            expectedGraduationYear: Number(details.expectedGraduationYear) || profile.expectedGraduationYear,
            attendanceTargetPercent: Number(details.attendanceTargetPercent) || 75,
            maxGpaScale: Number(details.maxGpaScale) || 10,
          },
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to update profile')
      success('Academic profile updated')
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Update failed')
    } finally {
      setSaving(false)
    }
  }

  async function submitInstitutionChange() {
    if (!instChange.confirmChange) return toastError('Please confirm institution change')
    if (!instChange.universityName.trim()) return toastError('University name is required')
    setSaving(true)
    try {
      const res = await fetch('/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'change_institution',
          confirmChange: true,
          reason: instChange.reason,
          data: {
            state: instChange.state,
            institutionType: instChange.institutionType,
            universityName: instChange.universityName.trim(),
            collegeName: instChange.collegeName.trim(),
            campus: instChange.campus.trim(),
          },
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to change institution')
      success('Institution updated while preserving historical records')
      setChangeInstModal(false)
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to change institution')
    } finally {
      setSaving(false)
    }
  }

  async function addPreviousSemester() {
    if (!prevSem.academicYear.trim() || !prevSem.name.trim()) {
      return toastError('Academic year and semester name are required')
    }
    setSaving(true)
    try {
      const res = await fetch('/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add_previous_semester', data: prevSem }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to add previous semester')
      success('Previous semester added')
      setPrevSemModal(false)
      setPrevSem({ academicYear: '', name: '', startDate: '', endDate: '' })
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to add semester')
    } finally {
      setSaving(false)
    }
  }

  async function addPreviousRecord() {
    if (!prevRec.level.trim() || !prevRec.institutionName.trim()) {
      return toastError('Level and institution name are required')
    }
    setSaving(true)
    try {
      const res = await fetch('/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'add_previous_record',
          data: { id: `rec_${Date.now()}`, ...prevRec },
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to add record')
      success('Previous academic record added')
      setPrevRecModal(false)
      setPrevRec({ level: 'Class 12 / Higher Secondary', institutionName: '', boardOrUniversity: '', yearOfPassing: '', scoreOrGpa: '' })
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to add record')
    } finally {
      setSaving(false)
    }
  }

  async function removePreviousRecord(recordId: string) {
    const res = await fetch('/api/academic/profile', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'remove_previous_record', recordId }),
    })
    if (res.ok) {
      success('Record removed')
      await onRefresh()
    }
  }

  async function markGraduated() {
    setSaving(true)
    try {
      const res = await fetch('/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'mark_graduated' }),
      })
      if (!res.ok) throw new Error()
      success('Status updated to Graduated — all historical records preserved')
      await onRefresh()
    } catch {
      toastError('Failed to update graduation status')
    } finally {
      setSaving(false)
    }
  }

  async function handleIdUpload(side: 'front' | 'back', file: File | undefined) {
    if (!file) return
    setUploadingSide(side)
    try {
      const fd = new FormData()
      fd.append('side', side)
      fd.append('file', file)
      const res = await fetch('/api/academic/profile/id-card', { method: 'POST', body: fd })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Upload failed')
      onIdCardsChange({
        ...idCards,
        [side]: {
          _id: d.document.id,
          title: d.document.title,
          originalFilename: d.document.originalFilename,
          mimeType: d.document.mimeType,
          extension: d.document.extension,
          sizeBytes: d.document.sizeBytes,
        },
      })
      success(`ID card (${side}) updated in Document Vault`)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setUploadingSide(null)
    }
  }

  async function handleIdDelete(side: 'front' | 'back') {
    setUploadingSide(side)
    try {
      const res = await fetch(`/api/academic/profile/id-card?side=${side}`, { method: 'DELETE' })
      if (!res.ok) throw new Error()
      onIdCardsChange({ ...idCards, [side]: null })
      success(`Removed ${side} ID card`)
    } catch {
      toastError('Failed to remove ID card')
    } finally {
      setUploadingSide(null)
    }
  }

  async function handleCvUpload(file: File | undefined) {
    if (!file) return
    setUploadingCv(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      const res = await fetch('/api/academic/profile/cv', { method: 'POST', body: fd })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'CV upload failed')
      success('CV saved in Document Vault and linked to your Academic Profile')
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'CV upload failed')
    } finally {
      setUploadingCv(false)
    }
  }

  async function submitForVerification() {
    setSubmittingVerify(true)
    try {
      const res = await fetch('/api/academic/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'submit_for_verification' }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Submission failed')
      success(
        verStatus === 'changes_requested' || verStatus === 'rejected'
          ? 'Academic Profile resubmitted for verification'
          : 'Academic Profile submitted for admin verification',
      )
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to submit profile')
    } finally {
      setSubmittingVerify(false)
    }
  }

  const verStatus = profile.verificationStatus || 'not_submitted'
  const correctionMap = new Map((profile.correctionItems ?? []).map((c) => [c.field, c]))

  const handleSupportingDocUpload = async (file?: File, replaceId?: string, docTypeOverride?: string, labelOverride?: string) => {
    if (!file) return
    setUploadingDoc(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('docType', docTypeOverride || newDocType)
      if (labelOverride || newDocLabel.trim()) fd.append('label', labelOverride || newDocLabel.trim())
      if (replaceId) fd.append('replaceId', replaceId)
      const res = await fetch('/api/academic/profile/documents', { method: 'POST', body: fd })
      const d = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(d.error || 'Document upload failed')
      success(replaceId ? 'Replacement document uploaded (awaiting review)' : 'Supporting document uploaded')
      setNewDocLabel('')
      await onRefresh()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Upload failed')
    } finally {
      setUploadingDoc(false)
    }
  }

  return (
    <div className="flex flex-col gap-5">
      {/* Verification & CV Card */}
      <div className="glass rounded-2xl p-5 space-y-3">
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div>
            <h3 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <UserCheck size={15} /> Academic Profile Verification &amp; CV
            </h3>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              Status:{' '}
              <strong className="capitalize">{verStatus.replace(/_/g, ' ')}</strong>
              {profile.submissionVersion ? ` · Submission v${profile.submissionVersion}` : ''}
              {verStatus !== 'verified' && ' — Verified status unlocks Exams, Study Analytics & Placement modules.'}
            </p>
            {profile.correctionsRequired && (
              <p className="text-xs text-amber-600 mt-1">
                Corrections requested: {profile.correctionsRequired}
              </p>
            )}
            {verStatus === 'rejected' && profile.verificationReason && (
              <p className="text-xs text-rose-600 mt-1">
                Reason: {profile.verificationReason}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border" style={{ borderColor: 'var(--border)' }}>
              <Upload size={12} />
              {uploadingCv ? 'Uploading CV…' : profile.cvVaultDocId ? 'Update CV (PDF/DOCX)' : 'Upload CV (PDF/DOCX)'}
              <input
                type="file"
                accept=".pdf,.doc,.docx"
                className="hidden"
                disabled={uploadingCv}
                onChange={(e) => void handleCvUpload(e.target.files?.[0])}
              />
            </label>
            {profile.cvVaultDocId && (
              <a
                href="/api/academic/profile/cv?preview=1"
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 rounded-xl text-xs font-semibold border"
                style={{ borderColor: 'var(--border)', color: 'var(--accent)' }}
              >
                View Current CV
              </a>
            )}
            {verStatus !== 'verified' &&
              verStatus !== 'pending_verification' &&
              verStatus !== 'under_review' &&
              verStatus !== 'resubmitted' && (
              <GlassButton
                size="sm"
                variant="primary"
                loading={submittingVerify}
                onClick={() => void submitForVerification()}
              >
                {verStatus === 'changes_requested' || verStatus === 'rejected'
                  ? 'Resubmit for Verification'
                  : 'Submit for Verification'}
              </GlassButton>
            )}
          </div>
        </div>

        {/* Highlighted Field-Level Correction Workspace */}
        {verStatus === 'changes_requested' && profile.correctionItems && profile.correctionItems.length > 0 && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="font-bold text-amber-800 dark:text-amber-200">
                  Action Required — Corrections Requested ({profile.correctionItems.length})
                </p>
                <p className="text-[11px] text-amber-700/80 dark:text-amber-300/80">
                  Update the requested fields or upload replacement documents below, save your draft, and click Resubmit for Verification.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {correctionDirty && (
                  <GlassButton size="sm" variant="secondary" loading={savingCorrections} onClick={() => void saveCorrectionDraft()}>
                    Save Draft
                  </GlassButton>
                )}
                <GlassButton size="sm" variant="primary" loading={submittingVerify} onClick={() => void submitForVerification()}>
                  Resubmit for Verification
                </GlassButton>
              </div>
            </div>
            <ul className="space-y-2.5">
              {profile.correctionItems.map((c, idx) => {
                const isDoc = ['resume', 'id_card_front', 'id_card_back'].includes(c.field) || c.field.startsWith('supporting:')
                const currentFieldVal = correctionDrafts[c.field] ?? String((profile as unknown as Record<string, unknown>)[c.field] ?? '')
                return (
                  <li key={idx} className="rounded-lg bg-background/80 p-3 border border-amber-500/30 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold text-foreground">{c.label}</p>
                        <p className="text-amber-700 dark:text-amber-300">Reason: {c.reason}</p>
                        <p className="text-muted-foreground">Instructions: {c.instruction}</p>
                      </div>
                      {c.field === 'resume' && (
                        <label className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary text-primary-foreground text-[11px] font-semibold shrink-0">
                          <Upload size={11} /> Upload New CV
                          <input type="file" accept=".pdf,.doc,.docx" className="hidden" onChange={(e) => void handleCvUpload(e.target.files?.[0])} />
                        </label>
                      )}
                      {c.field.startsWith('supporting:') && (
                        <label className="cursor-pointer inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary text-primary-foreground text-[11px] font-semibold shrink-0">
                          <Upload size={11} /> Replace Document
                          <input
                            type="file"
                            accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx"
                            className="hidden"
                            onChange={(e) => {
                              const sid = c.field.replace('supporting:', '')
                              const existing = (profile.supportingDocuments ?? []).find((s) => s.id === sid)
                              void handleSupportingDocUpload(e.target.files?.[0], sid, existing?.docType || 'other', existing?.label || c.label)
                            }}
                          />
                        </label>
                      )}
                    </div>
                    {!isDoc && (
                      <div className="flex items-center gap-2">
                        <input
                          value={currentFieldVal}
                          onChange={(e) => {
                            setCorrectionDrafts((prev) => ({ ...prev, [c.field]: e.target.value }))
                            setCorrectionDirty(true)
                          }}
                          placeholder={`Update ${c.label}`}
                          className="glass-input flex-1 px-2.5 py-1.5 rounded-lg text-xs"
                        />
                        <GlassButton size="sm" variant="secondary" loading={savingCorrections} onClick={() => void saveCorrectionDraft()}>
                          Save
                        </GlassButton>
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {/* Supporting Academic Documents (Marksheets, Identity, Certificates) */}
        <div className="rounded-xl border border-black/[0.06] dark:border-white/[0.08] p-3.5 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-bold" style={{ color: 'var(--text-primary)' }}>Supporting Academic Documents</p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Upload 10th/12th/Semester marksheets, identity proof, or certificates for admin verification.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={newDocType}
                onChange={(e) => setNewDocType(e.target.value)}
                className="glass-input px-2.5 py-1.5 rounded-lg text-xs"
              >
                <option value="marksheet_10th">10th Marksheet</option>
                <option value="marksheet_12th">12th Marksheet</option>
                <option value="marksheet_semester">Semester Marksheet</option>
                <option value="identity_document">Identity Document</option>
                <option value="diploma_certificate">Diploma Document</option>
                <option value="degree_certificate">Degree Certificate</option>
                <option value="internship_certificate">Internship Certificate</option>
                <option value="course_certificate">Course Certificate</option>
                <option value="other">Other Supporting Doc</option>
              </select>
              <input
                value={newDocLabel}
                onChange={(e) => setNewDocLabel(e.target.value)}
                placeholder="Label (optional)"
                className="glass-input px-2.5 py-1.5 rounded-lg text-xs w-32"
              />
              <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border" style={{ borderColor: 'var(--border)' }}>
                <Upload size={12} />
                {uploadingDoc ? 'Uploading…' : 'Upload Doc'}
                <input
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx"
                  className="hidden"
                  disabled={uploadingDoc}
                  onChange={(e) => void handleSupportingDocUpload(e.target.files?.[0])}
                />
              </label>
            </div>
          </div>

          {profile.supportingDocuments && profile.supportingDocuments.length > 0 && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {profile.supportingDocuments.map((sd) => {
                const rev = (profile.documentReviews ?? []).find((r) => r.docKey === `supporting:${sd.id}`)
                return (
                  <div key={sd.id} className="rounded-lg bg-black/[0.02] dark:bg-white/[0.03] p-2.5 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold truncate">{sd.label} (v{sd.version ?? 1})</p>
                      <p className="text-[11px] truncate" style={{ color: 'var(--text-muted)' }}>
                        {sd.originalFilename}
                        {rev ? ` · ${rev.status.replace(/_/g, ' ')}` : ''}
                      </p>
                      {rev?.reason && <p className="text-[10px] text-amber-600 truncate">{rev.reason}</p>}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <a
                        href={`/api/academic/profile/documents?docId=${sd.vaultDocumentId}`}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2 py-1 rounded-lg border text-[11px] font-semibold"
                        style={{ borderColor: 'var(--border)' }}
                      >
                        View
                      </a>
                      <label className="cursor-pointer px-2 py-1 rounded-lg border text-[11px] font-semibold" style={{ borderColor: 'var(--border)' }}>
                        Replace
                        <input
                          type="file"
                          accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx"
                          className="hidden"
                          disabled={uploadingDoc}
                          onChange={(e) => void handleSupportingDocUpload(e.target.files?.[0], sd.id, sd.docType, sd.label)}
                        />
                      </label>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Verification & Submission History */}
        {profile.verificationHistory && profile.verificationHistory.length > 0 && (
          <details className="pt-1 text-xs">
            <summary className="cursor-pointer font-semibold text-muted-foreground hover:text-foreground">
              Verification &amp; Submission History ({profile.verificationHistory.length})
            </summary>
            <div className="mt-2 space-y-1.5 max-h-40 overflow-y-auto">
              {[...profile.verificationHistory].reverse().map((h, idx) => (
                <div key={idx} className="flex items-center justify-between rounded-lg bg-black/[0.02] dark:bg-white/[0.03] px-3 py-1.5">
                  <span>
                    <strong className="uppercase">{h.status.replace(/_/g, ' ')}</strong>
                    {h.profileVersion ? ` (v${h.profileVersion})` : ''}
                    {h.reason ? ` — ${h.reason}` : ''}
                  </span>
                  <span className="text-[11px] text-muted-foreground">{new Date(h.at).toLocaleDateString()}</span>
                </div>
              ))}
            </div>
          </details>
        )}
        {void correctionMap}
      </div>
      {/* Institution Summary & Actions */}
      <div className="glass rounded-2xl p-5 flex items-start justify-between gap-4 flex-wrap">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Building2 size={16} /> {profile.collegeName || profile.universityName}
            </h2>
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
                profile.institutionVerified ? 'bg-emerald-500/15 text-emerald-700' : 'bg-amber-500/15 text-amber-700'
              }`}
            >
              {profile.institutionVerified ? 'Directory Record' : 'Manual / Unverified'}
            </span>
          </div>
          {profile.collegeName && (
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              University: {profile.universityName}
            </p>
          )}
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {profile.state}, {profile.country} · {profile.institutionType.replace(/_/g, ' ')}
          </p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <GlassButton size="sm" variant="secondary" onClick={() => setChangeInstModal(true)}>
            <RefreshCw size={13} /> Change Institution
          </GlassButton>
          {profile.studentStatus !== 'graduated' && (
            <GlassButton size="sm" variant="secondary" loading={saving} onClick={markGraduated}>
              <Award size={13} /> Mark Graduated
            </GlassButton>
          )}
        </div>
      </div>

      {/* Editable Student & Academic Details */}
      <div className="glass rounded-2xl p-5 flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <UserCheck size={15} /> Student &amp; Academic Details
          </h3>
          <GlassButton size="sm" variant="primary" loading={saving} onClick={saveDetails}>
            <CheckCircle2 size={13} /> Save Changes
          </GlassButton>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <GlassInput label="Full Name" value={details.fullName} onChange={(e) => setDetails((p) => ({ ...p, fullName: e.target.value }))} />
          <GlassInput label="Enrollment / ID" value={details.enrollmentNumber} onChange={(e) => setDetails((p) => ({ ...p, enrollmentNumber: e.target.value }))} />
          <GlassInput label="Degree" value={details.degree} onChange={(e) => setDetails((p) => ({ ...p, degree: e.target.value }))} />
          <GlassInput label="Department" value={details.department} onChange={(e) => setDetails((p) => ({ ...p, department: e.target.value }))} />
          <GlassInput label="Branch" value={details.branch} onChange={(e) => setDetails((p) => ({ ...p, branch: e.target.value }))} />
          <GlassInput label="Specialization" value={details.specialization} onChange={(e) => setDetails((p) => ({ ...p, specialization: e.target.value }))} />
          <GlassInput label="Admission Year" type="number" value={details.admissionYear} onChange={(e) => setDetails((p) => ({ ...p, admissionYear: e.target.value }))} />
          <GlassInput label="Expected Graduation" type="number" value={details.expectedGraduationYear} onChange={(e) => setDetails((p) => ({ ...p, expectedGraduationYear: e.target.value }))} />
          <GlassInput label="Academic Year" value={details.academicYear} onChange={(e) => setDetails((p) => ({ ...p, academicYear: e.target.value }))} />
          <GlassInput label="Current Semester" value={details.currentSemester} onChange={(e) => setDetails((p) => ({ ...p, currentSemester: e.target.value }))} />
          <GlassInput label="Section / Batch" value={details.sectionOrBatch} onChange={(e) => setDetails((p) => ({ ...p, sectionOrBatch: e.target.value }))} />
          <GlassSelect
            label="Student Status"
            value={details.studentStatus}
            onChange={(v) => setDetails((p) => ({ ...p, studentStatus: v as AcademicProfileItem['studentStatus'] }))}
            options={[
              { value: 'active', label: 'Active' },
              { value: 'on_leave', label: 'On Leave' },
              { value: 'graduated', label: 'Graduated' },
              { value: 'alumni', label: 'Alumni' },
            ]}
          />
          <GlassSelect
            label="Grading System"
            value={details.gradingSystem}
            onChange={(v) => setDetails((p) => ({ ...p, gradingSystem: v as AcademicProfileItem['gradingSystem'] }))}
            options={[
              { value: 'cgpa_10', label: '10-Point CGPA' },
              { value: 'cgpa_4', label: '4-Point GPA' },
              { value: 'percentage', label: 'Percentage' },
              { value: 'letter_grade', label: 'Letter Grade' },
              { value: 'custom', label: 'Custom' },
            ]}
          />
          <GlassInput label="Max GPA Scale" type="number" value={details.maxGpaScale} onChange={(e) => setDetails((p) => ({ ...p, maxGpaScale: e.target.value }))} />
          <GlassInput label="Attendance Target %" type="number" value={details.attendanceTargetPercent} onChange={(e) => setDetails((p) => ({ ...p, attendanceTargetPercent: e.target.value }))} />
        </div>
      </div>

      {/* Private Student ID Card Vault Section */}
      <div className="glass rounded-2xl p-5 flex flex-col gap-3">
        <h3 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
          <Lock size={15} /> Student ID Card (Encrypted in Secure Document Vault)
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {(['front', 'back'] as const).map((side) => {
            const doc = idCards[side]
            const busy = uploadingSide === side
            return (
              <div key={side} className="rounded-xl p-3.5 bg-black/[0.03] border border-black/10 flex flex-col gap-2">
                <span className="text-xs font-semibold capitalize">ID Card ({side})</span>
                {doc ? (
                  <>
                    {doc.mimeType.startsWith('image/') ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={`/api/academic/profile/id-card?side=${side}&mode=inline&t=${encodeURIComponent(doc._id)}`}
                        alt={`Student ID ${side}`}
                        className="w-full h-32 object-cover rounded-lg border border-black/10"
                      />
                    ) : (
                      <a
                        href={`/api/academic/profile/id-card?side=${side}&mode=inline`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-indigo-600 underline"
                      >
                        Preview {doc.originalFilename}
                      </a>
                    )}
                    <div className="flex justify-between text-xs">
                      <label className="text-indigo-600 font-semibold cursor-pointer">
                        {busy ? 'Uploading…' : 'Replace'}
                        <input
                          type="file"
                          accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                          className="hidden"
                          onChange={(e) => void handleIdUpload(side, e.target.files?.[0])}
                        />
                      </label>
                      <button type="button" onClick={() => void handleIdDelete(side)} className="text-red-500">
                        Delete
                      </button>
                    </div>
                  </>
                ) : (
                  <label className="py-4 border border-dashed border-black/20 rounded-lg text-center text-xs cursor-pointer" style={{ color: 'var(--text-muted)' }}>
                    <Upload size={14} className="inline mr-1" /> {busy ? 'Uploading…' : `Upload ${side} (JPG/PNG/PDF)`}
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                      className="hidden"
                      onChange={(e) => void handleIdUpload(side, e.target.files?.[0])}
                    />
                  </label>
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* Previous Semesters & Academic Records */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="glass rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold flex items-center gap-2">
              <History size={15} /> Semesters ({semesters.length})
            </h3>
            <GlassButton size="sm" variant="secondary" onClick={() => setPrevSemModal(true)}>
              <Plus size={13} /> Add Previous Semester
            </GlassButton>
          </div>
          <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto">
            {semesters.map((s) => (
              <div key={s._id} className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/[0.03] text-xs">
                <span className="font-medium">{s.name} ({s.academicYear})</span>
                <span className="capitalize text-[10px] px-2 py-0.5 rounded bg-black/[0.06]">{s.status}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="glass rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold">Previous Academic Records</h3>
            <GlassButton size="sm" variant="secondary" onClick={() => setPrevRecModal(true)}>
              <Plus size={13} /> Add Record
            </GlassButton>
          </div>
          {profile.previousRecords.length === 0 ? (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>No prior records added (e.g. Class 12, Diploma, Bachelor&apos;s).</p>
          ) : (
            <div className="flex flex-col gap-1.5 max-h-48 overflow-y-auto">
              {profile.previousRecords.map((r) => (
                <div key={r.id} className="flex items-center justify-between px-3 py-2 rounded-xl bg-black/[0.03] text-xs">
                  <div>
                    <div className="font-semibold">{r.level} — {r.institutionName}</div>
                    <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {r.boardOrUniversity} {r.yearOfPassing ? `· ${r.yearOfPassing}` : ''} {r.scoreOrGpa ? `· ${r.scoreOrGpa}` : ''}
                    </div>
                  </div>
                  <button type="button" onClick={() => void removePreviousRecord(r.id)} className="text-red-500">
                    <Trash2 size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Institution History */}
      {profile.institutionHistory.length > 0 && (
        <div className="glass rounded-2xl p-4 flex flex-col gap-2">
          <h3 className="text-xs font-bold uppercase" style={{ color: 'var(--text-muted)' }}>Institution History (Preserved)</h3>
          {profile.institutionHistory.map((h, i) => (
            <div key={i} className="text-xs px-3 py-2 rounded-xl bg-black/[0.03]">
              <span className="font-semibold">{h.collegeName || h.universityName}</span>
              {h.collegeName ? ` (${h.universityName})` : ''} · Changed {h.changedAt?.slice(0, 10)}
            </div>
          ))}
        </div>
      )}

      {/* Change Institution Modal */}
      <Modal isOpen={changeInstModal} onClose={() => setChangeInstModal(false)} title="Change University / College">
        <div className="flex flex-col gap-3">
          <p className="text-xs text-amber-700 bg-amber-500/10 p-2.5 rounded-xl">
            Your previous institution, semesters, grades, and attendance records will remain safely preserved in history.
          </p>
          <GlassSelect
            label="State / UT"
            value={instChange.state}
            onChange={(v) => setInstChange((p) => ({ ...p, state: v }))}
            options={INDIAN_STATES_AND_UTS.map((s) => ({ value: s, label: s }))}
          />
          <GlassSelect
            label="Institution Type"
            value={instChange.institutionType}
            onChange={(v) => setInstChange((p) => ({ ...p, institutionType: v as InstitutionType }))}
            options={INSTITUTION_TYPE_OPTIONS}
          />
          <GlassInput label="University Name *" value={instChange.universityName} onChange={(e) => setInstChange((p) => ({ ...p, universityName: e.target.value }))} />
          <GlassInput label="College Name (optional)" value={instChange.collegeName} onChange={(e) => setInstChange((p) => ({ ...p, collegeName: e.target.value }))} />
          <GlassInput label="Reason (optional)" value={instChange.reason} onChange={(e) => setInstChange((p) => ({ ...p, reason: e.target.value }))} />
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              checked={instChange.confirmChange}
              onChange={(e) => setInstChange((p) => ({ ...p, confirmChange: e.target.checked }))}
            />
            I confirm switching my current academic institution (historical data will be preserved).
          </label>
          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setChangeInstModal(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={submitInstitutionChange}>Confirm Change</GlassButton>
          </div>
        </div>
      </Modal>

      {/* Add Previous Semester Modal */}
      <Modal isOpen={prevSemModal} onClose={() => setPrevSemModal(false)} title="Add Previous Semester">
        <div className="flex flex-col gap-3">
          <GlassInput label="Academic Year *" value={prevSem.academicYear} onChange={(e) => setPrevSem((p) => ({ ...p, academicYear: e.target.value }))} placeholder="e.g. 2024-25" />
          <GlassInput label="Semester Name *" value={prevSem.name} onChange={(e) => setPrevSem((p) => ({ ...p, name: e.target.value }))} placeholder="e.g. Semester 1" />
          <div className="grid grid-cols-2 gap-2">
            <GlassInput label="Start Date" type="date" value={prevSem.startDate} onChange={(e) => setPrevSem((p) => ({ ...p, startDate: e.target.value }))} />
            <GlassInput label="End Date" type="date" value={prevSem.endDate} onChange={(e) => setPrevSem((p) => ({ ...p, endDate: e.target.value }))} />
          </div>
          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setPrevSemModal(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={addPreviousSemester}>Save Previous Semester</GlassButton>
          </div>
        </div>
      </Modal>

      {/* Add Previous Academic Record Modal */}
      <Modal isOpen={prevRecModal} onClose={() => setPrevRecModal(false)} title="Add Previous Academic Record">
        <div className="flex flex-col gap-3">
          <GlassInput label="Level *" value={prevRec.level} onChange={(e) => setPrevRec((p) => ({ ...p, level: e.target.value }))} placeholder="Class 10, Class 12, Diploma, B.Sc" />
          <GlassInput label="School / College *" value={prevRec.institutionName} onChange={(e) => setPrevRec((p) => ({ ...p, institutionName: e.target.value }))} />
          <GlassInput label="Board / University" value={prevRec.boardOrUniversity} onChange={(e) => setPrevRec((p) => ({ ...p, boardOrUniversity: e.target.value }))} placeholder="e.g. CBSE, ICSE, State Board" />
          <div className="grid grid-cols-2 gap-2">
            <GlassInput label="Year of Passing" value={prevRec.yearOfPassing} onChange={(e) => setPrevRec((p) => ({ ...p, yearOfPassing: e.target.value }))} placeholder="2024" />
            <GlassInput label="Score / CGPA / %" value={prevRec.scoreOrGpa} onChange={(e) => setPrevRec((p) => ({ ...p, scoreOrGpa: e.target.value }))} placeholder="94.2% or 9.2" />
          </div>
          <div className="flex justify-end gap-2">
            <GlassButton variant="secondary" onClick={() => setPrevRecModal(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={saving} onClick={addPreviousRecord}>Save Record</GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
