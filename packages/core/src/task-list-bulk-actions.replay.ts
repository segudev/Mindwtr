import { readFileSync } from 'node:fs';
import { createNativeHostContract, type NativeHostResult } from './native-host-contract';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { type TaskListBulkScreen } from './task-list-bulk-actions';
import type { AppSettings, Area, Project, Task } from './types';

type BulkScenarioAction = [string, ...unknown[]];
type BulkScenario = { name: string; list: TaskListBulkScreen; actions: BulkScenarioAction[] };
type BulkActionsFixture = {
    timeZone: string;
    now: string;
    tasks: Task[];
    projects: Project[];
    areas: Area[];
    settings: AppSettings;
    scenarios: BulkScenario[];
};

export const loadBulkActionsFixture = (): BulkActionsFixture => JSON.parse(
    readFileSync(new URL('./task-list-bulk-actions.seed.json', import.meta.url), 'utf8'),
) as BulkActionsFixture;

export const normalize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, entry) => (
    entry === undefined ? '<undefined>' : entry
)));

type StoreState = ReturnType<typeof useTaskStore.getState>;
type RealActions = Pick<StoreState, 'batchMoveTasks' | 'batchDeleteTasks' | 'batchUpdateTasks' | 'restoreTask' | 'updateTask' | 'deleteTask'>;
let realActions: RealActions | null = null;

export async function seedBulkActionsStore(fixture: BulkActionsFixture, log: unknown[], saveData?: (data: unknown) => Promise<void>) {
    await flushPendingSave();
    resetForTests();
    const initial = useTaskStore.getState();
    realActions ??= {
        batchMoveTasks: initial.batchMoveTasks,
        batchDeleteTasks: initial.batchDeleteTasks,
        batchUpdateTasks: initial.batchUpdateTasks,
        restoreTask: initial.restoreTask,
        updateTask: initial.updateTask,
        deleteTask: initial.deleteTask,
    };
    const real = realActions;
    let data = JSON.parse(JSON.stringify({
        tasks: fixture.tasks, projects: fixture.projects, sections: [], areas: fixture.areas, people: [], settings: fixture.settings,
    }));
    setStorageAdapter({
        getData: async () => data,
        saveData: async (next) => {
            await saveData?.(next);
            data = JSON.parse(JSON.stringify(next));
        },
    });
    useTaskStore.setState({
        ...real,
        _allTasks: [], _allProjects: [], _allSections: [], _allAreas: [], _allPeople: [],
        settings: {}, error: null, persistenceFailure: null, isLoading: false, editLockCount: 0, lastDataChangeAt: 0,
        highlightTaskId: null,
    });
    await useTaskStore.getState().fetchData({ throwOnError: true });
    await flushPendingSave();
    if (useTaskStore.getState()._allTasks.length !== fixture.tasks.length) throw new Error('Store seed did not load');
    const record = (name: string, args: unknown[]) => { log.push([name, ...(normalize(args) as unknown[])]); };
    useTaskStore.setState({
        batchMoveTasks: async (ids, status) => { record('batchMoveTasks', [ids, status]); return real.batchMoveTasks(ids, status); },
        batchDeleteTasks: async (ids) => { record('batchDeleteTasks', [ids]); return real.batchDeleteTasks(ids); },
        batchUpdateTasks: async (updates) => { record('batchUpdateTasks', [updates]); return real.batchUpdateTasks(updates); },
        restoreTask: async (id) => { record('restoreTask', [id]); return real.restoreTask(id); },
        updateTask: async (id, updates) => { record('updateTask', [id, updates]); return real.updateTask(id, updates); },
        deleteTask: async (id) => { record('deleteTask', [id]); return real.deleteTask(id); },
    });
}

export const value = <T,>(result: NativeHostResult<T>): T => {
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
    return result.value;
};

export async function openBulkActionsHost() {
    const host = createNativeHostContract();
    value(await host.setLanguage({ storedLanguage: 'en', systemLocale: null }));
    value(await host.activate({ writeSafetyReady: true }));
    return host;
}

let requestCount = 0;

export const requestId = () => `00000000-0000-4000-8000-${String(++requestCount).padStart(12, '0')}`;
