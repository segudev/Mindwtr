import { readFileSync } from 'node:fs';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppSettings, Area, Project, Task } from './types';

type BoardScenario = { name: string; settings: string; taskIds?: string[]; actions: [string, ...unknown[]][] };
export type BoardFixturePart = {
    timeZone: string;
    now: string;
    tasks: Task[];
    projects: Project[];
    areas: Area[];
    settings: Record<string, AppSettings>;
    scenarios: BoardScenario[];
};
type BoardViewsFixture = { board: BoardFixturePart };

export const loadBoardViewsFixture = (): BoardViewsFixture => JSON.parse(
    readFileSync(new URL('./board-views.seed.json', import.meta.url), 'utf8'),
);

const REFUSED_COPY = 'n-locked';

export function createBoardRecorder() {
    const log: unknown[][] = [];
    const createdIds = new Map<string, string>();
    const normalize = (value: unknown): unknown => JSON.parse(JSON.stringify(value, (_key, entry) => (
        entry === undefined ? '<undefined>' : entry
    )).replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (match) => createdIds.get(match) ?? match));
    return { log, createdIds, normalize };
}
type BoardRecorder = ReturnType<typeof createBoardRecorder>;

type Recorded = 'updateTask' | 'deleteTask' | 'duplicateTask' | 'reorderBoardTasks';
let realActions: Pick<ReturnType<typeof useTaskStore.getState>, Recorded> | null = null;

export async function seedBoardStore(
    part: BoardFixturePart,
    scenario: BoardScenario,
    recorder: BoardRecorder,
    adapter: { saveData?: (data: unknown) => Promise<void> } = {},
): Promise<void> {
    await flushPendingSave();
    resetForTests();
    const initial = useTaskStore.getState();
    realActions ??= {
        updateTask: initial.updateTask, deleteTask: initial.deleteTask, duplicateTask: initial.duplicateTask, reorderBoardTasks: initial.reorderBoardTasks,
    };
    const real = realActions;
    const tasks = scenario.taskIds ? part.tasks.filter((task) => scenario.taskIds!.includes(task.id)) : part.tasks;
    let data = JSON.parse(JSON.stringify({ tasks, projects: part.projects, sections: [], areas: part.areas, people: [], settings: part.settings[scenario.settings] }));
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
        reorderBoardTasks: async (status, ids, movedTaskId) => { record('reorderBoardTasks', [status, ids, movedTaskId]); return real.reorderBoardTasks(status, ids, movedTaskId); },
        duplicateTask: async (id, asNextAction, copyId) => {
            record('duplicateTask', [id, asNextAction]);
            if (id === REFUSED_COPY) return { success: false, error: 'Copy refused' };
            const result = await real.duplicateTask(id, asNextAction, copyId);
            if (result.id) recorder.createdIds.set(result.id, `<copy:${id}>`);
            return result;
        },
    });
}
