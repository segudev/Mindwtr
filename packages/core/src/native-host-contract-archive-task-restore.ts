
export { archiveRestoreEffect, archiveRestoreScope } from './store-tasks';
import { type FocusDateProjection } from './task-utils';
import type { Area, Project, Section, Task } from './types';

export type NativeArchivedTaskRestoreRequest = { requestId: string; taskId: string; taskRevision: string };
export type NativeArchivedTaskRestoreResult = { id: string; status: 'inbox' };
export type NativePreparedArchivedTaskRestore = {
    version: 1;
    request: NativeArchivedTaskRestoreRequest;
    scope: { task: Task; parentProject: Project | null; parentTasks: Task[];
        parentSections: Section[]; sourceArea: Area | null; fullParent: boolean };
    effect: { tasks: { before: Task; after: Task }[];
        project: { before: Project; after: Project } | null;
        sections: { before: Section; after: Section }[] };
    deviceIdBefore: string | null;
    deviceIdToInitialize: string | null;
    updateAt: string;
    preparedLocalDay: string;
    preparedOffsetMinutes: number;
    boundaryOffsetMinutes: number;
    futureBoundary: string;
    dates: FocusDateProjection[];
    result: NativeArchivedTaskRestoreResult;
};

