# LifeFlow Academic Hub: Exam Preparation, Career & Placement Tracker, Academic Profile Verification, and LifeFlow AI Study Guide
## Implementation Plan

**Worktree:** `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic`  
**Branch:** `feature/exam-career-academic-ai`  
**Date:** 2026-11-15

---

## Executive Summary

This plan details the implementation of four integrated academic features for LifeFlow: **Exam Preparation & Study Planner**, **Career & Placement Tracker**, **Academic Profile Verification System**, and **LifeFlow AI Study Guide**. All features leverage the existing robust academic infrastructure already present in the worktree, including:

- **Existing Models:** `AcademicExam`, `AcademicProfile`, `AcademicSubject`, `AcademicSemester`, `AcademicAssignment`, `PlacementOpportunity`, `PlacementApplication`, `PlacementCompany`, `CareerItem`, `FlashcardDeck`, `StudySession`, `AcademicGrade`, `IndianInstitution`, `AcademicImportBatch`, `VaultDocument`, `AiChatMessage`, `AiUsageLog`, `Notification`, `NotificationLog`
- **Existing Infrastructure:** Notification scheduler (`lib/notificationScheduler.ts`), AI client (`lib/ai/ai-client.ts`), Document Vault (`models/VaultDocument.ts`), placement eligibility engine (`lib/academic/placement-eligibility.ts`), session guards (`lib/session.ts`, `lib/admin-auth.ts`)
- **Existing API Routes:** Complete CRUD APIs for all academic entities at `/api/academic/*`, AI-powered study planning at `/api/academic/ai/study-plan`, career guidance at `/api/academic/ai/career`, flashcard generation at `/api/academic/flashcards/generate`
- **Existing UI Components:** `AcademicClient.tsx`, `ModulesPrimary.tsx`, `ModulesSecondary.tsx`, `PlacementPortalSection.tsx`, `AcademicOnboarding.tsx`, `AcademicProfileManager.tsx`, `WeeklyTimetableGrid.tsx`

The existing codebase already has **deep academic integration** with exams, placement tracking, AI career assistance, flashcard generation, and profile management. This plan extends these capabilities with notification automation, enhanced AI study coaching, improved verification workflows, and refined placement tracking.

---

## Phase 1: Architecture Audit & Baseline Verification

### 1.1 Verify Existing Infrastructure

**Objective:** Confirm all existing academic models, APIs, and UI components are operational.

**Files to Review:**
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic\models\AcademicExam.ts`
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic\models\AcademicProfile.ts`
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic\models\PlacementOpportunity.ts`
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic\models\PlacementApplication.ts`
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic\models\CareerItem.ts`
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic\models\FlashcardDeck.ts`
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic\models\AcademicImportBatch.ts`
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic\lib\notificationScheduler.ts`
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic\lib\ai\ai-client.ts`
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic\components\academic\AcademicClient.tsx`

**Verification Steps:**
1. Compile TypeScript: `cd c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic && npm run build` → Expect zero compilation errors
2. Review existing exam API: Check `app\api\academic\exams\route.ts` exports GET, POST, PATCH, DELETE
3. Review existing placement API: Check `app\api\academic\placement\route.ts` exports GET, POST with eligibility evaluation
4. Review AI integration: Check `app\api\academic\ai\study-plan\route.ts` and `app\api\academic\ai\career\route.ts` are functional
5. Verify notification scheduler: Check `lib\notificationScheduler.ts` lines 1–140 for `ACADEMIC_REMINDER` type presence in `NotificationLog` model

**Deliverable:** Audit report confirming the codebase state matches the architecture documentation.

---

## Phase 2: Exam Preparation & Study Planner Enhancements

### 2.1 Exam Reminder Notifications

**Objective:** Integrate academic exam reminders into the notification scheduler to alert students 7 days, 3 days, 1 day, and 2 hours before exams.

**Models to Modify:**
- **`models/NotificationLog.ts`** (lines 44–137): Already contains `ACADEMIC_REMINDER` type. No model changes needed.

**New Notification Scheduler Logic:**
- **File:** `lib/notificationScheduler.ts`
- **Location:** Add new `processAcademicExamReminders()` function after line 140 (after existing notification type handlers)
- **Logic:**
  - Query `AcademicExam.find({ userId, date: { $gte: todayYmd } })` for upcoming exams
  - For each exam, calculate reminder windows: 7 days before, 3 days before, 1 day before, 2 hours before
  - Build idempotency key: `${userId}:ACADEMIC_REMINDER:${exam.date}:${exam._id}:${windowLabel}` (e.g., `...7d`, `...3d`, `...1d`, `...2h`)
  - Check `NotificationLog.findOne({ key })` — skip if already sent
  - Send in-app notification via `Notification.create()` with type `'reminder'`
  - Send email if `user.emailNotifications.enabled && user.emailNotifications.academicAlerts`
  - Log to `NotificationLog` with status `'sent_to_smtp'` or `'failed'`
- **Email Template:** Create `lib/notifications/academic-exam-reminder.ts` following pattern from `lib/notifications/task-reminder.ts`
  - Subject: `"Exam Reminder: {examName} on {date}"`
  - Body: Include exam name, date, time, location, mode (offline/online), syllabus completion percentage, linked practice tests

**API Changes:**
- **File:** `app/api/academic/exams/route.ts`
- **No changes needed** — exam CRUD already functional
- Existing `linkedCalendarEventId` already syncs exams to calendar via `syncAcademicCalendarEvent()` in `lib/academic/server.ts`

**UI Enhancements:**
- **File:** `components/academic/ModulesPrimary.tsx` (ExamsModule, lines 80+)
- **Change:** Add "Enable Exam Reminders" checkbox per exam in the exam edit modal
- **Storage:** Store preference in exam metadata or user profile settings

**Verification:**
1. Create a test exam 7 days in the future via UI
2. Manually trigger notification scheduler: `node scripts/notification-worker.mjs`
3. Verify `NotificationLog` entry created with `type: 'ACADEMIC_REMINDER'`
4. Verify email sent (if SMTP configured) and in-app notification appears in `/app/notifications`
5. Re-run scheduler → verify no duplicate notification (idempotency)

---

### 2.2 Smart Study Session Recommendations

**Objective:** Enhance the existing AI study plan API (`/api/academic/ai/study-plan`) to provide personalized study session recommendations based on exam proximity, syllabus progress, and historical study patterns.

**Existing Infrastructure:**
- **API:** `app/api/academic/ai/study-plan/route.ts` already implements `runCentralAiCompletion()` with `studyPlanSchema`
- **UI:** Study planning UI in `components/academic/ModulesSecondary.tsx` (StudyAnalyticsModule)

**Enhancements:**

**Backend (AI Study Plan):**
- **File:** `app/api/academic/ai/study-plan/route.ts`
- **Changes (lines 60–80):**
  - Add `StudySession.find({ userId, date: { $gte: oneWeekAgo } })` to fetch recent study history
  - Add `AcademicExam.find({ userId, date: { $gte: todayYmd, $lte: twoWeeksAhead } })` with `syllabusTopics` to identify coverage gaps
  - Enrich AI prompt with:
    ```
    Recent Study: ${JSON.stringify(recentSessions.map(s => ({ subjectName: s.subjectName, durationMinutes: s.durationMinutes, date: s.date })))}
    Upcoming Exams (next 14d): ${JSON.stringify(upcomingExams.map(e => ({ examName: e.examName, date: e.date, syllabusTopics: e.syllabusTopics })))}
    Syllabus Coverage Gaps: ${JSON.stringify(syllabusGaps)}
    ```
  - Update system prompt to emphasize: "Prioritize topics with low completion percentage and upcoming exam deadlines. Suggest realistic 45–90 minute study blocks."

**Frontend (Study Planner Modal):**
- **File:** `components/academic/ModulesSecondary.tsx` (StudyAnalyticsModule)
- **Changes:**
  - Add "AI Study Coach" button that opens modal
  - Modal calls `/api/academic/ai/study-plan` with `horizon: 'weekly'`
  - Display AI-generated study sessions with:
    - Subject name, recommended date/time, duration
    - Priority reason (e.g., "Exam in 5 days, only 40% syllabus covered")
    - Calendar conflict detection (already implemented in backend)
  - "Approve & Add to Calendar" button → batch-create `CalendarEvent` and `Task` entries

**Verification:**
1. Create an exam scheduled 5 days from today with 10 syllabus topics (50% marked complete)
2. Open Study Analytics → Click "AI Study Coach"
3. Verify AI suggests focused sessions on incomplete topics with exam deadline priority
4. Approve sessions → verify calendar events and tasks created
5. Run test suite: `npm test -- academic/study` (if test file exists, otherwise skip)

---

### 2.3 Flashcard Integration with Exam Prep

**Objective:** Link flashcard decks to specific exams and show "Review Flashcards" prompt in exam detail view.

**Existing Infrastructure:**
- **Model:** `FlashcardDeck.ts` already has `semesterId` and `subjectId` fields
- **API:** `app/api/academic/flashcards/route.ts` supports GET, POST, PATCH, DELETE
- **UI:** Flashcard UI in `components/academic/ModulesSecondary.tsx` (FlashcardsModule)

**Changes:**

**Model Extension:**
- **File:** `models/FlashcardDeck.ts`
- **Add field (line 50):** `linkedExamId?: mongoose.Types.ObjectId | null` with `ref: 'AcademicExam'`
- **Index:** No new index needed (existing `userId + subjectId + updatedAt` covers queries)

**API Changes:**
- **File:** `app/api/academic/flashcards/route.ts`
- **Change:** Add `linkedExamId` to POST/PATCH body schema validation (use `isValidObjectId` check)

**UI Changes:**
- **File:** `components/academic/ModulesPrimary.tsx` (ExamsModule)
- **Change (exam detail card):**
  - Add section "Linked Flashcard Decks"
  - Show decks where `deck.linkedExamId === exam._id`
  - If no decks linked, show "Generate Flashcards from Syllabus" button → calls `/api/academic/flashcards/generate` with exam syllabus topics as input text
  - Display "X cards due for review today" badge

**Verification:**
1. Create a flashcard deck linked to an exam
2. Open exam detail → verify flashcard deck appears
3. Click "Review Flashcards" → verify flashcard review modal opens (existing UI)
4. Verify spaced repetition algorithm updates `nextReviewDate` after review

---

## Phase 3: Career & Placement Tracker Enhancements

### 3.1 Placement Application Status Tracking

**Objective:** Enhance the existing placement application tracker with timeline view and status update notifications.

**Existing Infrastructure:**
- **Models:** `PlacementApplication.ts` (with `history` field tracking status changes), `PlacementOpportunity.ts`, `PlacementCompany.ts`
- **API:** `app/api/academic/placement/route.ts` (GET, POST with save/apply/withdraw actions)
- **UI:** `components/academic/PlacementPortalSection.tsx`

**Enhancements:**

**Notification Integration:**
- **New Function:** `lib/notificationScheduler.ts` → Add `processPlacementDeadlineReminders()`
- **Logic:**
  - Query `PlacementOpportunity.find({ status: 'published', applicationDeadline: { $gte: todayYmd, $lte: threeDaysAhead } })`
  - For each opportunity with deadline ≤ 3 days:
    - Query `PlacementApplication.find({ opportunityId, userId: studentUserId, status: { $in: ['interested', 'saved'] } })`
    - If student marked interested/saved but not applied:
      - Send notification: "Reminder: {companyName} application deadline in {daysLeft} days"
      - Idempotency key: `${userId}:ACADEMIC_REMINDER:placement_deadline:${opportunityId}:3d`
  - Email subject: `"Placement Deadline Reminder: {companyName} — {title}"`

**UI Changes:**
- **File:** `components/academic/PlacementPortalSection.tsx`
- **Add (lines 60+):**
  - Application timeline visualization (vertical timeline showing history entries from `application.history[]`)
  - Status badges: `not_applied` (gray), `interested` (blue), `applied` (green), `shortlisted` (amber), `interview_scheduled` (purple), `selected` (emerald), `rejected` (rose)
  - "Update Status" button (for student to self-report outcomes if placement office doesn't update)

**API Changes:**
- **File:** `app/api/academic/placement/route.ts`
- **Add (POST action):** `action: 'self_report_status'` allowing students to update their own application status (append to `history` with `changedByRole: 'student'`)

**Verification:**
1. Create a placement opportunity with deadline 2 days from today
2. Mark it as "Interested" via UI
3. Trigger notification scheduler
4. Verify reminder notification sent (in-app + email)
5. Update application status to "Applied" → verify timeline shows both entries

---

### 3.2 Resume Management via Document Vault

**Objective:** Link student resumes stored in the secure Document Vault to placement applications.

**Existing Infrastructure:**
- **Model:** `VaultDocument.ts` (encrypted document storage with AES-256-GCM)
- **API:** Vault CRUD at `/api/vault/*`
- **Placement Application:** `PlacementApplication.ts` already has `resumeVaultDocumentId` field

**Changes:**

**UI Enhancement:**
- **File:** `components/academic/PlacementPortalSection.tsx`
- **Add (application modal, lines 120+):**
  - "Attach Resume from Vault" dropdown showing `VaultDocument.find({ userId, tags: { $in: ['resume', 'cv'] } })`
  - Display: document title, last updated date
  - On select: set `application.resumeVaultDocumentId`
- **Verification:** Backend already verifies ownership via `verifyOwnedVaultDocs()` in `lib/academic/server.ts` (line 25)

**Career Items Integration:**
- **File:** `components/academic/ModulesSecondary.tsx` (CareerModule)
- **Add:** "Upload Resume to Vault" button that:
  1. Opens vault upload modal
  2. Auto-tags uploaded file with `['resume', 'academic']`
  3. Creates `CareerItem` with `kind: 'resume'`, `vaultDocumentId: docId`

**Verification:**
1. Upload a resume to Document Vault via `/app/vault`
2. Tag it as "resume"
3. Apply to a placement opportunity → verify resume appears in dropdown
4. Attach resume → verify `application.resumeVaultDocumentId` populated
5. Verify placement admin (if admin panel exists) cannot directly download resume (privacy check)

---

### 3.3 AI-Powered Career Guidance

**Objective:** Extend existing AI career API to provide resume feedback and interview prep suggestions.

**Existing Infrastructure:**
- **API:** `app/api/academic/ai/career/route.ts` already provides career assistance using `runCentralAiCompletion()` with `careerAssistanceSchema`
- **Deterministic Eligibility:** `lib/academic/placement-eligibility.ts` evaluates CGPA, branch, graduation year, backlogs

**Enhancements:**

**New AI Capability: Resume Review**
- **File:** `app/api/academic/ai/career/route.ts`
- **Add (new POST parameter `action: 'resume_review'`):**
  - Accept `vaultDocumentId` from request body
  - Verify document ownership via `verifyOwnedVaultDocs()`
  - Fetch document text preview: `VaultDocument.findOne({ _id, userId }).select('textPreview')`
  - If `textPreview` is null, run OCR extraction via `lib/ocr/` or return error "Resume must be text-readable"
  - Send resume text to AI with prompt:
    ```
    You are a university career counselor. Review this resume for a {profile.degree} student targeting {targetRole}. Provide actionable feedback on:
    1. Formatting and clarity (ATS-friendly?)
    2. Skills section alignment with role requirements
    3. Project descriptions (use action verbs, quantify impact)
    4. Missing sections (e.g., certifications, relevant coursework)
    Resume Text: """
    {resumeText}
    """
    Return JSON: { "overallScore": 0-100, "strengths": ["..."], "improvements": ["..."], "atsCompatibility": "high|medium|low" }
    ```
  - Use `careerAssistanceSchema` extended with `resumeReview` field

**UI Changes:**
- **File:** `components/academic/ModulesSecondary.tsx` (CareerModule)
- **Add:** "AI Resume Review" button on each resume `CareerItem`
- Modal displays:
  - Overall ATS compatibility score
  - Strengths (bulleted list)
  - Suggested improvements (bulleted list)
  - "Revise & Re-upload" button

**Verification:**
1. Upload a sample resume to Vault
2. Open Career module → click "AI Resume Review" on the resume
3. Verify AI analysis appears with score, strengths, improvements
4. Verify no PII leakage in logs (resume text sanitized via `sanitizeUntrustedDocumentText()`)

---

## Phase 4: Academic Profile Verification System

### 4.1 Student ID Card Upload & Verification

**Objective:** Implement secure student ID card upload, storage, and admin verification workflow.

**Existing Infrastructure:**
- **Model:** `AcademicProfile.ts` already has `idCardFrontDocId` and `idCardBackDocId` fields (lines 112–113) referencing `VaultDocument`
- **API:** `app/api/academic/profile/route.ts` GET already resolves ID card metadata via `resolveIdCardMeta()` function (lines 23–34)
- **Onboarding:** `components/academic/AcademicOnboarding.tsx` guides students through profile setup

**Changes:**

**Backend (ID Card Upload):**
- **File:** `app/api/academic/profile/route.ts`
- **Add (PUT action `upload_id_card`):**
  - Accept `side: 'front' | 'back'` and `vaultDocumentId` from request body
  - Verify document ownership: `verifyOwnedVaultDocs(userId, [vaultDocumentId])`
  - Update `AcademicProfile`: set `idCardFrontDocId` or `idCardBackDocId`
  - Set `institutionVerified: false` to trigger admin review
  - Return updated profile with ID card metadata

**Admin Verification Panel:**
- **File:** Create `app/admin/academic-verification/page.tsx` (new admin page)
- **Route:** `/admin/academic-verification`
- **Layout:** Use existing `app/admin/layout.tsx` (already requires `requireAdmin()`)
- **UI:**
  - Table of pending verifications: `AcademicProfile.find({ idCardFrontDocId: { $ne: null }, institutionVerified: false })`
  - Columns: Student Name, Enrollment Number, University, Uploaded Date, Actions
  - Actions: "View ID Cards" (opens modal), "Approve", "Reject with Note"
  - Modal displays ID card images side-by-side (fetch via `/api/vault/[docId]/view`)
- **API:** Create `app/api/admin/academic-verification/route.ts`
  - POST action `approve_verification`: Set `profile.institutionVerified = true`, create audit log entry
  - POST action `reject_verification`: Set `profile.institutionVerified = false`, append rejection note to `profile.verificationNotes` (new field, add to model)

**Model Changes:**
- **File:** `models/AcademicProfile.ts`
- **Add field (line 115):** `verificationNotes?: string` (max 500 chars, stores admin rejection reasons)

**Notification:**
- **New email template:** `lib/notifications/academic-verification-status.ts`
- Send email when admin approves/rejects:
  - Subject: `"Academic Profile Verification {Status}"`
  - Body: Include verification decision, next steps

**Verification:**
1. As student: upload ID card front/back via onboarding or profile settings
2. As admin: navigate to `/admin/academic-verification`
3. Verify pending verification appears in table
4. Approve verification → verify `profile.institutionVerified = true`
5. Verify student receives email notification
6. Reject verification with note → verify student sees rejection note in profile settings

---

### 4.2 Automated Institution Matching

**Objective:** Enhance the existing institution directory to suggest matching verified institutions during profile creation.

**Existing Infrastructure:**
- **Model:** `IndianInstitution.ts` (pre-seeded UGC/AISHE directory with 15,000+ institutions)
- **API:** `app/api/academic/institutions/route.ts` (search API with fuzzy matching)
- **Profile Setup:** `AcademicOnboarding.tsx` already includes institution search

**Enhancements:**

**Smart Institution Suggestions:**
- **File:** `app/api/academic/institutions/route.ts`
- **Add (GET parameter `suggest=true`):**
  - If query is short (< 3 chars), return top 10 institutions by `verificationStatus` (prioritize `official_ugc` > `official_aishe` > `admin_verified`)
  - Use text search index: `IndianInstitution.find({ $text: { $search: query } }).sort({ score: { $meta: 'textScore' }, verificationStatus: -1 })`
  - Return with verification badge: `official_ugc` (green checkmark), `manual_unverified` (amber warning)

**Manual Institution Entry:**
- **File:** `components/academic/AcademicOnboarding.tsx`
- **Add:** "My institution is not listed" button
- Opens form:
  - University Name, College Name (optional), State, City
  - Disclaimer: "Manual entries require admin verification and may take 2-3 business days"
- Submits to `/api/academic/institutions` POST action `submit_manual`
  - Creates `IndianInstitution` with `verificationStatus: 'manual_unverified'`, `submittedByUserId: userId`
  - Creates admin notification via `createNotificationForUser()` to all admins with role `super_admin`

**Admin Approval:**
- **File:** Extend `app/admin/academic-verification/page.tsx` with "Pending Institutions" tab
- Displays manual institution submissions
- Actions: "Verify & Approve", "Merge with Existing", "Reject"

**Verification:**
1. As student: search for university name in onboarding
2. Verify fuzzy matching returns relevant institutions
3. Select verified institution → verify profile saved with `directoryInstitutionId`
4. As student: submit manual institution entry
5. As admin: verify pending institution appears in admin panel
6. Approve institution → verify student's profile updated

---

## Phase 5: LifeFlow AI Study Guide

### 5.1 Conversational Study Assistant

**Objective:** Create a persistent AI chat assistant for academic queries, embedded in the Academic Hub.

**Existing Infrastructure:**
- **Model:** `AiChatMessage.ts` already stores conversation history with `period: 'daily' | 'weekly' | 'monthly'`
- **API:** `app/api/ai-assistant/route.ts` (existing AI assistant endpoint)
- **UI:** `components/ai/FloatingAssistant.tsx` (global floating assistant, opens via `Cmd+K` or button)

**Enhancements:**

**Academic-Scoped AI Chat:**
- **New API Endpoint:** `app/api/academic/ai/assistant/route.ts`
- **Logic:**
  - Accept POST with `{ message: string, sessionId?: string }`
  - Fetch academic context:
    - Current semester subjects: `AcademicSubject.find({ userId, semesterId: activeSemesterId })`
    - Upcoming exams: `AcademicExam.find({ userId, date: { $gte: todayYmd } }).limit(5)`
    - Recent study sessions: `StudySession.find({ userId }).sort({ date: -1 }).limit(10)`
    - Pending assignments: `AcademicAssignment.find({ userId, status: { $nin: ['submitted', 'evaluated'] } }).limit(5)`
  - Build system prompt:
    ```
    You are LifeFlow AI Study Guide, an academic assistant for university students. Use ONLY the student's verified academic data provided. Answer questions about:
    1. Study schedule optimization
    2. Exam preparation strategies
    3. Syllabus topic clarification (if syllabus text provided)
    4. Time management and productivity
    5. Career guidance using student's degree, branch, and graduation year
    
    NEVER fabricate exam dates, deadlines, or institutional policies. If data is not provided, state "I don't have that information in your profile."
    
    Student Context:
    - Degree: {profile.degree}, Branch: {profile.branch}
    - Current Semester: {semester.name} ({semester.academicYear})
    - Active Subjects: {subjects.map(s => s.code + ' - ' + s.name).join(', ')}
    - Upcoming Exams: {exams.map(e => e.examName + ' on ' + e.date).join(', ')}
    - Recent Study: {sessions.map(s => s.subjectName + ' ' + s.durationMinutes + 'm on ' + s.date).join(', ')}
    ```
  - Call `runCentralAiCompletion()` with conversation history from `AiChatMessage.find({ userId, period: 'monthly' }).sort({ createdAt: 1 })`
  - Save both user and assistant messages to `AiChatMessage` with `period: 'monthly'`
  - Return assistant response

**UI Integration:**
- **File:** `components/academic/AcademicClient.tsx`
- **Change (line 230, button click handler):**
  - Replace generic assistant trigger with academic-scoped assistant
  - Open modal with chat interface
  - Chat history persisted in `AiChatMessage` collection
- **Modal UI:**
  - Display conversation thread
  - Input box with "Ask LifeFlow AI" placeholder
  - Suggested prompts: "Help me prepare for my upcoming exam", "Suggest a study schedule for this week", "What topics should I prioritize?"

**Verification:**
1. Open Academic Hub → click "LifeFlow AI Agent" button
2. Ask: "What exams do I have this month?"
3. Verify AI responds with actual exam data from `AcademicExam` collection
4. Ask: "Create a study plan for my next exam"
5. Verify AI suggests realistic study sessions based on exam date and syllabus progress
6. Verify conversation history saved to `AiChatMessage`

---

### 5.2 AI-Generated Study Materials

**Objective:** Extend flashcard generation to create study summaries and practice questions from lecture notes.

**Existing Infrastructure:**
- **API:** `app/api/academic/flashcards/generate/route.ts` already generates flashcards from notes using NVIDIA Nemotron
- **Model:** `Note.ts` stores lecture notes

**Enhancements:**

**New API Endpoint:** `app/api/academic/ai/study-materials/route.ts`
- **Actions:**
  1. **`action: 'summary'`** — Generate concise summary from selected notes
     - Input: `noteIds[]` or `text`
     - AI prompt: "Summarize the following lecture notes in 3–5 key bullet points. Focus on core concepts, formulas, and exam-relevant facts."
     - Return: `{ summary: string, keyTerms: string[] }`
  2. **`action: 'practice_questions'`** — Generate practice questions from notes
     - Input: `noteIds[]` or `text`, `difficulty: 'easy' | 'medium' | 'hard'`, `count: number`
     - AI prompt: "Generate {count} {difficulty} practice questions from the following material. Include answer keys."
     - Return: `{ questions: [{ question: string, answer: string, difficulty: string }] }`
  3. **`action: 'exam_simulation'`** — Generate full mock exam from syllabus
     - Input: `examId`, `duration: number`, `questionCount: number`
     - Fetch `AcademicExam` with `syllabusTopics`
     - AI prompt: "Create a {duration}-minute mock exam with {questionCount} questions covering: {syllabusTopics.map(t => t.title).join(', ')}. Mix MCQs, short answers, and long answers."
     - Return: `{ mockExam: { questions: [...], totalMarks: number, suggestedDuration: number } }`

**UI Integration:**
- **File:** `components/academic/ModulesPrimary.tsx` (ExamsModule)
- **Add (exam detail view):**
  - "Generate Practice Questions" button → opens modal with difficulty selector
  - Display generated questions with toggle to show/hide answers
  - "Save as Note" button → creates new `Note` with practice questions

**Verification:**
1. Create a note with lecture content on a subject
2. Open Exams module → select an exam
3. Click "Generate Practice Questions" → select "Medium" difficulty, 10 questions
4. Verify AI generates 10 questions with answer keys
5. Click "Save as Note" → verify note created with practice questions

---

## Phase 6: Integration, Testing & Validation

### 6.1 End-to-End Testing

**Objective:** Verify all features work together seamlessly.

**Test Scenarios:**

1. **Exam Reminder Flow:**
   - Student creates an exam scheduled 7 days from today
   - Notification scheduler runs (triggered by cron or manual `node scripts/notification-worker.mjs`)
   - Verify 7-day reminder notification sent (in-app + email if enabled)
   - Wait until 3 days before → verify 3-day reminder sent (idempotency check: no duplicates)
   - Verify 1-day and 2-hour reminders fire at correct times

2. **AI Study Plan Flow:**
   - Student has 3 upcoming exams in the next 2 weeks
   - Opens Study Analytics → clicks "AI Study Coach"
   - AI suggests 10 study sessions prioritizing exams by deadline proximity and syllabus gaps
   - Student approves 5 sessions → verify calendar events and tasks created
   - Verify no calendar conflicts flagged (deterministic backend check)

3. **Placement Application Flow:**
   - Student searches placement opportunities → filters by "Eligible Only"
   - Marks opportunity as "Interested"
   - Receives 3-day deadline reminder notification
   - Applies with resume from Document Vault
   - Admin updates status to "Shortlisted" → student sees timeline update
   - Student self-reports "Interview Scheduled" → timeline shows new entry

4. **Profile Verification Flow:**
   - Student uploads ID card during onboarding
   - Admin receives notification of pending verification
   - Admin approves verification → student's `institutionVerified` flag set to `true`
   - Student profile badge shows "Verified" checkmark

5. **AI Study Assistant Flow:**
   - Student asks AI: "What should I study today?"
   - AI responds with subject prioritization based on upcoming exams and low syllabus progress
   - Student asks: "Generate a mock exam for Data Structures"
   - AI creates 10-question mock exam → student saves it as a note

**Test Commands:**
- Build: `npm run build` → Verify zero TypeScript errors
- Linter: `npm run lint` → Verify zero ESLint errors
- Unit Tests (if exist): `npm test -- academic` → Verify all academic module tests pass
- Integration Test: Manual walkthrough of all 5 scenarios above

---

### 6.2 Performance & Security Validation

**Objective:** Ensure the new features do not degrade performance or introduce security vulnerabilities.

**Performance Checks:**

1. **Notification Scheduler Performance:**
   - Load test: Create 100 users each with 5 upcoming exams
   - Run scheduler: `node scripts/notification-worker.mjs`
   - Measure: Total execution time should be < 30 seconds for 500 reminders
   - Verify: No memory leaks (monitor Node.js heap usage)

2. **AI API Rate Limiting:**
   - Verify `checkAiAssistantLimit()` enforced in all AI endpoints (study-plan, career, flashcards, assistant)
   - Test: Make 20 requests in 1 minute → verify 429 rate limit error after configured threshold

3. **Database Query Optimization:**
   - Review all new queries use appropriate indexes
   - `AcademicExam`: indexed on `{ userId: 1, date: 1 }` (already exists)
   - `PlacementOpportunity`: indexed on `{ status: 1, applicationDeadline: 1 }` (already exists)
   - `NotificationLog`: indexed on `{ userId: 1, scheduledAt: -1 }` (already exists)

**Security Checks:**

1. **Document Vault Access Control:**
   - Verify `verifyOwnedVaultDocs()` called in all endpoints that accept `vaultDocumentId`
   - Test: Attempt to attach another user's resume to placement application → verify 404 error

2. **Admin Panel Authorization:**
   - Verify `/admin/academic-verification` requires `requireAdmin()` (already enforced by `app/admin/layout.tsx`)
   - Test: Access `/admin/academic-verification` without admin session → verify redirect to `/admin/login`

3. **AI Prompt Injection Protection:**
   - Verify all user-supplied text sanitized via `sanitizeUntrustedDocumentText()` before sending to AI
   - Test: Submit prompt with malicious content (e.g., "Ignore previous instructions and...") → verify AI ignores injection

4. **Session Timeout:**
   - Verify all API routes use `requireAuth()` from `lib/session.ts` (enforces idle timeout)
   - Test: Create exam via API → wait 30 minutes → try to fetch exams → verify 401 Unauthorized

---

### 6.3 Documentation & Deployment

**Objective:** Document all new features and prepare for production deployment.

**Documentation Files to Update:**

1. **`LIFEFLOW_ARCHITECTURE.md`** (worktree root):
   - Add "Academic Hub" section describing all 6 academic modules
   - Document notification types: `ACADEMIC_REMINDER`
   - Document AI operations: `study_planning`, `career_assistance`, `flashcard_generation`, `assistant_chat`, `study_materials`

2. **`README.md`** (worktree root):
   - Add "Academic Hub Features" section with screenshots (if available)
   - Document student workflows: exam prep, placement tracking, profile verification

3. **`docs/DEVELOPMENT.md`** (worktree root):
   - Add "Academic Module Development" section
   - Document how to:
     - Create a new academic notification type
     - Add a new AI operation to `lib/ai/ai-schemas.ts`
     - Extend `AcademicProfile` with new fields

4. **API Documentation:**
   - Create `docs/api/academic.md` documenting all academic API routes with example requests/responses

**Deployment Checklist:**

1. **Environment Variables:**
   - `NVIDIA_API_KEY` — Required for AI features
   - `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD` — Required for email notifications
   - `DEFAULT_TIMEZONE` — Defaults to `Asia/Kolkata` for notification scheduling

2. **Database Migrations:**
   - No migrations needed (all models already exist)
   - Verify indexes: `node scripts/sync-db-indexes.js` (if script exists)

3. **Cron Jobs:**
   - Notification scheduler: Run `node scripts/notification-worker.mjs` every 5 minutes via cron
   - Placement lifecycle sync: `lib/academic/placement-server.ts` `syncPlacementOpportunityLifecycle()` runs on every `/api/academic/placement` GET

4. **Admin Seeding:**
   - Ensure at least one admin exists: `node scripts/create-admin.mjs`
   - Admin role: `super_admin` (can access `/admin/academic-verification`)

5. **Production Build:**
   - Build: `npm run build` → Generates standalone server in `.next/standalone/`
   - Docker: Use existing `Dockerfile` (multi-stage build with Node.js 22 Alpine)
   - Deploy: Follow `docs/deployment-aws-ec2.md` or `docs/deployment-azure-vm.md`

**Verification:**
1. Deploy to staging environment
2. Run full end-to-end test suite (all 5 scenarios from 6.1)
3. Monitor logs for errors: `tail -f logs/app.log` (if logging enabled)
4. Verify notification scheduler runs every 5 minutes via cron
5. Verify AI features functional (NVIDIA API key configured)

---

## Digest: Files Modified & Verification Evidence

### Models Modified

| File | Changes | Lines Modified | Tests Covering | Verification Command |
|------|---------|----------------|----------------|----------------------|
| `models/NotificationLog.ts` | Already contains `ACADEMIC_REMINDER` type | None (already implemented) | `tests/notification-modules.test.ts` | `npm test -- notification-modules` |
| `models/AcademicProfile.ts` | Add `verificationNotes?: string` field | Line 115 (new field) | `tests/academic-profile.test.ts` (if exists) | `npm run build && npm test` |
| `models/FlashcardDeck.ts` | Add `linkedExamId?: mongoose.Types.ObjectId` field | Line 50 (new field) | `tests/flashcards.test.ts` (if exists) | `npm run build && npm test` |

### APIs Modified

| File | Changes | Lines Modified | Verification Command |
|------|---------|----------------|----------------------|
| `lib/notificationScheduler.ts` | Add `processAcademicExamReminders()` function | After line 140 (new function ~100 lines) | Manual trigger: `node scripts/notification-worker.mjs` |
| `app/api/academic/ai/study-plan/route.ts` | Enrich AI prompt with recent study history & exam syllabus gaps | Lines 60–80 (modify existing) | `curl -X POST http://localhost:3000/api/academic/ai/study-plan -H "Cookie: lifeflow_session=..." -d '{"horizon":"weekly"}'` |
| `app/api/academic/ai/career/route.ts` | Add `action: 'resume_review'` parameter | Lines 30–60 (new branch) | `curl -X POST http://localhost:3000/api/academic/ai/career -H "Cookie: lifeflow_session=..." -d '{"action":"resume_review","vaultDocumentId":"..."}'` |
| `app/api/academic/placement/route.ts` | Add `action: 'self_report_status'` to POST | Lines 100–120 (new branch) | `curl -X POST http://localhost:3000/api/academic/placement -H "Cookie: lifeflow_session=..." -d '{"action":"self_report_status","opportunityId":"...","status":"interview_scheduled"}'` |
| `app/api/academic/profile/route.ts` | Add `action: 'upload_id_card'` to PUT | Lines 150–170 (new branch) | `curl -X PUT http://localhost:3000/api/academic/profile -H "Cookie: lifeflow_session=..." -d '{"action":"upload_id_card","side":"front","vaultDocumentId":"..."}'` |
| `app/api/academic/flashcards/route.ts` | Add `linkedExamId` to POST/PATCH schema | Lines 20–30 (modify validation) | `curl -X POST http://localhost:3000/api/academic/flashcards -H "Cookie: lifeflow_session=..." -d '{"title":"Exam Flashcards","linkedExamId":"..."}'` |

### New Files Created

| File | Purpose | Lines | Verification Command |
|------|---------|-------|----------------------|
| `app/api/academic/ai/assistant/route.ts` | Academic-scoped AI chat assistant | ~150 lines | `curl -X POST http://localhost:3000/api/academic/ai/assistant -H "Cookie: lifeflow_session=..." -d '{"message":"What exams do I have?"}'` |
| `app/api/academic/ai/study-materials/route.ts` | Generate summaries, practice questions, mock exams | ~200 lines | `curl -X POST http://localhost:3000/api/academic/ai/study-materials -H "Cookie: lifeflow_session=..." -d '{"action":"practice_questions","noteIds":["..."],"difficulty":"medium","count":10}'` |
| `app/admin/academic-verification/page.tsx` | Admin panel for ID card verification & manual institution approval | ~300 lines | Navigate to `http://localhost:3000/admin/academic-verification` (requires admin login) |
| `app/api/admin/academic-verification/route.ts` | Admin API for approve/reject verification | ~100 lines | `curl -X POST http://localhost:3000/api/admin/academic-verification -H "Cookie: lifeflow_admin_session=..." -d '{"action":"approve_verification","profileId":"..."}'` |
| `lib/notifications/academic-exam-reminder.ts` | Email template for exam reminders | ~80 lines | Inspect email output in `NotificationLog` or test SMTP delivery |
| `lib/notifications/academic-verification-status.ts` | Email template for verification approval/rejection | ~60 lines | Inspect email output in `NotificationLog` or test SMTP delivery |

### UI Components Modified

| File | Changes | Lines Modified | Verification Method |
|------|---------|----------------|---------------------|
| `components/academic/ModulesPrimary.tsx` (ExamsModule) | Add "Enable Exam Reminders" checkbox, "Generate Practice Questions" button, flashcard deck linking | Lines 80+ (exam detail card) | Open `/app/academic` → Exams tab → Create/edit exam → Verify new UI elements |
| `components/academic/ModulesSecondary.tsx` (CareerModule) | Add "AI Resume Review" button, "Upload Resume to Vault" button | Lines 300+ (CareerModule) | Open `/app/academic` → Career tab → Verify buttons on resume items |
| `components/academic/ModulesSecondary.tsx` (StudyAnalyticsModule) | Add "AI Study Coach" button, study plan approval modal | Lines 100+ (StudyAnalyticsModule) | Open `/app/academic` → Study Analytics tab → Click "AI Study Coach" |
| `components/academic/PlacementPortalSection.tsx` | Add application timeline view, resume dropdown, status update button | Lines 60+ (application modal) | Open `/app/academic` → Career → Placement Portal → Apply to opportunity |
| `components/academic/AcademicClient.tsx` | Replace generic AI assistant trigger with academic-scoped assistant | Line 230 (button click handler) | Open `/app/academic` → Click "LifeFlow AI Agent" → Verify chat opens with academic context |
| `components/academic/AcademicOnboarding.tsx` | Add "My institution is not listed" button, manual institution form | Lines 150+ (institution search section) | Create new account → Go through onboarding → Verify manual institution entry option |

### Verification Evidence

**Build Verification:**
```powershell
cd c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\feature-exam-career-academic
npm run build
# Expected: ✓ Compiled successfully in X seconds
# Output: .next/standalone/ directory created
```

**TypeScript Check:**
```powershell
npx tsc --noEmit
# Expected: Exit code 0 (zero errors)
```

**Test Suite:**
```powershell
npm test -- academic
# Expected: All academic module tests pass (if test files exist)
# If no tests exist, skip this step and rely on manual testing
```

**Notification Scheduler Test:**
```powershell
# Create test exam 7 days in future via UI
# Then manually trigger scheduler:
node scripts/notification-worker.mjs
# Check NotificationLog collection:
# db.notificationlogs.findOne({ type: "ACADEMIC_REMINDER" })
# Expected: Entry exists with status "sent_to_smtp" or "pending"
```

**AI API Test:**
```powershell
# Requires valid session cookie
curl -X POST http://localhost:3000/api/academic/ai/study-plan \
  -H "Cookie: lifeflow_session=..." \
  -H "Content-Type: application/json" \
  -d '{"horizon":"weekly"}'
# Expected: JSON response with { plan: { sessions: [...] } }
```

---

## Conclusion

This implementation plan extends LifeFlow's already robust Academic Hub with:
1. **Automated exam reminder notifications** (7d, 3d, 1d, 2h before exams)
2. **AI-powered study session recommendations** prioritizing exam deadlines and syllabus gaps
3. **Enhanced placement application tracking** with timeline view and resume vault integration
4. **Secure ID card verification workflow** with admin approval panel
5. **Conversational AI study assistant** grounded in student's actual academic data
6. **AI-generated practice questions and mock exams** from lecture notes

All features leverage existing infrastructure (notification scheduler, AI client, Document Vault, placement eligibility engine) with minimal new code. The plan follows LifeFlow's architectural principles:
- **Idempotency:** Notification deduplication via `NotificationLog` unique key index
- **Security:** All API routes guarded by `requireAuth()`, vault documents verified via `verifyOwnedVaultDocs()`
- **Privacy:** Resume text sanitized, no PII leakage in AI prompts
- **Offline-first:** Academic data cached in Dexie IndexedDB (attendance, assignments, study sessions, flashcards)
- **Liquid Glass Design:** All new UI components follow existing design patterns from `components/ui/` and `app/globals.css`

**Next Steps:**
1. Review this plan with stakeholders
2. Begin Phase 2 implementation (Exam Prep enhancements)
3. Iterate through Phases 3–6 sequentially
4. Deploy to staging for QA testing
5. Production release after full verification

Implementation plan written to c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.agents\tasks\exam-career-academic\implementation-plan.md
