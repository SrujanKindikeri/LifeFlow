import React, { useCallback, useMemo, useState } from 'react'
import {
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import Ionicons from '@react-native-vector-icons/ionicons'
import { academicApi } from '../src/api/domain'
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
  | 'career'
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
  { key: 'career', label: 'Career' },
  { key: 'flashcards', label: 'Cards' },
]

export default function AcademicScreen() {
  const navigation = useNavigation()
  const { palette } = useAppTheme()
  const { user, userId, db, syncState, syncNow } = useAuthSync()
  const { showToast } = useToast()

  const timezone = user?.timezone || 'Asia/Kolkata'
  const today = useMemo(() => formatYmdLocal(new Date(), timezone), [timezone])

  const [tab, setTab] = useState<ModuleTab>('overview')
  const [refreshing, setRefreshing] = useState(false)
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
      const [asg, exm, gpa, stu, car, fls] = await Promise.all([
        academicApi.listAssignments(),
        academicApi.listExams(),
        academicApi.getGpa(),
        academicApi.listStudy(),
        academicApi.listCareer(),
        academicApi.listFlashcards(),
      ])
      setAssignments((asg.items as Array<Record<string, unknown>>) ?? [])
      setExams((exm.exams as Array<Record<string, unknown>>) ?? [])
      setGrades((gpa.grades as Array<Record<string, unknown>>) ?? [])
      setStudySessions((stu.sessions as Array<Record<string, unknown>>) ?? [])
      setCareerItems((car.items as Array<Record<string, unknown>>) ?? [])
      setDecks((fls.decks as Array<Record<string, unknown>>) ?? [])
    } catch {
      loadLocal()
    }
  }, [db, userId, loadLocal, user?.name])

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
      } else if (tab === 'career') {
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
        subjects.length === 0 ? (
          <EmptyState icon="book-outline" title="No subjects yet" subtitle="Add a semester first, then add subjects." />
        ) : (
          subjects.map((s) => (
            <GlassCard key={String(s._id)} style={{ marginBottom: 10 }}>
              <Text style={[styles.cardTitle, { color: palette.text }]}>{String(s.code)} · {String(s.name)}</Text>
              <Text style={[styles.cardSub, { color: palette.textMuted }]}>{String(s.credits)} credits · {String(s.progressPercent ?? 0)}%</Text>
            </GlassCard>
          ))
        )
      )}

      {tab === 'attendance' && (
        attendanceSummaries.length === 0 ? (
          <EmptyState icon="checkmark-circle-outline" title="No attendance records" subtitle="Add subjects and mark Present/Absent." />
        ) : (
          attendanceSummaries.map((a) => (
            <GlassCard key={String(a.subjectId)} style={{ marginBottom: 10 }}>
              <Text style={[styles.cardTitle, { color: palette.text }]}>
                {String(subjects.find((s) => s._id === a.subjectId)?.name ?? 'Subject')} — {String(a.percentage)}%
              </Text>
              <Text style={[styles.cardSub, { color: a.belowTarget ? '#ef4444' : palette.textMuted }]}>
                Attended {String(a.attendedCount)}/{String(a.totalCountedClasses)}
                {a.impossibilityReason
                  ? ` · ${String(a.impossibilityReason)}`
                  : a.belowTarget
                    ? ` · Need ${String(a.classesNeededToReachTarget)} consecutive classes`
                    : ''}
              </Text>
            </GlassCard>
          ))
        )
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

      {tab === 'career' && careerItems.map((c) => (
        <GlassCard key={String(c._id)} style={{ marginBottom: 10 }}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>{String(c.title)}</Text>
          <Text style={[styles.cardSub, { color: palette.textMuted }]}>{String(c.kind)} · {String(c.issuerOrCompany ?? '')} · {String(c.status ?? '')}</Text>
        </GlassCard>
      ))}

      {tab === 'flashcards' && decks.map((d) => (
        <GlassCard key={String(d._id)} style={{ marginBottom: 10 }}>
          <Text style={[styles.cardTitle, { color: palette.text }]}>{String(d.title)}</Text>
          <Text style={[styles.cardSub, { color: palette.textMuted }]}>{(d.cards as unknown[])?.length ?? 0} cards</Text>
        </GlassCard>
      ))}

      {tab === 'profile' && profile && (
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
  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' },
  modalBody: { borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 18 },
  modalTitle: { fontSize: 18, fontWeight: '700', marginBottom: 12 },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 10, fontSize: 14 },
})
