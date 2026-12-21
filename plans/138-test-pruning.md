# 138 - Test pruning

Status: proposed. Start only after plan 137 (universal tags, contexts to tags) is committed and stable.

## Why

The repo has about 26,000 tests (numbers from the 2026-12-21 runs):

| Suite | Tests | Files | Shipped in this fork? |
|---|---|---|---|
| packages/core | 16,539 | 672 | yes (shared by desktop and Android) |
| apps/desktop | 4,519 | 343 | yes |
| apps/mobile (React Native) | 4,468 | 394 | no |
| apps/android-native (Kotlin) | ~743 | | yes |

Most of the volume protects upstream's migration from the React Native app to native Kotlin, not your data. Every behavior change costs hours of fixture refreezing and expectation updates, and some fixtures can only be recaptured after a commit.

Goal: keep the tests that catch data loss and real regressions, and drop those that only freeze UI shape or replay the RN app.

## Keep (the safety net)

About 4,000 to 5,000 tests in total.

- Core data layer, about 3,900 tests in 140 files:
  - store actions and load migrations (`store-*`, `store-load-migrations`);
  - sync merge and conflicts, and the cloud, WebDAV and Dropbox backends;
  - SQLite and JSON codecs, backups and restore;
  - recurrence, dates and ICS;
  - quick-add parsing, search, filters, tag rules, task creation.
- Behavioral slices of the native host contract. These test the real Android write paths:
  - `native-host-contract-settings-sync`, `-recurrence-recovery`, `-task-save`, `-prepared-capture`, `-gtd-workflow`, `-token-replay`;
  - the bulk-action write tests.
  - Trim each file to its write and round-trip cases, and drop the label and layout assertions.
- Desktop:
  - `src/lib` (sync-service, attachment backends, notifications, local-data-watcher);
  - a thin smoke layer per main view.
- Android Kotlin unit tests (~743). Already modest, so keep them as is.

## Remove

### Phase 1: React Native app tests (~4,470 tests, zero risk)

The RN app is not shipped, so its tests are dead weight.

1. Delete every `*.test.ts(x)` under `apps/mobile`, including the `*.parity.test.tsx` capture harnesses.
2. In the root `package.json`, drop `--filter mobile test` from `test` and the mobile part of `test:perf`.
3. Keep `lint:mobile` and `typecheck:mobile` until phase 4 decides the folder's fate.

### Phase 2: Parity fixtures and replays (~700 tests, plus every frozen-fixture failure)

The RN app was the reference for these. Once it is gone, they only lock in old behavior.

1. Delete the 13 `*-parity.test.ts` files in core: `focus-derivation-parity`, `task-row-meta-parity`, `task-editor-schedule-parity`, and the rest.
2. Delete the 42 `*.fixtures.json` files (9.3 MB) and their `MINDWTR_CAPTURE_*` capture paths.
3. Delete the "replays every frozen ... scenario" test in each remaining file: menu-views-model, quick-capture-model, inbox-view-model, capture-modal, settings, inbox-view and list-views.
4. Remove the commit guard used by the capture harnesses.
5. Delete `packages/core/vitest.refreeze.*` if it still exists.

This also clears the 120 focus-derivation-parity baseline failures.

### Phase 3: UI-shape tests (~4,000 to 5,000 tests)

- Native host contract, 5,574 tests in total. Delete the files that only assert view JSON: labels, accessibility strings, paging windows, picker ordering, chip text. Keep the behavioral slices listed above.
- Core UI view models, ~800 tests (`*-model`, `*-view(s)`, `*-screen(s)`, `*-modal`, `*-picker`, `*-controls`, `*-layout`):
  - keep one test per model for its grouping and filtering logic;
  - drop the exact-shape snapshots.
- `i18n/locale-parity` (97 tests): replace with one script that checks every locale has the same keys. It currently fails on wording changes.
- Desktop `src/components/views` (1,640) and `src/components/Task` (615): cut to a smoke test per view plus the tests of real interaction logic (drag and drop, keyboard shortcuts, bulk select).

### Phase 4 (optional): decouple from `apps/mobile`

Deleting the RN tests leaves the folder, because other parts still depend on it:

- the Android build (`apps/android-native/android/app/build.gradle.kts:370-386`) reads its shortcuts plugin, widget layouts, `app.json` and widget images;
- `scripts/ci/build-android-native-release.sh:125` runs `apps/mobile/scripts/verify_foss_no_google_services.py`;
- `scripts/check-synced-field-parity.ts:81` checks the iOS CloudKit mapper;
- `bun-test.setup.ts:115,128` mocks react-native from `apps/mobile/node_modules`.

Moving these into `apps/android-native` lets you delete `apps/mobile` entirely. That also drops iOS, which only exists as the RN app. It also lets you retire RN-only CI workflows such as `promote-rn-play-testing.yml` and `release-ios-appstore.yml`. Keep this phase separate: it touches the build, not just tests.

## Order and checks

1. Commit plan 137 first. The current tests are what's checking the contexts-to-tags conversion.
2. Do one phase per commit, so any step can be reverted alone.
3. After each phase, run:
   - `bun run typecheck` and `bun run lint:all`;
   - the remaining core and desktop tests;
   - the Android unit tests: `./gradlew :app:testPlayDebugUnitTest` from `apps/android-native/android`.
4. After phase 3, use the desktop and Android builds for a day before deleting more.

## Expected result

| | Before | After |
|---|---|---|
| Tests | ~26,000 | ~4,000 to 6,000 |
| Full run | ~15 min plus refreezes | a few minutes |
| Frozen fixtures | 42 files, 9.3 MB, some commit-gated | none |
