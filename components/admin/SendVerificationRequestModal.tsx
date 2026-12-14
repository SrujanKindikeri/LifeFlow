'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Mail, X } from 'lucide-react'
import { parseApiError } from '@/lib/errors/extract-error-message'

export interface VerificationRequestStudentOption {
  _id: string
  lifeFlowId: string
  fullName: string
  email: string | null
}

const REQUEST_DOC_OPTIONS = [
  { key: 'resume_cv', label: 'Resume / CV' },
  { key: 'profile_photo', label: 'Profile Photo' },
  { key: 'student_id_front', label: 'Student ID Card — Front' },
  { key: 'student_id_back', label: 'Student ID Card — Back' },
  { key: 'marksheet_10th', label: '10th Marksheet' },
  { key: 'marksheet_12th', label: '12th Marksheet' },
  { key: 'marksheet_semester', label: 'Semester Marksheet' },
  { key: 'degree_certificate', label: 'Degree / Bonafide Certificate' },
  { key: 'other', label: 'Other Supporting Document' },
]

const PROFILE_FIELD_OPTIONS = [
  { key: 'fullName', label: 'Full Name' },
  { key: 'enrollmentNumber', label: 'Enrollment Number' },
  { key: 'universityName', label: 'University Name' },
  { key: 'degree', label: 'Degree / Course' },
  { key: 'department', label: 'Department / Branch' },
  { key: 'currentSemester', label: 'Current Semester' },
  { key: 'academicYear', label: 'Academic Year' },
  { key: 'cgpa', label: 'CGPA' },
]

export function SendVerificationRequestModal({
  isOpen,
  onClose,
  fixedStudent,
  students,
  mode = 'request',
  onSuccess,
}: {
  isOpen: boolean
  onClose: () => void
  fixedStudent?: VerificationRequestStudentOption
  students?: VerificationRequestStudentOption[]
  mode?: 'request' | 'reverify'
  onSuccess: (message: string) => void
}) {
  const [selectedProfileId, setSelectedProfileId] = useState(fixedStudent?._id ?? students?.[0]?._id ?? '')
  const [selectedDocs, setSelectedDocs] = useState<string[]>(['resume_cv'])
  const [selectedFields, setSelectedFields] = useState<string[]>([])
  const [instructions, setInstructions] = useState('')
  const [expiryHours, setExpiryHours] = useState<number>(6)
  const [submitting, setSubmitting] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  if (!isOpen || typeof document === 'undefined') return null

  const activeProfileId = fixedStudent?._id || selectedProfileId
  const isReverify = mode === 'reverify'

  const toggleDoc = (key: string) => {
    setSelectedDocs((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
    if (errorMsg) setErrorMsg(null)
  }

  const toggleField = (key: string) => {
    setSelectedFields((prev) => (prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]))
    if (errorMsg) setErrorMsg(null)
  }

  const handleSubmit = async () => {
    if (!activeProfileId) {
      setErrorMsg('Please select a student.')
      return
    }
    if (selectedDocs.length === 0 && selectedFields.length === 0) {
      setErrorMsg('Select at least one document or profile field to update.')
      return
    }
    if (isReverify && instructions.trim().length < 3) {
      setErrorMsg('Please provide clear instructions for the student.')
      return
    }
    setSubmitting(true)
    setErrorMsg(null)
    try {
      const res = await fetch(
        `/api/admin/academic-verification/${encodeURIComponent(activeProfileId)}/verification-request`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            requiredDocuments: selectedDocs,
            requiredProfileFields: selectedFields,
            adminInstructions: instructions.trim(),
            expiryHours,
            linkMode: 'verify',
            replaceExisting: isReverify,
          }),
        },
      )
      if (!res.ok) {
        const msg = await parseApiError(res, 'Email delivery failed; please retry.')
        setErrorMsg(msg)
        return
      }
      const json = await res.json()
      const expiryLabel = json.tokenExpiresAt ? new Date(json.tokenExpiresAt).toLocaleString() : `${expiryHours}h`
      onSuccess(
        `${isReverify ? 'Re-verification' : 'Verification'} invitation sent (expires ${expiryLabel}). Email status: ${json.emailStatus || 'sent'}.`,
      )
      onClose()
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Email delivery failed; please retry.')
    } finally {
      setSubmitting(false)
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="send-ver-req-title"
      className="fixed inset-0 z-[1000] bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4 overflow-y-auto"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !submitting) onClose()
      }}
    >
      <div className="w-full max-w-lg rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-2xl overflow-hidden text-xs">
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-slate-200 dark:border-slate-700">
          <div className="flex items-center gap-2">
            <Mail size={16} className="text-[#2563EB]" />
            <h3 id="send-ver-req-title" className="text-sm font-bold">
              {isReverify ? 'Request Re-verification' : 'Send Verification Request'}
            </h3>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white"
          >
            <X size={15} />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {fixedStudent ? (
            <div className="rounded-xl p-3 bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700">
              <p className="font-bold">
                {fixedStudent.fullName} ({fixedStudent.lifeFlowId})
              </p>
              <p className="text-slate-500 dark:text-slate-400">{fixedStudent.email || 'No email on profile'}</p>
            </div>
          ) : (
            <div className="space-y-1">
              <label className="block font-semibold">Select Student *</label>
              <select
                value={selectedProfileId}
                onChange={(e) => setSelectedProfileId(e.target.value)}
                className="w-full rounded-xl px-3 py-2 border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
              >
                {(students ?? []).map((s) => (
                  <option key={s._id} value={s._id}>
                    {s.fullName} ({s.lifeFlowId}) — {s.email || 'no email'}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block font-semibold">Documents Requiring Upload / Update</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {REQUEST_DOC_OPTIONS.map((opt) => (
                <label
                  key={opt.key}
                  className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedDocs.includes(opt.key)}
                    onChange={() => toggleDoc(opt.key)}
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block font-semibold">Profile Information to Update (optional)</label>
            <div className="grid grid-cols-2 gap-1.5">
              {PROFILE_FIELD_OPTIONS.map((opt) => (
                <label
                  key={opt.key}
                  className="flex items-center gap-2 p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/60 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedFields.includes(opt.key)}
                    onChange={() => toggleField(opt.key)}
                  />
                  <span>{opt.label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-1">
            <label className="block font-semibold">Invitation Expiry Duration *</label>
            <select
              value={expiryHours}
              onChange={(e) => setExpiryHours(Number(e.target.value))}
              className="w-full rounded-xl px-3 py-2 border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
            >
              <option value={1}>1 hour</option>
              <option value={3}>3 hours</option>
              <option value={6}>6 hours (Default)</option>
              <option value={12}>12 hours</option>
              <option value={24}>24 hours</option>
              <option value={48}>48 hours</option>
              <option value={72}>72 hours</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="block font-semibold">
              Instructions for Student {isReverify ? '*' : '(optional)'}
            </label>
            <textarea
              rows={3}
              value={instructions}
              onChange={(e) => {
                setInstructions(e.target.value)
                if (errorMsg) setErrorMsg(null)
              }}
              placeholder="Explain what documents or profile fields need updating..."
              className="w-full rounded-xl p-2.5 border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800"
            />
          </div>

          {errorMsg && <p className="text-[11px] font-medium text-rose-600 dark:text-rose-400">{errorMsg}</p>}
        </div>

        <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-3.5 py-1.5 rounded-xl border border-slate-300 dark:border-slate-600 bg-white dark:bg-slate-800 font-semibold"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => void handleSubmit()}
            className="px-4 py-1.5 rounded-xl bg-[#2563EB] hover:bg-[#1D4ED8] text-white font-semibold disabled:opacity-50"
          >
            {submitting ? 'Sending...' : isReverify ? 'Send Re-verification Request' : 'Send Invitation'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
