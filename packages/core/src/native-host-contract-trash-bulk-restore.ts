import type { Area, Project, Section, Task } from './types';

export type NativeTrashItemsRestoreRequest = { requestId: string; taskIds: string[]; taskRevisions: Record<string, string>;
    projectIds: string[]; projectRevisions: Record<string, string> };
export type NativeTrashItemsRestoreResult = { count: number };
export type NativeTrashItemsRestoreScope = { tasks: Task[]; projects: Project[]; sections: Section[]; areas: Area[] };
export type NativePreparedTrashItemsRestore = {
    version: 1 | 2; request: NativeTrashItemsRestoreRequest; scope: NativeTrashItemsRestoreScope;
    effect: { tasks: { before: Task; after: Task }[]; projects: { before: Project; after: Project }[];
        sections: { before: Section; after: Section }[] };
    deviceIdBefore: string | null; deviceIdToInitialize: string | null; updateAt: string; result: NativeTrashItemsRestoreResult;
};

