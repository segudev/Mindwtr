import type { AppData, Task, Project, Section, Area } from './types';
import type { PreparedChecklistRawBefore } from './store-types';

import { type FocusDateProjection } from './task-utils';

import { type TaskChecklistMoveSourceDetails } from './task-checklist-move';

export type NativeTaskChecklistMoveRequest = { requestId: string; id: string; taskRevision: string; targetId: string; targetRevision: string };
export type NativeTaskChecklistMoveUndoRequest = { requestId: string; moveRequestId: string };
type Clock = { preparedLocalDay: string; preparedOffsetMinutes: number; boundaryOffsetMinutes: number; futureBoundary: string; dates: FocusDateProjection[] };
type Scope = { source: Task | null; target: Task | null; projects: Project[]; sections: Section[]; areas: Area[];
    settings: AppData['settings']; sourceDetails: TaskChecklistMoveSourceDetails | null };
type Effect = { tasks: { before: Task; after: Task }[] };
type Base = { version: 1; scope: Scope; rawBefore: PreparedChecklistRawBefore; effect: Effect;
    deviceIdBefore: string | null; deviceIdToInitialize: string | null; updateAt: string; clock: Clock; result: { id: string } };
export type NativePreparedTaskChecklistMove = Base & { kind: 'taskChecklistMove'; request: NativeTaskChecklistMoveRequest };
export type NativeTaskChecklistMoveEnvelope = { request: NativeTaskChecklistMoveRequest; prepared: NativePreparedTaskChecklistMove };
export type NativePreparedTaskChecklistMoveUndo = Base & { kind: 'taskChecklistMoveUndo'; request: NativeTaskChecklistMoveUndoRequest; move: NativeTaskChecklistMoveEnvelope };
export type NativeTaskChecklistMoveUndoEnvelope = { request: NativeTaskChecklistMoveUndoRequest; prepared: NativePreparedTaskChecklistMoveUndo };

export type NativeTaskChecklistMoveOptionsInput = { id: string; taskRevision: string; query: string; offset: number; limit: number; revision: string | null };
export type NativeTaskChecklistMoveOptions = { title: string; searchPlaceholder: string; cancelLabel: string; noMatchesLabel: string; addedMessage: string; undoLabel: string;
    taskId: string; taskRevision: string; revision: string; query: string; offset: number; total: number; hasMore: boolean;
    items: { id: string; taskRevision: string; title: string; completedCount: number; totalCount: number }[] };

