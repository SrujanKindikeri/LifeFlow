import { z } from 'zod'

const ymdSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Invalid date (YYYY-MM-DD)')
const hmSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Invalid time (HH:MM)')

export const gradeScaleEntrySchema = z.object({
  letter: z.string().min(1).max(8),
  minPercent: z.number().min(0).max(100),
  points: z.number().min(0).max(100),
})

export const academicInstitutionSchema = z.object({
  name: z.string().min(1, 'Institution name is required').max(180),
  department: z.string().max(140).optional(),
  program: z.string().max(140).optional(),
  courseDurationYears: z.number().int().min(1).max(12).optional(),
  enrollmentNumber: z.string().max(80).optional(),
  startDate: ymdSchema.optional().or(z.literal('')),
  endDate: ymdSchema.optional().or(z.literal('')),
  academicYears: z.array(z.string().min(1).max(30)).max(20).optional().default([]),
  isCurrent: z.boolean().optional().default(true),
  attendanceTargetPercent: z.number().min(1).max(100).optional().default(75),
  countExcusedAsPresent: z.boolean().optional().default(false),
  maxGpaScale: z.number().min(1).max(100).optional().default(10),
  gradeScale: z.array(gradeScaleEntrySchema).max(20).optional().default([]),
})

export const academicSemesterSchema = z.object({
  institutionId: z.string().optional().nullable(),
  academicYear: z.string().min(1, 'Academic year is required').max(30),
  name: z.string().min(1, 'Semester name is required').max(80),
  startDate: ymdSchema.optional().or(z.literal('')),
  endDate: ymdSchema.optional().or(z.literal('')),
  status: z.enum(['active', 'completed', 'upcoming', 'archived']).optional().default('active'),
  isActive: z.boolean().optional().default(false),
})

export const scheduleSlotSchema = z.object({
  dayOfWeek: z.number().int().min(0).max(6),
  startTime: hmSchema,
  endTime: hmSchema,
  room: z.string().max(80).optional().default(''),
  classType: z.enum(['lecture', 'tutorial', 'practical']).optional().default('lecture'),
  section: z.string().max(40).optional().default(''),
})

export const academicSubjectSchema = z.object({
  semesterId: z.string().min(1, 'semesterId is required'),
  name: z.string().min(1, 'Subject name is required').max(140),
  code: z.string().min(1, 'Subject code is required').max(32),
  subjectType: z.enum(['core', 'elective', 'lab', 'project', 'seminar', 'other']).optional().default('core'),
  credits: z.number().min(0).max(30).optional().default(3),
  facultyName: z.string().max(120).optional(),
  facultyContact: z.string().max(160).optional(),
  description: z.string().max(1000).optional(),
  classSchedule: z.string().max(240).optional(),
  scheduleSlots: z.array(scheduleSlotSchema).max(30).optional().default([]),
  attendanceTargetOverride: z.number().min(1).max(100).optional().nullable(),
  section: z.string().max(60).optional(),
  progressPercent: z.number().min(0).max(100).optional().default(0),
  status: z.enum(['active', 'completed', 'archived']).optional().default('active'),
})

export const attendanceRecordSchema = z.object({
  subjectId: z.string().min(1, 'subjectId is required'),
  semesterId: z.string().min(1, 'semesterId is required'),
  date: ymdSchema,
  sessionLabel: z.string().min(1).max(60).optional().default('Session 1'),
  status: z.enum(['present', 'absent', 'excused', 'cancelled', 'holiday', 'duty_leave']),
  dutyLeaveStatus: z.enum(['pending', 'approved', 'rejected']).optional().nullable(),
  dutyLeaveReason: z.string().trim().max(300).optional(),
  dutyLeaveDocumentUrl: z.string().trim().max(500).optional(),
  dutyLeaveDocumentName: z.string().trim().max(160).optional(),
  note: z.string().max(300).optional(),
})

export const academicAssignmentSchema = z.object({
  kind: z.enum(['assignment', 'project']).optional().default('assignment'),
  projectMode: z.enum(['individual', 'group']).optional().default('individual'),
  semesterId: z.string().min(1, 'semesterId is required'),
  subjectId: z.string().optional().nullable(),
  title: z.string().min(1, 'Title is required').max(180),
  description: z.string().max(2000).optional(),
  assignedDate: ymdSchema.optional().or(z.literal('')),
  dueDate: ymdSchema.optional().or(z.literal('')),
  status: z.enum(['pending', 'in_progress', 'submitted', 'evaluated', 'overdue']).optional().default('pending'),
  priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
  marksObtained: z.number().min(0).optional(),
  maxMarks: z.number().min(0).optional(),
  feedback: z.string().max(1000).optional(),
  submissionUrl: z.string().max(500).optional(),
  vaultDocumentIds: z.array(z.string().max(64)).max(20).optional().default([]),
  teamMembers: z.array(z.string().max(100)).max(20).optional().default([]),
  milestones: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        title: z.string().min(1).max(140),
        dueDate: ymdSchema.optional().or(z.literal('')),
        completed: z.boolean().default(false),
      }),
    )
    .max(50)
    .optional()
    .default([]),
  progressPercent: z.number().min(0).max(100).optional().default(0),
  syncToTasks: z.boolean().optional().default(true),
  syncToCalendar: z.boolean().optional().default(true),
})

export const academicExamSchema = z.object({
  semesterId: z.string().min(1, 'semesterId is required'),
  subjectId: z.string().optional().nullable(),
  subjectCode: z.string().trim().max(32).optional(),
  subjectName: z.string().max(140).optional(),
  examName: z.string().min(1, 'Exam name is required').max(160),
  examType: z
    .enum([
      'internal',
      'semester',
      'competitive',
      'certification',
      'midterm',
      'final',
      'quiz',
      'practical',
      'viva',
      'entrance',
      'other',
    ])
    .optional()
    .default('semester'),
  examTypeLabel: z.string().max(100).optional(),
  examCategory: z.enum(['regular', 'reappear', 'improvement', 'backlog', 'other']).optional().default('regular'),
  examStatus: z.enum(['upcoming', 'today', 'completed', 'cancelled']).optional().default('upcoming'),
  date: ymdSchema,
  startTime: hmSchema.optional().or(z.literal('')),
  endTime: hmSchema.optional().or(z.literal('')),
  durationMinutes: z.number().int().min(5).max(720).optional().default(120),
  location: z.string().max(160).optional(),
  mode: z.enum(['offline', 'online']).optional().default('offline'),
  priority: z.enum(['low', 'medium', 'high']).optional().default('medium'),
  preparationStatus: z
    .enum(['not_started', 'in_progress', 'revision', 'ready', 'cancelled'])
    .optional()
    .default('not_started'),
  notes: z.string().max(2000).optional(),
  eligibilityStatus: z.enum(['allowed', 'not_allowed', 'awaited', 'unknown']).optional().default('unknown'),
  eligibilitySource: z.string().max(120).optional(),
  instructionStatus: z.enum(['available', 'awaited']).optional().default('available'),
  instructions: z.string().max(1500).optional(),
  reminderEnabled: z.boolean().optional().default(true),
  reminderOffsetsMinutes: z.array(z.number().int().min(5).max(10080)).max(10).optional().default([1440, 60, 30]),
  advanceReminderDays: z.number().int().min(1).max(30).optional().default(3),
  dailyAvailableStudyMinutes: z.number().int().min(15).max(480).optional().default(90),
  syllabusTopics: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        title: z.string().min(1).max(180),
        completed: z.boolean().default(false),
        revisionDate: ymdSchema.optional().or(z.literal('')),
      }),
    )
    .max(100)
    .optional()
    .default([]),
  studyPlanSessions: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        topicId: z.string().max(64).optional(),
        topicTitle: z.string().min(1).max(200),
        date: ymdSchema,
        startTime: hmSchema.optional().or(z.literal('')),
        durationMinutes: z.number().int().min(10).max(480).default(45),
        completed: z.boolean().default(false),
      }),
    )
    .max(200)
    .optional()
    .default([]),
  practiceTests: z
    .array(
      z.object({
        id: z.string().min(1).max(64),
        title: z.string().min(1).max(140),
        date: ymdSchema,
        score: z.number().min(0),
        maxScore: z.number().min(1),
        notes: z.string().max(400).optional(),
      }),
    )
    .max(100)
    .optional()
    .default([]),
  syncToCalendar: z.boolean().optional().default(true),
})

export const academicGradeAssessmentsSchema = z
  .object({
    caObtained: z.number().min(0).max(1000).optional(),
    caMax: z.number().min(1).max(1000).optional(),
    attendanceObtained: z.number().min(0).max(1000).optional(),
    attendanceMax: z.number().min(1).max(1000).optional(),
    mteObtained: z.number().min(0).max(1000).optional(),
    mteMax: z.number().min(1).max(1000).optional(),
    eteObtained: z.number().min(0).max(1000).optional(),
    eteMax: z.number().min(1).max(1000).optional(),
    practicalEteObtained: z.number().min(0).max(1000).optional(),
    practicalEteMax: z.number().min(1).max(1000).optional(),
  })
  .optional()

export const academicGradeSchema = z.object({
  semesterId: z.string().min(1, 'semesterId is required'),
  subjectId: z.string().optional().nullable(),
  subjectName: z.string().trim().min(1, 'Subject name is required').max(140),
  credits: z.number().min(0).max(30),
  marksObtained: z.number().min(0).max(1000).nullable().optional(),
  maxMarks: z.number().min(1).max(1000).optional(),
  gradeLetter: z.string().trim().max(10).optional(),
  gradePoints: z.number().min(0).max(100).optional(),
  isEstimated: z.boolean().optional().default(false),
  includeInGpa: z.boolean().optional().default(true),
  scaleLabel: z.string().max(40).optional(),
  courseType: z.enum(['theory', 'theory_practical', 'practical']).optional().default('theory'),
  assessments: academicGradeAssessmentsSchema,
  lastMutationId: z.string().max(120).optional(),
})

export const studySessionSchema = z.object({
  semesterId: z.string().optional().nullable(),
  subjectId: z.string().optional().nullable(),
  subjectName: z.string().max(140).optional(),
  examId: z.string().optional().nullable(),
  topic: z.string().max(180).optional(),
  date: ymdSchema,
  startTime: hmSchema.optional().or(z.literal('')),
  endTime: hmSchema.optional().or(z.literal('')),
  durationMinutes: z.number().int().min(1).max(1440),
  plannedMinutes: z.number().int().min(0).max(1440).optional().default(0),
  breakMinutes: z.number().int().min(0).max(480).optional().default(0),
  completed: z.boolean().optional().default(true),
  interruptions: z.number().int().min(0).max(200).optional().default(0),
  interruptionNotes: z.array(z.string().max(200)).max(20).optional().default([]),
  mode: z.enum(['focus', 'manual', 'revision']).optional().default('manual'),
  notes: z.string().max(500).optional(),
})

export const careerItemSchema = z.object({
  kind: z.enum(['skill', 'certification', 'resume', 'application']),
  title: z.string().min(1, 'Title is required').max(180),
  category: z.string().max(100).optional(),
  proficiency: z.enum(['beginner', 'intermediate', 'advanced', 'expert', 'to_learn']).optional(),
  issuerOrCompany: z.string().max(160).optional(),
  datePrimary: ymdSchema.optional().or(z.literal('')),
  dateSecondary: ymdSchema.optional().or(z.literal('')),
  status: z.string().max(60).optional(),
  url: z.string().max(500).optional(),
  description: z.string().max(2000).optional(),
  feedbackOrOutcome: z.string().max(1000).optional(),
  vaultDocumentId: z.string().max(64).optional().nullable(),
  syncInterviewToCalendar: z.boolean().optional().default(false),
})

export const flashcardItemSchema = z.object({
  id: z.string().min(1).max(64),
  front: z.string().min(1).max(1000),
  back: z.string().min(1).max(2000),
  topic: z.string().max(100).optional(),
  aiGenerated: z.boolean().optional().default(false),
  repetitions: z.number().int().min(0).optional().default(0),
  intervalDays: z.number().int().min(1).optional().default(1),
  easeFactor: z.number().min(1.3).optional().default(2.5),
  nextReviewDate: ymdSchema,
  lastReviewedAt: z.string().optional(),
  totalReviews: z.number().int().min(0).optional().default(0),
  correctReviews: z.number().int().min(0).optional().default(0),
})

export const flashcardDeckSchema = z.object({
  semesterId: z.string().optional().nullable(),
  subjectId: z.string().optional().nullable(),
  title: z.string().min(1, 'Deck title is required').max(160),
  topic: z.string().max(120).optional(),
  description: z.string().max(500).optional(),
  linkedNoteIds: z.array(z.string().max(64)).max(30).optional().default([]),
  cards: z.array(flashcardItemSchema).max(500).optional().default([]),
})

export const institutionTypeEnum = z.enum([
  'central_university',
  'state_university',
  'private_university',
  'deemed_university',
  'institute_of_national_importance',
  'autonomous_college',
  'affiliated_college',
  'other',
])

export const studentStatusEnum = z.enum(['active', 'on_leave', 'graduated', 'dropped_out', 'alumni'])

export const gradingSystemEnum = z.enum(['cgpa_10', 'cgpa_4', 'percentage', 'letter_grade', 'custom'])

export const previousAcademicRecordSchema = z.object({
  id: z.string().min(1).max(64),
  level: z.string().min(1, 'Level is required').max(80),
  institutionName: z.string().min(1, 'Institution name is required').max(180),
  boardOrUniversity: z.string().max(180).optional().default(''),
  yearOfPassing: z.string().max(16).optional().default(''),
  scoreOrGpa: z.string().max(40).optional().default(''),
  notes: z.string().max(400).optional().default(''),
})

export const academicProfileDraftSchema = z.object({
  onboardingCompleted: z.boolean().optional().default(false),
  onboardingStep: z.number().int().min(1).max(5).optional().default(1),

  country: z.string().max(80).optional().default('India'),
  state: z.string().max(80).optional().default(''),
  city: z.string().max(80).optional().default(''),
  directoryInstitutionId: z.string().max(64).optional().nullable(),
  parentUniversityId: z.string().max(64).optional().nullable(),
  institutionType: institutionTypeEnum.optional().default('state_university'),
  universityName: z.string().max(200).optional().default(''),
  collegeName: z.string().max(200).optional().default(''),
  campus: z.string().max(120).optional().default(''),
  isManualInstitution: z.boolean().optional().default(false),
  institutionVerified: z.boolean().optional().default(false),

  fullName: z.string().max(140).optional().default(''),
  enrollmentNumber: z.string().max(80).optional().default(''),
  degree: z.string().max(120).optional().default(''),
  department: z.string().max(140).optional().default(''),
  branch: z.string().max(140).optional().default(''),
  specialization: z.string().max(140).optional().default(''),
  admissionYear: z.number().int().min(1970).max(2100).optional(),
  expectedGraduationYear: z.number().int().min(1970).max(2100).optional(),

  academicYear: z.string().max(30).optional().default(''),
  currentSemester: z.string().max(80).optional().default(''),
  sectionOrBatch: z.string().max(60).optional().default(''),
  studentStatus: studentStatusEnum.optional().default('active'),
  gradingSystem: gradingSystemEnum.optional().default('cgpa_10'),
  maxGpaScale: z.number().min(1).max(100).optional().default(10),
  attendanceTargetPercent: z.number().min(1).max(100).optional().default(75),
})

export const academicProfileCompleteSchema = academicProfileDraftSchema
  .extend({
    country: z.string().min(1, 'Country is required').max(80),
    state: z.string().min(1, 'State / UT is required').max(80),
    universityName: z.string().min(2, 'University name is required').max(200),
    fullName: z.string().min(2, 'Full name is required').max(140),
    enrollmentNumber: z.string().min(1, 'Student ID / Enrollment number is required').max(80),
    degree: z.string().min(1, 'Degree is required').max(120),
    department: z.string().min(1, 'Department is required').max(140),
    admissionYear: z.number().int().min(1970).max(2100),
    expectedGraduationYear: z.number().int().min(1970).max(2100),
    academicYear: z.string().min(2, 'Academic year is required').max(30),
    currentSemester: z.string().min(1, 'Current semester / term is required').max(80),
  })
  .refine((d) => d.expectedGraduationYear >= d.admissionYear, {
    message: 'Expected graduation year must be on or after admission year',
    path: ['expectedGraduationYear'],
  })

export const indianInstitutionCreateSchema = z.object({
  name: z.string().min(2, 'Institution name is required').max(220),
  shortName: z.string().max(60).optional().default(''),
  type: institutionTypeEnum,
  state: z.string().min(2, 'State / UT is required').max(80),
  city: z.string().max(80).optional().default(''),
  aisheCode: z.string().max(40).optional().default(''),
  ugcId: z.string().max(40).optional().default(''),
  affiliatedUniversityId: z.string().max(64).optional().nullable(),
  affiliatedUniversityName: z.string().max(220).optional().default(''),
  source: z.string().max(120).optional(),
  verificationStatus: z.enum(['official_ugc', 'official_aishe', 'admin_verified', 'manual_unverified']).optional(),
  isActive: z.boolean().optional(),
})

