import { isTaskActionable, isTaskCompleted } from './task-status';
import type { Task } from './types';

export type ThingsProgress = { completed: number; total: number; fraction: number };

type ProgressTask = Pick<Task, 'projectId' | 'status' | 'deletedAt' | 'purgedAt' | 'cancelledAt'>;

export function thingsProjectProgress(
    tasks: readonly ProgressTask[], projectIds: readonly string[] = [],
): Record<string, ThingsProgress> {
    const progress: Record<string, ThingsProgress> = Object.create(null);
    const empty = () => ({ completed: 0, total: 0, fraction: 0 });
    for (const id of projectIds) progress[id] = empty();
    for (const task of tasks) {
        if (!task.projectId || task.deletedAt || task.purgedAt) continue;
        const pie = progress[task.projectId] ??= empty();
        const completed = isTaskCompleted(task);
        if (!completed && !isTaskActionable(task)) continue;
        if (completed) pie.completed++;
        pie.total++;
        pie.fraction = pie.completed / pie.total;
    }
    return progress;
}
