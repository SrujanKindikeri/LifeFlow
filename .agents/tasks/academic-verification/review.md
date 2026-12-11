# Academic verification re-review: six blockers closed, flow ready to merge

Fourth pass over the full `feature/academic-verification` diff (base `03a8340e`, HEAD `474df3c`), focused on the six blocking findings from the previous review plus the standing criteria: token security, scope isolation, upload validation, and admin workflow completeness. All six findings are verified fixed by direct reads of the changed routes and helpers at HEAD, and each fix has a corresponding test in the extended suites (120/120 recorded in the `474df3c` commit message, typecheck clean). The public write path now intersects admin-supplied `requiredProfileFields` with a single server-side `SAFE_PROFILE_FIELDS` allow-list at both request creation and submit, so a request naming `verificationStatus` can no longer let a student self-verify; regenerate and revoke reject terminal requests with 409 `REQUEST_TERMINAL`; approve and reject require a submission on file with 409 `SUBMISSION_REQUIRED`; submit enforces a new per-token-hash and per-IP rate-limit bucket; the previously dead statuses and the `verification_submission_reviewed` audit action are wired from `EmailDeliveryEvent` outcomes and the admin submission view; and upload sniffs PDF/JPEG/PNG/WEBP magic bytes on the buffered payload before storage, returning 415 on mismatch.

**Watch for:** nothing blocking. Two non-blocking observations: no code path in this repo records a `delivered` `EmailDeliveryEvent`, so the `email_delivered` request status is reachable only once a provider webhook (or equivalent) starts writing those events — the status machinery is wired and never claims delivery on a bare `sent` event; and the admin-notification email events land in the same per-request delivery-event stream the status sync reads, which is currently harmless because the sync only rewrites pre-delivery statuses but couples two distinct email lifecycles to one stream.

**Verdict**: APPROVED

## High-level view

The profile-write fix is structural rather than patched at one site: `lib/academic/verification-profile-fields.ts` is now the single allow-list of student-editable profile fields, the admin create route reduces admin-supplied field names through it before anything is stored, and the public submit route re-intersects the stored list before both completeness validation and the `AcademicProfile` `$set`. The public GET route, the server page loader, and the admin submission view read through the same constant, so the read-filter/write-trust asymmetry from the previous pass is gone. Even a request document seeded with unsafe field names cannot push those names into the write set at submit.

The admin lifecycle is closed at its terminal edge: regenerate and revoke return 409 `REQUEST_TERMINAL` for `verified` and `rejected` while expired, `changes_requested`, and every pending state remain actionable, and the review route requires a `VerificationSubmission` before approve or reject, so no profile can be marked verified with zero documents uploaded. Requesting corrections stays valid without a submission.

The previously dead status and audit values are wired from recorded events rather than inferred: `syncVerificationRequestEmailStatus` parks a request at `email_delivery_unconfirmed` on a `failed` event, moves it to `email_delivered` only for a provider-recorded `delivered` event, and leaves a bare `sent` event at `request_sent`; the admin submission view sets `under_review` on first open; the review route writes `verification_submission_reviewed` whenever a submission exists.

Token security and scope isolation are unchanged from the prior pass and remain sound — hash-only tokens with exact 24-hour expiry and single-use consumption, no raw-token occurrence in logs or responses, public routes scoped to the token's own request and profile, admin routes role-gated and pair-scoped.

Upload validation now sniffs the buffered bytes for the real signature of the declared format — PDF, JPEG, PNG, RIFF/WEBP — and rejects any mismatch with 415 before storage is called. Submit enforces a rate-limit bucket mirroring the validate and upload limiters.

<details>
<summary>Issues (2)</summary>

1. **No producer for delivered email events** — `email_delivered` is wired to consume `EmailDeliveryEvent` records of type `delivered`, but nothing in this diff (or the base tree) writes such events; until a provider webhook records them, the status is unreachable in practice. Ship as-is or add the webhook writer in a follow-up; delivery is never claimed without the event, so this is informational. (likely)
2. **Admin-notification events share the request's delivery-event stream** — the submit route records `sent`/`failed` `EmailDeliveryEvent`s for the admin notification email against the same `requestId` the student-email status sync reads; harmless today because the sync only rewrites pre-delivery statuses and newer student-email events outrank older admin ones, but a future producer of delivery events should key student and admin streams separately. (likely)

</details>

<details><summary>Details</summary>

### Allow-listed profile-field writes across the verification surface

The admin create route passes the body's `requiredProfileFields` through `filterSafeProfileFields()` before creating the `VerificationRequest`, so unknown or protected names never reach storage, and the public submit route filters the stored list through `isSafeProfileField()` before building both the missing-field check and the `fieldValues` map that feeds the `AcademicProfile` `$set` — a field outside `SAFE_PROFILE_FIELDS` can neither block submission nor reach the write. The public GET route, `app/verify/[token]/page.tsx`, and the admin submission view read through the same constant instead of their previously duplicated hardcoded lists. Protected names — `verificationStatus`, `verificationReviewedBy`, `verificationNote`, `verificationStatusUpdatedAt`, `userId`, `lifeFlowId`, `_id`, `__v` — are all outside the list and covered by explicit unit assertions. The flow suite exercises the attack both ways: a creation body smuggling `verificationStatus`, and a request document seeded with an unsafe stored list submitted with `verificationStatus: 'verified'` in the body — the profile stays `pending` while the safe field is written.

### Terminal-state guards on regenerate and revoke

Both routes reject with 409 `REQUEST_TERMINAL` when `isTerminalVerificationRequestStatus()` reports `verified` or `rejected`; the helper treats every other lifecycle status, including `expired`, `changes_requested`, and all pending states, as actionable. The tests pin the 409s for both terminal states plus the non-mutation of status, `attemptCount`, and the live token, and the positive cases for expired and changes-requested requests. Regenerating a `submitted_pending_review` request resets it to `request_sent` while its submission remains on file and reviewable, so the history stays coherent rather than being corrupted.

### Submission-required guard and the reviewed audit action

The review route fetches the `VerificationSubmission` before branching and returns 409 `SUBMISSION_REQUIRED` when approve or reject is attempted without one; the tests assert the request keeps `submitted_pending_review`, the profile stays `not_submitted`, and no verdict or `verification_submission_reviewed` audit row is written. When a submission exists, the route writes `verification_submission_reviewed` with the chosen review action and submission id before the outcome-specific `verification_approved` / `verification_rejected` / `verification_changes_requested` entries, so the previously dead audit action now records every submission review. Requesting corrections stays valid without a submission and continues to revoke tokens, mint a fresh 24-hour link, and set request, submission, and profile to `changes_requested`.

### Status and audit wiring from delivery events

`syncVerificationRequestEmailStatus()` runs after every email send — create, regenerate, request-corrections — and across a profile's requests in the admin list route, so parked statuses converge on the next admin view. It reads the latest `EmailDeliveryEvent` for the request by timestamp and rewrites only the three pre-delivery statuses: `failed` parks the request at `email_delivery_unconfirmed`, `delivered` sets `email_delivered` plus `emailDeliveredAt` from the event timestamp, and a bare `sent` leaves the request at `request_sent`. `markVerificationRequestUnderReview()` atomically transitions `submitted_pending_review` to `under_review` from the admin submission GET route, and the flow suite asserts the request reads `under_review` through that route and pins the sent-only versus delivered-event status behaviour.

Two residual notes, neither blocking. First, no writer of `delivered` events exists in the tree — the model's webhook-oriented design and `lib/academic/verification-email.ts`'s existing sent/delivered distinction for the correction flow suggest a provider webhook is the intended producer, but until one exists the `email_delivered` status cannot occur in production; the wiring consumes events correctly and never infers delivery from SMTP acceptance. Second, the admin-notification email events recorded by the submit route share the same `requestId`-keyed event collection the student-email sync reads; because the sync only rewrites pre-delivery statuses and any subsequent student-email send records a newer event, an admin-notification `failed` event cannot currently mislabel a request, but the two lifecycles are coupled through one stream and would be cleaner keyed separately if delivery events gain a producer.

### Submit rate limiting

`lib/auth/rate-limit.ts` gains `checkVerificationSubmitLimit(ip, tokenHash)` — 10 attempts per token-hash per 15 minutes plus a 20-per-hour per-IP cap, with the null-IP guard skipped rather than collapsed into a shared key — and the submit route calls it after hashing the token and before any DB access, replacing the discarded `void ip` extraction. The unit suite pins both bucket shapes, and the flow suite drives eleven submit attempts against an unknown token and asserts the eleventh returns 429 `RATE_LIMITED`.

### Upload content sniffing

`lib/academic/verification-file-sniff.ts` detects PDF (`%PDF-`), JPEG (`FF D8 FF`), PNG, and RIFF/WEBP signatures from the buffered bytes, and `matchesDeclaredVerificationMimeType()` additionally requires the declared type to be allow-listed and to equal the sniffed type exactly. The upload route calls it on the buffered payload after the declared-MIME and size checks and returns 415 before the storage service is invoked, so nothing mismatched is persisted and no `VerificationUpload` row exists for it. The unit suite covers all four signatures plus unknown, too-short, empty, and declared-versus-sniffed mismatch cases; the flow suite drives PDF-bytes-as-PNG and text-bytes-as-PDF uploads through the real route, asserting 415, that `mockStorageUpload` was never called, and that a genuinely matching upload still succeeds.

### Untested surface

The token and isolation posture is unchanged from the prior pass and re-verified at HEAD; hash-only storage, single-use consumption, opaque invalid-token responses, and pair-scoped admin queries all remain as reviewed. Still untested at the HTTP level: the server-component page render including its expired-token state, and the form client's upload-progress and disabled-submit wiring, which rest on typecheck and the recorded suite results. Nothing in the six findings depended on those paths, and the page's field handling now flows through the shared allow-list covered by unit tests.

</details>

<details><summary>File map</summary>

- `models/VerificationRequest.ts`, `VerificationToken.ts`, `VerificationUpload.ts`, `VerificationSubmission.ts`, `EmailDeliveryEvent.ts` — lifecycle, hash-only token with TTL, versioned uploads, unique-per-request submission, delivery-event models.
- `models/AuditLog.ts` — seven verification audit actions, including the now-emitted `verification_submission_reviewed`.
- `lib/academic/verification-status.ts` — 12-state request-status enum with labels, colours, normaliser.
- `lib/academic/verification-token.ts`, `verification-request-email.ts` — token helpers; student email sender recording sent/failed events with sanitized errors.
- `lib/academic/verification-profile-fields.ts` — single `SAFE_PROFILE_FIELDS` allow-list with filter helpers, consumed by every read and write path.
- `lib/academic/verification-request-status.ts` — terminal-state guard, delivery-event status sync, under-review transition.
- `lib/academic/verification-file-sniff.ts` — magic-byte sniffing for PDF/JPEG/PNG/WEBP with declared-type agreement check.
- `lib/auth/rate-limit.ts` — validate, upload, and submit buckets for the verify surface.
- `app/api/admin/academic-verification/[profileId]/verification-request/**` — create/list, regenerate, revoke, submission-detail, and review admin routes with the new guards.
- `app/api/admin/academic-verification/[profileId]/corrections/route.ts`, `stats/route.ts` — bundled pre-existing typecheck fixes, unchanged in this pass.
- `app/api/verify/[token]/route.ts`, `upload/route.ts`, `submit/route.ts` — public token-validated endpoints with allow-listed field reads/writes, sniffed uploads, and full rate limiting.
- `app/verify/[token]/page.tsx`, `VerificationForm.tsx`, `app/verify/layout.tsx` — public standalone page, client form with per-file upload progress, bare layout.
- `app/admin/academic-verification/AcademicVerificationClient.tsx` — request dialog, history, submission review panel, regenerate/revoke wiring.
- `tests/academic-verification-flow.test.ts`, `tests/academic-verification.test.ts` — route-level happy-path/edge suites extended with tests for every review fix.

Full diff: `git -C .worktrees/academic-verification diff 03a8340e5f3858d2d3fed6a76ce42a747b50dd68...HEAD`.

</details>
