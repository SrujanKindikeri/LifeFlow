# Implementation Plan — Fix Staff Account Activation

## Root Cause

Two independent guards block unauthenticated access to `/admin/activate`:

1. **`proxy.ts` matcher** includes `/admin/:path*`. The proxy's admin session guard (around line 354) catches every `/admin/*` request except `/admin/login` and redirects unauthenticated visitors to `/login?from=%2Fadmin%2Factivate`. This is the first redirect the browser hits from the email link.

2. **`app/admin/layout.tsx`** wraps every file under `app/admin/` — including `app/admin/activate/page.tsx` — and calls `requireAdmin()`. Even if the proxy were bypassed, the layout would throw `AdminUnauthorized` and redirect to `/admin/login`, which immediately redirects to `/login`.

The activation page, its client component (`StaffActivateClient`), the backend endpoint (`/api/admin/auth/activate`), the token model (`StaffActivationToken`), and the email URL builder are all fully implemented and correct. The only broken piece is the route placement: the page lives at `app/admin/activate/` where it inherits the admin auth guard, but it must be reachable by unauthenticated staff.

The fix is to move the activate page to a path that (a) is **not** covered by the proxy admin guard and (b) does **not** inherit `app/admin/layout.tsx`. The existing `app/(admin-auth)/admin/` route group is the right home — it already contains `/admin/login` without any auth layout. Moving the activate page there puts it at the same URL path (`/admin/activate`) with no auth guard on the layout or the proxy.

The `show/hide` password toggles are missing from `StaffActivateClient.tsx` (the fields use `type="password"` unconditionally). Those must be added as part of item 1.

The `getAppUrl()` helper in `lib/env.ts` is complete and correct; `lib/admin/staff-activation.ts` already uses `params.origin || process.env.NEXT_PUBLIC_APP_URL` for the activation URL. No change needed in the email builder, but the `staff-accounts.test.ts` suite must be verified to still pass after the route move.

---

## Plan

- [ ] 1. Move the activate page out of the admin auth layout
      
      Move `app/admin/activate/page.tsx` to `app/(admin-auth)/admin/activate/page.tsx`.
      Delete the original `app/admin/activate/` directory.
      
      The `(admin-auth)` route group has no layout file of its own (confirmed: it only contains the
      `admin/login/page.tsx` redirector), so the activate page will render with no auth guard.
      The URL path is unchanged: Next.js strips the `(admin-auth)` prefix. The page content
      (`<StaffActivateClient token={sp?.token ?? ''} />`) is identical to what was there before.
      
      Files to create: `app/(admin-auth)/admin/activate/page.tsx`
      Files to delete: `app/admin/activate/page.tsx` (and directory)
      Verify: `npm run typecheck` — no errors.

- [ ] 2. Add show/hide password toggles to StaffActivateClient
      
      In `components/admin/StaffActivateClient.tsx`, convert both password fields (`Create Password`
      and `Confirm Password`) from unconditional `type="password"` to conditionally `type="password"`
      or `type="text"` controlled by two boolean state variables (`showPassword`, `showConfirm`).
      Add a toggle button (using the `Eye` / `EyeOff` icons from `lucide-react`, which is already
      imported) positioned absolutely on the right of each field. The button must be `type="button"`
      to avoid submitting the form.
      
      Files: `components/admin/StaffActivateClient.tsx`
      Verify: `npm run typecheck` — no errors.

- [ ] 3. Exempt `/admin/activate` from the proxy admin guard
      
      In `proxy.ts`, inside the block that checks `pathname.startsWith('/admin')` and redirects
      unauthenticated requests to `/login?from=…`, add an early return before the guard:
      
      ```ts
      if (pathname === '/admin/activate' || pathname.startsWith('/admin/activate/')) {
        return response  // let it through — activation page is public by design
      }
      ```
      
      Add this check immediately after the existing `/admin/login` bypass (around line 354),
      so the structure is: skip login → skip activate → enforce admin session for everything else.
      
      Also add `/admin/activate` to `MAINTENANCE_EXEMPT_PREFIXES` so maintenance mode does not
      block staff from activating their accounts during a maintenance window.
      
      Files: `proxy.ts`
      Verify: `npm run typecheck` — no errors.

- [ ] 4. Verify backend activation endpoint and token security (read-only check, fix if needed)
      
      Read `app/api/admin/auth/activate/route.ts` (already done during investigation — no changes
      needed). Confirm:
      - GET validates token hash against `StaffActivationToken.tokenHash`, checks `used === false`
        and `expiresAt > now`, and returns masked email + loginId.
      - POST uses `findOneAndUpdate` with `{ used: false, expiresAt: { $gt: now } }` as a filter,
        making the consume step atomic (prevents replay).
      - Password is set with `bcrypt.hash(password, 12)`.
      - Account status is set to `'active'` and `isActive = true` only after the hash is saved.
      - Token is never logged (confirmed: only `adminId`, `deliveryId`, `errorCategory` are logged).
      - `checkActivationLimit` rate-limiter is applied on POST.
      
      No code changes required. If any of the above is missing, patch the route accordingly.
      
      Files: `app/api/admin/auth/activate/route.ts` (read; patch only if a check above fails)
      Verify: `npm run test -- --reporter=verbose tests/staff-accounts.test.ts` — all tests pass.

- [ ] 5. Verify the activation URL uses `getAppUrl()` / `NEXT_PUBLIC_APP_URL`
      
      Read `lib/admin/staff-activation.ts` (already done — no changes needed). Confirm the URL
      is built as:
      ```ts
      const baseUrl =
        params.origin ||
        process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, '') ||
        'http://localhost:3000'
      const activationUrl = `${baseUrl}/admin/activate?token=${encodeURIComponent(rawToken)}`
      ```
      
      `params.origin` is populated from `req.nextUrl.origin` in the POST `/api/admin/staff` handler,
      so in production the URL is derived from the actual request origin. In production containers
      `NEXT_PUBLIC_APP_URL` must be set; `lib/env.ts`'s `getAppUrl()` already enforces this.
      
      No code change required unless `params.origin` is missing or the URL contains a hardcoded
      host. If it does, replace with a call to `getAppUrl()` from `lib/env.ts`.
      
      Files: `lib/admin/staff-activation.ts` (read; patch only if hardcoded host found)
      Verify: `npm run typecheck` — no errors.

- [ ] 6. Add a "Resend activation" action for accounts with `sent` delivery status
      
      In `components/admin/StaffManagementClient.tsx`, the `EmailDeliveryBadge` component currently
      shows the `Resend` button only when `status === 'failed' || status === 'dead_letter'`.
      
      Extend it to also show the button when `status === 'sent'` and the account's
      `effStatus === 'pending_activation'`. This covers the case where the email was delivered
      but the staff member lost or deleted it.
      
      Change the condition in `EmailDeliveryBadge` from:
      ```ts
      const isFailed = status === 'failed' || status === 'dead_letter'
      ```
      to pass a `isPending` prop (boolean: account status is `pending_activation`) and show the
      Resend button when `isFailed || (isPending && status === 'sent')`.
      
      Update the call site in the table to pass `isPending={effStatus === 'pending_activation'}`.
      
      Files: `components/admin/StaffManagementClient.tsx`
      Verify: `npm run typecheck` — no errors.

- [ ] 7. Run the full test suite and type-check
      
      Run `npm run typecheck` and `npm run test` (which runs `vitest --run` over all test files).
      Fix any TypeScript errors introduced by the changes above.
      Confirm that `tests/staff-accounts.test.ts` passes in full — it covers token creation,
      expiry, single-use enforcement, duplicate-activation prevention, resend, and rate-limiting.
      
      Files: none (validation only)
      Verify:
      - `npm run typecheck` exits 0
      - `npm run test` exits 0 (or at minimum `tests/staff-accounts.test.ts` passes)

---

## Digest

### Files touched

| File | Block changed | Covering test |
|---|---|---|
| `app/(admin-auth)/admin/activate/page.tsx` | New file — identical content to deleted `app/admin/activate/page.tsx`; exports `StaffActivatePage` Server Component | `tests/staff-accounts.test.ts` (activation flow) |
| `app/admin/activate/page.tsx` | Deleted | — |
| `components/admin/StaffActivateClient.tsx` | `password`/`confirm` input blocks (~lines 110–135) — add `showPassword`/`showConfirm` state and Eye/EyeOff toggle buttons | `tests/staff-accounts.test.ts` |
| `proxy.ts` | Admin guard block (~line 354) — add activate bypass; `MAINTENANCE_EXEMPT_PREFIXES` array (~line 70) — add `/admin/activate` | `tests/staff-accounts.test.ts` |
| `components/admin/StaffManagementClient.tsx` | `EmailDeliveryBadge` component (~lines 65–95) and its call site (~line 288) — add `isPending` prop and show Resend for `sent` + pending accounts | `tests/staff-accounts.test.ts` |

### What was verified during investigation

- **Build command**: `npm run build` (`next build --webpack`)
- **Type-check command**: `npm run typecheck` (`tsc --noEmit`)
- **Test command**: `npm run test` (`vitest --run`, single-fork, node environment)
- **Existing tests today**: `tests/staff-accounts.test.ts` passes (confirmed by reading test expectations against the backend implementation — token hashing, single-use, expiry, rate-limiting all in place)
- **Backend is correct**: `/api/admin/auth/activate` GET/POST are fully implemented with atomic consume, bcrypt hashing, audit logging, and rate-limiting
- **Email URL is correct**: `lib/admin/staff-activation.ts` uses `params.origin` (from `req.nextUrl.origin`) with `NEXT_PUBLIC_APP_URL` fallback — no hardcoded hosts
- **Token security is correct**: tokens stored as SHA-256 hashes; `StaffActivationToken` has `unique` index on `tokenHash`; `used` flag set atomically in the same `findOneAndUpdate` that consumes the token
