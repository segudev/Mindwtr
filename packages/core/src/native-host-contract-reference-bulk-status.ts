import type { AppData, Area, Project, Section, Task } from './types';

import { type RecurrenceProjection } from './recurrence';
import { type FocusDateProjection } from './task-utils';

import { type ListFilterState } from './list-filter-state';

import type { TaskGroupBy } from './task-group-sections';

export type NativeReferenceTasksMoveStatus = 'inbox' | 'next' | 'waiting' | 'someday' | 'done';
export type NativeReferenceTasksMoveParams = { groupBy?: TaskGroupBy; includeArchivedProjects?: boolean;
    collapsedGroupIds?: string[]; filters?: Partial<ListFilterState> };
export type NativeReferenceTasksMoveRequest = { requestId: string; taskIds: string[];
    taskRevisions: Record<string, string>; status: NativeReferenceTasksMoveStatus; params: NativeReferenceTasksMoveParams };
export type NativeReferenceTasksMoveResult = { count: number; status: NativeReferenceTasksMoveStatus };
export type NativeReferenceTasksMoveScope = { tasks: Task[]; projects: Project[]; sections: Section[];
    areas: Area[]; settings: AppData['settings'] };
export type NativeReferenceTasksMovePrepared = {
    version: 1; request: NativeReferenceTasksMoveRequest; scope: NativeReferenceTasksMoveScope;
    effect: { tasks: { before: Task; after: Task }[]; createdTasks: Task[];
        projects: { before: Project; after: Project }[]; sections: { before: Section; after: Section }[] };
    deviceIdBefore: string | null; deviceIdToInitialize: string | null;
    updateAt: string; preparedLocalDay: string; preparedOffsetMinutes: number;
    boundaryOffsetMinutes: number; futureBoundary: string; dates: FocusDateProjection[];
    recurrenceProjections: { id: string; projection: RecurrenceProjection | null }[];
    allocatedIds: string[]; result: NativeReferenceTasksMoveResult;
};
export type NativeReferenceTasksMoveEnvelope = { request: NativeReferenceTasksMoveRequest; prepared: NativeReferenceTasksMovePrepared };
export type NativeReferenceTasksMovePreparation = { kind: 'prepared'; prepared: NativeReferenceTasksMovePrepared };

