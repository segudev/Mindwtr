import {
    type NativeReferenceTasksMovePrepared } from './native-host-contract-reference-bulk-status';
import type { ListFilterState } from './list-filter-state';
import type { TaskGroupBy } from './task-group-sections';

import type { TaskSortBy } from './types';

export type NativeInboxTasksMoveStatus = 'next' | 'waiting' | 'someday' | 'done' | 'reference';
export type NativeInboxTasksMoveParams = { inboxAreaId?: string; groupBy?: TaskGroupBy; collapsedGroupIds?: string[]; filters?: Partial<ListFilterState> };
export type NativeInboxTasksMoveRequest = { requestId: string; taskIds: string[]; taskRevisions: Record<string, string>;
    source: 'inbox'; status: NativeInboxTasksMoveStatus; params: NativeInboxTasksMoveParams };
export type NativeInboxTasksMoveResult = { count: number; status: NativeInboxTasksMoveStatus };
export type NativeReviewTasksParams = { scope?: 'due' | 'all'; expandedAreaIds?: string[]; expandedProjectIds?: string[];
    expandedLaterProjectIds?: string[] };

export type NativeContextsSelectionParams = { tokens?: string[]; matchMode?: 'all' | 'any'; searchQuery?: string;
    filters: Partial<ListFilterState>; savedFilterId?: string | null; preservedCriteria?: import('./types').FilterCriteria; sortOverride?: TaskSortBy | null };

export type NativeInboxTasksMovePrepared = Omit<NativeReferenceTasksMovePrepared, 'request' | 'result'> & {
    request: NativeInboxTasksMoveRequest; result: NativeInboxTasksMoveResult;
};
export type NativeInboxTasksMoveEnvelope = { request: NativeInboxTasksMoveRequest; prepared: NativeInboxTasksMovePrepared };
export type NativeInboxTasksMovePreparation = { kind: 'prepared'; prepared: NativeInboxTasksMovePrepared };

