# Implementation Plan — Fix Staff Account Creation, Activation Email & Account Deletion

## Root Cause Analysis

The core problems are **not** missing mechanisms — the backend infrastructure for staff activation is largely built. The root causes are gaps and rough edges in that implementation:

1. **Email delivery failure leaves a silent unusable account.** `POST /api/admin/staff` calls `createAndSendStaffActivation`, captures the result, and returns `emailDelivery.ok = false` in the response body — but always returns HTTP 201. The account is created with `status: pending_activation` whether the email delivered or not. There is no server-side enforcement that halts or marks the account unusable when delivery fails; the responsibility is left to the calling UI, which only shows a toast. No `StaffEmailDelivery` model exists to persist delivery history for admin-visible status.

2. **SMTP retry depth is only 2 attempts with a 400 ms flat delay.** `SmtpProvider.send()` retries transient failures once (`maxAttempts = 2`, single 400 ms wait). The requirement calls for at least 3 attempts with exponential back-off.

3. **No persistent email delivery tracking for staff activation.** The `AcademicEmailDelivery` model (academic flow) and `EmailDeliveryEvent` model (verification flow) show the established pattern. Staff activation has no equivalent model, so admins cannot see delivery status per account, and resend idempotency has no durable record.

4. **Self-deletion for staff (AdminUser) is entirely absent.** `DELETE /api/admin/staff/[id]` is an admin-initiated revoke, not self-deletion. `POST /api/auth/delete-account` operates on the `User` collection (regular users), not `AdminUser`. No `POST /api/admin/profile/delete-account` route exists and no corresponding UI panel exists in `AdminProfileClient.tsx`.

5. **Activation page password validation only on client.** `StaffActivateClient.tsx` checks `password !== confirm` client-side before submitting. `POST /api/admin/auth/activate` validates password strength server-side with `validateStrongPassword`, which is correct — but this private helper isn't exported or unit-tested in isolation.

6. **Admin command center lacks a full staff management page link.** `StaffManagementClient` exists but the "delete" action in the UI uses a `window.confirm()` to call a revoke (`action: revoke`), not a full hard-delete with confirmation modal. A "Delete account" (permanent hard-delete) is missing; only revoke (soft-disable) is available.

---

## Implementation Plan

### FEAT-001 — Activation Email Reliability: Persistent Tracking + Retry

- [ ] 1. **Create `StaffEmailDelivery` model** mirroring `AcademicEmailDelivery` but scoped to staff activation events.  
  Stores: `adminId`, `email` (masked at display time), `notificationType` (`activation | resend_activation | reset_activation`), `status` (`queued | sending | sent | failed | dead_letter`), `attemptCount`, `lastAttemptAt`, `nextRetryAt`, `errorCategory`, `errorMessage`, `idempotencyKey` (SHA-256 of `adminId + notificationType + createdAt-day`).  
  Files: `models/StaffEmailDelivery.ts`  
  Verify: `npx vitest run tests/staff-accounts.test.ts` — model import and basic create/query pass.

- [ ] 2. **Upgrade `SmtpProvider.send()` to 3 attempts with exponential back-off.**  
  Change `maxAttempts` from `2` to `3`. Delay schedule: attempt 1 → 0 ms, attempt 2 → 400 ms, attempt 3 → 1 200 ms. Auth errors (`category === 'auth'` or `category === 'permanent'`) still short-circuit on first failure without retry.  
  Files: `lib/notifications/smtp.provider.ts`  
  Verify: `npx vitest run tests/smtp-auth-delivery.test.ts tests/smtp-auth-fix.test.ts` — existing tests continue to pass; new delay-schedule assertions pass.

- [ ] 3. **Rewrite `createAndSendStaffActivation` to record delivery into `StaffEmailDelivery`.**  
  Before calling the notifier, upsert a `StaffEmailDelivery` document (`status: sending`). On success mark `status: sent`. On failure mark `status: failed` or `dead_letter` (auth/permanent → dead_letter immediately; transient → `failed` with `nextRetryAt = now + 5 min`). Return `deliveryId` from the function alongside `ok` and `error`.  
  Never log raw tokens. Log only `adminId`, `deliveryId`, `errorCategory`.  
  Files: `lib/admin/staff-activation.ts`  
  Verify: `npx vitest run tests/staff-accounts.test.ts` — delivery document is created, failure writes `dead_letter`, success writes `sent`.

- [ ] 4. **Gate staff creation on email delivery.** In `POST /api/admin/staff`, if `emailDelivery.ok === false`, hard-delete the just-created `AdminUser` document and return HTTP 503 with `{ error: { code: 'EMAIL_DELIVERY_FAILED', message: '…' }, deliveryError: emailDelivery.error }`. The account is never persisted in an unusable state.  
  Optionally if the caller supplies `{ allowEmailFailure: true }` (future-proof escape hatch for admin override), skip deletion but mark `status: 'pending_activation'` and log a warning — **do not implement this flag yet** (YAGNI).  
  Files: `app/api/admin/staff/route.ts`  
  Verify: `npx vitest run tests/staff-accounts.test.ts` — SMTP failure scenario produces 503 and no AdminUser document remains in DB.

- [ ] 5. **Add delivery status to `GET /api/admin/staff` response.** Join `StaffEmailDelivery` by `adminId` to include the most recent delivery record per staff member. Add `emailDelivery: { status, lastAttemptAt, errorCategory } | null` per staff row.  
  Files: `app/api/admin/staff/route.ts`  
  Verify: `npx vitest run tests/staff-accounts.test.ts` — GET response includes `emailDelivery` field.

- [ ] 6. **Add `GET /api/admin/staff/[id]/email-delivery` route** returning all delivery records for a staff account (paginated, newest first).  
  Files: `app/api/admin/staff/[id]/email-delivery/route.ts` (new)  
  Verify: `npx vitest run tests/staff-accounts.test.ts` — returns array of delivery events.

---

### FEAT-002 — Staff First Login and Activation Page

No code changes are needed for the activation token check (`GET /api/admin/auth/activate`) or the password-set submit (`POST /api/admin/auth/activate`) — they are correct. The gaps are:

- [ ] 7. **Export `validateStrongPassword` from activate route for reuse and testing.**  
  Move `validateStrongPassword` from `app/api/admin/auth/activate/route.ts` into `lib/auth/password.ts` (new file). Export it. Import it back into the activate route and into any future password-change route.  
  Files: `lib/auth/password.ts` (new), `app/api/admin/auth/activate/route.ts`  
  Verify: `npx vitest run tests/staff-accounts.test.ts` — password validation rules are exercised by unit tests.

- [ ] 8. **Ensure `StaffActivateClient.tsx` shows a confirmation field and enforces rules.**  
  The component already has both `password` and `confirm` fields and checks `password !== confirm`. Verify it also shows password strength rules inline (12+ chars, uppercase, lowercase, number, special). Add a visual rule-checklist under the password field (green tick when satisfied). No API changes.  
  Files: `components/admin/StaffActivateClient.tsx`  
  Verify: Visual inspection in dev; `npx vitest run tests/staff-accounts.test.ts` for server-side checks.

- [ ] 9. **Ensure login route returns a clear `ACCOUNT_PENDING_ACTIVATION` response (already done).** No change needed — `/api/auth/login/route.ts` already returns `code: 'ACCOUNT_PENDING_ACTIVATION'` with 403 for `pending_activation` staff. Only verify this code path is covered by a test.  
  Files: none (verify only)  
  Verify: `npx vitest run tests/rbac-otp-security.test.ts` — existing test covers this path.

---

### FEAT-003 — Admin Command Center: Staff Account Management UI

- [ ] 10. **Add email delivery status column to `StaffManagementClient`.** Use the new `emailDelivery` field from the GET response. Show a badge: "Sent", "Failed (resend available)", "Pending", "Dead letter". Wire up a "Resend" button that calls `PATCH /api/admin/staff/[id]` with `{ action: 'resend_activation' }`.  
  Files: `components/admin/StaffManagementClient.tsx`  
  Verify: Build succeeds (`npx tsc --noEmit`).

- [ ] 11. **Add hard-delete action to `StaffManagementClient`.** Replace the bare `window.confirm()` for revoke with a proper `ConfirmDialog` (already in `AdminCard.tsx`). Add a separate "Delete account permanently" action (distinct from "Revoke access"). The delete action calls `DELETE /api/admin/staff/[id]`. The existing DELETE handler revokes; rename its behaviour to match true deletion semantics (remove document from DB plus audit log entry `staff_deleted`).  
  Files: `components/admin/StaffManagementClient.tsx`, `app/api/admin/staff/[id]/route.ts`  
  Verify: `npx vitest run tests/staff-accounts.test.ts` — DELETE removes document, 409 on last super_admin.

---

### FEAT-004 — Staff Self-Account Deletion

- [ ] 12. **Create `POST /api/admin/profile/delete-account` route.**  
  This mirrors `POST /api/auth/delete-account` (which works on `User`), but operates on `AdminUser`.  
  Security invariants:  
  • `adminId` from session only — never from body.  
  • Require `password` (bcrypt verify against `passwordHash`).  
  • Require `confirmPhrase === 'Delete my LifeFlow account'` (reuse `DELETE_CONFIRMATION_PHRASE`).  
  • Block if the account is the last active `super_admin`: return 409 `LAST_SUPER_ADMIN`.  
  • Block if `adminId` in body/params differs from session (enumeration protection — no params here, but add an explicit check in case middleware changes).  
  • Rate-limit: use `checkAccountDeletionLimit` from `lib/auth/rate-limit.ts`, keyed by IP and adminId.  
  Deletion steps (in order, inside a try/catch):  
  1. Mark `status: 'revoked'`, `isActive: false`, `sessionVersion + 1` on the AdminUser document.  
  2. Invalidate the admin iron-session by calling `session.destroy()`.  
  3. Write audit log entry `staff_self_deleted`.  
  4. Remove all `PushSubscription` documents for this adminId (using `PushSubscription.deleteMany({ userId: adminId })` — confirm field name in schema first).  
  5. If the AdminUser has an associated regular `User` document (they don't in this codebase — admin and user collections are separate), no cross-collection cleanup is needed.  
  Return 200 `{ ok: true, message: 'Account deleted.' }`.  
  On any failure: re-throw so the caller gets 500; do not leave a partially-deleted state (the status update is the atomic gate — if that fails, nothing else runs).  
  Files: `app/api/admin/profile/delete-account/route.ts` (new)  
  Verify: `npx vitest run tests/staff-accounts.test.ts` — self-delete works, last-admin protection fires, session destroyed.

- [ ] 13. **Add "Delete Account" panel to `AdminProfileClient.tsx`.**  
  Under a new "Danger Zone" section (below change-password):  
  • Warning copy: "This action is permanent and cannot be undone."  
  • "Delete My Account" button opens a modal with:  
    - Explanation paragraph  
    - Current password field  
    - Confirm-phrase field (pre-filled label: type `Delete my LifeFlow account`)  
    - Confirm button (destructive red)  
  • On success: redirect to `/login?deleted=1`.  
  • Block and show error if the account is the last active super_admin (surface the 409 message from API).  
  Files: `components/admin/AdminProfileClient.tsx`  
  Verify: `npx tsc --noEmit` — no type errors.

---

### FEAT-005 — Rate Limiting, Security Hardening & Tests

- [ ] 14. **Add rate-limit entry for staff activation and admin self-delete endpoints.**  
  `lib/auth/rate-limit.ts` already exports `checkAccountDeletionLimit`. Add `checkActivationLimit(ip: string): RateLimitResult` with a 10-per-hour window per IP. Apply it in `POST /api/admin/auth/activate` before any DB work. Apply `checkAccountDeletionLimit` (or a new `checkAdminDeletionLimit`) in `POST /api/admin/profile/delete-account`.  
  Files: `lib/auth/rate-limit.ts`, `app/api/admin/auth/activate/route.ts`, `app/api/admin/profile/delete-account/route.ts`  
  Verify: `npx vitest run tests/staff-accounts.test.ts` — rate-limit test blocks >10 activation attempts from same IP.

- [ ] 15. **Write `tests/staff-accounts.test.ts` covering all required scenarios.**  
  Using the existing vitest + MongoMemoryServer + mock pattern from `tests/rbac-otp-security.test.ts` and `tests/smtp-auth-delivery.test.ts`, cover:  
  1. Successful staff creation + email send → 201, StaffEmailDelivery.status === 'sent', AdminUser.status === 'pending_activation'  
  2. SMTP failure → 503, no AdminUser left in DB  
  3. Duplicate staff creation (same email) → 409  
  4. Activation token expiry → GET returns 400  
  5. Activation token reuse → POST returns 400  
  6. First-login with pending_activation status → 403 `ACCOUNT_PENDING_ACTIVATION`  
  7. Incorrect password on activation → 400  
  8. Admin self-delete + session revoked → 200, adminUser.status === 'revoked', session.isAdminLoggedIn === undefined  
  9. Attempt self-delete with wrong password → 403  
  10. Last super_admin protection on self-delete → 409 `LAST_SUPER_ADMIN`  
  11. Database consistency after deletion: AdminUser document revoked, StaffActivationToken.used === true for all tokens  
  12. Admin resend-activation: `PATCH /api/admin/staff/[id]` with `{ action: 'resend_activation' }` → new StaffEmailDelivery record, previous tokens marked used  
  Files: `tests/staff-accounts.test.ts` (new)  
  Verify: `npx vitest run tests/staff-accounts.test.ts` — all 12 scenarios pass.

---

## Digest

| File | Block / change | Test coverage |
|------|---------------|---------------|
| `models/StaffEmailDelivery.ts` | New model — schema fields: `adminId`, `email`, `notificationType`, `status`, `attemptCount`, `lastAttemptAt`, `nextRetryAt`, `errorCategory`, `errorMessage`, `idempotencyKey` | `tests/staff-accounts.test.ts` items 1, 2, 12 |
| `lib/notifications/smtp.provider.ts` | `maxAttempts = 3`; delay array `[0, 400, 1200]` indexed by `attempt-1`; auth/permanent still short-circuit | `tests/smtp-auth-delivery.test.ts`, `tests/smtp-auth-fix.test.ts` |
| `lib/admin/staff-activation.ts` | `createAndSendStaffActivation` — add `StaffEmailDelivery` upsert before send, update status after, return `deliveryId` | `tests/staff-accounts.test.ts` items 1, 2, 12 |
| `lib/auth/password.ts` | New — `validateStrongPassword(pw: string): string \| null`; re-exported from activate route | `tests/staff-accounts.test.ts` item 7 |
| `app/api/admin/staff/route.ts` | POST: delete `AdminUser` and return 503 when `emailDelivery.ok === false`; GET: join `StaffEmailDelivery` for `emailDelivery` field | `tests/staff-accounts.test.ts` items 1, 2, 3, 5 |
| `app/api/admin/staff/[id]/route.ts` | DELETE: change to permanent remove + audit entry `staff_deleted`; PATCH: existing resend path records into `StaffEmailDelivery` | `tests/staff-accounts.test.ts` items 11, 12 |
| `app/api/admin/staff/[id]/email-delivery/route.ts` | New — GET paginated delivery history for a staff account | `tests/staff-accounts.test.ts` item 6 |
| `app/api/admin/auth/activate/route.ts` | Import `validateStrongPassword` from `lib/auth/password.ts`; apply `checkActivationLimit` before DB work | `tests/rbac-otp-security.test.ts` (existing), `tests/staff-accounts.test.ts` items 4, 5, 7, 14 |
| `app/api/admin/profile/delete-account/route.ts` | New — self-delete for AdminUser: bcrypt verify → last-super-admin guard → revoke + session destroy + audit log + push sub cleanup | `tests/staff-accounts.test.ts` items 8, 9, 10 |
| `lib/auth/rate-limit.ts` | Add `checkActivationLimit(ip, adminId)` and `checkAdminDeletionLimit(ip, adminId)` | `tests/staff-accounts.test.ts` item 14 |
| `components/admin/StaffManagementClient.tsx` | Add `emailDelivery` badge column; replace `window.confirm` with `ConfirmDialog` for revoke; add separate permanent-delete action | TypeScript compile (`npx tsc --noEmit`) |
| `components/admin/StaffActivateClient.tsx` | Add inline password-strength rule checklist (visual only, no API change) | TypeScript compile |
| `components/admin/AdminProfileClient.tsx` | Add "Delete Account" Danger Zone section with modal; calls `POST /api/admin/profile/delete-account` | TypeScript compile |
| `tests/staff-accounts.test.ts` | New test file — 12 scenarios as listed above | `npx vitest run tests/staff-accounts.test.ts` |

**Build command:** `npx tsc --noEmit`  
**Test command:** `npx vitest run`  
**Targeted test command:** `npx vitest run tests/staff-accounts.test.ts tests/rbac-otp-security.test.ts tests/smtp-auth-delivery.test.ts tests/smtp-auth-fix.test.ts`

**Baseline (before this work):** Tests run via `npx vitest run` from the worktree using the shared `node_modules` at `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\node_modules`. The worktree has no `node_modules` of its own. No `tests/staff-accounts.test.ts` file exists yet. `tests/rbac-otp-security.test.ts` and `tests/smtp-auth-delivery.test.ts` cover existing activation token and SMTP behaviour.

---

## Assumptions and Risks

1. **`PushSubscription` schema uses `userId` for admin accounts** — the cleanup in the self-delete route assumes this. If the field name differs, the coder must check `models/PushSubscription.ts` and adjust the `deleteMany` filter.

2. **No background job queue exists** — retry for failed delivery after creation is handled synchronously in `createAndSendStaffActivation`. The `nextRetryAt` field on `StaffEmailDelivery` is recorded for visibility but no worker picks it up. Admin can trigger manual resend via the existing `PATCH { action: 'resend_activation' }`. Adding a background worker is out of scope.

3. **Admin and User collections are strictly separate** — `POST /api/auth/delete-account` operates on `User` only. Staff self-deletion uses a new route under `/api/admin/profile/`. This means staff members who are also regular users (dual accounts) would need to delete each account separately.

4. **Iron-session for admin** uses a separate cookie from the user session. `session.destroy()` in the self-delete route destroys the admin iron-session; any concurrent tabs will get 401 on next request because `requireAdmin()` does a DB check and the account is now `revoked`.

5. **Next.js 16.3.4 (App Router)** — Route handlers use the `Promise<{ params }>` pattern already in place in `app/api/admin/staff/[id]/route.ts`. The new `email-delivery` route must follow the same `params: Promise<{ id: string }>` signature.
