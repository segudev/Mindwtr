import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openScratchSqlite } from './scratch-sqlite';
import { SqliteAdapter } from './sqlite-adapter';
import type { AppData, Task } from './types';


const AT = '2026-10-27T10:00:00.000Z';
const directories: string[] = [];
afterEach(() => { vi.restoreAllMocks(); for (const dir of directories.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const library = (count: number): AppData => ({
    tasks: Array.from({ length: count }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, status: i % 3 ? 'next' : 'inbox', tags: ['#a'], contexts: [],
        createdAt: AT, updatedAt: AT, rev: 1, revBy: 'device', pushCount: 0 } as Task)),
    projects: [], sections: [], areas: [], people: [], settings: { deviceId: 'device' },
});

const cold = async (data: AppData) => {
    const dir = mkdtempSync(join(tmpdir(), 'warm-adapter-')); directories.push(dir);
    const file = join(dir, 'warm.sqlite');
    const first = openScratchSqlite(file);
    await new SqliteAdapter(first.client).saveData(data);
    first.close();
    const sql = openScratchSqlite(file);
    const adapter = new SqliteAdapter(sql.client, { rejectConcurrentWrites: true });
    const read = await adapter.getData();
    return { sql, adapter, read };
};
const rows = async (sql: ReturnType<typeof openScratchSqlite>) => JSON.stringify(await sql.client.all('SELECT * FROM tasks ORDER BY id'));
const warmAll = (adapter: SqliteAdapter, tasks: readonly Task[], slice = 50) => {
    const byId = new Map(tasks.map((task) => [task.id, task]));
    let slices = 1;
    while (!adapter.warmReadFingerprints(slice, byId)) slices += 1;
    return slices;
};
const stringifiesDuring = async (work: () => Promise<void>) => {
    const spy = vi.spyOn(JSON, 'stringify');
    await work();
    const calls = spy.mock.calls.length;
    spy.mockRestore();
    return calls;
};
const change = (read: AppData): AppData => ({ ...read, tasks: read.tasks.map((task) => task.id === 't5' ? { ...task, title: 'Changed' } : task) });

describe('warming the first save\'s task rows', () => {
    it('leaves the first save no row to build, and it writes what an unwarmed save writes', async () => {
        const data = library(300);
        const plain = await cold(data);
        const warm = await cold(data);
        try {
            const unwarmed = await stringifiesDuring(() => plain.adapter.saveData(change(plain.read)));
            warmAll(warm.adapter, warm.read.tasks);
            const next = change(warm.read);
            const warmed = await stringifiesDuring(() => warm.adapter.saveData(next));

            expect(unwarmed).toBeGreaterThanOrEqual(600);
            expect(warmed).toBeLessThanOrEqual(unwarmed - 290);
            expect(await rows(warm.sql)).toBe(await rows(plain.sql));
        } finally { plain.sql.close(); warm.sql.close(); }
    });

    it('rebuilds a task edited after the warm, never serving its old row', async () => {
        const { sql, adapter, read } = await cold(library(40));
        try {
            warmAll(adapter, read.tasks);
            await adapter.saveData({ ...read, tasks: read.tasks.map((task) => task.id === 't7' ? { ...task, title: 'Edited after warm', rev: 2 } : task) });
            expect(await sql.client.all('SELECT title, rev FROM tasks WHERE id = ?', ['t7'])).toEqual([{ title: 'Edited after warm', rev: 2 }]);
        } finally { sql.close(); }
    });
});


describe('warming the first save\'s read fingerprints', () => {
    it('leaves the first save almost no fingerprint work, and it writes what an unwarmed save writes', async () => {
        const data = library(300);
        const plain = await cold(data);
        const warm = await cold(data);
        try {
            const unwarmed = await stringifiesDuring(() => plain.adapter.saveData(change(plain.read)));
            warmAll(warm.adapter, warm.read.tasks);
            const next = change(warm.read);
            const warmed = await stringifiesDuring(() => warm.adapter.saveData(next));
            expect(unwarmed).toBeGreaterThanOrEqual(600);
            expect(warmed).toBeLessThan(40);
            expect(await rows(warm.sql)).toBe(await rows(plain.sql));
        } finally { plain.sql.close(); warm.sql.close(); }
    });

    it('leaves the warmed fingerprints unused once a write ran after the read', async () => {
        const { sql, adapter, read } = await cold(library(40));
        try {
            warmAll(adapter, read.tasks);
            await adapter.saveTask({ ...read.tasks[3], title: 'Written in between', rev: 2 });
            await adapter.saveData({ ...read, tasks: read.tasks.map((task) => task.id === 't3' ? { ...task, title: 'Saved after', rev: 3 } : task) });
            expect(await sql.client.all('SELECT title, rev FROM tasks WHERE id = ?', ['t3'])).toEqual([{ title: 'Saved after', rev: 3 }]);
            expect(await sql.client.all('SELECT COUNT(*) AS c FROM tasks')).toEqual([{ c: 40 }]);
        } finally { sql.close(); }
    });

    it('writes exactly what an unwarmed save writes when a raw caller edited its read objects in place after the warm', async () => {
        const data = library(60);
        const plainDb = await cold(data);
        const warmDb = await cold(data);
        try {

            const plain = await plainDb.adapter.getData({ rawTasks: true });
            const warm = await warmDb.adapter.getData({ rawTasks: true });
            warmAll(warmDb.adapter, warm.tasks);
            for (const read of [plain, warm]) {
                read.tasks[1].title = 'Edited in place';
                read.tasks[2].tags = ['#edited'];
                read.tasks.splice(4, 1);
            }
            await plainDb.adapter.saveData(plain);
            await warmDb.adapter.saveData(warm);
            expect(await rows(warmDb.sql)).toBe(await rows(plainDb.sql));
            expect(await warmDb.sql.client.all('SELECT title FROM tasks WHERE id = ?', ['t1'])).toEqual([{ title: 'Edited in place' }]);
        } finally { plainDb.sql.close(); warmDb.sql.close(); }
    });
});


describe('the warmed read fingerprints are used only for the same read with no write since', () => {
    const title = async (sql: ReturnType<typeof openScratchSqlite>) => (await sql.client.all<{ title: string }>('SELECT title FROM tasks WHERE id = ?', ['t3']))[0].title;

    it('ignores them after this adapter wrote between the warm and the save (writesStarted)', async () => {
        const { sql, adapter, read } = await cold(library(10));
        try {
            while (!adapter.warmReadFingerprints(3)) {                   }
            await adapter.saveTask({ ...read.tasks[3], title: 'B' });

            await adapter.saveData(read);
            expect(await title(sql)).toBe('Task 3');
        } finally { sql.close(); }
    });

    it('ignores them for a newer read, after another connection committed (the read object)', async () => {
        const data = library(10);
        const dir = mkdtempSync(join(tmpdir(), 'warm-guard-')); directories.push(dir);
        const file = join(dir, 'guard.sqlite');
        const first = openScratchSqlite(file);
        await new SqliteAdapter(first.client).saveData(data);
        first.close();
        const sql = openScratchSqlite(file);
        const adapter = new SqliteAdapter(sql.client, { rejectConcurrentWrites: true });
        try {
            const read = await adapter.getData();
            while (!adapter.warmReadFingerprints(3)) {                   }
            const other = openScratchSqlite(file);
            await other.client.run('UPDATE tasks SET title = ? WHERE id = ?', ['B', 't3']);
            other.close();
            await adapter.getData();
            await adapter.saveData(read);
            expect(await title(sql)).toBe('Task 3');
        } finally { sql.close(); }
    });

    it('fills every table the save compares (tasks, projects, sections, areas, people, saved filters) as a recompute does', async () => {
        const six = (): AppData => ({
            ...library(30),
            projects: [{ id: 'p1', title: 'Project', status: 'active', color: '#123456', order: 0, tagIds: [], createdAt: AT, updatedAt: AT }],
            sections: [{ id: 's1', projectId: 'p1', title: 'Section', order: 0, createdAt: AT, updatedAt: AT }],
            areas: [{ id: 'a1', name: 'Area', order: 0, createdAt: AT, updatedAt: AT }],
            people: [{ id: 'u1', name: 'Person', createdAt: AT, updatedAt: AT }],
            settings: { deviceId: 'device', savedFilters: [{ id: 'f1', name: 'Filter', view: 'tasks', criteria: { tags: ['#a'] }, createdAt: AT, updatedAt: AT }] },
        } as AppData);
        const plain = await cold(six());
        const warm = await cold(six());
        const all = async (sql: ReturnType<typeof openScratchSqlite>) => JSON.stringify(await Promise.all(['tasks', 'projects', 'sections', 'areas', 'people', 'saved_filters', 'settings']
            .map((table) => sql.client.all(`SELECT * FROM ${table} ORDER BY rowid`))));
        try {
            const edit = (read: AppData): AppData => ({ ...read,
                projects: read.projects.map((project) => ({ ...project, title: 'Project renamed' })),
                areas: read.areas.map((area) => ({ ...area, name: 'Area renamed' })) });
            await plain.adapter.saveData(edit(plain.read));
            expect(warmAll(warm.adapter, warm.read.tasks, 7)).toBeGreaterThanOrEqual(5);
            const warmed = await stringifiesDuring(() => warm.adapter.saveData(edit(warm.read)));
            expect(warmed).toBeLessThan(40);
            expect(await all(warm.sql)).toBe(await all(plain.sql));
        } finally { plain.sql.close(); warm.sql.close(); }
    });
});


describe('memory the adapter keeps between a read and a save', () => {
    const keptRows = (adapter: SqliteAdapter) => {
        const read = (adapter as unknown as { lastReadRows: { tables: Map<string, unknown[]> } | null }).lastReadRows;
        return [...(read?.tables.values() ?? [])].reduce((count, table) => count + table.length, 0);
    };

    it('drops the read rows once their fingerprints are warm, and the save still writes only the change', async () => {
        const { sql, adapter, read } = await cold(library(40));
        try {
            expect(keptRows(adapter)).toBe(40);
            warmAll(adapter, read.tasks, 7);
            expect(keptRows(adapter)).toBe(0);
            await adapter.saveData(change(read));
            expect(adapter.getLastSaveDataStats()).toMatchObject({ incremental: true, writtenRows: 1, removedRows: 0, totalRows: 40 });
            expect(await sql.client.all('SELECT title FROM tasks WHERE id = ?', ['t5'])).toEqual([{ title: 'Changed' }]);
        } finally { sql.close(); }
    });

    const keptTexts = (adapter: SqliteAdapter) => {
        const saved = (adapter as unknown as { lastSavedFingerprints: { tables: Map<string, Map<string, unknown>> } | null }).lastSavedFingerprints;
        return [...(saved?.tables.get('tasks')?.values() ?? [])].filter((row) => typeof row === 'string').length;
    };

    it('compares with the task objects themselves, not with a text of each, one save after the other', async () => {
        const { sql, adapter, read } = await cold(library(40));
        try {
            warmAll(adapter, read.tasks);
            const first = change(read);
            await adapter.saveData(first);
            expect(keptTexts(adapter)).toBe(0);
            const retitled = { ...first, tasks: first.tasks.map((task) => task.id === 't9' ? { ...task, title: 'Again' } : { ...task }) };
            await adapter.saveData(retitled);
            expect(adapter.getLastSaveDataStats()).toMatchObject({ incremental: true, writtenRows: 1, totalRows: 40 });
            await adapter.saveTask({ ...retitled.tasks[2], title: 'One task' });
            await adapter.saveData(retitled);
            expect(adapter.getLastSaveDataStats()).toMatchObject({ incremental: true, writtenRows: 1 });
            expect(await sql.client.all('SELECT id, title FROM tasks WHERE id IN (?, ?, ?) ORDER BY id', ['t2', 't5', 't9']))
                .toEqual([{ id: 't2', title: 'Task 2' }, { id: 't5', title: 'Changed' }, { id: 't9', title: 'Again' }]);
        } finally { sql.close(); }
    });

    it('writes a task whose loaded form differs from its stored row', async () => {
        const { sql, adapter, read } = await cold(library(10));
        try {
            const loaded = { ...read, tasks: read.tasks.map((task) => task.id === 't4' ? { ...task, title: 'Repaired by the load' } : task) };
            warmAll(adapter, loaded.tasks);
            await adapter.saveData(loaded);
            expect(adapter.getLastSaveDataStats()).toMatchObject({ incremental: true, writtenRows: 1 });
            expect(await sql.client.all('SELECT title FROM tasks WHERE id = ?', ['t4'])).toEqual([{ title: 'Repaired by the load' }]);
        } finally { sql.close(); }
    });

    it('keeps no rows of a read that follows a save', async () => {
        const { sql, adapter, read } = await cold(library(40));
        try {
            await adapter.saveData(change(read));
            const again = await adapter.getData();
            expect(keptRows(adapter)).toBe(0);
            await adapter.saveData({ ...again, tasks: again.tasks.map((task) => task.id === 't6' ? { ...task, title: 'Second' } : task) });
            expect(adapter.getLastSaveDataStats()).toMatchObject({ incremental: true, writtenRows: 1 });
        } finally { sql.close(); }
    });

    it('writes a warmed task whose stored row differs from the row its text gives back', async () => {
        const data = library(3);
        data.tasks[1] = { ...data.tasks[1], title: 'Accents \u00e9 "quotes" \u2028 \ud83d\ude80', description: 'line\nbreak\t\\', tags: ['#b"c'], order: 1.5, isFocusedToday: true };
        const { sql, adapter, read } = await cold(data);
        const expected = await rows(sql);
        try {
            warmAll(adapter, read.tasks);
            await sql.client.run('DELETE FROM tasks');
            await new SqliteAdapter(sql.client).saveData(read);
            expect(await rows(sql)).toBe(expected);
        } finally { sql.close(); }
    });
});
