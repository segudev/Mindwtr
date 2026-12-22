import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createNativeHostContract, type NativeHostResult } from './native-host-contract';
import { getStorageAdapter, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { getThingsDay, getThingsUpcomingDays } from './things-lists';
import type { AppData } from './types';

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
