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
