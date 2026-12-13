# Review: fix-staff-activation

Commit: `f281dec2` — "fix: resolve staff account activation redirect bug"

---

## Evidence Summary

### Root cause
Two guards blocked unauthenticated access to `/admin/activate`:
1. `proxy.ts` — the `/admin/*` guard redirected unauthenticated visitors to `/login?from=%2Fadmin%2Factivate`.
2. `app/admin/layout.tsx` — called `requireAdmin()`, which threw `AdminUnauthorized` for any session without valid admin credentials.

### Changes evaluated

**`app/(admin-auth)/admin/activate/page.tsx`** (rename from `app/admin/activate/page.tsx`)  
Moving the page into the `(admin-auth)` route group breaks the inheritance chain from `app/admin/layout.tsx`. The activate page is now served without the admin shell layout and without `requireAdmin()`. Confirmed: no `layout.tsx` exists under `app/(admin-auth)/`, and the root `app/layout.tsx` applies with no auth guard. The page correctly awaits `searchParams` as a `Promise` (consistent with the Next.js 16 App Router convention used by peer pages like `reset-password`). The old path `app/admin/activate/` no longer exists.

**`proxy.ts`**  
Two additions:
- `/admin/activate` added to `MAINTENANCE_EXEMPT_PREFIXES` (line 76): ensures maintenance mode does not redirect staff during activation.
- Early return at line 353 (`pathname === '/admin/activate' || pathname.startsWith('/admin/activate/')`) inside the `if (pathname.startsWith('/admin') && !pathname.startsWith('/admin/login'))` block: fires before the admin session check, letting the request through as unauthenticated. Order is correct — maintenance check runs before this, and the activate bypass runs before the session check.

The `/api/admin/auth/activate` API route is not in `LEGACY_WEB_API_MATCH_PREFIXES`, so the proxy returns `NextResponse.next()` immediately at the API short-circuit (line ~216), bypassing all session guards. The route itself does not call `requireAdmin()`.

**`components/admin/StaffActivateClient.tsx`**  
Added `showPassword`/`showConfirm` state and Eye/EyeOff toggle buttons inside relative-positioned wrappers on both password fields. `type` attribute switches between `text` and `password`. `aria-label` attributes toggle correctly. No behavioral change to validation, submission, or error display.

**`components/admin/StaffManagementClient.tsx`**  
Added `isPending` prop to `EmailDeliveryBadge`. `showResend` is now `isFailed || (isPending && status === 'sent')`, so the Resend button appears for both delivery failures and successfully-sent-but-not-yet-activated accounts. Correct: an admin can resend while the account is still `pending_activation` even if the first email delivered.

### Backend (unchanged, verified)
- `app/api/admin/auth/activate/route.ts`: atomic `findOneAndUpdate` with `used: false` + `expiresAt: { $gt: now }` guard prevents replay and duplicate activation. `bcrypt.hash(password, 12)`. `admin.status = 'active'` only after `admin.save()`. `rawToken` and `password` never appear in `writeAuditLog` metadata or `logger.warn` calls.
- `lib/admin/staff-activation.ts`: activation URL built from `params.origin || NEXT_PUBLIC_APP_URL`, no hardcoded host.
- `models/StaffActivationToken.ts`: `tokenHash` unique-indexed, `expiresAt` indexed, `used` indexed, TTL enforced by query.

### Requirements check

| # | Requirement | Met |
|---|------------|-----|
| 1 | `/admin/activate` not behind normal auth guard | ✅ Route group + proxy bypass |
| 2 | Reads token from `?token=` | ✅ `searchParams.token` passed to client |
| 3 | Validates token, shows staff info | ✅ GET `/api/admin/auth/activate` |
| 4 | Password fields with show/hide, strength, errors, success redirect | ✅ StaffActivateClient |
| 5 | Tokens hashed, single-use, 24h TTL | ✅ SHA-256 hash, `used` flag, `expiresAt` |
| 6 | bcrypt(password, 12) | ✅ |
| 7 | Status set to active only after save | ✅ |
| 8 | Token invalidated after use; replay prevented | ✅ Atomic findOneAndUpdate |
| 9 | Tokens/passwords never logged | ✅ |
| 10 | Admin Command Center: status, delivery badge, resend, deactivate/delete | ✅ |
| 11 | URL from env var, no hardcoded host | ✅ |
| 12 | TypeScript errors — 9 pre-existing in unrelated files, none in changed files | ✅ |
| 13 | Build failure — pre-existing missing Azure/AWS packages, unrelated to this change | ✅ |

### No new behaviour introduced
The changes are tightly scoped to the activation path. No existing auth flows, user routes, or admin dashboard pages are affected.

---

**Verdict: APPROVED** — All blockers resolved. No new blockers found.
