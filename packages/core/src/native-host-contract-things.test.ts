import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createNativeHostContract, type NativeHostResult } from './native-host-contract';
import { isProjectedRecurringTask } from './recurrence';
import { flushPendingSave, getStorageAdapter, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { getThingsDay, getThingsUpcomingDays } from './things-lists';
import { buildThingsListContent } from './things-lists-model';
import { taskRevisionOf } from './native-request-receipts';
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
afterEach(async () => {
    await flushPendingSave();
    setStorageAdapter(adapter);
});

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

it.each(['someday', 'logbook'] as const)('matches desktop %s membership with deferred projects and an area filter', async list => {
    const now = new Date();
    const base = { createdAt: now.toISOString(), updatedAt: now.toISOString() };
    const projects = (['someday', 'waiting', 'archived'] as const).map((status, order) => ({
        ...base, id: status, title: status, status, order, areaId: 'work', color: '#000000', tagIds: [],
    }));
    const task = (id: string, status: Task['status'], projectId?: string): Task => ({
        ...base, id, title: id, status, projectId, areaId: projectId ? undefined : 'work', tags: [], contexts: [],
    });
    const tasks = [
        task('idea', 'someday', 'someday'), task('loose', 'someday'), task('next', 'next', 'someday'),
        task('finished', 'done', 'waiting'), task('stored', 'archived'), task('locked', 'done', 'archived'),
    ];
    const areas = ['work', 'home'].map((id, order) => ({ ...base, id, name: id, order }));
    setStorageAdapter({ getData: async () => ({
        tasks: [...tasks, { ...task('outside', list === 'someday' ? 'someday' : 'done'), areaId: 'home' }],
        projects, areas, sections: [], settings: { filters: { areaIds: ['work'] } },
    }), saveData: async () => undefined });
    const host = createNativeHostContract();
    unwrap(await host.activate({ writeSafetyReady: true }));
    const state = useTaskStore.getState();
    const desktop = buildThingsListContent({
        list, now, tasks: state._allTasks.filter(task => task.areaId !== 'home'), projects: state._allProjects, areas,
    }).groups
        .flatMap(group => group.tasks.map(task => task.id)).sort();
    expect(desktop).toEqual(list === 'someday' ? ['idea', 'loose'] : ['finished', 'locked', 'stored']);
    const page = { offset: 0, limit: 20 };
    const native = list === 'someday' ? unwrap(host.getSomedayView(page)) : unwrap(host.getDoneView(page));
    expect(native.items.flatMap(item => item.type === 'task' ? [item.row.id] : []).sort()).toEqual(desktop);
    const selection = unwrap(host.getBulkActions({ list: list === 'someday' ? list : 'done', taskIds: desktop }));
    expect(selection.selectedIds.sort()).toEqual(desktop.filter(id => id !== 'locked'));
    const searchQuery = list === 'someday' ? 'idea' : 'finished';
    const filtered = { ...page, groupBy: 'project' as const, filters: { searchQuery } };
    const result = list === 'someday' ? unwrap(host.getSomedayView(filtered)) : unwrap(host.getDoneView(filtered));
    expect(result.items.flatMap(item => item.type === 'task' ? [item.row.id] : [])).toEqual([searchQuery]);
});

it('matches desktop Today projections after the scheduled hour and keeps them out of selection and storage', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 9, 21, 20) });
    try {
        const stamp = new Date(2026, 9, 20).toISOString();
        const daily = (id: string, startTime: string, seriesId = id): Task => ({
            id, title: id, status: 'next', startTime, recurrence: { rule: 'daily', strategy: 'strict', seriesId },
            tags: [], contexts: [], createdAt: stamp, updatedAt: stamp,
        });
        const tasks = [
            daily('daily', '2026-10-20T14:00'), daily('late', '2026-10-20T19:00'),
            daily('prior', '2026-10-20T14:00'), daily('materialized', '2026-10-21T14:00', 'prior'),
        ];
        const saveData = vi.fn(async () => undefined);
        setStorageAdapter({ getData: async () => ({ tasks, projects: [], sections: [], areas: [], settings: {} }), saveData });
        const host = createNativeHostContract();
        unwrap(await host.activate({ writeSafetyReady: true }));
        saveData.mockClear();
        const state = useTaskStore.getState();
        const list = 'today';
        const desktop = buildThingsListContent({ list, now: new Date(2026, 9, 21), tasks: state._allTasks, projects: [] });
        const projections = desktop.groups.flatMap(group => group.tasks.filter(isProjectedRecurringTask)
            .map(task => ({ id: task.id, source: task.sourceTaskId, group: group.id, day: getThingsDay(task.startTime) })));
        const android = unwrap(host.getThingsListView({ list, offset: 0, limit: 20 }));
        const native = android.items.flatMap(item => item.type === 'projection' ? [[item.id, item.groupId]] : []);
        expect.soft(projections.map(({ source, group, day }) => [source, group, day])).toEqual([
            ['daily', 'main', '2026-10-21'], ['late', 'evening', '2026-10-21'],
        ]);
        expect(native).toHaveLength(2);
        expect(native).toEqual(projections.map(({ id, group }) => [id, group]));
        expect(android.total).toBe(tasks.length + 2);
        expect(unwrap(host.getBulkActions({ list, selectAll: {} })).selectedCount).toBe(tasks.length);
        expect(useTaskStore.getState()).toBe(state);
        expect(saveData).not.toHaveBeenCalled();
    } finally {
        vi.useRealTimers();
    }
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
    expect(unwrap(await host.dropListRows(drop)).undo).toBe(undo);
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
        group: 'attribute-group:work', ids: ['one'], position: { id: 'three', edge: 'before' } }));
    expect(one()).toMatchObject({ status: 'someday', areaId: 'work' });
    expect(one().projectId).toBeUndefined();
});

const readProject = (host: ReturnType<typeof createNativeHostContract>, options = {}) => unwrap(host.getProjectDetailFilterView({
    projectId: 'p', offset: 0, limit: 20, filters: {}, showCompleted: false, showLater: true, collapsedSectionIds: [], ...options,
}));

it('keeps Later apart from the current tasks of a project and leaves hidden tasks in their place', async () => {
    const { host } = await dropFixture();
    const [tomorrow] = getThingsUpcomingDays(new Date());
    await useTaskStore.getState().updateTask('two', { startTime: tomorrow });
    const drop = (list: string, ids: string[], group: string, position: 'start' | 'end' | { id: string; edge: 'before' | 'after' }) => host.dropListRows({
        list, ids, group, position, requestId: crypto.randomUUID(), revision: readProject(host).revision,
    });
    expect(unwrap(await drop('project:p', ['one'], 'section:a', { id: 'two', edge: 'after' }))).toEqual({});
    unwrap(await drop('project:p', ['three'], 'section:a', { id: 'one', edge: 'before' }));
    const order = () => ['one', 'two', 'three'].sort((a, b) => (
        useTaskStore.getState()._tasksById.get(a)!.order! - useTaskStore.getState()._tasksById.get(b)!.order!
    ));
    expect(order()).toEqual(['three', 'one', 'two']);
    expect(useTaskStore.getState()._tasksById.get('two')!.startTime).toBe(tomorrow);
});

it('changes the heading but not the order when a project is sorted by another field', async () => {
    const { host } = await dropFixture();
    await useTaskStore.getState().updateProject('p', { taskSortBy: 'title' });
    const page = readProject(host);
    expect(page.drag).toEqual({ manual: false, cross: true, create: ['main', 'section:a', 'section:b'] });
    const request = { list: 'project:p', revision: page.revision, position: 'start' as const };
    expect(unwrap(await host.dropListRows({ ...request, ids: ['three'], group: 'section:a', requestId: crypto.randomUUID() }))).toEqual({});
    unwrap(await host.dropListRows({ ...request, ids: ['three'], group: 'section:b', requestId: crypto.randomUUID() }));
    expect(useTaskStore.getState()._tasksById.get('three')).toMatchObject({ sectionId: 'b', order: 2 });
});

it('undoes a move after the data is loaded again and other rows changed', async () => {
    const { host } = await dropFixture();
    const { undo } = unwrap(await host.dropListRows({ list: 'project:p', revision: readProject(host).revision, ids: ['three'],
        group: 'section:b', position: 'start', requestId: crypto.randomUUID() }));
    const state = useTaskStore.getState();
    useTaskStore.setState({
        _allTasks: state._allTasks.map(task => ({ ...task })), tasks: state.tasks.map(task => ({ ...task })),
        _tasksById: new Map([...state._tasksById].map(([id, task]) => [id, { ...task }])),
    });
    await useTaskStore.getState().updateTask('one', { title: 'Revised' });
    unwrap(await host.dropListRows({ requestId: crypto.randomUUID(), undo: undo! }));
    expect(useTaskStore.getState()._tasksById.get('three')).toMatchObject({ sectionId: 'a', order: 2 });
    expect(useTaskStore.getState()._tasksById.get('one')!.title).toBe('Revised');
});

it('adds a task after the tasks of a folded group', async () => {
    const { host } = await dropFixture();
    const state = useTaskStore.getState();
    await state.batchUpdateTasks([
        { id: 'one', updates: { projectId: 'q', sectionId: undefined, boardOrder: 0 } },
        { id: 'two', updates: { projectId: 'q', sectionId: undefined, boardOrder: 1024 } },
    ]);
    const { revision } = unwrap(host.getThingsListView({ list: 'anytime', offset: 0, limit: 10, collapsedGroupIds: ['project:q'] }));
    unwrap(await host.dropListRows({ list: 'anytime', revision, ids: ['three'], group: 'project:q', position: 'end', requestId: crypto.randomUUID() }));
    const view = unwrap(host.getThingsListView({ list: 'anytime', offset: 0, limit: 10 }));
    expect(view.items.flatMap(item => item.type === 'task' ? [item.row.id] : [])).toEqual(['one', 'two', 'three']);
});

it('offers every area and project as a destination, wherever the task is now', async () => {
    const at = new Date().toISOString();
    const project = (id: string, order: number, patch: Partial<Project> = {}): Project => ({
        id, title: id, status: 'active', color: '#94a3b8', order, tagIds: [], createdAt: at, updatedAt: at, ...patch,
    });
    setStorageAdapter({ getData: async (): Promise<AppData> => ({
        tasks: [{ id: 'task', title: 'Task', status: 'next', areaId: 'home', tags: [], contexts: [], createdAt: at, updatedAt: at }],
        projects: [project('loose', 0), project('later', 1, { areaId: 'home', status: 'someday' }), project('garden', 2, { areaId: 'home' }),
            project('report', 3, { areaId: 'work' }), project('old', 4, { status: 'archived' })],
        sections: [], areas: [
            { id: 'work', name: 'Work', color: '#3b82f6', order: 1, createdAt: at, updatedAt: at },
            { id: 'home', name: 'Home', color: '#3b82f6', order: 0, icon: 'House', createdAt: at, updatedAt: at },
        ], settings: { appearance: { projectIcons: { garden: 'Leaf' } } },
    }), saveData: async () => undefined });
    const host = createNativeHostContract({ projectPickerGroups: true });
    unwrap(await host.activate({ writeSafetyReady: true }));

    const picker = unwrap(host.getDestinationPicker({ taskId: 'task' }));
    expect(picker.selected).toEqual({ kind: 'area', id: 'home' });
    expect(picker.areas.map(area => [area.id, area.icon])).toEqual([['home', 'House'], ['work', null]]);
    expect(picker.projects.map(row => [row.project.id, row.areaId, row.deferred])).toEqual([
        ['garden', 'home', false], ['report', 'work', false], ['loose', null, false], ['later', 'home', true],
    ]);
    expect(picker.projects[0].project.icon).toBe('Leaf');
    expect(unwrap(host.getDestinationPicker({})).selected).toBeNull();
    expect(host.getDestinationPicker({ taskId: 'gone' }).ok).toBe(false);
    expect(unwrap(host.getTaskEditorModel({ id: 'task' })).options.projects.map(row => row.id)).toContain('report');
});

it.each([false, true])('undoes a completion back to its place in Today and the project lists (starred: %s)', async (starred) => {
    const { host } = await dropFixture();
    const store = useTaskStore.getState();
    const orders = { three: 0, one: 1, two: 2 };
    for (const [id, order] of Object.entries(orders)) {
        await store.updateTask(id, { focusOrder: order, boardOrder: order, ...(starred && id === 'one' ? { isFocusedToday: true, focusOrder: order } : {}) });
    }
    const read = () => unwrap(host.getThingsListView({ list: 'today', limit: 10, offset: 0 })).items.map(item => item.type === 'task' && item.row.id);
    const before = read();
    expect(before).toEqual(['three', 'one', 'two']);
    const { undo } = unwrap(await host.completeTask({ id: 'one', taskRevision: taskRevisionOf(useTaskStore.getState()._tasksById.get('one')!) }));
    unwrap(await host.undoTaskCompletion({ id: 'one', ...JSON.parse(JSON.stringify(undo)) }));
    expect(read()).toEqual(before);
    expect(useTaskStore.getState()._tasksById.get('one')).toMatchObject({ status: 'next', isFocusedToday: starred, focusOrder: 1, boardOrder: 1 });
});
