# Academic Verification Dashboard — Final Implementation Report

## 1. Root Cause of Zero Counters

The dashboard counters were zero because **the `AcademicProfile` model had no `verificationStatus` field**. There was no verification status lifecycle, no correction request model, and no stats API endpoint. The admin portal had no Academic Verification section at all. All seven counters needed to be built from scratch against a new data model.

## 2. Files Changed / Created

### New models

| File | Purpose |
|---|---|
| `models/AcademicEmailDelivery.ts` | Per-notification email delivery tracking with full status lifecycle, idempotency key, attempt history, masked recipient email |
| `models/AcademicVerificationCorrection.ts` | Correction requests issued by admins, with per-field correction items |

### Modified models

| File | Change |
|---|---|
| `models/AcademicProfile.ts` | Added `verificationStatus`, `verificationStatusUpdatedAt`, `verificationReviewedBy`, `verificationNote`, `submittedAt` fields with schema index on `verificationStatus` |
| `models/AuditLog.ts` | Added three new audit actions: `academic_verification_status_changed`, `academic_correction_requested`, `academic_email_resent` |

### New library modules

| File | Purpose |
|---|---|
| `lib/academic/verification-status.ts` | **Single authoritative status module** — canonical status list, label map, colour tokens, `normaliseVerificationStatus()`, `getVerificationStatusLabel()`, `getVerificationStatusColor()` |
| `lib/academic/verification-email.ts` | Email send/retry service using `getNotificationService()` — creates `AcademicEmailDelivery` records, handles idempotency, exponential backoff, error sanitization |

### New API routes

| Route | Method | Purpose |
|---|---|---|
| `/api/admin/academic-verification/stats` | GET | Global dashboard counters — 7 status buckets, never affected by search/filter |
| `/api/admin/academic-verification/students` | GET | Paginated student table with search, filter, sort |
| `/api/admin/academic-verification/[profileId]/status` | PATCH | Update verification status, write audit log |
| `/api/admin/academic-verification/[profileId]/corrections` | GET/POST | List / create correction requests |
| `/api/admin/academic-verification/[profileId]/email-delivery` | GET | Per-profile email delivery history (admin/super_admin only) |
| `/api/admin/academic-verification/[profileId]/email-delivery/[deliveryId]/resend` | POST | Manual resend of failed/retrying delivery, audit-logged |

### New admin UI pages

| File | Purpose |
|---|---|
| `app/admin/academic-verification/page.tsx` | Server Component page with auth guard |
| `app/admin/academic-verification/AcademicVerificationClient.tsx` | Full client component: stats counters, student table, detail panel with correction form and email delivery section |

### Tests

| File | Coverage |
|---|---|
| `tests/academic-verification.test.ts` | 30 tests — all pass |

## 3. How Eligible Students Are Counted

The stats API (`/api/admin/academic-verification/stats`) uses this logic:

1. **Eligible population** = all `User` documents with `accountStatus: 'active'`. Deleted and suspended accounts are excluded.
2. **Profiles with status** = `AcademicProfile.aggregate([{ $match: { userId: { $in: activeUserIds } } }, { $group: ... }])` — groups by `verificationStatus` and sums.
3. **Students with no profile** = `activeUsers.length - usersWithProfile.length` — these always count toward `not_submitted`.
4. **not_submitted total** = `profilesWithStatus['not_submitted'] + studentsWithNoProfile`.

Each student is counted exactly once. The stats endpoint is called independently of the student table endpoint — search, filter, and pagination in the table never affect the counters.

## 4. Email Delivery Confirmation

**Current provider support:**

- **SMTP** (`EMAIL_PROVIDER=smtp`): Delivery confirmation is not possible. SMTP acceptance means the message was handed to the relay, not that it reached the inbox. Status transitions: `queued → sending → sent`. The UI displays **"Sent — Delivery Unconfirmed"** for the `sent` status. The status will never advance to `delivered` without a webhook.

- **Resend / SendGrid** (`EMAIL_PROVIDER=resend|sendgrid`): These providers support delivery webhooks. When configured, `POST /api/webhooks/email-delivery` can receive provider events and advance status to `delivered` or `bounced`. **The webhook endpoint is not yet implemented** — it is listed as a production configuration requirement below.

The system never invents delivery confirmations. Status `delivered` only appears if a provider webhook explicitly sets it.

## 5. Test Results

All 30 tests pass (`vitest run tests/academic-verification.test.ts`):

**Verification status module (9 tests)** — all pass:
- Normalises all 7 canonical statuses
- Normalises null/undefined/unknown to `not_submitted`
- Handles legacy aliases (`changes_required`, `approved`, `declined`)
- Returns correct labels for all statuses and unknown input

**Dashboard statistics (6 tests)** — all pass:
- 1 eligible student with no profile → not_submitted = 1, all others = 0
- Student with profile verificationStatus=not_submitted counts correctly
- Each of the 7 statuses correct across 7 students
- Mixed statuses produce correct totals, no double-counting
- Deleted/suspended users excluded from active counts
- Pagination/search do NOT change global stats

**Email delivery tracking (9 tests)** — all pass:
- Correction request creates email delivery record
- Transitions: queued → sending → sent
- Transient failure → retrying with sanitised error, next retry scheduled
- Permanent failure → failed, no retry scheduled
- Duplicate idempotency key → no second send, same record returned
- Email failure does NOT delete the correction request
- Manual resend preserves original attempt history
- Maximum retries reached → failed, no further attempts, provider not called
- `sanitizeError` strips passwords, tokens, keys, secrets, auth headers

**AcademicProfile verificationStatus field (4 tests)** — all pass:
- Defaults to `not_submitted` on creation
- Accepts all 7 canonical values
- Rejects invalid values
- Stores note and reviewer ID

**AcademicVerificationCorrection model (2 tests)** — all pass:
- Creates correction with items
- Defaults status to open

## 6. Remaining Configuration Required for Production

1. **Email provider** (`EMAIL_PROVIDER`): Set to `smtp`, `resend`, or `sendgrid` in environment. Currently defaults to `none` (no emails sent).

2. **Delivery webhook (Resend/SendGrid only)**: Implement `POST /api/webhooks/email-delivery` to receive provider events and advance `AcademicEmailDelivery.status` from `sent` to `delivered` or `bounced`. Requires authenticating the webhook signature per-provider. Without this, status stays at "Sent — Delivery Unconfirmed".

3. **Admin navigation**: Add a link to `/admin/academic-verification` in the admin sidebar navigation.

4. **Index creation**: MongoDB will auto-create the new indexes on `AcademicProfile.verificationStatus` and the two new collection indexes (`AcademicEmailDelivery`, `AcademicVerificationCorrection`) on first query. No migration script is needed — the new fields have safe defaults (`not_submitted`, `null`).
