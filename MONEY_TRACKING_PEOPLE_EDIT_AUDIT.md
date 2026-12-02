# LifeFlow — Money Tracking: People Details Edit & Implementation Audit

**Audit Date:** 2026-12-02  
**Workspace:** `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main`  
**Framework:** Next.js 16.3.4 (`next build --webpack`), React 19, TypeScript, MongoDB/Mongoose 9

---

## 1. Previous Implementation Status

**Status:** **PARTIALLY IMPLEMENTED & BROKEN IN PARTS**

Before this audit:
- The dedicated People page (`/app/people`, `components/people/PeopleClient.tsx`) had an inline `EditForm`, **but** editing `name`, `phone`, `email`, and `notes` was broken or hidden for linked LifeFlow contacts (`source === 'lifeflow'`), inline email validation was missing, and unmasked emails of linked LifeFlow users were returned.
- Inside **Money Tracking** (`/app/money`, `components/money/MoneyPageClient.tsx` and `components/money/MoneyRecordDetail.tsx`) and **Group Bills People Summary** (`components/expenses/GroupBillPeopleSummary.tsx`), **People editing UI was missing entirely** — users had no People management tab inside Money Tracking and no Edit Person action on Money Records or Group Bill summaries.
- On the backend (`app/api/people/[id]/route.ts`), `GET /api/people/[id]` did not exist, invalid ObjectIds returned `404` instead of `400`, the PATCH payload lacked strict field rejection (allowing unknown/ownership fields in the request body), invalid JSON threw unhandled parse errors instead of `400`, unauthorized `email` or `linkedLifeFlowId` tampering on `source === 'lifeflow'` contacts was not blocked, and unmasked `targetUser.email` could leak in API responses.
- A hidden MongoDB index bug existed in `models/MoneyPayment.ts`: `{ userId: 1, idempotencyKey: 1 }` used `{ unique: true, sparse: true }`, causing `E11000` duplicate-key failures on a user's second `MoneyPayment` whenever `idempotencyKey` was omitted (`null`).

---

## 2. Features Already Implemented

The following parts were already present prior to our fixes:
- **Canonical `Person` Schema & Scoped Data Isolation:** `models/Person.ts` stores `userId`, `lifeFlowId`, `source` (`'manual' | 'lifeflow'`), `linkedUserId`, `linkedLifeFlowId`, `name`, `phone`, `email`, and `notes`.
- **People List, Lookup & Creation APIs:** `app/api/people/route.ts` (`GET`, `POST`) and `app/api/people/lookup/route.ts` existed for listing, creating manual/LifeFlow contacts, and enriching balances (`owes`, `owed`, `groupBillsTotal`).
- **Basic `PATCH` / `DELETE /api/people/[id]` Route & Propagation Helper:** `app/api/people/[id]/route.ts` already scoped queries by `userId` and called `propagatePersonRename()` to synchronize denormalized display names when `name` changed.
- **Standalone `/app/people` Page:** `components/people/PeopleClient.tsx` existed with manual/LifeFlow creation tabs, search, LifeFlow ID banner, and an inline `EditForm` modal.

---

## 3. Missing or Broken Functionality

1. **Missing People Tab & Edit Entry Points in Money Tracking:**
   - `components/money/MoneyPageClient.tsx` lacked a `'people'` tab (`All | Given | Borrowed | People`) and Edit Person triggers.
   - `components/money/MoneyRecordDetail.tsx` lacked an `Edit person details` button to edit the linked person directly from a record's detail view.
   - `components/expenses/GroupBillPeopleSummary.tsx` (`PersonCard` and `SettledSection`) lacked an Edit Person button to fix a participant's display name or contact details from Group Bills.
2. **Broken Edit Form Behavior in `components/people/PeopleClient.tsx`:**
   - The inline `EditForm` disabled/omitted `name`, `phone`, `email`, and `notes` for `source === 'lifeflow'` contacts, preventing owners from editing even the contact's alias/display name, phone, or notes.
   - Lacked client-side email regex validation, structured load-from-GET error/retry handling, and unified modal reuse.
3. **Missing & Incomplete `GET / PATCH /api/people/[id]` Protections (`app/api/people/[id]/route.ts`):**
   - No `GET /api/people/[id]` endpoint to load authoritative, up-to-date person details on modal open.
   - Invalid ObjectId parameters returned `404` rather than `400 Invalid person ID`.
   - Missing strict schema rejection (`.strict()`) allowing immutable ownership/identity fields (`userId`, `lifeFlowId`, `linkedUserId`, `source`) in request bodies instead of rejecting with `400`.
   - Missing `403` protection against modifying `email` or `linkedLifeFlowId` on `source === 'lifeflow'` contacts.
   - Unmasked emails of linked LifeFlow users could be exposed in `GET` / `PATCH` responses on `/api/people` and `/api/people/[id]`.
4. **Duplicate Null `idempotencyKey` Index Failure in `models/MoneyPayment.ts`:**
   - Compound index `{ userId: 1, idempotencyKey: 1 }` with `{ unique: true, sparse: true }` indexed `(userId, null)` whenever `idempotencyKey` was omitted, rejecting every user's second `MoneyPayment` with `E11000`.

---

## 4. Files Inspected

- `components/people/PeopleClient.tsx`
- `components/money/MoneyPageClient.tsx`
- `components/money/MoneyRecordDetail.tsx`
- `components/expenses/GroupBillPeopleSummary.tsx`
- `components/expenses/ExpensesClient.tsx`
- `app/api/people/route.ts`
- `app/api/people/[id]/route.ts`
- `models/MoneyPayment.ts`
- `app/api/money-records/[id]/payments/route.ts`
- `tests/lifeflow-id.test.ts`

---

## 5. Files Changed

| File | Summary of Change |
| :--- | :--- |
| `components/people/EditPersonModal.tsx` *(created)* | Shared Liquid Glass modal loading fresh details via `GET /api/people/${id}` (with loading spinner, retry/fallback, Save/Cancel, loading state, inline validation, locked LifeFlow email/ID notice, toast notification, and no DB mutation on Cancel). |
| `components/people/PeopleClient.tsx` | Replaced broken inline `EditForm` with `<EditPersonModal />`, enabling edits to `name`, `phone`, and `notes` on `lifeflow` contacts while locking verified email/ID. |
| `components/money/MoneyPageClient.tsx` | Added `'people'` tab (`All \| Given \| Borrowed \| People`) showing People with contact info, `Owes you`, `You owe`, and `Group bills` balances, plus an Edit (`Pencil`) trigger opening `<EditPersonModal />` and refreshing state in-place. |
| `components/money/MoneyRecordDetail.tsx` | Added `Edit person details` (`Pencil`) button when `record.personId` is present, opening `<EditPersonModal />` and syncing `record.person` in-place across detail, Amount History, and Payment History. |
| `components/expenses/GroupBillPeopleSummary.tsx` | Added `Pencil` Edit Person button (`Edit <name>`) on `PersonCard` and `SettledSection` when `person.personId` exists, opening `<EditPersonModal />` and refreshing summary + bills. |
| `components/expenses/ExpensesClient.tsx` | Wired `onPersonUpdated={() => void fetchBills()}` callback into `<GroupBillPeopleSummary />` so Group Bill lists update in-place after edits. |
| `app/api/people/[id]/route.ts` | Added `GET /api/people/[id]`, `400 Invalid person ID` for bad ObjectIds across `GET`/`PATCH`/`DELETE`, `.strict()` `updateSchema` rejecting immutable ownership fields, malformed JSON / empty update handling, `403` guard blocking unauthorized `email` or `linkedLifeFlowId` changes on `source === 'lifeflow'` contacts, masked email serialization via `maskEmail()`, and atomic `propagatePersonRename()` on rename. |
| `app/api/people/route.ts` | Masked `email` via `maskEmail()` for `source === 'lifeflow'` contacts in `GET /api/people`, `enrichPerson()`, and `POST /api/people`. |
| `models/MoneyPayment.ts` | Fixed compound index `{ userId: 1, idempotencyKey: 1 }` from `{ unique: true, sparse: true }` to `{ unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }`. |
| `app/api/money-records/[id]/payments/route.ts` | Omitted optional `idempotencyKey` and `note` fields when absent instead of storing `null`, complementing the partial unique index fix. |
| `tests/people-edit.test.ts` *(created)* | Added 4 integration/contract tests covering all 12 People Edit requirements, Cancel non-mutation, GroupBill split equality before/after rename, and UI wiring assertions. |

---

## 6. API and Database Changes

### API Endpoints
- **`GET /api/people/[id]`** *(added)*:
  - Validates session and `ObjectId` format (`400 Invalid person ID`).
  - Scopes lookup to `{ _id: id, userId }` (`404 Person not found` if missing or owned by another user).
  - Masks `email` via `maskEmail()` when `source === 'lifeflow'` so verified recipient emails are never exposed raw.
- **`PATCH /api/people/[id]`** *(hardened)*:
  - Validates JSON body (`400` on invalid JSON) and enforces `.strict()` Zod schema (`updateSchema`), rejecting unknown keys and immutable fields (`userId`, `lifeFlowId`, `linkedUserId`, `source`).
  - Returns `400` when ObjectId is invalid or no updatable fields are supplied.
  - Enforces `403` if the client attempts to change `email` or `linkedLifeFlowId` on a `source === 'lifeflow'` contact.
  - Updates only the authenticated user's document (`findOneAndUpdate({ _id: id, userId }, { $set: update }, { returnDocument: 'after' })`).
  - Triggers `propagatePersonRename()` when `name` changes, returning masked output for `lifeflow` contacts.
- **`DELETE /api/people/[id]`** *(hardened)*:
  - Validates ObjectId (`400` instead of `404` on invalid format) and enforces `userId` ownership scope.
- **`GET / POST /api/people`** *(hardened)*:
  - Applies `maskEmail()` when serializing `source === 'lifeflow'` contacts.

### Database / Schema Changes
- **`models/MoneyPayment.ts`**:
  - Updated unique index `{ userId: 1, idempotencyKey: 1 }` to `{ unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } }`.
  - **Operational Note:** Existing MongoDB deployments created with the older sparse index should drop the old `userId_1_idempotencyKey_1` index and run `MoneyPayment.syncIndexes()` so the new partial filter takes effect.

---

## 7. Identity and Relationship Protection

- **Canonical ID Preservation:** All updates modify the existing `Person` document in place via `findOneAndUpdate({ _id: id, userId }, ...)`. Neither `_id`, `userId`, `lifeFlowId`, `linkedUserId`, `linkedLifeFlowId`, nor `source` is regenerated or reassigned.
- **Authorization & Tenant Isolation:** Every read, update, and delete checks the authenticated `session.userId` and scopes database filters by `{ _id: id, userId }`, preventing cross-user reads or modifications.
- **Verified Contact Email & Profile Protection:** For `source === 'lifeflow'` contacts, the owner can update their local `name` alias, `phone`, and `notes`, while verified `email` and `linkedLifeFlowId` changes are blocked (`403`) on the server and locked in the UI.
- **Historical Financial Integrity:** When `name` changes, `propagatePersonRename()` updates denormalized display names across linked Money Records, Group Bills, and notification rendering without creating duplicate `Person` documents or modifying transaction amounts, split totals, payment history sums, or ownership IDs.
- **Email Privacy & Secure Notification Resolution:** API serialization masks `email` for linked LifeFlow contacts, while backend notification delivery continues resolving verified recipient emails strictly on the server via canonical person/user IDs.

---

## 8. Tests Executed and Exact Results

All verification commands below were executed on `2026-12-02` after the final code edit:

### Full Typecheck, Lint & Test Suite (`task-903`)
- **TypeScript (`npm run typecheck` / `tsc --noEmit`):** Exit code **`0`** (0 errors).
- **ESLint (`npm run lint` / `eslint .`):** Exit code **`0`** (0 errors, 1 pre-existing warning in `app/(auth)/verify-email/page.tsx` at line 46 regarding `@next/next/no-location-assign-relative-destination`).
- **Vitest (`npm test` / `vitest --run`):** Exit code **`0`** — **19/19 test files passed**, **836 passed | 10 skipped (846 total tests)** in `123.02s`, including:
  - `tests/people-edit.test.ts`: **4/4 passed** (loads existing details via `GET /api/people/[id]`, updates manual fields & preserves canonical IDs, enforces input validation & blocks unauthorized `lifeflow` edits, handles invalid/missing IDs & prevents cross-user edits, preserves expense/payment/split totals on rename, propagates display names across Money Tracking views & Gmail notifications, and verifies UI modal/tab wiring).
  - `tests/money-tracking-notifications.test.ts`: **6/6 passed** (resolves recipients via ID, verifies DB email lookup, and tests Gmail notifications across `MoneyRecord` & `GroupBill` lifecycles).
  - Note: All **10 skipped** tests are pre-existing browser-environment skip guards inside `tests/offline-sync.test.ts` (`42 tests | 10 skipped`) when running under the `node` project (paired with `tests/offline-idb.test.ts`, where `11 tests` passed under `browser-idb`). All 18 other test files had 0 skips and 0 failures.

### Production Build (`npm run build` / `next build --webpack`, `task-916`)
- **Result:** Exit code **`0`**
  - Compiled successfully in `29.0s`
  - Finished TypeScript in `26.7s`
  - Generated `128/128` static pages in `7.1s`

---

## 9. Remaining Issues

1. **No Live Browser DOM E2E Automation Installed:** `package.json` does not include `@testing-library/react`, `jsdom`, or Playwright browser tests, so modal rendering, click interactions (`EditPersonModal`, `MoneyPageClient`, `MoneyRecordDetail`, `GroupBillPeopleSummary`, `PeopleClient`), and Cancel/Save flows were verified via TypeScript compilation, full production Webpack build, and source/API contract assertions rather than automated headless-browser DOM clicks.
2. **Existing MongoDB Index Sync Requirement:** Live databases initialized before the `models/MoneyPayment.ts` change still retain the legacy sparse `userId_1_idempotencyKey_1` index and should drop that index / run `MoneyPayment.syncIndexes()` before receiving multiple `MoneyPayment` writes without `idempotencyKey`.
3. **Pre-existing Lint Warning:** `app/(auth)/verify-email/page.tsx:46` still carries an unrelated `@next/next/no-location-assign-relative-destination` warning (0 errors).
