# Fork roadmap

Decided 21 December 2026. Replaces plans 136 and 137, which stay in git history.

**Goal:** Things' calm and gestures, with full GTD underneath, for daily use on the Pixel 8a. The product definition is in [PRODUCT.md](../apps/android-native/PRODUCT.md).

## Decisions

1. **This is its own product.** Stop merging upstream whole. Pick only its sync, data-safety and security fixes, one at a time. Upstream still uses contexts, so check that each pick works with tags.
2. **Things for structure, sleek for style.** Things for iPhone decides hierarchy, density, navigation and gestures. The fork's sleek system decides colors, type, corners and the dock. Superlist is no longer a reference.
3. **Android first.** Desktop gets fixes only. React Native is dropped: no comparisons, no parity tests, no new work. Native iOS is out of scope.
4. **Contexts are tags.** There is one Tags picker. Existing contexts were converted, so nothing new should depend on contexts.

## Order of work

- [ ] **1. Consolidate.** Merge `perf/android-startup` into `design/sleek-system`, build, test, then move `main` there. The memory reading that once rose to 182 MB was repeated on December 21 with 5,000 tasks: 114 MB with the startup work, 129 MB without. Delete the merged branches and extra worktrees. Reinstall on the Pixel.
- [x] **2. Finish the test cleanup** in [plan 138](138-test-pruning.md), phases 1 to 3.
- [ ] **3. Use the app for a week without redesigning.** Write down what annoys you, by screen.
- [ ] **4. Fix what the week turned up**, most frequent annoyance first.

## Later, only if the week shows a need

- A single scrolling home with Today and Inbox one tap away.
- Things' lists (Today, This Evening, Upcoming, Anytime, Someday, Logbook). Define membership and ordering before changing screens. Never silently reinterpret task dates.
- Quick Find, with a visible search action as well as the gesture.
- Deleting `apps/mobile`. The Android build and some scripts still read files from it, and so does the native iOS build. Move what Android needs first ([plan 138](138-test-pruning.md), phase 4).

## Working rules

- `main` is what runs on the phone. Use one short-lived branch at a time, merge it, then delete it.
- Fix data loss, sync, startup and upgrade problems before any design work.
- When and Deadline stay independent: changing one never changes the other.
- Opening a task or editing its title never changes its status.
- Test with made-up data and sync off. Back up before any change that converts stored data.

## Build for the Pixel

From `apps/android-native/android`, with Java 17 and the Android SDK:

```sh
ANALYTICS_HEARTBEAT_DISABLED=1 ./gradlew :app:assemblePlayDebug -Pmindwtr.abis=arm64-v8a
adb -s SERIAL install -r app/build/outputs/apk/play/debug/app-play-debug.apk
```

This updates **Mindwtr Native Dev** (`tech.dongdongbh.mindwtr.nativeclient.dev`) in place and keeps its data. If the signature conflicts, stop. Do not uninstall the app, because that deletes its data.
