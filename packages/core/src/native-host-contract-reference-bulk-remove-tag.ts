import type { Project, Section, Task } from './types';

import { type FocusDateProjection } from './task-utils';

import {
    type NativeReferenceTasksMoveParams,
    type NativeReferenceTasksMoveScope,
} from './native-host-contract-reference-bulk-status';

export type NativeReferenceTasksRemoveTagRequest = { requestId: string; taskIds: string[];
    taskRevisions: Record<string, string>; tags: string[]; params: NativeReferenceTasksMoveParams };
export type NativeReferenceTasksRemoveTagResult = { count: number; changed: true };
export type NativeReferenceTasksRemoveTagPrepared = {
    version: 1; request: NativeReferenceTasksRemoveTagRequest; scope: NativeReferenceTasksMoveScope;
    effect: { tasks: { before: Task; after: Task }[]; projects: { before: Project; after: Project }[];
        sections: { before: Section; after: Section }[] };
    deviceIdBefore: string | null; deviceIdToInitialize: string | null;
    updateAt: string; preparedLocalDay: string; preparedOffsetMinutes: number;
    boundaryOffsetMinutes: number; futureBoundary: string; dates: FocusDateProjection[];
    result: NativeReferenceTasksRemoveTagResult;
};
export type NativeReferenceTasksRemoveTagEnvelope = { request: NativeReferenceTasksRemoveTagRequest; prepared: NativeReferenceTasksRemoveTagPrepared };
export type NativeReferenceTasksRemoveTagPreparation = { kind: 'noop'; result: { count: 0; changed: false } }
    | { kind: 'prepared'; prepared: NativeReferenceTasksRemoveTagPrepared };

