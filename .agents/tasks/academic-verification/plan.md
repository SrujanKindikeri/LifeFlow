# Implementation Plan — Academic Profile Verification

> Worktree: `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\academic-verification`
> Branch: `feature/academic-verification`
> Next.js: 16.3.4 App Router (all route params are `Promise<{...}>` — always `await params`)

---

## Codebase findings

| Concern | Finding |
|---|---|
| Router | App Router only. All pages under `app/`, API routes as `app/api/.../route.ts`. |
| Auth | iron-session. Admin: `requireAdmin()` from `lib/admin-auth.ts`. User: `requireAuth()` from `lib/session.ts`. |
| ORM | Mongoose 9 with singleton guard pattern. Models under `models/`. |
| Existing verification models | `AcademicProfile` has `verificationStatus` (7-value enum). `AcademicVerificationCorrection` and `AcademicEmailDelivery` cover correction-request flow. Neither covers the new **initiation** flow (request + token + upload + submission). |
| Token security pattern | `lib/auth/crypto.ts` `generateVerificationToken()` / `hashToken()` — 32 bytes, base64url raw, SHA-256 hash stored. Same pattern used by `GroupBillReminderToken`. |
| Public token pages | `app/group-bill/layout.tsx` (bare layout) + `app/group-bill/view/[token]/page.tsx` (Server Component, no auth). This is the exact pattern for `/verify/[token]`. |
| File storage | `lib/storage/index.ts` `getStorageService()` — provider-neutral `StorageAdapter`. |
| Email | `lib/notifications/index.ts` `getNotificationService()`. Delivery tracking via `AcademicEmailDelivery` model. |
| In-app notifications | `lib/createNotification.ts` `createNotificationForUser()`. |
| Audit log | `writeAuditLog()` from `lib/admin-auth.ts`. `AuditAction` union + enum array in `models/AuditLog.ts`. |
| Rate limiting | `lib/auth/rate-limit.ts` — in-memory per-key sliding window. |
| Admin UI | `app/admin/academic-verification/AcademicVerificationClient.tsx` exists. Currently supports correction requests + email delivery history. Needs extension. |
| Design system | Tailwind 4 with CSS vars (`--glass-panel-bg`, `--text-primary`, etc.), Lucide React, `components/ui/{Modal,GlassButton,GlassCard}`, `components/admin/AdminHeader`. |
| Test framework | Vitest 3, `tests/helpers/db.ts` (mongodb-memory-server), `vi.mock('server-only')` pattern established. |
| Next.js docs | `node_modules/next/dist/docs/` does not exist in this repo (node_modules not committed). Version is 16.3.4 from `package.json`. Conventions derived from existing route handlers: `export const dynamic = 'force-dynamic'`, `params: Promise<{...}>`, `NextResponse`. |

---

## Implementation Plan

- [ ] 1. **New Mongoose models + verification-status extension + audit actions + token helpers**

      Create five new models: `VerificationRequest`, `VerificationToken`, `VerificationUpload`, `VerificationSubmission`, `EmailDeliveryEvent`. Extend `lib/academic/verification-status.ts` with the 11-state `VERIFICATION_REQUEST_STATUSES` constant (keeping existing 7-state `VERIFICATION_STATUSES` for `AcademicProfile` unchanged). Add 7 new audit actions to `models/AuditLog.ts` (additive only). Create `lib/academic/verification-token.ts` with `generateVerificationRequestToken`, `hashVerificationToken`, `TOKEN_EXPIRY_MS`, `computeTokenExpiry`, `isTokenValid`. Add `checkVerificationTokenValidateLimit` and `checkVerificationUploadLimit` to `lib/auth/rate-limit.ts`.

      **Files to create:**
      - `models/VerificationRequest.ts`
      - `models/VerificationToken.ts`
      - `models/VerificationUpload.ts`
      - `models/VerificationSubmission.ts`
      - `models/EmailDeliveryEvent.ts`
      - `lib/academic/verification-token.ts`

      **Files to modify:**
      - `lib/academic/verification-status.ts` — add `VERIFICATION_REQUEST_STATUSES` and helpers
      - `models/AuditLog.ts` — add 7 new action values to union type and schema enum array

      **Files to modify (additive):**
      - `lib/auth/rate-limit.ts` — add two new limit checkers

      **Verify:** `npm run typecheck` — zero errors; `npm test` — existing tests pass.

- [ ] 2. **Email sender for verification-request emails** *(depends on item 1)*

      Create `lib/academic/verification-request-email.ts` (server-only). Sends the initiation email with subject `Action Required — Complete Your LifeFlow Academic Verification`, required documents list, admin instructions, the unique HTTPS verification URL (`${appBaseUrl}/verify/${rawToken}`), and a 24-hour expiry notice. Reuses `getNotificationService()`. Creates an `EmailDeliveryEvent` on send. The raw token is NEVER logged. Email failure does not throw.

      **Files to create:**
      - `lib/academic/verification-request-email.ts`

      **Verify:** `npm run typecheck` — zero errors.

- [ ] 3. **Admin API routes for verification-request lifecycle** *(depends on items 1–2)*

      Create six new route files under `app/api/admin/academic-verification/[profileId]/`. All require `requireAdmin()` + `hasRole('admin')`.

      | Method | Route | Purpose |
      |---|---|---|
      | GET, POST | `.../verification-request/route.ts` | List existing requests; create new request (409 if active exists) |
      | POST | `.../verification-request/[requestId]/regenerate/route.ts` | Revoke old token, issue new 24h token, resend email |
      | POST | `.../verification-request/[requestId]/revoke/route.ts` | Revoke active token, mark request expired |
      | GET | `.../verification-request/[requestId]/submission/route.ts` | Return submission detail (uploads + field values) for review |
      | POST | `.../verification-request/[requestId]/review/route.ts` | Approve / Reject / Request-corrections |

      POST to create: validates no active request → creates `VerificationRequest` + `VerificationToken` (hash only) → calls `sendVerificationRequestEmail` → creates `EmailDeliveryEvent` → updates `AcademicProfile.verificationStatus='pending'` via atomic `findByIdAndUpdate` → `createNotificationForUser` for student → `writeAuditLog('verification_request_sent')`.

      POST review approve: sets `VerificationSubmission.status='approved'`, `VerificationRequest.status='verified'`, `AcademicProfile.verificationStatus='verified'`, sends student in-app notification, `writeAuditLog('verification_approved')`.

      POST review request-corrections: revokes active token, generates new 24h token, resends email, sets status=`changes_requested`, `writeAuditLog('verification_changes_requested')`.

      **Files to create:**
      - `app/api/admin/academic-verification/[profileId]/verification-request/route.ts`
      - `app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/regenerate/route.ts`
      - `app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/revoke/route.ts`
      - `app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/submission/route.ts`
      - `app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/review/route.ts`

      **Verify:** `npm run typecheck` — zero errors; `npm test` — all pass.

- [ ] 4. **Public API routes under `/api/verify/[token]/`** *(depends on items 1–2)*

      Three route handlers with no `requireAdmin()`/`requireAuth()`. All re-validate the token on every call.

      **`GET /api/verify/[token]`** — validate token → update `linkOpenedAt` on first access → return safe student details (name, university, degree, required fields with current values, required documents, admin instructions, `expiresAt`). Never returns `userId`, `passwordHash`, `tokenHash`, or other students' data. Rate-limited via `checkVerificationTokenValidateLimit`.

      **`POST /api/verify/[token]/upload`** — validate token → parse multipart → check MIME in allowed set → check size ≤ 10MB → `getStorageService().upload()` → create `VerificationUpload` (versionNumber = previous max + 1) → update `VerificationRequest.status='in_progress'`. Returns 413 for oversized, 415 for invalid MIME, 500 (no DB record) for storage failure. Rate-limited via `checkVerificationUploadLimit`.

      **`POST /api/verify/[token]/submit`** — validate token (not consumed/revoked/expired) → verify all `requiredDocuments` have uploads → verify all `requiredProfileFields` present in body → 422 if incomplete → 409 if already submitted → create `VerificationSubmission` → `findOneAndUpdate` token to `consumed=true` atomically → update `AcademicProfile` required fields ($set only listed fields) → update `VerificationRequest.status='submitted_pending_review'` + `submissionCompletedAt=now` → send admin notification email → create `EmailDeliveryEvent` → `createNotificationForUser` for assigned admin.

      These routes grant access to NO other LifeFlow data. They share no middleware with `/api/auth/`, `/api/admin/`, `/api/expenses/`, or any other route group.

      **Files to create:**
      - `app/api/verify/[token]/route.ts`
      - `app/api/verify/[token]/upload/route.ts`
      - `app/api/verify/[token]/submit/route.ts`

      **Verify:** `npm run typecheck` — zero errors; `npm test` — all pass.

- [ ] 5. **Public verification page `/verify/[token]`** *(depends on items 1, 4)*

      Server Component page that queries MongoDB directly (same pattern as `app/group-bill/view/[token]/page.tsx` — no self-referential HTTP). No `requireAuth()`.

      Layout (`app/verify/layout.tsx`): bare pass-through, identical to `app/group-bill/layout.tsx`.

      Page (`app/verify/[token]/page.tsx`):
      - `export const dynamic = 'force-dynamic'`, metadata `robots: noindex,nofollow`.
      - Load token + request data server-side. Invalid/expired/revoked → render `<TokenExpiredPage>` with "This verification link has expired or is no longer valid. Please contact your institution or wait for a new email."
      - Valid token → render `<VerificationFormClient>` (client component) with serialized props: `studentName`, `universityName`, `degree`, `requiredDocuments`, `requiredProfileFields`, `adminInstructions`, `currentFieldValues`, `requestId`, `expiresAt`. Pass the **raw token** as a prop so the client can include it in API calls — do NOT put it in a cookie, do NOT log it.
      - `VerificationFormClient` (in `app/verify/[token]/VerificationFormClient.tsx`): manages upload state, field inputs, file previews (image thumbnails via `URL.createObjectURL`, PDF filename display), upload-progress feedback (per-file, using `XMLHttpRequest.upload.onprogress`). Calls `POST /api/verify/[token]/upload` for each file, `POST /api/verify/[token]/submit` for final submission. Submit disabled until all required docs uploaded + all required fields filled. On submit success: replace form with success message "Your academic documents have been submitted successfully. Your profile is now waiting for admin verification." Uses Tailwind + LifeFlow design system CSS vars. No link to any authenticated route.

      **Files to create:**
      - `app/verify/layout.tsx`
      - `app/verify/[token]/page.tsx`
      - `app/verify/[token]/VerificationFormClient.tsx`

      **Verify:** `npm run typecheck` — zero errors; `npm test` — all pass; `npm run build` — zero errors.

- [ ] 6. **Admin UI extensions in `AcademicVerificationClient.tsx`** *(depends on items 3–5)*

      Extend the existing client component to support the new verification request flow. Changes are additive — the existing correction-request form and email delivery history remain untouched.

      Add to the student detail panel:
      1. **Verification Request section** (fetched from `GET .../verification-request`): shows current request status (using `VERIFICATION_REQUEST_STATUS_LABELS/COLORS`), all timestamps (created, emailSent, emailDelivered, linkOpened, submissionStarted, submissionCompleted, expiredAt).
      2. **Send Verification Request button**: visible when no active request exists AND `canEdit`. Opens a dialog with: student name+email (read-only), checkbox list of required documents (labels: Resume/CV, Student ID Front, Student ID Back, Latest Marksheet, All Marksheets, Bonafide Certificate), checkbox list of required profile fields with display names, optional admin instructions textarea, Confirm & Send button (POST `.../verification-request`).
      3. **Duplicate-request guard**: if POST returns 409 `ACTIVE_REQUEST_EXISTS`, show inline prompt "An active verification request already exists. What would you like to do?" with two buttons: Resend (POST `.../regenerate` with the existing requestId) and Revoke (POST `.../revoke`).
      4. **Review Submission button**: appears when status is `submitted_pending_review` or `under_review`. Opens a panel showing all uploaded documents (by documentType, latest version), field values submitted, and three action buttons: Approve (green), Reject (red), Request Corrections (orange) — each POSTing to `.../review`.
      5. **Expired request section**: shows expired requests with a Regenerate button.

      Do NOT change: stats counters, student table, existing correction-request form, existing email delivery history section. All new state is local to the student detail panel.

      **Files to modify:**
      - `app/admin/academic-verification/AcademicVerificationClient.tsx`

      **Verify:** `npm run typecheck` — zero errors; `npm run build` — zero errors.

- [ ] 7. **End-to-end tests** *(depends on items 1–6)*

      Create `tests/academic-verification-flow.test.ts`. Uses the same test harness as `tests/academic-verification.test.ts` (mongodb-memory-server, `vi.mock('server-only')`, `vi.mock('@/lib/notifications')`).

      **Happy path suite** (one integrated sequence): create user+profile → generate VerificationRequest+VerificationToken → simulate linkOpened update → create VerificationUploads (resume_cv, student_id_front, student_id_back, marksheet_latest) → simulate submit (create VerificationSubmission, consume token, update statuses) → simulate admin approve → assert `VerificationRequest.status='verified'`, `AcademicProfile.verificationStatus='verified'`, `VerificationToken.consumed=true`.

      **Failure/edge cases** (one `it` per case):
      - Expired token: `expiresAt` in the past → `isTokenValid` returns false
      - Reused (consumed) token: `consumed=true` → `isTokenValid` returns false
      - Revoked token: `revoked=true` → `isTokenValid` returns false
      - Invalid token: `hashVerificationToken('garbage')` → returns null, no DB hit
      - Upload failure: `getStorageService().upload` throws → no `VerificationUpload` created
      - Oversized file: size > 10 × 1024 × 1024 → validation helper returns `false`
      - Cross-student access: VerificationToken for user A → query filtered by userId B → returns null
      - Duplicate submission: second `VerificationSubmission.create` for same requestId → Mongoose duplicate-key error (unique index)
      - Email delivery failure: `mockSend` returns `{ok:false, errorCategory:'permanent'}` → `EmailDeliveryEvent` with `eventType='failed'` created, VerificationRequest not rolled back
      - Admin regenerates link: T1 revoked → T2 generated → `isTokenValid(T1)=false`, `isTokenValid(T2)=true`
      - Admin email notification: `sendVerificationRequestEmail` → `mockSend` called once, subject exactly `'Action Required — Complete Your LifeFlow Academic Verification'`
      - Responsive layout: `TODO` comment (manual browser check at ≤375px)

      **Files to create:**
      - `tests/academic-verification-flow.test.ts`

      **Verify:** `npm test -- tests/academic-verification-flow.test.ts` — all tests pass; `npm test` — full suite passes; `npm run typecheck` — zero errors.

---

## Digest

### New files

| File | Purpose |
|---|---|
| `models/VerificationRequest.ts` | Main verification request document. Status enum (11 values). All timestamps. |
| `models/VerificationToken.ts` | Hash-only token (SHA-256). 24h expiry. consumed + revoked flags. TTL index. |
| `models/VerificationUpload.ts` | Per-document upload record. Versioned (old versions preserved). |
| `models/VerificationSubmission.ts` | One submission per request. Unique index on requestId. |
| `models/EmailDeliveryEvent.ts` | Lightweight event log for verification-request emails. |
| `lib/academic/verification-token.ts` | Token generation/hashing helpers. `isTokenValid`. `TOKEN_EXPIRY_MS`. |
| `lib/academic/verification-request-email.ts` | Email sender for initiation email. Reuses `getNotificationService()`. |
| `app/api/admin/academic-verification/[profileId]/verification-request/route.ts` | Admin: list + create verification requests |
| `app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/regenerate/route.ts` | Admin: revoke + reissue token |
| `app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/revoke/route.ts` | Admin: revoke token |
| `app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/submission/route.ts` | Admin: view submission detail |
| `app/api/admin/academic-verification/[profileId]/verification-request/[requestId]/review/route.ts` | Admin: approve/reject/request-corrections |
| `app/api/verify/[token]/route.ts` | Public: validate token + return safe request details |
| `app/api/verify/[token]/upload/route.ts` | Public: upload document (rate-limited, type+size validated) |
| `app/api/verify/[token]/submit/route.ts` | Public: submit verification; consume token |
| `app/verify/layout.tsx` | Bare layout (no auth shell) |
| `app/verify/[token]/page.tsx` | Public server component; token validation; renders form or expired state |
| `app/verify/[token]/VerificationFormClient.tsx` | Client component: file upload UI, field inputs, progress, success page |
| `tests/academic-verification-flow.test.ts` | Full E2E test suite |

### Modified files

| File | Change | Covered by test |
|---|---|---|
| `lib/academic/verification-status.ts` | Add `VERIFICATION_REQUEST_STATUSES` (11 values), labels, colors, normaliser | `tests/academic-verification-flow.test.ts` |
| `models/AuditLog.ts` | Add 7 new action values (additive) | `npm run typecheck` |
| `lib/auth/rate-limit.ts` | Add `checkVerificationTokenValidateLimit`, `checkVerificationUploadLimit` | `npm run typecheck` |
| `app/admin/academic-verification/AcademicVerificationClient.tsx` | Add Send Verification Request dialog, regenerate/revoke, review panel | `npm run build` |

### Build + test commands (run from worktree root)

```
npm install                                     # install dependencies first
npm run typecheck                               # tsc --noEmit, must be zero errors
npm test                                        # vitest --run, all tests must pass
npm run build                                   # next build --webpack, must succeed
```

### Tests that pass today (baseline)

`tests/academic-verification.test.ts` — 23 tests covering verification-status utilities, dashboard statistics, email delivery tracking, AcademicProfile verificationStatus field, and correction request model. All must continue to pass after every FEAT.
