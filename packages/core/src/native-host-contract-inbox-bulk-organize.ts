import type { Project, Section, Task } from './types';

import type { NativeInboxTasksMoveParams, NativeReviewTasksParams, NativeContextsSelectionParams } from './native-host-contract-inbox-bulk-status';
import type { RecurrenceProjection } from './recurrence';

import { type BulkOrganizeDraft } from './task-list-bulk-actions';

import { type FocusDateProjection } from './task-utils';

import {
    type NativeReferenceTasksMoveScope,
} from './native-host-contract-reference-bulk-status';

export type NativeInboxTasksOrganizeRequest = { requestId: string; taskIds: string[]; taskRevisions: Record<string, string>;
    draft: BulkOrganizeDraft } & ({ source: 'inbox'; params: NativeInboxTasksMoveParams } | { source: 'review'; params: NativeReviewTasksParams }
    | { source: 'contexts'; params: NativeContextsSelectionParams });
export type NativeInboxTasksOrganizeResult = { count: number; changed: boolean };
export type NativeInboxTasksOrganizePrepared = {
    version: 1; request: NativeInboxTasksOrganizeRequest; scope: NativeReferenceTasksMoveScope;
    effect: { tasks: { before: Task; after: Task }[]; createdTasks: Task[];
        projects: { before: Project; after: Project }[]; sections: { before: Section; after: Section }[] };
    deviceIdBefore: string | null; deviceIdToInitialize: string | null;
    updateAt: string; preparedLocalDay: string; preparedOffsetMinutes: number;
    boundaryOffsetMinutes: number; futureBoundary: string; dates: FocusDateProjection[];
    recurrenceProjections: { id: string; projection: RecurrenceProjection | null }[];
    allocatedIds: string[]; result: NativeInboxTasksOrganizeResult;
};
export type NativeInboxTasksOrganizeEnvelope = { request: NativeInboxTasksOrganizeRequest; prepared: NativeInboxTasksOrganizePrepared };
export type NativeInboxTasksOrganizePreparation = { kind: 'noop'; result: { count: 0; changed: false } }
    | { kind: 'prepared'; prepared: NativeInboxTasksOrganizePrepared };

