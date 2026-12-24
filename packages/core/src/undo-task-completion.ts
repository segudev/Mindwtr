import { normalizeFocusTaskLimit } from './focus-utils';
import { formatI18nTemplate, translateWithFallback } from './i18n';
import { logInfo } from './logger';
import { useTaskStore } from './store';
import { logStaleWriteRefused } from './store-latest-updates';
import { sameRevision } from './store-helpers';
import { runStoreCommand } from './store-write-gate';
import type { Task, TaskStatus } from './types';

type TranslateFn = (key: string) => string;


export function formatTaskMarkedDoneMessage(t: TranslateFn, title: string): string {
    return formatI18nTemplate(translateWithFallback(t, 'task.markedDone', '{title} marked Done'), { title });
}

export function formatTaskMovedMessage(t: TranslateFn, title: string, status: TaskStatus): string {
    return formatI18nTemplate(translateWithFallback(t, 'task.movedToStatus', '{{title}} moved to {{status}}'), {
        title,
        status: translateWithFallback(t, `status.${status}`, status),
    });
}

export type TaskListPosition = Pick<Task, 'focusOrder' | 'boardOrder'>;

const STALE_RESTORE = 'STALE_REVISION: The task changed on another device after this action; it was not undone';


const changedElsewhere = (taskId: string): boolean => {
    const state = useTaskStore.getState();
    const task = state._tasksById.get(taskId);
    const deviceId = state.settings.deviceId;
    const changed = Boolean(task?.revBy && deviceId && task.revBy !== deviceId);
    if (changed) logStaleWriteRefused('undo-restore');
    return changed;
};


export function restoreTaskSnapshot(taskId: string, restoreUpdates: Partial<Task>) {
    return runStoreCommand(async () => (changedElsewhere(taskId)
        ? { success: false, error: STALE_RESTORE }
        : useTaskStore.getState().updateTask(taskId, restoreUpdates)));
}


export function undoTaskCompletion(
    taskId: string,
    previousStatus: TaskStatus,
    wasFocusedToday: boolean,
    options: { restoreUpdates?: Partial<Task>; expected?: Task; position?: TaskListPosition } = {},
): Promise<void> {
    return runStoreCommand(() => undoTaskCompletionNow(taskId, previousStatus, wasFocusedToday, options));
}

async function undoTaskCompletionNow(
    taskId: string,
    previousStatus: TaskStatus,
    wasFocusedToday: boolean,
    options: { restoreUpdates?: Partial<Task>; expected?: Task; position?: TaskListPosition },
): Promise<void> {
    if (options.restoreUpdates && changedElsewhere(taskId)) throw new Error(STALE_RESTORE);
    const state = useTaskStore.getState();
    const completedTask = state._allTasks.find((task) => task.id === taskId);
    if (options.expected && !sameRevision(completedTask, options.expected)) throw new Error(STALE_RESTORE);
    const recurrence = completedTask?.recurrence;
    const seriesId = recurrence && typeof recurrence === 'object'
        ? recurrence.seriesId?.trim() || taskId
        : typeof recurrence === 'string'
            ? taskId
            : undefined;
    const generatedOccurrence = seriesId && completedTask?.completedAt
        ? state._allTasks.find((task) => (
            task.id !== taskId
            && !task.deletedAt
            && task.createdAt === completedTask.completedAt
            && task.recurrence
            && typeof task.recurrence === 'object'
            && task.recurrence.seriesId === seriesId
        ))
        : undefined;


    const editedOccurrence = Boolean(generatedOccurrence && ((generatedOccurrence.rev ?? 1) > 1
        || generatedOccurrence.updatedAt !== generatedOccurrence.createdAt));
    if (editedOccurrence) {
        logInfo('Completion Undo kept an edited next occurrence', {
            scope: 'undo', force: true, context: { releaseCheck: 'v1.3.8/undo-keeps-edited-occurrence' },
        });
    }

    if (generatedOccurrence && !editedOccurrence) {
        const deleteResult = await Promise.resolve(state.deleteTask(generatedOccurrence.id));
        if (!deleteResult.success) {
            throw new Error(deleteResult.error || 'Failed to remove recurring follow-up');
        }
    }

    const {
        isFocusedToday: _restoreFocusedToday,
        focusOrder: previousFocusOrder = options.position?.focusOrder,
        ...restoreUpdates
    } = options.restoreUpdates ?? {};
    if (options.expected && !sameRevision(useTaskStore.getState()._tasksById.get(taskId), options.expected)) {
        if (generatedOccurrence && !editedOccurrence) await useTaskStore.getState().restoreTask(generatedOccurrence.id);
        throw new Error(STALE_RESTORE);
    }
    const moveResult = options.restoreUpdates
        ? await Promise.resolve(state.updateTask(taskId, {
            ...restoreUpdates,
            status: previousStatus,
            isFocusedToday: false,
            focusOrder: undefined,
        }))
        : await Promise.resolve(state.updateTask(taskId, { ...options.position, status: previousStatus }));
    if (!moveResult.success) {
        if (generatedOccurrence && !editedOccurrence) {
            await Promise.resolve(useTaskStore.getState().restoreTask(generatedOccurrence.id));
        }
        throw new Error(moveResult.error || 'Failed to restore task status');
    }
    if (!wasFocusedToday) return;

    const current = useTaskStore.getState();
    const focusTaskLimit = normalizeFocusTaskLimit(current.settings.gtd?.focusTaskLimit);
    if (current.getFocusedCount() >= focusTaskLimit) return;
    const focusResult = await Promise.resolve(current.updateTask(taskId, {
        isFocusedToday: true,
        ...(previousFocusOrder !== undefined ? { focusOrder: previousFocusOrder } : {}),
    }));
    if (!focusResult.success) {
        throw new Error(focusResult.error || 'Failed to restore task focus');
    }
}
