# Cross-Platform Parity — Implementation Plan

## Open Questions: Answers

### 1. State of `mobile/`

**Substantially built — approaching feature-complete.** `mobile/` is a bare React Native 0.88.1 project (not Expo) with the full application implemented:

- **Auth screens** (5): login, signup, verify-email, forgot-password, 2FA
- **Tab screens** (5): Dashboard (index), Money, Notes, Activity, Profile — each with full offline-first SQLite + cloud-sync logic via `src/db/sqlite.ts` and `src/sync/syncEngine.ts`
- **Stack screens** (7): Notifications, Calendar, Habits, Academic, Vault, AI Assistant, Command Center (admin)
- **Infrastructure**: `src/api/client.ts` (fetch wrapper with retry/failover), `src/api/domain.ts` (domain API modules), `src/config/env.ts` + `connectionManager.ts` (URL resolution + health probing), `src/theme/tokens.ts` (ThemePalette with LIGHT/DARK), `src/security/secureStorage.ts` (session tokens), `src/notifications/push.ts` (Android push), `src/sync/syncEngine.ts` (sync worker), `src/providers/AppProviders.tsx` (global context)
- **Components**: `src/components/ui.tsx` (Screen, GlassCard, Button, InputField, SegmentedControl, Badge, SyncBanner, EmptyState), `FloatingAssistant.tsx`, `AiMarkdownMessage.tsx`
- **Missing from web parity**: Tasks screen (no native tab), Habits partially implemented (screen exists but limited), Document Vault (screen shell exists), no Expenses analytics charts, no money tracking on the tab bar; the theme palette in `tokens.ts` uses close but not identical color values to the web's CSS variables

### 2. Desktop build tooling

**electron-builder** (v26.18.0, in root `package.json` devDependencies). Electron v45.6.0. Entry point: `desktop/dist/main.js` (compiled from `desktop/src/main.ts` by `tsc` per `desktop/tsconfig.json`). Build scripts in root `package.json`:
- `npm run desktop:prepare` → `scripts/prepare-desktop.mjs` (injects `build-config.json`)
- `npm run desktop:build` → `scripts/desktop-build.mjs dir` (unsigned directory build)
- `npm run desktop:dist` → `scripts/desktop-build.mjs dist` (NSIS installer)
- `npm run desktop:release` → signed release

### 3. Design token sharing

**Not shared — parallel but aligned.** The web uses CSS custom properties in `app/globals.css` (`--accent: #2563EB`, `--bg-base: #F4F5FA`, etc.) and Tailwind v4. Mobile uses TypeScript objects in `mobile/src/theme/tokens.ts` (`LIGHT_PALETTE.accent: '#2563EB'`, `LIGHT_PALETTE.background: '#F4F5FA'`). The numeric values match the web closely for core accents and backgrounds, but they are defined independently. No shared package. The plan creates `lib/config/designTokens.ts` as a cross-platform source of truth that both the web CSS and mobile `tokens.ts` reference.

### 4. Web app responsive breakpoints

**Partially responsive — user app is done; admin is not.** The user-facing app (`app/app/`) already has a full mobile-first layout: `Sidebar` is `hidden lg:flex`, `AppHeader` is `lg:hidden`, `BottomNav` is `lg:hidden`. The admin section (`app/admin/`) has `AdminSidebar` with `hidden lg:flex` and `AdminHeader` with a hamburger that opens the sidebar as a drawer overlay. However, no admin client pages (`AuditLogsClient`, `LiveUsersClient`, `SessionsClient`, `CommandCenterClient`, etc.) have responsive table or chart handling — they render fixed-width tables and recharts without `ResponsiveContainer` wrappers or mobile card fallbacks.

### 5. Hardcoded API URLs — every occurrence

| File | Value | Context |
|------|-------|---------|
| `mobile/src/config/env.ts:1` | `http://20.124.80.67` | `DEFAULT_PRODUCTION_API_URL` constant |
| `mobile/src/config/env.ts:72` | comment mentioning same | JSDoc |
| `mobile/app/(tabs)/profile.tsx:633` | `http://20.124.80.67` | UI placeholder/display string |
| `mobile/app/(tabs)/profile.tsx:757` | `http://20.124.80.67` | Input placeholder |
| `mobile/src/config/connectionManager.ts` | `DEFAULT_PRODUCTION_API_URL` | Imported from env.ts |
| `desktop/src/config.ts` (comment) | `http://20.124.80.67` | JSDoc comment in `resolveDesktopBackendCandidates` |
| Root `lib/desktop/desktopRelease.ts` | (uses `resolveDesktopConfig`) | Indirect — no raw hardcode |

The old cloud IP is `http://20.124.80.67`. The new cloud IP is `http://172.198.128.166`. The centralized config goes in `lib/config/api.ts` (new file) and `mobile/src/config/env.ts` is updated to import from it.

### 6. Admin pages and components

**App-router pages** (`app/admin/`):
`academic-verification`, `activate`, `admin-management`, `analytics/{academic,expenses,personal}`, `announcements`, `audit-logs`, `command-center`, `dashboard`, `error-monitoring`, `expenses`, `habits`, `health`, `intelligence`, `ip-history`, `live-users`, `notes`, `notifications`, `placement`, `profile`, `projects`, `roles`, `security`, `security-audit`, `sessions`, `settings`, `subscriptions`, `support`, `sync`, `tasks`, `user-profiles`, `users`, `(admin-auth)/login`

**Admin components** (`components/admin/`):
`AdminCard.tsx`, `AdminHeader.tsx`, `AdminSidebar.tsx`, `AcademicVerificationClient.tsx`, `AcademicVerificationPanel.tsx`, `AdminManagementClient.tsx`, `AnalyticsClient.tsx`, `AnnouncementsClient.tsx`, `AuditLogsClient.tsx` (in `app/admin/audit-logs/`), `CategoryAnalyticsClient.tsx`, `CommandCenterClient.tsx`, `ErrorMonitoringClient.tsx`, `FeaturePage.tsx`, `FeatureUsageCharts.tsx`, `IntelligenceOverviewClient.tsx`, `IPHistoryClient.tsx`, `LiveUsersClient.tsx`, `NotificationMonitoringPanel.tsx`, `PlacementAdminClient.tsx`, `RolesPermissionsClient.tsx`, `SecurityAuditClient.tsx`, `SessionsClient.tsx`, `StaffActivateClient.tsx`, `StaffManagementClient.tsx`, `SupportMetricsPanel.tsx`, `SystemIssuesPanel.tsx`, `UserProfileClient.tsx`, `UserProfilesListClient.tsx`

UI primitives used by all admin pages: `components/ui/Modal.tsx`, `GlassButton.tsx`, `GlassCard.tsx`, `GlassInput.tsx`

### 7. Web navigation structure

- **User app** (`/app/*`): Fixed sidebar (`components/layout/Sidebar.tsx`, `hidden lg:flex`) + mobile top header (`AppHeader.tsx`, `lg:hidden`) + mobile bottom nav (`BottomNav.tsx`, `lg:hidden` with 4 primary tabs + "More" popover for the rest). Session auth via iron-session cookie.
- **Admin section** (`/admin/*`): `app/admin/layout.tsx` renders `AdminSidebar` (fixed left, `hidden lg:flex`) + `AdminHeader` (sticky top, with hamburger drawer for mobile). Auth via `requireAdmin()` server action.
- **Auth pages** (`/login`, `/signup`, etc.): standalone pages, no layout chrome.

---

## Implementation Phases

### Phase 1 — Centralized API Configuration (Task 2 + Task 4 prerequisite)

**Goal:** Create `lib/config/api.ts`, update the two old-URL constants, verify desktop cloud mode works.

**Files to create/modify:**
- `lib/config/api.ts` *(new)* — exports `CLOUD_API_URL`, `LOCAL_API_URL`, `resolveApiUrl()`
- `mobile/src/config/env.ts` — replace `DEFAULT_PRODUCTION_API_URL` import with the new constant; update placeholder strings
- `mobile/app/(tabs)/profile.tsx` — update two hardcoded display strings (`http://20.124.80.67` → `http://172.198.128.166`)
- `desktop/src/config.ts` — update JSDoc comment referencing old IP; add `CLOUD_API_URL` to candidate list

**What `lib/config/api.ts` exports:**
```ts
export const CLOUD_API_URL = 'http://172.198.128.166'
export const LOCAL_API_URL = 'http://127.0.0.1:43921'

export function resolveApiUrl(options?: {
  platform: 'android' | 'desktop' | 'web'
  mode?: 'local' | 'cloud' | 'auto'
  envOverride?: string | null
}): string
```
- Android: always returns `CLOUD_API_URL` unless `envOverride` is set
- Desktop: `mode === 'local'` → `LOCAL_API_URL`, `mode === 'cloud'` → `CLOUD_API_URL`, `auto` → reads `LIFEFLOW_REMOTE_URL` env var, falls back to `LOCAL_API_URL`
- Web: not used directly (web reads `NEXT_PUBLIC_APP_URL`)
- HTTPS-ready: when env `LIFEFLOW_USE_HTTPS=true`, replaces `http://` with `https://` in both constants

**Verify:** `npm run typecheck` passes; `npm run test -- --run` passes the existing `desktop-config.test.ts` and `mobile-api.test.ts` suites.

---

### Phase 2 — Android APK: Match Web UI/UX (Task 3)

**Goal:** Update mobile theme tokens to exactly match web CSS variables; add missing screens (Tasks, Expenses analytics); ensure all tabs and stack screens are implemented; verify navigation covers all 8 required sections.

#### 2a — Theme parity
**Files to modify:**
- `mobile/src/theme/tokens.ts` — align `LIGHT_PALETTE` and `DARK_PALETTE` values to match web CSS variables exactly (accent `#2563EB`, danger `#DC2626`, success `#059669`, background `#F4F5FA`, surface `#FFFFFF`, etc.)

**No new file needed** — the web CSS variables and mobile tokens already closely match; this is a precision alignment pass.

#### 2b — Missing navigation sections
The web has: Notes, Tasks, Habits, Expenses, Analytics, Money Tracking, Document Vault, LifeFlow AI. Mobile currently has tabs for: Home, Money, Notes, Activity, Profile — plus stack screens for Habits, Academic, Vault, Assistant, Notifications, Calendar, Command Center.

**Missing from mobile:**
- **Tasks screen** — no tab or stack screen exists (web: `/app/tasks` via `components/tasks/TasksClient.tsx`)
- **Expenses** — covered by Money tab (acceptable, matches web where expenses is under money)
- **Analytics** — no dedicated screen (web: `/app/analytics`)

**Files to create/modify:**
- `mobile/app/tasks.tsx` *(new)* — Tasks stack screen mirroring the native pattern from `notes.tsx`; uses existing `taskApi` from `src/api/domain.ts`; FlatList with task cards, add modal, complete/delete swipe
- `mobile/app/analytics.tsx` *(new)* — Analytics stack screen showing spending breakdown by category and month using aggregated data from the money API; no chart library needed (use bar segments with View/width% as in Dashboard budgets)
- `mobile/src/App.tsx` — add `Tasks` and `Analytics` to `RootStackParamList` and register screens; update `MainTabsNavigator` to include Tasks in the tab bar (replacing or alongside Activity)
- `mobile/src/navigation/routeMapper.ts` — add `Tasks` and `Analytics` to `RootStackParamList`
- `mobile/app/(tabs)/index.tsx` — add quick-action buttons for Tasks and Analytics in the second action row (already has Calendar, Habits, Academic, AI, Vault — add Tasks alongside)

#### 2c — FlatList for long lists
**Files to modify:**
- `mobile/app/(tabs)/notes.tsx` — replace `ScrollView` + `map` with `FlatList` for the notes list section
- `mobile/app/(tabs)/money.tsx` — replace ScrollView-based transaction list with `FlatList`
- `mobile/app/habits.tsx` — verify FlatList is used or add it
- `mobile/app/command-center.tsx` — verify user/session lists use FlatList

**Verify:** `cd mobile && npm run typecheck` passes; `npm run test` passes; `npm run build:android:debug` succeeds (requires Android SDK — log the gradle command output).

---

### Phase 3 — Admin Command Center Full Responsiveness (Task 1)

**Goal:** Make every admin page responsive at 320–767px (mobile), 768–1024px (tablet), 1280px+ (desktop). The sidebar drawer is already wired in `AdminHeader.tsx`. The gap is in the client-side data pages.

#### 3a — AdminCard responsive table primitive
`components/admin/AdminCard.tsx` exports `AdminCard`, `SectionHeader`, `StatCard`, `ErrorState`, `LoadingSpinner`, `StatusBadge`, `Pagination`, `EmptyState`. Add two new exports:

**Files to modify:**
- `components/admin/AdminCard.tsx` — add `ResponsiveTable` component: on `md+` renders a standard `<table>`; on `< md` renders each row as a card (`<div>` with key-value pairs). Use Tailwind `hidden md:table` / `md:hidden` pattern. Touch targets: all action buttons `min-h-[44px] min-w-[44px]`.

#### 3b — Responsive chart wrapper
All recharts usage in admin components lacks `ResponsiveContainer`. The affected components are: `FeatureUsageCharts.tsx`, `AnalyticsClient.tsx` (in `components/admin/`), `CategoryAnalyticsClient.tsx`, any page-level recharts usage.

**Files to modify:**
- `components/admin/FeatureUsageCharts.tsx` — wrap each `<BarChart>`/`<LineChart>`/`<PieChart>` in `<ResponsiveContainer width="100%" aspect={2.5}>` (aspect ratio preserves height relative to width)
- `components/admin/CategoryAnalyticsClient.tsx` — same pattern
- `app/admin/analytics/personal/AnalyticsClient.tsx` (or wherever recharts appears in admin analytics pages) — same pattern

**Verify** (of 3a and 3b): `npm run build` (Next.js production build) succeeds with no TypeScript errors. No runtime test needed here — layout is verified visually, but the build must be clean.

#### 3c — Admin layout: mobile sidebar padding fix
The admin layout inline style `paddingLeft: 'var(--admin-sidebar-width, 240px)'` already has a media-query override in a `<style>` tag in `app/admin/layout.tsx`. This is functional but fragile.

**Files to modify:**
- `app/admin/layout.tsx` — replace the inline `<style>` block with a Tailwind class `lg:pl-[var(--admin-sidebar-width,240px)]` on the main content div; remove the `<style>` tag

#### 3d — Dialogs/modals full-screen on mobile
`components/ui/Modal.tsx` renders a fixed centered dialog. On mobile (`< md`) it should be full-screen.

**Files to modify:**
- `components/ui/Modal.tsx` — add `md:max-w-[600px] md:rounded-2xl max-w-full h-full md:h-auto rounded-none` responsive classes; ensure close button is `min-h-[44px] min-w-[44px]`

#### 3e — Form fields: stacked, full-width on mobile
Admin forms use `GlassInput` and grids. The grid layouts need `grid-cols-1 md:grid-cols-2` where they currently have fixed `grid-cols-2`.

**Files to modify** (apply the pattern across all admin client pages that have forms):
- `components/admin/AdminManagementClient.tsx`
- `components/admin/RolesPermissionsClient.tsx`
- `app/admin/settings/page.tsx` (or its client component)
- Any other admin form that uses `grid-cols-2` without responsive prefix — search and replace pattern: `grid-cols-2` → `grid-cols-1 md:grid-cols-2`

**Verify:** `npm run lint` passes; `npm run typecheck` passes; `npm run build` succeeds (the build exercises all RSC/client boundary issues).

---

### Phase 4 — Windows Desktop: Cloud Endpoint (Task 4)

**Goal:** Add `CLOUD_API_URL` (`http://172.198.128.166`) as a named candidate in `desktop/src/config.ts` without removing local mode.

The existing `resolveDesktopBackendCandidates()` function in `desktop/src/config.ts` already has an extensible candidate list. The cloud endpoint is currently referenced only in a JSDoc comment (`http://20.124.80.67`). The fix is:

1. Import `CLOUD_API_URL` from `lib/config/api.ts` (the worktree root's lib)
2. Add the cloud candidate as label `'cloud'` with a 4000ms timeout, pushed after the localhost candidate and before any LAN candidates — only when `isLoopbackHostname(resolved.hostname)` is true (i.e. the config has no explicit override and is defaulting to local)
3. The `DesktopCandidateLabel` type needs `'cloud'` added

**Files to modify:**
- `desktop/src/config.ts` — import `CLOUD_API_URL` from `../../lib/config/api`; add `'cloud'` to `DesktopCandidateLabel`; push cloud candidate in `resolveDesktopBackendCandidates()` after localhost
- `desktop/src/connectionManager.ts` — no change needed (labels are already typed as strings in health checks)

**Verify:** `npm run test -- --run desktop-config.test.ts` passes. `npm run desktop:build` (builds the dir artifact) runs without TypeScript errors — requires `npm run desktop:prepare` first.

---

### Phase 5 — Data & Security Hardening (Task 5)

No new databases. No secrets in source. This phase ensures the centralized config file itself contains no secrets — only public URLs — and that the HTTPS migration path is a single env var change.

**Files to modify:**
- `lib/config/api.ts` — confirm no secrets; add JSDoc: "To switch to HTTPS, set `LIFEFLOW_USE_HTTPS=true` in .env — no source change required."
- `mobile/src/config/env.ts` — ensure `resolveApiBaseUrl()` reads `LIFEFLOW_USE_HTTPS` env var via `resolveApiUrl()` from `lib/config/api.ts`; production builds never accept loopback URLs (already enforced)
- `desktop/src/config.ts` — no change to auth/security middleware; `resolveDesktopConfig()` already reads `LIFEFLOW_REMOTE_URL` from env, so HTTPS migration requires only setting that env var

**Verify:** `npm run typecheck` passes; no `.env` file is modified (secrets stay in environment, not source).

---

### Phase 6 — Build & Test (Task 6)

Run all checks in order after all previous phases are complete:

```
# Web
npm run lint
npm run typecheck
npm run test
npm run build

# Mobile (requires Android SDK and JDK on the build machine)
cd mobile
npm run lint
npm run typecheck
cd android && gradlew.bat assembleRelease   # or assembleDebug for iteration

# Desktop
cd <worktree-root>
npm run desktop:prepare
npm run desktop:build
```

**Files touched:** none — this phase is verification only.

---

### Phase 7 — Final Report (Task 7)

Write the report to `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.agents\tasks\cross-platform-parity-report.md`.

**Files to create:**
- `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main\.agents\tasks\cross-platform-parity-report.md` — lists every modified file, feature completed, build/test results, known limitations, artifact paths (APK location under `mobile/android/app/build/outputs/apk/release/`, desktop dir artifact under `desktop/dist/`)

---

## Risks and Blockers

| Risk | Severity | Mitigation |
|------|----------|-----------|
| `lib/config/api.ts` import path from `desktop/src/` crosses package boundaries — desktop has its own `tsconfig.json` and `package.json` with no path alias for `@/` | Medium | Use relative path `../../lib/config/api` in desktop imports; verify tsconfig `paths` or `include` covers the worktree root `lib/` |
| Android release APK requires a keystore file — `gradlew assembleRelease` will fail without `mobile/android/app/keystore.properties` | High | The build plan uses `assembleDebug` for iteration; release APK requires keystore setup outside source control. Document this as a known limitation |
| `mobile/app/tasks.tsx` requires `taskApi` in `src/api/domain.ts` — if the domain module lacks a tasks endpoint, the screen will need the fetch call written from scratch | Low | `domain.ts` already exports `dashboardApi`, `notesApi`, `activityApi`, etc.; the pattern is consistent and tasks can follow the notes pattern |
| Recharts `ResponsiveContainer` on SSR pages — admin pages are `'use client'` so this is safe, but verify no admin analytics page does server-side recharts rendering | Low | All admin client pages already have `'use client'` directive |
| `mobile/src/config/env.ts` imports from `lib/config/api.ts` (a Next.js web lib file) — Metro bundler may not resolve the worktree root path | Medium | Instead of importing, copy the constant value into `mobile/src/config/env.ts` with a comment pointing to `lib/config/api.ts` as the source of truth; keep both in sync manually or use a build step |
| Desktop `npm run desktop:build` requires `npm run desktop:prepare` first (generates `build-config.json`) and a Next.js standalone build | Medium | Plan step 4 notes this dependency; run prepare → build in order |
