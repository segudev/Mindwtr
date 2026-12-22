import type { Area, Project, Section, Task } from './types';
import type { PreparedAreaCreate } from './store-types';
import type { NativeInboxTasksMoveParams, NativeReviewTasksParams, NativeContextsSelectionParams } from './native-host-contract-inbox-bulk-status';

import { type BulkOrganizeDraft } from './task-list-bulk-actions';

import { type FocusDateProjection } from './task-utils';
import {
    type NativeReferenceTasksMoveScope,
} from './native-host-contract-reference-bulk-status';

export type NativeInboxOrganizeDestinationCreateRequest = {
    requestId: string; kind: 'project' | 'area'; name: string;
    draft: BulkOrganizeDraft; offerRevision: string; taskIds: string[];
    taskRevisions: Record<string, string>;
} & ({ source: 'inbox'; params: NativeInboxTasksMoveParams } | { source: 'review'; params: NativeReviewTasksParams }
    | { source: 'contexts'; params: NativeContextsSelectionParams });
export type NativeInboxOrganizeDestinationCreateResult = { id: string; changed: true };
type Pair<T> = { before: T | null; after: T };
export type NativeInboxOrganizeDestinationCreatePrepared = {
    version: 1; request: NativeInboxOrganizeDestinationCreateRequest;
    scope: { inbox: NativeReferenceTasksMoveScope; allProjects: Project[]; allAreas: Area[];
        restoration: PreparedAreaCreate['scope'] | null; defaultProjectFlowMode: string | null };
    resolution: { kind: 'freshProject' | 'freshArea' | 'restoreArea'; id: string };
    effect: { tasks: Pair<Task>[]; projects: Pair<Project>[]; sections: Pair<Section>[]; areas: Pair<Area>[] };
    deviceIdBefore: string | null; deviceIdToInitialize: string | null;
    preparedAt: string; updateAt: string; preparedLocalDay: string; preparedOffsetMinutes: number;
    boundaryOffsetMinutes: number; futureBoundary: string; dates: FocusDateProjection[];
    result: NativeInboxOrganizeDestinationCreateResult;
};
export type NativeInboxOrganizeDestinationCreateEnvelope = { request: NativeInboxOrganizeDestinationCreateRequest;
    prepared: NativeInboxOrganizeDestinationCreatePrepared };
export type NativeInboxOrganizeDestinationCreatePreparation = { kind: 'prepared'; prepared: NativeInboxOrganizeDestinationCreatePrepared };

