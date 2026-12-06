# LifeFlow Calendar — Backend / Database / Security Audit (Part 1 of 2)

> READ-ONLY verification audit. No code, data, configs, or schemas were modified.
> Repo: `c:\Users\kindi\OneDrive\Documents\LifeFlow-Main` (Next.js 16 App Router + Mongoose/MongoDB, no separate server/ dir; API lives in `app/api/**`).

**Status: IN PROGRESS — findings appended incrementally.**

## Verified so far (architecture)

- Stack: Next.js (app router) full-stack app; Mongoose models in `models/`; business logic in `lib/`; routes in `app/api/`; tests via vitest (`package.json` scripts: `test` = `vitest --run`, `typecheck` = `tsc --noEmit`).
- Calendar model: `models/CalendarEvent.ts` (single model, recurring series + detached overrides).
- Calendar API: `app/api/calendar/route.ts` (unified timeline GET), `app/api/calendar/events/route.ts` (GET list, POST create), `app/api/calendar/events/[id]/route.ts` (GET, PATCH, DELETE).
- Recurrence engine: `lib/calendar/engine.ts` (`expandCalendarEventOccurrences` L276, `expandTaskOccurrenceDates` L437).
- Server-side validation/serialization/scoped update/delete: `lib/calendar/server.ts`.
- Zod schemas: `lib/validations.ts` L339–404 (`calendarEventSchema`, `calendarEventPatchSchema`, `calendarRecurrenceSchema`).
- Reminders: `lib/notificationScheduler.ts` (4062 lines — section for calendar reminders to be located below).
- Offline sync: `lib/sync/*` (engine, outbox, tombstones, conflict, account-guard, syncHandlers).

(Details, evidence and line numbers follow below as sections are completed.)
