import type { AppData, Area, Project, Section, Task, TaskStatus } from './types';

import { type FocusDateProjection } from './task-utils';

export type NativeArchivedTasksRestoreRequest = {
    requestId: string; taskIds: string[]; taskRevisions: Record<string, string>;
} & ({ source?: never; status?: never; action?: never; tag?: never; tags?: never }
    | { source: 'done'; status: Exclude<TaskStatus, 'done'>; action?: never; tag?: never; tags?: never }
    | { source: 'done'; action: 'addTag'; tag: string; status?: never; tags?: never }
    | { source: 'done'; action: 'removeTag'; tags: string[]; status?: never; tag?: never });

export type NativeArchivedTasksRestoreResult = { count: number; status: Exclude<TaskStatus, 'done'> }
    | { count: number; changed: true };
export type NativeArchivedTasksRestoreScope = {
    tasks: Task[]; projects: Project[]; sections: Section[]; areas: Area[]; settings: AppData['settings'];
};
export type NativePreparedArchivedTasksRestore = {
    version: 1;
    request: NativeArchivedTasksRestoreRequest;
    scope: NativeArchivedTasksRestoreScope;
    effect: { tasks: { before: Task; after: Task }[]; projects: { before: Project; after: Project }[];
        sections: { before: Section; after: Section }[] };
    deviceIdBefore: string | null;
    deviceIdToInitialize: string | null;
    updateAt: string;
    preparedLocalDay: string;
    preparedOffsetMinutes: number;
    boundaryOffsetMinutes: number;
    futureBoundary: string;
    dates: FocusDateProjection[];
    result: NativeArchivedTasksRestoreResult;
};

