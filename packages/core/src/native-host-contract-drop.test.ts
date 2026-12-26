import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNativeHostContract, type NativeHostResult } from './native-host-contract';
import { createListDrops } from './native-host-contract-drop';
import { loadNativeRequestReceipts, NativeReceiptSqliteAdapter, resetNativeRequestReceipts } from './native-request-receipts';
import { openScratchSqlite } from './scratch-sqlite';
import { flushPendingSave, getStorageAdapter, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { getThingsDay, getThingsUpcomingDays } from './things-lists';
import type { AppData, Project, Task } from './types';

const adapter = getStorageAdapter();
const stamp = '2026-01-02T08:00:00.000Z';
const base = { createdAt: stamp, updatedAt: stamp };
const unwrap = <T>(result: NativeHostResult<T>): T => {
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
};
const task = (id: string, order: number, fields: Partial<Task> = {}): Task => ({
    ...base, id, title: id, status: 'next', tags: [], contexts: [], order, orderNum: order, boardOrder: order, focusOrder: order, ...fields,
});
const project = (id: string, order: number, fields: Partial<Project> = {}): Project => ({
    ...base, id, order, title: id, status: 'active', color: '#000000', tagIds: [], ...fields,
});
const library = (fields: Partial<AppData>): AppData => ({
    tasks: [], projects: [], sections: [], settings: {},
    areas: ['work', 'home'].map((id, order) => ({ ...base, id, order, name: id })), ...fields,
});
const read = (id: string) => useTaskStore.getState()._tasksById.get(id)!;
const inOrder = (field: 'boardOrder' | 'focusOrder' | 'order') => useTaskStore.getState().tasks
    .slice().sort((a, b) => a[field]! - b[field]!).map(row => row.id);

/** A process over one library: `restart` gives a new host over what was saved, as after the process dies. */
async function launch(data: AppData) {
    let saved = structuredClone(data);
    const saveData = vi.fn(async (next: AppData) => { saved = structuredClone(next); });
    const restart = async () => {
        await flushPendingSave();
        resetForTests();
        resetNativeRequestReceipts();
        useTaskStore.setState(useTaskStore.getInitialState());
        setStorageAdapter({ getData: async () => structuredClone(saved), saveData });
        const host = createNativeHostContract();
        unwrap(await host.activate({ writeSafetyReady: true }));
        saveData.mockClear();
        return host;
    };
    return { host: await restart(), restart, saveData, edit: (change: (data: AppData) => void) => change(saved) };
}

beforeEach(() => {
    resetForTests();
    resetNativeRequestReceipts();
});
afterEach(async () => {
    await flushPendingSave();
    resetNativeRequestReceipts();
    setStorageAdapter(adapter);
});

describe('a drop that was journaled but not saved', () => {
    const today = { startTime: getThingsDay(new Date()) };
    const data = () => library({ tasks: [task('one', 0, today), task('two', 1, today), task('three', 2, today)] });
    type Host = Awaited<ReturnType<typeof launch>>['host'];
    const journaled = (host: Host, fields: { ids: string[]; group: string; position: 'start' | 'end' | { id: string; edge: 'before' | 'after' } }) => {
        const { revision } = unwrap(host.getThingsListView({ list: 'today', offset: 0, limit: 10 }));
        const plan = unwrap(host.planListDrop({ requestId: '', list: 'today', revision, ...fields }));
        return JSON.stringify({ plan, requestId: crypto.randomUUID() });
    };

    it('is applied by a new host, and not twice', async () => {
        const { host, restart, saveData } = await launch(data());
        const entry = journaled(host, { ids: ['three'], group: 'evening', position: 'start' });
        const replayed = await restart();
        const { undo } = unwrap(await replayed.dropListRows(JSON.parse(entry)));
        expect(read('three').startTime).toContain('T18:00');
        expect(saveData).toHaveBeenCalledTimes(1);
        const inverse = JSON.stringify({ requestId: crypto.randomUUID(), undo });

        const again = await restart();
        const { rev } = read('three');
        expect(await again.dropListRows(JSON.parse(entry))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(read('three').rev).toBe(rev);
        expect(saveData).not.toHaveBeenCalled();
        unwrap(await again.dropListRows(JSON.parse(inverse)));
        expect(read('three').startTime).toBe(today.startTime);
        expect(saveData).toHaveBeenCalledTimes(1);
    });

    it('refuses a journaled Undo after the moved task changes', async () => {
        const { host, restart, edit, saveData } = await launch(data());
        const entry = journaled(host, { ids: ['three'], group: 'evening', position: 'start' });
        const { undo } = unwrap(await host.dropListRows(JSON.parse(entry)));
        edit(saved => Object.assign(saved.tasks.find(row => row.id === 'three')!, { title: 'Edited', rev: 99 }));
        const replayed = await restart();
        expect(await replayed.dropListRows({ requestId: crypto.randomUUID(), undo: undo! }))
            .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(read('three').title).toBe('Edited');
        expect(read('three').startTime).toContain('T18:00');
        expect(saveData).not.toHaveBeenCalled();
    });

    it('retries the save of an Undo without applying the inverse twice', async () => {
        const { host } = await launch(data());
        const entry = journaled(host, { ids: ['three'], group: 'evening', position: 'start' });
        const { undo } = unwrap(await host.dropListRows(JSON.parse(entry)));
        const save = vi.fn<() => Promise<NativeHostResult<null>>>()
            .mockResolvedValueOnce({ ok: false, error: { code: 'SAVE_FAILED', message: 'Disk full' } })
            .mockResolvedValue({ ok: true, value: null });
        const drops = createListDrops({ readiness: () => ({ ok: true, value: null }), revision: () => '', save });
        const inverse = { requestId: crypto.randomUUID(), undo: undo! };
        expect(await drops.dropListRows(inverse)).toMatchObject({ ok: false, error: { code: 'SAVE_FAILED' } });
        const restored = read('three').rev;
        expect(read('three').startTime).toBe(today.startTime);
        unwrap(await drops.dropListRows(inverse));
        expect(save).toHaveBeenCalledTimes(2);
        expect(read('three').rev).toBe(restored);
    });

    it('keeps the fields a move clears', async () => {
        const { host, restart, edit } = await launch(library({ projects: [project('p', 0)], tasks: [task('one', 0, { projectId: 'p' }), task('two', 1)] }));
        const { revision } = unwrap(host.getThingsListView({ list: 'anytime', offset: 0, limit: 10 }));
        const plan = unwrap(host.planListDrop({ requestId: '', list: 'anytime', revision, ids: ['one'], group: 'main', position: 'end' }));
        const replayed = await restart();
        const { undo } = unwrap(await replayed.dropListRows(JSON.parse(JSON.stringify({ plan, requestId: crypto.randomUUID() }))));
        expect(read('one').projectId).toBeUndefined();
        expect(inOrder('boardOrder')).toEqual(['two', 'one']);
        edit(saved => Object.assign(saved.projects[0], { deletedAt: stamp }));
        const afterDelete = await restart();
        expect(await afterDelete.dropListRows({ requestId: crypto.randomUUID(), undo: undo! }))
            .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(read('one').projectId).toBeUndefined();
    });

    it('is refused when a row it writes changed since', async () => {
        const { host, restart, edit, saveData } = await launch(data());
        const entry = journaled(host, { ids: ['three'], group: 'evening', position: 'start' });
        edit(saved => Object.assign(saved.tasks.find(row => row.id === 'three')!, { startTime: `${today.startTime}T14:30`, rev: 5, updatedAt: '2026-01-03T08:00:00.000Z' }));
        const replayed = await restart();
        expect(await replayed.dropListRows(JSON.parse(entry))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(read('three').startTime).toBe(`${today.startTime}T14:30`);
        expect(saveData).not.toHaveBeenCalled();
    });

    it.each(['A', 'B'])('refuses a stale gap when neighbour %s changes order', async id => {
        const { host, restart, edit, saveData } = await launch(library({
            tasks: [task('A', 0, today), task('B', 1024, today), task('C', 2048, today)],
        }));
        const entry = journaled(host, { ids: ['C'], group: 'main', position: { id: 'B', edge: 'before' } });
        edit(saved => Object.assign(saved.tasks.find(row => row.id === id)!, {
            focusOrder: id === 'B' ? 200 : 800, rev: 5,
        }));
        const replayed = await restart();
        expect(await replayed.dropListRows(JSON.parse(entry))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(read('C').focusOrder).toBe(2048);
        expect(saveData).not.toHaveBeenCalled();
    });

    it('is refused when the project it goes to was deleted since', async () => {
        const { host, restart, edit } = await launch(library({ projects: [project('p', 0)], tasks: [task('one', 0), task('two', 1, { projectId: 'p' })] }));
        const { revision } = unwrap(host.getThingsListView({ list: 'anytime', offset: 0, limit: 10 }));
        const plan = unwrap(host.planListDrop({ requestId: '', list: 'anytime', revision, ids: ['one'], group: 'project:p', position: 'start' }));
        edit(saved => Object.assign(saved.projects[0], { deletedAt: stamp }));
        const replayed = await restart();
        expect(await replayed.dropListRows({ plan, requestId: crypto.randomUUID() })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(read('one').projectId).toBeUndefined();
    });

    it('moves projects, areas and headings the same way', async () => {
        const { host, restart } = await launch(library({
            projects: [project('p', 0, { areaId: 'work' }), project('q', 1, { areaId: 'home' })],
            sections: ['a', 'b'].map((id, order) => ({ ...base, id, order, title: id, projectId: 'p' })),
        }));
        const { revision } = unwrap(host.getMoreMenu());
        const page = unwrap(host.getProjectDetailFilterView({ projectId: 'p', offset: 0, limit: 20, filters: {}, showCompleted: false, showLater: true, collapsedSectionIds: [] }));
        const plans = [
            { list: 'projects', revision, ids: ['p'], group: 'area:home', position: { id: 'q', edge: 'after' as const } },
            { list: 'areas', revision, ids: ['home'], group: 'main', position: 'start' as const },
            { list: 'headings:p', revision: page.revision, ids: ['b'], group: 'main', position: 'start' as const },
        ].map(drop => JSON.stringify({ plan: unwrap(host.planListDrop({ requestId: '', ...drop })), requestId: crypto.randomUUID() }));
        const replayed = await restart();
        unwrap(await replayed.dropListRows(JSON.parse(plans[0])));
        unwrap(await replayed.dropListRows(JSON.parse(plans[1])));
        const { undo } = unwrap(await replayed.dropListRows(JSON.parse(plans[2])));
        const headings = () => useTaskStore.getState().sections.slice().sort((a, b) => a.order - b.order).map(row => row.id);
        expect(useTaskStore.getState()._projectsById.get('p')!.areaId).toBe('home');
        expect(unwrap(replayed.getMoreMenu()).areas.map(area => area.id)).toEqual(['home', 'work']);
        expect(headings()).toEqual(['b', 'a']);
        unwrap(await (await restart()).dropListRows({ requestId: crypto.randomUUID(), undo: undo! }));
        expect(headings()).toEqual(['a', 'b']);
    });

    it('answers a replay after the save from the stored receipt', async () => {
        const sql = openScratchSqlite(':memory:');
        const start = async () => {
            await flushPendingSave();
            resetForTests();
            resetNativeRequestReceipts();
            useTaskStore.setState(useTaskStore.getInitialState());
            await loadNativeRequestReceipts(sql.client, { durableCommands: ['listDrop'] });
            setStorageAdapter(new NativeReceiptSqliteAdapter(sql.client));
            const host = createNativeHostContract();
            unwrap(await host.activate({ writeSafetyReady: true }));
            return host;
        };
        await new NativeReceiptSqliteAdapter(sql.client).saveData(data());
        const host = await start();
        const entry = journaled(host, { ids: ['three'], group: 'evening', position: 'start' });
        const first = unwrap(await host.dropListRows(JSON.parse(entry)));
        const { rev } = read('three');
        const again = await start();
        expect(unwrap(await again.dropListRows(JSON.parse(entry)))).toEqual(first);
        expect(read('three').rev).toBe(rev);
        const inverse = JSON.stringify({ requestId: crypto.randomUUID(), undo: first.undo });
        unwrap(await again.dropListRows(JSON.parse(inverse)));
        const restored = read('three').rev;
        expect(read('three').startTime).toBe(today.startTime);
        const afterUndo = await start();
        unwrap(await afterUndo.dropListRows(JSON.parse(inverse)));
        expect(read('three').rev).toBe(restored);
        expect(await afterUndo.dropListRows({ ...JSON.parse(inverse), requestId: crypto.randomUUID() }))
            .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        await flushPendingSave();
        sql.close();
    });

    it('refuses a plan it cannot read', async () => {
        const { host } = await launch(data());
        expect(await host.dropListRows({ requestId: crypto.randomUUID(), plan: { kind: 'task', rows: [{ id: 'one' }], parents: [] } } as never))
            .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    });
});

describe('a drop between rows with a hidden one before them', () => {
    const move = { ids: ['C'], position: { id: 'B', edge: 'before' as const } };
    const rows = (fields: Partial<Task>) => [task('A', 0, { ...fields, areaId: 'home' }), task('B', 1, { ...fields, areaId: 'work' }), task('C', 2, { ...fields, areaId: 'work' })];
    const onlyWork = { filters: { areaId: 'work', areaIds: ['work'], excludedAreaIds: [] } };

    it('keeps its place in Today under an area filter', async () => {
        const { host } = await launch(library({ tasks: rows({ startTime: getThingsDay(new Date()) }), settings: onlyWork }));
        const view = unwrap(host.getThingsListView({ list: 'today', offset: 0, limit: 10 }));
        expect(view.items.flatMap(item => item.type === 'task' ? [item.row.id] : [])).toEqual(['B', 'C']);
        unwrap(await host.dropListRows({ ...move, requestId: crypto.randomUUID(), list: 'today', revision: view.revision, group: 'main' }));
        expect(inOrder('focusOrder')).toEqual(['A', 'C', 'B']);
    });

    it.each([
        ['an area filter', onlyWork, {}], ['a search', {}, { searchQuery: 'keep' }],
    ] as const)('keeps its place in the Inbox under %s', async (_name, settings, filters) => {
        const tasks = rows({ status: 'inbox' }).map(row => row.id === 'A' ? row : { ...row, title: `keep ${row.id}` });
        const { host } = await launch(library({ tasks, settings: structuredClone(settings) as AppData['settings'] }));
        const view = unwrap(host.getInboxView({ filters, groupBy: 'none', collapsedGroupIds: [], offset: 0, limit: 10 }));
        expect(view.items.flatMap(item => item.type === 'task' ? [item.row.id] : [])).toEqual(['B', 'C']);
        unwrap(await host.dropListRows({ ...move, requestId: crypto.randomUUID(), list: 'inbox', revision: view.revision, group: 'main' }));
        expect(inOrder('boardOrder')).toEqual(['A', 'C', 'B']);
    });

    it.each([
        ['an area filter', onlyWork, {}], ['a search', {}, { searchQuery: 'keep' }],
    ] as const)('keeps its place in Someday under %s', async (_name, settings, filters) => {
        const tasks = rows({ status: 'someday' }).map(row => row.id === 'A' ? row : { ...row, title: `keep ${row.id}` });
        const { host } = await launch(library({ tasks, settings: structuredClone(settings) as AppData['settings'] }));
        const view = unwrap(host.getSomedayView({ sortBy: 'default', groupBy: 'none', showDetails: false, projectsInSections: false, filters, offset: 0, limit: 10 } as never));
        expect(view.items.flatMap(item => item.type === 'task' ? [item.row.id] : [])).toEqual(['B', 'C']);
        unwrap(await host.dropListRows({ ...move, requestId: crypto.randomUUID(), list: 'someday', revision: view.revision, group: 'main' }));
        expect(inOrder('boardOrder')).toEqual(['A', 'C', 'B']);
    });
});

it.each([['section:b', 'b'], ['main', undefined]] as const)('moves the last Later task to empty %s', async (group, sectionId) => {
    const [tomorrow] = getThingsUpcomingDays(new Date());
    const { host } = await launch(library({
        projects: [project('p', 0)],
        sections: ['a', 'b'].map((id, order) => ({ ...base, id, order, title: id, projectId: 'p' })),
        tasks: [task('later', 0, { projectId: 'p', sectionId: 'a', startTime: tomorrow }), task('now', 1, { projectId: 'p', sectionId: 'b' })],
    }));
    const page = unwrap(host.getProjectDetailFilterView({ projectId: 'p', offset: 0, limit: 20, filters: {}, showCompleted: false, showLater: true, collapsedSectionIds: [] }));
    expect(JSON.stringify(page.items)).not.toContain('"later-section","id":"b"');
    unwrap(await host.dropListRows({ requestId: crypto.randomUUID(), list: 'later:p', revision: page.revision, ids: ['later'], group, position: 'start' }));
    expect(read('later').sectionId).toBe(sectionId);
    expect(read('later')).toMatchObject({ projectId: 'p', startTime: tomorrow });
});

it('leaves archived projects alone when a move renumbers the others', async () => {
    const { host } = await launch(library({
        projects: [project('old', 5, { areaId: 'work', status: 'archived' }), ...['p', 'q', 'r'].map(id => project(id, 1, { areaId: 'work' }))],
    }));
    const ids = () => unwrap(host.getMoreMenu()).areas[0].projects.map(row => row.id);
    expect(ids()).toEqual(['p', 'q', 'r']);
    unwrap(await host.dropListRows({ requestId: crypto.randomUUID(), list: 'projects', revision: unwrap(host.getMoreMenu()).revision,
        group: 'area:work', ids: ['r'], position: { id: 'q', edge: 'before' } }));
    expect(ids()).toEqual(['p', 'r', 'q']);
    expect(useTaskStore.getState()._allProjects.find(row => row.id === 'old')).toMatchObject({ order: 5, updatedAt: stamp });
});
