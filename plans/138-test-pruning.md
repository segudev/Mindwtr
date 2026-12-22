# 138 - Test pruning

Status: done on 22 December 2026, together with the removal of unused features.

What stays: tests that protect data. They cover the store, sync and merge, SQLite and JSON codecs, backups, recurrence, the cloud server, the MCP server, and the Android unit tests.

What went: React Native tests, parity fixtures, UI-shape tests, and tests of removed features. Do not add tests that only freeze labels, layout or view JSON.

The original plan is in git history, at the tag `before-big-cleanup-20261221`.
