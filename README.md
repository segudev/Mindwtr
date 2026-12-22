# Mindwtr (personal fork)

A Getting Things Done app for one person: a Mac app, an Android app, and the sync server between them. English only.

Forked from [dongdongbh/Mindwtr](https://github.com/dongdongbh/Mindwtr) and kept as its own product. Goals, decisions and order of work are in the [roadmap](plans/ROADMAP.md).

## What is here

| Folder | Contents |
| --- | --- |
| [`packages/core`](packages/core) | Shared TypeScript core: tasks, recurrence, storage, sync |
| [`apps/desktop`](apps/desktop) | Mac app (Tauri, React) |
| [`apps/android-native`](apps/android-native) | Android app (Kotlin, Jetpack Compose, core in QuickJS) |
| [`apps/cloud`](apps/cloud) | Self-hosted sync server, with its [Docker setup](docker/README.md) |
| [`apps/mcp-server`](apps/mcp-server) | MCP server that gives Claude access to tasks |

Sync goes through the self-hosted server or a shared folder. See [Architecture](docs/ARCHITECTURE.md).

## Commands

```sh
bun install
bun run desktop:dev      # Mac app in development
bun run desktop:build    # Mindwtr QA.app
bun run native:test      # Android unit tests
bun run typecheck
bun run lint
bun run test
bun run schema:check     # synced fields agree across core, SQLite, Rust, cloud and MCP
```

To build and install the Android app, see the [roadmap](plans/ROADMAP.md#build-for-the-pixel).

## Removed features

The tag `before-big-cleanup-20261221` holds everything from before the cleanup: the iOS app, Windows and Linux, the React Native app, translations, AI assistant, dictation, imports from other apps, email capture, Obsidian view, and the Dropbox, WebDAV and iCloud backends. The tag `ios-native-last` marks the same commit, as the starting point for an iPad build.

```sh
git show before-big-cleanup-20261221:PATH
git checkout before-big-cleanup-20261221 -- PATH
```

## License

[AGPL-3.0](LICENSE), as upstream.
