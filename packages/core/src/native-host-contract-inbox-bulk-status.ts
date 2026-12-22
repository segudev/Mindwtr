import {  readTasksMoveEnvelope, referenceTasksMoveAuthorityMatches,
    type NativeReferenceTasksMovePrepared } from './native-host-contract-reference-bulk-status';
import type { ListFilterState } from './list-filter-state';
import type { TaskGroupBy } from './task-group-sections';
import type { SomedayGroupBy } from './menu-views-model';
import type { TaskSortBy, TaskStatus } from './types';
import { referenceBatchModules } from './store-reference-batch-modules';

export type NativeInboxTasksMoveStatus = 'next' | 'waiting' | 'someday' | 'done' | 'reference';
export type NativeInboxTasksMoveParams = { inboxAreaId?: string; groupBy?: TaskGroupBy; collapsedGroupIds?: string[]; filters?: Partial<ListFilterState> };
export type NativeInboxTasksMoveRequest = { requestId: string; taskIds: string[]; taskRevisions: Record<string, string>;
    source: 'inbox'; status: NativeInboxTasksMoveStatus; params: NativeInboxTasksMoveParams };
export type NativeInboxTasksMoveResult = { count: number; status: NativeInboxTasksMoveStatus };
export type NativeReviewTasksParams = { scope?: 'due' | 'all'; expandedAreaIds?: string[]; expandedProjectIds?: string[];
    expandedLaterProjectIds?: string[] };
export type NativeStatusListTasksMoveRequest = { requestId: string; taskIds: string[]; taskRevisions: Record<string, string> } & (
    | { source: 'waiting'; status: Exclude<TaskStatus, 'waiting' | 'archived'>; params: { person?: string } }
    | { source: 'someday'; status: Exclude<TaskStatus, 'someday' | 'archived'>; params: { sortBy?: TaskSortBy; groupBy?: SomedayGroupBy;
        showDetails?: boolean; projectsInSections?: boolean; filters?: Partial<ListFilterState> } });
export type NativeReviewTasksMoveRequest = { requestId: string; taskIds: string[]; taskRevisions: Record<string, string>;
    source: 'review'; status: Exclude<TaskStatus, 'archived'>; params: NativeReviewTasksParams };
export type NativeContextsSelectionParams = { tokens?: string[]; matchMode?: 'all' | 'any'; searchQuery?: string;
    filters: Partial<ListFilterState>; savedFilterId?: string | null; preservedCriteria?: import('./types').FilterCriteria; sortOverride?: TaskSortBy | null };
export type NativeContextsTasksMoveRequest = Omit<NativeReviewTasksMoveRequest, 'source' | 'params'> & {
    source: 'contexts'; params: NativeContextsSelectionParams };
export type NativeInboxTasksMovePrepared = Omit<NativeReferenceTasksMovePrepared, 'request' | 'result'> & {
    request: NativeInboxTasksMoveRequest; result: NativeInboxTasksMoveResult;
};
export type NativeInboxTasksMoveEnvelope = { request: NativeInboxTasksMoveRequest; prepared: NativeInboxTasksMovePrepared };
export type NativeInboxTasksMovePreparation = { kind: 'prepared'; prepared: NativeInboxTasksMovePrepared };


referenceBatchModules.inboxMove = (input) => {
    const prepared = input as NativeInboxTasksMovePrepared;
    return {
        validateEnvelope: () => Boolean(readTasksMoveEnvelope({ request: prepared.request, prepared }, 'inbox')),
        authorityMatches: (data) => referenceTasksMoveAuthorityMatches(prepared, data),
    };
};
