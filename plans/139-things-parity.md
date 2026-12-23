# 139 - Things 3 feature and design parity

Status: in progress. Started 22 December 2026.

This plan replaces two roadmap decisions: "desktop gets fixes only" and "use the app for a week without redesigning" no longer apply. The other decisions stand, especially "sleek for style".

## Decisions

1. **Ink stays.** Colors, type, corners keep the fork's Ink system. Parity covers structure, density, navigation, gestures and motion. No Things blue, no yellow star. Semantic hues that Theme.kt already has are fine.
2. **One definition of the lists, in core.** Both apps call it. The desktop rules in `apps/desktop/src/components/things/things-lists.ts` are the starting point.
3. **This Evening** is a start today at 18:00 or later, as on desktop. No new synced field. Core exposes the patch and the test, so no app hardcodes 18:00.
   Choosing it gives no alert at 18:00; a typed time does.
   Tasks in a Someday project and Waiting tasks leave Anytime. Today never sets the star, so the focus limit cannot block a move.
4. **When and Deadline stay independent.** Reading a list never writes a date.
5. **Android home is the sidebar**, opened by a right swipe or the header button; Today is the root screen, there is no dock, and one large + sits at the bottom right. Home lists Inbox, then Today, Upcoming, Anytime, Someday, Logbook, then areas with their projects, then the GTD views. Focus stays reachable from home, and its links and widgets keep working.
6. **Every gesture keeps a visible, accessible alternative.**
7. **The desktop interface leaves QA** and becomes the normal macOS interface. The QA profile keeps only its data isolation.

## Rules for every task

- Work only in your own worktree and branch. Commit there. No push, no merge into another branch, no pull request.
- Touch only the files your task owns. If you need a change elsewhere, keep it to the minimum and list it in your report.
- Behavior and on-screen words live in `packages/core`. English only: the other languages are being removed. Android colors only in `Theme.kt`, icons in `Icons.kt`.
- No explanatory comments in code (`docs/development/code-style.md`). No em dashes in prose.
- Tests: only those that protect data or membership rules. No tests of view shape or wording.
- No new synced field, no data migration, no new dependency without saying so in the report.
- Never touch the Pixel or real data. Made-up data, sync off. Children do not use the emulator: the integrator runs the visual checks.
- The machine has 16 GB of memory. One Gradle build at a time per task, with `--max-workers=3`.
- Report: commits, what works, what was run with its result, what is missing or uncertain.

## Waves

Tasks in one wave run in parallel. A wave starts from the integration branch once the previous one is merged and builds.

### Wave 0 - core foundations (new files, can start before the cleanup lands)

| Id | Task | Model | Owns |
|---|---|---|---|
| 0A | Lists: membership, grouping, order, drop and create patches for Today, This Evening, Upcoming, Anytime, Someday, Logbook, project and area; calendar events and repeat projections in Today and Upcoming | Opus 5.6 | new `packages/core/src/things-lists*.ts` |
| 0A, second pass | Merge 0B; settle the star, reminder, order and membership rules above | Opus 5.6 | the same files, plus small core edits |
| 0B (done) | Helpers: typed When with time ("wed 8pm"), project progress, ordering for a dragged selection, Quick Find model. Heading archive (`transferSection`) and checklist paste (`parsePastedChecklistItems`) already exist in core | GPT-6.3 Astra | new `packages/core/src/things-*.ts` other than lists |

### Gate - the cleanup

The "Trim personal fork" session rewrites the same Android and core files. Wave 1 waits until its work is committed. The integration branch `feat/things-parity` starts there and receives wave 0. Passed on 22 December 2026 (`0921d83bd`).

Only one Opus task runs at a time, to stay inside the usage limit. Order: 1A and 1D together (Astra), 1C after 2E, then 1B once 1A is merged.

### Wave 1 - surfaces

| Id | Task | Model | Owns |
|---|---|---|---|
| 1A (done) | Android lists: Today with This Evening and calendar events, Upcoming agenda, Anytime; host bridge to 0A | GPT-6.3 Astra | new list screens and their host methods |
| 1B (done) | Android home as root, area page, dock, project rows with progress pie | Opus 5.6 | MoreSheet, ProjectsScreen, navigation in MainActivity |
| 1C (done) | Android task row, completion animation, section folding, haptics | Opus 5.6 | TaskRowView, BulkBar, shared motion |
| 1D (done) | Android When sheet (Today, This Evening, typed date, reminder), checklist paste, heading archive | GPT-6.3 Astra | SchedulePicker, ScheduleSheet in TaskEditor, heading actions in ProjectDetails |
| 1E (done) | Desktop: interface out of QA, native menus, Slim Mode gesture | GPT-6.3 Astra | `src-tauri`, app shell |
| 1F (done) | Desktop: 0A and 0B adopted, calendar events, repeat projections, progress pie, full project menu, reminder in When | GPT-6.3 Astra | `components/things`, ThingsDatePopover |

### Wave 2 - interaction

| Id | Task | Model | Owns |
|---|---|---|---|
| 2A | Android editing in lists: drag to reorder, swipe across circles to select, drag a selection, drag projects and headings. Reviewed by Astra. Review fixes integrated in 881068634 | GPT-6.3 Astra, then Opus 5.6 | drag layer |
| 2B (review fixes merged in 8fc0e4382) | Android task opens in place as a card; list, project and editor transitions. The open card saves when the app goes to the background (today an unsaved draft survives a kill by Android, but not a swipe out of recents, a force stop or an update) | Opus 5.6 | TaskView, TaskEditor shell |
| 2C (done) | Android Quick Find: pull down, visible button, lists, areas and tags as destinations | GPT-6.3 Astra | SearchScreen, Quick Find overlay |
| 2D (done) | Desktop: drag projects, areas and headings; Quick Find tags and full search; new project in Move; repeat and convert in the task menu; checklist paste | GPT-6.3 Astra | `components/things` |
| 2E (done) | Desktop: card and completion motion, glyphs in Ink | Opus 5.6 | `things.css`, TaskThingsCard |

### Wave 3 - Magic Plus and windows

| Id | Task | Model | Owns |
|---|---|---|---|
| 3A | Android Magic Plus: drag into a list, under a heading, onto a day, to Inbox; heading from the left margin. Reviewed by Astra. Fixes merged in 70f1fb06d. Checked custom sorting and multiline Undo on the emulator. Dropping on Home creates nothing yet | Opus 5.6 | dock button, drop targets from 2A |
| 3C | Android project page like Things: one toolbar, title with progress pie and notes at the top, then headings and tasks; status, color, icon, area, tags and attachments move into the project menu; Someday and later tasks come last, also on the area page. Review fixes merged in 8fc0e4382. Completed and manually archived projects still share a status | Opus 5.6 | ProjectDetails, project part of ProjectsScreen |
| 3B (Magic Plus done) | Desktop Magic Plus. Multiple windows with drag between them are deferred: each window has its own save queue, so two windows could overwrite each other. That needs one writer, revision-checked commands and guarded Undo first | GPT-6.3 Astra | `components/things`, `src-tauri` |
| 3D | Desktop loose ends: missing menu commands, headings in Quick Find, Undo for cancel, for a heading moved to another project and for a project created during a move. Done | GPT-6.3 Astra | `components/things`, native menus |

### Wave 4 - review

Each model reviews the other's work against this plan. The integrator fixes the findings, runs all suites, then checks every changed Android screen on the emulator in light, dark, large text and reduced motion.

## Out of this plan

- Push sync: it needs a push channel from the self-hosted server to the phone. Separate plan.
- Wear OS app.
- Apple-only features: Touch Bar, Handoff, Vision Pro, Siri, Apple Watch, iPad.

## Done when

- Both apps show the same members in Today, This Evening, Upcoming, Anytime, Someday and Logbook for the same data.
- Every row of waves 1 to 3 works, with a non-gesture alternative.
- Core, desktop and Android suites pass and both apps build.
- Installing on the Pixel and merging into `main` are the owner's call.
