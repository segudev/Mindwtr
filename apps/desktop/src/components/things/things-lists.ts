import {
    createTaskCancellationUndo, prepareSectionMoveToProject, runStoreCommand, sameRevision, undoTaskCompletion, DEFAULT_PROJECT_COLOR, flushPendingSave, getTaskReminderPolicy, getThingsMovePatch, getThingsWhenPatch, THINGS_NEW_TASK, useTaskStore,
    type Project, type StoreActionResult, type TranslateFn, type Task, type ThingsDestination, type ThingsList, type ThingsWhen,
} from '@mindwtr/core';
import { useUiStore } from '../../store/ui-store';
import { registerUndoableAction, showUndoToast } from '../../lib/undo-registry';

export const headingDragType = 'application/x-mindwtr-heading';

const views: Record<string, ThingsList> = {
    agenda: 'today', calendar: 'upcoming', next: 'anytime', history: 'logbook', archived: 'logbook', done: 'logbook',
    inbox: 'inbox', waiting: 'waiting', reference: 'reference', someday: 'someday',
};

export function desktopView(list: string) {
    return Object.keys(views).find(key => views[key] === list) ?? list;
}

export function desktopList(view: string, projectId?: string | null): ThingsList | undefined {
    if (view === 'projects') return projectId ? `project:${projectId}` : undefined;
    if (view.startsWith('project:') || view.startsWith('area:')) return view as ThingsList;
    return views[view];
}

export function canMoveTo(view: string) {
    const list = desktopList(view);
    return list && getThingsMovePatch(list, THINGS_NEW_TASK, new Date()) !== undefined;
}

export async function saveListChange(write: () => Promise<StoreActionResult | void>, failure: string) {
    try {
        const result = await write();
        if (result && !result.success) {
            useUiStore.getState().showToast(result.error || failure, 'error');
            return false;
        }
        await flushPendingSave();
        return true;
    } catch {
        useUiStore.getState().showToast(failure, 'error');
        return false;
    }
}

type Change = { id: string; updates: Partial<Task> };
function writeChanges(changes: Change[]) {
    const store = useTaskStore.getState();
    if (changes.length === 1) return store.updateTask(changes[0].id, changes[0].updates);
    return store.batchUpdateTasks(changes);
}

export async function updateListTasks(
    ids: string[], patch: (task: Task) => Partial<Task> | undefined, failure: string, todayOrder?: string[], createdProject?: Project,
) {
    const store = useTaskStore.getState();
    const changes: Change[] = [];
    for (const id of ids) {
        const task = store._tasksById.get(id);
        if (!task || task.deletedAt || task.purgedAt) return;
        const updates = patch(task);
        if (updates) changes.push({ id, updates });
    }
    if (changes.length && !await saveListChange(() => writeChanges(changes), failure)) return;
    if (todayOrder) await saveListChange(() => store.reorderThingsToday(todayOrder), failure);
    registerListUndo(todayOrder ? store._allTasks : ids.map(id => store._tasksById.get(id)!), changes, failure, undefined, createdProject);
}

const scheduleFields: (keyof Task)[] = [
    'startTime', 'dueDate', 'isFocusedToday', 'relativeStartOffset', 'reminderPolicy', 'startReminderLeadMinutes',
];

export function registerCardScheduleUndo(before: Task, patch: Partial<Task>, failure: string) {
    if (!scheduleFields.some(key => key in patch)) return;
    const fields = scheduleFields.concat('status').filter(key => key in patch);
    const updates = Object.fromEntries(fields.map(key => [key, patch[key]]));
    registerListUndo([before], [{ id: before.id, updates }], failure);
}

export async function saveTaskOrder(
    kind: 'board' | 'project', write: () => Promise<StoreActionResult | void>, failure: string,
) {
    const before = useTaskStore.getState()._allTasks;
    if (await saveListChange(write, failure)) {
        registerListUndo(before, [], failure, kind === 'board' ? ['boardOrder'] : ['sectionId', 'order', 'orderNum']);
    }
}

function registerListUndo(before: Task[], changes: Change[], failure: string, orderFields: (keyof Task)[] = ['focusOrder'], createdProject?: Project) {
    const after = useTaskStore.getState()._tasksById;
    const byId = new Map(changes.map(change => [change.id, change.updates]));
    const undo: Change[] = [];
    for (const task of before) {
        const current = after.get(task.id);
        if (!current || current === task) continue;
        const patch = byId.get(task.id);
        const fields: (keyof Task)[] = patch ? [
            ...Object.keys(patch) as (keyof Task)[], 'focusOrder', 'boardOrder', 'isFocusedToday', 'relativeStartOffset', 'order', 'orderNum', 'pushCount',
        ] : orderFields;
        const keys = fields.filter(key => current[key] !== task[key]);
        if (!keys.length) continue;
        const updates = Object.fromEntries(keys.map(key => [key, key === 'reminderPolicy' ? getTaskReminderPolicy(task) : task[key]]));
        undo.push({ id: task.id, updates });
    }
    if (undo.length) registerUndoableAction(() => {
        const latest = useTaskStore.getState()._tasksById;
        const changedAgain = undo.some(({ id, updates }) => {
            const task = latest.get(id);
            const expected = after.get(id);
            return !task || task.deletedAt || task.purgedAt || !expected ||
                (Object.keys(updates) as (keyof Task)[]).some(key => task[key] !== expected[key]);
        });
        if (changedAgain) useUiStore.getState().showToast(failure, 'error');
        else void saveListChange(async () => {
            const result = await writeChanges(undo);
            if (!result.success || !createdProject) return result;
            return runStoreCommand(async () => {
                const state = useTaskStore.getState();
                const id = createdProject.id;
                if (!sameRevision(state._projectsById.get(id), createdProject) || state._allTasks.some(task => task.projectId === id)
                    || state._allSections.some(section => section.projectId === id)) return result;
                return state.deleteProject(id);
            });
        }, failure);
    });
}

export async function createProjectAndMove(ids: string[], name: string, failure: string) {
    const store = useTaskStore.getState();
    if (!ids.length || ids.some(id => !store._tasksById.has(id) || store._tasksById.get(id)?.deletedAt)) return;
    let target: Project | undefined;
    const created = await saveListChange(async () => {
        const project = await store.addProject(name, DEFAULT_PROJECT_COLOR);
        if (!project) return { success: false, error: useTaskStore.getState().error || failure };
        target = project;
    }, failure);
    if (!created || !target) return;
    const destination = `project:${target.id}` as const;
    const now = new Date();
    await updateListTasks(ids, task => getThingsMovePatch(destination, task, now), failure, undefined,
        store._projectsById.has(target.id) ? undefined : target);
}

export function moveListTasks(ids: string[], destination: ThingsDestination | undefined, failure: string, sectionId?: string) {
    if (!destination) return;
    const now = new Date();
    if (sectionId && !useTaskStore.getState()._allSections.some(section =>
        section.id === sectionId && !section.deletedAt && destination === 'project:' + section.projectId)) {
        useUiStore.getState().showToast(failure, 'error');
        return;
    }
    return updateListTasks(ids, task => {
        const patch = getThingsMovePatch(destination, task, now);
        return patch && sectionId ? { ...patch, sectionId } : patch;
    }, failure);
}

export function scheduleListTasks(ids: string[], value: ThingsWhen, failure: string) {
    const now = new Date();
    const { settings } = useTaskStore.getState();
    return updateListTasks(ids, task => getThingsWhenPatch(value, task, now, settings), failure);
}

export async function moveHeading(source: string, id: string, destination: string, failure: string) {
    return saveListChange(async () => {
        const store = useTaskStore.getState();
        const plan = prepareSectionMoveToProject(store, id, destination);
        if (!plan.ok || plan.command.sourceProjectId !== source) return { success: false };
        const result = await store.moveSectionToProject(plan.command);
        if (!result.success) return { success: false };
        registerUndoableAction(() => void saveListChange(() => store.undoMoveSectionToProject(result.receipt), failure));
    }, failure);
}

export async function completeListSelection(tasks: Task[], failure: string) {
    const store = useTaskStore.getState();
    if (tasks.some(task => store._tasksById.get(task.id) !== task)) return;
    if (!await saveListChange(() => store.batchMoveTasks(tasks.map(task => task.id), 'done'), failure)) return;
    const completed = useTaskStore.getState()._tasksById;
    registerUndoableAction(() => void saveListChange(async () => {
        for (const task of tasks) {
            const expected = completed.get(task.id);
            if (expected?.status === 'done' && sameRevision(useTaskStore.getState()._tasksById.get(task.id), expected))
                await undoTaskCompletion(task.id, task.status, !!task.isFocusedToday, { expected });
        }
    }, failure));
}

export async function cancelListTask(id: string, t: TranslateFn) {
    const store = useTaskStore.getState();
    const before = store._tasksById.get(id);
    if (!before || before.status === 'archived' || before.status === 'done') return;
    const failure = t('common.error');
    if (!await saveListChange(() => store.cancelTask(id), failure)) return;
    const undo = createTaskCancellationUndo(before, useTaskStore.getState()._tasksById.get(id)?.cancelledAt);
    showUndoToast(t('task.cancelled'), () => void saveListChange(undo, failure), t);
}
