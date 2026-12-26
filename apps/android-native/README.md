# Android app

Kotlin and Jetpack Compose. The app runs `packages/core` in-process in QuickJS ([ADR 0029](../../docs/adr/0029-native-clients-host-the-typescript-core.md)). Core owns data, rules, labels and settings. Kotlin draws the screens and handles SQLite, files, network, notifications, background work and widgets. The product definition is in [PRODUCT.md](PRODUCT.md).

## Build

You need Bun, Node.js, JDK 17, and the Android SDK (`compileSdk` 36) with `ndk;27.1.12297006` and `cmake;3.22.1`.

```sh
bun install --frozen-lockfile
cd apps/android-native/android
./gradlew :app:assembleDebug -Pmindwtr.abis=arm64-v8a
```

The APK is `app/build/outputs/apk/debug/app-debug.apk`. Gradle builds the core bundle first with `scripts/build-bundle.mjs`, then compiles it to bytecode.

There are three build types:

| Build | Application ID | Use |
| --- | --- | --- |
| debug | `tech.dongdongbh.mindwtr.nativeclient.dev` | Development. It uses about three times the memory of `phone` |
| phone | `tech.dongdongbh.mindwtr.nativeclient.dev` | "Exploration" for daily use, optimized like a release |
| release | `tech.dongdongbh.mindwtr` | Needs a release key |

`./gradlew :app:assemblePhone -Pmindwtr.abis=arm64-v8a` makes `app/build/outputs/apk/phone/app-phone.apk`. It has the same application ID and key as debug, so `adb install -r` puts it over the debug build and keeps the data.

Measure memory on `phone`, never on debug. Add `-Pmindwtr.idSuffix=.test` to install a copy with its own data (`tech.dongdongbh.mindwtr.test.phone`). Then open the app, wait 15 seconds, and read `TOTAL PSS` from `adb shell dumpsys meminfo tech.dongdongbh.mindwtr.test.phone`.

Do not change the debug application ID, its signing key, or the names of its database and private files. The app on the phone would lose its data. If an install reports a signature conflict, do not uninstall the app.

## Test

```sh
./gradlew :app:testDebugUnitTest :widget:testDebugUnitTest
bun test ./apps/android-native/bundle
```

Run the second command from the repository root.

## Where things are

- `bundle/host-entry.ts`: functions Kotlin can call on core. Kotlin calls them by name, so renaming one needs a change on both sides.
- `android/app/src/main`: the app. `Theme.kt` is the only file with colors, and icons are in `Icons.kt`.
- `android/widget`: home-screen widgets.
- `version.properties`: version name and code.
- `design`: design sources.

Every write is saved to disk before core runs it, and sent again after process death. Keep this for any new command.
