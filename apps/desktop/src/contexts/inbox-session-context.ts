import { createContext, useCallback, useContext } from 'react';
import { flushPendingSave, useTaskStore } from '@mindwtr/core';
import { create } from 'zustand';
import { logInfo } from '../lib/app-log';

export const InboxSessionContext = createContext(false);

const useInboxSession = create<{ taskIds: string[] }>(() => ({ taskIds: [] }));

useTaskStore.subscribe((state) => {
    const session = useInboxSession.getState();
    if (session.taskIds.length === 0) return;
    const taskIds = session.taskIds.filter((id) => {
        const task = state._tasksById.get(id);
        return task?.status === 'done' && !task.deletedAt;
    });
    if (taskIds.length !== session.taskIds.length) useInboxSession.setState({ taskIds });
});

export type InboxCompletionTracker = <T>(taskIds: string[], write: () => T | Promise<T>) => Promise<T>;

const trackInboxCompletion: InboxCompletionTracker = async (taskIds, write) => {
    const before = useTaskStore.getState()._tasksById;
    const eligibleIds = taskIds.filter((id) => {
        const task = before.get(id);
        return task?.status === 'inbox' && !task.deletedAt;
    });
    const result = await write();
    if (!result || typeof result !== 'object' || !('success' in result) || result.success !== true) return result;
    if (eligibleIds.length === 0) return result;
    await flushPendingSave();
    const current = useTaskStore.getState()._tasksById;
    const completedIds = eligibleIds.filter((id) => {
        const task = current.get(id);
        return task?.status === 'done' && !task.deletedAt;
    });
    if (completedIds.length > 0) {
        useInboxSession.setState((state) => ({
            taskIds: [...new Set([...state.taskIds, ...completedIds])],
        }));
        void logInfo('Inbox session completions recorded', {
            scope: 'inbox',
            extra: { releaseCheck: 'v1.3.9/inbox-session-recap', entries: completedIds.length },
        });
    }
    return result;
};

const writeWithoutRecap: InboxCompletionTracker = async (_taskIds, write) => write();

export function useInboxCompletion(): InboxCompletionTracker {
    const enabled = useContext(InboxSessionContext);
    return useCallback((taskIds, write) => enabled
        ? trackInboxCompletion(taskIds, write)
        : writeWithoutRecap(taskIds, write), [enabled]);
}

export function useInboxSessionTaskIds(): string[] {
    return useInboxSession((session) => session.taskIds);
}
