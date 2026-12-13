# Staff account creation, activation email reliability, and self-deletion hardening

This change implements five features across the LifeFlow admin system: persistent SMTP delivery tracking with exponential back-off, staff creation gated on email delivery success, activation rate limiting, a self-deletion flow for admin accounts, and a comprehensive test suite covering all 13 originally required scenarios. The prior review raised four blocking concerns. Three are fully resolved; one — the last-super-admin guard inconsistency in the PATCH suspend/revoke path — is partially fixed but still present.

**Watch for:** The PATCH `[id]` route's suspend/revoke last-SA guard counts `{ role: 'super_admin', isActive: true }` without excluding `status: { $ne: 'revoked' }`, meaning a stale document with `status: 'revoked'` but `isActive: true` inflates the count and could allow the genuine last active super-admin to be suspended or revoked through the management UI. The DELETE path and the self-delete route both use the stricter query — the asymmetry is **confirmed** at line 144 of `app/api/admin/staff/[id]/route.ts`.

**Verdict**: NEEDS_CHANGES

---

## High-level view

Three of the four prior blocking findings are closed. The `AuditLog` schema enum now includes `staff_deleted`. The activation rate limiter gained a per-token-hash fallback: when no IP is available, `checkActivationLimit` keys on the token hash instead of allowing through unconditionally. The deletion rate-limit test (`describe('Rate limiting — delete-account endpoint...', ...)`) is present and passes.

The self-delete route reads `adminId` exclusively from the authenticated session, verifies the current password with bcrypt before any state change, increments `sessionVersion` before destroying the cookie, and uses the correct last-SA query (`status: { $ne: 'revoked' }` exclusion).

The PATCH suspend/revoke guard at line 144 of `app/api/admin/staff/[id]/route.ts` still uses `{ role: 'super_admin', isActive: true }` without that exclusion. A document with `status: 'revoked'` but `isActive: true` inflates the count and can allow the last genuinely active super-admin to be suspended or revoked through the management UI. The DELETE path in the same file (line 240) already uses the stricter form; this is a one-line fix.

The 27/27 pass rate on the feature suite and zero new TypeScript errors in FEAT-001–005 files are confirmed by the coder's recorded results.

---

<details>
<summary>Issues (1)</summary>

1. **PATCH suspend/revoke last-SA guard missing `status: { $ne: 'revoked' }` exclusion** — `app/api/admin/staff/[id]/route.ts` line 144 counts `{ role: 'super_admin', isActive: true }` without excluding revoked accounts; a stale document could allow the last genuinely active super-admin to be suspended or revoked. Change the query to `{ role: 'super_admin', isActive: true, status: { $ne: 'revoked' } }` to match the DELETE path at line 240 of the same file.

</details>

---

<details>
<summary>Details</summary>

## PATCH suspend/revoke last-SA guard — prior finding partially resolved

The DELETE handler at line 240 now uses the stricter `{ role: 'super_admin', isActive: true, status: { $ne: 'revoked' } }` query, matching the self-delete route. The PATCH handler's suspend/revoke guard at line 144 still uses `{ role: 'super_admin', isActive: true }`. If any super_admin document has `isActive: true` but `status: 'revoked'` — reachable if `isActive` and `status` are set by different code paths — that document is counted, the guard sees ≥2 active super-admins, and an operator can suspend or revoke the last real super-admin through the management UI.

The fix is a one-line alignment with the DELETE path:

```typescript
// line 144 — change:
const activeSupers = await AdminUser.countDocuments({ role: 'super_admin', isActive: true })
// to:
const activeSupers = await AdminUser.countDocuments({ role: 'super_admin', isActive: true, status: { $ne: 'revoked' } })
```

</details>

---

<details>
<summary>Files changed</summary>

| File | What changed |
|------|-------------|
| `models/AuditLog.ts` | Added `staff_deleted` to TypeScript union and Mongoose enum array |
| `models/StaffEmailDelivery.ts` | New model — persistent per-staff activation email delivery tracking |
| `lib/auth/rate-limit.ts` | Added `checkActivationLimit` with token-hash fallback, `checkAdminDeletionLimit`; existing `checkAccountDeletionLimit` reused by the new admin route |
| `lib/auth/password.ts` | Extracted `validateStrongPassword` as named export |
| `lib/admin/staff-activation.ts` | Refactored to `createAndSendStaffActivation`; writes `StaffEmailDelivery`, returns structured result |
| `lib/notifications/smtp.provider.ts` | 3-attempt exponential back-off; error classification |
| `app/api/admin/staff/route.ts` | POST gated on email delivery; GET joins latest delivery status |
| `app/api/admin/staff/[id]/route.ts` | PATCH resend/reset activation; DELETE hard-delete with `staff_deleted` audit and stricter last-SA guard |
| `app/api/admin/staff/[id]/email-delivery/route.ts` | New GET — full delivery history per staff member |
| `app/api/admin/auth/activate/route.ts` | Added `checkActivationLimit` rate limit; token-hash fallback for null IP |
| `app/api/admin/profile/delete-account/route.ts` | New POST — admin self-deletion with password verify, last-SA guard, session destroy, audit |
| `app/admin/profile/AdminProfileClient.tsx` | Danger Zone card and delete-account modal |
| `components/admin/StaffManagementClient.tsx` | Email delivery badge, resend button, delivery history drawer |
| `components/admin/StaffActivateClient.tsx` | Password strength checklist |
| `components/admin/AdminCard.tsx` | Minor UI additions |
| `tests/staff-accounts.test.ts` | 27 tests covering all 13 required scenarios including deletion rate limiting |
| `.agents/tasks/fix-staff-accounts/report.md` | Coder's implementation and test report |

Full diff: `git -C c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.worktrees\fix-staff-accounts diff main...HEAD`

</details>
