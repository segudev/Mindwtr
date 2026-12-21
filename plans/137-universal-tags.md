# 137. Simplify task capture and organization

Proposed · 21 December 2026 · design/sleek-system · inspected at 5ed64cc5e with local edits

**Success means someone can save a thought immediately and organize it later without learning the difference between a context and a tag.** Keep areas, projects, sections, tasks and checklists. Preserve Waiting, Review, sequencing and existing automation. This plan refines the capture and discovery work in [136](136-desktop-ux-to-android.md). It replaces the proposed separate frequent-context shortcuts with suggestions inside Tags.

## What changes for the user

From global capture, type a title and save to Inbox. Inside a project, keep the current destination. Never require a tag, project, date or status choice. A previous selection may be suggested but must not carry over to an unrelated draft.

| Primary control | Behavior |
| --- | --- |
| Title | Focus immediately. Notes stay directly editable. Preserve share content, attachments, checklists and quick-add syntax. |
| Where | One picker for an area, project or project section. Show the path. Allow clearing the destination. |
| When | Today, a chosen date, Anytime or Someday. Show the current choice. |
| Deadline | Independent due date. Keep time and reminder controls available. |
| Tags | One searchable picker and one set of removable labels. No required category choice. |

Keep a visible Waiting action during clarification and show existing special states on the task. Put priority, energy, duration, assignment, review date and other less frequent controls in More. Summarize populated values and respect existing visibility preferences. Never clear a hidden field on save. Keep existing routes, keyboard commands and accessibility alternatives.

### When and Deadline contract

Use the existing scheduling and status actions. Lock these proposed outcomes into fixtures before changing labels. The picker describes intent, while lists keep their current eligibility rules.

| Action | Expected result for an ordinary actionable task |
| --- | --- |
| Today | Use the current Today action. Resolve a conflicting future start explicitly. Preserve the deadline. |
| Choose future date | Set the start, clear conflicting manual Today selection and preserve the deadline. |
| Anytime | Remove the start restriction and manual Today selection. Use Next when explicitly activating an Inbox or Someday item. |
| Someday | Park the task and remove manual Today selection. Surface a conflicting scheduled start before clearing it. |
| Set or clear Deadline | Change only the due field and dependent reminders. Existing due-based visibility still applies. |

Opening the picker or editing only the title must never clarify an Inbox task. Keep Waiting and Reference intact on date edits. Require an explicit action to reactivate them. Preserve recurrence, relative offsets, date-only values, local time and existing conflict warnings. Do not equate Anytime with every record whose status is Next. Test future starts, sequential blockers and inactive projects.

## Delivery sequence

### 1. One picker on Android, no storage changes

First independently shippable change. Follow the Pixel 8a priority in plan 136.

- [ ] Record the current taps, keyboard behavior and saved payload for title-only capture, adding a label and editing a tagged task. Use synthetic data with sync off.
- [ ] Add a shared picker model beside [task-token-input](../packages/core/src/task-token-input.ts) and [taxonomy-catalog](../packages/core/src/taxonomy-catalog.ts). Combine saved and used contexts and tags, project suggestions and draft selections. Deduplicate by kind and normalized token. Preserve original spelling for display. Show recent choices first.
- [ ] Default new plain text to a tag. Selecting an existing context preserves its kind. Accept explicit @ and # syntax. Show prefixes for collisions such as @home and #home. Never merge by display name. Keep context automation bound to explicit contexts.
- [ ] Extend the native draft contract and Compose capture and editor together. Inspect CaptureCanvas.kt, CaptureScreen.kt, TaskEditor.kt and the draft restoration path. CaptureCanvas currently prefixes tokens with #. Replace that conversion for mixed selections. Read legacy drafts and round-trip both arrays through save, retry, Back and process recreation.
- [ ] Verify on the emulator, then Pixel. Title-only capture adds zero required taps. Both capture and edit have one Tags entry. Selecting a context requires no mode switch. Reopen after restart and confirm the exact direct values. Check Cancel, consecutive saves, share, keyboard overlap, large text and TalkBack.

**Stop point:** Ship this slice independently if the picker works. No changes to sync, scheduling, list membership or existing task records are needed.

### 2. Simplify the editor and align clients

- [ ] Apply the primary controls and scheduling table on Compose. Check SchedulePicker.kt and [task-draft](../packages/core/src/task-draft.ts). Cover today versus due, overdue items, offline retry, recurring tasks and the midnight boundary.
- [ ] Reuse the picker on desktop in [ThingsTags](../apps/desktop/src/components/things/ThingsTags.tsx), QuickAddModal and inline editing. Replace hardcoded suggestions with the shared catalog. Preserve keyboard navigation, IME composition and paste.
- [ ] Align React Native capture, TaskEditTokenField and token-picker-modal with the same fixtures. Keep existing native iOS and external clients interoperable. Full native iOS UI changes are outside the first rollout.
- [ ] Expose one Tags destination and filter across Today, Next, projects and search. Keep legacy context links and saved queries working. Preserve any/all, exclusions, counts and untagged results. Retain advanced context management and automation settings. Localize new copy, including English and French.

**Release check:** Edit the same disposable task on Android and desktop, then reopen on React Native. Direct labels, dates, status and hidden metadata survive each round trip. Compare capture steps with phase 1's baseline.

### 3. Inherit project tags, then area tags

- [ ] Start with existing [project tags](../packages/core/src/project-tags.ts). Add a shared read-time resolver returning each value and all sources. Resolve the area through [getTaskAreaId](../packages/core/src/task-utils.ts), including standalone area tasks. Ignore deleted parents. Never copy inherited values onto tasks.
- [ ] Use resolved values in the new Tags filters, search, counts and grouping. Share fixtures with SQLite-backed queries and native adapters. Preserve literal saved filters with an explicit legacy mode or query version. Keep exports and automation based on direct values.
- [ ] In the picker distinguish “From Freelancing” and “From project” from editable direct labels. Removing a direct duplicate keeps the inherited match. Offer navigation to the source. Moving tasks or projects changes inherited matches immediately. No per-task exclusions in v1.
- [ ] Add area assignments only after the compatibility checks below. Proposed storage is an optional tag list on Area, following Project.tagIds. Extend area mutations, validators, persistence, native contracts, sync, backup and [taxonomy rename/delete](../packages/core/src/taxonomy-policy.ts). Test an older client editing an unrelated area field.

**Release check:** Tag Freelancing and Career with Work. A standalone invoice and tasks inside both areas match Work exactly once. Move one task to Home and only inherited Work disappears. No descendant task revision changes when tagging an area.

### 4. Optional nested tags

- [ ] Extend the existing revisioned catalog with an optional parent reference for tags. Use normalized tag keys with atomic rename and child-reference updates. Keep names globally unique. Leave contexts flat. No automatic grouping or mandatory setup.
- [ ] Add a parent picker in tag management with a clear-parent action. Prevent cycles and self-parenting. Deleting a parent leaves children at the root. Resolve missing parents and concurrent cycles deterministically across clients.
- [ ] Matching a parent includes descendants across direct and inherited tags. Child filters stay specific. Count each task once. Keep ancestor matches out of the editable chip list. Cache the hierarchy per catalog revision and invalidate on moves, deletes and sync.

**Release check:** Put Drafting and Editing under Writing. Filter Work AND Writing. Include a Career cover letter and a Freelancing edit, exclude a personal draft and a work invoice. Reparent Editing and verify the result changes without touching task records.

## Compatibility and rollback

- [ ] Before enabling new writes in phases 3–4, test previous and current clients against disposable sync storage. Cover stale edits, offline conflicts, deletion, rename, export/import and backup restore. Verify [catalog merge](../packages/core/src/taxonomy-catalog.ts) retains new metadata. If any supported writer strips it, defer those writes and keep project inheritance available.
- [ ] Run focused core tests with Bun, native contract and SQLite suites, affected desktop and mobile component tests, Android debug unit tests and the existing Android boot checks. Record existing failures separately. Compare cold start and populated-list filter latency against the same fixture before and after.
- [ ] Keep presentation, inherited matching and hierarchy writes independently reversible during rollout. Reverting the picker restores separate controls. Disabling inheritance or nesting restores direct matching and preserves stored metadata. Never downgrade to a writer known to discard metadata.
- [ ] Use isolated desktop QA storage and disposable mobile profiles. Keep personal sync disabled throughout UI testing. Record the build, device, screenshots and outcomes for each release check.

No bulk conversion of contexts, removal of GTD states, sidebar redesign beyond Tags, or production data migration is proposed.
