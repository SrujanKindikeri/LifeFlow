/**
 * lib/academic/engine.ts — Pure, isomorphic Academic calculation engines:
 *   1. Attendance Percentage & Consecutive Classes Required Calculator
 *   2. Configurable GPA / CGPA & Target GPA Calculator
 *   3. SM-2 Spaced Repetition Flashcard Scheduler
 *   4. Study Analytics Aggregator
 */

// ─── 1. Attendance Calculator ─────────────────────────────────────────────────

export type AttendanceStatus =
  | 'present'
  | 'absent'
  | 'excused'
  | 'cancelled'
  | 'holiday'
  | 'duty_leave'

export type DutyLeaveApprovalStatus = 'pending' | 'approved' | 'rejected'

export interface AttendancePolicy {
  targetPercentage: number // e.g. 75
  countExcusedAsPresent: boolean // if false, duty leave / excused is excluded from denominator
  bonusCount?: number
  previousBonus?: number
}

export interface AttendanceRecordLike {
  subjectId: string
  date: string // YYYY-MM-DD
  sessionLabel?: string
  status: AttendanceStatus
  dutyLeaveStatus?: DutyLeaveApprovalStatus | null
  dutyLeaveReason?: string
  dutyLeaveDocumentUrl?: string
  dutyLeaveDocumentName?: string
  source?: 'manual' | 'timetable_prompt' | 'official_import' | 'email' | 'gmail_email_action' | 'gmail_daily_attendance_page'
  startTime?: string
  endTime?: string
  classType?: 'L' | 'P' | 'T'
  facultyName?: string
}

export interface AttendanceSummary {
  subjectId: string
  attendedCount: number
  physicallyAttendedCount: number
  creditedCount: number
  dutyLeaveCount: number
  dutyLeaveApprovedCount: number
  dutyLeavePendingCount: number
  dutyLeaveRejectedCount: number
  absentCount: number
  excusedCount: number
  cancelledCount: number
  holidayCount: number
  bonusCount: number
  previousBonus: number
  totalDelivered: number
  totalCountedClasses: number
  percentage: number
  targetPercentage: number
  belowTarget: boolean
  classesNeededToReachTarget: number | null
  canSkipSafelyCount: number
  impossibilityReason: string | null
}

export function calculateAttendanceSummary(
  subjectId: string,
  records: AttendanceRecordLike[],
  policy: AttendancePolicy = { targetPercentage: 75, countExcusedAsPresent: false },
): AttendanceSummary {
  const target = Math.min(100, Math.max(1, Number(policy.targetPercentage) || 75))
  let present = 0
  let absent = 0
  let excused = 0
  let cancelled = 0
  let holiday = 0
  let dutyLeaveApproved = 0
  let dutyLeavePending = 0
  let dutyLeaveRejected = 0

  for (const r of records) {
    if (r.subjectId !== subjectId) continue
    switch (r.status) {
      case 'present':
        present++
        break
      case 'absent':
        absent++
        break
      case 'excused':
        excused++
        break
      case 'cancelled':
        cancelled++
        break
      case 'holiday':
        holiday++
        break
      case 'duty_leave':
        if (r.dutyLeaveStatus === 'approved') {
          dutyLeaveApproved++
        } else if (r.dutyLeaveStatus === 'rejected') {
          dutyLeaveRejected++
        } else {
          dutyLeavePending++
        }
        break
    }
  }

  const dutyLeaveTotal = dutyLeaveApproved + dutyLeavePending + dutyLeaveRejected
  const uncreditedDutyLeave = dutyLeavePending + dutyLeaveRejected
  const bonusCount = Math.max(0, Number(policy.bonusCount) || 0)
  const previousBonus = Math.max(0, Number(policy.previousBonus) || 0)
  const totalBonus = bonusCount + previousBonus
  const credited = present + dutyLeaveApproved + (policy.countExcusedAsPresent ? excused : 0) + totalBonus
  const totalDelivered = present + absent + excused + dutyLeaveTotal
  const totalCounted =
    present +
    dutyLeaveTotal +
    (policy.countExcusedAsPresent ? excused : 0) +
    absent +
    totalBonus
  const percentage = totalCounted > 0 ? Math.min(100, Math.round((credited / totalCounted) * 10000) / 100) : 100
  const belowTarget = totalCounted > 0 && percentage < target

  let classesNeededToReachTarget: number | null = 0
  let impossibilityReason: string | null = null
  let canSkipSafelyCount = 0

  if (totalCounted > 0 && percentage < target) {
    if (target >= 100 && (absent > 0 || uncreditedDutyLeave > 0)) {
      classesNeededToReachTarget = null
      impossibilityReason =
        `Target ${target}% is mathematically impossible because ${absent + uncreditedDutyLeave} uncredited class(es) are already recorded (100% requires 0 absences).`
    } else if (target >= 100 && absent === 0 && uncreditedDutyLeave === 0) {
      classesNeededToReachTarget = 0
    } else {
      // Solve (credited + x) / (totalCounted + x) >= target / 100
      const numerator = target * totalCounted - 100 * credited
      const denominator = 100 - target
      classesNeededToReachTarget = denominator > 0 ? Math.max(0, Math.ceil(numerator / denominator)) : null
    }
  } else if (totalCounted > 0 && percentage >= target) {
    // How many consecutive classes can be skipped while staying >= target:
    // credited / (totalCounted + s) >= target / 100 => s <= (100*credited - target*totalCounted) / target
    canSkipSafelyCount = Math.max(0, Math.floor((100 * credited - target * totalCounted) / target))
  }

  return {
    subjectId,
    attendedCount: present,
    physicallyAttendedCount: present,
    creditedCount: credited,
    dutyLeaveCount: dutyLeaveTotal,
    dutyLeaveApprovedCount: dutyLeaveApproved,
    dutyLeavePendingCount: dutyLeavePending,
    dutyLeaveRejectedCount: dutyLeaveRejected,
    absentCount: absent,
    excusedCount: excused,
    cancelledCount: cancelled,
    holidayCount: holiday,
    bonusCount,
    previousBonus,
    totalDelivered,
    totalCountedClasses: totalCounted,
    percentage,
    targetPercentage: target,
    belowTarget,
    classesNeededToReachTarget,
    canSkipSafelyCount,
    impossibilityReason,
  }
}

// ─── 2. Configurable GPA / CGPA Engine ────────────────────────────────────────

export interface GradeScaleEntry {
  letter: string
  minPercent: number
  points: number
}

export const DEFAULT_GRADE_SCALE_10: GradeScaleEntry[] = [
  { letter: 'O', minPercent: 90, points: 10 },
  { letter: 'A+', minPercent: 80, points: 9 },
  { letter: 'A', minPercent: 70, points: 8 },
  { letter: 'B+', minPercent: 60, points: 7 },
  { letter: 'B', minPercent: 50, points: 6 },
  { letter: 'C', minPercent: 45, points: 5 },
  { letter: 'D', minPercent: 40, points: 4 },
  { letter: 'E', minPercent: 0, points: 0 },
]

export const DEFAULT_GRADE_SCALE_4: GradeScaleEntry[] = [
  { letter: 'A', minPercent: 93, points: 4.0 },
  { letter: 'A-', minPercent: 90, points: 3.7 },
  { letter: 'B+', minPercent: 87, points: 3.3 },
  { letter: 'B', minPercent: 83, points: 3.0 },
  { letter: 'B-', minPercent: 80, points: 2.7 },
  { letter: 'C+', minPercent: 77, points: 2.3 },
  { letter: 'C', minPercent: 73, points: 2.0 },
  { letter: 'D', minPercent: 65, points: 1.0 },
  { letter: 'F', minPercent: 0, points: 0 },
]

export interface GradeRecordLike {
  semesterId: string
  subjectName: string
  credits: number
  gradePoints: number
  gradeLetter?: string
  marksObtained?: number
  maxMarks?: number
  isEstimated?: boolean
  includeInGpa?: boolean
}

export interface GpaCalculationBreakdown {
  gpa: number
  totalCredits: number
  totalQualityPoints: number
  subjectCount: number
  officialGpa: number | null
  officialCredits: number
  estimatedIncluded: boolean
  items: Array<{
    subjectName: string
    credits: number
    gradePoints: number
    qualityPoints: number
    gradeLetter?: string
    isEstimated: boolean
  }>
}

export function resolveGradeFromPercentage(
  percent: number,
  scale: GradeScaleEntry[] = DEFAULT_GRADE_SCALE_10,
): { letter: string; points: number } {
  const sorted = [...scale].sort((a, b) => b.minPercent - a.minPercent)
  for (const row of sorted) {
    if (percent >= row.minPercent) {
      return { letter: row.letter, points: row.points }
    }
  }
  const last = sorted[sorted.length - 1]
  return last ? { letter: last.letter, points: last.points } : { letter: 'E', points: 0 }
}

export function resolvePointsFromGradeLetter(
  letter: string,
  scale: GradeScaleEntry[] = DEFAULT_GRADE_SCALE_10,
): number | null {
  const normalized = String(letter ?? '').trim().toUpperCase()
  if (!normalized) return null
  const match = scale.find((row) => row.letter.trim().toUpperCase() === normalized)
  return match ? match.points : null
}

export type AcademicCourseType = 'theory' | 'theory_practical' | 'practical'

export interface AssessmentComponentsInput {
  courseType?: AcademicCourseType
  caObtained?: number | null
  caMax?: number | null
  attendanceObtained?: number | null
  attendanceMax?: number | null
  mteObtained?: number | null
  mteMax?: number | null
  eteObtained?: number | null
  eteMax?: number | null
  practicalEteObtained?: number | null
  practicalEteMax?: number | null
}

export interface AcademicPassEvaluation {
  status: 'pass' | 'fail' | 'unavailable'
  label: string
  message: string
  overallPercent: number | null
  theoryEtePercent: number | null
  theoryMteEtePercent: number | null
  practicalEtePercent: number | null
  failedReasons: string[]
}

function toPair(obtained?: number | null, max?: number | null): { obtained: number; max: number; pct: number } | null {
  if (typeof obtained !== 'number' || typeof max !== 'number') return null
  if (!Number.isFinite(obtained) || !Number.isFinite(max) || max <= 0 || obtained < 0) return null
  return { obtained, max, pct: Math.round((obtained / max) * 10000) / 100 }
}

/**
 * Evaluates general academic passing criteria (Theory, Theory + Practical, Practical-only).
 * Never declares pass/fail from overall subject marks alone when component-wise marks are missing.
 */
export function evaluateAcademicPassStatus(input?: AssessmentComponentsInput | null): AcademicPassEvaluation {
  const unavailable = (reason = 'Pass status unavailable — enter assessment details.'): AcademicPassEvaluation => ({
    status: 'unavailable',
    label: 'Unavailable',
    message: reason,
    overallPercent: null,
    theoryEtePercent: null,
    theoryMteEtePercent: null,
    practicalEtePercent: null,
    failedReasons: [],
  })

  if (!input) return unavailable()

  const courseType: AcademicCourseType = input.courseType ?? 'theory'
  const ca = toPair(input.caObtained, input.caMax)
  const att = toPair(input.attendanceObtained, input.attendanceMax)
  const mte = toPair(input.mteObtained, input.mteMax)
  const ete = toPair(input.eteObtained, input.eteMax)
  const pracEte = toPair(input.practicalEteObtained, input.practicalEteMax)

  const parts = [ca, att, mte, ete, pracEte].filter((p): p is NonNullable<typeof p> => p !== null)
  if (parts.length === 0) return unavailable()

  const totalObtained = parts.reduce((s, p) => s + p.obtained, 0)
  const totalMax = parts.reduce((s, p) => s + p.max, 0)
  if (totalMax <= 0) return unavailable()

  const overallPercent = Math.round((totalObtained / totalMax) * 10000) / 100
  const theoryEtePercent = ete ? ete.pct : null
  const theoryMteEtePercent =
    ete && mte && ete.max + mte.max > 0
      ? Math.round(((ete.obtained + mte.obtained) / (ete.max + mte.max)) * 10000) / 100
      : null
  const practicalEtePercent = pracEte ? pracEte.pct : null

  const failedReasons: string[] = []

  if (courseType === 'theory') {
    if (!ete) return unavailable()
    const etePass = ete.pct >= 30 || (theoryMteEtePercent !== null && theoryMteEtePercent >= 30)
    if (!etePass) {
      failedReasons.push('Theory ETE (or combined MTE + ETE) must be at least 30%')
    }
    if (overallPercent < 40) {
      failedReasons.push('Overall combined assessment marks must be at least 40%')
    }
  } else if (courseType === 'theory_practical') {
    if (!ete || !pracEte) return unavailable()
    const theoryPass = ete.pct >= 30 || (theoryMteEtePercent !== null && theoryMteEtePercent >= 30)
    if (!theoryPass) {
      failedReasons.push('Theory ETE (or combined MTE + ETE) must be at least 30%')
    }
    if (pracEte.pct < 30) {
      failedReasons.push('Practical ETE must be at least 30%')
    }
    if (overallPercent < 40) {
      failedReasons.push('Overall combined assessment marks must be at least 40%')
    }
  } else {
    if (!pracEte) return unavailable()
    if (pracEte.pct < 30) {
      failedReasons.push('Practical ETE must be at least 30%')
    }
    if (overallPercent < 40) {
      failedReasons.push('Overall combined assessment marks must be at least 40%')
    }
  }

  if (failedReasons.length > 0) {
    return {
      status: 'fail',
      label: 'Fail',
      message: failedReasons.join(' · '),
      overallPercent,
      theoryEtePercent,
      theoryMteEtePercent,
      practicalEtePercent,
      failedReasons,
    }
  }

  return {
    status: 'pass',
    label: 'Pass',
    message: `Meets passing criteria (${overallPercent}% overall)`,
    overallPercent,
    theoryEtePercent,
    theoryMteEtePercent,
    practicalEtePercent,
    failedReasons: [],
  }
}

export function calculateWeightedGpa(records: GradeRecordLike[]): GpaCalculationBreakdown {
  let totalCredits = 0
  let totalQualityPoints = 0
  let officialCredits = 0
  let officialQualityPoints = 0
  let estimatedIncluded = false
  const items: GpaCalculationBreakdown['items'] = []

  for (const r of records) {
    if (r.includeInGpa === false) continue
    const credits = Math.max(0, Number(r.credits) || 0)
    const points = Math.max(0, Number(r.gradePoints) || 0)
    if (credits <= 0) continue

    const qp = Math.round(credits * points * 1000) / 1000
    totalCredits += credits
    totalQualityPoints += qp
    const isEst = Boolean(r.isEstimated)
    if (isEst) {
      estimatedIncluded = true
    } else {
      officialCredits += credits
      officialQualityPoints += qp
    }
    items.push({
      subjectName: r.subjectName,
      credits,
      gradePoints: points,
      qualityPoints: qp,
      gradeLetter: r.gradeLetter,
      isEstimated: isEst,
    })
  }

  const gpa = totalCredits > 0 ? Math.round((totalQualityPoints / totalCredits) * 100) / 100 : 0
  const officialGpa =
    officialCredits > 0 ? Math.round((officialQualityPoints / officialCredits) * 100) / 100 : null

  return {
    gpa,
    totalCredits,
    totalQualityPoints: Math.round(totalQualityPoints * 100) / 100,
    subjectCount: items.length,
    officialGpa,
    officialCredits,
    estimatedIncluded,
    items,
  }
}

export function calculateRequiredTargetGpa(params: {
  completedCredits: number
  currentCgpa: number
  upcomingCredits: number
  targetCgpa: number
  maxScalePoints: number
}): { requiredGpa: number | null; achievable: boolean; explanation: string } {
  const { completedCredits, currentCgpa, upcomingCredits, targetCgpa, maxScalePoints } = params
  if (upcomingCredits <= 0) {
    return {
      requiredGpa: null,
      achievable: currentCgpa >= targetCgpa,
      explanation: 'Upcoming credits must be greater than 0 to compute required semester GPA.',
    }
  }
  const totalCredits = completedCredits + upcomingCredits
  const requiredTotalQuality = targetCgpa * totalCredits
  const existingQuality = currentCgpa * completedCredits
  const requiredGpa = Math.round(((requiredTotalQuality - existingQuality) / upcomingCredits) * 100) / 100

  if (requiredGpa > maxScalePoints) {
    return {
      requiredGpa,
      achievable: false,
      explanation: `Target CGPA ${targetCgpa} requires ${requiredGpa} GPA in ${upcomingCredits} upcoming credits, which exceeds scale maximum (${maxScalePoints}).`,
    }
  }
  if (requiredGpa <= 0) {
    return {
      requiredGpa: 0,
      achievable: true,
      explanation: `Target CGPA ${targetCgpa} is already secured even with 0 GPA in upcoming credits.`,
    }
  }
  return {
    requiredGpa,
    achievable: true,
    explanation: `Need at least ${requiredGpa} GPA across ${upcomingCredits} upcoming credits to reach ${targetCgpa} CGPA.`,
  }
}

// ─── 3. SM-2 Spaced Repetition Algorithm ─────────────────────────────────────

export interface SpacedRepetitionState {
  repetitions: number
  intervalDays: number
  easeFactor: number
  nextReviewDate: string // YYYY-MM-DD
}

/**
 * quality: 0-5 (0-2 = needs revision/reset, 3 = hard, 4 = known/good, 5 = easy)
 */
export function computeNextSm2Schedule(
  prev: { repetitions?: number; intervalDays?: number; easeFactor?: number },
  quality: number,
  todayYmd: string,
): SpacedRepetitionState {
  const q = Math.min(5, Math.max(0, Math.round(quality)))
  let repetitions = prev.repetitions ?? 0
  let intervalDays = prev.intervalDays ?? 1
  let easeFactor = prev.easeFactor ?? 2.5

  if (q < 3) {
    repetitions = 0
    intervalDays = 1
  } else {
    if (repetitions === 0) intervalDays = 1
    else if (repetitions === 1) intervalDays = 6
    else intervalDays = Math.round(intervalDays * easeFactor)
    repetitions++
  }

  easeFactor = easeFactor + (0.1 - (5 - q) * (0.08 + (5 - q) * 0.02))
  if (easeFactor < 1.3) easeFactor = 1.3
  easeFactor = Math.round(easeFactor * 100) / 100

  const [y, m, d] = todayYmd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + intervalDays))
  const nextReviewDate = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`

  return { repetitions, intervalDays, easeFactor, nextReviewDate }
}

// ─── 4. Study Analytics Aggregator ────────────────────────────────────────────

export interface StudySessionLike {
  subjectId?: string | null
  subjectName?: string
  topic?: string
  date: string // YYYY-MM-DD
  startTime?: string
  durationMinutes: number
  plannedMinutes?: number
  breakMinutes?: number
  completed?: boolean
  interruptions?: number
  mode?: 'focus' | 'manual' | 'revision'
}

export function summarizeStudyAnalytics(
  sessions: StudySessionLike[],
  subjects: Array<{ _id: string; name: string; code?: string }>,
  todayYmd: string,
  options?: { dailyGoalMinutes?: number; weeklyGoalMinutes?: number },
) {
  const [y, m, d] = todayYmd.split('-').map(Number)
  const fmtYmd = (dt: Date) =>
    `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
  const weekStartYmd = fmtYmd(new Date(Date.UTC(y, m - 1, d - 6)))
  const prevWeekStartYmd = fmtYmd(new Date(Date.UTC(y, m - 1, d - 13)))
  const prevWeekEndYmd = fmtYmd(new Date(Date.UTC(y, m - 1, d - 7)))
  const twoWeeksStartYmd = prevWeekStartYmd
  const monthStartYmd = fmtYmd(new Date(Date.UTC(y, m - 1, d - 29)))

  let totalMinutes = 0
  let todayMinutes = 0
  let weekMinutes = 0
  let previousWeekMinutes = 0
  let monthMinutes = 0
  let totalBreakMinutes = 0
  let plannedMinutesTotal = 0
  let completedSessionsCount = 0
  let totalInterruptions = 0

  const bySubject = new Map<string, { subjectId: string; name: string; minutes: number; plannedMinutes: number; sessions: number }>()
  const byDate = new Map<string, number>()
  const periodBuckets: Record<'morning' | 'afternoon' | 'evening' | 'night', number> = {
    morning: 0,
    afternoon: 0,
    evening: 0,
    night: 0,
  }
  const activeDaysLast14 = new Set<string>()
  const topicsStudied = new Set<string>()

  for (const s of subjects) {
    bySubject.set(s._id, { subjectId: s._id, name: s.name, minutes: 0, plannedMinutes: 0, sessions: 0 })
  }

  for (const s of sessions) {
    const mins = Math.max(0, Number(s.durationMinutes) || 0)
    const planned = Math.max(0, Number(s.plannedMinutes) || 0)
    const brk = Math.max(0, Number(s.breakMinutes) || 0)
    totalMinutes += mins
    plannedMinutesTotal += planned
    totalBreakMinutes += brk
    if (s.completed !== false) completedSessionsCount++
    totalInterruptions += Math.max(0, Number(s.interruptions) || 0)
    if (s.topic?.trim()) topicsStudied.add(s.topic.trim())

    if (s.date === todayYmd) todayMinutes += mins
    if (s.date >= weekStartYmd && s.date <= todayYmd) weekMinutes += mins
    if (s.date >= prevWeekStartYmd && s.date <= prevWeekEndYmd) previousWeekMinutes += mins
    if (s.date >= monthStartYmd && s.date <= todayYmd) monthMinutes += mins
    if (s.date >= twoWeeksStartYmd && s.date <= todayYmd && mins > 0) {
      activeDaysLast14.add(s.date)
    }
    byDate.set(s.date, (byDate.get(s.date) ?? 0) + mins)

    if (s.startTime && /^\d{2}:\d{2}$/.test(s.startTime)) {
      const hr = Number(s.startTime.slice(0, 2))
      if (hr >= 5 && hr < 12) periodBuckets.morning += mins
      else if (hr >= 12 && hr < 17) periodBuckets.afternoon += mins
      else if (hr >= 17 && hr < 22) periodBuckets.evening += mins
      else periodBuckets.night += mins
    }

    const sid = s.subjectId || '__general__'
    const existing = bySubject.get(sid) ?? {
      subjectId: sid,
      name: s.subjectName || 'General Study',
      minutes: 0,
      plannedMinutes: 0,
      sessions: 0,
    }
    existing.minutes += mins
    existing.plannedMinutes += planned
    existing.sessions++
    bySubject.set(sid, existing)
  }

  const subjectDistribution = Array.from(bySubject.values()).sort((a, b) => b.minutes - a.minutes)
  const lowAttentionSubjects = subjects
    .map((sub) => bySubject.get(sub._id) ?? { subjectId: sub._id, name: sub.name, minutes: 0, plannedMinutes: 0, sessions: 0 })
    .sort((a, b) => a.minutes - b.minutes)
    .slice(0, 3)

  const focusConsistencyPercent = Math.round((activeDaysLast14.size / 14) * 100)
  const productivePeriods = (
    [
      { period: 'Morning (05:00–12:00)', minutes: periodBuckets.morning },
      { period: 'Afternoon (12:00–17:00)', minutes: periodBuckets.afternoon },
      { period: 'Evening (17:00–22:00)', minutes: periodBuckets.evening },
      { period: 'Night (22:00–05:00)', minutes: periodBuckets.night },
    ] as const
  )
    .filter((p) => p.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes)

  const behindAreas = subjectDistribution
    .filter((s) => (s.plannedMinutes > 0 && s.minutes < s.plannedMinutes) || (s.sessions === 0 && subjects.length > 0))
    .slice(0, 3)

  const recommendations: string[] = []
  if (sessions.length === 0) {
    recommendations.push('Start a 25–50 minute focus session to begin building your personal study baseline.')
  } else {
    if (focusConsistencyPercent < 50) {
      recommendations.push(`You studied on ${activeDaysLast14.size} of the last 14 days (${focusConsistencyPercent}%). Short 25-minute daily sessions can improve consistency.`)
    }
    if (productivePeriods.length > 0) {
      recommendations.push(`Based on recorded sessions, your highest study volume is during ${productivePeriods[0].period}.`)
    }
    if (behindAreas.length > 0) {
      recommendations.push(`Subjects needing catch-up: ${behindAreas.map((b) => b.name).join(', ')}.`)
    }
    if (plannedMinutesTotal > 0 && totalMinutes < plannedMinutesTotal) {
      recommendations.push(`Completed ${totalMinutes}m of ${plannedMinutesTotal}m planned study time. Consider splitting remaining topics into smaller blocks.`)
    }
  }

  // Compute real streaks & day-of-week consistency
  const activeDatesSet = new Set(
    Array.from(byDate.entries())
      .filter(([, mins]) => mins > 0)
      .map(([dt]) => dt),
  )
  let currentStreakDays = 0
  let cursorDt = new Date(Date.UTC(y, m - 1, d))
  if (!activeDatesSet.has(todayYmd)) {
    cursorDt = new Date(Date.UTC(y, m - 1, d - 1))
  }
  while (activeDatesSet.has(fmtYmd(cursorDt))) {
    currentStreakDays++
    cursorDt = new Date(cursorDt.getTime() - 86400_000)
  }

  const sortedActiveDates = Array.from(activeDatesSet).sort()
  let longestStreakDays = 0
  let runStreak = 0
  let prevDayMs: number | null = null
  const dowCounts = new Map<string, number>()
  const DOW_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
  for (const dtStr of sortedActiveDates) {
    const [sy, sm, sd] = dtStr.split('-').map(Number)
    const dayMs = Date.UTC(sy, sm - 1, sd)
    const dow = DOW_NAMES[new Date(dayMs).getUTCDay()]
    dowCounts.set(dow, (dowCounts.get(dow) ?? 0) + (byDate.get(dtStr) ?? 0))
    if (prevDayMs !== null && dayMs - prevDayMs === 86400_000) {
      runStreak++
    } else {
      runStreak = 1
    }
    if (runStreak > longestStreakDays) longestStreakDays = runStreak
    prevDayMs = dayMs
  }

  const mostConsistentDayOfWeek =
    dowCounts.size > 0
      ? Array.from(dowCounts.entries()).sort((a, b) => b[1] - a[1])[0][0]
      : null

  const averageSessionMinutes =
    sessions.length > 0 ? Math.round((totalMinutes / sessions.length) * 10) / 10 : null

  const weekOverWeekDeltaPercent =
    previousWeekMinutes > 0
      ? Math.round(((weekMinutes - previousWeekMinutes) / previousWeekMinutes) * 100)
      : null

  const dailyGoal = Number(options?.dailyGoalMinutes ?? 0)
  const goalAchievementPercent =
    dailyGoal > 0 ? Math.min(100, Math.round((todayMinutes / dailyGoal) * 100)) : null

  return {
    totalMinutes,
    todayMinutes,
    weekMinutes,
    previousWeekMinutes,
    monthMinutes,
    weekOverWeekDeltaPercent,
    totalBreakMinutes,
    plannedMinutesTotal,
    completedSessionsCount,
    totalInterruptions,
    topicsStudiedCount: topicsStudied.size,
    focusConsistencyPercent,
    currentStreakDays,
    longestStreakDays,
    mostConsistentDayOfWeek,
    averageSessionMinutes,
    goalAchievementPercent,
    activeDaysLast14: activeDaysLast14.size,
    sessionCount: sessions.length,
    subjectDistribution,
    lowAttentionSubjects,
    productivePeriods,
    behindAreas,
    recommendations,
    dailyTotals: Array.from(byDate.entries())
      .map(([date, minutes]) => ({ date, minutes }))
      .sort((a, b) => a.date.localeCompare(b.date)),
  }
}
