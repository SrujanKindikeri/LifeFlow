'use client'

import { useEffect, useState } from 'react'
import {
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileText,
  GraduationCap,
  Lock,
  Plus,
  ShieldAlert,
  Trash2,
  Upload,
  UserCheck,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import {
  INDIAN_STATES_AND_UTS,
  INSTITUTION_TYPE_OPTIONS,
} from '@/lib/academic/constants'
import type {
  AcademicProfileItem,
  IdCardDocMeta,
  IndianInstitutionItem,
  InstitutionType,
} from './types'

const STEP_LABELS = ['Institution', 'Student Details', 'Academic Structure', 'Student ID (Optional)']

export function AcademicOnboarding({
  initialProfile,
  initialIdCards,
  legacyPrefill,
  userName,
  onCompleted,
}: {
  initialProfile: AcademicProfileItem | null
  initialIdCards: { front: IdCardDocMeta | null; back: IdCardDocMeta | null }
  legacyPrefill?: Partial<AcademicProfileItem> | null
  userName?: string
  onCompleted: () => Promise<void>
}) {
  const { success, error: toastError } = useToast()
  const [step, setStep] = useState<number>(initialProfile?.onboardingStep && initialProfile.onboardingStep >= 1 && initialProfile.onboardingStep <= 4 ? initialProfile.onboardingStep : 1)
  const [saving, setSaving] = useState(false)

  // Institution search state
  const [searchQ, setSearchQ] = useState('')
  const [filterState, setFilterState] = useState(initialProfile?.state || '')
  const [filterType, setFilterType] = useState('')
  const [directoryResults, setDirectoryResults] = useState<IndianInstitutionItem[]>([])
  const [searching, setSearching] = useState(false)
  const [manualMode, setManualMode] = useState(Boolean(initialProfile?.isManualInstitution))
  const [manualCity, setManualCity] = useState(initialProfile?.city || '')

  // ID cards state
  const [idCards, setIdCards] = useState(initialIdCards)
  const [uploadingSide, setUploadingSide] = useState<'front' | 'back' | null>(null)

  const currentYear = new Date().getFullYear()
  const [form, setForm] = useState({
    country: initialProfile?.country || 'India',
    state: initialProfile?.state || '',
    city: initialProfile?.city || '',
    directoryInstitutionId: initialProfile?.directoryInstitutionId || '',
    parentUniversityId: initialProfile?.parentUniversityId || '',
    institutionType: (initialProfile?.institutionType || 'state_university') as InstitutionType,
    universityName: initialProfile?.universityName || legacyPrefill?.universityName || '',
    collegeName: initialProfile?.collegeName || '',
    campus: initialProfile?.campus || '',
    isManualInstitution: Boolean(initialProfile?.isManualInstitution),
    institutionVerified: Boolean(initialProfile?.institutionVerified),

    fullName: initialProfile?.fullName || userName || '',
    enrollmentNumber: initialProfile?.enrollmentNumber || legacyPrefill?.enrollmentNumber || '',
    degree: initialProfile?.degree || legacyPrefill?.degree || 'B.Tech',
    department: initialProfile?.department || legacyPrefill?.department || '',
    branch: initialProfile?.branch || '',
    specialization: initialProfile?.specialization || '',
    admissionYear: String(initialProfile?.admissionYear || currentYear),
    expectedGraduationYear: String(initialProfile?.expectedGraduationYear || currentYear + 4),

    academicYear: initialProfile?.academicYear || legacyPrefill?.academicYear || `${currentYear}-${String((currentYear + 1) % 100).padStart(2, '0')}`,
    currentSemester: initialProfile?.currentSemester || legacyPrefill?.currentSemester || 'Semester 1',
    sectionOrBatch: initialProfile?.sectionOrBatch || '',
    studentStatus: initialProfile?.studentStatus || 'active',
    gradingSystem: initialProfile?.gradingSystem || 'cgpa_10',
    maxGpaScale: String(initialProfile?.maxGpaScale || legacyPrefill?.maxGpaScale || 10),
    attendanceTargetPercent: String(initialProfile?.attendanceTargetPercent || legacyPrefill?.attendanceTargetPercent || 75),
  })

  useEffect(() => {
    let active = true
    const t = setTimeout(async () => {
      setSearching(true)
      try {
        const params = new URLSearchParams()
        if (searchQ.trim()) params.set('q', searchQ.trim())
        if (filterState) params.set('state', filterState)
        if (filterType) params.set('type', filterType)
        const res = await fetch(`/api/academic/institutions?${params.toString()}`)
        if (!res.ok) return
        const data = await res.json()
        if (active) setDirectoryResults(data.institutions ?? [])
      } finally {
        if (active) setSearching(false)
      }
    }, 200)
    return () => {
      active = false
      clearTimeout(t)
    }
  }, [searchQ, filterState, filterType])

  function selectDirectoryInstitution(inst: IndianInstitutionItem) {
    const isCollege = inst.type === 'affiliated_college' || inst.type === 'autonomous_college'
    setManualMode(inst.verificationStatus === 'manual_unverified')
    setForm((p) => ({
      ...p,
      country: inst.country || 'India',
      state: inst.state,
      city: inst.city || '',
      directoryInstitutionId: inst._id,
      parentUniversityId: inst.affiliatedUniversityId || '',
      institutionType: inst.type,
      universityName: isCollege ? (inst.affiliatedUniversityName || inst.name) : inst.name,
      collegeName: isCollege ? inst.name : '',
      isManualInstitution: inst.verificationStatus === 'manual_unverified',
      institutionVerified: inst.verificationStatus !== 'manual_unverified',
    }))
  }

  async function saveManualInstitution() {
    if (!form.universityName.trim() || !form.state.trim()) {
      return toastError('Please enter State/UT and University or College name')
    }
    setSaving(true)
    try {
      const targetName = form.collegeName.trim() || form.universityName.trim()
      const res = await fetch('/api/academic/institutions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: targetName,
          type: form.institutionType,
          state: form.state,
          city: manualCity.trim(),
          affiliatedUniversityName: form.collegeName.trim() ? form.universityName.trim() : '',
        }),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to register institution')
      setForm((p) => ({
        ...p,
        directoryInstitutionId: d.institution._id,
        city: manualCity.trim(),
        isManualInstitution: true,
        institutionVerified: false,
      }))
      success(d.duplicate ? 'Matched existing directory record' : 'Manual institution saved (marked as Unverified)')
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save manual institution')
    } finally {
      setSaving(false)
    }
  }

  function validateStep(currentStep: number): string | null {
    if (currentStep === 1) {
      if (!form.state.trim()) return 'Please select your State / Union Territory'
      if (!form.universityName.trim()) return 'Please select or enter your University name'
    }
    if (currentStep === 2) {
      if (!form.fullName.trim()) return 'Full name is required'
      if (!form.enrollmentNumber.trim()) return 'Student ID / Enrollment number is required'
      if (!form.degree.trim()) return 'Degree / Program is required'
      if (!form.department.trim()) return 'Department is required'
      const adm = Number(form.admissionYear)
      const grad = Number(form.expectedGraduationYear)
      if (!adm || !grad || grad < adm) return 'Expected graduation year must be on or after admission year'
    }
    if (currentStep === 3) {
      if (!form.academicYear.trim()) return 'Academic year is required'
      if (!form.currentSemester.trim()) return 'Current semester / term is required'
    }
    return null
  }

  async function saveProgress(nextStep: number, finalize = false) {
    const err = validateStep(step)
    if (err) {
      toastError(err)
      return
    }
    setSaving(true)
    try {
      const payload = {
        ...form,
        directoryInstitutionId: form.directoryInstitutionId || null,
        parentUniversityId: form.parentUniversityId || null,
        admissionYear: Number(form.admissionYear),
        expectedGraduationYear: Number(form.expectedGraduationYear),
        maxGpaScale: Number(form.maxGpaScale) || 10,
        attendanceTargetPercent: Number(form.attendanceTargetPercent) || 75,
        onboardingStep: nextStep,
        onboardingCompleted: finalize,
      }
      const res = await fetch('/api/academic/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const d = await res.json()
      if (!res.ok) throw new Error(d.error || 'Failed to save profile')
      if (finalize) {
        success('Academic Profile created! Opening Academic Workspace…')
        await onCompleted()
      } else {
        setStep(nextStep)
        success('Progress saved')
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to save profile')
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
      setIdCards((prev) => ({
        ...prev,
        [side]: {
          _id: d.document.id,
          title: d.document.title,
          originalFilename: d.document.originalFilename,
          mimeType: d.document.mimeType,
          extension: d.document.extension,
          sizeBytes: d.document.sizeBytes,
        },
      }))
      success(`ID Card (${side}) encrypted and saved to Document Vault`)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'ID card upload failed')
    } finally {
      setUploadingSide(null)
    }
  }

  async function handleIdDelete(side: 'front' | 'back') {
    setUploadingSide(side)
    try {
      const res = await fetch(`/api/academic/profile/id-card?side=${side}`, { method: 'DELETE' })
      if (!res.ok) throw new Error('Delete failed')
      setIdCards((prev) => ({ ...prev, [side]: null }))
      success(`Removed ${side} ID card from Vault`)
    } catch {
      toastError('Failed to remove ID card')
    } finally {
      setUploadingSide(null)
    }
  }

  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-5 py-2">
      {/* Header + Progress */}
      <div className="glass rounded-3xl p-6 flex flex-col gap-4">
        <div className="flex items-start justify-between gap-4 flex-wrap">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-indigo-500/15 text-indigo-600 flex items-center justify-center">
              <GraduationCap size={22} />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight" style={{ color: 'var(--text-primary)' }}>
                {initialProfile && !initialProfile.onboardingCompleted
                  ? 'Continue Academic Profile Setup'
                  : 'Set Up Your Academic Profile'}
              </h1>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                Personalize your university, semester, grading system, and academic workspace across Web, Desktop &amp; Android.
              </p>
            </div>
          </div>
          <span className="text-xs font-semibold px-3 py-1 rounded-full bg-indigo-500/10 text-indigo-600">
            Step {step} of 4
          </span>
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-4 gap-2">
          {STEP_LABELS.map((label, idx) => {
            const num = idx + 1
            const active = num === step
            const done = num < step
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  if (num <= step) setStep(num)
                }}
                className={cn(
                  'text-left px-3 py-2 rounded-xl border text-xs transition-all',
                  active
                    ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-700 font-semibold'
                    : done
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700'
                      : 'bg-black/[0.02] border-black/10 opacity-70',
                )}
              >
                <div className="text-[10px] uppercase tracking-wide opacity-75">Step {num}</div>
                <div className="truncate">{label}</div>
              </button>
            )
          })}
        </div>
      </div>

      {/* Step 1: Institution Selection (India) */}
      {step === 1 && (
        <div className="glass rounded-3xl p-6 flex flex-col gap-4">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
              <Building2 size={16} /> Select Your Institution (India Directory)
            </h2>
            <button
              type="button"
              onClick={() => {
                setManualMode((m) => !m)
                setForm((p) => ({ ...p, isManualInstitution: !manualMode, institutionVerified: false }))
              }}
              className="text-xs font-semibold text-indigo-600 hover:underline flex items-center gap-1"
            >
              <Plus size={13} /> {manualMode ? 'Search Official Directory' : 'Institution missing? Enter manually'}
            </button>
          </div>

          {!manualMode ? (
            <>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="relative">
                  <GlassInput
                    label="Search University / College / City"
                    value={searchQ}
                    onChange={(e) => setSearchQ(e.target.value)}
                    placeholder="e.g. Delhi, IIT, Anna, Pune..."
                  />
                </div>
                <GlassSelect
                  label="State / Union Territory"
                  value={filterState}
                  onChange={(v) => {
                    setFilterState(v)
                    if (v) setForm((p) => ({ ...p, state: v }))
                  }}
                  options={[
                    { value: '', label: 'All States & UTs (36)' },
                    ...INDIAN_STATES_AND_UTS.map((s) => ({ value: s, label: s })),
                  ]}
                />
                <GlassSelect
                  label="Institution Type"
                  value={filterType}
                  onChange={setFilterType}
                  options={[
                    { value: '', label: 'All Institution Types' },
                    ...INSTITUTION_TYPE_OPTIONS,
                  ]}
                />
              </div>

              <div className="max-h-60 overflow-y-auto flex flex-col gap-2 pr-1">
                {searching ? (
                  <p className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>Searching directory…</p>
                ) : directoryResults.length === 0 ? (
                  <div className="text-xs py-4 text-center" style={{ color: 'var(--text-muted)' }}>
                    No matching institutions found. Use &ldquo;Enter manually&rdquo; above to add yours.
                  </div>
                ) : (
                  directoryResults.map((inst) => {
                    const selected = form.directoryInstitutionId === inst._id
                    const isManual = inst.verificationStatus === 'manual_unverified'
                    return (
                      <button
                        key={inst._id}
                        type="button"
                        onClick={() => selectDirectoryInstitution(inst)}
                        className={cn(
                          'w-full text-left px-3.5 py-2.5 rounded-2xl border transition-all flex items-center justify-between gap-3',
                          selected
                            ? 'bg-indigo-500/15 border-indigo-500/50'
                            : 'bg-black/[0.02] border-black/10 hover:bg-black/[0.04]',
                        )}
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold truncate" style={{ color: 'var(--text-primary)' }}>
                            {inst.name} {inst.shortName ? `(${inst.shortName})` : ''}
                          </div>
                          <div className="text-[11px] mt-0.5 truncate" style={{ color: 'var(--text-muted)' }}>
                            {inst.city ? `${inst.city}, ` : ''}{inst.state} · {inst.type.replace(/_/g, ' ')}
                            {inst.affiliatedUniversityName ? ` · Affiliated to ${inst.affiliatedUniversityName}` : ''}
                          </div>
                        </div>
                        <span
                          className={cn(
                            'text-[10px] px-2 py-0.5 rounded-full shrink-0 font-semibold',
                            isManual
                              ? 'bg-amber-500/15 text-amber-700'
                              : 'bg-emerald-500/15 text-emerald-700',
                          )}
                        >
                          {inst.verificationStatus === 'official_ugc'
                            ? 'UGC Record'
                            : inst.verificationStatus === 'official_aishe'
                              ? 'AISHE Record'
                              : inst.verificationStatus === 'admin_verified'
                                ? 'Verified'
                                : 'Manual (Unverified)'}
                        </span>
                      </button>
                    )
                  })
                )}
              </div>
            </>
          ) : (
            <div className="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/25 flex flex-col gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-800">
                <ShieldAlert size={15} /> Manual Entry — Marked as Unverified (never claims official UGC/AISHE recognition)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <GlassSelect
                  label="State / Union Territory *"
                  value={form.state}
                  onChange={(v) => setForm((p) => ({ ...p, state: v }))}
                  options={[
                    { value: '', label: 'Select State / UT' },
                    ...INDIAN_STATES_AND_UTS.map((s) => ({ value: s, label: s })),
                  ]}
                />
                <GlassInput label="City" value={manualCity} onChange={(e) => setManualCity(e.target.value)} placeholder="e.g. Bengaluru" />
              </div>
              <GlassButton size="sm" variant="secondary" loading={saving} onClick={saveManualInstitution}>
                Save Manual Institution to Directory
              </GlassButton>
            </div>
          )}

          {/* Selected / Editable Institution Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-black/10">
            <GlassInput
              label="Country"
              value={form.country}
              onChange={(e) => setForm((p) => ({ ...p, country: e.target.value }))}
            />
            <GlassSelect
              label="State / Union Territory *"
              value={form.state}
              onChange={(v) => setForm((p) => ({ ...p, state: v }))}
              options={[
                { value: '', label: 'Select State / UT' },
                ...INDIAN_STATES_AND_UTS.map((s) => ({ value: s, label: s })),
              ]}
            />
            <GlassSelect
              label="Institution Type"
              value={form.institutionType}
              onChange={(v) => setForm((p) => ({ ...p, institutionType: v as InstitutionType }))}
              options={INSTITUTION_TYPE_OPTIONS}
            />
            <GlassInput
              label="University Name *"
              value={form.universityName}
              onChange={(e) => setForm((p) => ({ ...p, universityName: e.target.value }))}
              placeholder="e.g. Savitribai Phule Pune University"
            />
            <GlassInput
              label="College / Institute Name (if affiliated/autonomous)"
              value={form.collegeName}
              onChange={(e) => setForm((p) => ({ ...p, collegeName: e.target.value }))}
              placeholder="Optional for university main campus"
            />
            <GlassInput
              label="Campus (optional)"
              value={form.campus}
              onChange={(e) => setForm((p) => ({ ...p, campus: e.target.value }))}
              placeholder="e.g. Main Campus / North Campus"
            />
          </div>
        </div>
      )}

      {/* Step 2: Student Information */}
      {step === 2 && (
        <div className="glass rounded-3xl p-6 flex flex-col gap-4">
          <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <UserCheck size={16} /> Student Information
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput
              label="Full Name *"
              value={form.fullName}
              onChange={(e) => setForm((p) => ({ ...p, fullName: e.target.value }))}
              placeholder="Student full name"
            />
            <GlassInput
              label="Student ID / Enrollment Number *"
              value={form.enrollmentNumber}
              onChange={(e) => setForm((p) => ({ ...p, enrollmentNumber: e.target.value }))}
              placeholder="e.g. 24BCE1042"
            />
            <GlassInput
              label="Degree *"
              value={form.degree}
              onChange={(e) => setForm((p) => ({ ...p, degree: e.target.value }))}
              placeholder="e.g. B.Tech, B.Sc, MBA, MBBS"
            />
            <GlassInput
              label="Department *"
              value={form.department}
              onChange={(e) => setForm((p) => ({ ...p, department: e.target.value }))}
              placeholder="e.g. Computer Science & Engineering"
            />
            <GlassInput
              label="Branch (optional)"
              value={form.branch}
              onChange={(e) => setForm((p) => ({ ...p, branch: e.target.value }))}
              placeholder="e.g. CSE"
            />
            <GlassInput
              label="Specialization (optional)"
              value={form.specialization}
              onChange={(e) => setForm((p) => ({ ...p, specialization: e.target.value }))}
              placeholder="e.g. AI & Machine Learning"
            />
            <GlassInput
              label="Admission Year *"
              type="number"
              value={form.admissionYear}
              onChange={(e) => setForm((p) => ({ ...p, admissionYear: e.target.value }))}
            />
            <GlassInput
              label="Expected Graduation Year *"
              type="number"
              value={form.expectedGraduationYear}
              onChange={(e) => setForm((p) => ({ ...p, expectedGraduationYear: e.target.value }))}
            />
          </div>
        </div>
      )}

      {/* Step 3: Academic Structure & Grading */}
      {step === 3 && (
        <div className="glass rounded-3xl p-6 flex flex-col gap-4">
          <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
            <FileText size={16} /> Academic Year, Term &amp; Grading System
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <GlassInput
              label="Academic Year *"
              value={form.academicYear}
              onChange={(e) => setForm((p) => ({ ...p, academicYear: e.target.value }))}
              placeholder="e.g. 2026-27"
            />
            <GlassInput
              label="Current Semester / Term *"
              value={form.currentSemester}
              onChange={(e) => setForm((p) => ({ ...p, currentSemester: e.target.value }))}
              placeholder="e.g. Semester 3, Trimester 2, Year 2"
            />
            <GlassInput
              label="Section / Batch (optional)"
              value={form.sectionOrBatch}
              onChange={(e) => setForm((p) => ({ ...p, sectionOrBatch: e.target.value }))}
              placeholder="e.g. Section A / Batch B2"
            />
            <GlassSelect
              label="Student Status"
              value={form.studentStatus}
              onChange={(v) => setForm((p) => ({ ...p, studentStatus: v as AcademicProfileItem['studentStatus'] }))}
              options={[
                { value: 'active', label: 'Active Student' },
                { value: 'on_leave', label: 'On Academic Leave' },
                { value: 'graduated', label: 'Graduated' },
                { value: 'alumni', label: 'Alumni' },
              ]}
            />
            <GlassSelect
              label="Grading System"
              value={form.gradingSystem}
              onChange={(v) => {
                const gs = v as AcademicProfileItem['gradingSystem']
                setForm((p) => ({
                  ...p,
                  gradingSystem: gs,
                  maxGpaScale: gs === 'cgpa_4' ? '4' : gs === 'percentage' ? '100' : '10',
                }))
              }}
              options={[
                { value: 'cgpa_10', label: '10-Point CGPA (UGC / IIT / VTU / SPPU)' },
                { value: 'cgpa_4', label: '4-Point GPA Scale' },
                { value: 'percentage', label: 'Percentage (0–100%)' },
                { value: 'letter_grade', label: 'Letter Grade System' },
                { value: 'custom', label: 'Custom Scale' },
              ]}
            />
            <div className="grid grid-cols-2 gap-2">
              <GlassInput
                label="Max GPA / Score Scale"
                type="number"
                value={form.maxGpaScale}
                onChange={(e) => setForm((p) => ({ ...p, maxGpaScale: e.target.value }))}
              />
              <GlassInput
                label="Attendance Target %"
                type="number"
                value={form.attendanceTargetPercent}
                onChange={(e) => setForm((p) => ({ ...p, attendanceTargetPercent: e.target.value }))}
              />
            </div>
          </div>
        </div>
      )}

      {/* Step 4: Optional Student ID Card Upload */}
      {step === 4 && (
        <div className="glass rounded-3xl p-6 flex flex-col gap-4">
          <div className="flex items-start justify-between gap-2 flex-wrap">
            <div>
              <h2 className="text-sm font-bold flex items-center gap-2" style={{ color: 'var(--text-primary)' }}>
                <Lock size={16} /> Student ID Card (Optional — Encrypted in Document Vault)
              </h2>
              <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
                Supports JPG, JPEG, PNG, and PDF. Files are AES-256-GCM encrypted in your private Secure Document Vault. Uploading is optional and does not perform automated identity verification.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(['front', 'back'] as const).map((side) => {
              const doc = idCards[side]
              const isBusy = uploadingSide === side
              return (
                <div key={side} className="rounded-2xl p-4 bg-black/[0.03] border border-black/10 flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold capitalize">ID Card — {side}</span>
                    {doc && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 font-semibold">
                        In Vault
                      </span>
                    )}
                  </div>

                  {doc ? (
                    <div className="flex flex-col gap-2">
                      {doc.mimeType.startsWith('image/') ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`/api/academic/profile/id-card?side=${side}&mode=inline&t=${encodeURIComponent(doc._id)}`}
                          alt={`Student ID ${side}`}
                          className="w-full h-32 object-cover rounded-xl border border-black/10"
                        />
                      ) : (
                        <a
                          href={`/api/academic/profile/id-card?side=${side}&mode=inline`}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs text-indigo-600 underline truncate"
                        >
                          Preview PDF: {doc.originalFilename}
                        </a>
                      )}
                      <div className="flex items-center justify-between gap-2">
                        <label className="text-xs font-semibold text-indigo-600 cursor-pointer hover:underline">
                          {isBusy ? 'Uploading…' : 'Replace'}
                          <input
                            type="file"
                            accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                            className="hidden"
                            disabled={isBusy}
                            onChange={(e) => void handleIdUpload(side, e.target.files?.[0])}
                          />
                        </label>
                        <button
                          type="button"
                          onClick={() => void handleIdDelete(side)}
                          className="text-xs text-red-500 flex items-center gap-1"
                        >
                          <Trash2 size={12} /> Remove
                        </button>
                      </div>
                    </div>
                  ) : (
                    <label className="flex flex-col items-center justify-center gap-2 py-6 rounded-xl border border-dashed border-black/20 cursor-pointer hover:bg-black/[0.02]">
                      <Upload size={18} className="text-indigo-600" />
                      <span className="text-xs font-medium" style={{ color: 'var(--text-muted)' }}>
                        {isBusy ? 'Encrypting & Uploading…' : `Upload ${side} (JPG/PNG/PDF)`}
                      </span>
                      <input
                        type="file"
                        accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf"
                        className="hidden"
                        disabled={isBusy}
                        onChange={(e) => void handleIdUpload(side, e.target.files?.[0])}
                      />
                    </label>
                  )}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* Navigation Footer */}
      <div className="flex items-center justify-between gap-3">
        <GlassButton
          variant="secondary"
          disabled={step === 1 || saving}
          onClick={() => setStep((s) => Math.max(1, s - 1))}
        >
          <ChevronLeft size={15} /> Back
        </GlassButton>
        <div className="flex items-center gap-2">
          <GlassButton variant="secondary" loading={saving} onClick={() => void saveProgress(step, false)}>
            Save Draft
          </GlassButton>
          {step < 4 ? (
            <GlassButton variant="primary" loading={saving} onClick={() => void saveProgress(step + 1, false)}>
              Save &amp; Continue <ChevronRight size={15} />
            </GlassButton>
          ) : (
            <GlassButton variant="primary" loading={saving} onClick={() => void saveProgress(4, true)}>
              <CheckCircle2 size={15} /> Complete Setup &amp; Enter Academic
            </GlassButton>
          )}
        </div>
      </div>
    </div>
  )
}
