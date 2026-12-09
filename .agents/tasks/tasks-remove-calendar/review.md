# Tasks section rewritten without calendar, six sections plus List/Kanban

The Tasks section was rebuilt as a task-only surface: six navigation sections (Today, Upcoming, All Tasks, Overdue, Completed, Someday), a List/Kanban view toggle, search, priority/project/status filters, a detail side panel on desktop and modal on mobile, and a compacted create/edit modal. The standalone Calendar section and its API were left untouched, so the task-to-calendar aggregation (tasks with due dates, recurring expansion, completion toggling, task links) still flows through `/api/calendar` and `/api/tasks` exactly as before. The TasksClient was decomposed into TaskCard, TaskModal, TaskDetailPanel, KanbanView, and a shared section/sort module. No model, schema, or data changes were made.

Watch for: the commit message claims "subtasks via detail panel" but no subtask capability exists anywhere in the new (or old) Tasks UI — nothing was lost, but the claim is inaccurate. The Kanban board is empty whenever the Completed section (or any filtered view where every task is completed) is active, because KanbanView only receives incomplete tasks. The All Tasks count badge counts only open tasks while the section lists completed ones too. A large, unrelated feature stream (feature permissions, admin analytics, vault redesign) sits uncommitted in the working tree, including a feature gate on the calendar events API.

**Verdict**: APPROVED

## High-level view

The removal side is complete and verifiable: `components/tasks/CalendarView.tsx` no longer exists, no file in the repo imports it, and the only remaining "Calendar" references in `components/tasks` are lucide icons used for due-date labels. ViewMode is `list | kanban` with no calendar branch, and the page wrapper dropped its `max-w-3xl`/`max-w-[1400px]` caps so the task list uses the full width.

The task functionality survived the rewrite. Creation, editing, completion (with optimistic update and revert on failure), priority (including Kanban drag-to-repriority), projects, recurrence, due dates, drafts, duplicate, and search are all present. Section semantics are implemented in `shared.ts`'s `sectionOf`: completed tasks go to Completed, undated tasks to Someday (the old "Today" bucket that swallowed undated tasks is gone, which matches the spec), past-due to Overdue, today-dated to Today, future-dated to Upcoming.

The Calendar integration is intact by construction. `app/api/calendar/route.ts`, `app/api/calendar/events`, `app/app/calendar`, and `components/calendar/CalendarClient.tsx` are unmodified by the commit; CalendarClient still reads tasks through its own fetch, toggles completion via `PATCH /api/tasks/:id`, and schedules tasks by patching their due dates. Reminders (`TASK_DUE_SOON` / `CALENDAR_REMINDER`) and the notification scheduler's task logic are unchanged. The coder recorded eslint (0 problems on tasks paths), tsc clean, and a successful production build where both `/app/tasks` and `/app/calendar` compile; per instructions these were not re-run.

The working tree, however, carries an uncommitted feature-permission stream across ~70 unrelated files. One of its edits wraps the calendar events GET in `enforceFeatureEnabled('calendar')`, which makes the standalone Calendar section's data loading conditional on a feature flag that belongs to the other stream, not this task.

<details>
<summary>Issues (6)</summary>

1. **Kanban empty on Completed** — KanbanView only receives incomplete tasks, so switching to Kanban while in the Completed section shows three empty columns. Either disable the Kanban toggle in Completed (and any fully-completed filter) or pass completed tasks into a "Done" lane. (confirmed)
2. **All Tasks count undercounts** — the section badge uses `counts.all`, which counts open tasks only, while the All Tasks section lists open and completed tasks. Use the true list length or rename the chip. (confirmed)
3. **Silent 403 in TasksClient** — a 403 from `/api/tasks` sets `loading` false and returns, rendering "Nothing on your plate" for permission-blocked users. Show a permission empty state instead. (confirmed)
4. **Subtask claim vs reality** — the commit message says "subtasks via detail panel", but TaskDetailPanel has no subtask UI and the Task model has no subtask field (it never did in this repo). Nothing was lost, but the requested "keep subtasks" functionality has no implementation to keep; correct the commit message or track subtasks as future work. (confirmed)
5. **Calendar events feature gate from another stream** — the uncommitted diff adds `enforceFeatureEnabled({ featureKey: 'calendar' })` to `app/api/calendar/events/route.ts`. If a user's calendar feature is off, the standalone Calendar breaks, which violates "standalone Calendar works normally". Verify the flag defaults to enabled for all existing users before that stream lands. (possible — needs a check of `lib/features` defaults)
6. **Commit message says CalendarView.tsx was deleted** — the file was never git-tracked; there is no deletion in history. The removal claim is about the untracked working-tree copy only. Cosmetic, but reviewers relying on the message will look for a deletion that git never saw. (confirmed)

</details>

<details>
<summary>Details</summary>

### Calendar removal completeness and Calendar-section integrity

`git grep` over `components/tasks` and `app/app/tasks` finds no CalendarView import, no view-mode branch, and no calendar filter state; the only "Calendar" hits are `lucide-react` icons decorating due-date labels. `components/tasks/CalendarView.tsx` does not exist on disk and nothing references it, so there is no dead import to break the build. On the other side, `components/calendar/CalendarClient.tsx` (89 KB, untouched), `app/app/calendar`, `app/api/calendar/route.ts`, and `app/api/calendar/events/*` are byte-identical to the base for this commit. The interplay the spec cares about survives: CalendarClient renders task occurrences with id `task::<taskId>::<date>`, toggles completion via `PATCH /api/tasks/:id`, and reschedules tasks by patching `dueDate`/`dueTime`, all against the same APIs the new TasksClient uses — so completing or editing a task in either section converges on the same document. Overdue and unscheduled task lists are still computed inside the calendar aggregation, not duplicated. One asymmetry worth knowing: because the calendar events route's uncommitted feature gate is not part of this commit, the committed tree alone keeps Calendar unconditionally available.

### Section model and the cost of "Today" excluding undated tasks

`sectionOf` is a pure function of `completed`, `dueDate`, and `today` (computed locally, not in UTC — a real fix over the old `getTodayString` usage). Untagged, incomplete tasks land in Someday and no longer inflate Today, which matches the six-section spec but changes behavior: a user's undated backlog disappears from the Today view they were used to. `computeTodayProgress` counts completed-today tasks that were due another day as part of today's scheduled work, which is surfaced as a percentage in the progress bar.

### Completion flow and quick updates

`handleToggle` does an optimistic flip, patches `completed`, and reverts on failure with a toast; `patchTask` merges the server's returned task back into state, so `updatedAt` and `serverRevision` stay authoritative rather than client-guessed. Quick updates (priority from the detail panel and Kanban drops, description/due-date inline edits in the panel) all route through the same `patchTask`. A failed quick update leaves the pre-edit task on screen with only a toast, so inline edits aren't protected against a stale client copy — the next full refresh will show the server truth. Task creation posts the full payload including `projectId`, and the duplicate action re-creates the task with all scheduling fields, so recurrence rules survive duplication.

### Search, filters, and what "All Tasks" means

Search matches title and description client-side; filters cover priority, project (including "No project"), and status, the last only surfaced in the All Tasks section where it matters. The status filter default is "Any status", meaning All Tasks lists completed and open tasks together, sorted overdue-first by default. This is where the count badge (`counts.all`, open only) diverges from the list, and where a user filtering to "Completed" then toggling Kanban hits the empty-board issue above.

### Test coverage

No new automated tests ship with the rewrite; the coverage is the coder's recorded manual and tool verification (eslint, tsc, production build) plus UI screenshots from the earlier untracked verification scripts in `.agents/tasks/`. What is verified by those runs is that the app compiles and both pages build. What is not tested: the six-section partition boundaries (a task completing today moving from Today to Completed, an overdue task rolling into Today at midnight), the Kanban drag reprioritization round-trip, the 403 path, and the Calendar-side behaviors from the spec (task appearing in Calendar, date edit reflecting, completion syncing). The Calendar-side behaviors are unchanged code, so risk is low, but the Tasks rewrite itself has no regression net.

</details>

<details>
<summary>Files changed</summary>

- `components/tasks/TasksClient.tsx` — rewritten: six sections, list/kanban views, search/filters, detail panel orchestration, no calendar branch.
- `components/tasks/TaskCard.tsx` — new: list-row card with toggle, actions, due/priority/project display.
- `components/tasks/TaskModal.tsx` — new: create/edit modal with collapsible "more options", draft integration.
- `components/tasks/TaskDetailPanel.tsx` — new: desktop side panel / mobile modal with inline description and due-date editing, priority quick change.
- `components/tasks/KanbanView.tsx` — new: three priority columns with drag-to-repriority.
- `components/tasks/shared.ts` — new: section definitions, `sectionOf`, counts, progress, local-date helpers, sorting.
- `app/app/tasks/page.tsx` — wrapper changed to full width (`w-full`, no max-w cap).

Full diff: `git show ac40b9f8`. Uncommitted working-tree changes (unrelated feature stream) are visible via `git diff`.

</details>
