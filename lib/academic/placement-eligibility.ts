export type EligibilityStatus = 'eligible' | 'not_eligible' | 'needs_verification'

export interface StudentEligibilityProfile {
  degree?: string | null
  department?: string | null
  branch?: string | null
  specialization?: string | null
  expectedGraduationYear?: number | null
  cgpa?: number | null
  activeBacklogs?: number | null
  skills?: string[]
  onboardingCompleted?: boolean
}

export interface OpportunityEligibilityRules {
  minCgpa?: number | null
  maxCgpa?: number | null
  eligibleDegrees?: string[]
  eligibleBranches?: string[]
  eligibleGraduationYears?: number[]
  requiredSkills?: string[]
  maxActiveBacklogs?: number | null
  otherEligibilityConditions?: string | null
}

export interface EligibilityEvaluationResult {
  status: EligibilityStatus
  matchedChecks: string[]
  failedChecks: string[]
  missingChecks: string[]
  matchedSkills: string[]
  missingSkills: string[]
  summary: string
}

function normalizeToken(val: string): string {
  return val.trim().toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
}

function matchesAny(candidate: string, allowedList: string[]): boolean {
  const normCandidate = normalizeToken(candidate)
  if (!normCandidate) return false
  return allowedList.some((allowed) => {
    const normAllowed = normalizeToken(allowed)
    if (!normAllowed) return false
    return normCandidate === normAllowed || normCandidate.includes(normAllowed) || normAllowed.includes(normCandidate)
  })
}

/**
 * Deterministic eligibility evaluator.
 * - Never invents eligibility rules when a criterion is unrestricted.
 * - Missing student data for a restricted criterion ALWAYS yields 'needs_verification', never 'eligible'.
 */
export function evaluatePlacementEligibility(
  student: StudentEligibilityProfile | null | undefined,
  rules: OpportunityEligibilityRules,
): EligibilityEvaluationResult {
  const matchedChecks: string[] = []
  const failedChecks: string[] = []
  const missingChecks: string[] = []

  const degrees = (rules.eligibleDegrees ?? []).filter((d) => d.trim().length > 0)
  const branches = (rules.eligibleBranches ?? []).filter((b) => b.trim().length > 0)
  const gradYears = (rules.eligibleGraduationYears ?? []).filter((y) => Number.isFinite(y))
  const reqSkills = (rules.requiredSkills ?? []).filter((s) => s.trim().length > 0)

  if (!student) {
    return {
      status: 'needs_verification',
      matchedChecks: [],
      failedChecks: [],
      missingChecks: ['Complete your Academic Profile to verify placement eligibility.'],
      matchedSkills: [],
      missingSkills: reqSkills,
      summary: 'Academic Profile not found — needs verification.',
    }
  }

  // 1. Degree check
  if (degrees.length > 0) {
    if (!student.degree || !student.degree.trim()) {
      missingChecks.push(`Degree not set in Academic Profile (required: ${degrees.join(', ')}).`)
    } else if (matchesAny(student.degree, degrees)) {
      matchedChecks.push(`Degree matches (${student.degree}).`)
    } else {
      failedChecks.push(`Degree ${student.degree} is not in eligible list (${degrees.join(', ')}).`)
    }
  }

  // 2. Branch / Department / Specialization check
  if (branches.length > 0) {
    const studentBranchCandidates = [student.branch, student.department, student.specialization]
      .filter((v): v is string => Boolean(v && v.trim()))
    if (studentBranchCandidates.length === 0) {
      missingChecks.push(`Branch/Department not set in Academic Profile (required: ${branches.join(', ')}).`)
    } else if (studentBranchCandidates.some((c) => matchesAny(c, branches))) {
      matchedChecks.push(`Branch/Department matches (${studentBranchCandidates[0]}).`)
    } else {
      failedChecks.push(`Branch/Department (${studentBranchCandidates.join(' / ')}) is not eligible (${branches.join(', ')}).`)
    }
  }

  // 3. Graduation year check
  if (gradYears.length > 0) {
    if (!student.expectedGraduationYear) {
      missingChecks.push(`Expected graduation year missing (required: ${gradYears.join(', ')}).`)
    } else if (gradYears.includes(student.expectedGraduationYear)) {
      matchedChecks.push(`Graduation year matches (${student.expectedGraduationYear}).`)
    } else {
      failedChecks.push(`Graduation year ${student.expectedGraduationYear} does not match (${gradYears.join(', ')}).`)
    }
  }

  // 4. CGPA check
  if (rules.minCgpa !== null && rules.minCgpa !== undefined) {
    if (student.cgpa === null || student.cgpa === undefined || !Number.isFinite(student.cgpa)) {
      missingChecks.push(`CGPA not recorded yet (minimum required: ${rules.minCgpa}).`)
    } else if (student.cgpa >= rules.minCgpa) {
      matchedChecks.push(`CGPA ${student.cgpa.toFixed(2)} meets minimum ${rules.minCgpa}.`)
    } else {
      failedChecks.push(`CGPA ${student.cgpa.toFixed(2)} is below minimum ${rules.minCgpa}.`)
    }
  }
  if (rules.maxCgpa !== null && rules.maxCgpa !== undefined) {
    if (student.cgpa !== null && student.cgpa !== undefined && Number.isFinite(student.cgpa)) {
      if (student.cgpa > rules.maxCgpa) {
        failedChecks.push(`CGPA ${student.cgpa.toFixed(2)} exceeds maximum ${rules.maxCgpa}.`)
      }
    }
  }

  // 5. Backlog check
  if (rules.maxActiveBacklogs !== null && rules.maxActiveBacklogs !== undefined) {
    if (student.activeBacklogs === null || student.activeBacklogs === undefined) {
      missingChecks.push(`Active backlog count not recorded (max allowed: ${rules.maxActiveBacklogs}).`)
    } else if (student.activeBacklogs <= rules.maxActiveBacklogs) {
      matchedChecks.push(`Active backlogs (${student.activeBacklogs}) within limit (${rules.maxActiveBacklogs}).`)
    } else {
      failedChecks.push(`Active backlogs (${student.activeBacklogs}) exceed allowed limit (${rules.maxActiveBacklogs}).`)
    }
  }

  // 6. Required skills comparison (advisory + gap visibility)
  const studentSkills = (student.skills ?? []).map(normalizeToken).filter(Boolean)
  const matchedSkills: string[] = []
  const missingSkills: string[] = []
  for (const skill of reqSkills) {
    const normSkill = normalizeToken(skill)
    if (studentSkills.some((s) => s === normSkill || s.includes(normSkill) || normSkill.includes(s))) {
      matchedSkills.push(skill)
    } else {
      missingSkills.push(skill)
    }
  }

  let status: EligibilityStatus = 'eligible'
  if (failedChecks.length > 0) {
    status = 'not_eligible'
  } else if (missingChecks.length > 0 || !student.onboardingCompleted) {
    status = 'needs_verification'
    if (!student.onboardingCompleted && missingChecks.length === 0) {
      missingChecks.push('Complete Academic Profile onboarding to verify eligibility.')
    }
  }

  const summary =
    status === 'eligible'
      ? matchedChecks.length > 0
        ? `Eligible: ${matchedChecks.join(' ')}`
        : 'Eligible based on your Academic Profile.'
      : status === 'not_eligible'
        ? `Not eligible: ${failedChecks.join(' ')}`
        : `Needs verification: ${missingChecks.join(' ')}`

  return {
    status,
    matchedChecks,
    failedChecks,
    missingChecks,
    matchedSkills,
    missingSkills,
    summary,
  }
}
