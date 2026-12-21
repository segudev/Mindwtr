import { readFileSync } from 'node:fs';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppSettings, Area, Project, Task } from './types';

type InboxViewAction = [string, ...unknown[]];
export type InboxViewScenario = { name: string; settings: string; omit?: string[]; extra?: number; actions: InboxViewAction[] };
type InboxViewFixture = {
    timeZone: string;
    now: string;
    tasks: Task[];
    extraTasks: Task[];
    projects: Project[];
    areas: Area[];
    settings: Record<string, AppSettings>;
    scenarios: InboxViewScenario[];
};

export const loadInboxViewFixture = (): InboxViewFixture => JSON.parse(
    readFileSync(new URL('./inbox-view.seed.json', import.meta.url), 'utf8'),
);

const normalize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, entry) => (
    entry === undefined ? '<undefined>' : entry
)));

let realUpdateSettings: ReturnType<typeof useTaskStore.getState>['updateSettings'] | null = null;

export async function seedInboxStore(
    fixture: InboxViewFixture,
    scenario: Pick<InboxViewScenario, 'settings' | 'omit' | 'extra'>,
    writes: unknown[],
    adapter: { saveData?: (data: unknown) => Promise<void> } = {},
): Promise<void> {
    await flushPendingSave();
    resetForTests();
    realUpdateSettings ??= useTaskStore.getState().updateSettings;
    const real = realUpdateSettings;
    const omit = scenario.omit ?? [];
    let data = JSON.parse(JSON.stringify({
        tasks: [...fixture.tasks.filter((task) => !omit.includes(task.id)), ...fixture.extraTasks.slice(0, scenario.extra ?? 0)],
        projects: fixture.projects,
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
        updateSettings: real,
        _allTasks: [], _allProjects: [], _allSections: [], _allAreas: [], _allPeople: [],
        settings: {}, error: null, persistenceFailure: null, isLoading: false, editLockCount: 0, lastDataChangeAt: 0,
    });
    await useTaskStore.getState().fetchData({ throwOnError: true });
    await flushPendingSave();
    useTaskStore.setState({
        updateSettings: async (updates) => { writes.push(['updateSettings', normalize(updates)]); return real(updates); },
    });
}
