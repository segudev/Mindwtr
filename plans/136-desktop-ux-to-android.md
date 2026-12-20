# Android first — Pixel 8a and Things for iPhone

## Priorities from 14 December 2026

Personal use on the Pixel 8a comes first. Pause desktop polish and broader Phase 5 release work while the core phone experience is redesigned. Fix data loss, sync, startup or upgrade problems immediately. **Things on iPhone is the design reference** for hierarchy, density, navigation and gestures. Preserve Android Back, edge-to-edge insets, TalkBack, the system keyboard and accessible alternatives to gestures.

The current native APK is the baseline for feedback. It contains the fork's Android work through milestone 3. The desktop Phase 4 changes are separate. A working feature still needs visual and interaction review on the phone.

### P0 — Get the current build onto the Pixel

- Build the native Compose app from `apps/android-native/android` with Java 17 and the Android SDK. Run `ANALYTICS_HEARTBEAT_DISABLED=1 ./gradlew :app:assemblePlayDebug -Pmindwtr.abis=arm64-v8a`. The output is `app/build/outputs/apk/play/debug/app-play-debug.apk`. Verify with `apksigner verify`.
- **Mindwtr Native Dev** uses `tech.dongdongbh.mindwtr.nativeclient.dev`. Keep the regular app installed. Transfer privately and open the APK on the Pixel, or target the physical device explicitly with `adb -s SERIAL install -r APK_PATH`. Keep the same signing key for updates. On a signature conflict, stop and identify the installed package before changing anything.
- First run with sync off. Capture a test task with the keyboard open, schedule it, reopen after process restart, complete it, and verify it once in history. Record issues with the device's actual font size and navigation mode. A signed development build is for evaluation. Before using personal data, verify backup and restore, test a disposable sync round trip and prepare a non-debuggable personal build with a stable signing identity. Keep the existing app as fallback.

### P1 — Redesign the daily flow first

1. **Capture and edit without mode switches.** Prioritize title, notes, date and project in the [native + sheet](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/CaptureScreen.kt). Start typing immediately. Offer When and Deadline separately. Put less frequent choices behind More without clearing focus. Back or tapping outside submits a titled draft. Keep explicit cancellation, one-line syntax, voice, multiline paste and repeated entry.
   - Give capture about half the phone screen by default. Keep the star, one project/area picker and up to three frequent contexts visible. Suggest the last eligible destination without assigning it. Reserve More for priority, deadline time and syntax help. Check that Cancel clears selections and a new draft respects the current list.
   - Opening a writable task should put its fields directly under the user's fingers. Back commits pending changes. Keep an explicit discard escape hatch, retry errors and never make an archived project writable. Preview is optional.
   - Android Share should open one editable draft with the sender’s title or a short local fallback, the full URL or remaining text in notes, and readable files attached. Keep Back to add and Cancel to discard. On Pixel, test Chrome, a screenshot, and multiple images with a caption. Reopen the task to verify that attachments survive after the sending app closes.
   - Before changing navigation, test a one-line save, a longer title with notes and a project, independent dates, and two consecutive saves on the Pixel 8a. Check cursor position, data after reopening, keyboard overlap and accidental duplicates. Compare against Things for iPhone with the keyboard visible. Review widget/share entry separately.
2. **Main lists → Today → Inbox.** Start in [MainActivity.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/MainActivity.kt), [FocusScreen.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/FocusScreen.kt) and [InboxScreen.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/InboxScreen.kt). Prototype a single scrolling home with primary lists above areas and projects. Make Today and Inbox one tap away. Preserve access to Mindwtr-specific views, saved searches, notifications and widget routes. Back returns to the previous scroll position.
3. **Rows and completion.** Tune [TaskRowView.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/TaskRowView.kt) and theme tokens together. Use a clear title hierarchy, quiet project context, restrained date markers and a separate completion target. Check long titles, overdue tasks, subtasks, recurring items, empty lists and completion undo. Compare the same populated screens with Things on iPhone before propagating the row.
4. **Review on Pixel before expanding scope.** Compare screenshots and short interactions against the iPhone reference for spacing, text hierarchy, motion, reachability and number of taps. Verify capture, edit, schedule, complete and undo with the keyboard open and after relaunch. Check dark mode, large text, reduced motion and spoken TalkBack. Record findings by screen and fix daily friction before P2.

### P2 — Planning, projects and discovery

- Compare [Things list behavior](https://culturedcode.com/things/support/articles/4001304/) with existing Focus, Calendar, status and History rules. Cover Today / This Evening, Upcoming, Anytime, Someday and Logbook. Define membership, ordering and overdue behavior in shared fixtures before changing routes. Do not silently reinterpret task dates.
- Add [Quick Find](https://culturedcode.com/things/support/articles/2803584/) with pull-down and a visible search action. Search lists, areas, projects, tags and tasks. Verify Back, scroll restoration and conflicts with refresh.
- Refine project headings, area hierarchy, filtering, multi-select and [touch gestures](https://culturedcode.com/things/support/articles/2803582/). Give Move, schedule and reorder visible alternatives. Finish project pin, icon and color editing and verify a disposable sync round trip. Keep other Mindwtr features reachable through secondary navigation.

Develop each slice in Kotlin/Compose first for the shipping client. Keep React Native comparisons and regression coverage for shared behavior. Reuse shared core logic for task mutations, labels and settings. Desktop tests provide behavioral checks. The iPhone experience determines the phone layout.

## Prior implementation and evidence

### Baseline on 13 December 2026

The fork now tracks the [compact desktop interface](../apps/desktop/src/components/things/) and its [regression tests](../e2e/qa-things-desktop.spec.ts). Both Android clients include the Inbox, scheduling and capture changes from milestones 1–3. The project lists also display the desktop pin, icon and color. The More sheet and editing project appearance on Android remain open under P1 and P2.

The integration branch combines the fork baseline at `a08f6d632` with [1.4.0](../docs/release-notes/1.4.0.md) and upstream's MCP packaging fix at `726520c1b`. From 1.4.0, the [stable workflow](../.github/workflows/release.yml) selects native Android and iOS builds. The [release-candidate workflow](../.github/workflows/release-rc.yml) also uses native Android for both standard and FOSS builds. The [version check](../scripts/ci/rn-release-allowed.sh) limits React Native releases to versions before 1.4.0.

### Phase 3 verification on 13 December 2026

On a Pixel 8 emulator running Android 16, both development builds captured a fictional task, applied a context and project, and restored the original fields after a discarded edit. Filtering by Home left the global filter on All areas. Selecting two Inbox tasks and leaving selection mode completed neither. After reopening the scheduled tasks, both clients showed a 14 December start and a 16 December deadline. Each task appeared in completed search results after one completion.

Both clients shared recent choices between capture and edit. Dark mode and enlarged text exposed clipping in the React Native title suggestions. Both options were fully visible after the fix. The accessibility tree exposed the three discard-dialog actions and exact dates. Spoken TalkBack output and interaction with a visible software keyboard still need a device check. The emulator used a test input method with the keyboard hidden.

The desktop project pin test produced a fictional Trip to Japan project. Two isolated sync cycles with appearance sync enabled preserved its pin, plane icon and `#f43f5e` color. The React Native row and Compose project parser consumed the resulting data in tests. No live sync provider was connected. P2 still needs an Android edit synced back to desktop.

### Desktop references

The merged [Inbox tests](../e2e/inbox-things.spec.ts), [task-card tests](../e2e/things-task-card.spec.ts), [project pin tests](../e2e/project-pins.spec.ts) and [select tests](../e2e/desktop-select.spec.ts) cover existing behavior. They cover area pills, smart title suggestions, a lighter row, completion feedback, distinct start dates and deadlines, project identity and consistent menus.

The local QA build goes further with Today, Upcoming, Anytime and Logbook, Quick Find, a project/area hierarchy, tag filtering, and heading and checklist actions. Its list rules change which tasks appear. For example, QA Upcoming chooses the earliest future start or due day, while a task explicitly focused for today can appear in Today without either date. Compare these cases during P2.

### Earlier milestones 1–3

| Milestone | Android experience | Acceptance check |
| --- | --- | --- |
| **1. Inbox and task rows** | Use mobile theme tokens for title, secondary text, selected surface, dividers and urgency. Put the title first, keep project/context and deadline scannable, and expose an explicit completion control where completion is valid. Keep row tap for opening, long-press for selection where supported, and the existing status-specific swipe actions. Put Process Inbox and Mind Sweep beside the heading when space permits. Offer All and area filters, plus Newest, Oldest and Priority when enabled. Keep advanced and bulk actions reachable. | On a phone, capture from **+**, open from the title, complete once from the control, and select multiple tasks without completing any. Show checked feedback on success and a recoverable row on failed save. Start with All areas. Filtering the visible list leaves the global area setting intact, and the Process Inbox label accurately describes the queue it will open. |
| **2. Scheduling and editing** | Give **When** and **Deadline** separate controls in the existing editor. Put title, notes and commonly used fields first, with the full editor reachable. Use the existing mobile date/time pickers and show the exact localized date on tap and in TalkBack. Use the [core date formatter](../packages/core/src/task-schedule-display.ts) for the relative label. | Save a start date and a different deadline, clear each independently on a simple task, and verify both after reopening. Cover date-only, timed, linked relative starts, recurring tasks, Someday transitions and the last Sunday of the month. Back, rotation, and keyboard dismissal follow existing draft behavior. |
| **3. Capture, suggestions and menus** | Keep the center capture action, Add another, and voice/share entry points. Retire Save & edit and text-file import from native capture. Add recent-first title suggestions to capture and edit. Make candidates tappable above the keyboard. Use the same selected state, labels and dismissal behavior in mobile sheets for tags, projects and status. Reuse the desktop ranking rules with device-local recents. | Choose a recent context and a project, save, reopen, and check the title and structured fields. Cancel leaves the task untouched. Repeat with the keyboard open, a long translated label, and TalkBack. |

## Where to make the changes

| Surface | React Native | Compose |
| --- | --- | --- |
| Theme, Inbox and rows | [Theme token resolver](../apps/mobile/hooks/use-theme-tokens.ts), [Inbox](../apps/mobile/app/%28drawer%29/%28tabs%29/inbox.tsx), [swipeable task item](../apps/mobile/components/swipeable-task-item.tsx) | [Theme.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/Theme.kt), [InboxScreen.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/InboxScreen.kt), [TaskRowView.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/TaskRowView.kt) |
| Capture and edit | [Quick capture sheet](../apps/mobile/components/quick-capture-sheet.tsx), [schedule fields](../apps/mobile/components/task-edit/TaskEditScheduleField.tsx) | [CaptureScreen.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/CaptureScreen.kt), [TaskEditor.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/TaskEditor.kt) |
| Navigation and projects | [Tabs and More sheet](../apps/mobile/app/%28drawer%29/%28tabs%29/_layout.tsx), [project list model](../apps/mobile/components/projects-screen/project-list-model.ts) | [MoreSheet.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/MoreSheet.kt), [ProjectsScreen.kt](../apps/android-native/android/app/src/main/java/tech/dongdongbh/mindwtr/pilot/ProjectsScreen.kt) |

## Verification and rollout

1. **Record the current phone baseline.** Use isolated development builds with sync off and one fictional dataset on both clients. Include an unassigned Inbox task, an area-owned task, a project task with a checklist, a recurring task and an overdue task. Capture the same Inbox in desktop, React Native and Compose. Use a disposable sync destination for the P2 round trip.
2. **Verify each slice.** Extend the existing [Inbox](../packages/core/src/inbox-view-parity.fixtures.json), [row metadata](../packages/core/src/task-row-meta-parity.fixtures.json) and [schedule](../packages/core/src/task-editor-schedule-parity.fixtures.json) fixtures where outcomes change. Run the affected mobile tests, core/mobile/native-host typechecks and Android device checks. Compare screenshots and perform the actions on a compact phone, in an expanded window and at large font scale. Check light/dark contrast, TalkBack action names, reduced motion and keyboard reachability. Compare long-list scrolling against the baseline using the existing large-store workload.
3. **Review the Inbox before expanding the row.** Put the two Android builds side by side for the capture → open → schedule → complete flow. Once accepted, apply the row to Focus and project lists, keeping their own status controls and selection behavior. Exercise the existing native release-candidate upgrade checks with disposable data before promoting a build through its normal channel.
