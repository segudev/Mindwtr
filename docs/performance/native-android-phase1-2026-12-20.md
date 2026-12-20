# Android packaging and startup on Pixel 8a, 2026-12-20

The optimized ARM64 benchmark APK is 9.1% smaller. The five-run samples give limited evidence for a startup improvement. Cold first content moved by 8 ms while the first frame took 10 ms longer.

## Measurement

Compared commit `39c3cd911` with the Phase 1 worktree on one Pixel 8a. Both Play benchmark builds used R8, ARM64 only, the same debug signing key and the isolated benchmark application ID. Only the optimized build used resource shrinking. A separate debuggable seed build loaded the same synthetic `mixed-v1-5000-994947b1ce62f480` database before each run. No sync was configured.

Used `apps/android-native/scripts/measure-startup-device.mjs` with the fixture, seed and run commands. Each build got a first launch and eight seconds to settle before the memory sample. The timing run used `5 cold,warm verify`, with one unmeasured launch per mode. Thermal status was zero before and after each run. All samples were valid. The baseline ran first, so device state and run order may affect these small differences.

| Metric | Baseline | Phase 1 |
| --- | ---: | ---: |
| Benchmark APK, bytes | 17,653,119 | 16,050,224 |
| JavaScript source, uncompressed bytes | 11,455,783 | 4,985,034 |
| QuickJS container, uncompressed bytes | 10,046,682 | 6,622,213 |
| Cold first frame, median ms | 123 | 133 |
| Cold first content, median ms | 523 | 515 |
| Warm first content, median ms | 89 | 79 |
| Process PSS after first launch, KiB | 217,828 | 181,679 |

PSS is one `dumpsys meminfo` sample per build without a forced GC. It includes temporary allocations and shared memory. A repeated soak would be needed to estimate retained memory.

| First content in ms | Baseline samples | Phase 1 samples |
| --- | --- | --- |
| Cold | 539, 533, 519, 523, 522 | 515, 511, 519, 519, 514 |
| Warm | 89, 73, 96, 75, 98 | 88, 79, 72, 75, 90 |

## What changed

- Release builds inherit the same optimizer settings tested by the benchmark. The ARM64 build uses the existing `-Pmindwtr.abis=arm64-v8a` option. Universal builds remain available.
- English stays in the bundle. The other 23 dictionaries ship offline as JSON assets. The shared loader reads them on demand. On the optimized benchmark APK the dictionaries account for 1,225,768 compressed bytes.
- The device streams the checked bytecode payload into one buffer. The original build logged a successful recompilation comparison on first launch and cache hits afterward. The optimized build reported shipped bytecode across cold launches. Failed bytecode loads still fall back to source.

## Verification

The locale comparison test loaded every supported language, compared the resulting dictionaries with the shared loader and checked that a second request reused the cached dictionary. Bundle verification passed.

All 820 Play benchmark seed unit tests passed on macOS with a canonical temporary directory. Two attachment installer assertions compare paths literally, so the default symlinked temporary directory caused failures on the first run.

```sh
cd apps/android-native/android
JAVA_TOOL_OPTIONS="-Djava.io.tmpdir=$(realpath "$TMPDIR")" ./gradlew -Pmindwtr.abis=arm64-v8a :app:testPlayBenchmarkSeedUnitTest
```

The separate boot gate stops at `scripts/check-boot-gates.mjs:1097`. The unchanged `InboxViewModel.kt` has 10 anonymous `perform` calls and the gate expects 11. Later assertions were not reached.

The unsigned Play release APK built successfully with release lint and contains only ARM64 native libraries. Its size is 16,046,016 bytes (15.30 MiB). Both the release and benchmark APKs contain all 23 external dictionaries.
