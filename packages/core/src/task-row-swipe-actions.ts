import { tFallback, type TranslateFn } from './i18n';
import type { Task, TaskStatus } from './types';


export type TaskRowSwipeActionId = 'done' | 'focus' | 'dates' | 'delete' | 'restore' | 'next';

export type TaskRowSwipeAction = {
    id: TaskRowSwipeActionId;
    label: string;

    status?: TaskStatus;

    focused?: boolean;
};

export type TaskRowSwipeActions = {
    swipeRight: TaskRowSwipeAction;
    swipeLeft: TaskRowSwipeAction;
};

export function buildTaskRowSwipeActions(task: Pick<Task, 'status' | 'isFocusedToday'>, t: TranslateFn): TaskRowSwipeActions {
    const remove: TaskRowSwipeAction = { id: 'delete', label: tFallback(t, 'common.delete', 'Delete') };
    switch (task.status) {
        case 'inbox':
        case 'next':
        case 'waiting':
        case 'someday': {
            const focused = task.isFocusedToday === true;
            const label = focused ? tFallback(t, 'agenda.removeFromFocus', 'Remove from focus') : tFallback(t, 'digest.focus', 'Focus');
            return {
                swipeRight: { id: 'focus', label, focused },
                swipeLeft: { id: 'dates', label: tFallback(t, 'task.dates', 'Dates…') },
            };
        }
        case 'done':
            return { swipeRight: { id: 'restore', label: tFallback(t, 'archived.restoreToInbox', 'Restore'), status: 'inbox' }, swipeLeft: remove };
        case 'reference':
            return { swipeRight: { id: 'next', label: tFallback(t, 'status.next', 'Next'), status: 'next' }, swipeLeft: remove };
        default:
            return { swipeRight: { id: 'done', label: tFallback(t, 'common.done', 'Done'), status: 'done' }, swipeLeft: remove };
    }
}
