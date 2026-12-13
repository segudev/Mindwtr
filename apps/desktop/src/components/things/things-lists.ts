import { flushPendingSave, isTaskVisibleInInbox, safeParseDate, useTaskStore, type Project, type Task, type StoreActionResult } from '@mindwtr/core';
import { useUiStore } from '../../store/ui-store';
import { toDateKey } from '../Task/ThingsDatePopover';

export function scheduleDay(value?: string) {
    const date = safeParseDate(value);
    return date ? toDateKey(date) : '';
}

export function upcomingDay(task: Task, today: string) {
    return [scheduleDay(task.startTime), scheduleDay(task.dueDate)].filter((day) => day > today).sort()[0];
}

export function matchesList(
    task: Task,
    view: string,
    today: string,
    projects: Map<string, Project>,
    projectId?: string | null,
) {
    if (task.deletedAt || task.purgedAt) return false;
    const project = task.projectId ? projects.get(task.projectId) : undefined;
    if (view === 'projects' && project?.status === 'archived' && !project.deletedAt)
        return project.id === projectId && (task.status === 'done' || task.status === 'archived');
    if (view === 'history' || view === 'done' || view === 'archived')
        return task.status === 'done' || task.status === 'archived';
    if (
        task.status === 'done' ||
        task.status === 'archived' ||
        project?.deletedAt ||
        project?.status === 'archived'
    )
        return false;
    if (view === 'projects') return Boolean(projectId && task.projectId === projectId);
    if (view.startsWith('area:')) return !task.projectId && task.areaId === view.slice(5);
    if (view === 'waiting' || view === 'reference') return task.status === view;
    if (view === 'inbox')
        return task.status === 'inbox' && isTaskVisibleInInbox(task, { projectById: projects });
    if (view === 'someday') return task.status === 'someday';
    if (task.status === 'reference') return false;
    const start = scheduleDay(task.startTime);
    const due = scheduleDay(task.dueDate);
    if (view === 'calendar') return Boolean(upcomingDay(task, today));
    if (view === 'agenda')
        return Boolean(
            task.isFocusedToday ||
                (due && due <= today) ||
                (start && start <= today && task.status !== 'someday'),
        );
    return (
        view === 'next' && task.status !== 'inbox' && task.status !== 'someday' && (!start || start <= today)
    );
}

export function movePatch(view: string, today: string): Partial<Task> | undefined {
    if (view.startsWith('project:'))
        return { projectId: view.slice(8), sectionId: undefined, areaId: undefined, status: 'next' };
    if (view.startsWith('area:'))
        return { projectId: undefined, sectionId: undefined, areaId: view.slice(5), status: 'next' };
    if (view === 'inbox')
        return {
            status: 'inbox',
            projectId: undefined,
            areaId: undefined,
            sectionId: undefined,
            startTime: undefined,
            isFocusedToday: false,
        };
    if (view === 'agenda') return { status: 'next', startTime: today, isFocusedToday: true };
    if (view === 'next' || view === 'someday')
        return { status: view, startTime: undefined, isFocusedToday: false };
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

export function updateListTasks(ids: string[], updates: Partial<Task>, failure: string) {
    return saveListChange(() => {
        const store = useTaskStore.getState();
        if (ids.length === 1) return store.updateTask(ids[0], updates);
        return store.batchUpdateTasks(ids.map(id => ({ id, updates })));
    }, failure);
}
