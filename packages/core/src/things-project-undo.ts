import { runAfterStoreWriteLock } from './data-transfer-transaction';
import { useTaskStore } from './store';
import { getNextDataChangeAt, nextRevision, sameRevision } from './store-helpers';
import { runStoreCommand } from './store-write-gate';
import type { StoreActionResult, TaskStore } from './store-types';
import type { Project, Section, Task } from './types';

type Undo = () => Promise<StoreActionResult>;
const conflict = { success: false };

function scope(state: TaskStore, project: Project) {
    const sections = state._allSections.filter(row => row.projectId === project.id);
    const ids = new Set(sections.map(row => row.id));
    const tasks = state._allTasks.filter(row => row.projectId === project.id || (row.sectionId && ids.has(row.sectionId)));
    return { project, sections, tasks };
}

function unchanged(state: TaskStore, expected: ReturnType<typeof scope>) {
    if (!sameRevision(state._projectsById.get(expected.project.id), expected.project)) return false;
    const current = scope(state, expected.project);
    return current.tasks.length === expected.tasks.length && current.sections.length === expected.sections.length
        && expected.tasks.every(row => sameRevision(state._tasksById.get(row.id), row))
        && expected.sections.every(row => sameRevision(state._sectionsById.get(row.id), row));
}

function restore<T extends Project | Section | Task>(rows: T[], before: T[], generated: T[], now: string, revBy: string) {
    const originals = new Map(before.map(row => [row.id, row]));
    const remove = new Set(generated.map(row => row.id));
    return rows.map(row => {
        const previous = originals.get(row.id);
        if (previous ? sameRevision(row, previous) : !remove.has(row.id)) return row;
        return { ...(previous ?? { ...row, deletedAt: now }), updatedAt: now, rev: nextRevision(row.rev), revBy };
    });
}

function projectUndo(before: ReturnType<typeof scope>, after: ReturnType<typeof scope>, next?: ReturnType<typeof scope>): Undo {
    return () => runAfterStoreWriteLock(() => runStoreCommand(async () => {
        const state = useTaskStore.getState();
        const device = state.settings.deviceId;
        if (!device || !unchanged(state, after)) return conflict;
        const remove = next && unchanged(state, next) ? next : undefined;
        const originalSections = new Set(before.sections.map(section => section.id));
        const added = after.sections.filter(section => !originalSections.has(section.id));
        const now = new Date().toISOString();
        useTaskStore.setState({
            _allProjects: restore(state._allProjects, [before.project], remove ? [remove.project] : [], now, device),
            _allTasks: restore(state._allTasks, before.tasks, remove?.tasks ?? [], now, device),
            _allSections: restore(state._allSections, before.sections, remove?.sections ?? added, now, device),
            lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt),
        });
        await state.persistSnapshot();
        return { success: true };
    }));
}

export function finishThingsProject(project: Project, cancel: boolean): Promise<StoreActionResult & { undo?: Undo }> {
    return runAfterStoreWriteLock(() => runStoreCommand(async () => {
        const state = useTaskStore.getState();
        if (state._projectsById.get(project.id) !== project || project.deletedAt || project.status === 'archived') return conflict;
        const write = cancel ? state.cancelProject(project.id) : state.updateProject(project.id, { status: 'archived' }, 'complete');
        const after = useTaskStore.getState();
        const archived = after._projectsById.get(project.id);
        const result = await write;
        if (!result.success || archived?.status !== 'archived') return result;
        const next = after._allProjects.find(row => !state._projectsById.has(row.id));
        return { success: true, undo: projectUndo(scope(state, project), scope(after, archived), next && scope(after, next)) };
    }));
}

export function createThingsHeading(selection: Task[], title: string): Promise<StoreActionResult & { undo?: Undo }> {
    return runAfterStoreWriteLock(() => runStoreCommand(async () => {
        const state = useTaskStore.getState();
        const first = selection[0];
        const project = first?.projectId && state._projectsById.get(first.projectId);
        if (!project) return conflict;
        const write = state.addSection(project.id, title, undefined, {
            sectionId: first.sectionId, taskIds: selection.map(task => task.id), selection,
        });
        const after = useTaskStore.getState();
        const section = await write;
        if (!section) return conflict;
        return { success: true, id: section.id, undo: projectUndo(scope(state, project), scope(after, project)) };
    }));
}
