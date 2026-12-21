import { readFileSync } from 'node:fs';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppSettings, Area, Project, Task } from './types';

type Screen = 'more' | 'waiting' | 'someday' | 'someday-sections' | 'reference' | 'done';
type MenuViewAction = [string, ...unknown[]];
export type MenuViewScenario = {
    name: string;
    screen: Screen;
    settings: string;
    omit?: string[];
    storage?: Record<string, string>;
    actions: MenuViewAction[];
};
type MenuViewsFixture = {
    timeZone: string;
    now: string;
    tasks: Task[];
    projects: Project[];
    areas: Area[];
    settings: Record<string, AppSettings>;
    scenarios: MenuViewScenario[];
};

export const loadMenuViewsFixture = (): MenuViewsFixture => JSON.parse(
    readFileSync(new URL('./menu-views.seed.json', import.meta.url), 'utf8'),
);

const UUID_OR_SECTION_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|someday-[0-9a-z]+-[0-9a-z]+/g;

export function createWriteRecorder() {
    const log: unknown[] = [];
    const createdIds = new Map<string, string>();
    const normalize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, entry) => (
        entry === undefined ? '<undefined>' : entry
    )).replace(UUID_OR_SECTION_ID, (match) => (
        createdIds.get(match) ?? match
    )));
    const encodeArgs = (args: unknown[]) => normalize(args.map((arg) => (
        arg && typeof arg === 'object' && !Array.isArray(arg)
            ? Object.fromEntries(Object.entries(arg).map(([key, value]) => [key, value === undefined ? '<undefined>' : value]))
            : arg
    ))) as unknown[];
    return { log, createdIds, normalize, encodeArgs };
}
type WriteRecorder = ReturnType<typeof createWriteRecorder>;

type RecordedActions = 'updateTask' | 'deleteTask' | 'addTask' | 'updateProject' | 'updateSettings' | 'batchUpdateTasks' | 'batchMoveTasks' | 'batchDeleteTasks';
let realActions: Pick<ReturnType<typeof useTaskStore.getState>, RecordedActions> | null = null;

export async function seedMenuViewsStore(
    fixture: MenuViewsFixture,
    scenario: MenuViewScenario,
    recorder: WriteRecorder,
    adapter: { saveData?: (data: unknown) => Promise<void> } = {},
): Promise<void> {
    await flushPendingSave();
    resetForTests();
    const initial = useTaskStore.getState();
    realActions ??= {
        updateTask: initial.updateTask,
        deleteTask: initial.deleteTask,
        addTask: initial.addTask,
        updateProject: initial.updateProject,
        updateSettings: initial.updateSettings,
        batchUpdateTasks: initial.batchUpdateTasks,
        batchMoveTasks: initial.batchMoveTasks,
        batchDeleteTasks: initial.batchDeleteTasks,
    };
    const real = realActions;
    const omit = scenario.omit ?? [];
    let data = JSON.parse(JSON.stringify({
        tasks: fixture.tasks.filter((task) => !omit.includes(task.id)),
        projects: fixture.projects.filter((project) => !omit.includes(project.id)),
        sections: [],
        areas: fixture.areas,
        people: [],
        settings: fixture.settings[scenario.settings],
    }));
    setStorageAdapter({
        getData: async () => data,
        saveData: async (next) => {
            await adapter.saveData?.(next);
            data = JSON.parse(JSON.stringify(next));
        },
    });
    useTaskStore.setState({
        ...real,
        _allTasks: [], _allProjects: [], _allSections: [], _allAreas: [], _allPeople: [],
        settings: {}, error: null, persistenceFailure: null, isLoading: false, editLockCount: 0, lastDataChangeAt: 0,
    });
    await useTaskStore.getState().fetchData({ throwOnError: true });
    await flushPendingSave();
    const { log, createdIds, encodeArgs } = recorder;
    const record = (name: string, args: unknown[]) => { log.push([name, ...encodeArgs(args)]); };
    useTaskStore.setState({
        updateTask: async (id, updates) => { record('updateTask', [id, updates]); return real.updateTask(id, updates); },
        deleteTask: async (id) => { record('deleteTask', [id]); return real.deleteTask(id); },
        addTask: async (title, props, options) => {
            record('addTask', [title, props]);
            const result = await real.addTask(title, props, options);
            if (result.id) createdIds.set(result.id, `<created:${title}>`);
            return result;
        },
        updateProject: async (id, updates) => { record('updateProject', [id, updates]); return real.updateProject(id, updates); },
        updateSettings: async (updates) => {
            updates.gtd?.viewSections?.someday?.forEach((section) => {
                const id = String(section?.id);
                if (id.replace(UUID_OR_SECTION_ID, '') === '' && !createdIds.has(id)) createdIds.set(id, `<created:${section.title}>`);
            });
            record('updateSettings', [updates]);
            return real.updateSettings(updates);
        },
        batchUpdateTasks: async (updates) => { record('batchUpdateTasks', [updates]); return real.batchUpdateTasks(updates); },
        batchMoveTasks: async (ids, status) => { record('batchMoveTasks', [ids, status]); return real.batchMoveTasks(ids, status); },
        batchDeleteTasks: async (ids) => { record('batchDeleteTasks', [ids]); return real.batchDeleteTasks(ids); },
    });
}
