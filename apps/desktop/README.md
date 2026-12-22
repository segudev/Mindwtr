# Mac app

Tauri 2 (Rust) and React, on the shared core.

## Run and build

You need [Rust](https://rustup.rs/) and [Bun](https://bun.sh/). From the repository root:

```sh
bun install
bun run desktop:dev
bun run desktop:build
```

The build creates the ad-hoc signed `Mindwtr QA.app` in `src-tauri/target/release/bundle/macos/`. It has its own profile, `~/Library/Application Support/mindwtr-qa/`, and skips the production widget's shared container.

## Data

The production app keeps its data in `~/Library/Application Support/mindwtr/data/`: `mindwtr.db` is the working database, and `data.json` is the sync and backup snapshot.

## Sync

Settings > Sync offers a shared folder or the self-hosted server.

## Test

```sh
bun run test
cd src-tauri && cargo test
```
