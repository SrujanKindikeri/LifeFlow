import React, { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { academicApi } from '../src/api/domain'
import { StudentAcademicVerificationSection } from '../src/components/AcademicVerificationMobile'
import { generateUuid } from '../src/db/sqlite'
import { formatYmdLocal } from '../src/calendar/engine'
import { Badge, Button, EmptyState, GlassCard, Screen, SyncBanner } from '../src/components/ui'
import { useAppTheme, useAuthSync, useToast } from '../src/providers/AppProviders'

type ModuleTab =
  | 'overview'
  | 'manager'
  | 'attendance'
  | 'assignments'
  | 'exams'
  | 'gpa'
  | 'study'
  | 'jobs'
  | 'drive_tracking'
  | 'flashcards'
  | 'profile'

const MODULE_TABS: Array<{ key: ModuleTab; label: string }> = [
  { key: 'overview', label: 'Overview' },
  { key: 'profile', label: 'Profile' },
  { key: 'manager', label: 'Manager' },
  { key: 'attendance', label: 'Attendance' },
  { key: 'assignments', label: 'Tasks/Proj' },
  { key: 'exams', label: 'Exams' },
  { key: 'gpa', label: 'GPA' },
  { key: 'study', label: 'Study' },
  { key: 'jobs', label: 'Jobs' },
  { key: 'drive_tracking', label: 'Drive Tracking' },
  { key: 'flashcards', label: 'Cards' },
]

export default function AcademicScreen() {
  const navigation = useNavigation()
  const route = useRoute()
  const { palette } = useAppTheme()
  const { user, userId, db, syncState, syncNow } = useAuthSync()
  const { showToast } = useToast()

  const timezone = user?.timezone || 'Asia/Kolkata'
  const today = useMemo(() => formatYmdLocal(new Date(), timezone), [timezone])

  const paramTab = (route.params as { initialTab?: string } | undefined)?.initialTab
  const resolvedInitialTab: ModuleTab =
    paramTab === 'verification'
      ? 'profile'
      : MODULE_TABS.some((t) => t.key === paramTab)
        ? (paramTab as ModuleTab)
        : 'overview'
  const [tab, setTab] = useState<ModuleTab>(resolvedInitialTab)
  const [refreshing, setRefreshing] = useState(false)
  const [isFetching, setIsFetching] = useState(true)
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [profileLoaded, setProfileLoaded] = useState(false)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [profile, setProfile] = useState<Record<string, any> | null>(null)
  const [instQuery, setInstQuery] = useState('')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [instResults, setInstResults] = useState<Array<Record<string, any>>>([])
  const [obState, setObState] = useState('')
  const [obUniversity, setObUniversity] = useState('')
  const [obCollege, setObCollege] = useState('')
  const [obDirectoryId, setObDirectoryId] = useState<string | null>(null)
  const [obManual, setObManual] = useState(false)
  const [obFullName, setObFullName] = useState(user?.name || '')
  const [obEnrollment, setObEnrollment] = useState('')
  const [obDegree, setObDegree] = useState('B.Tech')
  const [obDepartment, setObDepartment] = useState('')
  const [obAcademicYear, setObAcademicYear] = useState('2026-27')
  const [obSemester, setObSemester] = useState('Semester 1')
  const [obSaving, setObSaving] = useState(false)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [overview, setOverview] = useState<Record<string, any> | null>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [assignments, setAssignments] = useState<Array<Record<string, any>>>([])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [exams, setExams] = useState<Array<Record<string, any>>>([])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [grades, setGrades] = useState<Array<Record<string, any>>>([])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [studySessions, setStudySessions] = useState<Array<Record<string, any>>>([])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [careerItems, setCareerItems] = useState<Array<Record<string, any>>>([])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [decks, setDecks] = useState<Array<Record<string, any>>>([])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [timetableEntries, setTimetableEntries] = useState<Array<Record<string, any>>>([])
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [todaysClasses, setTodaysClasses] = useState<Array<Record<string, any>>>([])
  const [dailyDate, setDailyDate] = useState<string>('')
  const [dailyDeadlineAt, setDailyDeadlineAt] = useState<string | null>(null)
  const [dailyDeadlinePassed, setDailyDeadlinePassed] = useState<boolean>(false)
  const [dailyRemainingMs, setDailyRemainingMs] = useState<number>(0)
  const [dailySummary, setDailySummary] = useState<{
    totalCount: number
    presentCount: number
    absentCount: number
    excusedCount: number
    cancelledCount: number
    holidayCount: number
    pendingCount: number
    confirmedCount: number
    confirmationPct: number
  } | null>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [placementOpportunities, setPlacementOpportunities] = useState<Array<Record<string, any>>>([])
  const [busyActionId, setBusyActionId] = useState<string | null>(null)
  const [selectedSubjectId, setSelectedSubjectId] = useState<string | null>(null)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [subjectHistoryRecords, setSubjectHistoryRecords] = useState<Array<Record<string, any>>>([])
  const [subjectHistoryLoading, setSubjectHistoryLoading] = useState<boolean>(false)
  const [historyStatusFilter, setHistoryStatusFilter] = useState<'all' | 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday'>('all')
  const [historyMonthFilter, setHistoryMonthFilter] = useState<string>('all')
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [selectedHistoryRecord, setSelectedHistoryRecord] = useState<Record<string, any> | null>(null)

  // Quick Add modal
  const [quickModal, setQuickModal] = useState(false)
  const [quickTitle, setQuickTitle] = useState('')
  const [quickSub, setQuickSub] = useState('')
  const [quickNum, setQuickNum] = useState('')

  const loadLocal = useCallback(() => {
    if (!db || !userId) return
    const cached = db.getAcademicOverviewCache<Record<string, unknown>>(userId)
    if (cached) setOverview(cached)
    const cachedProf = db.getMeta(userId, 'academic_profile_cache')
    if (cachedProf) {
      try {
        setProfile(JSON.parse(cachedProf))
      } catch {
        // ignore parse errors
      }
    }
    setProfileLoaded(true)
  }, [db, userId])

  const fetchAll = useCallback(async () => {
    if (!userId) return
    setIsFetching(true)
    setLoadError(null)
    try {
      const [profRes, ov] = await Promise.all([
        academicApi.getProfile(),
        academicApi.getOverview(),
      ])
      const loadedProf = (profRes.profile as Record<string, unknown>) ?? null
      setProfile(loadedProf)
      if (loadedProf) {
        setObState(String(loadedProf.state ?? ''))
        setObUniversity(String(loadedProf.universityName ?? ''))
        setObCollege(String(loadedProf.collegeName ?? ''))
        setObFullName(String(loadedProf.fullName ?? user?.name ?? ''))
        setObEnrollment(String(loadedProf.enrollmentNumber ?? ''))
        setObDegree(String(loadedProf.degree ?? 'B.Tech'))
        setObDepartment(String(loadedProf.department ?? ''))
        setObAcademicYear(String(loadedProf.academicYear ?? '2026-27'))
        setObSemester(String(loadedProf.currentSemester ?? 'Semester 1'))
      }
      if (db && loadedProf) {
        db.setMeta(userId, 'academic_profile_cache', JSON.stringify(loadedProf))
      }
      setProfileLoaded(true)
      setOverview(ov)
      if (db) db.saveAcademicOverviewCache(userId, ov)
      const [asg, exm, gpa, stu, car, fls, tt, promptsRes, placRes] = await Promise.all([
        academicApi.listAssignments(),
        academicApi.listExams(),
        academicApi.getGpa(),
        academicApi.listStudy(),
        academicApi.listCareer(),
        academicApi.listFlashcards(),
        academicApi.listTimetable().catch(() => ({ entries: [] })),
        academicApi.listAttendancePrompts().catch(() => ({ pendingPrompts: [], todaysClasses: [] })),
        academicApi.listPlacementOpportunities().catch(() => ({ opportunities: [] })),
      ])
      setAssignments((asg.items as Array<Record<string, unknown>>) ?? [])
      setExams((exm.exams as Array<Record<string, unknown>>) ?? [])
      setGrades((gpa.grades as Array<Record<string, unknown>>) ?? [])
      setStudySessions((stu.sessions as Array<Record<string, unknown>>) ?? [])
      setCareerItems((car.items as Array<Record<string, unknown>>) ?? [])
      setDecks((fls.decks as Array<Record<string, unknown>>) ?? [])
      setTimetableEntries((tt.entries as Array<Record<string, unknown>>) ?? [])
      const pr = promptsRes as Record<string, unknown>
      setTodaysClasses((pr.todaysClasses as Array<Record<string, unknown>>) ?? [])
      setDailyDate(String(pr.date ?? ''))
      setDailyDeadlineAt(pr.deadlineAt ? String(pr.deadlineAt) : null)
      setDailyDeadlinePassed(Boolean(pr.deadlinePassed))
      setDailyRemainingMs(Number(pr.remainingMs ?? 0))
      setDailySummary((pr.summary as typeof dailySummary) ?? null)
      setPlacementOpportunities((placRes.opportunities as Array<Record<string, unknown>>) ?? [])
    } catch (err) {
      loadLocal()
      if (!overview) {
        setLoadError(err instanceof Error ? err.message : 'Unable to load Academic Hub')
      }
    } finally {
      setIsFetching(false)
      setHasLoadedOnce(true)
    }
  }, [db, userId, loadLocal, user?.name, overview])

  useEffect(() => {
    if (!dailyDeadlineAt || dailyDeadlinePassed) return
    const timer = setInterval(() => {
      const left = Math.max(0, new Date(dailyDeadlineAt).getTime() - Date.now())
      setDailyRemainingMs(left)
      if (left === 0) {
        setDailyDeadlinePassed(true)
      }
    }, 15_000)
    return () => clearInterval(timer)
  }, [dailyDeadlineAt, dailyDeadlinePassed])

  const openSubjectHistory = useCallback(async (subjectId: string, semesterId?: string) => {
    setSelectedSubjectId(subjectId)
    setHistoryStatusFilter('all')
    setHistoryMonthFilter('all')
    setSubjectHistoryLoading(true)
    try {
      const res = await academicApi.listSubjectAttendance(subjectId, semesterId)
      setSubjectHistoryRecords(Array.isArray(res.records) ? res.records : [])
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to load subject attendance history', 'warning')
    } finally {
      setSubjectHistoryLoading(false)
    }
  }, [showToast])

  const subjectHistoryMonths = useMemo(() => {
    const s = new Set<string>()
    for (const r of subjectHistoryRecords) {
      const d = String(r.date ?? '')
      if (d.length >= 7) s.add(d.slice(0, 7))
    }
    return Array.from(s).sort((a, b) => b.localeCompare(a))
  }, [subjectHistoryRecords])
  const filteredSubjectHistory = useMemo(() => {
    return subjectHistoryRecords.filter((r) => {
      if (historyMonthFilter !== 'all' && !String(r.date ?? '').startsWith(historyMonthFilter)) return false
      if (historyStatusFilter !== 'all' && String(r.status ?? '') !== historyStatusFilter) return false
      return true
    })
  }, [subjectHistoryRecords, historyMonthFilter, historyStatusFilter])

  const handleMarkClassStatus = async (
    cls: Record<string, unknown>,
    status: 'present' | 'absent' | 'excused' | 'cancelled' | 'holiday',
  ) => {
    if (dailyDeadlinePassed) {
      showToast('Daily attendance confirmation closed at 6:30 PM IST.', 'warning')
      return
    }
    const key = String(cls.timetableEntryId ?? cls._id ?? cls.subjectId ?? '')
    setBusyActionId(key)
    try {
      const todayIso = dailyDate || new Date().toISOString().slice(0, 10)
      await academicApi.recordAttendance({
        subjectId: cls.subjectId,
        date: todayIso,
        status,
        timetableEntryId: cls.timetableEntryId ?? cls._id,
      })
      showToast(`Marked ${status}`, 'success')
      await fetchAll()
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to mark attendance'
      if (/6:30 PM|closed|deadline/i.test(msg)) {
        setDailyDeadlinePassed(true)
      }
      showToast(msg, 'danger')
    } finally {
      setBusyActionId(null)
    }
  }

  const handlePlacementAction = async (
    opportunityId: string,
    action: 'save' | 'unsave' | 'apply' | 'withdraw' | 'track',
  ) => {
    setBusyActionId(opportunityId)
    try {
      await academicApi.placementAction(opportunityId, action)
      showToast(
        action === 'apply'
          ? 'Application submitted'
          : action === 'withdraw'
            ? 'Application withdrawn'
            : action === 'track'
              ? 'Added to Drive Tracking'
              : action === 'save'
                ? 'Opportunity saved'
                : 'Removed from saved',
        'success',
      )
      await fetchAll()
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to update placement action', 'danger')
    } finally {
      setBusyActionId(null)
    }
  }

  const searchIndianInstitutions = async (q: string) => {
    setInstQuery(q)
    try {
      const res = await academicApi.searchInstitutions({ q })
      setInstResults((res.institutions as Array<Record<string, unknown>>) ?? [])
    } catch {
      // ignore offline search error
    }
  }

  const submitOnboarding = async (finalize: boolean) => {
    if (!obState.trim() || !obUniversity.trim() || !obFullName.trim() || !obEnrollment.trim() || !obDegree.trim() || !obDepartment.trim()) {
      showToast('Please fill State, University, Name, Enrollment #, Degree, and Department', 'warning')
      return
    }
    setObSaving(true)
    try {
      const yr = new Date().getFullYear()
      await academicApi.saveProfile({
        country: 'India',
        state: obState.trim(),
        directoryInstitutionId: obDirectoryId,
        universityName: obUniversity.trim(),
        collegeName: obCollege.trim(),
        isManualInstitution: obManual,
        fullName: obFullName.trim(),
        enrollmentNumber: obEnrollment.trim(),
        degree: obDegree.trim(),
        department: obDepartment.trim(),
        admissionYear: yr,
        expectedGraduationYear: yr + 4,
        academicYear: obAcademicYear.trim(),
        currentSemester: obSemester.trim(),
        onboardingStep: finalize ? 4 : 2,
        onboardingCompleted: finalize,
      })
      showToast(finalize ? 'Academic profile completed' : 'Draft saved', 'success')
      await fetchAll()
    } catch {
      showToast('Failed to save academic profile', 'warning')
    } finally {
      setObSaving(false)
    }
  }

  useFocusEffect(
    useCallback(() => {
      loadLocal()
      void fetchAll()
    }, [loadLocal, fetchAll]),
  )

  const handleRefresh = async () => {
    setRefreshing(true)
    await syncNow()
    await fetchAll()
    setRefreshing(false)
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const subjects = (overview?.subjects as Array<Record<string, any>>) ?? []
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const activeSemester = overview?.activeSemester as Record<string, any> | null
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const attendanceSummaries = (overview?.attendanceSummaries as Array<Record<string, any>>) ?? []
  const selectedSubjectObj = useMemo(
    () => (selectedSubjectId ? subjects.find((s) => String(s._id) === selectedSubjectId) ?? null : null),
    [selectedSubjectId, subjects],
  )
  const selectedSubjectSummary = useMemo(
    () => (selectedSubjectId ? attendanceSummaries.find((a) => String(a.subjectId) === selectedSubjectId) ?? null : null),
    [selectedSubjectId, attendanceSummaries],
  )

  const submitQuick = async () => {
    if (!quickTitle.trim() || !userId) {
      showToast('Title is required', 'warning')
      return
    }
    try {
      if (tab === 'manager') {
        if (!activeSemester?._id) {
          await academicApi.createFoundation('semester', {
            academicYear: '2026-27',
            name: quickTitle.trim(),
            isActive: true,
          })
        } else {
          await academicApi.createFoundation('subject', {
            semesterId: activeSemester._id,
            name: quickTitle.trim(),
            code: (quickSub.trim() || 'SUB101').toUpperCase(),
            credits: Number(quickNum) || 4,
          })
        }
      } else if (tab === 'assignments' && activeSemester?._id) {
        await academicApi.createAssignment({
          semesterId: activeSemester._id,
          title: quickTitle.trim(),
          dueDate: quickSub.trim() || today,
          kind: 'assignment',
        })
      } else if (tab === 'exams' && activeSemester?._id) {
        await academicApi.createExam({
          semesterId: activeSemester._id,
          examName: quickTitle.trim(),
          date: quickSub.trim() || today,
          examType: 'midterm',
        })
      } else if (tab === 'gpa' && activeSemester?._id) {
        await academicApi.createGrade({
          semesterId: activeSemester._id,
          subjectName: quickTitle.trim(),
          credits: Number(quickSub) || 4,
          gradePoints: Number(quickNum) || 9,
        })
      } else if (tab === 'study') {
        await academicApi.logStudy({
          subjectName: quickTitle.trim(),
          date: today,
          durationMinutes: Number(quickNum) || 45,
          mode: 'manual',
        })
      } else if (tab === 'drive_tracking') {
        await academicApi.createCareer({
          kind: 'application',
          title: quickTitle.trim(),
          issuerOrCompany: quickSub.trim(),
          status: 'applied',
          datePrimary: today,
        })
      } else if (tab === 'flashcards') {
        await academicApi.createDeck({
          title: quickTitle.trim(),
          cards: [
            {
              id: `c_${Date.now()}`,
              front: quickSub.trim() || quickTitle.trim(),
              back: quickNum.trim() || 'Review note',
              nextReviewDate: today,
            },
          ],
        })
      }
      showToast('Saved', 'success')
      setQuickModal(false)
      setQuickTitle('')
      setQuickSub('')
      setQuickNum('')
      await fetchAll()
    } catch {
      if (db && (tab === 'study' || tab === 'assignments' || tab === 'flashcards')) {
        const entityType =
          tab === 'study' ? 'studySession' : tab === 'assignments' ? 'academicAssignment' : 'flashcardDeck'
        db.saveLocalAcademicRecord(userId, entityType, `local_${generateUuid()}`, {
          title: quickTitle.trim(),
          date: today,
          durationMinutes: Number(quickNum) || 45,
        })
        showToast('Saved offline', 'info')
        setQuickModal(false)
      } else {
        showToast('Unable to save online', 'warning')
      }
    }
  }

  if (profileLoaded && (!profile || !profile.onboardingCompleted)) {
    return (
      <Screen refreshing={refreshing} onRefresh={handleRefresh}>
        <View style={styles.headerRow}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 4 }}>
            <Ionicons name="chevron-back" size={22} color={palette.text} />
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={[styles.title, { color: palette.text }]}>Academic Profile Setup</Text>
            <Text style={[styles.subtitle, { color: palette.textMuted }]}>
              {profile && !profile.onboardingCompleted ? 'Continue your saved setup' : 'Complete your student profile to unlock Academic'}
            </Text>
          </View>
        </View>

        <GlassCard style={{ marginBottom: 12 }}>
          <Text style={[styles.cardTitle, { color: palette.text, marginBottom: 8 }]}>1. Search Indian University / College</Text>
          <TextInput
            placeholder="Search university, college, city, or state..."
            placeholderTextColor={palette.textMuted}
            value={instQuery}
            onChangeText={(v) => void searchIndianInstitutions(v)}
            style={[styles.input, { color: palette.text, borderColor: palette.border }]}
          />
          {instResults.slice(0, 5).map((inst) => (
            <TouchableOpacity
              key={String(inst._id)}
              onPress={() => {
                const isCol = inst.type === 'affiliated_college' || inst.type === 'autonomous_college'
                setObDirectoryId(String(inst._id))
                setObState(String(inst.state ?? ''))
                setObUniversity(isCol ? String(inst.affiliatedUniversityName || inst.name) : String(inst.name))
                setObCollege(isCol ? String(inst.name) : '')
                setObManual(inst.verificationStatus === 'manual_unverified')
              }}
              style={{ paddingVertical: 8, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: palette.border }}
            >
              <Text style={{ color: palette.text, fontWeight: '600', fontSize: 13 }}>{String(inst.name)}</Text>
              <Text style={{ color: palette.textMuted, fontSize: 11 }}>{String(inst.city ?? '')}, {String(inst.state ?? '')}</Text>
            </TouchableOpacity>
          ))}
          <TextInput placeholder="State / UT *" placeholderTextColor={palette.textMuted} value={obState} onChangeText={setObState} style={[styles.input, { color: palette.text, borderColor: palette.border, marginTop: 8 }]} />
          <TextInput placeholder="University Name *" placeholderTextColor={palette.textMuted} value={obUniversity} onChangeText={setObUniversity} style={[styles.input, { color: palette.text, borderColor: palette.border }]} />
          <TextInput placeholder="College Name (optional)" placeholderTextColor={palette.textMuted} value={obCollege} onChangeText={setObCollege} style={[styles.input, { color: palette.text, borderColor: palette.border }]} />
        </GlassCard>

        <GlassCard style={{ marginBottom: 12 }}>
          <Text style={[styles.cardTitle, { color: palette.text, marginBottom: 8 }]}>2. Student & Academic Details</Text>
          <TextInput placeholder="Full Name *" placeholderTextColor={palette.textMuted} value={obFullName} onChangeText={setObFullName} style={[styles.input, { color: palette.text, borderColor: palette.border }]} />
          <TextInput placeholder="Enrollment / Student ID *" placeholderTextColor={palette.textMuted} value={obEnrollment} onChangeText={setObEnrollment} style={[styles.input, { color: palette.text, borderColor: palette.border }]} />
          <TextInput placeholder="Degree (e.g. B.Tech) *" placeholderTextColor={palette.textMuted} value={obDegree} onChangeText={setObDegree} style={[styles.input, { color: palette.text, borderColor: palette.border }]} />
          <TextInput placeholder="Department *" placeholderTextColor={palette.textMuted} value={obDepartment} onChangeText={setObDepartment} style={[styles.input, { color: palette.text, borderColor: palette.border }]} />
          <TextInput placeholder="Academic Year (e.g. 2026-27) *" placeholderTextColor={palette.textMuted} value={obAcademicYear} onChangeText={setObAcademicYear} style={[styles.input, { color: palette.text, borderColor: palette.border }]} />
          <TextInput placeholder="Current Semester (e.g. Semester 1) *" placeholderTextColor={palette.textMuted} value={obSemester} onChangeText={setObSemester} style={[styles.input, { color: palette.text, borderColor: palette.border }]} />
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
            <Button title="Save Draft" variant="secondary" onPress={() => void submitOnboarding(false)} loading={obSaving} style={{ flex: 1 }} />
            <Button title="Complete Setup" onPress={() => void submitOnboarding(true)} loading={obSaving} style={{ flex: 1 }} />
          </View>
        </GlassCard>
      </Screen>
    )
  }

  return (
    <Screen refreshing={refreshing} onRefresh={handleRefresh}>
      <View style={styles.headerRow}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={{ padding: 4 }}>
          <Ionicons name="chevron-back" size={22} color={palette.text} />
        </TouchableOpacity>
        <View style={{ flex: 1 }}>
          <Text style={[styles.title, { color: palette.text }]}>Academic Hub</Text>
          <Text style={[styles.subtitle, { color: palette.textMuted }]}>
            {activeSemester ? `${activeSemester.name} (${activeSemester.academicYear})` : 'Setup semester in Manager'}
          </Text>
        </View>
        <Badge
          label={syncState.isOnline ? 'Synced' : 'Offline'}
          tone={syncState.isOnline ? 'success' : 'warning'}
        />
      </View>

      <SyncBanner syncState={syncState} onSyncPress={() => void handleRefresh()} />

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
        <View style={styles.tabRow}>
          {MODULE_TABS.map((t) => (
            <TouchableOpacity
              key={t.key}
              onPress={() => setTab(t.key)}
              style={[
                styles.tabPill,
                { backgroundColor: tab === t.key ? palette.accent : palette.surfaceMuted },
              ]}
            >
              <Text style={{ color: tab === t.key ? '#fff' : palette.textSecondary, fontSize: 12, fontWeight: '600' }}>
                {t.label}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </ScrollView>

      {isFetching && !hasLoadedOnce ? (
        <GlassCard style={{ alignItems: 'center', paddingVertical: 24, gap: 10 }}>
          <ActivityIndicator size="small" color={palette.accent} />
          <Text style={{ color: palette.text, fontSize: 13.5, fontWeight: '600' }}>
            {tab === 'exams'
              ? 'Loading exam details...'
              : tab === 'attendance'
                ? 'Loading attendance records...'
                : tab === 'gpa'
                  ? 'Loading GPA & CGPA records...'
                  : tab === 'study'
                    ? 'Loading study analytics...'
                    : tab === 'manager'
                      ? 'Loading academic manager...'
                      : 'Loading academic details...'}
          </Text>
          <Text style={{ color: palette.textMuted, fontSize: 12 }}>
            Syncing your latest Academic Hub records.
          </Text>
        </GlassCard>
      ) : loadError && !hasLoadedOnce && !overview ? (
        <GlassCard style={{ alignItems: 'center', paddingVertical: 22, gap: 10 }}>
          <Ionicons name="alert-circle-outline" size={24} color="#dc2626" />
          <Text style={{ color: palette.text, fontSize: 14, fontWeight: '700' }}>
            Failed to load Academic Hub
          </Text>
          <Text style={{ color: palette.textMuted, fontSize: 12, textAlign: 'center' }}>
            {loadError}
          </Text>
          <Button title="Retry" onPress={() => void fetchAll()} />
        </GlassCard>
      ) : (
        <>
      {tab === 'overview' && (
        <View style={{ gap: 10 }}>
          <View style={styles.kpiRow}>
            <GlassCard style={styles.kpiBox}>
              <Text style={[styles.kpiVal, { color: palette.text }]}>{subjects.length}</Text>
              <Text style={[styles.kpiLbl, { color: palette.textMuted }]}>Subjects</Text>
            </GlassCard>
            <GlassCard style={styles.kpiBox}>
              <Text style={[styles.kpiVal, { color: palette.text }]}>
                {String(overview?.overallAttendancePct ?? 100)}%
              </Text>
              <Text style={[styles.kpiLbl, { color: palette.textMuted }]}>Attendance</Text>
            </GlassCard>
            <GlassCard style={styles.kpiBox}>
              <Text style={[styles.kpiVal, { color: palette.accent }]}>
                {String((overview?.overallCgpa as { gpa?: number })?.gpa ?? 0)}
              </Text>
              <Text style={[styles.kpiLbl, { color: palette.textMuted }]}>CGPA</Text>
            </GlassCard>
          </View>

          <GlassCard>
            <Text style={[styles.cardTitle, { color: palette.text }]}>Quick Module Access</Text>
            <Text style={[styles.cardSub, { color: palette.textMuted }]}>
              Pending Assignments: {assignments.filter((a) => a.status !== 'submitted' && a.status !== 'evaluated').length} ·
              Upcoming Exams: {exams.length} · Study Sessions: {studySessions.length} ·
              Flashcard Decks: {decks.length}
            </Text>
          </GlassCard>
        </View>
      )}

      {tab !== 'overview' && tab !== 'attendance' && tab !== 'profile' && (
        <Button title={`+ Add in ${MODULE_TABS.find((m) => m.key === tab)?.label}`} onPress={() => setQuickModal(true)} style={{ marginBottom: 12 }} />
      )}

      {tab === 'manager' && (
        <>
          <Text style={[styles.sectionTitle, { color: palette.text, marginTop: 4, marginBottom: 8 }]}>
            Weekly Timetable ({timetableEntries.length})
          </Text>
          {timetableEntries.length === 0 ? (
            <EmptyState icon="calendar-outline" title="No timetable slots saved" subtitle="Scan or import your timetable on Web/Desktop to sync slots here." />
          ) : (
            timetableEntries.map((slot) => (
              <GlassCard key={String(slot._id)} style={{ marginBottom: 8 }}>
                <View style={styles.rowBetween}>
                  <Text style={[styles.cardTitle, { color: palette.text }]}>
                    {String(slot.dayName ?? `Day ${slot.dayOfWeek ?? ''}`)} · {String(slot.startTime ?? '')}–{String(slot.endTime ?? '')}
                  </Text>
                  <Badge label={String(slot.classType ?? 'L')} tone="accent" />
                </View>
                <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                  {String(slot.subjectCode ?? 'Class')} · Room {String(slot.roomNumber ?? 'TBD')}
                  {slot.groupCode ? ` · Group ${String(slot.groupCode)}` : ''}
                </Text>
              </GlassCard>
            ))
          )}
        </>
      )}

      {tab === 'attendance' && (
        <>
          {todaysClasses.length > 0 && (
            <View style={{ marginBottom: 14 }}>
              <GlassCard style={{ marginBottom: 10 }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <Text style={[styles.sectionTitle, { color: palette.text, flex: 1 }]}>
                    {dailyDeadlinePassed
                      ? `Today's Attendance Completed${dailyDate ? ` — ${dailyDate}` : ''}`
                      : `Today's Classes (${todaysClasses.length})`}
                  </Text>
                  <Badge
                    label={
                      dailyDeadlinePassed
                        ? 'Closed (6:30 PM IST)'
                        : `${Math.ceil(dailyRemainingMs / 60000)}m left`
                    }
                    tone={dailyDeadlinePassed ? (dailySummary?.pendingCount === 0 ? 'success' : 'neutral') : 'accent'}
                  />
                </View>
                {dailySummary ? (
                  <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                    Total: {dailySummary.totalCount} · Present: {dailySummary.presentCount} · Absent: {dailySummary.absentCount} · Excused: {dailySummary.excusedCount} · Cancelled: {dailySummary.cancelledCount}
                    {dailySummary.holidayCount > 0 ? ` · Holiday: ${dailySummary.holidayCount}` : ''}
                    {dailySummary.pendingCount > 0 ? ` · Pending: ${dailySummary.pendingCount}` : ''}
                    {` · Confirmation: ${dailySummary.confirmationPct}%`}
                  </Text>
                ) : null}
                {dailyDeadlinePassed && dailySummary?.pendingCount === 0 ? (
                  <Text style={{ fontSize: 11.5, fontWeight: '600', color: '#16A34A', marginTop: 4 }}>
                    All required confirmations submitted (100%).
                  </Text>
                ) : null}
              </GlassCard>

              {todaysClasses.map((cls, idx) => {
                const key = String(cls.timetableEntryId ?? cls._id ?? idx)
                const currentStatus = String(cls.status ?? 'pending').toLowerCase()
                const busy = busyActionId === key
                const statuses = [
                  { id: 'present' as const, label: 'Present', color: '#16A34A' },
                  { id: 'absent' as const, label: 'Absent', color: '#DC2626' },
                  { id: 'excused' as const, label: 'Excused', color: '#2563EB' },
                  { id: 'cancelled' as const, label: 'Cancelled', color: '#64748B' },
                  { id: 'holiday' as const, label: 'Holiday', color: '#7C3AED' },
                ]
                const statusColor =
                  statuses.find((s) => s.id === currentStatus)?.color ?? '#D97706'
                const statusLabel =
                  statuses.find((s) => s.id === currentStatus)?.label ?? 'Pending'
                return (
                  <GlassCard key={key} style={{ marginBottom: 10 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                      <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>
                        {String(cls.subjectName ?? cls.subjectCode ?? 'Class')}
                      </Text>
                      <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: `${statusColor}22` }}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: statusColor }}>{statusLabel}</Text>
                      </View>
                    </View>
                    <Text style={[styles.cardSub, { color: palette.textMuted, marginBottom: dailyDeadlinePassed ? 0 : 8 }]}>
                      {cls.subjectCode ? `${String(cls.subjectCode)} · ` : ''}
                      {String(cls.startTime ?? '')} - {String(cls.endTime ?? '')}
                      {cls.facultyName ? ` · ${String(cls.facultyName)}` : ''}
                      {cls.roomNumber || cls.room ? ` · Room ${String(cls.roomNumber ?? cls.room)}` : ''}
                    </Text>
                    {!dailyDeadlinePassed && (
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {statuses.map((st) => {
                          const selected = currentStatus === st.id
                          return (
                            <TouchableOpacity
                              key={st.id}
                              disabled={busy || selected}
                              onPress={() => void handleMarkClassStatus(cls, st.id)}
                              style={{
                                paddingHorizontal: 10,
                                paddingVertical: 6,
                                borderRadius: 999,
                                backgroundColor: selected ? st.color : palette.surface,
                                borderWidth: 1,
                                borderColor: selected ? st.color : palette.border,
                                opacity: busy ? 0.6 : 1,
                              }}
                            >
                              <Text style={{ fontSize: 11.5, fontWeight: '600', color: selected ? '#FFF' : palette.text }}>
                                {selected ? `✓ ${st.label}` : st.label}
                              </Text>
                            </TouchableOpacity>
                          )
                        })}
                      </View>
                    )}
                  </GlassCard>
                )
              })}
            </View>
          )}
          {selectedSubjectId && selectedSubjectObj ? (
            <View style={{ marginBottom: 14 }}>
              <TouchableOpacity
                onPress={() => setSelectedSubjectId(null)}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 }}
              >
                <Ionicons name="arrow-back" size={18} color={palette.accent} />
                <Text style={{ fontSize: 13.5, fontWeight: '700', color: palette.accent }}>
                  Back to Attendance
                </Text>
              </TouchableOpacity>

              <GlassCard style={{ marginBottom: 10 }}>
                <Text style={[styles.cardTitle, { color: palette.text }]}>
                  {String(selectedSubjectObj.code ?? '')} · {String(selectedSubjectObj.name ?? 'Subject')}
                </Text>
                {selectedSubjectObj.facultyName ? (
                  <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                    Faculty: {String(selectedSubjectObj.facultyName)}
                  </Text>
                ) : null}
                {selectedSubjectSummary ? (
                  <Text style={[styles.cardSub, { color: selectedSubjectSummary.belowTarget ? '#ef4444' : '#16A34A', marginTop: 4 }]}>
                    Attendance: {String(selectedSubjectSummary.percentage)}% ({String(selectedSubjectSummary.attendedCount)}/{String(selectedSubjectSummary.totalCountedClasses)}) · Target {String(selectedSubjectSummary.targetPercentage ?? 75)}%
                    {!selectedSubjectSummary.belowTarget && Number(selectedSubjectSummary.totalCountedClasses) > 0
                      ? ` · Can skip ${String(selectedSubjectSummary.canSkipSafelyCount ?? 0)} more`
                      : ''}
                  </Text>
                ) : null}
                {selectedSubjectSummary ? (
                  <Text style={[styles.cardSub, { color: palette.textMuted, marginTop: 4 }]}>
                    Present: {subjectHistoryRecords.filter((r) => r.status === 'present').length} · Absent: {String(selectedSubjectSummary.absentCount ?? 0)} · Excused: {String(selectedSubjectSummary.excusedCount ?? 0)} · Cancelled: {String(selectedSubjectSummary.cancelledCount ?? 0)}
                  </Text>
                ) : null}
              </GlassCard>

              {subjectHistoryMonths.length > 0 && (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
                  <View style={{ flexDirection: 'row', gap: 6 }}>
                    {['all', ...subjectHistoryMonths].map((m) => {
                      const active = historyMonthFilter === m
                      return (
                        <TouchableOpacity
                          key={m}
                          onPress={() => setHistoryMonthFilter(m)}
                          style={{
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                            borderRadius: 999,
                            backgroundColor: active ? palette.accent : palette.surface,
                            borderWidth: 1,
                            borderColor: active ? palette.accent : palette.border,
                          }}
                        >
                          <Text style={{ fontSize: 11.5, fontWeight: '600', color: active ? '#FFF' : palette.text }}>
                            {m === 'all' ? 'All Months' : m}
                          </Text>
                        </TouchableOpacity>
                      )
                    })}
                  </View>
                </ScrollView>
              )}

              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                <View style={{ flexDirection: 'row', gap: 6 }}>
                  {(['all', 'present', 'absent', 'excused', 'cancelled', 'holiday'] as const).map((st) => {
                    const active = historyStatusFilter === st
                    return (
                      <TouchableOpacity
                        key={st}
                        onPress={() => setHistoryStatusFilter(st)}
                        style={{
                          paddingHorizontal: 10,
                          paddingVertical: 6,
                          borderRadius: 999,
                          backgroundColor: active ? palette.accent : palette.surface,
                          borderWidth: 1,
                          borderColor: active ? palette.accent : palette.border,
                        }}
                      >
                        <Text style={{ fontSize: 11.5, fontWeight: '600', color: active ? '#FFF' : palette.text }}>
                          {st.charAt(0).toUpperCase() + st.slice(1)}
                        </Text>
                      </TouchableOpacity>
                    )
                  })}
                </View>
              </ScrollView>

              {subjectHistoryLoading ? (
                <ActivityIndicator color={palette.accent} style={{ marginVertical: 20 }} />
              ) : filteredSubjectHistory.length === 0 ? (
                <EmptyState icon="calendar-outline" title="No attendance records" subtitle="No matching attendance sessions for this subject." />
              ) : (
                filteredSubjectHistory.map((rec, idx) => {
                  const st = String(rec.status ?? 'pending')
                  const colorMap: Record<string, string> = {
                    present: '#16A34A',
                    absent: '#DC2626',
                    excused: '#2563EB',
                    cancelled: '#64748B',
                    holiday: '#7C3AED',
                    pending: '#D97706',
                  }
                  const col = colorMap[st] ?? '#D97706'
                  return (
                    <TouchableOpacity
                      key={String(rec._id ?? idx)}
                      activeOpacity={0.75}
                      onPress={() => setSelectedHistoryRecord(rec)}
                    >
                      <GlassCard style={{ marginBottom: 8 }}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                          <Text style={[styles.cardTitle, { color: palette.text }]}>{String(rec.date ?? '')}</Text>
                          <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: `${col}22` }}>
                            <Text style={{ fontSize: 11, fontWeight: '700', color: col }}>
                              {st.charAt(0).toUpperCase() + st.slice(1)}
                            </Text>
                          </View>
                        </View>
                        <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                          {rec.startTime && rec.endTime ? `${String(rec.startTime)}–${String(rec.endTime)} · ` : ''}
                          {String(rec.facultyName ?? selectedSubjectObj.facultyName ?? rec.sessionLabel ?? 'Session')}
                          {rec.roomNumber ? ` · Room ${String(rec.roomNumber)}` : ''}
                        </Text>
                      </GlassCard>
                    </TouchableOpacity>
                  )
                })
              )}

              <Modal
                visible={Boolean(selectedHistoryRecord)}
                transparent
                animationType="fade"
                onRequestClose={() => setSelectedHistoryRecord(null)}
              >
                <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'center', padding: 20 }}>
                  <GlassCard>
                    <Text style={[styles.cardTitle, { color: palette.text, marginBottom: 8 }]}>
                      Class Attendance Details
                    </Text>
                    {selectedHistoryRecord ? (
                      <>
                        <Text style={[styles.cardSub, { color: palette.text }]}>
                          Date: {String(selectedHistoryRecord.date ?? '—')}
                        </Text>
                        <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                          Time: {selectedHistoryRecord.startTime && selectedHistoryRecord.endTime ? `${String(selectedHistoryRecord.startTime)}–${String(selectedHistoryRecord.endTime)}` : '—'}
                        </Text>
                        <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                          Faculty: {String(selectedHistoryRecord.facultyName ?? selectedSubjectObj.facultyName ?? '—')}
                        </Text>
                        <Text style={[styles.cardSub, { color: palette.textMuted }]}>
                          Room: {String(selectedHistoryRecord.roomNumber ?? '—')}
                        </Text>
                        <Text style={[styles.cardSub, { color: palette.textMuted, marginBottom: 12 }]}>
                          Status: {String(selectedHistoryRecord.status ?? 'pending')}
                        </Text>
                      </>
                    ) : null}
                    <Button title="Close" onPress={() => setSelectedHistoryRecord(null)} />
                  </GlassCard>
                </View>
              </Modal>
            </View>
          ) : attendanceSummaries.length === 0 ? (
            <EmptyState icon="checkmark-circle-outline" title="No attendance records" subtitle="Add subjects to track attendance summaries." />
          ) : (
            attendanceSummaries.map((a) => {
              const subObj = subjects.find((s) => s._id === a.subjectId)
              return (
                <TouchableOpacity
                  key={String(a.subjectId)}
                  activeOpacity={0.75}
                  onPress={() => void openSubjectHistory(String(a.subjectId), subObj?.semesterId ? String(subObj.semesterId) : undefined)}
                >
                  <GlassCard style={{ marginBottom: 10 }}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>
                        {String(subObj?.code ? `${subObj.code} · ` : '')}{String(subObj?.name ?? 'Subject')} — {String(a.percentage)}%
                      </Text>
                      <Ionicons name="chevron-forward" size={16} color={palette.textMuted} />
                    </View>
                    <Text style={[styles.cardSub, { color: a.belowTarget ? '#ef4444' : palette.textMuted }]}>
                      Attended {String(a.attendedCount)}/{String(a.totalCountedClasses)}
                      {a.impossibilityReason
                        ? ` · ${String(a.impossibilityReason)}`
                        : a.belowTarget
                          ? ` · Need ${String(a.classesNeededToReachTarget)} consecutive classes`
                          : ''}
                    </Text>
                  </GlassCard>
                </TouchableOpacity>
              )
            })
          )}
        </>
      )}

      {tab === 'assignments' && assignments.map((a) => (
        <GlassCard key={String(a._id)} style={{ marginBottom: 10 }}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>{String(a.title)}</Text>
          <Text style={[styles.cardSub, { color: palette.textMuted }]}>{String(a.kind)} · {String(a.effectiveStatus ?? a.status)} · Due {String(a.dueDate ?? 'N/A')}</Text>
        </GlassCard>
      ))}

      {tab === 'exams' && exams.map((e) => (
        <GlassCard key={String(e._id)} style={{ marginBottom: 10 }}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>{String(e.examName)}</Text>
          <Text style={[styles.cardSub, { color: palette.textMuted }]}>{String(e.date)} {String(e.startTime ?? '')} · {String(e.mode)}</Text>
        </GlassCard>
      ))}

      {tab === 'gpa' && grades.map((g) => (
        <GlassCard key={String(g._id)} style={{ marginBottom: 10 }}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>{String(g.subjectName)}</Text>
          <Text style={[styles.cardSub, { color: palette.textMuted }]}>{String(g.credits)} credits · {String(g.gradeLetter ?? '—')} ({String(g.gradePoints)})</Text>
        </GlassCard>
      ))}

      {tab === 'study' && studySessions.map((s) => (
        <GlassCard key={String(s._id)} style={{ marginBottom: 10 }}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>{String(s.subjectName ?? 'General Study')}</Text>
          <Text style={[styles.cardSub, { color: palette.textMuted }]}>{String(s.date)} · {String(s.durationMinutes)}m ({String(s.mode)})</Text>
        </GlassCard>
      ))}

      {tab === 'jobs' && (
        <>
          <Text style={[styles.sectionTitle, { color: palette.text, marginBottom: 8 }]}>
            Jobs &amp; Placement Drives ({placementOpportunities.length})
          </Text>
          {placementOpportunities.length === 0 ? (
            <EmptyState icon="briefcase-outline" title="No active jobs or drives" subtitle="Published campus jobs will appear here automatically." />
          ) : (
            placementOpportunities.map((opp) => {
              const oid = String(opp._id)
              const elig = opp.eligibility as { status?: string; summary?: string } | undefined
              const app = opp.application as { status?: string; saved?: boolean } | undefined
              const isBusy = busyActionId === oid
              const applied = app?.status && app.status !== 'not_applied' && app.status !== 'withdrawn' && app.status !== 'saved'
              const eligTone =
                elig?.status === 'eligible'
                  ? 'success'
                  : elig?.status === 'not_eligible'
                    ? 'danger'
                    : 'warning'
              return (
                <GlassCard key={oid} style={{ marginBottom: 10 }}>
                  <View style={styles.rowBetween}>
                    <Text style={[styles.cardTitle, { color: palette.text, flex: 1 }]}>
                      {String(opp.companyName)} — {String(opp.title)}
                    </Text>
                    <Badge
                      label={
                        elig?.status === 'eligible'
                          ? 'Eligible'
                          : elig?.status === 'not_eligible'
                            ? 'Not Eligible'
                            : 'Verify Profile'
                      }
                      tone={eligTone}
                    />
                  </View>
                  <Text style={[styles.cardSub, { color: palette.textMuted, marginTop: 2 }]}>
                    {String(opp.location ?? 'Campus')} · {String(opp.workMode ?? 'onsite')} · {String(opp.ctcDisplay ?? 'CTC TBA')}
                  </Text>
                  {elig?.summary ? (
                    <Text style={[styles.cardSub, { color: palette.textSecondary, marginTop: 4 }]}>{elig.summary}</Text>
                  ) : null}
                  <View style={[styles.actionRow, { marginTop: 8 }]}>
                    <Button
                      title={app?.saved ? 'Saved' : 'Save'}
                      variant="secondary"
                      disabled={isBusy}
                      onPress={() => void handlePlacementAction(oid, app?.saved ? 'unsave' : 'save')}
                    />
                    <Button
                      title="Track"
                      variant="secondary"
                      disabled={isBusy || elig?.status === 'not_eligible'}
                      onPress={() => void handlePlacementAction(oid, 'track')}
                    />
                    {applied ? (
                      <Badge label={`Status: ${String(app?.status)}`} tone="accent" />
                    ) : (
                      <Button
                        title="Apply"
                        disabled={isBusy || elig?.status === 'not_eligible'}
                        onPress={() => void handlePlacementAction(oid, 'apply')}
                      />
                    )}
                  </View>
                </GlassCard>
              )
            })
          )}
        </>
      )}

      {tab === 'drive_tracking' && (
        <>
          <Text style={[styles.sectionTitle, { color: palette.text, marginBottom: 8 }]}>
            Drive Tracking ({careerItems.length})
          </Text>
          {careerItems.length === 0 ? (
            <EmptyState icon="clipboard-outline" title="No tracked applications" subtitle="Add applications manually or track jobs from the Jobs tab." />
          ) : (
            careerItems.map((c) => (
              <GlassCard key={String(c._id)} style={{ marginBottom: 10 }}>
                <Text style={[styles.cardTitle, { color: palette.text }]}>{String(c.title)}</Text>
                <Text style={[styles.cardSub, { color: palette.textMuted }]}>{String(c.kind)} · {String(c.issuerOrCompany ?? '')} · {String(c.status ?? '')}</Text>
              </GlassCard>
            ))
          )}
        </>
      )}

      {tab === 'flashcards' && decks.map((d) => (
        <GlassCard key={String(d._id)} style={{ marginBottom: 10 }}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>{String(d.title)}</Text>
          <Text style={[styles.cardSub, { color: palette.textMuted }]}>{(d.cards as unknown[])?.length ?? 0} cards</Text>
        </GlassCard>
      ))}

      {tab === 'profile' && profile && (
        <>
          <GlassCard style={{ marginBottom: 12 }}>
            <Text style={[styles.cardTitle, { color: palette.text }]}>{String(profile.fullName)} ({String(profile.enrollmentNumber)})</Text>
            <Text style={[styles.cardSub, { color: palette.textMuted, marginBottom: 8 }]}>
              {String(profile.collegeName || profile.universityName)} · {String(profile.degree)} ({String(profile.department)}) · {String(profile.studentStatus)}
            </Text>
            <Text style={[styles.cardSub, { color: palette.textMuted, marginBottom: 10 }]}>
              {String(profile.academicYear)} · {String(profile.currentSemester)} · Scale: {String(profile.maxGpaScale)}
            </Text>
            {profile.studentStatus !== 'graduated' && (
              <Button
                title="Mark as Graduated"
                variant="secondary"
                onPress={async () => {
                  await academicApi.patchProfile('mark_graduated', {})
                  showToast('Marked as Graduated', 'success')
                  await fetchAll()
                }}
              />
            )}
          </GlassCard>
          <StudentAcademicVerificationSection onChanged={() => void fetchAll()} />
        </>
      )}
        </>
      )}

      <Modal visible={quickModal} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalBody, { backgroundColor: palette.surface }]}>
            <Text style={[styles.modalTitle, { color: palette.text }]}>Add Record</Text>
            <TextInput
              placeholder="Title / Name"
              placeholderTextColor={palette.textMuted}
              value={quickTitle}
              onChangeText={setQuickTitle}
              style={[styles.input, { color: palette.text, borderColor: palette.border }]}
            />
            <TextInput
              placeholder={tab === 'manager' ? 'Code (e.g. CS301)' : tab === 'gpa' ? 'Credits' : 'Date / Company / Question'}
              placeholderTextColor={palette.textMuted}
              value={quickSub}
              onChangeText={setQuickSub}
              style={[styles.input, { color: palette.text, borderColor: palette.border }]}
            />
            <TextInput
              placeholder={tab === 'gpa' ? 'Grade Points' : tab === 'study' ? 'Minutes' : 'Value / Answer (optional)'}
              placeholderTextColor={palette.textMuted}
              value={quickNum}
              onChangeText={setQuickNum}
              style={[styles.input, { color: palette.text, borderColor: palette.border }]}
            />
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
              <Button title="Cancel" variant="secondary" onPress={() => setQuickModal(false)} style={{ flex: 1 }} />
              <Button title="Save" onPress={() => void submitQuick()} style={{ flex: 1 }} />
            </View>
          </View>
        </View>
      </Modal>
    </Screen>
  )
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 12 },
  title: { fontSize: 22, fontWeight: '700' },
  subtitle: { fontSize: 12, marginTop: 2 },
  tabRow: { flexDirection: 'row', gap: 6 },
  tabPill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999 },
  kpiRow: { flexDirection: 'row', gap: 8 },
  kpiBox: { flex: 1, alignItems: 'center', paddingVertical: 12 },
  kpiVal: { fontSize: 20, fontWeight: '700' },
  kpiLbl: { fontSize: 11, marginTop: 2 },
  cardTitle: { fontSize: 15, fontWeight: '600' },
  cardSub: { fontSize: 12, marginTop: 3 },
  sectionTitle: { fontSize: 14, fontWeight: '700' },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalBody: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 18 },
  modalTitle: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 10, fontSize: 14 },
})
