import type { Area, Project, Section } from './types';

export type NativeArchivedTasksDeleteResult = { count: number; deletion: { message: string; undoLabel: string; undoEnabled: true } };

export type NativeArchivedTasksDeleteUndoRequest = { requestId: string; deleteRequestId: string };
export type NativeArchivedTasksDeleteUndoResult = { count: number };
export type NativeArchivedTasksDeleteUndoScope = { projects: Project[]; sections: Section[]; areas: Area[] };

