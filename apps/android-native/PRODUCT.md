# Product

<!-- impeccable:product-schema 1 -->

## Platform

android

## Users

One primary user: the fork's owner, running their own Getting Things Done practice on a Pixel 8a every day. The phone is where tasks get captured, scheduled, completed and reviewed between other activities, often one-handed and with the keyboard open. The fork is its own product. It takes sync, data-safety and security fixes from upstream Mindwtr, but does not follow upstream's design or serve its wider audience.

## Product Purpose

Mindwtr is a free GTD to-do app ("Get everything out of your head"). This app is its native Android client (Kotlin and Jetpack Compose), shipping since 1.4.0 and replacing the old React Native app. Success means the daily loop (capture, edit, schedule, complete, undo, review) is fast and frictionless on the Pixel 8a, with no data loss across process death, sync and upgrades.

## Positioning

Things for iPhone's calm hierarchy, density and gestures, combined with full GTD: tags, Waiting, Someday, the Weekly Review, Mind Sweep and Inbox processing, all working offline with no account. Things has no review ritual; upstream Mindwtr has the GTD depth but not the phone polish.

## Operating Context

- Device: Pixel 8a, Android gesture or button navigation, real font size settings, edge-to-edge.
- Entry points beyond the app: share sheet, widgets, app shortcuts, capture intent, assistant notes, deep links.
- Sync with the user's desktop Mindwtr (the fork's compact desktop interface in `apps/desktop/src/components/things/`). Desktop follows the same list rules, defined once in core.
- Reference app for comparison: Things for iPhone, side by side with the same populated screens.

## Capabilities and Constraints

- Every mutation, label and setting goes through the shared TypeScript core hosted in QuickJS (ADR 0028, ADR 0029). Every on-screen word comes from core's string map; the app does not invent copy.
- `Theme.kt` is the only file with colors; icons live in `Icons.kt`; the task row is `TaskRowView.kt`.
- Release builds keep the production identity (`tech.dongdongbh.mindwtr`) so they install over 1.3.x with data kept. The dev variant (`.nativeclient.dev`) has its own database and sits next to the store app.
- Durability is non-negotiable: pending captures and commands are written to disk before the call and replayed after process death. Data loss, sync, startup and upgrade problems are fixed before any design work.
- The sidebar is Things-minimal: Inbox; Today, Upcoming, Anytime, Someday; Archive, Trash; then projects. Today replaces Focus. Waiting, Review and Calendar stay in the app but are off the sidebar; Waiting and saved searches open from Quick Find. Reference, Board and the Contexts screen are removed; a tag opens a tag search.
- One Tags picker. Contexts were converted to tags; nothing new depends on contexts.
- Things parity is the current goal: home as root screen, Today, This Evening, Upcoming, Anytime, Someday, Archive (Things' Logbook) and Quick Find, without reinterpreting task dates. Rules and order of work are in `plans/139-things-parity.md`.

## Brand Commitments

- Name: Mindwtr. Tagline: "Get everything out of your head." App icon: `apps/desktop/src-tauri/icons/icon.png`.
- Things for iPhone is the binding reference for hierarchy, density, navigation and gestures. Mindwtr's GTD model and views are kept.
- The fork's sleek system is the binding reference for colors, type, corners and the sidebar. There is no third reference.

## Evidence on Hand

- Roadmap and priorities: `plans/ROADMAP.md`.
- Desktop comparison against Things for Mac: `docs/testing/things-mac-interaction-register.md`.
- Build and layout: `apps/android-native/README.md`.
- No user research, analytics or testimonials for the fork; do not fabricate them.

## Product Principles

1. Daily flow first: capture, edit, schedule and complete beat breadth of features.
2. Never lose a word: durability and undo come before speed or polish.
3. Calm surface, deep system: Things-level restraint on the primary screens, GTD depth one step away.
4. Every gesture has a visible, accessible alternative.
5. Core owns behavior and copy; the app owns layout and interaction.

## Accessibility & Inclusion

Preserve Android Back (returning to the previous scroll position), edge-to-edge insets, TalkBack labels and custom actions, the system keyboard, large text and reduced motion. Check dark mode on every changed screen.
