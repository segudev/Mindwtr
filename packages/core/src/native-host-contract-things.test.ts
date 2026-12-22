import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createNativeHostContract, type NativeHostResult } from './native-host-contract';
import { getStorageAdapter, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { getThingsDay, getThingsUpcomingDays } from './things-lists';
import type { AppData, Project, Task } from './types';

const adapter = getStorageAdapter();
const unwrap = <T>(result: NativeHostResult<T>): T => {
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
};

beforeEach(() => {
    resetForTests();
    useTaskStore.setState(useTaskStore.getInitialState());
    const data: AppData = { tasks: [], projects: [], sections: [], areas: [], settings: {} };
    setStorageAdapter({ getData: async () => structuredClone(data), saveData: async () => undefined });
});
afterEach(() => setStorageAdapter(adapter));

it('finds tasks and tags from memory without loading or saving again', async () => {
    const now = new Date().toISOString();
    const getData = vi.fn(async (): Promise<AppData> => ({
        tasks: [{ id: 'coffee', title: 'Café', status: 'done', tags: ['#trip'], contexts: [], createdAt: now, updatedAt: now }],
        projects: [], sections: [], areas: [], settings: {},
    }));
    const saveData = vi.fn(async () => undefined);
    setStorageAdapter({ getData, saveData });
    const host = createNativeHostContract();
    unwrap(await host.activate({ writeSafetyReady: true }));
    getData.mockClear();
    saveData.mockClear();
    const state = useTaskStore.getState();
    unwrap(host.getQuickFind({ query: '' }));
    expect(unwrap(host.getQuickFind({ query: 'cafe' })).rows[0]).toMatchObject({ id: 'coffee', finished: true });
    const tag = unwrap(host.getQuickFind({ query: 'trip' })).rows.find(row => row.kind === 'tag');
    expect(tag?.filters).toMatchObject({ selectedTokens: ['#trip'], includeCompleted: true });
    expect(useTaskStore.getState()).toBe(state);
    expect(getData).not.toHaveBeenCalled();
    expect(saveData).not.toHaveBeenCalled();
});

it('captures date-only starts without assigning a deadline or focus star', async () => {
    const host = createNativeHostContract();
    unwrap(await host.activate({ writeSafetyReady: true }));
    const now = new Date();
    const starts = { today: getThingsDay(now), upcoming: getThingsUpcomingDays(now)[0], anytime: undefined };
    for (const list of ['today', 'upcoming', 'anytime'] as const) {
        const { options } = unwrap(host.openThingsCapture({ list }));
        const captureId = crypto.randomUUID();
        unwrap(await host.submitQuickCapture({ captureId, text: 'Write notes', options }));
        const task = useTaskStore.getState()._tasksById.get(captureId)!;
        expect(task.status).toBe('next');
        expect(task.startTime).toBe(starts[list]);
        expect(task.dueDate).toBeUndefined();
        expect(task.isFocusedToday).toBeFalsy();
    }
    const { options } = unwrap(host.openThingsCapture({ list: 'today' }));
    const captureId = crypto.randomUUID();
    unwrap(await host.submitQuickCapture({ captureId, text: 'Read /start:today 19:00', options }));
    expect(useTaskStore.getState()._tasksById.get(captureId)?.startTime).toContain('T');
    expect(host.openThingsCapture({ list: 'today', status: 'done' } as never)).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
});

it('excludes repeat projections from selection and rejects stale windows after a capture', async () => {
    const now = new Date().toISOString();
    const saveData = vi.fn(async () => undefined);
    setStorageAdapter({ getData: async () => ({
        tasks: [{ id: 'daily', title: 'Water plants', status: 'next', startTime: getThingsDay(now),
            recurrence: { rule: 'daily', strategy: 'strict' }, tags: [], contexts: [], createdAt: now, updatedAt: now }],
        projects: [], sections: [], areas: [], settings: {},
    }), saveData });
    const host = createNativeHostContract();
    unwrap(await host.activate({ writeSafetyReady: true }));
    saveData.mockClear();
    const list = 'upcoming';
    const first = unwrap(host.getThingsListView({ list, offset: 0, limit: 1 }));
    expect(first.total).toBeGreaterThan(1);
    expect(unwrap(host.getBulkActions({ list, selectAll: {} })).selectedCount).toBe(0);
    expect(saveData).not.toHaveBeenCalled();
    const { options } = unwrap(host.openThingsCapture({ list }));
    unwrap(await host.submitQuickCapture({ captureId: crypto.randomUUID(), text: 'Write notes', options }));
    expect(host.getThingsListView({ list, offset: 1, limit: 1, revision: first.revision }))
        .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(unwrap(host.getBulkActions({ list, selectAll: {} })).selectedCount).toBe(1);
    const params = { collapsedGroupIds: [`day:${getThingsUpcomingDays(new Date())[0]}`] };
    expect(unwrap(host.getBulkActions({ list, params, selectAll: {} })).selectedCount).toBe(0);
});

it('keeps task, selection and event membership in the same area across windows', async () => {
    const now = new Date();
    const stamp = now.toISOString();
    const day = getThingsDay(now);
    const areas = ['work', 'home'].map((id, order) => ({
        id, name: id, order, color: '#000000', createdAt: stamp, updatedAt: stamp,
    }));
    const tasks = ['work', 'home', 'work'].map((areaId, index) => ({
        id: `task-${index}`, title: 'Review', status: 'next' as const, areaId, startTime: day,
        tags: [], contexts: [], createdAt: stamp, updatedAt: stamp,
    }));
    setStorageAdapter({ getData: async () => ({
        tasks, projects: [], sections: [], areas, settings: { filters: { areaIds: ['work'] } },
    }), saveData: async () => undefined });
    const host = createNativeHostContract();
    unwrap(await host.activate({ writeSafetyReady: true }));
    const list = 'today';
    const page = { list, offset: 0, limit: 1 } as const;
    const pending = unwrap(host.getThingsListView(page));
    const calendar = {
        status: 'ready' as const,
        calendars: areas.map(({ id }) => ({ id, name: id, url: '', areaIds: [id], enabled: true })),
        events: areas.map(({ id }) => ({
            id, sourceId: id, title: id, start: `${day}T08:00`, end: `${day}T09:00`, allDay: false,
        })),
    };
    expect(host.getThingsListView({ ...page, calendar, offset: 1, revision: pending.revision }))
        .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    const first = unwrap(host.getThingsListView({ ...page, calendar }));
    const second = unwrap(host.getThingsListView({ ...page, calendar, offset: 1, revision: first.revision }));
    const visible = [first, second].flatMap(view => view.items.flatMap(item => item.type === 'task' ? [item.row.id] : []));
    expect(visible.sort()).toEqual(['task-0', 'task-2']);
    expect([first, second].flatMap(view => view.groups.flatMap(group => group.events.map(event => event.title)))).toEqual(['work']);
    expect(unwrap(host.getBulkActions({ list, taskIds: tasks.map(task => task.id) })).selectedIds.sort()).toEqual(visible);
});

it('keeps an area page, its selection and its capture to loose tasks of that area', async () => {
    const stamp = new Date().toISOString();
    const day = getThingsDay(stamp);
    const base = { createdAt: stamp, updatedAt: stamp };
    const task = { ...base, status: 'next' as const, tags: [], contexts: [] };
    setStorageAdapter({ getData: async () => ({
        tasks: [
            { ...task, id: 'loose', title: 'Call plumber', areaId: 'home' },
            { ...task, id: 'planned', title: 'Paint door', projectId: 'house', dueDate: day },
            { ...task, id: 'other', title: 'Send report', areaId: 'work', startTime: day },
            { ...task, id: 'new', title: 'Read letter', status: 'inbox' },
        ],
        projects: [{ ...base, id: 'house', title: 'House', status: 'active', areaId: 'home', color: '#000000', order: 0, tagIds: [] }],
        sections: [],
        areas: ['home', 'work'].map((id, order) => ({ ...base, id, name: id, order, color: '#000000' })),
        settings: { filters: { areaIds: ['work'] } },
    }), saveData: async () => undefined });
    const host = createNativeHostContract();
    unwrap(await host.activate({ writeSafetyReady: true }));

    const page = unwrap(host.getThingsListView({ list: 'area:home', offset: 0, limit: 10 }));
    expect(page.items).toMatchObject([{ type: 'task', row: { id: 'loose' } }]);
    expect(page.area?.projects.map(({ id }) => id)).toEqual(['house']);
    expect(unwrap(host.getBulkActions({ list: 'area', params: { areaId: 'home' }, selectAll: {} })).selectedCount).toBe(1);

    const home = unwrap(host.getMoreMenu());
    expect(home.counts).toEqual({ inbox: { count: 1, urgent: 0 }, today: { count: 1, urgent: 0 } });
    expect(home.areas.map(({ id }) => id)).toEqual(['work']);

    const { options } = unwrap(host.openThingsCapture({ list: 'area:home' }));
    const captureId = crypto.randomUUID();
    unwrap(await host.submitQuickCapture({ captureId, text: 'Buy paint', options }));
    expect(useTaskStore.getState()._tasksById.get(captureId)).toMatchObject({ areaId: 'home', status: 'next' });
});

it('puts later and Someday projects and tasks last in an area', async () => {
    const stamp = new Date().toISOString();
    const [tomorrow] = getThingsUpcomingDays(new Date());
    const base = { createdAt: stamp, updatedAt: stamp };
    const task = (id: string, order: number, fields: Partial<Task> = {}): Task => ({
        ...base, id, title: id, status: 'next', tags: [], contexts: [], areaId: 'home', order, ...fields,
    });
    const project = (id: string, order: number, fields: Partial<Project> = {}): Project => ({
        ...base, id, title: id, status: 'active', areaId: 'home', color: '#000000', order, tagIds: [], ...fields,
    });
    setStorageAdapter({ getData: async () => ({
        tasks: [
            task('someday', 0, { status: 'someday' }), task('future', 1, { startTime: tomorrow }), task('active', 2),
            task('due', 3, { status: 'someday', dueDate: getThingsDay(stamp) }),
        ],
        projects: [project('idea', 0, { status: 'someday' }), project('planned', 1, { startDate: tomorrow }), project('running', 2)],
        sections: [],
        areas: [{ ...base, id: 'home', name: 'home', order: 0, color: '#000000' }],
        settings: {},
    }), saveData: async () => undefined });
    const host = createNativeHostContract();
    unwrap(await host.activate({ writeSafetyReady: true }));
    const read = (collapsedGroupIds: string[]) => {
        const view = unwrap(host.getThingsListView({ list: 'area:home', offset: 0, limit: 10, collapsedGroupIds }));
        return {
            projects: view.area?.projects.map(({ id }) => id), laterProjects: view.area?.laterProjects.map(({ id }) => id),
            items: view.items.map(item => [item.groupId, item.type === 'task' && item.row.id]),
        };
    };
    const active = [['main', 'active'], ['main', 'due']];
    expect(read([])).toEqual({ projects: ['running'], laterProjects: ['idea', 'planned'],
        items: [...active, ['later', 'someday'], ['later', 'future']] });
    expect(read(['later'])).toEqual({ projects: ['running'], laterProjects: [], items: active });
    const params = { areaId: 'home', collapsedGroupIds: ['later'] };
    const taskIds = ['someday', 'future', 'active', 'due'];
    expect(unwrap(host.getBulkActions({ list: 'area', params, taskIds })).selectedIds).toEqual(['active', 'due']);
});

async function dropFixture() {
    const stamp = new Date().toISOString();
    const base = { createdAt: stamp, updatedAt: stamp };
    const areas = ['work', 'home'].map((id, order) => ({ ...base, id, order, name: id }));
    const projects = ['p', 'q'].map((id, order) => ({
        ...base, id, order, title: id, areaId: areas[order].id, status: 'active' as const, color: '#000000', tagIds: [],
    }));
    const sections = ['a', 'b'].map((id, order) => ({ ...base, id, order, title: id, projectId: 'p' }));
    const tasks = ['one', 'two', 'three'].map((id, order) => ({
        ...base, id, order, title: id, projectId: 'p', sectionId: 'a', status: 'next' as const,
        startTime: getThingsDay(stamp), tags: [], contexts: [],
    }));
    const saveData = vi.fn(async () => undefined);
    setStorageAdapter({ getData: async () => ({ settings: {}, projects, areas, sections, tasks }), saveData });
    const host = createNativeHostContract();
    unwrap(await host.activate({ writeSafetyReady: true }));
    saveData.mockClear();
    return { host, saveData };
}

it('moves a selection in list order to this evening in one save, refuses stale drops and undoes once', async () => {
    const { host, saveData } = await dropFixture();
    const read = () => unwrap(host.getThingsListView({ list: 'today', limit: 10, offset: 0 }));
    const drop = { requestId: crypto.randomUUID(), list: 'today', revision: read().revision,
        ids: ['three', 'one'], group: 'evening', position: 'start' as const };
    const { undo } = unwrap(await host.dropListRows(drop));
    expect(undo).toBe(drop.requestId);
    expect(saveData).toHaveBeenCalledTimes(1);
    expect(read().items.map(item => item.type === 'task' && item.row.id)).toEqual(['two', 'one', 'three']);
    expect(useTaskStore.getState()._tasksById.get('one')!.startTime).toContain('T18:00');
    expect(await host.dropListRows({ ...drop, requestId: crypto.randomUUID() })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    unwrap(await host.dropListRows({ requestId: crypto.randomUUID(), undo: undo! }));
    expect(read().items.map(item => item.type === 'task' && item.row.id)).toEqual(['one', 'two', 'three']);
    expect(useTaskStore.getState()._tasksById.get('one')!.startTime).toBe(getThingsDay(new Date()));
    expect((await host.dropListRows({ requestId: crypto.randomUUID(), undo: undo! })).ok).toBe(false);
    expect(saveData).toHaveBeenCalledTimes(2);
});

it('moves a project across areas with its order and restores both', async () => {
    const { host, saveData } = await dropFixture();
    const read = () => unwrap(host.getMoreMenu());
    const { undo } = unwrap(await host.dropListRows({ list: 'projects', requestId: crypto.randomUUID(), revision: read().revision,
        group: 'area:home', ids: ['p'], position: { id: 'q', edge: 'after' } }));
    expect(saveData).toHaveBeenCalledTimes(1);
    expect(read().areas[1].projects.map(p => p.id)).toEqual(['q', 'p']);
    unwrap(await host.dropListRows({ requestId: crypto.randomUUID(), undo: undo! }));
    expect(read().areas[0].projects.map(p => p.id)).toEqual(['p']);
});

it('moves tasks between headings and reorders headings without moving their tasks', async () => {
    const { host } = await dropFixture();
    const read = () => unwrap(host.getProjectDetailFilterView({ projectId: 'p', offset: 0, limit: 10,
        filters: {}, showCompleted: false, showLater: false, collapsedSectionIds: [] }));
    unwrap(await host.dropListRows({ list: 'project:p', requestId: crypto.randomUUID(), revision: read().revision,
        group: 'section:b', ids: ['one', 'three'], position: 'start' }));
    unwrap(await host.dropListRows({ list: 'headings:p', requestId: crypto.randomUUID(), revision: read().revision,
        group: 'main', ids: ['b'], position: 'start' }));
    const state = useTaskStore.getState();
    expect(state.sections.slice().sort((a, b) => a.order - b.order).map(s => s.id)).toEqual(['b', 'a']);
    expect(['one', 'two', 'three'].map(id => state._tasksById.get(id)?.sectionId)).toEqual(['b', 'a', 'b']);
});

it('reschedules Upcoming via When without moving an earlier deadline or a repeat projection', async () => {
    const { host, saveData } = await dropFixture();
    const [first, second, third] = getThingsUpcomingDays(new Date());
    const state = useTaskStore.getState();
    await state.batchUpdateTasks([
        { id: 'one', updates: { startTime: first, dueDate: second } },
        { id: 'two', updates: { startTime: first, recurrence: { rule: 'daily', strategy: 'strict' } } },
    ]);
    const read = () => unwrap(host.getThingsListView({ list: 'upcoming', limit: 50, offset: 0 }));
    const current = read();
    const drop = { list: 'upcoming', revision: current.revision, position: 'start' as const, ids: ['one'] };
    const projection = current.items.find(item => item.type === 'projection')!;
    await host.dropListRows({ ...drop, group: 'day:' + second, requestId: crypto.randomUUID(), ids: [projection.id] });
    await host.dropListRows({ ...drop, group: 'day:' + third, requestId: crypto.randomUUID() });
    expect(useTaskStore.getState()._tasksById.get('one')!.startTime).toBe(first);
    saveData.mockClear();
    const { undo } = unwrap(await host.dropListRows({ ...drop, group: 'day:' + second, requestId: crypto.randomUUID() }));
    expect(saveData).toHaveBeenCalledTimes(1);
    expect(useTaskStore.getState()._tasksById.get('one')).toMatchObject({ startTime: second, dueDate: second });
    unwrap(await host.dropListRows({ undo: undo!, requestId: crypto.randomUUID() }));
    expect(useTaskStore.getState()._tasksById.get('one')!.startTime).toBe(first);
});

it('saves default Inbox order and refuses a drag over an intervening edit without rereading', async () => {
    const { host } = await dropFixture();
    await useTaskStore.getState().batchUpdateTasks(['one', 'two', 'three'].map(id => ({
        id, updates: { status: 'inbox', startTime: undefined, projectId: undefined, sectionId: undefined },
    })));
    const read = () => unwrap(host.getInboxView({ offset: 0, limit: 10 }));
    const request = { list: 'inbox', revision: read().revision, ids: ['three'], group: 'main', position: 'start' as const };
    await useTaskStore.getState().updateTask('two', { title: 'Revised' });
    expect(await host.dropListRows({ ...request, requestId: crypto.randomUUID() })).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    const { undo } = unwrap(await host.dropListRows({ ...request, revision: read().revision, requestId: crypto.randomUUID() }));
    expect(read().items.map(item => item.type === 'task' && item.row.id)).toEqual(['three', 'one', 'two']);
    await useTaskStore.getState().updateTask('three', { title: 'Changed again' });
    expect((await host.dropListRows({ requestId: crypto.randomUUID(), undo: undo! })).ok).toBe(false);
    expect(useTaskStore.getState()._tasksById.get('three')!.title).toBe('Changed again');
});

it('moves to a project in Anytime and to a loose area in Someday, preserving status', async () => {
    const { host } = await dropFixture();
    const state = useTaskStore.getState();
    await state.updateTask('two', { projectId: 'q', sectionId: undefined });
    const first = unwrap(host.getThingsListView({ list: 'anytime', offset: 0, limit: 10 }));
    unwrap(await host.dropListRows({ list: 'anytime', revision: first.revision, requestId: crypto.randomUUID(),
        group: 'project:q', ids: ['one'], position: { id: 'two', edge: 'before' } }));
    const one = () => useTaskStore.getState()._tasksById.get('one')!;
    expect(one().projectId).toBe('q');
    expect(one().sectionId).toBeUndefined();
    await state.batchMoveTasks(['one', 'two', 'three'], 'someday');
    const page = unwrap(host.getSomedayView({ offset: 0, limit: 10, groupBy: 'area' }));
    unwrap(await host.dropListRows({ list: 'someday', revision: page.revision, requestId: crypto.randomUUID(),
        group: 'work', ids: ['one'], position: { id: 'three', edge: 'before' } }));
    expect(one()).toMatchObject({ status: 'someday', areaId: 'work' });
    expect(one().projectId).toBeUndefined();
});
