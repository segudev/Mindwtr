import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { hostDevice } from './sync-harness.mjs';

test('Android first pages and continuation match a single larger read', async (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'mindwtr-window-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const database = join(dir, 'fixture.db');
    execFileSync(process.execPath, [resolve(import.meta.dirname, 'measure-startup-device.mjs'), 'fixture', '5000', database]);
    const host = await hostDevice({
        bundle: resolve(import.meta.dirname, '../android/app/src/main/assets/core-host.js'),
        name: 'windows', filesRoot: dir, database, automaticSync: false,
    });
    t.after(() => host.stop());
    assert.deepEqual(await host.call('boot', '', '', ''), {});
    await host.call('language', 'en', 'en-US');
    const focus = limit => host.call('focus', limit, '', '', '');
    const first = await focus(16);
    const section = first.sections.find(s => s.key === 'next');
    assert.equal(section.rows.length, 16);
    const more = await host.call('focusWindow', section.key, 16, 34, first.revision, '', '');
    const full = (await focus(50)).sections.find(s => s.key === section.key);
    assert.equal(section.total, full.total);
    assert.deepEqual([...section.rows, ...more.rows], full.rows);

    const inbox = (offset, limit, revision) => host.call('menuRead', 'inbox', JSON.stringify({ offset, limit, revision }));
    const page = await inbox(0, 16);
    assert.equal(page.items.length, 16);
    const next = await inbox(16, 50, page.revision);
    const all = await inbox(0, 66);
    assert.equal(page.total, all.total);
    assert.deepEqual([...page.items, ...next.items], all.items);
});
