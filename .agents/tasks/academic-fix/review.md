# Academic Verification Dashboard — Code Review

## Evidence Summary

Reviewed git diff `main...HEAD` (single commit `03a8340e`), 15 new/modified files, 3092 insertions. Commit records 30/30 tests passing (`vitest run tests/academic-verification.test.ts`). All 30 `it(...)` calls confirmed in the test file.

---

## Parts Reviewed

### Part 1 — Dashboard statistics

Stats route (`app/api/admin/academic-verification/stats/route.ts`):
- Eligible population = `User` with `accountStatus: 'active'` only. Deleted/suspended excluded.
- Counts via `AcademicProfile.aggregate` grouped by `verificationStatus`.
- `not_submitted` = profiles with that status + users with no profile at all.
- No student counted twice. Total = sum of all 7 buckets = all active users.
- Stats are computed independently of search/filter parameters — the students route is a separate endpoint with no effect on stats.

Students route (`app/api/admin/academic-verification/students/route.ts`):
- Uses same `accountStatus: 'active'` filter. Consistent population.
- Status filter of `not_submitted` correctly returns profiles with that status plus users with no profile.
- Pagination/search operate only on the table, confirmed separate from stats endpoint.

### Part 2 — Shared status module

`lib/academic/verification-status.ts` is new, exported, and imported by: stats route, students route, status PATCH route, and the UI client. Handles null/undefined/unknown by mapping to `not_submitted`. Legacy aliases (`changes_required`, `approved`, `declined`) handled.

### Part 3 — Email delivery tracking

`models/AcademicEmailDelivery.ts` tracks all required fields: masked recipient, notification type, related IDs, subject, timestamps, attempt count, provider message ID, delivery status, last error, attempt history. Unique index on `idempotencyKey` enforces no duplicate sends. Status lifecycle `queued → sending → sent → delivered/bounced/failed/retrying` correctly implemented in `lib/academic/verification-email.ts`. `sent ≠ delivered` is enforced — `delivered` requires a webhook (noted as not yet implemented for Resend/SendGrid; documented in final report). SMTP stays at `sent`.

### Part 4 — Admin notification delivery UI

`AcademicVerificationClient.tsx` shows: masked email, notification type, display status (including "Sent — Delivery Unconfirmed"), timestamps, attempt count, last error, and attempt history (expandable). Restricted to `canEdit` (admin/super_admin).

### Part 5 — Retry and resend

Exponential backoff via `BACKOFF_MS = [0, 30s, 2m, 10m, 1h]`. Max 5 attempts; permanent failures (`permanent`, `validation`, `auth` error categories) skip retry scheduling. Idempotency key on delivery record. Resend route is authorized (admin/super_admin), writes audit log, preserves attempt history via `$push`. No infinite retries.

### Part 6 — Correction-request integration

Corrections POST route: creates correction → updates profile status → attempts email (non-fatal) → creates in-app notification. Email failure does NOT undo the correction request (try/catch wrapping all email calls). Student sees correction in-app even on email failure. Admin receives a `warning` field in response when email fails. UI displays this warning.

### Part 7 — Dashboard refresh and reliability

UI calls `loadStats()` and `loadStudents()` after every status update and correction submission. Stats error state renders an error panel with retry (never zeroed). Table has separate loading/error/empty states. Stats API returns 500 (non-2xx) on DB error, which the UI's `!res.ok` check correctly treats as an error.

### Part 8 — Tests

30 tests cover: status module normalisation, dashboard counting logic, email delivery lifecycle, idempotency, error sanitisation, max retries, correction model CRUD, AcademicProfile field validation. All pass per commit evidence.

### Part 9 — Final report

Present at `.agents/tasks/academic-fix/final-report.md`.

---

## Issues Found

### Minor — TypeScript type annotation mismatch (non-blocking)

`app/api/admin/academic-verification/stats/route.ts` line 38 annotates `activeUserIds` as `string[]` but `User.distinct('_id', ...)` returns `ObjectId[]`. The annotation is wrong. At runtime the values are ObjectIds and MongoDB handles `$in` with ObjectIds correctly, so there is no data-correctness bug. This is a TypeScript type annotation issue only.

### Minor — `submittedAt` overwritten on every admin status change (non-blocking)

`app/api/admin/academic-verification/[profileId]/status/route.ts`, the update spread `...(status !== 'not_submitted' && { submittedAt: now })` sets `submittedAt` to the current timestamp on every admin status transition (e.g., `pending → under_review` overwrites `submittedAt` with the review time). The model docstring defines `submittedAt` as "UTC timestamp when the student submitted (or first transitioned from not_submitted)". The correct approach would be `$setOnInsert` or a conditional `$min`. This corrupts the original submission timestamp after the first admin action.

However: `submittedAt` is returned in the students API response but is not rendered anywhere in the UI, is not used in any counter logic, and is not covered by any test assertion other than "defaults to null". No task-required feature output is incorrect. This is a data quality issue on a new field, not a blocker for any Part 1–9 requirement.

### Minor — Resend route does not verify deliveryId belongs to profileId (non-blocking)

`POST /[profileId]/email-delivery/[deliveryId]/resend` calls `retryDelivery(deliveryId, admin.adminId)` without verifying that the delivery record's `profileId` matches the URL's `profileId`. An admin could call the endpoint with a mismatched pair and the email would still be resent to the correct recipient (since email address is resolved from the delivery record's `userId`). Restricted to admin/super_admin. The profileId is logged in the audit trail. Not a data exposure or privilege escalation issue given the role restriction.

### Noted — Webhook endpoint not implemented

The final report and code comments acknowledge that `POST /api/webhooks/email-delivery` for Resend/SendGrid delivery confirmation is not implemented. The task requires: "If webhooks supported: authenticated, idempotent handling. Otherwise: 'Sent — Delivery Unconfirmed'." The UI shows "Sent — Delivery Unconfirmed" for the `sent` status. The task's fallback requirement is met. The webhook is listed as a production configuration requirement in the final report.

---

## Verdict

No blockers. All task-required behaviors (Parts 1–9) are correctly implemented. The three items above are defects in new code but none produces incorrect output for any task-required feature.
