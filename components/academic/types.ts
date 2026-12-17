export type AcademicModuleKey =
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

export interface AcademicInstitutionItem {
  _id: string
  name: string
  department?: string
  program?: string
  courseDurationYears?: number
  enrollmentNumber?: string
  startDate?: string
  endDate?: string
  academicYears: string[]
  isCurrent: boolean
  attendanceTargetPercent: number
  countExcusedAsPresent: boolean
  maxGpaScale: number
  gradeScale: Array<{ letter: string; minPercent: number; points: number }>
}

export interface AcademicSemesterItem {
  _id: string
  institutionId?: string | null
  academicYear: string
  name: string
  startDate?: string
  endDate?: string
  status: 'active' | 'completed' | 'upcoming' | 'archived'
  isActive: boolean
}

export interface AcademicScheduleSlot {
  dayOfWeek: number
  startTime: string
  endTime: string
  room?: string
  classType?: 'lecture' | 'tutorial' | 'practical'
  section?: string
}

export interface AcademicSubjectItem {
  _id: string
  semesterId: string
  name: string
  code: string
  subjectType: 'core' | 'elective' | 'lab' | 'project' | 'seminar' | 'other'
  credits: number
  facultyName?: string
  facultyContact?: string
  description?: string
  classSchedule?: string
  scheduleSlots?: AcademicScheduleSlot[]
  attendanceTargetOverride?: number | null
  section?: string
  progressPercent: number
  status: 'active' | 'completed' | 'archived'
}

export interface AcademicAssignmentItem {
  _id: string
  kind: 'assignment' | 'project'
  projectMode?: 'individual' | 'group'
  semesterId: string
  subjectId?: string | null
  title: string
  description?: string
  assignedDate?: string
  dueDate?: string
  status: 'pending' | 'in_progress' | 'submitted' | 'evaluated' | 'overdue'
  effectiveStatus?: string
  priority: 'low' | 'medium' | 'high'
  marksObtained?: number
  maxMarks?: number
  feedback?: string
  submissionUrl?: string
  vaultDocumentIds: string[]
  teamMembers: string[]
  milestones: Array<{ id: string; title: string; dueDate?: string; completed: boolean }>
  progressPercent: number
}

export interface AcademicExamItem {
  _id: string
  semesterId: string
  subjectId?: string | null
  subjectCode?: string
  subjectName?: string
  examName: string
  examType:
    | 'internal'
    | 'semester'
    | 'competitive'
    | 'certification'
    | 'midterm'
    | 'final'
    | 'quiz'
    | 'practical'
    | 'viva'
    | 'entrance'
    | 'other'
  examTypeLabel?: string
  examCategory?: 'regular' | 'reappear' | 'improvement' | 'backlog' | 'other'
  examStatus?: 'upcoming' | 'today' | 'completed' | 'cancelled'
  date: string
  startTime?: string
  endTime?: string
  durationMinutes: number
  location?: string
  mode: 'offline' | 'online'
  preparationStatus?: 'not_started' | 'in_progress' | 'revision' | 'ready' | 'cancelled'
  eligibilityStatus?: 'allowed' | 'not_allowed' | 'awaited' | 'unknown'
  eligibilitySource?: string
  instructionStatus?: 'available' | 'awaited'
  instructions?: string
  notes?: string
  reminderEnabled?: boolean
  reminderOffsetsMinutes?: number[]
  sourcePdfVaultDocumentId?: string | null
  sourceFilename?: string
  studyPlanSessions?: Array<{
    id: string
    topicId?: string
    topicTitle: string
    date: string
    startTime?: string
    durationMinutes: number
    completed: boolean
  }>
  syllabusTopics: Array<{ id: string; title: string; completed: boolean; revisionDate?: string }>
  practiceTests: Array<{ id: string; title: string; date: string; score: number; maxScore: number; notes?: string }>
}

export interface AcademicGradeItem {
  _id: string
  semesterId: string
  subjectId?: string | null
  subjectName: string
  credits: number
  marksObtained?: number
  maxMarks?: number
  gradeLetter?: string
  gradePoints: number
  isEstimated: boolean
  includeInGpa: boolean
  scaleLabel?: string
  courseType?: 'theory' | 'theory_practical' | 'practical'
  assessments?: {
    caObtained?: number
    caMax?: number
    attendanceObtained?: number
    attendanceMax?: number
    mteObtained?: number
    mteMax?: number
    eteObtained?: number
    eteMax?: number
    practicalEteObtained?: number
    practicalEteMax?: number
  }
}

export interface StudySessionItem {
  _id: string
  semesterId?: string | null
  subjectId?: string | null
  subjectName?: string
  date: string
  startTime?: string
  endTime?: string
  durationMinutes: number
  breakMinutes: number
  mode: 'focus' | 'manual' | 'revision'
  notes?: string
}

export interface CareerRecordItem {
  _id: string
  kind: 'skill' | 'certification' | 'resume' | 'application'
  title: string
  category?: string
  proficiency?: 'beginner' | 'intermediate' | 'advanced' | 'expert' | 'to_learn'
  issuerOrCompany?: string
  datePrimary?: string
  dateSecondary?: string
  status?: string
  url?: string
  description?: string
  feedbackOrOutcome?: string
  vaultDocumentId?: string | null
}

export interface FlashcardItem {
  id: string
  front: string
  back: string
  topic?: string
  aiGenerated: boolean
  repetitions: number
  intervalDays: number
  easeFactor: number
  nextReviewDate: string
  lastReviewedAt?: string
  totalReviews: number
  correctReviews: number
}

export interface FlashcardDeckItem {
  _id: string
  semesterId?: string | null
  subjectId?: string | null
  title: string
  topic?: string
  description?: string
  linkedNoteIds: string[]
  cards: FlashcardItem[]
}

export type InstitutionType =
  | 'central_university'
  | 'state_university'
  | 'private_university'
  | 'deemed_university'
  | 'institute_of_national_importance'
  | 'autonomous_college'
  | 'affiliated_college'
  | 'other'

export interface IndianInstitutionItem {
  _id: string
  name: string
  shortName?: string
  type: InstitutionType
  state: string
  city: string
  country: string
  aisheCode?: string
  ugcId?: string
  affiliatedUniversityId?: string | null
  affiliatedUniversityName?: string
  source: string
  verificationStatus: 'official_ugc' | 'official_aishe' | 'admin_verified' | 'manual_unverified'
}

export interface IdCardDocMeta {
  _id: string
  title: string
  originalFilename: string
  mimeType: string
  extension: string
  sizeBytes: number
  updatedAt?: string
}

export interface PreviousAcademicRecordItem {
  id: string
  level: string
  institutionName: string
  boardOrUniversity?: string
  yearOfPassing?: string
  scoreOrGpa?: string
  notes?: string
}

export interface InstitutionHistoryItem {
  institutionId?: string | null
  universityName: string
  collegeName?: string
  state?: string
  degree?: string
  department?: string
  changedAt: string
  reason?: string
}

export interface AcademicProfileItem {
  _id: string
  onboardingCompleted: boolean
  onboardingStep: number
  completedAt?: string | null
  country: string
  state: string
  city?: string
  directoryInstitutionId?: string | null
  parentUniversityId?: string | null
  institutionType: InstitutionType
  universityName: string
  collegeName?: string
  campus?: string
  isManualInstitution: boolean
  institutionVerified: boolean
  currentInstitutionId?: string | null
  fullName: string
  enrollmentNumber: string
  degree: string
  department: string
  branch?: string
  specialization?: string
  admissionYear: number
  expectedGraduationYear: number
  academicYear: string
  currentSemester: string
  currentSemesterId?: string | null
  sectionOrBatch?: string
  studentStatus: 'active' | 'on_leave' | 'graduated' | 'dropped_out' | 'alumni'
  gradingSystem: 'cgpa_10' | 'cgpa_4' | 'percentage' | 'letter_grade' | 'custom'
  maxGpaScale: number
  verificationStatus?: 'not_submitted' | 'pending' | 'pending_verification' | 'under_review' | 'changes_requested' | 'resubmitted' | 'verified' | 'rejected'
  profileLocked?: boolean
  profileLockReason?: string | null
  submissionVersion?: number
  verifiedVersion?: number | null
  submittedAt?: string | null
  reviewedAt?: string | null
  verificationStatusUpdatedAt?: string | null
  verificationReason?: string | null
  correctionsRequired?: string | null
  reuploadRequest?: {
    mode: 'full' | 'selected'
    reason: string
    requiredDocuments: string[]
    requiredDocKeys: string[]
    requestedAt: string
    requestedByAdminName: string
    fulfilledAt?: string | null
  } | null
  correctionItems?: Array<{
    field: string
    label: string
    reason: string
    instruction: string
    additionalNotes?: string
    resolved?: boolean
  }>
  verificationHistory?: Array<{
    status: string
    previousStatus?: string
    profileVersion?: number
    actionByRole: 'student' | 'admin'
    actorName?: string
    reason?: string
    correctionsRequired?: string
    at: string
  }>
  profilePhotoDocId?: string | null
  profilePhotoVersionHistory?: Array<{ vaultDocumentId: string; filename: string; uploadedAt: string }>
  cvVaultDocId?: string | null
  cvVersionHistory?: Array<{ vaultDocumentId: string; filename: string; uploadedAt: string }>
  supportingDocuments?: Array<{
    id: string
    docType: string
    label: string
    vaultDocumentId: string
    originalFilename: string
    mimeType: string
    sizeBytes: number
    uploadedAt: string
    version?: number
  }>
  documentReviews?: Array<{
    docKey: string
    label: string
    status: string
    reason?: string
  }>
  attendanceTargetPercent: number
  idCardFrontDocId?: string | null
  idCardBackDocId?: string | null
  previousRecords: PreviousAcademicRecordItem[]
  institutionHistory: InstitutionHistoryItem[]
}

