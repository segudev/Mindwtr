import { readFileSync } from 'node:fs';
import type { ReviewSuggestion } from './ai/types';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppSettings, Area, ExternalCalendarEvent, Project, Task } from './index';

type ReviewPart = 'review' | 'weeklyReview' | 'dailyReview';
export type ReviewScenario = {
    name: string;
    settings: string;
    taskIds?: string[];
    projectIds?: string[];
    calendar?: 'events' | 'error' | 'none';
    storage?: Record<string, string>;
    actions: [string, ...unknown[]][];
};
export type ReviewFixturePart = {
    timeZone: string;
    now: string;
    tasks: Task[];
    projects: Project[];
    areas: Area[];
    calendarEvents: ExternalCalendarEvent[];
    settings: Record<string, AppSettings>;
    scenarios: ReviewScenario[];
    aiSuggestions?: ReviewSuggestion[];
};
type ReviewViewsFixture = Record<ReviewPart, ReviewFixturePart>;

export const loadReviewViewsFixture = (): ReviewViewsFixture => JSON.parse(
    readFileSync(new URL('./review-views.seed.json', import.meta.url), 'utf8'),
);

export function createReviewRecorder() {
    const log: unknown[][] = [];
    const createdIds = new Map<string, string>();
    const normalize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, entry) => (
        entry === undefined ? '<undefined>' : entry
    )).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (match) => createdIds.get(match) ?? match));
    return { log, createdIds, normalize };
}
type ReviewRecorder = ReturnType<typeof createReviewRecorder>;

const RECORDED = ['updateTask', 'deleteTask', 'restoreTask', 'addTask', 'batchUpdateTasks', 'batchMoveTasks', 'batchDeleteTasks'] as const;
type Recorded = (typeof RECORDED)[number];
let realActions: Pick<ReturnType<typeof useTaskStore.getState>, Recorded> | null = null;

export async function seedReviewStore(
    part: ReviewFixturePart,
    scenario: ReviewScenario,
    recorder: ReviewRecorder,
    adapter: { saveData?: (data: unknown) => Promise<void> } = {},
): Promise<void> {
    await flushPendingSave();
    resetForTests();
    const initial = useTaskStore.getState();
    realActions ??= Object.fromEntries(RECORDED.map((name) => [name, initial[name]])) as unknown as NonNullable<typeof realActions>;
    const real = realActions!;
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
    });
    await useTaskStore.getState().fetchData({ throwOnError: true });
    await flushPendingSave();
    const record = (name: string, args: unknown[]) => { recorder.log.push([name, ...(recorder.normalize(args) as unknown[])]); };
    useTaskStore.setState({
        updateTask: async (id, updates) => { record('updateTask', [id, updates]); return real.updateTask(id, updates); },
        deleteTask: async (id) => { record('deleteTask', [id]); return real.deleteTask(id); },
        restoreTask: async (id) => { record('restoreTask', [id]); return real.restoreTask(id); },
        addTask: async (title, props, options) => {
            record('addTask', [title, props]);
            const result = await real.addTask(title, props, options);
            if (result.id) recorder.createdIds.set(result.id, `<created:${title}>`);
            return result;
        },
        batchUpdateTasks: async (updates) => { record('batchUpdateTasks', [updates]); return real.batchUpdateTasks(updates); },
        batchMoveTasks: async (ids, status) => { record('batchMoveTasks', [ids, status]); return real.batchMoveTasks(ids, status); },
        batchDeleteTasks: async (ids) => { record('batchDeleteTasks', [ids]); return real.batchDeleteTasks(ids); },
    });
}
