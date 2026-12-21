import { readFileSync } from 'node:fs';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppSettings, Area, Project, Task, TaskPriority } from './types';

type Picker = 'project' | 'area' | 'context' | 'priority';
type QuickCaptureAction =
    | ['type', string]
    | ['note', string]
    | ['save']
    | ['saveAndEdit']
    | ['addAnother', boolean]
    | ['focus']
    | ['more']
    | ['quickDate', 'today' | 'tomorrow' | 'next_week']
    | ['pickDue', string]
    | ['pickDueTime', string]
    | ['clearDueTime']
    | ['clearDue']
    | ['openPicker', Picker]
    | ['closePicker', Picker]
    | ['query', 'project' | 'area' | 'context', string]
    | ['submitQuery', 'project' | 'area' | 'context']
    | ['selectProject', string | null]
    | ['selectArea', string | null]
    | ['selectPriority', TaskPriority | null]
    | ['toggleContext', string]
    | ['removeContext', string]
    | ['clearContexts']
    | ['addContexts']
    | ['reset', 'project' | 'area' | 'priority' | 'contexts']
    | ['confirmBulk']
    | ['cancelBulk']
    | ['close']
    | ['reopen']
    | ['elsewhere', { title: string; contexts?: string[] }];
type QuickCaptureScenario = {
    name: string;
    settings: string;
    initialProps?: Partial<Task>;
    initialValue?: string;
    addAnotherPreference?: boolean;
    actions: QuickCaptureAction[];
};
export type QuickCaptureFixture = {
    timeZone: string;
    now: string;
    tasks: Task[];
    projects: Project[];
    areas: Area[];
    settings: Record<string, AppSettings>;
    scenarios: QuickCaptureScenario[];
};

export const loadQuickCaptureFixture = (): QuickCaptureFixture => JSON.parse(
    readFileSync(new URL('./quick-capture.seed.json', import.meta.url), 'utf8'),
) as QuickCaptureFixture;

type Recorder = { log: unknown[]; createdIds: Map<string, string> };
type RealActions = Pick<ReturnType<typeof useTaskStore.getState>, 'addTask' | 'addTasks' | 'addProject' | 'addArea'>;
let realActions: RealActions | null = null;

const normalizeWith = (recorder: Recorder) => (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, entry) => (
    entry === undefined ? '<undefined>' : entry
)).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (match) => recorder.createdIds.get(match) ?? '<uuid>'));

export async function seedQuickCaptureStore(
    fixture: QuickCaptureFixture,
    scenario: Pick<QuickCaptureScenario, 'settings'>,
    adapter: { saveData?: (data: unknown) => Promise<void> } = {},
): Promise<Recorder> {
    resetForTests();
    const initial = useTaskStore.getState();
    realActions ??= { addTask: initial.addTask, addTasks: initial.addTasks, addProject: initial.addProject, addArea: initial.addArea };
    const real = realActions;
    const recorder: Recorder = { log: [], createdIds: new Map() };
    const normalize = normalizeWith(recorder);
    const encode = (args: unknown[]) => normalize(args.map((arg) => (
        arg && typeof arg === 'object' && !Array.isArray(arg)
            ? Object.fromEntries(Object.entries(arg).map(([key, value]) => [key, value === undefined ? '<undefined>' : value]))
            : arg
    )));
    const data = JSON.parse(JSON.stringify({
        tasks: fixture.tasks, projects: fixture.projects, sections: [], areas: fixture.areas, people: [],
        settings: scenario.settings === 'base' ? {} : fixture.settings[scenario.settings],
    }));
    await flushPendingSave();
    let stored = data;
    setStorageAdapter({
        getData: async () => stored,
        saveData: async (next) => {
            await adapter.saveData?.(next);
            stored = JSON.parse(JSON.stringify(next));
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
    if (useTaskStore.getState()._allTasks.length !== data.tasks.length) throw new Error('Store seed did not load');
    const log = (name: string, args: unknown[]) => { recorder.log.push([name, ...encode(args) as unknown[]]); };

    const withoutId = <T extends object>(props: T | undefined) => {
        if (!props || !('id' in props)) return props;
        const { id: _id, ...rest } = props as T & { id: unknown };
        return Object.keys(rest).length > 0 ? rest : undefined;
    };
    useTaskStore.setState({
        addTask: async (title, props, options) => {
            log('addTask', [title, props]);
            const result = await real.addTask(title, props, options);
            if (result.id) recorder.createdIds.set(result.id, `<created:${title}>`);
            return result;
        },
        addTasks: async (items) => {
            log('addTasks', [items]);
            const result = await real.addTasks(items);
            result.ids?.forEach((id, index) => recorder.createdIds.set(id, `<created:${items[index]?.title}>`));
            return result;
        },
        addProject: async (title, color, props) => {
            log('addProject', [title, color, withoutId(props)]);
            const created = await real.addProject(title, color, props);
            if (created) recorder.createdIds.set(created.id, `<created-project:${title}>`);
            return created;
        },
        addArea: async (name, props) => {
            log('addArea', [name, withoutId(props)]);
            const created = await real.addArea(name, props);
            if (created) recorder.createdIds.set(created.id, `<created-area:${name}>`);
            return created;
        },
    });
    return recorder;
}
