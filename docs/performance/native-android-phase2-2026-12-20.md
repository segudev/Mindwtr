# Android first pages and task edits on Pixel 8a, 2026-12-20

## Scope

Android no longer requests an unused 50-row Inbox projection at the end of activation. The shared store still loads and verifies every record before writes. Limiting the UI response does not reduce the number of records that the store validates.

The first Focus read requests up to 16 tasks per section. The first unselected Inbox page requests 16 items. Inbox continues in 50-item windows. Focus expands incomplete visible sections after the first frame and on opening a folded section. Folded rows are excluded from long-press menu reads. When the saved route is Inbox, startup reads Inbox directly instead of preparing Focus and then switching tabs.

Calendar, Board and Mind Sweep initialize on demand. Startup prompts wait for the first draw with a timeout fallback. On ordinary task edits the visible tab refreshes. Opening Home refreshes projects for its pinned list. Search, open projects, menu screens, stale writes, sync, and unknown operations keep their broader refresh paths.

## Protocol

The control is the saved Phase 1 Play benchmark APK. The candidate uses the same ARM64 build settings, R8, device and isolated benchmark package. The 5,000-task synthetic fixture contains 1,000 Inbox tasks and 1,000 Next Actions. Next Actions starts folded. Each build was seeded separately, with sync off. The control ran first.

The startup harness ran five cold and five warm launches of the default screen, then five cold launches after switching to Inbox. Timings use Android's fully drawn event. For scrolling, each run started at the top of Inbox, reset Android frame statistics and applied five 220 ms upward swipes, separated by a one-second pause. The comparison uses one scroll sequence per build. Small differences in these samples are inconclusive.

## Correctness checks

- The host integration test compares the 16-item first page and its continuation with an uninterrupted larger read for both Focus and Inbox. The test also checks that Android activation returns no unused task rows.
- The benchmark variant counts initial row compositions and recompositions with Compose SideEffect. The counters contain no task data.
- The Android unit suite covers refresh selection, fallback paths, and inclusion of row menus when a folded section reopens.
- An intermediate build completed synthetic task 505 in a scrolled Inbox. The row disappeared, the following task moved into place, and the total was 999 on restart.
- The broader boot checks stop on an existing SchedulePicker.kt date formatting rule. The picker uses SimpleDateFormat for calendar headings. Later gates remain unverified.

Run the host checks after building the Android bundle from the repository root.

```sh
node --test apps/android-native/scripts/locale-assets.test.mjs apps/android-native/scripts/startup-windows.test.mjs
bun run tsc --noEmit -p apps/android-native/tsconfig.host.json
```

## Results

Pixel 8a, 5,000-task fixture, medians of five launches. Times in ms to fully drawn.

| Metric | Phase 1 control | Phase 2 | Change |
|---|---:|---:|---:|
| Cold start, default screen | 513 | 491 | -4% |
| Warm start | 88 | 79 | -10% |
| Cold start, restored Inbox | 599 | 480 | -20% |
| Cold first frame (TotalTime) | 134 | 136 | flat |
| Inbox scroll, frames / janky / p95 | 369 / 4 / 14 ms | 362 / 4 / 13 ms | flat |
| Benchmark APK | 16,050,224 B | 16,050,204 B | flat |

Raw fully drawn samples:

- Control cold: 560, 522, 508, 513, 505. Warm: 89, 78, 88, 89, 67. Inbox: 580, 610, 599, 597, 602.
- Phase 2 cold: 504, 491, 487, 526, 489. Warm: 75, 76, 81, 83, 79. Inbox: 480, 490, 464, 470, 480.

The restored Inbox launch shows the only clear gain, from reading Inbox directly instead of preparing Focus first. The default-screen differences fall within the spread of the control samples.

One `dumpsys meminfo` snapshot, 8 s after launch, read 139 MB PSS for the control and 182 MB for Phase 2. This is a single unrepeated sample, taken while Phase 2 may still be expanding Focus sections after the first frame. Repeat it before drawing any conclusion.

The first Phase 2 timing run was interrupted when the phone locked. Those samples were discarded and the run was repeated in full.
