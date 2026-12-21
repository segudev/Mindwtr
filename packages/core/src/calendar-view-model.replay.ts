import { readFileSync } from 'node:fs';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppSettings, Area, ExternalCalendarEvent, ExternalCalendarSubscription, Project, Task } from './index';

type FeedAnswer = 'ready' | 'loading' | 'error' | 'none';

export type CalendarScenario = {
    name: string;
    settings: string;
    taskIds?: string[];
    calendar?: FeedAnswer[];
    actions: [string, ...unknown[]][];
};

type CalendarViewsFixture = {
    timeZone: string;
    now: string;
    deviceLocale: string;
    calendarError: string;
    tasks: Task[];
    projects: Project[];
    areas: Area[];
    calendars: ExternalCalendarSubscription[];
    calendarEvents: ExternalCalendarEvent[];
    settings: Record<string, AppSettings>;
    scenarios: CalendarScenario[];
};

export const loadCalendarViewsFixture = (): CalendarViewsFixture => JSON.parse(
    readFileSync(new URL('./calendar-views.seed.json', import.meta.url), 'utf8'),
);

export function createCalendarRecorder() {
    const log: unknown[][] = [];
    const createdIds = new Map<string, string>();
    const normalize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, entry) => (
        entry === undefined ? '<undefined>' : entry
    )).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (match) => createdIds.get(match) ?? match));
    return { log, createdIds, normalize };
}
type CalendarRecorder = ReturnType<typeof createCalendarRecorder>;

const RECORDED = ['updateTask', 'deleteTask', 'addTask', 'addProject', 'updateSettings'] as const;
type Recorded = (typeof RECORDED)[number];
let realActions: Pick<ReturnType<typeof useTaskStore.getState>, Recorded> | null = null;

const scenarioTasks = (fixture: CalendarViewsFixture, scenario: CalendarScenario): Task[] => (
    scenario.taskIds
        ? fixture.tasks.filter((task) => scenario.taskIds!.includes(task.id))
        : fixture.tasks.filter((task) => task.id !== 't-booked')
);

export async function seedCalendarStore(
    fixture: CalendarViewsFixture,
    scenario: CalendarScenario,
    recorder: CalendarRecorder,
    adapter: { saveData?: (data: unknown) => Promise<void> } = {},
): Promise<void> {
    await flushPendingSave();
    resetForTests();
    const initial = useTaskStore.getState();
    realActions ??= Object.fromEntries(RECORDED.map((name) => [name, initial[name]])) as unknown as NonNullable<typeof realActions>;
    const real = realActions!;
    let data = JSON.parse(JSON.stringify({
        tasks: scenarioTasks(fixture, scenario), projects: fixture.projects, sections: [], areas: fixture.areas, people: [],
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
    const record = (name: string, args: unknown[]) => { recorder.log.push([name, ...(recorder.normalize(args) as unknown[])]); };
    useTaskStore.setState({
        updateTask: async (id, updates) => { record('updateTask', [id, updates]); return real.updateTask(id, updates); },
        deleteTask: async (id) => { record('deleteTask', [id]); return real.deleteTask(id); },
        addTask: async (title, props, options) => {
            record('addTask', [title, props]);
            const result = await real.addTask(title, props, options);
            if (result.id) recorder.createdIds.set(result.id, `<created:${title}>`);
            return result;
        },
        addProject: async (title, color, props) => {

            const { id: _id, ...rest } = props ?? {};
            const shown = props && 'id' in props ? (Object.keys(rest).length > 0 ? rest : undefined) : props;
            record('addProject', [title, color, shown]);
            const result = await real.addProject(title, color, props);
            if (result?.id) recorder.createdIds.set(result.id, `<created:${title}>`);
            return result;
        },
        updateSettings: async (updates) => { record('updateSettings', [updates]); return real.updateSettings(updates); },
    });
}
