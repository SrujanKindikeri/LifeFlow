'use client'

import { useCallback, useEffect, useState } from 'react'
import { fetchAuthMeOnce } from '@/lib/auth/clientMeCache'
import {
  GraduationCap,
  BookOpen,
  CheckSquare,
  ClipboardCheck,
  Calendar,
  Award,
  Clock,
  Briefcase,
  ClipboardList,
  Brain,
  WifiOff,
  AlertTriangle,
  UserCog,
  Sparkles,
  ShieldCheck,
  Loader2,
  RefreshCw,
} from 'lucide-react'
import { GlassButton } from '@/components/ui/GlassButton'
import { useToast } from '@/components/ui/Toast'
import { cn } from '@/lib/utils'
import { getOfflineDB } from '@/lib/db/offline'
import { enqueueOperation } from '@/lib/sync/outbox'
import { generateLocalId, nowIso } from '@/lib/sync/ids'
import { triggerSync } from '@/lib/sync/engine'
import { formatYmdInTimezone } from '@/lib/calendar/engine'
import { AcademicOnboarding } from './AcademicOnboarding'
import { AcademicProfileManager } from './AcademicProfileManager'
import { JobsPortalSection } from './JobsPortalSection'
import { DriveTrackingSection } from './DriveTrackingSection'
import {
  AcademicManagerModule,
  AssignmentsModule,
  AttendanceModule,
  ExamsModule,
} from './ModulesPrimary'
import {
  FlashcardsModule,
  GpaModule,
  StudyAnalyticsModule,
} from './ModulesSecondary'
import type {
  AcademicAssignmentItem,
  AcademicExamItem,
  AcademicGradeItem,
  AcademicInstitutionItem,
  AcademicModuleKey,
  AcademicProfileItem,
  AcademicSemesterItem,
  AcademicSubjectItem,
  CareerRecordItem,
  FlashcardDeckItem,
  IdCardDocMeta,
  StudySessionItem,
} from './types'
import type { AttendanceRecordLike } from '@/lib/academic/engine'

const MODULES: Array<{ key: AcademicModuleKey; label: string; icon: typeof GraduationCap }> = [
  { key: 'overview', label: 'Overview', icon: GraduationCap },
  { key: 'profile', label: 'Profile', icon: UserCog },
  { key: 'manager', label: 'Academic Manager', icon: BookOpen },
  { key: 'attendance', label: 'Attendance', icon: CheckSquare },
  { key: 'assignments', label: 'Assignments & Projects', icon: ClipboardCheck },
  { key: 'exams', label: 'Exam Prep', icon: Calendar },
  { key: 'gpa', label: 'GPA & CGPA', icon: Award },
  { key: 'study', label: 'Study Analytics', icon: Clock },
  { key: 'jobs', label: 'Jobs', icon: Briefcase },
  { key: 'drive_tracking', label: 'Drive Tracking', icon: ClipboardList },
  { key: 'flashcards', label: 'Smart Flashcards', icon: Brain },
]

export function AcademicClient({ initialTab = 'overview' }: { initialTab?: AcademicModuleKey } = {}) {
  const { error: toastError } = useToast()
  const [userId, setUserId] = useState('')
  const [userName, setUserName] = useState('')
  const [today, setToday] = useState(() => formatYmdInTimezone(new Date(), 'Asia/Kolkata'))
  const [activeModule, setActiveModule] = useState<AcademicModuleKey>(initialTab)
  const [unreadJobsCount, setUnreadJobsCount] = useState(0)

  const selectModule = (key: AcademicModuleKey) => {
    setActiveModule(key)
    if (typeof window !== 'undefined') {
      try {
        window.sessionStorage.setItem('lifeflow_academic_tab', key)
        const url = new URL(window.location.href)
        url.searchParams.set('tab', key)
        window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
      } catch {
        // ignore storage/history errors
      }
    }
  }

  useEffect(() => {
    if (typeof window === 'undefined') return
    const rawTab = new URLSearchParams(window.location.search).get('tab')
    const mapped = rawTab === 'career' ? 'jobs' : rawTab
    const validTabs: AcademicModuleKey[] = [
      'overview', 'manager', 'attendance', 'assignments', 'exams', 'gpa', 'study', 'jobs', 'drive_tracking', 'flashcards', 'profile',
    ]
    const tab = mapped as AcademicModuleKey | null
    if (tab && validTabs.includes(tab)) {
      setActiveModule(tab)
      return
    }
    try {
      const saved = window.sessionStorage.getItem('lifeflow_academic_tab') as AcademicModuleKey | null
      if (saved && validTabs.includes(saved)) {
        setActiveModule(saved)
      }
    } catch {
      // ignore storage errors
    }
  }, [])
  const [selectedSemesterId, setSelectedSemesterId] = useState('')
  const [loading, setLoading] = useState(true)
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [offlineMode, setOfflineMode] = useState(false)

  // Shared profile & academic state
  const [profile, setProfile] = useState<AcademicProfileItem | null>(null)
  const [idCards, setIdCards] = useState<{ front: IdCardDocMeta | null; back: IdCardDocMeta | null }>({ front: null, back: null })
  const [legacyPrefill, setLegacyPrefill] = useState<Partial<AcademicProfileItem> | null>(null)
  const [institutions, setInstitutions] = useState<AcademicInstitutionItem[]>([])
  const [semesters, setSemesters] = useState<AcademicSemesterItem[]>([])
  const [subjects, setSubjects] = useState<AcademicSubjectItem[]>([])
  const [attendanceRecords, setAttendanceRecords] = useState<Array<AttendanceRecordLike & { _id: string }>>([])
  const [assignments, setAssignments] = useState<AcademicAssignmentItem[]>([])
  const [exams, setExams] = useState<AcademicExamItem[]>([])
  const [grades, setGrades] = useState<AcademicGradeItem[]>([])
  const [studySessions, setStudySessions] = useState<StudySessionItem[]>([])
  const [careerItems, setCareerItems] = useState<CareerRecordItem[]>([])
  const [flashcardDecks, setFlashcardDecks] = useState<FlashcardDeckItem[]>([])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [overviewStats, setOverviewStats] = useState<any>(null)

  const loadAll = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    try {
      let uid = userId
      if (!uid) {
        const me = await fetchAuthMeOnce().catch(() => null)
        const meUser = me?.data?.user as { _id?: string; name?: string } | undefined
        if (meUser?._id) {
          uid = String(meUser._id)
          setUserId(uid)
          if (meUser.name) setUserName(String(meUser.name))
        }
      }

      const semQs = selectedSemesterId ? `?semesterId=${encodeURIComponent(selectedSemesterId)}` : ''
      const [profRes, ovRes, attRes, asgRes, exmRes, gpaRes, stuRes, carRes, flsRes, placRes] = await Promise.all([
        fetch('/api/academic/profile'),
        fetch(`/api/academic/overview${semQs}`),
        fetch(`/api/academic/attendance${semQs}`),
        fetch(`/api/academic/assignments${semQs}`),
        fetch(`/api/academic/exams${semQs}`),
        fetch('/api/academic/gpa'),
        fetch(`/api/academic/study${semQs}`),
        fetch('/api/academic/career'),
        fetch('/api/academic/flashcards'),
        fetch('/api/academic/placement?eligibility=all').catch(() => null),
      ])

      if (!ovRes.ok) throw new Error('Offline')

      const [prof, ov, att, asg, exm, gpa, stu, car, fls] = await Promise.all([
        profRes.ok ? profRes.json() : Promise.resolve({ profile: null, idCards: { front: null, back: null }, legacyPrefill: null }),
        ovRes.json(),
        attRes.json(),
        asgRes.json(),
        exmRes.json(),
        gpaRes.json(),
        stuRes.json(),
        carRes.json(),
        flsRes.json(),
      ])

      setProfile(prof.profile ?? ov.profile ?? null)
      setIdCards(prof.idCards ?? { front: null, back: null })
      setLegacyPrefill(prof.legacyPrefill ?? null)
      if (uid && typeof window !== 'undefined' && (prof.profile ?? ov.profile)) {
        try {
          window.localStorage.setItem(`lf_academic_profile_${uid}`, JSON.stringify(prof.profile ?? ov.profile))
        } catch {
          // ignore storage quota errors
        }
      }

      setOverviewStats(ov)
      if (ov.today) setToday(ov.today)
      setInstitutions(ov.institutions ?? [])
      setSemesters(ov.semesters ?? [])
      if (!selectedSemesterId && ov.activeSemester?._id) {
        setSelectedSemesterId(ov.activeSemester._id)
      }
      setSubjects(ov.subjects ?? [])
      setAttendanceRecords(att.records ?? [])
      setAssignments(asg.items ?? [])
      setExams(exm.exams ?? [])
      setGrades(gpa.grades ?? [])
      setStudySessions(stu.sessions ?? [])
      setCareerItems(car.items ?? [])
      setFlashcardDecks(fls.decks ?? [])
      if (placRes && placRes.ok) {
        const placData = await placRes.json().catch(() => ({}))
        setUnreadJobsCount(Number(placData?.unreadCount ?? 0))
      }
      setOfflineMode(false)

      // Cache offline-capable stores into Dexie
      if (uid && typeof window !== 'undefined') {
        const db = getOfflineDB()
        await db.transaction(
          'rw',
          [db.attendanceRecords, db.academicAssignments, db.studySessions, db.flashcardDecks],
          async () => {
            for (const r of att.records ?? []) {
              await db.attendanceRecords.put({ ...r, clientUserId: uid, syncStatus: 'synced', serverRevision: r.serverRevision ?? 0 })
            }
            for (const a of asg.items ?? []) {
              await db.academicAssignments.put({ ...a, clientUserId: uid, syncStatus: 'synced', serverRevision: a.serverRevision ?? 0 })
            }
            for (const s of stu.sessions ?? []) {
              await db.studySessions.put({ ...s, clientUserId: uid, syncStatus: 'synced', serverRevision: s.serverRevision ?? 0 })
            }
            for (const d of fls.decks ?? []) {
              await db.flashcardDecks.put({ ...d, clientUserId: uid, syncStatus: 'synced', serverRevision: d.serverRevision ?? 0 })
            }
          },
        ).catch(() => undefined)
      }
    } catch {
      setOfflineMode(true)
      if (userId && typeof window !== 'undefined') {
        try {
          const cachedProf = window.localStorage.getItem(`lf_academic_profile_${userId}`)
          if (cachedProf) setProfile(JSON.parse(cachedProf))
        } catch {
          // ignore parse errors
        }
        const db = getOfflineDB()
        const [att, asg, stu, fls] = await Promise.all([
          db.attendanceRecords.where('clientUserId').equals(userId).toArray(),
          db.academicAssignments.where('clientUserId').equals(userId).toArray(),
          db.studySessions.where('clientUserId').equals(userId).toArray(),
          db.flashcardDecks.where('clientUserId').equals(userId).toArray(),
        ])
        setAttendanceRecords(att.filter((r) => !r.deleted) as unknown as Array<AttendanceRecordLike & { _id: string }>)
        setAssignments(asg.filter((a) => !a.deleted) as unknown as AcademicAssignmentItem[])
        setStudySessions(stu.filter((s) => !s.deleted) as unknown as StudySessionItem[])
        setFlashcardDecks(fls.filter((d) => !d.deleted) as unknown as FlashcardDeckItem[])
      } else {
        setLoadError('Unable to load Academic Hub. Check your connection and try again.')
        toastError('Unable to load Academic Hub')
      }
    } finally {
      setLoading(false)
      setHasLoadedOnce(true)
    }
  }, [userId, selectedSemesterId, toastError])

  useEffect(() => {
    void loadAll()
  }, [loadAll])

  const currentInstitution = institutions.find((i) => i.isCurrent) ?? institutions[0] ?? null
  const activeSemester = semesters.find((s) => s._id === selectedSemesterId) ?? semesters[0] ?? null

  const loadingMessageMap: Record<AcademicModuleKey, string> = {
    overview: 'Loading academic overview...',
    manager: 'Loading academic manager...',
    attendance: 'Loading attendance records...',
    assignments: 'Loading assignments & projects...',
    exams: 'Loading exam details...',
    gpa: 'Loading GPA & CGPA records...',
    study: 'Loading study analytics...',
    jobs: 'Loading job opportunities...',
    drive_tracking: 'Loading drive tracking...',
    flashcards: 'Loading flashcards...',
    profile: 'Loading academic profile...',
  }

  if (hasLoadedOnce && !loading && !loadError && (!profile || !profile.onboardingCompleted)) {
    return (
      <AcademicOnboarding
        initialProfile={profile}
        initialIdCards={idCards}
        legacyPrefill={legacyPrefill}
        userName={userName}
        onCompleted={loadAll}
      />
    )
  }

  return (
    <div className="flex flex-col gap-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-bold" style={{ color: 'var(--text-primary)' }}>
              Academic Hub
            </h1>
            {profile?.studentStatus === 'graduated' && (
              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[11px] bg-emerald-500/15 text-emerald-700 font-semibold">
                Graduated
              </span>
            )}
            {offlineMode && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-amber-500/15 text-amber-700">
                <WifiOff size={11} /> Offline
              </span>
            )}
            {loading && hasLoadedOnce && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-blue-500/10 text-blue-600 font-medium">
                <Loader2 size={11} className="animate-spin" /> Refreshing...
              </span>
            )}
          </div>
          <p className="text-[13px] mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {profile ? `${profile.fullName} (${profile.enrollmentNumber}) · ${profile.degree} · ` : ''}
            {currentInstitution ? `${currentInstitution.name} · ` : ''}
            {activeSemester ? `${activeSemester.name} (${activeSemester.academicYear})` : 'Configure your university & semester'}
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('lifeflow:open-assistant'))}
            className="px-3 py-1.5 rounded-xl text-xs font-semibold glass-subtle flex items-center gap-1.5 text-indigo-600 dark:text-indigo-300 hover:opacity-85 transition-opacity"
          >
            <Sparkles size={13} /> LifeFlow AI Agent
          </button>
          {semesters.length > 0 && (
            <select
              value={selectedSemesterId}
              onChange={(e) => setSelectedSemesterId(e.target.value)}
              className="text-xs px-3 py-2 rounded-xl glass border border-black/10"
              aria-label="Select semester"
            >
              {semesters.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.name} ({s.academicYear})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {/* 8-Module Navigation Strip inside Academic */}
      <div className="flex flex-wrap gap-1.5 glass rounded-2xl p-1.5">
        {MODULES.map(({ key, label, icon: Icon }) => {
          const active = activeModule === key
          return (
            <button
              key={key}
              type="button"
              onClick={() => selectModule(key)}
              className={cn(
                'flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all',
                active ? 'bg-indigo-500 text-white shadow-sm' : 'hover:bg-black/[0.04]',
              )}
              style={!active ? { color: 'var(--text-secondary)' } : undefined}
            >
              <Icon size={13} />
              <span>{label}</span>
              {key === 'jobs' && unreadJobsCount > 0 && (
                <span className="ml-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-rose-500 text-white tabular-nums">
                  {unreadJobsCount}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {loading && !hasLoadedOnce ? (
        <div className="glass rounded-2xl p-8 flex flex-col items-center justify-center gap-3 text-center">
          <Loader2 size={24} className="animate-spin text-blue-600" />
          <div className="space-y-1">
            <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              {loadingMessageMap[activeModule] ?? 'Loading academic details...'}
            </p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Syncing your latest Academic Hub records.
            </p>
          </div>
        </div>
      ) : loadError && !hasLoadedOnce ? (
        <div className="glass rounded-2xl p-6 flex flex-col items-center justify-center gap-3 text-center border border-rose-500/25">
          <AlertTriangle size={22} className="text-rose-600" />
          <div className="space-y-1">
            <p className="text-sm font-semibold" style={{ color: 'var(--text-primary)' }}>
              Failed to load Academic Hub
            </p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {loadError}
            </p>
          </div>
          <GlassButton size="sm" variant="primary" onClick={() => void loadAll()}>
            <RefreshCw size={13} /> Retry
          </GlassButton>
        </div>
      ) : (
        <>
          {activeModule === 'overview' && (
            <div className="flex flex-col gap-5">
              {/* Next Upcoming Class Spotlight */}
              {overviewStats?.nextUpcomingClass && (
                <div className="glass rounded-2xl p-4 border border-indigo-500/25 bg-indigo-500/[0.05] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-600 flex items-center justify-center">
                      <Clock size={16} />
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-indigo-600">
                        Next Upcoming Class
                      </p>
                      <p className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                        {overviewStats.nextUpcomingClass.code} · {overviewStats.nextUpcomingClass.name}
                      </p>
                      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                        {overviewStats.nextUpcomingClass.startTime}–{overviewStats.nextUpcomingClass.endTime}
                        {overviewStats.nextUpcomingClass.room ? ` · ${overviewStats.nextUpcomingClass.room}` : ''}
                        {overviewStats.nextUpcomingClass.facultyName ? ` · ${overviewStats.nextUpcomingClass.facultyName}` : ''}
                      </p>
                    </div>
                  </div>
                  <GlassButton size="sm" variant="secondary" onClick={() => setActiveModule('attendance')}>
                    Mark Attendance
                  </GlassButton>
                </div>
              )}

              {/* Overview KPIs */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="glass rounded-2xl p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Semester Progress</p>
                  <p className="text-2xl font-bold tabular-nums">{overviewStats?.avgSubjectProgress ?? 0}%</p>
                  <div className="h-1.5 rounded-full bg-black/[0.08] overflow-hidden mt-1.5 mb-1">
                    <div className="h-full bg-indigo-500 rounded-full" style={{ width: `${overviewStats?.avgSubjectProgress ?? 0}%` }} />
                  </div>
                  <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
                    {subjects.length} subject{subjects.length === 1 ? '' : 's'} active
                  </p>
                </div>
                <div className="glass rounded-2xl p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Attendance</p>
                  <p className="text-2xl font-bold tabular-nums">
                    {attendanceRecords.length > 0 ? `${overviewStats?.overallAttendancePct ?? 100}%` : '—'}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
                    {attendanceRecords.length > 0
                      ? `${overviewStats?.lowAttendanceAlerts?.length ?? 0} low-attendance alert(s)`
                      : 'No classes logged yet'}
                  </p>
                </div>
                <div className="glass rounded-2xl p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>GPA / CGPA</p>
                  <p className="text-2xl font-bold tabular-nums text-indigo-600">
                    {(overviewStats?.overallCgpa?.totalCredits ?? 0) > 0
                      ? `${overviewStats?.semesterGpa?.gpa ?? 0} / ${overviewStats?.overallCgpa?.gpa ?? 0}`
                      : '—'}
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
                    {(overviewStats?.overallCgpa?.totalCredits ?? 0) > 0
                      ? `${overviewStats?.overallCgpa?.totalCredits ?? 0} credits recorded`
                      : 'Add grades to compute'}
                  </p>
                </div>
                <div className="glass rounded-2xl p-4">
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Study (7d)</p>
                  <p className="text-2xl font-bold tabular-nums">
                    {Math.round(((overviewStats?.studyAnalytics?.weekMinutes ?? 0) / 60) * 10) / 10}h
                  </p>
                  <p className="text-[11px]" style={{ color: 'var(--text-faint)' }}>
                    {overviewStats?.studyAnalytics?.todayMinutes ?? 0}m today · {overviewStats?.dueFlashcardsCount ?? 0} cards due
                  </p>
                </div>
              </div>

              {/* Subject-wise Attendance Alerts */}
              {overviewStats?.lowAttendanceAlerts?.length > 0 && (
                <div className="glass rounded-2xl p-4 border border-rose-500/30 bg-rose-500/[0.04] flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 text-xs text-rose-700 font-semibold">
                      <AlertTriangle size={15} />
                      <span>{overviewStats.lowAttendanceAlerts.length} subject(s) below attendance target</span>
                    </div>
                    <GlassButton size="sm" variant="secondary" onClick={() => setActiveModule('attendance')}>
                      Open Attendance
                    </GlassButton>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {(overviewStats.lowAttendanceAlerts as Array<{ subjectId: string; percentage: number; classesNeededToReachTarget: number | null; targetPercentage: number }>).map((al) => {
                      const sub = subjects.find((s) => s._id === al.subjectId)
                      return (
                        <span key={al.subjectId} className="text-[11px] px-2.5 py-1 rounded-lg bg-rose-500/10 text-rose-700">
                          <b>{sub?.code ?? 'Subject'}</b>: {al.percentage}% (target {al.targetPercentage}%
                          {al.classesNeededToReachTarget ? ` · attend ${al.classesNeededToReachTarget} next` : ''})
                        </span>
                      )
                    })}
                  </div>
                </div>
              )}

              {/* Today's Classes + Today's Deadlines */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="glass rounded-2xl p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
                      Today&apos;s Classes &amp; Timetable
                    </h3>
                    <button type="button" onClick={() => selectModule('manager')} className="text-xs text-indigo-500 hover:underline">
                      Timetable
                    </button>
                  </div>
                  {(overviewStats?.todayClasses ?? []).length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--text-faint)' }}>
                      No classes scheduled for today. Add class slots to your subjects in Academic Manager.
                    </p>
                  ) : (
                    (overviewStats.todayClasses as Array<{ subjectId: string; code: string; name: string; startTime: string; endTime: string; room?: string; classType?: string }>).map((c, idx) => (
                      <div key={`${c.subjectId}_${idx}`} className="flex items-center justify-between text-xs p-2 rounded-xl bg-black/[0.03]">
                        <div className="min-w-0">
                          <span className="font-semibold">{c.code} · {c.name}</span>
                          <span className="ml-1.5 text-[10px] uppercase px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-600">{c.classType || 'lecture'}</span>
                        </div>
                        <span className="shrink-0 tabular-nums" style={{ color: 'var(--text-muted)' }}>
                          {c.startTime}–{c.endTime}{c.room ? ` (${c.room})` : ''}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="glass rounded-2xl p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
                      Today&apos;s Deadlines &amp; Upcoming
                    </h3>
                    <button type="button" onClick={() => setActiveModule('assignments')} className="text-xs text-indigo-500 hover:underline">
                      Open
                    </button>
                  </div>
                  {(overviewStats?.upcomingAssignments ?? []).length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--text-faint)' }}>No pending assignments or project deadlines.</p>
                  ) : (
                    (overviewStats.upcomingAssignments as AcademicAssignmentItem[]).slice(0, 5).map((a) => (
                      <div key={a._id} className="flex justify-between text-xs p-2 rounded-xl bg-black/[0.03]">
                        <span className="font-medium truncate">
                          {a.dueDate === today && <span className="mr-1.5 px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-700 text-[10px]">Today</span>}
                          {a.title}
                        </span>
                        <span style={{ color: 'var(--text-muted)' }}>{a.dueDate || 'No date'}</span>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Upcoming Exams + Pending Tasks & Notifications */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="glass rounded-2xl p-4 flex flex-col gap-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
                      Upcoming Examinations
                    </h3>
                    <button type="button" onClick={() => setActiveModule('exams')} className="text-xs text-indigo-500 hover:underline">
                      Open
                    </button>
                  </div>
                  {(overviewStats?.upcomingExams ?? []).length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--text-faint)' }}>No upcoming exams scheduled.</p>
                  ) : (
                    (overviewStats.upcomingExams as AcademicExamItem[]).slice(0, 5).map((e) => (
                      <div key={e._id} className="flex justify-between text-xs p-2 rounded-xl bg-black/[0.03]">
                        <span className="font-medium truncate">{e.examName}</span>
                        <span style={{ color: 'var(--text-muted)' }}>{e.date} {e.startTime || ''}</span>
                      </div>
                    ))
                  )}
                </div>

                <div className="glass rounded-2xl p-4 flex flex-col gap-2">
                  <h3 className="text-xs font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>
                    Pending Academic Tasks &amp; Notifications
                  </h3>
                  {(overviewStats?.pendingAcademicTasks ?? []).length === 0 && (overviewStats?.academicNotifications ?? []).length === 0 ? (
                    <p className="text-xs" style={{ color: 'var(--text-faint)' }}>
                      No pending academic tasks or unread notifications.
                    </p>
                  ) : (
                    <div className="flex flex-col gap-1.5">
                      {(overviewStats?.pendingAcademicTasks as Array<{ _id: string; title: string; dueDate?: string }> ?? []).slice(0, 3).map((t) => (
                        <div key={t._id} className="flex justify-between text-xs p-2 rounded-xl bg-black/[0.03]">
                          <span className="truncate font-medium">Task: {t.title}</span>
                          <span style={{ color: 'var(--text-muted)' }}>{t.dueDate || 'Open'}</span>
                        </div>
                      ))}
                      {(overviewStats?.academicNotifications as Array<{ _id: string; title: string; message: string }> ?? []).slice(0, 3).map((n) => (
                        <div key={n._id} className="text-xs p-2 rounded-xl bg-amber-500/10 text-amber-800">
                          <span className="font-semibold">{n.title}:</span> {n.message}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeModule === 'manager' && (
            <AcademicManagerModule
              institutions={institutions}
              semesters={semesters}
              subjects={subjects}
              activeSemesterId={selectedSemesterId}
              onSelectSemester={setSelectedSemesterId}
              onRefresh={loadAll}
            />
          )}

          {['attendance', 'assignments', 'exams', 'gpa', 'study', 'jobs', 'drive_tracking', 'flashcards'].includes(activeModule) &&
          profile?.verificationStatus !== 'verified' ? (
            <div className="glass rounded-2xl p-6 border border-amber-500/30 bg-amber-500/[0.04] space-y-3">
              <div className="flex items-start gap-3">
                <ShieldCheck size={20} className="text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-1.5">
                  <h3 className="text-sm font-bold" style={{ color: 'var(--text-primary)' }}>
                    Academic Feature Locked — Verification Required
                  </h3>
                  <p className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                    Current Status:{' '}
                    <strong className="uppercase">
                      {(profile?.verificationStatus ?? 'not_submitted').replace(/_/g, ' ')}
                    </strong>
                  </p>
                  <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                    {profile?.verificationStatus === 'changes_requested'
                      ? 'An administrator requested corrections on your Academic Profile. Update the highlighted fields and resubmit to unlock protected academic modules.'
                      : profile?.verificationStatus === 'rejected'
                        ? `Verification was rejected${profile.verificationReason ? `: ${profile.verificationReason}` : '.'} Update your profile and resubmit for review.`
                        : profile?.verificationStatus === 'pending' ||
                            profile?.verificationStatus === 'pending_verification' ||
                            profile?.verificationStatus === 'under_review' ||
                            profile?.verificationStatus === 'resubmitted'
                          ? 'Your Academic Profile is currently in the admin verification queue. Protected modules unlock automatically once verified.'
                          : 'Complete and submit your Academic Profile with a supporting document (Student ID or CV) to unlock protected Academic and Placement modules.'}
                  </p>
                  <div className="pt-1 flex flex-wrap gap-2">
                    <GlassButton size="sm" variant="primary" onClick={() => setActiveModule('profile')}>
                      {profile?.verificationStatus === 'changes_requested'
                        ? 'Fix Requested Corrections'
                        : 'Open Academic Profile'}
                    </GlassButton>
                    <a
                      href="/app/academic/verification"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold border"
                      style={{ borderColor: 'var(--border)' }}
                    >
                      View Verification History
                    </a>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <>
          {activeModule === 'attendance' && (
            <AttendanceModule
              subjects={subjects}
              records={attendanceRecords}
              semesters={semesters}
              activeSemesterId={selectedSemesterId}
              targetPercent={currentInstitution?.attendanceTargetPercent ?? 75}
              countExcusedAsPresent={Boolean(currentInstitution?.countExcusedAsPresent)}
              today={today}
              onMarkOfflineFallback={async (payload) => {
                if (!userId) return
                const db = getOfflineDB()
                const id = generateLocalId()
                const now = nowIso()
                await db.attendanceRecords.add({ _id: id, userId, clientUserId: userId, ...payload, syncStatus: 'pending_sync', serverRevision: 0, createdAt: now, updatedAt: now })
                await enqueueOperation({ clientUserId: userId, entityType: 'attendanceRecord', entityId: id, op: 'create', payload })
                void triggerSync()
                await loadAll()
              }}
              onRefresh={loadAll}
            />
          )}

          {activeModule === 'assignments' && (
            <AssignmentsModule
              subjects={subjects}
              items={assignments}
              activeSemesterId={selectedSemesterId}
              onRefresh={loadAll}
            />
          )}

          {activeModule === 'exams' && (
            <ExamsModule
              subjects={subjects}
              exams={exams}
              activeSemesterId={selectedSemesterId}
              today={today}
              onRefresh={loadAll}
            />
          )}

          {activeModule === 'gpa' && (
            <GpaModule
              semesters={semesters}
              subjects={subjects}
              grades={grades}
              activeSemesterId={selectedSemesterId}
              onSelectSemester={(id) => setSelectedSemesterId(id)}
              institutionId={currentInstitution?._id ?? null}
              maxGpaScale={currentInstitution?.maxGpaScale ?? 10}
              gradeScale={currentInstitution?.gradeScale}
              onRefresh={loadAll}
            />
          )}

          {activeModule === 'study' && (
            <StudyAnalyticsModule
              subjects={subjects}
              sessions={studySessions}
              assignments={assignments}
              exams={exams}
              activeSemesterId={selectedSemesterId}
              today={today}
              onSaveOfflineFallback={async (payload) => {
                if (!userId) return
                const db = getOfflineDB()
                const id = generateLocalId()
                const now = nowIso()
                await db.studySessions.add({ _id: id, userId, clientUserId: userId, date: today, durationMinutes: Number(payload.durationMinutes ?? 1), breakMinutes: Number(payload.breakMinutes ?? 0), mode: String(payload.mode ?? 'manual'), subjectId: (payload.subjectId as string) ?? null, subjectName: String(payload.subjectName ?? ''), syncStatus: 'pending_sync', serverRevision: 0, createdAt: now, updatedAt: now })
                await enqueueOperation({ clientUserId: userId, entityType: 'studySession', entityId: id, op: 'create', payload })
                void triggerSync()
                await loadAll()
              }}
              onRefresh={loadAll}
            />
          )}

          {activeModule === 'jobs' && (
            <JobsPortalSection
              onUnreadCountChange={setUnreadJobsCount}
              onNavigateToTracking={() => setActiveModule('drive_tracking')}
            />
          )}

          {activeModule === 'drive_tracking' && (
            <DriveTrackingSection onNavigateToJobs={() => setActiveModule('jobs')} />
          )}

          {activeModule === 'flashcards' && (
            <FlashcardsModule
              subjects={subjects}
              decks={flashcardDecks}
              today={today}
              onSaveOfflineFallback={async (deck) => {
                if (!userId) return
                const db = getOfflineDB()
                const now = nowIso()
                await db.flashcardDecks.add({ ...deck, cards: deck.cards as unknown as Array<Record<string, unknown>>, userId, clientUserId: userId, syncStatus: 'pending_sync', serverRevision: 0, createdAt: now, updatedAt: now })
                await enqueueOperation({ clientUserId: userId, entityType: 'flashcardDeck', entityId: deck._id, op: 'create', payload: deck })
                void triggerSync()
                await loadAll()
              }}
              onRefresh={loadAll}
            />
          )}
            </>
          )}

          {activeModule === 'profile' && profile && (
            <AcademicProfileManager
              profile={profile}
              idCards={idCards}
              semesters={semesters}
              onRefresh={loadAll}
              onIdCardsChange={setIdCards}
            />
          )}
        </>
      )}
    </div>
  )
}
