'use client'

/**
 * VerificationForm.tsx
 *
 * Client component for the student-facing academic verification form.
 *
 * Rendered by app/verify/[token]/page.tsx (Server Component) which passes
 * only the safe data fields needed to render the form — no internal IDs,
 * no session tokens, no other students' data.
 *
 * Responsibilities:
 * - Render required profile fields (pre-populated) and document upload inputs.
 * - Per-file: show name + size; for images show thumbnail; for PDFs show filename.
 * - Upload each file individually via POST /api/verify/[token]/upload.
 * - Show per-file upload progress (fetch with onUploadProgress via XMLHttpRequest).
 * - Disable submit until all required documents uploaded + all required fields filled.
 * - On submit success: replace form with a success message.
 *
 * NEVER links to or renders any authenticated LifeFlow routes.
 */

import React, { useState, useRef, useCallback } from 'react'
import type { VerificationPageData }             from './page'

// ── Document display labels ───────────────────────────────────────────────────

const DOCUMENT_LABELS: Record<string, string> = {
  resume_cv:            'Résumé / CV',
  profile_photo:        'Profile Photo',
  student_id_front:     'Student ID Card (Front)',
  student_id_back:      'Student ID Card (Back)',
  marksheet_latest:     'Latest Mark Sheet',
  marksheet_all:        'All Mark Sheets',
  marksheet_10th:       '10th Marksheet',
  marksheet_12th:       '12th Marksheet',
  marksheet_semester:   'Semester Marksheet',
  bonafide_certificate: 'Bonafide Certificate',
  degree_certificate:   'Degree / Bonafide Certificate',
  other:                'Other Supporting Document',
}

function labelDocument(code: string): string {
  return DOCUMENT_LABELS[code] ?? code
}

// ── Field display labels ──────────────────────────────────────────────────────

const FIELD_LABELS: Record<string, string> = {
  enrollmentNumber:       'Enrollment Number',
  universityName:         'University Name',
  degree:                 'Degree / Programme',
  department:             'Department',
  admissionYear:          'Admission Year',
  expectedGraduationYear: 'Expected Graduation Year',
  currentSemester:        'Current Semester',
  fullName:               'Full Name',
}

function labelField(code: string): string {
  return FIELD_LABELS[code] ?? code
}

// ── Types ─────────────────────────────────────────────────────────────────────

interface FileState {
  file:          File
  uploadId:      string | null   // null until upload succeeds
  progress:      number          // 0–100
  status:        'pending' | 'uploading' | 'done' | 'error'
  errorMessage:  string | null
  previewUrl:    string | null   // object URL for image thumbnails
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function VerificationForm({ data }: { data: VerificationPageData }) {
  const {
    requestId,
    requestReference,
    expiresAtDisplay,
    studentName,
    lifeFlowId,
    universityName,
    degree,
    department,
    requiredProfileFields,
    requiredDocuments,
    adminInstructions,
    currentProfileValues,
    rawToken,
  } = data

  // ── Profile field values ───────────────────────────────────────────────────
  const [fieldValues, setFieldValues] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {}
    for (const field of requiredProfileFields) {
      init[field] = String(currentProfileValues[field] ?? '')
    }
    return init
  })

  // ── Upload state per document type ────────────────────────────────────────
  const [fileStates, setFileStates] = useState<Record<string, FileState | null>>(() => {
    const init: Record<string, FileState | null> = {}
    for (const doc of requiredDocuments) {
      init[doc] = null
    }
    return init
  })

  // ── Submission state ──────────────────────────────────────────────────────
  const [submitStatus, setSubmitStatus] = useState<'idle' | 'submitting' | 'success' | 'error'>('idle')
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [submissionId, setSubmissionId] = useState<string | null>(null)

  const fileInputRefs = useRef<Record<string, HTMLInputElement | null>>({})

  // ── Derived state ─────────────────────────────────────────────────────────
  const allFieldsFilled = requiredProfileFields.every(
    (field) => fieldValues[field]?.trim() !== '',
  )

  const allDocumentsUploaded = requiredDocuments.every(
    (doc) => fileStates[doc]?.status === 'done',
  )

  const canSubmit = allFieldsFilled && allDocumentsUploaded && submitStatus === 'idle'

  // ── File upload via XMLHttpRequest for progress tracking ─────────────────
  const uploadFile = useCallback(
    (documentType: string, file: File) => {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('documentType', documentType)

      setFileStates((prev) => ({
        ...prev,
        [documentType]: prev[documentType]
          ? { ...prev[documentType]!, status: 'uploading', progress: 0, errorMessage: null }
          : null,
      }))

      const xhr = new XMLHttpRequest()

      xhr.upload.addEventListener('progress', (e) => {
        if (e.lengthComputable) {
          const progress = Math.round((e.loaded / e.total) * 100)
          setFileStates((prev) => ({
            ...prev,
            [documentType]: prev[documentType]
              ? { ...prev[documentType]!, progress }
              : null,
          }))
        }
      })

      xhr.addEventListener('load', () => {
        if (xhr.status === 201) {
          let responseBody: { uploadId?: string } = {}
          try {
            responseBody = JSON.parse(xhr.responseText) as { uploadId?: string }
          } catch {
            // ignore
          }
          setFileStates((prev) => ({
            ...prev,
            [documentType]: prev[documentType]
              ? {
                  ...prev[documentType]!,
                  status:   'done',
                  progress: 100,
                  uploadId: responseBody.uploadId ?? null,
                }
              : null,
          }))
        } else {
          let errorMessage = 'Upload failed. Please try again.'
          try {
            const body = JSON.parse(xhr.responseText) as { code?: string; message?: string }
            if (xhr.status === 413) errorMessage = 'File is too large (max 10 MB).'
            else if (xhr.status === 415) errorMessage = 'File type not supported. Use PDF, JPEG, PNG, or WEBP.'
            else if (body.message) errorMessage = body.message
          } catch {
            // ignore
          }
          setFileStates((prev) => ({
            ...prev,
            [documentType]: prev[documentType]
              ? { ...prev[documentType]!, status: 'error', errorMessage }
              : null,
          }))
        }
      })

      xhr.addEventListener('error', () => {
        setFileStates((prev) => ({
          ...prev,
          [documentType]: prev[documentType]
            ? { ...prev[documentType]!, status: 'error', errorMessage: 'Network error. Please check your connection and try again.' }
            : null,
        }))
      })

      xhr.open('POST', `/api/verify/${rawToken}/upload`)
      xhr.send(formData)
    },
    [rawToken],
  )

  // ── File selection handler ────────────────────────────────────────────────
  const handleFileSelect = useCallback(
    (documentType: string, file: File) => {
      // Revoke previous preview URL to avoid memory leak
      const prev = fileStates[documentType]
      if (prev?.previewUrl) {
        URL.revokeObjectURL(prev.previewUrl)
      }

      // Create a preview URL for images and PDFs
      let previewUrl: string | null = null
      if (file.type.startsWith('image/') || file.type === 'application/pdf') {
        previewUrl = URL.createObjectURL(file)
      }

      // Set file as pending (not yet uploaded)
      setFileStates((prev) => ({
        ...prev,
        [documentType]: {
          file,
          uploadId:     null,
          progress:     0,
          status:       'pending',
          errorMessage: null,
          previewUrl,
        },
      }))

      // Auto-upload immediately after selection
      uploadFile(documentType, file)
    },
    [fileStates, uploadFile],
  )

  // ── Submit handler ────────────────────────────────────────────────────────
  const handleSubmit = useCallback(async () => {
    if (!canSubmit) return

    setSubmitStatus('submitting')
    setSubmitError(null)

    try {
      const res = await fetch(`/api/verify/${rawToken}/submit`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify(fieldValues),
      })

      const json = await res.json() as { ok?: boolean; submissionId?: string; code?: string }

      if (res.ok && json.ok) {
        setSubmitStatus('success')
        setSubmissionId(json.submissionId ?? null)
      } else if (res.status === 409) {
        // Already submitted
        setSubmitStatus('success')
      } else if (res.status === 422) {
        setSubmitStatus('error')
        setSubmitError('Some required items are missing. Please check and try again.')
      } else {
        setSubmitStatus('error')
        setSubmitError('Submission failed. Please try again.')
      }
    } catch {
      setSubmitStatus('error')
      setSubmitError('Network error. Please check your connection and try again.')
    }
  }, [canSubmit, rawToken, fieldValues])

  // ── Success screen ────────────────────────────────────────────────────────
  if (submitStatus === 'success') {
    return (
      <div className="px-6 py-10 flex flex-col items-center text-center gap-4">
        {/* Checkmark icon */}
        <div
          className="flex items-center justify-center rounded-full"
          style={{ width: 56, height: 56, background: '#f0fdf4', color: '#16a34a' }}
          aria-hidden="true"
        >
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <polyline points="20 6 9 17 4 12"/>
          </svg>
        </div>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 700, color: '#111827', margin: '0 0 8px' }}>
            Verification Submitted
          </h1>
          <p style={{ fontSize: 14, color: '#6b7280', margin: 0, lineHeight: 1.6, maxWidth: 380 }}>
            Your academic documents have been submitted successfully. Your profile is now waiting for admin verification.
          </p>
        </div>
        {submissionId && (
          <p style={{ fontSize: 11, color: '#9ca3af', fontFamily: 'monospace', margin: 0 }}>
            Reference: {submissionId}
          </p>
        )}
        <p style={{ fontSize: 12, color: '#9ca3af', margin: 0, maxWidth: 360, lineHeight: 1.6 }}>
          You will receive a notification when the review is complete.
        </p>
      </div>
    )
  }

  return (
    <div>
      {/* Card header */}
      <div
        className="px-6 py-5"
        style={{ borderBottom: '1px solid #E5E7EB', background: '#F8FAFC' }}
      >
        <div className="flex items-center justify-between gap-2 flex-wrap mb-1">
          <p style={{ fontSize: 11, fontWeight: 700, color: '#2563EB', textTransform: 'uppercase', letterSpacing: '0.07em', margin: 0 }}>
            Academic Verification
          </p>
          <span style={{ fontSize: 11, fontWeight: 600, color: '#475569', fontFamily: 'monospace', background: '#FFFFFF', border: '1px solid #E5E7EB', borderRadius: 6, padding: '2px 8px' }}>
            {requestReference}
          </span>
        </div>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: '#111827', margin: 0, lineHeight: 1.3 }}>
          {studentName ? `Hi ${studentName.split(' ')[0]},` : 'Complete Your Verification'}
        </h1>
        <p style={{ fontSize: 13.5, color: '#6B7280', margin: '6px 0 0', lineHeight: 1.5 }}>
          Upload the requested documents below without signing in. Link expires {expiresAtDisplay}.
        </p>
      </div>

      <div className="px-6 py-6 flex flex-col gap-6">

        {/* Student details (read-only) */}
        {(studentName || lifeFlowId || universityName || degree || department) && (
          <section
            className="rounded-xl p-4"
            style={{ background: '#F8FAFC', border: '1px solid #E5E7EB' }}
            aria-label="Student details"
          >
            <p style={{ fontSize: 11, fontWeight: 600, color: '#6B7280', textTransform: 'uppercase', letterSpacing: '0.07em', margin: '0 0 10px' }}>
              Student Identification
            </p>
            <div className="flex flex-col gap-2">
              {studentName && (
                <div className="flex justify-between items-start gap-4">
                  <span style={{ fontSize: 12, color: '#6B7280', flexShrink: 0 }}>Student</span>
                  <span style={{ fontSize: 13, color: '#111827', fontWeight: 600, textAlign: 'right' }}>{studentName}</span>
                </div>
              )}
              {lifeFlowId && (
                <div className="flex justify-between items-start gap-4">
                  <span style={{ fontSize: 12, color: '#6B7280', flexShrink: 0 }}>LifeFlow ID</span>
                  <span style={{ fontSize: 12.5, color: '#111827', fontWeight: 600, fontFamily: 'monospace', textAlign: 'right' }}>{lifeFlowId}</span>
                </div>
              )}
              {universityName && (
                <div className="flex justify-between items-start gap-4">
                  <span style={{ fontSize: 12, color: '#9ca3af', flexShrink: 0 }}>University</span>
                  <span style={{ fontSize: 13, color: '#111827', fontWeight: 500, textAlign: 'right' }}>{universityName}</span>
                </div>
              )}
              {degree && (
                <div className="flex justify-between items-start gap-4">
                  <span style={{ fontSize: 12, color: '#9ca3af', flexShrink: 0 }}>Degree</span>
                  <span style={{ fontSize: 13, color: '#111827', fontWeight: 500, textAlign: 'right' }}>{degree}</span>
                </div>
              )}
              {department && (
                <div className="flex justify-between items-start gap-4">
                  <span style={{ fontSize: 12, color: '#9ca3af', flexShrink: 0 }}>Department</span>
                  <span style={{ fontSize: 13, color: '#111827', fontWeight: 500, textAlign: 'right' }}>{department}</span>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Admin instructions */}
        {adminInstructions.trim() && (
          <section
            className="rounded-xl p-4"
            style={{ background: '#fffbeb', border: '1px solid #fde68a' }}
            aria-label="Admin instructions"
          >
            <p style={{ fontSize: 11, fontWeight: 600, color: '#92400e', textTransform: 'uppercase', letterSpacing: '0.07em', margin: '0 0 6px' }}>
              Instructions from Admin
            </p>
            <p style={{ fontSize: 13, color: '#78350f', margin: 0, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
              {adminInstructions}
            </p>
          </section>
        )}

        {/* Required profile fields */}
        {requiredProfileFields.length > 0 && (
          <section aria-label="Required profile fields">
            <p style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.07em', margin: '0 0 10px' }}>
              Profile Information
            </p>
            <div className="flex flex-col gap-4">
              {requiredProfileFields.map((field) => (
                <div key={field}>
                  <label
                    htmlFor={`field-${field}`}
                    style={{ display: 'block', fontSize: 13, fontWeight: 500, color: '#374151', marginBottom: 6 }}
                  >
                    {labelField(field)}
                    <span style={{ color: '#ef4444', marginLeft: 2 }}>*</span>
                  </label>
                  <input
                    id={`field-${field}`}
                    type="text"
                    value={fieldValues[field] ?? ''}
                    onChange={(e) =>
                      setFieldValues((prev) => ({ ...prev, [field]: e.target.value }))
                    }
                    placeholder={`Enter your ${labelField(field).toLowerCase()}`}
                    maxLength={500}
                    required
                    style={{
                      display:    'block',
                      width:      '100%',
                      padding:    '8px 12px',
                      fontSize:   14,
                      border:     '1px solid #d1d5db',
                      borderRadius: 8,
                      outline:    'none',
                      background: '#fff',
                      color:      '#111827',
                      boxSizing:  'border-box',
                    }}
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Required document uploads */}
        {requiredDocuments.length > 0 && (
          <section aria-label="Required documents">
            <p style={{ fontSize: 11, fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.07em', margin: '0 0 10px' }}>
              Required Documents
            </p>
            <div className="flex flex-col gap-4">
              {requiredDocuments.map((documentType) => {
                const state = fileStates[documentType]
                return (
                  <div key={documentType}>
                    <p style={{ fontSize: 13, fontWeight: 500, color: '#374151', margin: '0 0 6px' }}>
                      {labelDocument(documentType)}
                      <span style={{ color: '#ef4444', marginLeft: 2 }}>*</span>
                    </p>

                    {/* File input (hidden, triggered by button) */}
                    <input
                      ref={(el) => { fileInputRefs.current[documentType] = el }}
                      type="file"
                      accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
                      style={{ display: 'none' }}
                      onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (file) handleFileSelect(documentType, file)
                        // Reset input value so the same file can be re-selected
                        e.target.value = ''
                      }}
                    />

                    {/* Upload area */}
                    {!state || state.status === 'error' ? (
                      <div>
                        <button
                          type="button"
                          onClick={() => fileInputRefs.current[documentType]?.click()}
                          style={{
                            display:      'flex',
                            alignItems:   'center',
                            gap:          8,
                            padding:      '10px 16px',
                            border:       '1.5px dashed #d1d5db',
                            borderRadius: 8,
                            background:   '#fafafa',
                            color:        '#6b7280',
                            fontSize:     13,
                            cursor:       'pointer',
                            width:        '100%',
                            justifyContent: 'center',
                          }}
                        >
                          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                            <polyline points="17 8 12 3 7 8"/>
                            <line x1="12" y1="3" x2="12" y2="15"/>
                          </svg>
                          {state?.status === 'error' ? 'Try again' : 'Choose file'}
                        </button>
                        {state?.errorMessage && (
                          <p style={{ fontSize: 12, color: '#ef4444', margin: '4px 0 0' }}>
                            {state.errorMessage}
                          </p>
                        )}
                      </div>
                    ) : (
                      <div
                        style={{
                          border:       '1px solid #e5e7eb',
                          borderRadius: 8,
                          overflow:     'hidden',
                          background:   '#fafafa',
                        }}
                      >
                        {/* Image thumbnail preview or PDF preview link */}
                        {state.previewUrl && state.file.type.startsWith('image/') && (
                          <div style={{ padding: '8px 12px', borderBottom: '1px solid #f3f4f6' }}>
                            <img
                              src={state.previewUrl}
                              alt={`Preview of ${labelDocument(documentType)}`}
                              style={{
                                maxHeight:    140,
                                maxWidth:     '100%',
                                borderRadius: 4,
                                objectFit:    'contain',
                                display:      'block',
                              }}
                            />
                          </div>
                        )}
                        {state.previewUrl && state.file.type === 'application/pdf' && (
                          <div style={{ padding: '8px 12px', borderBottom: '1px solid #f3f4f6', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <span style={{ fontSize: 12, color: '#475569' }}>PDF document ready</span>
                            <a
                              href={state.previewUrl}
                              target="_blank"
                              rel="noreferrer"
                              style={{ fontSize: 12, fontWeight: 600, color: '#2563EB', textDecoration: 'underline' }}
                            >
                              Preview PDF
                            </a>
                          </div>
                        )}

                        {/* File info */}
                        <div
                          style={{
                            padding:     '10px 12px',
                            display:     'flex',
                            alignItems:  'center',
                            gap:         10,
                            justifyContent: 'space-between',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                            {/* File icon */}
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke={state.status === 'done' ? '#16a34a' : '#6b7280'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
                              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                              <polyline points="14 2 14 8 20 8"/>
                            </svg>
                            <div style={{ minWidth: 0 }}>
                              <p style={{ fontSize: 13, color: '#111827', margin: 0, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                {state.file.name}
                              </p>
                              <p style={{ fontSize: 11, color: '#9ca3af', margin: 0 }}>
                                {(state.file.size / 1024 / 1024).toFixed(2)} MB
                              </p>
                            </div>
                          </div>

                          {/* Status indicator / replace button */}
                          {state.status === 'done' ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <span style={{ fontSize: 12, color: '#16a34a', fontWeight: 500 }}>✓ Uploaded</span>
                              <button
                                type="button"
                                onClick={() => fileInputRefs.current[documentType]?.click()}
                                style={{
                                  fontSize:     11,
                                  color:        '#2563eb',
                                  background:   'none',
                                  border:       'none',
                                  cursor:       'pointer',
                                  padding:      '2px 6px',
                                  borderRadius: 4,
                                }}
                              >
                                Replace
                              </button>
                            </div>
                          ) : (
                            <span style={{ fontSize: 12, color: '#6b7280' }}>
                              {state.status === 'uploading' ? `${state.progress}%` : 'Processing…'}
                            </span>
                          )}
                        </div>

                        {/* Progress bar */}
                        {(state.status === 'uploading' || state.status === 'pending') && (
                          <div style={{ background: '#e5e7eb', height: 3 }}>
                            <div
                              style={{
                                height:     '100%',
                                width:      `${state.progress}%`,
                                background: '#2563eb',
                                transition: 'width 0.1s ease',
                              }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </section>
        )}

        {/* Submit error */}
        {submitStatus === 'error' && submitError && (
          <div
            className="rounded-lg p-3"
            style={{ background: '#fef2f2', border: '1px solid #fecaca' }}
            role="alert"
          >
            <p style={{ fontSize: 13, color: '#dc2626', margin: 0 }}>{submitError}</p>
          </div>
        )}

        {/* Submit button */}
        <button
          type="button"
          onClick={handleSubmit}
          disabled={!canSubmit}
          style={{
            width:        '100%',
            padding:      '12px 24px',
            borderRadius: 10,
            fontSize:     15,
            fontWeight:   600,
            border:       'none',
            cursor:       canSubmit ? 'pointer' : 'not-allowed',
            background:   canSubmit ? '#2563eb' : '#93c5fd',
            color:        '#ffffff',
            transition:   'background 0.15s',
          }}
        >
          {submitStatus === 'submitting' ? 'Submitting…' : 'Submit Verification'}
        </button>

        {/* Hint text */}
        {(!allDocumentsUploaded || !allFieldsFilled) && (
          <p style={{ fontSize: 12, color: '#9ca3af', textAlign: 'center', margin: '-10px 0 0' }}>
            {!allDocumentsUploaded && !allFieldsFilled
              ? 'Please upload all required documents and fill in all required fields.'
              : !allDocumentsUploaded
              ? 'Please upload all required documents.'
              : 'Please fill in all required fields.'}
          </p>
        )}

      </div>

      {/* Expiry notice */}
      <div
        style={{
          borderTop:  '1px solid rgba(0,0,0,0.07)',
          padding:    '12px 24px',
          textAlign:  'center',
        }}
      >
        <p style={{ fontSize: 11, color: '#9ca3af', margin: 0 }}>
          This link expires 24 hours after it was sent.
          Request ID: <span style={{ fontFamily: 'monospace' }}>{requestId}</span>
        </p>
      </div>
    </div>
  )
}
