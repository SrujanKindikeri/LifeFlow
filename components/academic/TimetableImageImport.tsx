'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Bell,
  Clock,
  Download,
  Image as ImageIcon,
  Maximize2,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { GlassInput, GlassSelect } from '@/components/ui/GlassInput'
import { Modal } from '@/components/ui/Modal'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { detectTimetableConflicts, ORDERED_WEEKDAYS, timeToMinutes, type TimetableClassType } from '@/lib/academic/timetable'
import type { TimetableEntryItem } from './WeeklyTimetableGrid'

interface SavedTimetableImage {
  _id: string
  filename: string
  mimeType: string
  sizeBytes: number
  academicTerm?: string
  aiProvider: string
  aiStatus: 'extracted' | 'needs_review' | 'failed'
  aiWarnings: string[]
  extractedCount: number
  confirmedAt?: string | null
  createdAt: string
}

export interface DraftExtractedEntry {
  tempId: string
  dayOfWeek: number
  dayName: string
  startTime: string
  endTime: string
  subjectCode: string
  subjectName: string
  roomNumber: string
  facultyName: string
  credits: number | null
  classType: TimetableClassType
  groupCode: string
  academicTerm: string
  dateRange: string
  confidence: number
  needsReview: boolean
  reviewReason: string
}

function formatDuration(mins: number): string {
  const m = Math.max(0, Math.round(mins))
  const h = Math.floor(m / 60)
  const r = m % 60
  if (h === 0) return `${r}m`
  if (r === 0) return `${h}h`
  return `${h}h ${r}m`
}

export function TimetableImageImport({
  semesterId,
  entries,
  onScheduleSaved,
  onOpenAddClass,
  onOpenClearAll,
}: {
  semesterId?: string
  entries: TimetableEntryItem[]
  onScheduleSaved: () => Promise<void>
  onOpenAddClass?: () => void
  onOpenClearAll?: () => void
}) {
  const { success, error: toastError } = useToast()
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)

  const [savedImage, setSavedImage] = useState<SavedTimetableImage | null>(null)
  const [imageVersion, setImageVersion] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [replaceMode, setReplaceMode] = useState(false)
  const [pendingFile, setPendingFile] = useState<File | null>(null)
  const [pendingPreviewUrl, setPendingPreviewUrl] = useState<string | null>(null)

  // Original image viewer controls
  const [showImageCard, setShowImageCard] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [fullscreenOpen, setFullscreenOpen] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deletingImage, setDeletingImage] = useState(false)

  // Editable AI confirmation modal
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [draftEntries, setDraftEntries] = useState<DraftExtractedEntry[]>([])
  const [aiWarnings, setAiWarnings] = useState<string[]>([])
  const [aiStatusLabel, setAiStatusLabel] = useState('')
  const [replaceExistingOnSave, setReplaceExistingOnSave] = useState(true)
  const [confirming, setConfirming] = useState(false)

  // Daily view & live countdown
  const [viewMode, setViewMode] = useState<'today' | 'daily'>('today')
  const [selectedDay, setSelectedDay] = useState<number>(() => new Date().getDay())
  const [nowMinutes, setNowMinutes] = useState<number>(() => {
    const d = new Date()
    return d.getHours() * 60 + d.getMinutes()
  })

  // Notification preferences
  const [notifOpen, setNotifOpen] = useState(false)
  const [classReminders, setClassReminders] = useState(true)
  const [reminderMinutes, setReminderMinutes] = useState('60')
  const [dailySummary, setDailySummary] = useState(true)
  const [changeAlerts, setChangeAlerts] = useState(true)
  const [savingNotif, setSavingNotif] = useState(false)

  useEffect(() => {
    const timer = setInterval(() => {
      const d = new Date()
      setNowMinutes(d.getHours() * 60 + d.getMinutes())
    }, 30_000)
    return () => clearInterval(timer)
  }, [])

  const loadSavedImage = useCallback(async () => {
    try {
      const qs = semesterId ? `?semesterId=${encodeURIComponent(semesterId)}` : ''
      const res = await fetch(`/api/academic/timetable/image${qs}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      setSavedImage(data.image ?? null)
    } catch {
      // ignore offline
    }
  }, [semesterId])

  useEffect(() => {
    void loadSavedImage()
  }, [loadSavedImage])

  const clearPendingFile = useCallback(() => {
    setPendingPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
    setPendingFile(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }, [])

  const handleFileSelected = (file: File | undefined) => {
    if (!file) return
    const ext = file.name.split('.').pop()?.toLowerCase() ?? ''
    if (!['png', 'jpg', 'jpeg', 'webp', 'pdf'].includes(ext)) {
      toastError('Please upload a PNG, JPG, JPEG, WEBP, or PDF timetable file.')
      return
    }
    setPendingPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return ext === 'pdf' ? null : URL.createObjectURL(file)
    })
    setPendingFile(file)
  }

  const scanPendingTimetable = async (fileToScan?: File, isReplace = replaceMode) => {
    const file = fileToScan ?? pendingFile
    if (!file) return

    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', file)
      if (semesterId) fd.append('semesterId', semesterId)
      if (isReplace) fd.append('replace', 'true')

      const res = await fetch('/api/academic/timetable/image', {
        method: 'POST',
        body: fd,
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to upload timetable image')

      setSavedImage(data.image ?? null)
      setImageVersion((v) => v + 1)
      setShowImageCard(true)
      clearPendingFile()

      if (data.duplicate) {
        toastError('This exact timetable image is already uploaded. Use Replace to re-upload or re-extract.')
        return
      }

      const extracted: DraftExtractedEntry[] = Array.isArray(data.extractedEntries)
        ? data.extractedEntries
        : []
      setDraftEntries(extracted)
      setAiWarnings(Array.isArray(data.warnings) ? data.warnings : [])
      setAiStatusLabel(
        data.aiStatus === 'extracted'
          ? `Extracted ${extracted.length} class slots (${data.aiProvider})`
          : data.aiStatus === 'failed' || extracted.length === 0
            ? `Extraction failed — 0 classes detected (${data.aiProvider})`
            : `Needs review · ${extracted.length} class slots detected (${data.aiProvider})`,
      )
      setConfirmOpen(true)
      if (data.aiStatus === 'failed' || extracted.length === 0) {
        toastError('Could not extract classes automatically. Your image is preserved—click Retry Scan or add classes manually.')
      } else {
        success('Timetable scanned. Review extracted classes before saving.')
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Scan failed')
    } finally {
      setUploading(false)
      setReplaceMode(false)
    }
  }

  const retryScan = async (targetImageId?: string) => {
    const id = targetImageId ?? savedImage?._id
    if (!id || uploading) return
    setUploading(true)
    try {
      const res = await fetch('/api/academic/timetable/image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ imageId: id, retry: true }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Retry scan failed')

      setSavedImage(data.image ?? savedImage)
      const extracted: DraftExtractedEntry[] = Array.isArray(data.extractedEntries)
        ? data.extractedEntries
        : []
      setDraftEntries(extracted)
      setAiWarnings(Array.isArray(data.warnings) ? data.warnings : [])
      setAiStatusLabel(
        data.aiStatus === 'extracted'
          ? `Extracted ${extracted.length} class slots (${data.aiProvider})`
          : data.aiStatus === 'failed' || extracted.length === 0
            ? `Extraction failed — 0 classes detected (${data.aiProvider})`
            : `Needs review · ${extracted.length} class slots detected (${data.aiProvider})`,
      )
      setConfirmOpen(true)
      if (data.aiStatus === 'failed' || extracted.length === 0) {
        toastError('Retry finished with 0 detected classes. You can retry again or add classes manually.')
      } else {
        success(`Retry succeeded: ${extracted.length} class slots detected.`)
      }
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Retry scan failed')
    } finally {
      setUploading(false)
    }
  }

  const handleDeleteSavedImage = async () => {
    if (!savedImage?._id || deletingImage) return
    setDeletingImage(true)
    try {
      const res = await fetch(`/api/academic/timetable/image?imageId=${encodeURIComponent(savedImage._id)}`, {
        method: 'DELETE',
      })
      const data = await res.json().catch(() => null)
      if (!res.ok) {
        throw new Error(data?.error || 'Failed to delete timetable image')
      }
      setDeleteConfirmOpen(false)
      setFullscreenOpen(false)
      setSavedImage(null)
      setShowImageCard(false)
      success('Timetable image deleted. Your saved timetable classes remain unchanged.')
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to delete timetable image')
    } finally {
      setDeletingImage(false)
    }
  }

  const updateDraft = (idx: number, patch: Partial<DraftExtractedEntry>) => {
    setDraftEntries((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item
        const next = { ...item, ...patch }
        if (patch.dayOfWeek !== undefined) {
          const found = ORDERED_WEEKDAYS.find((d) => d.dayOfWeek === Number(patch.dayOfWeek))
          if (found) next.dayName = found.dayName
        }
        return next
      }),
    )
  }

  const addBlankDraftRow = () => {
    setDraftEntries((prev) => [
      ...prev,
      {
        tempId: `tt_manual_${Date.now()}_${prev.length}`,
        dayOfWeek: 1,
        dayName: 'Monday',
        startTime: '09:00',
        endTime: '09:50',
        subjectCode: '',
        subjectName: '',
        roomNumber: '',
        facultyName: '',
        credits: null,
        classType: 'L',
        groupCode: '',
        academicTerm: savedImage?.academicTerm ?? '',
        dateRange: '',
        confidence: 1,
        needsReview: false,
        reviewReason: '',
      },
    ])
  }

  const handleConfirmSave = async () => {
    if (confirming) return
    if (draftEntries.length === 0) {
      toastError('Add at least one class entry before saving.')
      return
    }
    for (const row of draftEntries) {
      if (!row.subjectCode.trim() && !row.subjectName.trim()) {
        toastError('Every class entry needs a subject code or name.')
        return
      }
      if (timeToMinutes(row.startTime) >= timeToMinutes(row.endTime)) {
        toastError(`Start time must be before end time for ${row.subjectCode || row.subjectName}.`)
        return
      }
    }

    setConfirming(true)
    try {
      const res = await fetch('/api/academic/timetable/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          semesterId: semesterId || null,
          imageId: savedImage?._id || null,
          replaceExisting: replaceExistingOnSave,
          entries: draftEntries.map((d) => ({
            dayOfWeek: d.dayOfWeek,
            startTime: d.startTime,
            endTime: d.endTime,
            subjectCode: d.subjectCode.trim(),
            subjectName: d.subjectName.trim(),
            roomNumber: d.roomNumber.trim(),
            facultyName: d.facultyName.trim(),
            credits: d.credits,
            classType: d.classType,
            groupCode: d.groupCode.trim(),
            academicTerm: d.academicTerm.trim(),
            confidence: d.confidence,
          })),
        }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to save timetable')

      const extra = data.subjectsCreatedCount
        ? ` · ${data.subjectsCreatedCount} semester subject(s) added`
        : ''
      const needCredits = Array.isArray(data.subjectsNeedingCredits) && data.subjectsNeedingCredits.length > 0
        ? ` (${data.subjectsNeedingCredits.length} need credits)`
        : ''
      success(`Saved ${data.createdCount} classes${extra}${needCredits}`)
      setConfirmOpen(false)
      if (data.cleanedUpTempImage) {
        setSavedImage(null)
        setDraftEntries([])
        setShowImageCard(false)
      }
      await Promise.all([loadSavedImage(), onScheduleSaved()])
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Confirmation failed')
    } finally {
      setConfirming(false)
    }
  }

  // Today's classes, next class countdown, and free periods
  const todayDow = new Date().getDay()
  const activeDayDow = viewMode === 'today' ? todayDow : selectedDay

  const daySchedule = useMemo(() => {
    const list = entries
      .filter((e) => e.dayOfWeek === activeDayDow)
      .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))

    const freePeriods: Array<{ afterId: string; startTime: string; endTime: string; minutes: number }> = []
    for (let i = 0; i < list.length - 1; i++) {
      const curEnd = timeToMinutes(list[i].endTime)
      const nextStart = timeToMinutes(list[i + 1].startTime)
      if (nextStart - curEnd >= 15) {
        freePeriods.push({
          afterId: list[i]._id,
          startTime: list[i].endTime,
          endTime: list[i + 1].startTime,
          minutes: nextStart - curEnd,
        })
      }
    }
    return { list, freePeriods }
  }, [entries, activeDayDow])

  const nextClassInfo = useMemo(() => {
    const todayClasses = entries
      .filter((e) => e.dayOfWeek === todayDow)
      .sort((a, b) => timeToMinutes(a.startTime) - timeToMinutes(b.startTime))

    const inProgress = todayClasses.find(
      (c) => timeToMinutes(c.startTime) <= nowMinutes && timeToMinutes(c.endTime) > nowMinutes,
    )
    if (inProgress) {
      return {
        kind: 'ongoing' as const,
        entry: inProgress,
        minutesRemaining: timeToMinutes(inProgress.endTime) - nowMinutes,
      }
    }
    const upcoming = todayClasses.find((c) => timeToMinutes(c.startTime) > nowMinutes)
    if (upcoming) {
      return {
        kind: 'upcoming' as const,
        entry: upcoming,
        minutesUntil: timeToMinutes(upcoming.startTime) - nowMinutes,
      }
    }
    return null
  }, [entries, todayDow, nowMinutes])

  const markClassPresent = async (entryId: string, label: string) => {
    try {
      const todayYmd = new Date().toISOString().slice(0, 10)
      const res = await fetch('/api/academic/attendance/quick-mark', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ timetableEntryId: entryId, date: todayYmd, status: 'present' }),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || 'Failed to mark attendance')
      success(
        data.alreadyMarked
          ? `${label} already marked Present (Student confirmed)`
          : `Marked ${label} Present (Student confirmed)`,
      )
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Failed to mark attendance')
    }
  }

  const cancelClassToday = async (entryId: string) => {
    try {
      const todayYmd = new Date().toISOString().slice(0, 10)
      const res = await fetch('/api/academic/timetable', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: entryId, cancelDate: todayYmd }),
      })
      if (!res.ok) throw new Error('Failed to cancel class')
      success('Class marked cancelled for today')
      await onScheduleSaved()
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Cancel failed')
    }
  }

  const loadNotificationPrefs = useCallback(async () => {
    try {
      const res = await fetch('/api/auth/me', { cache: 'no-store' })
      if (!res.ok) return
      const data = await res.json()
      const prefs = data?.user?.notificationPreferences
      if (prefs) {
        setClassReminders(prefs.academicClassReminders !== false)
        setReminderMinutes(String(prefs.academicClassReminderMinutes ?? 60))
        setDailySummary(prefs.academicDailySummary !== false)
        setChangeAlerts(prefs.academicTimetableChanges !== false)
      }
    } catch {
      // ignore offline
    }
  }, [])

  useEffect(() => {
    void loadNotificationPrefs()
  }, [loadNotificationPrefs])

  const saveNotificationPrefs = async () => {
    if (savingNotif) return
    setSavingNotif(true)
    try {
      const res = await fetch('/api/auth/me', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'updateNotifications',
          notificationPreferences: {
            academicClassReminders: classReminders,
            academicClassReminderMinutes: Number(reminderMinutes) || 60,
            academicDailySummary: dailySummary,
            academicTimetableChanges: changeAlerts,
          },
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        const msg =
          typeof data?.error === 'string' && data.error
            ? data.error
            : `Unable to update reminder preferences (HTTP ${res.status})`
        if (process.env.NODE_ENV !== 'production') {
          console.error('[TimetableNotificationPrefs] Save failed:', res.status, data)
        }
        throw new Error(msg)
      }
      const saved = data?.user?.notificationPreferences
      if (saved) {
        setClassReminders(saved.academicClassReminders !== false)
        setDailySummary(saved.academicDailySummary !== false)
        setChangeAlerts(saved.academicTimetableChanges !== false)
      }
      success('Timetable reminder preferences saved')
      setNotifOpen(false)
    } catch (e) {
      toastError(e instanceof Error ? e.message : 'Unable to update reminder preferences')
    } finally {
      setSavingNotif(false)
    }
  }

  const rawImageUrl = savedImage
    ? `/api/academic/timetable/image?imageId=${encodeURIComponent(savedImage._id)}&raw=1&v=${imageVersion}`
    : ''
  const downloadImageUrl = savedImage
    ? `/api/academic/timetable/image?imageId=${encodeURIComponent(savedImage._id)}&download=1&v=${imageVersion}`
    : ''

  return (
    <div className="flex flex-col gap-3">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/jpg,image/webp,application/pdf,.png,.jpg,.jpeg,.webp,.pdf"
        className="hidden"
        onChange={(e) => handleFileSelected(e.target.files?.[0])}
      />

      {/* Unified Timetable Header: One Primary Action + Contextual Menu */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-black/[0.06]">
        <div>
          <h3 className="text-xs font-semibold uppercase tracking-wide flex items-center gap-1.5" style={{ color: 'var(--text-muted)' }}>
            <Clock size={13} /> Timetable ({entries.length} classes)
          </h3>
          {nextClassInfo ? (
            <p className="text-[11px] text-blue-600 font-semibold mt-0.5">
              {nextClassInfo.kind === 'ongoing'
                ? `In class: ${nextClassInfo.entry.subjectCode} (${formatDuration(nextClassInfo.minutesRemaining)} left)`
                : `Next: ${nextClassInfo.entry.subjectCode} in ${formatDuration(nextClassInfo.minutesUntil)} (${nextClassInfo.entry.startTime})`}
            </p>
          ) : (
            <p className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
              No remaining classes today
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 relative">
          <GlassButton
            size="sm"
            variant="primary"
            loading={uploading}
            icon={<Upload size={13} />}
            onClick={() => {
              setReplaceMode(false)
              fileInputRef.current?.click()
            }}
          >
            Import Timetable
          </GlassButton>
          <button
            type="button"
            onClick={() => setMenuOpen((p) => !p)}
            className="p-1.5 rounded-xl border border-black/10 bg-black/[0.03] hover:bg-black/[0.06]"
            aria-label="Timetable options"
          >
            <MoreHorizontal size={15} />
          </button>

          {menuOpen && (
            <div className="absolute right-0 top-10 z-30 w-52 rounded-xl border border-black/10 bg-white shadow-lg p-1.5 flex flex-col gap-0.5 text-xs">
              {onOpenAddClass && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false)
                    onOpenAddClass()
                  }}
                  className="text-left px-2.5 py-1.5 rounded-lg hover:bg-black/[0.04] flex items-center gap-2"
                >
                  <Plus size={12} /> Add Class Manually
                </button>
              )}
              {savedImage && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false)
                    setShowImageCard((p) => !p)
                  }}
                  className="text-left px-2.5 py-1.5 rounded-lg hover:bg-black/[0.04] flex items-center gap-2"
                >
                  <ImageIcon size={12} /> {showImageCard ? 'Hide Original File' : 'View Original File'}
                </button>
              )}
              <a
                href="/app/calendar"
                onClick={() => setMenuOpen(false)}
                className="text-left px-2.5 py-1.5 rounded-lg hover:bg-black/[0.04] flex items-center gap-2"
              >
                <Clock size={12} /> Open Calendar
              </a>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false)
                  void loadNotificationPrefs()
                  setNotifOpen(true)
                }}
                className="text-left px-2.5 py-1.5 rounded-lg hover:bg-black/[0.04] flex items-center gap-2"
              >
                <Bell size={12} /> Class Reminders
              </button>
              {entries.length > 0 && onOpenClearAll && (
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false)
                    onOpenClearAll()
                  }}
                  className="text-left px-2.5 py-1.5 rounded-lg hover:bg-rose-500/10 text-rose-600 flex items-center gap-2"
                >
                  <Trash2 size={12} /> Clear Timetable
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Pending Image Preview + Scan Timetable Trigger */}
      {pendingFile && (
        <div className="rounded-xl border border-indigo-500/25 bg-indigo-500/[0.04] p-3 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Ready to scan: {pendingFile.name}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {Math.round(pendingFile.size / 1024)} KB · Preview the image and click Scan Timetable
              </p>
            </div>
            <div className="flex items-center gap-2">
              <GlassButton size="sm" variant="ghost" onClick={clearPendingFile}>
                Cancel
              </GlassButton>
              <GlassButton
                size="sm"
                variant="primary"
                loading={uploading}
                icon={<Sparkles size={13} />}
                onClick={() => void scanPendingTimetable()}
              >
                Scan Timetable
              </GlassButton>
            </div>
          </div>
          {pendingPreviewUrl && (
            <div className="overflow-auto max-h-[260px] rounded-lg border border-black/10 bg-white p-2 flex justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={pendingPreviewUrl}
                alt="Selected timetable preview"
                className="max-h-[240px] w-auto object-contain rounded"
              />
            </div>
          )}
        </div>
      )}

      {/* Original Timetable Image Preview (Unaltered) */}
      {savedImage && showImageCard && (
        <div className="rounded-xl border border-black/10 bg-white/70 p-3 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold" style={{ color: 'var(--text-primary)' }}>
                Original Timetable Image — {savedImage.filename}
              </p>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                Displayed exactly as uploaded · {Math.round(savedImage.sizeBytes / 1024)} KB
                {savedImage.academicTerm ? ` · ${savedImage.academicTerm}` : ''}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <GlassButton size="sm" onClick={() => setZoom((z) => Math.max(0.75, Math.round((z - 0.25) * 100) / 100))}>
                <ZoomOut size={12} />
              </GlassButton>
              <span className="text-[11px] font-semibold tabular-nums px-1">{Math.round(zoom * 100)}%</span>
              <GlassButton size="sm" onClick={() => setZoom((z) => Math.min(2.5, Math.round((z + 0.25) * 100) / 100))}>
                <ZoomIn size={12} />
              </GlassButton>
              <GlassButton size="sm" onClick={() => setFullscreenOpen(true)}>
                <Maximize2 size={12} /> Full Screen
              </GlassButton>
              <a
                href={downloadImageUrl}
                className="px-2.5 py-1.5 rounded-xl text-xs font-medium glass-subtle flex items-center gap-1 hover:opacity-85"
                style={{ color: 'var(--text-secondary)' }}
              >
                <Download size={12} /> Download
              </a>
              <GlassButton
                size="sm"
                loading={uploading}
                onClick={() => void retryScan(savedImage._id)}
              >
                <Sparkles size={12} /> Retry Scan
              </GlassButton>
              <GlassButton
                size="sm"
                loading={uploading}
                disabled={deletingImage}
                onClick={() => {
                  setReplaceMode(true)
                  fileInputRef.current?.click()
                }}
              >
                <RefreshCw size={12} /> Replace
              </GlassButton>
              <GlassButton
                size="sm"
                variant="danger"
                disabled={uploading || deletingImage}
                onClick={() => setDeleteConfirmOpen(true)}
              >
                <Trash2 size={12} /> Delete
              </GlassButton>
            </div>
          </div>

          <div className="overflow-auto max-h-[380px] rounded-lg border border-black/10 bg-slate-50 p-2 flex justify-center">
            {savedImage.mimeType === 'application/pdf' ? (
              <iframe
                src={rawImageUrl}
                title={`Original uploaded timetable ${savedImage.filename}`}
                className="w-full h-[340px] rounded bg-white"
              />
            ) : (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={rawImageUrl}
                alt={`Original uploaded timetable ${savedImage.filename}`}
                style={{
                  width: `${Math.round(zoom * 100)}%`,
                  maxWidth: 'none',
                  height: 'auto',
                  objectFit: 'contain',
                }}
                className="rounded shadow-sm"
              />
            )}
          </div>
        </div>
      )}

      {/* Today's Upcoming Classes & Daily View */}
      <div className="rounded-xl bg-black/[0.025] p-3 flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setViewMode('today')}
              className={cn(
                'px-2.5 py-1 rounded-lg text-xs font-semibold transition',
                viewMode === 'today' ? 'bg-blue-600 text-white' : 'bg-black/[0.05] hover:bg-blue-500/10',
              )}
            >
              Today&apos;s Classes
            </button>
            <button
              type="button"
              onClick={() => setViewMode('daily')}
              className={cn(
                'px-2.5 py-1 rounded-lg text-xs font-semibold transition',
                viewMode === 'daily' ? 'bg-blue-600 text-white' : 'bg-black/[0.05] hover:bg-blue-500/10',
              )}
            >
              Daily View
            </button>
          </div>

          {viewMode === 'daily' && (
            <div className="flex flex-wrap gap-1">
              {ORDERED_WEEKDAYS.map((d) => (
                <button
                  key={d.dayOfWeek}
                  type="button"
                  onClick={() => setSelectedDay(d.dayOfWeek)}
                  className={cn(
                    'px-2 py-1 rounded-lg text-[11px] font-semibold',
                    selectedDay === d.dayOfWeek ? 'bg-blue-600 text-white' : 'bg-black/[0.05]',
                  )}
                >
                  {d.short}
                </button>
              ))}
            </div>
          )}
        </div>

        {daySchedule.list.length === 0 ? (
          <p className="text-xs py-1" style={{ color: 'var(--text-muted)' }}>
            No classes scheduled for {ORDERED_WEEKDAYS.find((d) => d.dayOfWeek === activeDayDow)?.dayName ?? 'today'}.
          </p>
        ) : (
          <div className="flex flex-wrap gap-2">
            {daySchedule.list.map((c) => {
              const freeAfter = daySchedule.freePeriods.find((f) => f.afterId === c._id)
              return (
                <div key={c._id} className="flex items-center gap-2">
                  <div className="rounded-xl border border-black/10 bg-white px-3 py-2 text-xs flex flex-col gap-1">
                    <p className="font-bold text-blue-700">
                      {c.startTime}–{c.endTime} · {c.subjectCode} ({c.classType})
                    </p>
                    <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                      {c.subjectName || 'Class'}
                      {c.roomNumber ? ` · Room ${c.roomNumber}` : ''}
                      {c.facultyName ? ` · ${c.facultyName}` : ''}
                    </p>
                    {viewMode === 'today' && (
                      <div className="flex items-center gap-1.5 pt-0.5">
                        <button
                          type="button"
                          onClick={() => void markClassPresent(c._id, c.subjectName || c.subjectCode)}
                          className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-emerald-700 text-[10px] font-semibold hover:bg-emerald-500/25"
                        >
                          Mark Present
                        </button>
                        <button
                          type="button"
                          onClick={() => void cancelClassToday(c._id)}
                          className="px-2 py-0.5 rounded-md bg-black/[0.06] text-[10px] font-semibold hover:bg-rose-500/15 hover:text-rose-700"
                        >
                          Cancel Today
                        </button>
                      </div>
                    )}
                  </div>
                  {freeAfter && (
                    <div className="rounded-xl border border-dashed border-emerald-500/40 bg-emerald-500/[0.07] px-2.5 py-2 text-[11px] text-emerald-700 font-medium">
                      Free {formatDuration(freeAfter.minutes)}
                      <div className="text-[10px] opacity-80">
                        {freeAfter.startTime}–{freeAfter.endTime}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Fullscreen Original Image Modal */}
      <Modal
        isOpen={fullscreenOpen}
        onClose={() => setFullscreenOpen(false)}
        title={savedImage ? `Original Timetable — ${savedImage.filename}` : 'Original Timetable'}
        size="xl"
      >
        {savedImage && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <GlassButton size="sm" onClick={() => setZoom((z) => Math.max(0.75, z - 0.25))}>
                  <ZoomOut size={13} />
                </GlassButton>
                <span className="text-xs font-semibold tabular-nums">{Math.round(zoom * 100)}%</span>
                <GlassButton size="sm" onClick={() => setZoom((z) => Math.min(3, z + 0.25))}>
                  <ZoomIn size={13} />
                </GlassButton>
              </div>
              <a href={downloadImageUrl} className="text-xs font-semibold text-blue-600 flex items-center gap-1">
                <Download size={13} /> Download Original
              </a>
            </div>
            <div className="overflow-auto max-h-[75vh] rounded-xl border border-black/10 bg-slate-50 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={rawImageUrl}
                alt={savedImage.filename}
                style={{ width: `${Math.round(zoom * 100)}%`, maxWidth: 'none', height: 'auto' }}
                className="mx-auto"
              />
            </div>
          </div>
        )}
      </Modal>

      {/* Editable AI Extraction Confirmation Modal */}
      <Modal
        isOpen={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        title="Confirm Extracted Timetable Schedule"
        size="xl"
      >
        <div className="flex flex-col gap-3 max-h-[75vh] overflow-y-auto pr-1">
          <div className="rounded-xl bg-blue-500/10 px-3 py-2 text-xs text-blue-800 flex flex-wrap items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 font-semibold">
              <Sparkles size={14} /> {aiStatusLabel}
            </span>
            <div className="flex items-center gap-1.5">
              {savedImage && (
                <GlassButton size="sm" loading={uploading} onClick={() => void retryScan(savedImage._id)}>
                  <RefreshCw size={12} /> Retry Scan
                </GlassButton>
              )}
              <GlassButton size="sm" onClick={addBlankDraftRow}>
                <Plus size={12} /> Add Missing Class
              </GlassButton>
            </div>
          </div>

          {draftEntries.length > 0 && (() => {
            const reviewCount = draftEntries.filter((e) => e.needsReview).length
            const recognizedCount = draftEntries.length - reviewCount
            const overlapCount = detectTimetableConflicts(
              draftEntries.map((e) => ({
                id: e.tempId,
                dayOfWeek: e.dayOfWeek,
                dayName: e.dayName,
                startTime: e.startTime,
                endTime: e.endTime,
                subjectCode: e.subjectCode,
                subjectName: e.subjectName,
                roomNumber: e.roomNumber,
                classType: e.classType,
              })),
            ).overlaps.length

            const repeatedMap = new Map<string, { label: string; time: string; days: Set<string> }>()
            for (const e of draftEntries) {
              const key = `${e.startTime}|${e.endTime}|${e.subjectCode}|${e.classType}|${e.roomNumber}`
              const existing = repeatedMap.get(key)
              const shortDay = ORDERED_WEEKDAYS.find((d) => d.dayOfWeek === e.dayOfWeek)?.short ?? e.dayName.slice(0, 3)
              if (existing) {
                existing.days.add(shortDay)
              } else {
                repeatedMap.set(key, {
                  label: e.subjectName || e.subjectCode,
                  time: `${e.startTime}–${e.endTime}`,
                  days: new Set([shortDay]),
                })
              }
            }
            const repeatedGroups = Array.from(repeatedMap.values()).filter((g) => g.days.size > 1)

            return (
              <div className="space-y-2">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-center">
                  <div className="rounded-xl border border-black/10 bg-black/[0.02] p-2">
                    <p className="text-[10px] uppercase" style={{ color: 'var(--text-muted)' }}>Total Detected</p>
                    <p className="text-sm font-bold">{draftEntries.length}</p>
                  </div>
                  <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] p-2">
                    <p className="text-[10px] uppercase text-emerald-700">Recognized</p>
                    <p className="text-sm font-bold text-emerald-700">{recognizedCount}</p>
                  </div>
                  <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.05] p-2">
                    <p className="text-[10px] uppercase text-amber-700">Needs Correction</p>
                    <p className="text-sm font-bold text-amber-700">{reviewCount}</p>
                  </div>
                  <div className="rounded-xl border border-rose-500/20 bg-rose-500/[0.05] p-2">
                    <p className="text-[10px] uppercase text-rose-700">Overlapping</p>
                    <p className="text-sm font-bold text-rose-700">{overlapCount}</p>
                  </div>
                </div>
                {repeatedGroups.length > 0 && (
                  <div className="rounded-xl border border-indigo-500/20 bg-indigo-500/[0.05] px-3 py-2 text-xs">
                    <p className="font-semibold text-indigo-800 dark:text-indigo-200 mb-1">
                      Repeated Classes Grouped Across Weekdays ({repeatedGroups.length})
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {repeatedGroups.map((g, i) => (
                        <span key={i} className="px-2 py-0.5 rounded-lg bg-white/80 dark:bg-black/30 border border-indigo-500/20 text-[11px]">
                          <strong>{g.label}</strong> ({g.time}): {Array.from(g.days).join(', ')}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })()}

          {aiWarnings.length > 0 && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 flex flex-col gap-1">
              <p className="font-semibold flex items-center gap-1">
                <AlertTriangle size={13} /> Review Warnings
              </p>
              {aiWarnings.map((w, i) => (
                <p key={i}>• {w}</p>
              ))}
            </div>
          )}

          {draftEntries.length === 0 ? (
            <p className="text-xs py-3 text-center" style={{ color: 'var(--text-muted)' }}>
              No classes were detected automatically. Click &quot;Add Missing Class&quot; above to enter your classes while viewing your uploaded image.
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {draftEntries.map((row, idx) => (
                <div
                  key={row.tempId}
                  className={cn(
                    'rounded-xl border p-2.5 flex flex-col gap-2',
                    row.needsReview ? 'border-amber-500/50 bg-amber-500/[0.06]' : 'border-black/10 bg-black/[0.02]',
                  )}
                >
                  {row.needsReview && row.reviewReason && (
                    <p className="text-[11px] font-semibold text-amber-700 flex items-center gap-1">
                      <AlertTriangle size={11} /> Flagged for review: {row.reviewReason}
                    </p>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-end">
                    <GlassSelect
                      label="Day"
                      value={String(row.dayOfWeek)}
                      onChange={(v) => updateDraft(idx, { dayOfWeek: Number(v) })}
                      options={ORDERED_WEEKDAYS.map((d) => ({ value: String(d.dayOfWeek), label: d.dayName }))}
                    />
                    <GlassInput
                      label="Start"
                      type="time"
                      value={row.startTime}
                      onChange={(e) => updateDraft(idx, { startTime: e.target.value })}
                    />
                    <GlassInput
                      label="End"
                      type="time"
                      value={row.endTime}
                      onChange={(e) => updateDraft(idx, { endTime: e.target.value })}
                    />
                    <GlassInput
                      label="Code"
                      value={row.subjectCode}
                      onChange={(e) => updateDraft(idx, { subjectCode: e.target.value.toUpperCase() })}
                      placeholder="CSE101"
                    />
                    <GlassInput
                      label="Subject Name"
                      value={row.subjectName}
                      onChange={(e) => updateDraft(idx, { subjectName: e.target.value })}
                      placeholder="Subject"
                    />
                    <GlassSelect
                      label="Type"
                      value={row.classType}
                      onChange={(v) => updateDraft(idx, { classType: v as TimetableClassType })}
                      options={[
                        { value: 'L', label: 'Lecture (L)' },
                        { value: 'P', label: 'Practical (P)' },
                        { value: 'T', label: 'Tutorial (T)' },
                      ]}
                    />
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 items-end">
                    <GlassInput
                      label="Room"
                      value={row.roomNumber}
                      onChange={(e) => updateDraft(idx, { roomNumber: e.target.value })}
                      placeholder="34-201"
                    />
                    <GlassInput
                      label="Faculty"
                      value={row.facultyName}
                      onChange={(e) => updateDraft(idx, { facultyName: e.target.value })}
                      placeholder="Faculty name"
                    />
                    <GlassInput
                      label="Section / Group"
                      value={row.groupCode}
                      onChange={(e) => updateDraft(idx, { groupCode: e.target.value })}
                      placeholder="K24PG"
                    />
                    <GlassInput
                      label="Term"
                      value={row.academicTerm}
                      onChange={(e) => updateDraft(idx, { academicTerm: e.target.value })}
                      placeholder="Term 1"
                    />
                    <div className="flex justify-end">
                      <GlassButton
                        size="sm"
                        variant="danger"
                        onClick={() => setDraftEntries((prev) => prev.filter((_, i) => i !== idx))}
                      >
                        <Trash2 size={12} /> Remove
                      </GlassButton>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <label className="flex items-center gap-2 text-xs pt-1" style={{ color: 'var(--text-muted)' }}>
            <input
              type="checkbox"
              checked={replaceExistingOnSave}
              onChange={(e) => setReplaceExistingOnSave(e.target.checked)}
            />
            Replace existing timetable slots for this term before saving
          </label>

          <div className="flex justify-end gap-2 pt-2">
            <GlassButton onClick={() => setConfirmOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={confirming} onClick={() => void handleConfirmSave()}>
              Confirm &amp; Save Schedule
            </GlassButton>
          </div>
        </div>
      </Modal>

      {/* Class Reminder Preferences Modal */}
      <Modal isOpen={notifOpen} onClose={() => setNotifOpen(false)} title="Timetable Notification Settings" size="sm">
        <div className="flex flex-col gap-3 text-xs">
          <label className="flex items-center justify-between gap-2">
            <span>Upcoming class Gmail reminders</span>
            <input type="checkbox" checked={classReminders} onChange={(e) => setClassReminders(e.target.checked)} />
          </label>
          {classReminders && (
            <GlassSelect
              label="Reminder timing"
              value={reminderMinutes}
              onChange={(v) => setReminderMinutes(v)}
              options={[
                { value: '15', label: '15 minutes before class' },
                { value: '30', label: '30 minutes before class' },
                { value: '45', label: '45 minutes before class' },
                { value: '60', label: '60 minutes before class (Default)' },
                { value: '90', label: '90 minutes before class' },
                { value: '120', label: '120 minutes before class' },
              ]}
            />
          )}
          <label className="flex items-center justify-between gap-2">
            <span>Daily timetable morning summary</span>
            <input type="checkbox" checked={dailySummary} onChange={(e) => setDailySummary(e.target.checked)} />
          </label>
          <label className="flex items-center justify-between gap-2">
            <span>Timetable update &amp; conflict alerts</span>
            <input type="checkbox" checked={changeAlerts} onChange={(e) => setChangeAlerts(e.target.checked)} />
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <GlassButton onClick={() => setNotifOpen(false)}>Cancel</GlassButton>
            <GlassButton variant="primary" loading={savingNotif} onClick={() => void saveNotificationPrefs()}>
              Save Preferences
            </GlassButton>
          </div>
        </div>
      </Modal>
      {/* Delete Original Timetable Image Confirmation Modal */}
      <Modal
        isOpen={deleteConfirmOpen}
        onClose={() => {
          if (!deletingImage) setDeleteConfirmOpen(false)
        }}
        title="Delete Original Timetable Image?"
        size="sm"
      >
        <div className="flex flex-col gap-4">
          <p className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
            Are you sure you want to delete the uploaded timetable image? Your saved timetable classes will remain unchanged.
          </p>
          <div className="flex justify-end gap-2">
            <GlassButton
              size="sm"
              variant="ghost"
              disabled={deletingImage}
              onClick={() => setDeleteConfirmOpen(false)}
            >
              Cancel
            </GlassButton>
            <GlassButton
              size="sm"
              variant="danger"
              loading={deletingImage}
              onClick={() => void handleDeleteSavedImage()}
            >
              Delete Image
            </GlassButton>
          </div>
        </div>
      </Modal>
    </div>
  )
}
