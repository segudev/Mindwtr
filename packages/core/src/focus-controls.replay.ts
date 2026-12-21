import { readFileSync } from 'node:fs';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppSettings, Area, Project, Task } from './types';

type FocusControlsScenario = { name: string; settings: string; taskIds?: string[] };
type FocusControlsFixture = {
    timeZone: string;
    now: string;
    tasks: Task[];
    projects: Project[];
    areas: Area[];
    settings: Record<string, AppSettings>;
    scenarios: FocusControlsScenario[];
};

export const loadFocusControlsFixture = (): FocusControlsFixture => JSON.parse(
    readFileSync(new URL('./focus-controls.seed.json', import.meta.url), 'utf8'),
);

const writeLog: unknown[] = [];

export const focusControlsWrites = (): unknown[] => writeLog;
let knownIds = new Set<string>();
const normalize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, entry) => (
    entry === undefined ? '<undefined>' : entry
)).replace(/"([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})"/g, (match, id) => (
    knownIds.has(id) ? match : '"<new>"'
)));

let realActions: Pick<ReturnType<typeof useTaskStore.getState>, 'updateSettings' | 'reorderFocusedTasks'> | null = null;

export async function seedFocusControlsStore(
    fixture: FocusControlsFixture,
    scenario: FocusControlsScenario,
    adapter: { saveData?: (data: unknown) => Promise<void> } = {},
): Promise<void> {
    writeLog.length = 0;
    await flushPendingSave();
    resetForTests();
    const initial = useTaskStore.getState();
    realActions ??= { updateSettings: initial.updateSettings, reorderFocusedTasks: initial.reorderFocusedTasks };
    const real = realActions;
    const settings = fixture.settings[scenario.settings];
    knownIds = new Set((settings.savedFilters ?? []).map((filter) => filter.id));
    const tasks = scenario.taskIds ? fixture.tasks.filter((task) => scenario.taskIds!.includes(task.id)) : fixture.tasks;
    let data = JSON.parse(JSON.stringify({ tasks, projects: fixture.projects, sections: [], areas: fixture.areas, people: [], settings }));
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
    if (useTaskStore.getState()._allTasks.length !== tasks.length) throw new Error('Store seed did not load');
    useTaskStore.setState({
        updateSettings: async (updates) => {
            writeLog.push(['updateSettings', normalize(updates)]);
            return real.updateSettings(updates);
        },
        reorderFocusedTasks: async (ids) => {
            writeLog.push(['reorderFocusedTasks', [...ids]]);
            return real.reorderFocusedTasks(ids);
        },
    });
}
