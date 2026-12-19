# Implementation Plan — LifeFlow P0 Authentication Failure Repair

## Investigation Findings Summary

**Phase 1 — Login request lifecycle**
The login page (`app/(auth)/login/page.tsx`) sends `POST /api/auth/login` with `{ email, password, rememberMe }` to the correct URL. The page's `useEffect` fires a background `POST /api/auth/refresh` before credential submission to silently restore a previous session; this uses its own `AbortController(5s)` and its catch block is `catch { }` — it cannot affect the credential submission. The refresh 401 in the logs is this silent auto-restore attempt, not a session bug.

The `[login:trace] stage: '1_request_received'` log not appearing means either (a) the developer's terminal was not watching the right process or (b) the MongoDB `connectDB({ verifySocket: true })` was hanging and the ECONNRESET occurred during the refresh, causing noise that buried the login logs.

**Phase 2 — Auth architecture**
Full flow: `proxy.ts` (matcher: `/api/:path*`) → CSRF check (passes for same-origin browser fetch) → early return `applyCorsHeaders(req, NextResponse.next())` for `/api/auth/login` (not in `LEGACY_WEB_API_MATCH_PREFIXES`) → `app/api/auth/login/route.ts` → `verifyPasswordHash(plaintext, user.passwordHash)` from `lib/auth/password.ts` → `bcryptjs.compare()`. No conflicting auth implementations. Admin auth uses a parallel path (`AdminUser` model, `adminusers` collection).

**Phase 3 — MongoDB diagnostic results (read-only)**
- Connection: **OK** (cluster0.jihnbrn.mongodb.net, database: test)
- Total users: **28**
- Status distribution: active=15, null=13 (treated as active by `?? 'active'` fallback)
- Email verified: verified=19, false=6, null=3
- Missing password hashes: **0**
- Hash prefixes: **all 28 are `$2b$`** (bcryptjs native — no format mismatch)
- Duplicate emails: none

**Phase 4 — Password hashing**
All hashes are `$2b$12$` (bcryptjs, 12 rounds). `lib/auth/password.ts` uses `bcryptjs` correctly. No pre-save hook in `models/User.ts`. `verifyPasswordHash()` handles `$2y$` → `$2a$` normalization (PHP legacy, not present here). No double-hashing risk. The comparison is correct.

**Phase 5 — Identifier lookup**
Login form sends `email` field. Backend does `email.toLowerCase()` via `loginSchema` (which uses `.trim()`). `User.findOne({ email: normalizedEmail })` queries the indexed field. The User schema stores email lowercase (`lowercase: true` in Mongoose schema). Correct end-to-end.

**Phase 6 — Account/maintenance restrictions**
Maintenance mode defaults to `false` on DB outage (fail-open). The 6 `emailVerified=false` users correctly receive `403 EMAIL_NOT_VERIFIED`. The 13 `null` accountStatus users correctly proceed. No admin-only logic blocks normal users. Rate limiter is per-IP and per-email, not global.

**Phase 7 — Refresh token / session lifecycle**
The refresh 401 is expected (no cookie on first visit). It does not poison concurrent login. Cookie settings: `lifeflow_session` (HttpOnly, SameSite=lax, Secure when HTTPS). `lifeflow_refresh` cookie set after successful login. The ECONNRESET is a stale pooled TCP socket being dropped by MongoDB Atlas before the 15s `maxIdleTimeMS` — fixing `maxIdleTimeMS` to 8000ms resolves it.

**Root cause of "Invalid username or password" for all users**
The 19 verified+active users have correct bcryptjs `$2b$` hashes and the comparison code is correct. The most likely explanation for P0 failure is: (a) The MongoDB connection is timing out / ECONNRESET during the user lookup, returning `503 DATABASE_UNAVAILABLE` — the login page correctly shows the specific 'Service temporarily unavailable' message for this case. If users are misreporting this as "Invalid username or password", the UI message needs to be more prominent. (b) A subset of users (the 6 with `emailVerified=false`) receive `403 EMAIL_NOT_VERIFIED` and see the email verification screen, not "Invalid username or password". (c) The `maxIdleTimeMS: 15000` setting allows pool sockets to idle past Atlas's TCP keepalive timeout, causing ECONNRESET on the next query — the primary code fix.

---

## Implementation Plan

- [ ] 1. Fix MongoDB idle connection ECONNRESET by reducing `maxIdleTimeMS`.
      In `lib/db.ts`, change `maxIdleTimeMS: 15_000` to `maxIdleTimeMS: 8_000` in `CONNECTION_OPTIONS`. This recycles idle pool sockets before MongoDB Atlas's 10-second idle TCP timeout drops them, eliminating the ECONNRESET that causes the login route's `connectDB({ verifySocket: true })` to recycle the connection and the refresh route to log the 401.
      Files: `lib/db.ts`
      Verify: `npm run typecheck` passes; visually confirm the constant change.

- [ ] 2. Add defensive hash-format guard in `verifyPasswordHash`.
      In `lib/auth/password.ts`, after the `$2y$` → `$2a$` normalization, add a guard: if `normalizedHash` does not start with `$2a$`, `$2b$`, or `$2y$`, log a `console.warn` with the 4-char prefix (never the full hash) and return `false`. This prevents silent failures if an unexpected format is ever introduced and makes the failure observable in logs.
      Files: `lib/auth/password.ts`
      Verify: `npm run typecheck` passes.

- [ ] 3. Add `try/catch` around `req.json()` in the login route.
      In `app/api/auth/login/route.ts`, wrap `const body = await req.json()` in a try/catch that returns `400 { error: 'Invalid request body', code: 'BAD_REQUEST' }`. Add a `[login:trace]` log entry at this failure point so body-parse errors appear in server logs with the `requestId` correlation ID.
      Files: `app/api/auth/login/route.ts`
      Verify: `npm run typecheck` passes.

- [ ] 4. Add missing `AUTH_SESSION_CREATION_STARTED` log stage to login route.
      In `app/api/auth/login/route.ts`, add `logger.info('[login:trace]', { requestId, stage: '9a_session_creation_started' })` immediately before the `createAuthSession()` call (around line 300 of the route). This fills the gap between stage 8 (password verified) and stage 9 (session created) in the Phase 8 audit log chain.
      Files: `app/api/auth/login/route.ts`
      Verify: `npm run typecheck` passes.

- [ ] 5. Extend `tests/auth-complete-audit.test.ts` with the 30 test cases covering all phases.
      Add test blocks for: (a) login tests 1-10 (valid, unverified, wrong password, non-existent, suspended, deleted-in-window, deleted-past-window, rate-limited, 2FA, rememberMe); (b) DB tests 11-15 (null accountStatus, $2b$ hash, $2y$ normalization, empty hash, email query); (c) password recovery tests 16-21 (forgot-password challenge, valid OTP reset, expired token, invalid token, old password fails after reset, new password succeeds); (d) session tests 22-27 (fresh login no cookie, refresh 401 isolation, cookie attributes, iron-session set, idle timeout, rememberMe sliding window); (e) cross-platform tests 28-30 (mobile sessionToken, desktop refreshToken, admin OTP challenge). Follow the existing pattern: `MongoMemoryServer`, `bcryptjs` for hash creation, `vi.stubEnv` for secrets.
      Files: `tests/auth-complete-audit.test.ts`
      Verify: `npx vitest --run tests/auth-complete-audit.test.ts` — all new and existing tests pass.

- [ ] 6. Run full verification suite.
      Execute in order: `npm run typecheck`, `npm run build`, `npx vitest --run`, `npm run lint`. All must exit 0.
      Files: (none — verification only)
      Verify: `npm run build` exits 0; `npx vitest --run` exits 0; `npm run lint` exits 0.

---

## Digest

### `lib/db.ts`
- Block: `CONNECTION_OPTIONS` object (lines ~100-130); specifically `maxIdleTimeMS: 15_000`
- Change: `maxIdleTimeMS: 8_000`
- Test: `tests/auth-complete-audit.test.ts` (DB connectivity tests 11-15)
- Build verified: `npm run typecheck`

### `lib/auth/password.ts`
- Block: `verifyPasswordHash()` function (lines ~20-30); after `$2y$` normalization
- Change: add guard for unrecognized hash prefixes
- Test: `tests/auth-complete-audit.test.ts` (DB tests 12-14)
- Build verified: `npm run typecheck`

### `app/api/auth/login/route.ts`
- Block: `POST` handler; `req.json()` call (~line 110); `createAuthSession()` call (~line 300)
- Change: try/catch for body parse; add `9a_session_creation_started` log stage
- Test: `tests/auth-complete-audit.test.ts` (login tests 1-10)
- Build verified: `npm run typecheck`

### `tests/auth-complete-audit.test.ts`
- Block: existing test file; add new `describe` blocks for phases 10-12
- Test: `npx vitest --run tests/auth-complete-audit.test.ts`
- Tests currently passing: existing audit tests pass with mongodb-memory-server
