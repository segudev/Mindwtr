import type { Project, Section, Task } from './types';

import { type FocusDateProjection } from './task-utils';

import {
    type NativeReferenceTasksMoveParams,
    type NativeReferenceTasksMoveScope,
} from './native-host-contract-reference-bulk-status';

export type NativeReferenceTasksAddTagRequest = { requestId: string; taskIds: string[];
    taskRevisions: Record<string, string>; tag: string; params: NativeReferenceTasksMoveParams };
export type NativeReferenceTasksAddTagResult = { count: number; changed: true };
export type NativeReferenceTasksAddTagPrepared = {
    version: 1; request: NativeReferenceTasksAddTagRequest; scope: NativeReferenceTasksMoveScope;
    effect: { tasks: { before: Task; after: Task }[]; projects: { before: Project; after: Project }[];
        sections: { before: Section; after: Section }[] };
    deviceIdBefore: string | null; deviceIdToInitialize: string | null;
    updateAt: string; preparedLocalDay: string; preparedOffsetMinutes: number;
    boundaryOffsetMinutes: number; futureBoundary: string; dates: FocusDateProjection[];
    result: NativeReferenceTasksAddTagResult;
};
export type NativeReferenceTasksAddTagEnvelope = { request: NativeReferenceTasksAddTagRequest; prepared: NativeReferenceTasksAddTagPrepared };
export type NativeReferenceTasksAddTagPreparation = { kind: 'noop'; result: { count: 0; changed: false } }
    | { kind: 'prepared'; prepared: NativeReferenceTasksAddTagPrepared };

