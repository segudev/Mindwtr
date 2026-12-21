import { readFileSync } from 'node:fs';
import { type ArchiveTaskGroupBy } from './archive-view-model';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppSettings, Area, Project, Task, TaskSortBy } from './types';

export type ListViewsScenario = {
    name: string;
    settings: string;
    taskIds?: string[];
    projectIds?: string[];
    route?: { token?: string | string[] };
    stored?: { groupBy?: ArchiveTaskGroupBy; sortBy?: TaskSortBy };
};
export type ListViewsPart = {
    timeZone: string;
    now: string;
    tasks: Task[];
    projects: Project[];
    areas: Area[];
    settings: Record<string, AppSettings>;
    scenarios: ListViewsScenario[];
};
type ListViewsFixture = {
    contexts: ListViewsPart;
    archive: ListViewsPart;
    trash: ListViewsPart;
};

export const loadListViewsFixture = (): ListViewsFixture => JSON.parse(
    readFileSync(new URL('./list-views.seed.json', import.meta.url), 'utf8'),
);

const RECORDED = [
    'updateTask', 'deleteTask', 'restoreTask', 'restoreTasks', 'restoreProject', 'purgeTask', 'purgeTasks', 'purgeProject',
    'batchMoveTasks', 'batchDeleteTasks', 'batchUpdateTasks', 'updateProject', 'deleteProject',
] as const;
type StoreActions = Record<(typeof RECORDED)[number], (...args: unknown[]) => Promise<unknown>>;
let realActions: StoreActions | null = null;

export function createWriteRecorder() {
    const log: unknown[][] = [];
    const encode = (args: unknown[]) => JSON.parse(JSON.stringify(args.map((arg) => (
        arg && typeof arg === 'object' && !Array.isArray(arg)
            ? Object.fromEntries(Object.entries(arg).map(([key, value]) => [key, value === undefined ? '<undefined>' : value]))
            : arg
    )), (_key, value) => (value === undefined ? '<undefined>' : value))) as unknown[];
    return { log, encode };
}
type WriteRecorder = ReturnType<typeof createWriteRecorder>;

export async function seedListViewsStore(
    part: ListViewsPart,
    scenario: ListViewsScenario,
    recorder: WriteRecorder,
    adapter: { saveData?: (data: unknown) => Promise<void> } = {},
): Promise<void> {
    await flushPendingSave();
    resetForTests();
    const initial = useTaskStore.getState() as unknown as StoreActions;
    realActions ??= Object.fromEntries(RECORDED.map((name) => [name, initial[name]])) as StoreActions;
    const real = realActions;
    const tasks = scenario.taskIds ? part.tasks.filter((task) => scenario.taskIds!.includes(task.id)) : part.tasks;
    const projects = scenario.projectIds ? part.projects.filter((project) => scenario.projectIds!.includes(project.id)) : part.projects;
    let data = JSON.parse(JSON.stringify({ tasks, projects, sections: [], areas: part.areas, people: [], settings: part.settings[scenario.settings] }));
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
        highlightTaskId: null,
    } as never);
    await useTaskStore.getState().fetchData({ throwOnError: true });
    await flushPendingSave();

    let moving = 0;
    useTaskStore.setState(Object.fromEntries(RECORDED.map((name) => [name, async (...args: unknown[]) => {
        if (!(name === 'batchUpdateTasks' && moving > 0)) recorder.log.push([name, ...recorder.encode(args)]);
        if (name !== 'batchMoveTasks') return real[name](...args);
        moving += 1;
        try {
            return await real[name](...args);
        } finally {
            moving -= 1;
        }
    }])) as never);
}
