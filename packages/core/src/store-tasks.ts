import { thingsInsertionUpdates, type ThingsInsertion } from './things-insertion';
import {
    planAppDataTaskUpdate,
    planTaskUpdateEffects,
    prepareTaskUpdatesForStore,
} from './app-data-task-mutations';
export { planTaskUpdateEffects, prepareTaskUpdatesForStore } from './app-data-task-mutations';
import { mapSqliteTaskRow, rawReadTaskSnapshot } from './sqlite-adapter';
import { retainTaskTaxonomy, retainTaxonomyEffects } from './taxonomy-catalog';
import { buildNewTask } from './task-creation';
import { TASK_SQLITE_COLUMNS, taskFromSqliteRow, taskToSqliteRow } from './task-sync-schema';
import { taskEditValuesEqual } from './json-value-equality';
export { taskEditValuesEqual } from './json-value-equality';
import { PROJECT_SQLITE_COLUMNS, projectToSqliteRow } from './project-sync-schema';
import { sectionToSqliteRow } from './section-sync-schema';
import {
    collectFocusEligibilityTasks,
    resolveFocusStarAction,
    resolveRowFocusStarAction,
    type FocusStarAction,
} from './focus-star';
import type { AppData, Project, Section, Task, TaskStatus } from './types';

import { settingsWithPurgedParentAttachmentDeletes } from './attachment-cleanup';
import type { StorageAdapter, TaskQueryOptions } from './storage';
import { taskMatchesQuery } from './task-query';
import type { PreparedAreaAuthority, PreparedBoardMove, PreparedChecklistEffect, PreparedChecklistWriteOptions, PreparedInboxEffect, PreparedTaskEdit, PreparedTaskEditResult, PreparedTaskPromotion, PreparedTaskToSection, StoreActionResult, TaskFocusWitnessRow, TaskStore } from './store-types';
import { mergeFocusReorderIds } from './focus-controls';
import {
    applyTaskProjectReactivationTransition,
    applyTaskUpdates,
    buildSaveSnapshot,
    createProjectOrderReserver,
    ensureDeviceId,
    findExistingRecurringFollowUp,
    getNextDataChangeAt,
    getNextProjectOrder,
    getTaskOrder,
    matchesDuplicateSource,
    isTaskCountedAsFocused,
    nextRevision,
    persist,
    replaceEntitiesInArray,
    replaceEntityInArray,
    stampNewRecurringFollowUp,
    type ProjectOrderReserver,
} from './store-helpers';
import { logInfo, logWarn } from './logger';
import { safeParseDate } from './date';
import {
    isTaskActionable,
    isTaskCancelled,
    isTaskFinished,
    normalizeCancellationTimestamp,
} from './task-status';
import { beginNotifyProfile, endNotifyProfile, type NotifyProfile } from './store-notify-profiler';
import { generateUUID as uuidv4 } from './uuid';
import { buildNextRecurringTask, canSkipRecurringTaskOccurrence, createNextRecurringTask, isProjectedRecurringTask,
    normalizeRecurrenceForLoad, type RecurrenceProjection } from './recurrence';
import { normalizeFocusTaskLimit } from './focus-utils';
import { buildThingsListContent } from './things-lists-model';
import { resolveProcessInboxPlan } from './process-inbox-plan';
import { boardOrderForDuplicate, countFocusedTasksBeforeBoundary, isTaskFutureFocusCandidate, sortTasksByFocusOrder,
    type FocusDateLookup } from './task-utils';
import { sameTaskSqliteRow, sameSectionDeleteJson } from './store-projects/section-actions';
import { normalizeTaskForLoad } from './task-status';
import { normalizeProjectLifecycleFields } from './project-status';
import { clearDerivedCache } from './store-settings';
import {
    normalizeOptionalContainerId,
    reserveTaskContainerProjectOrder,
    resolveTaskContainerAssignment,
    resolveTaskContainerHierarchy,
} from './task-container-rules';
import { findSelectableProjectByTitleAndArea, isSelectableProjectForTaskAssignment } from './project-utils';
import { canMoveTaskToChecklist, checklistItemIdForMovedTask, isChecklistMoveTarget } from './task-checklist-move';
import { resolveQuickCaptureDefaultAreaId } from './quick-capture-model';
import { isStatusListTaskReadOnly } from './menu-views-model';
import { buildNewProject, projectAreaOrderMax } from './store-projects/project-actions';
import {
    compactPurgedTaskForLocalStorage,
} from './tombstone-compaction';

const SLOW_TASK_UPDATE_LOG_THRESHOLD_MS = 500;

type TaskActions = Pick<
    TaskStore,
    | 'addTask'
    | 'addTasks'
    | 'commitPreparedTaskDraftV2'
    | 'commitPreparedBoardTask'
    | 'commitPreparedBoardOrder'
    | 'commitPreparedInboxEffect'
    | 'commitPreparedChecklistEffect'
    | 'updateTask'
    | 'cancelTask'
    | 'skipRecurringTaskOccurrence'
    | 'deleteTask'
    | 'restoreTask'
    | 'restoreTasks'
    | 'purgeTask'
    | 'purgeTasks'
    | 'duplicateTask'
    | 'convertTaskToSection'
    | 'commitPreparedTaskToSection'
    | 'promoteTaskToProject'
    | 'commitPreparedTaskPromotion'
    | 'resetTaskChecklist'
    | 'moveTaskToChecklist'
    | 'undoMoveTaskToChecklist'
    | 'moveTask'
    | 'batchUpdateTasks'
    | 'batchMoveTasks'
    | 'batchDeleteTasks'
    | 'reorderFocusedTasks'
    | 'reorderThingsToday'
    | 'queryTasks'
    | 'getFocusStarAction'
>;

type TaskActionContext = {
    set: (partial: Partial<TaskStore> | ((state: TaskStore) => Partial<TaskStore> | TaskStore)) => void;
    get: () => TaskStore;
    getStorage: () => StorageAdapter;
    debouncedSave: (data: AppData, onError?: (msg: string) => void) => void;
    flushPendingSave: () => Promise<void>;
    trackImmediateSave: (save: Promise<void>, retrySnapshot?: AppData) => Promise<void>;
    hasQueuedSnapshotSave: () => boolean;
    getSaveGeneration: () => number;
};

const actionOk = (extra?: Omit<StoreActionResult, 'success'>): StoreActionResult => ({ success: true, ...extra });
const actionFail = (error: string): StoreActionResult => ({ success: false, error });
const hasOwnField = (value: object, field: PropertyKey): boolean => Object.prototype.hasOwnProperty.call(value, field);
const CAPTURE_ID_PATTERN = /^[0-9A-F]{8}(?:-[0-9A-F]{4}){3}-[0-9A-F]{12}$/i;

const taskPatchIsUnchanged = (task: Task, updates: Partial<Task>): boolean => (
    Object.entries(updates).every(([field, value]) => Object.is(task[field as keyof Task], value))
);

const collectOptimisticReactivationRetryProjectIds = (
    requests: readonly { task: Task; updates: Partial<Task> }[],
    state: Pick<TaskStore, 'persistenceFailure' | '_projectsById'>,
): string[] => {
    if (!state.persistenceFailure || requests.length === 0) return [];
    if (!requests.every(({ task, updates }) => taskPatchIsUnchanged(task, updates))) return [];

    const projectIds = new Set<string>();
    for (const { task, updates } of requests) {
        if (
            task.deletedAt
            || task.purgedAt
            || !hasOwnField(updates, 'status')
            || !updates.status
            || !isTaskActionable(updates.status)
            || !task.projectId
        ) {
            continue;
        }
        const project = state._projectsById.get(task.projectId);
        if (project?.status === 'active' && !project.deletedAt && !project.purgedAt) {
            projectIds.add(project.id);
        }
    }
    return Array.from(projectIds);
};

const logTaskProjectReactivationSaved = (count: number): void => {
    logInfo('Task project reactivation saved', {
        scope: 'store',
        category: 'storage',
        context: {
            releaseCheck: 'v1.3.0/reopen-project-task',
            outcome: 'reactivated',
            count,
        },
    });
    logInfo('Archived task container validation saved', {
        scope: 'store',
        category: 'storage',
        context: {
            releaseCheck: 'v1.3.1/archive-reactivation-validation',
            outcome: 'reactivated',
            count,
        },
    });
};

const logStartOnlyRecurringCompletions = (
    rows: readonly { before: Task | null; after: Task }[],
    createdTasks: readonly Task[],
): void => {
    if (createdTasks.length === 0) return;
    const createdSeries = new Set(createdTasks.map((task) => normalizeRecurrenceForLoad(task.recurrence)?.seriesId));
    const count = rows.filter(({ before, after }) => {
        if (!before || before.status === 'done' || before.status === 'archived' || after.status !== 'done'
            || !before.startTime || before.dueDate) return false;
        const recurrence = normalizeRecurrenceForLoad(before.recurrence);
        if (!recurrence || recurrence.strategy === 'fluid' || !createdSeries.has(recurrence.seriesId ?? before.id)) return false;
        const start = safeParseDate(before.startTime);
        const completion = safeParseDate(after.completedAt);
        return Boolean(start && completion && start <= completion);
    }).length;
    if (count > 0) {
        try {
            logInfo('Strict start-only recurrence generated', {
                scope: 'store', category: 'storage',
                context: { releaseCheck: 'v1.3.5/start-only-recurrence', outcome: 'generated', count },
            });
        } catch { }
    }
};

export type MutateTasksOptions = {
    selectTasks: (state: TaskStore) => Task[];
    buildUpdates: (task: Task, context: { now: string; state: TaskStore }) => Partial<Task>;
    buildSettings?: (state: TaskStore, selectedTasks: readonly Task[], context: { now: string; settings: TaskStore['settings'] }) => TaskStore['settings'] | undefined;
    missingMessage?: string;
    ensureDeviceIdWhenEmpty?: boolean;
};

export const planTaskMutations = <TState,>({
    tasks,
    state,
    buildUpdates,
    now,
    deviceId,
}: {
    tasks: readonly Task[];
    state: TState;
    buildUpdates: (task: Task, context: { now: string; state: TState }) => Partial<Task>;
    now: string;
    deviceId: string;
}): Task[] => tasks.map((task) => {
    const updatedTask: Task = {
        ...task,
        ...buildUpdates(task, { now, state }),
        updatedAt: now,
        rev: nextRevision(task.rev),
        revBy: deviceId,
    };
    return compactPurgedTaskForLocalStorage(updatedTask);
});

export const mutateTasks = async (
    { set, debouncedSave }: Pick<TaskActionContext, 'set' | 'debouncedSave'>,
    options: MutateTasksOptions
): Promise<StoreActionResult> => {
    const changeAt = Date.now();
    const now = new Date().toISOString();
    let missing = false;
    set((state) => {
        const selectedTasks = options.selectTasks(state);
        if (selectedTasks.length === 0 && !options.ensureDeviceIdWhenEmpty) {
            missing = Boolean(options.missingMessage);
            return state;
        }
        const deviceState = ensureDeviceId(state.settings);
        if (selectedTasks.length === 0 && !deviceState.updated) {
            return state;
        }
        const changedTasks = planTaskMutations({
            tasks: selectedTasks,
            state,
            buildUpdates: options.buildUpdates,
            now,
            deviceId: deviceState.deviceId,
        });
        const nextAllTasks = changedTasks.length > 0
            ? replaceEntitiesInArray(state._allTasks, changedTasks)
            : state._allTasks;
        const updatedSettings = options.buildSettings?.(state, selectedTasks, {
            now,
            settings: deviceState.settings,
        });
        const nextSettings = retainTaxonomyEffects(updatedSettings ?? deviceState.settings,
            changedTasks.map((after, index) => ({ before: selectedTasks[index], after })));
        const settingsChanged = nextSettings !== state.settings;
        persist(set, debouncedSave, state, {
            tasks: nextAllTasks,
            ...(settingsChanged ? { settings: nextSettings } : {}),
        });
        return {
            _allTasks: nextAllTasks,
            lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt, changeAt),
            ...(settingsChanged ? { settings: nextSettings } : {}),
        };
    });
    return missing ? actionFail(options.missingMessage ?? 'Task not found') : actionOk();
};

const focusOrderTargets = (orderedIds: readonly string[]) =>
    new Map(Array.from(new Set(orderedIds)).map((id, index) => [id, index]));
const changedFocusOrder = (task: Task, targets: ReadonlyMap<string, number>): number | undefined => {
    const target = targets.get(task.id);
    return target !== undefined && task.focusOrder !== target ? target : undefined;
};

const saveFocusOrder = (context: Parameters<typeof mutateTasks>[0], currentIds: readonly string[], orderedIds: readonly string[]) => {
    const targetOrderById = focusOrderTargets(mergeFocusReorderIds(currentIds, orderedIds));
    return mutateTasks(context, {
        selectTasks: (state) => state._allTasks.filter((task) => !task.deletedAt && changedFocusOrder(task, targetOrderById) !== undefined),
        buildUpdates: (task) => ({ focusOrder: targetOrderById.get(task.id) as number }),
    });
};

export const sanitizeRestoredTaskContainerReferences = (
    task: Task,
    state: Pick<TaskStore, '_allProjects' | '_allSections' | '_allAreas'>,
): Pick<Task, 'projectId' | 'sectionId' | 'areaId'> => {
    let projectId = normalizeOptionalContainerId(task.projectId);
    let sectionId = normalizeOptionalContainerId(task.sectionId);
    let areaId = normalizeOptionalContainerId(task.areaId);

    const liveProjectIds = new Set(
        state._allProjects
            .filter((project) => !project.deletedAt && !project.purgedAt)
            .map((project) => project.id),
    );
    const liveSection = sectionId
        ? state._allSections.find((section) => section.id === sectionId && !section.deletedAt)
        : undefined;
    const sectionProjectId = liveSection && liveProjectIds.has(liveSection.projectId)
        ? liveSection.projectId
        : undefined;

    if (projectId && !liveProjectIds.has(projectId)) {
        projectId = undefined;
    }
    if (sectionId && !sectionProjectId) {
        sectionId = undefined;
    }

    const resolved = resolveTaskContainerHierarchy({
        projectId,
        sectionId,
        areaId,
        sectionProjectId,
    });

    if (resolved.areaId && !state._allAreas.some((area) => area.id === resolved.areaId && !area.deletedAt)) {
        resolved.areaId = undefined;
    }

    return resolved;
};

export const prepareTaskBatchUpdatesForStore = ({
    updatesList,
    state,
    futureBoundary,
    futureDates,
    nowMs,
}: {
    updatesList: readonly { id: string; updates: Partial<Task> }[];
    state: Pick<TaskStore, '_tasksById' | '_projectsById' | '_allProjects' | '_allSections' | '_allAreas' | 'settings' | 'persistenceFailure'>;
    futureBoundary?: string;
    futureDates?: FocusDateLookup;
    nowMs?: number;
}): { ok: false; error: string } | {
    ok: true;
    preparedUpdatesById: Map<string, Partial<Task>>;
    optimisticRetryProjectIds: string[];
} => {
    const hasInvalidCancellationTimestamp = updatesList.some(({ updates }) => (
        hasOwnField(updates, 'cancelledAt')
        && updates.cancelledAt != null
        && normalizeCancellationTimestamp(updates.cancelledAt) === undefined
    ));
    if (hasInvalidCancellationTimestamp) {
        return { ok: false, error: 'Cancellation timestamp must be an ISO datetime with timezone' };
    }
    const seenIds = new Set<string>();
    const duplicateIds = new Set<string>();
    for (const { id } of updatesList) {
        if (seenIds.has(id)) {
            duplicateIds.add(id);
            continue;
        }
        seenIds.add(id);
    }
    const duplicateTaskIds = Array.from(duplicateIds);
    if (duplicateTaskIds.length > 0) {
        return { ok: false, error: `Duplicate task ids in batch update: ${duplicateTaskIds.join(', ')}` };
    }
    const existingTaskIds = new Set(state._tasksById.keys());
    const missingIds = Array.from(new Set(
        updatesList.map((update) => update.id).filter((id) => !existingTaskIds.has(id))
    ));
    if (missingIds.length > 0) {
        return { ok: false, error: `Tasks not found: ${missingIds.join(', ')}` };
    }
    const optimisticRetryProjectIds = collectOptimisticReactivationRetryProjectIds(
        updatesList.flatMap(({ id, updates }) => {
            const task = state._tasksById.get(id);
            return task ? [{ task, updates }] : [];
        }),
        state,
    );
    const preparedUpdatesById = new Map<string, Partial<Task>>();
    if (optimisticRetryProjectIds.length > 0) {
        return { ok: true, preparedUpdatesById, optimisticRetryProjectIds };
    }
    for (const { id, updates } of updatesList) {
        const task = state._tasksById.get(id);
        if (!task) continue;
        const preparedUpdates = prepareTaskUpdatesForStore({
            task,
            updates,
            allProjects: state._allProjects,
            allSections: state._allSections,
            allAreas: state._allAreas,
            settings: state.settings,
            futureBoundary,
            futureDates,
            nowMs,
            reserveProjectOrder: false,
        });
        if (!preparedUpdates.ok) return preparedUpdates;
        preparedUpdatesById.set(id, preparedUpdates.updates);
    }
    return { ok: true, preparedUpdatesById, optimisticRetryProjectIds };
};

export const planTaskBatchUpdateEffects = ({
    preparedUpdatesById,
    allTasks,
    allProjects,
    allSections,
    now,
    deviceId,
    createId,
    recurrenceProjections,
    onTaskUpdated,
}: {
    preparedUpdatesById: ReadonlyMap<string, Partial<Task>>;
    allTasks: Task[];
    allProjects: AppData['projects'];
    allSections: Section[];
    now: string;
    deviceId: string;
    createId?: () => string;
    recurrenceProjections?: ReadonlyMap<string, RecurrenceProjection | null>;
    onTaskUpdated?: (before: Task, after: Task) => void;
}): {
    tasks: Task[];
    projects: AppData['projects'];
    sections: Section[];
    reactivatedProjectIds: string[];
    createdTasks: Task[];
} => {
    const createdTasks: Task[] = [];
    const reactivationRequests: Array<{ task: Task; updates: Partial<Task> }> = [];
    const newAllTasksBase = [...allTasks];
    const projectOrderReserver = createProjectOrderReserver(newAllTasksBase);
    for (let index = 0; index < allTasks.length; index += 1) {
        const task = newAllTasksBase[index];
        const preparedUpdates = preparedUpdatesById.get(task.id);
        if (!preparedUpdates) continue;
        const adjustedUpdates = reserveTaskContainerProjectOrder({
            task,
            updates: preparedUpdates,
            projectOrderReserver,
        }) as Partial<Task>;
        reactivationRequests.push({ task, updates: adjustedUpdates });
        const { updatedTask, nextRecurringTask } = applyTaskUpdates(
            task,
            { ...adjustedUpdates, rev: nextRevision(task.rev), revBy: deviceId },
            now,
            createId,
            recurrenceProjections?.get(task.id),
        );
        const stampedNextRecurringTask = stampNewRecurringFollowUp(
            nextRecurringTask && allProjects.some(project => project.id === updatedTask.projectId && project.repeatAfterCount) ? null : nextRecurringTask,
            deviceId,
            getTaskOrder(task),
            projectOrderReserver,
        );
        onTaskUpdated?.(task, updatedTask);

        if (stampedNextRecurringTask) {
            const duplicateFollowUp = findExistingRecurringFollowUp(
                [...newAllTasksBase, ...createdTasks],
                stampedNextRecurringTask,
                task.id,
            );
            if (!duplicateFollowUp) createdTasks.push(stampedNextRecurringTask);
        }
        newAllTasksBase[index] = updatedTask;
    }
    const newAllTasks = createdTasks.length > 0
        ? [...newAllTasksBase, ...createdTasks]
        : newAllTasksBase;
    const projectReactivation = applyTaskProjectReactivationTransition(
        reactivationRequests,
        newAllTasks,
        allProjects,
        allSections,
        now,
        deviceId,
    );
    return { ...projectReactivation, createdTasks };
};

export const planSkippedRecurringOccurrence = ({ task, allTasks, now, deviceId, projection, createId }: {
    task: Task;
    allTasks: Task[];
    now: string;
    deviceId: string;

    projection?: RecurrenceProjection | null;
    createId?: () => string;
}): { updatedTask: Task; recurringCandidateTask: Task | null; recurringDuplicateTask: Task | null;
    recurringFollowUpTask: Task | null; tasks: Task[] } => {
    if (!canSkipRecurringTaskOccurrence(task)) throw new Error('Task cannot skip an occurrence');
    const { updatedTask } = applyTaskUpdates(task, {
        status: 'archived', cancelledAt: now, rev: nextRevision(task.rev), revBy: deviceId,
    }, now);
    const recurringCandidateTask = stampNewRecurringFollowUp(
        projection === undefined
            ? createNextRecurringTask(task, now, task.status, { advanceOne: true, createId })
            : buildNextRecurringTask(task, now, task.status, projection, createId),
        deviceId, getTaskOrder(task), (projectId) => getNextProjectOrder(projectId, allTasks),
    );
    const recurringDuplicateTask = findExistingRecurringFollowUp(allTasks, recurringCandidateTask, task.id);
    const recurringFollowUpTask = recurringDuplicateTask ? null : recurringCandidateTask;
    const updatedTasks = replaceEntityInArray(allTasks, task.id, updatedTask);
    return { updatedTask, recurringCandidateTask, recurringDuplicateTask, recurringFollowUpTask,
        tasks: recurringFollowUpTask ? [...updatedTasks, recurringFollowUpTask] : updatedTasks };
};

export const taskFocusWitnessRow = (task: Task): TaskFocusWitnessRow => ({
    id: task.id, status: task.status, createdAt: task.createdAt,
    projectId: task.projectId ?? null, sectionId: task.sectionId ?? null,
    startTime: task.startTime ?? null, dueDate: task.dueDate ?? null, reviewAt: task.reviewAt ?? null,
    order: task.order ?? null, orderNum: task.orderNum ?? null,
    isFocusedToday: task.isFocusedToday === true, recurrence: task.recurrence ?? null,
});

const asFocusTask = (row: TaskFocusWitnessRow): Task => ({
    id: row.id, title: '', status: row.status, createdAt: row.createdAt, updatedAt: row.createdAt,
    tags: [], contexts: [], projectId: row.projectId ?? undefined, sectionId: row.sectionId ?? undefined,
    startTime: row.startTime ?? undefined, dueDate: row.dueDate ?? undefined,
    reviewAt: row.reviewAt ?? undefined, order: row.order ?? undefined, orderNum: row.orderNum ?? undefined,
    isFocusedToday: row.isFocusedToday, recurrence: row.recurrence ?? undefined,
});

export const boardReactivationContainerAllowed = (task: Task, projects: readonly Project[], sections: readonly Section[]): boolean => {
    const validId = (id: unknown): id is string => typeof id === 'string' && id.trim().length > 0 && id.length <= 500;
    const sourceSections = sections.filter(row => row.id === task.sectionId);
    if (task.sectionId !== undefined && (!validId(task.sectionId) || sourceSections.length !== 1
        || sourceSections[0].deletedAt != null || !validId(sourceSections[0].projectId))) return false;
    const inferred = sourceSections[0]?.projectId;
    if (task.projectId !== undefined && (!validId(task.projectId) || inferred && inferred !== task.projectId)) return false;
    const parentId = task.projectId ?? inferred;
    if (!parentId) return true;
    const parents = projects.filter(row => row.id === parentId);
    return parents.length === 1 && ['active', 'waiting', 'someday'].includes(parents[0].status)
        && parents[0].deletedAt == null && parents[0].purgedAt == null;
};

export const boardMoveScope = (state: TaskStore, task: Task): PreparedBoardMove['scope'] => {
    const section = state._allSections.find(row => row.id === task.sectionId);
    const sourceSections = task.status === 'done' ? state._allSections.filter(row => row.id === task.sectionId)
        : section ? [section] : [];
    const projectIds = new Set([task.projectId, ...sourceSections.map(row => row.projectId)]);
    const sorted = <T extends { id: string }>(rows: T[]) => rows.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    return {
        projects: sorted(state._allProjects.filter(row => projectIds.has(row.id))),
        sections: sourceSections,
        areas: state._allAreas.filter(row => row.id === task.areaId),
        focused: sorted(state._allTasks.filter(row => !row.deletedAt && row.isFocusedToday === true).map(taskFocusWitnessRow)),
        focusLimit: normalizeFocusTaskLimit(state.settings.gtd?.focusTaskLimit),
    };
};

export const boardMoveEffect = (before: Task, status: Task['status'], move: PreparedBoardMove, at: string): Task => {
    if (!['inbox', 'next', 'waiting', 'someday', 'done'].includes(before.status)
        || !['inbox', 'next', 'waiting', 'someday'].includes(status)
        || before.status === status || before.deletedAt || before.purgedAt
        || !move.deviceIdBefore || isStatusListTaskReadOnly(before, move.scope.projects)
        || before.status === 'done' && !boardReactivationContainerAllowed(before, move.scope.projects, move.scope.sections)) {
        throw new Error('Board Move needs a writable nonterminal card and existing device identity');
    }
    const dates = new Map(move.clock.dates.map(row => [row.value, row]));
    const normalized = prepareTaskUpdatesForStore({ task: before, updates: { status },
        allProjects: move.scope.projects, allSections: move.scope.sections, allAreas: move.scope.areas,
        futureBoundary: move.clock.futureBoundary, futureDates: dates, nowMs: Date.parse(at),
        ...(before.status === 'done' ? { reserveProjectOrder: false } : {}) });
    if (!normalized.ok) throw new Error(normalized.error);
    const fills = countFocusedTasksBeforeBoundary([before], move.clock.futureBoundary, dates) === 0
        && countFocusedTasksBeforeBoundary([{ ...before, ...normalized.updates }], move.clock.futureBoundary, dates) === 1;
    if (fills && countFocusedTasksBeforeBoundary(move.scope.focused.map(asFocusTask), move.clock.futureBoundary, dates) >= move.scope.focusLimit)
        throw new Error('Focus limit reached; free a Focus slot before moving this card');
    const plan = planTaskUpdateEffects({ task: before, preparedUpdates: normalized.updates,
        allTasks: [before], allProjects: move.scope.projects, allSections: move.scope.sections, now: at,
        deviceId: move.deviceIdBefore, createId: () => { throw new Error('Board Move cannot allocate an entity'); } });
    if (plan.recurringCandidateTask || plan.recurringDuplicateTask || plan.recurringFollowUpTask
        || plan.reactivatedProjectIds.length || plan.tasks.length !== 1
        || !taskEditValuesEqual(plan.projects, move.scope.projects) || !taskEditValuesEqual(plan.sections, move.scope.sections)
        || plan.updatedTask.id !== before.id || plan.updatedTask.status !== status) {
        throw new Error('This Board Move requires multirow lifecycle effects; only one task is supported');
    }
    return plan.updatedTask;
};

export const buildResetTaskChecklistUpdates = (task: Task): Partial<Task> => {
    const wasDone = task.status === 'done';
    return {
        checklist: task.checklist?.map((item) => ({ ...item, isCompleted: false })),
        status: wasDone ? 'next' : task.status,
        completedAt: wasDone ? undefined : task.completedAt,
        isFocusedToday: wasDone ? false : task.isFocusedToday,
    };
};

const TASK_EDIT_REVISION_FIELDS = new Set(['rev', 'revBy', 'updatedAt']);

type PreparedAffectedRows = Pick<PreparedInboxEffect, 'tasks' | 'projects' | 'sections'>;

const samePreparedSqliteRow = (columns: readonly string[], jsonColumns: ReadonlySet<string>, left: unknown[], right: unknown[]) => (
    left.length === right.length && left.every((value, index) => {
        const other = right[index];
        if (!jsonColumns.has(columns[index]) || typeof value !== 'string' || typeof other !== 'string') {
            return Object.is(value, other);
        }
        return taskEditValuesEqual(JSON.parse(value), JSON.parse(other));
    })
);
const taskJsonColumns = new Set(['relativeStartOffset', 'recurrence', 'tags', 'contexts',
    'checklist', 'attachments', 'viewSectionIds']);
const projectJsonColumns = new Set(['tagIds', 'attachments']);
export const samePreparedTask = (left: Task, right: Task) => samePreparedSqliteRow(TASK_SQLITE_COLUMNS, taskJsonColumns,
    taskToSqliteRow(left), taskToSqliteRow(right));

export const samePreparedBoardOrderTask = (left: Task, right: Task): boolean => samePreparedTask(left, right)
    && sameSectionDeleteJson({ ...left, pushCount: left.pushCount ?? 0 }, { ...right, pushCount: right.pushCount ?? 0 });

export const samePreparedBoardOrderBefore = (raw: Task, frozen: Task): boolean => {
    const projected = { ...raw };
    if (typeof raw.recurrence === 'string' && ['daily', 'weekly', 'monthly', 'yearly'].includes(raw.recurrence)) {
        projected.recurrence = { rule: raw.recurrence };
    }
    if (raw.rev == null) projected.rev = 0;
    if (raw.timeSpentMinutes === 0) delete projected.timeSpentMinutes;
    if (raw.pushCount == null) projected.pushCount = 0;
    return samePreparedBoardOrderTask(projected, frozen);
};
const samePreparedProject = (left: AppData['projects'][number], right: AppData['projects'][number]) =>
    samePreparedSqliteRow(PROJECT_SQLITE_COLUMNS, projectJsonColumns, projectToSqliteRow(left), projectToSqliteRow(right));
const samePreparedSection = (left: Section, right: Section) =>
    JSON.stringify(sectionToSqliteRow(left)) === JSON.stringify(sectionToSqliteRow(right));

const inspectPreparedAffectedRows = (state: Pick<TaskStore, '_tasksById' | '_projectsById' | '_sectionsById'>, input: PreparedAffectedRows): 'after' | 'before' | 'conflict' => {
    const rows = [
        ...input.tasks.map((row) => ({ ...row, current: state._tasksById.get(row.after.id), same: samePreparedTask })),
        ...input.projects.map((row) => ({ ...row, current: state._projectsById.get(row.after.id), same: samePreparedProject })),
        ...input.sections.map((row) => ({ ...row, current: state._sectionsById.get(row.after.id), same: samePreparedSection })),
    ];
    if (rows.length === 0) return 'conflict';
    const afterMatches = rows.map(({ current, after, same }) => Boolean(current && same(current as never, after as never)));
    if (afterMatches.every(Boolean)) return 'after';
    if (afterMatches.some(Boolean) || rows.some(({ current, before, same }) => (
        before ? !current || !same(current as never, before as never) : Boolean(current)
    ))) return 'conflict';
    return 'before';
};

const applyPreparedAffectedRows = (state: Pick<TaskStore, '_allTasks' | '_allProjects' | '_allSections'>, input: PreparedAffectedRows) => ({
    tasks: [...replaceEntitiesInArray(state._allTasks, input.tasks.filter((row) => row.before).map((row) => row.after)),
        ...input.tasks.filter((row) => !row.before).map((row) => row.after)],
    projects: [...replaceEntitiesInArray(state._allProjects, input.projects.filter((row) => row.before).map((row) => row.after)),
        ...input.projects.filter((row) => !row.before).map((row) => row.after)],
    sections: [...replaceEntitiesInArray(state._allSections, input.sections.filter((row) => row.before).map((row) => row.after)),
        ...input.sections.filter((row) => !row.before).map((row) => row.after)],
});

export const taskToSectionOrderMax = (allSections: Section[], projectId: string): number => allSections
    .filter((section) => section.projectId === projectId && !section.deletedAt)
    .reduce((max, section) => Math.max(max, Number.isFinite(section.order) ? section.order : -1), -1);

export const planTaskToSection = ({ sourceTask, allTasks, allProjects, allSections, allAreas, settings, deviceId, now,
    generateId = uuidv4 }: {
    sourceTask: Task; allTasks: Task[]; allProjects: AppData['projects']; allSections: Section[]; allAreas: AppData['areas'];
    settings: AppData['settings']; deviceId: string; now: string; generateId?: () => string;
}): { ok: true; section: Section; tasks: Task[]; deletedSource: Task } | { ok: false; error: string } => {
    const projectId = normalizeOptionalContainerId(sourceTask.projectId);
    if (!projectId) return { ok: false, error: 'Task is not in a project' };
    const projectExists = allProjects.some((project) => project.id === projectId && !project.deletedAt);
    const sectionTitle = typeof sourceTask.title === 'string' ? sourceTask.title.trim() : '';
    if (!projectExists || !sectionTitle) return { ok: false, error: 'Section could not be created' };
    const description = typeof sourceTask.description === 'string' ? sourceTask.description.trim() : '';
    const section: Section = {
        id: generateId(),
        projectId,
        title: sectionTitle,
        ...(description ? { description } : {}),
        order: taskToSectionOrderMax(allSections, projectId) + 1,
        isCollapsed: false,
        rev: 1,
        revBy: deviceId,
        createdAt: now,
        updatedAt: now,
    };
    const nextAllSections = [...allSections, section];
    const projectOrderReserver = createProjectOrderReserver(allTasks);
    const tasks: Task[] = [];
    for (const item of sourceTask.checklist || []) {
        const title = typeof item.title === 'string' ? item.title.trim() : '';
        if (!title) continue;
        const containerResolution = resolveTaskContainerAssignment({
            projectId,
            sectionId: section.id,
            areaId: undefined,
            allProjects,
            allSections: nextAllSections,
            allAreas,
        });
        if (!containerResolution.ok) return { ok: false, error: containerResolution.error };
        const order = projectOrderReserver(containerResolution.projectId);
        tasks.push({
            id: generateId(),
            title,
            status: item.isCompleted ? 'done' : 'next',
            taskMode: 'task',
            tags: [],
            contexts: [],
            pushCount: 0,
            isFocusedToday: false,
            reminderPolicy: 'inherit',
            suppressMindwtrReminders: settings.taskReminderDefault === 'skip',
            projectId: containerResolution.projectId,
            sectionId: containerResolution.sectionId,
            areaId: containerResolution.areaId,
            ...(item.isCompleted ? { completedAt: now } : {}),
            order,
            orderNum: order,
            rev: 1,
            revBy: deviceId,
            createdAt: now,
            updatedAt: now,
        });
    }
    const deletedSource: Task = {
        ...sourceTask,
        deletedAt: now,
        updatedAt: now,
        rev: nextRevision(sourceTask.rev),
        revBy: deviceId,
    };
    return { ok: true, section, tasks, deletedSource };
};

export const planTaskPromotion = ({ sourceTask, title, color, areaId, allTasks, allProjects, allSections,
    allAreas, settings, deviceId, now, projectId }: {
    sourceTask: Task; title?: string; color?: string; areaId?: string;
    allTasks: Task[]; allProjects: AppData['projects']; allSections: Section[]; allAreas: AppData['areas'];
    settings: AppData['settings']; deviceId: string; now: string; projectId?: string;
}): { ok: true; taskAfter: Task; targetProject: AppData['projects'][number];
    createdProject: AppData['projects'][number] | null; targetAreaId: string | undefined }
    | { ok: false; error: string } => {
    const trimmedTitle = (typeof title === 'string' ? title : sourceTask.title).trim();
    if (!trimmedTitle) return { ok: false, error: 'Project title is required' };
    const explicitAreaId = normalizeOptionalContainerId(areaId);
    const sourceProject = sourceTask.projectId ? allProjects.find((project) => project.id === sourceTask.projectId) : undefined;
    const inheritedAreaId = explicitAreaId ?? sourceTask.areaId ?? sourceProject?.areaId;
    const targetAreaId = inheritedAreaId && allAreas.some((area) => area.id === inheritedAreaId && !area.deletedAt)
        ? inheritedAreaId : undefined;
    if (explicitAreaId && !targetAreaId) return { ok: false, error: 'Area not found' };
    const existingProject = findSelectableProjectByTitleAndArea(allProjects, trimmedTitle, targetAreaId);
    const projectSupportNotes = typeof sourceTask.description === 'string' && sourceTask.description.trim()
        ? sourceTask.description.trim() : undefined;
    const projectTagIds = Array.from(new Set((sourceTask.tags || [])
        .map((tag) => typeof tag === 'string' ? tag.trim() : '').filter(Boolean)));
    const createdProject = existingProject ? null : buildNewProject({
        title: trimmedTitle, color,
        initialProps: {
            ...(targetAreaId ? { areaId: targetAreaId } : {}),
            ...(projectSupportNotes ? { supportNotes: projectSupportNotes } : {}),
            tagIds: projectTagIds,
        },
        existingProjects: allProjects, existingAreas: allAreas, settings, deviceId, now, id: projectId,
    });
    const targetProject = existingProject ?? createdProject!;
    const preparedUpdates = prepareTaskUpdatesForStore({
        task: sourceTask,
        updates: { projectId: targetProject.id, sectionId: undefined, areaId: undefined },
        allProjects: createdProject ? [...allProjects, createdProject] : allProjects,
        allSections, allAreas,
        projectOrderReserver: createProjectOrderReserver(allTasks),
    });
    if (!preparedUpdates.ok) return preparedUpdates;
    const { updatedTask } = applyTaskUpdates(sourceTask, {
        ...preparedUpdates.updates, rev: nextRevision(sourceTask.rev), revBy: deviceId,
    }, now);
    return { ok: true, taskAfter: updatedTask, targetProject, createdProject, targetAreaId };
};

export const applyPreparedTaskEditChanges = ({ before, changes }: PreparedTaskEdit): Task => ({
    ...before,
    ...Object.fromEntries(Object.entries(changes).map(([field, value]) => [field, value === null ? undefined : value])),
});

export const buildPreparedTaskEditChanges = (before: Task, after: Task): PreparedTaskEdit['changes'] => Object.fromEntries(
    [...new Set([...Object.keys(before), ...Object.keys(after)])]
        .filter((field) => !TASK_EDIT_REVISION_FIELDS.has(field)
            && !taskEditValuesEqual(before[field as keyof Task], after[field as keyof Task]))
        .map((field) => [field, after[field as keyof Task] ?? null]),
);

export function buildDuplicateTask({ sourceTask, asNextAction, copyId, now, deviceId, projectOrder, boardOrder, generateId = uuidv4 }: {
    sourceTask: Task;
    asNextAction?: boolean;
    copyId?: string;
    now: string;
    deviceId: string;
    projectOrder?: number;
    boardOrder?: number;
    generateId?: () => string;
}): Task {
    const duplicatedChecklist = (sourceTask.checklist || []).map((item) => ({
        ...item,
        id: generateId(),
    }));
    const duplicatedAttachments = (sourceTask.attachments || []).flatMap((attachment) => {
        if (attachment.kind === 'file') {
            return [];
        }
        return [{
            ...attachment,
            id: generateId(),
            createdAt: now,
            updatedAt: now,
            deletedAt: undefined,
            cloudKey: undefined,
            fileHash: undefined,
            localStatus: undefined,
        }];
    });
    const newTaskId = copyId ?? generateId();

    const newTask: Task = {
        ...sourceTask,
        id: newTaskId,
        title: sourceTask.title,
        status: asNextAction
            ? 'next'
            : isTaskFinished(sourceTask)
                ? 'inbox'
                : sourceTask.status,

        recurrence: typeof sourceTask.recurrence === 'object'
            ? normalizeRecurrenceForLoad({ ...sourceTask.recurrence, seriesId: newTaskId })
            : sourceTask.recurrence,
        checklist: duplicatedChecklist.length > 0 ? duplicatedChecklist : undefined,
        attachments: duplicatedAttachments.length > 0 ? duplicatedAttachments : undefined,
        completedAt: undefined,
        cancelledAt: undefined,
        archivedAt: undefined,
        isFocusedToday: false,

        focusOrder: undefined,
        boardOrder: undefined,
        statusBeforeProjectArchive: undefined,
        completedAtBeforeProjectArchive: undefined,
        isFocusedTodayBeforeProjectArchive: undefined,
        projectArchivedAt: undefined,
        deletedAt: undefined,
        purgedAt: undefined,
        createdAt: now,
        updatedAt: now,
        rev: 1,
        revBy: deviceId,
        order: projectOrder,
        orderNum: projectOrder,
    };
    if (newTask.status === sourceTask.status) {
        newTask.boardOrder = boardOrder;
    }
    return newTask;
}

export function createTaskActions({ set, get, getStorage, debouncedSave, flushPendingSave, trackImmediateSave, hasQueuedSnapshotSave, getSaveGeneration }: TaskActionContext): TaskActions {

    return ({

    addTask: async (
        title: string,
        initialProps?: Partial<Task>,
        options?: { captureId: string; insertion?: ThingsInsertion },
    ) => {
        const trimmedTitle = typeof title === 'string' ? title.trim() : '';
        if (!trimmedTitle) {
            const message = 'Task title is required';
            set({ error: message });
            return actionFail(message);
        }
        const result = await get().addTasks([{
            title: trimmedTitle,
            initialProps,
            ...(options ? { captureId: options.captureId } : {}),
        }], options?.insertion);
        if (!result.success) return result;
        return actionOk({ id: result.ids?.[0] });
    },

    addTasks: async (items: Array<{
        title: string;
        initialProps?: Partial<Task>;
        captureId?: string;
    }>, insertion?: ThingsInsertion) => {
        const changeAt = Date.now();
        const hasInvalidCaptureId = items.some(({ captureId }) => (
            captureId !== undefined
            && (typeof captureId !== 'string' || !CAPTURE_ID_PATTERN.test(captureId))
        ));
        if (hasInvalidCaptureId) {
            return actionFail('Capture ID must be a UUID');
        }
        const normalizedItems = items.map((item) => ({
            title: typeof item.title === 'string' ? item.title.trim() : '',
            initialProps: item.initialProps ?? {},
            captureId: item.captureId?.toLowerCase(),
        })).filter((item) => item.title.length > 0);
        if (normalizedItems.length === 0) return actionOk({ ids: [] });

        const currentState = get();
        const plannedTaskIds = new Set(currentState._allTasks.map((task) => task.id));
        const hasInvalidCancellationTimestamp = normalizedItems.some((item) => {
            const isReplay = item.captureId !== undefined && plannedTaskIds.has(item.captureId);
            if (item.captureId !== undefined) plannedTaskIds.add(item.captureId);
            if (isReplay) return false;
            const { initialProps } = item;
            return hasOwnField(initialProps, 'cancelledAt')
                && initialProps.cancelledAt != null
                && normalizeCancellationTimestamp(initialProps.cancelledAt) === undefined;
        });
        if (hasInvalidCancellationTimestamp) {
            const message = 'Cancellation timestamp must be an ISO datetime with timezone';
            set({ error: message });
            return actionFail(message);
        }
        const now = new Date().toISOString();
        const nextAllTasks = [...currentState._allTasks];
        const knownTaskIds = new Set(currentState._allTasks.map((task) => task.id));
        const newTasks: Task[] = [];
        const resultIds: string[] = [];
        let creationContext: {
            deviceState: ReturnType<typeof ensureDeviceId>;
            focusTaskLimit: number;
            focusedCount: number;
            projectOrderReserver: ProjectOrderReserver;
        } | null = null;

        for (const item of normalizedItems) {
            if (item.captureId && knownTaskIds.has(item.captureId)) {
                resultIds.push(item.captureId);
                continue;
            }

            const initialTaskProps = item.initialProps;
            if (!creationContext) {
                creationContext = {
                    deviceState: ensureDeviceId(currentState.settings),
                    focusTaskLimit: normalizeFocusTaskLimit(currentState.settings.gtd?.focusTaskLimit),
                    focusedCount: currentState.getFocusedCount(),
                    projectOrderReserver: createProjectOrderReserver(currentState._allTasks),
                };
            }
            const built = buildNewTask({
                title: item.title,
                initialTaskProps,
                id: item.captureId ?? uuidv4(),
                now,
                deviceId: creationContext.deviceState.deviceId,
                state: currentState,
                tasks: nextAllTasks,
                focusedCount: creationContext.focusedCount,
                focusTaskLimit: creationContext.focusTaskLimit,
                projectOrderReserver: creationContext.projectOrderReserver,
            });
            if (!built.ok) {
                set({ error: built.error });
                return actionFail(built.error);
            }
            const newTask = built.task;
            creationContext.focusedCount = built.focusedCount;

            newTasks.push(newTask);
            nextAllTasks.push(newTask);
            knownTaskIds.add(newTask.id);
            resultIds.push(newTask.id);
        }

        if (newTasks.length === 0) {
            if (currentState.persistenceFailure) {
                try {

                    await get().persistSnapshot();
                    await flushPendingSave();
                } catch (error) {
                    const detail = error instanceof Error ? error.message : String(error);
                    const message = `Failed to save captured task: ${detail}`;
                    set({ error: message });
                    return actionFail(message);
                }
            }
            return actionOk({ id: resultIds[0], ids: resultIds });
        }
        const completedCreationContext = creationContext;
        if (!completedCreationContext) {
            return actionFail('Failed to initialize task creation');
        }

        if (insertion) {
            const created = new Set(newTasks);
            const updates = thingsInsertionUpdates({
                list: insertion.list, now: new Date(now), tasks: nextAllTasks, projects: currentState._allProjects,
                areas: currentState._allAreas, sections: currentState._allSections, includeLater: true,
                viewSections: currentState.settings.gtd?.viewSections?.someday,
            }, newTasks, insertion);
            nextAllTasks.forEach((task, index) => {
                const patch = updates.get(task.id);
                if (!patch) return;
                nextAllTasks[index] = created.has(task) ? { ...task, ...patch } : {
                    ...task, ...patch, rev: nextRevision(task.rev), revBy: completedCreationContext.deviceState.deviceId, updatedAt: now,
                };
            });
        }

        set((state) => {
            const settings = retainTaxonomyEffects(completedCreationContext.deviceState.updated
                ? completedCreationContext.deviceState.settings : state.settings, newTasks.map((after) => ({ after })));
            persist(set, debouncedSave, state, {
                tasks: nextAllTasks,
                settings,
            });
            return {
                _allTasks: nextAllTasks,
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt, changeAt),
                settings,
            };
        });

        const queuedCount = newTasks.filter((task) => task.isFocusedToday && isTaskFutureFocusCandidate(task)).length;
        if (queuedCount > 0) logInfo('Scheduled Focus queued', {
            scope: 'store',
            category: 'storage',
            context: { releaseCheck: 'v1.3.3/scheduled-focus-queue', operation: 'create', count: queuedCount },
        });

        return actionOk({ id: resultIds[0], ids: resultIds });
    },

    commitPreparedBoardTask: async ({ kind, before, after, move, admitMove, deviceIdBefore, deviceIdToInitialize, respectReadOnly, strictBefore }) => {
        let result: PreparedTaskEditResult = { success: false, reason: 'conflict', error: 'Prepared Board action conflicts with current data' };
        const persisted = (task: Task) => {

            const values = taskToSqliteRow({ ...task, pushCount: task.pushCount ?? 0 });
            return taskFromSqliteRow(Object.fromEntries(TASK_SQLITE_COLUMNS.map((column, index) => [column, values[index]])));
        };
        const matches = (left: Task, right: Task) => taskEditValuesEqual(persisted(left), persisted(right));
        set((state) => {
            const target = state._tasksById.get(after.id);

            if (!strictBefore && target && matches(target, after)) {
                result = { success: true, id: after.id, outcome: 'replayed' };
                return state;
            }
            const source = state._tasksById.get(before.id);
            if (!source || !matches(source, before) || source.purgedAt
                || (kind === 'restoreTask' ? !source.deletedAt : Boolean(source.deletedAt))
                || (kind === 'restoreTask' && (state.settings.deviceId ?? null) !== deviceIdBefore)
                || (kind === 'duplicateTask' && target)) return state;
            if (kind === 'moveCard') {
                if (!move || deviceIdToInitialize !== null || state.settings.deviceId !== move.deviceIdBefore
                    || !taskEditValuesEqual(boardMoveScope(state, source), move.scope) || !admitMove?.()) return state;
                try {
                    if (!matches(boardMoveEffect(source, after.status, move, after.updatedAt), after)) return state;
                } catch (error) {
                    result = { success: false, reason: 'invalid', error: error instanceof Error ? error.message : 'Board Move scope refused' };
                    return state;
                }
            }
            if (respectReadOnly && kind === 'trashTask' && isStatusListTaskReadOnly(source, state._allProjects)) return state;
            if (kind === 'restoreTask') {
                const sanitized = sanitizeRestoredTaskContainerReferences(source, state);
                if (after.deletedAt || after.purgedAt || !taskEditValuesEqual(sanitized, {
                    projectId: after.projectId, sectionId: after.sectionId, areaId: after.areaId,
                })) return state;
            }
            if (kind === 'duplicateTask') {

                const projectOrder = before.projectId ? createProjectOrderReserver(state._allTasks)(before.projectId) : undefined;
                const boardOrder = after.status === before.status ? boardOrderForDuplicate(before.boardOrder,
                    state._allTasks.filter((task) => task.status === before.status && !task.deletedAt)) : undefined;
                if (projectOrder !== after.order || boardOrder !== after.boardOrder) return state;
                const container = resolveTaskContainerAssignment({
                    projectId: after.projectId, sectionId: after.sectionId, areaId: after.areaId,
                    allProjects: state._allProjects, allSections: state._allSections, allAreas: state._allAreas,
                });
                if (!container.ok || container.projectId !== after.projectId || container.sectionId !== after.sectionId
                    || container.areaId !== after.areaId || (after.projectId && !state._allProjects.some((project) =>
                        project.id === after.projectId && isSelectableProjectForTaskAssignment(project)))) {
                    result = { success: false, reason: 'invalid', error: 'Prepared duplicate destination is no longer available' };
                    return state;
                }
            }
            const tasks = kind === 'duplicateTask' ? [...state._allTasks, after] : replaceEntityInArray(state._allTasks, before.id, after);
            const settings = retainTaskTaxonomy(!state.settings.deviceId && deviceIdToInitialize
                ? { ...state.settings, deviceId: deviceIdToInitialize } : state.settings, kind === 'duplicateTask' ? undefined : before, after);
            persist(set, debouncedSave, state, { tasks, ...(settings !== state.settings ? { settings } : {}) });
            result = { success: true, id: after.id, outcome: 'applied' };
            return { _allTasks: tasks, settings, lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt) };
        });
        return result;
    },

    commitPreparedInboxEffect: async (input: PreparedInboxEffect) => {
        let result: PreparedTaskEditResult = { success: false, reason: 'conflict', error: 'Prepared Process Inbox change conflicts with current data' };
        set((state) => {
            const receipt = inspectPreparedAffectedRows(state, input);

            if (receipt === 'after') {
                result = { success: true, id: input.sourceBefore.id, outcome: 'replayed' };
                return state;
            }
            if (receipt !== 'before') return state;
            const source = state._tasksById.get(input.sourceBefore.id);
            if (!source || !samePreparedTask(source, input.sourceBefore)
                || (state.settings.deviceId ?? null) !== input.deviceIdBefore
                || (input.deviceIdBefore === null ? !input.deviceIdToInitialize : input.deviceIdToInitialize !== null)) return state;
            const { guards } = input;
            if (guards.selectedProject && !input.projects.some((row) => row.after.id === guards.selectedProject!.id)) {
                const selected = state._projectsById.get(guards.selectedProject.id);
                if (!selected || !samePreparedProject(selected, guards.selectedProject)
                    || !isSelectableProjectForTaskAssignment(selected)) return state;
            }
            if (guards.selectedArea) {
                const selected = state._areasById.get(guards.selectedArea.id);
                if (!selected || selected.deletedAt || selected.name !== guards.selectedArea.name
                    || selected.deletedAt !== guards.selectedArea.deletedAt) return state;
            }
            if (guards.defaultScheduleTime !== null
                && (state.settings.gtd?.defaultScheduleTime ?? '') !== guards.defaultScheduleTime) return state;
            if (guards.creationSettings && ((state.settings.gtd?.defaultAreaMode ?? null) !== guards.creationSettings.defaultAreaMode
                || (state.settings.gtd?.defaultAreaId ?? null) !== guards.creationSettings.defaultAreaId
                || (state.settings.gtd?.defaultProjectFlowMode ?? null) !== guards.creationSettings.defaultProjectFlowMode)) return state;
            if (!taskEditValuesEqual(resolveProcessInboxPlan(state.settings), guards.plan)
                || (guards.defaultProjectFlowMode !== null
                    && (state.settings.gtd?.defaultProjectFlowMode ?? null) !== guards.defaultProjectFlowMode)) return state;
            if (guards.projectOrder) {
                const max = state._allProjects.filter((project) => (project.areaId ?? null) === guards.projectOrder!.areaId)
                    .reduce((highest, project) => Math.max(highest, Number.isFinite(project.order) ? project.order : -1), -1);
                if (max !== guards.projectOrder.max) return state;
            }
            for (const guard of guards.taskOrders) {
                const max = (getNextProjectOrder(guard.projectId, state._allTasks) ?? 0) - 1;
                if (max !== guard.max) return state;
            }
            if (guards.reactivation) {
                const currentTaskIds = state._allTasks.filter((task) => task.projectId === guards.reactivation!.projectId)
                    .map((task) => task.id).sort();
                const currentSectionIds = state._allSections.filter((section) => section.projectId === guards.reactivation!.projectId)
                    .map((section) => section.id).sort();
                if (JSON.stringify(currentTaskIds) !== JSON.stringify(guards.reactivation.taskIds)
                    || JSON.stringify(currentSectionIds) !== JSON.stringify(guards.reactivation.sectionIds)) return state;
            }
            if (guards.recurringCandidate) {
                const duplicate = findExistingRecurringFollowUp(state._allTasks, guards.recurringCandidate, input.sourceBefore.id);
                if (guards.recurringDuplicate
                    ? !duplicate || !samePreparedTask(duplicate, guards.recurringDuplicate)
                    : Boolean(duplicate)) return state;
            }
            if (guards.focusCount !== null) {
                if (!guards.focusBoundary || guards.focusLimit === null
                    || countFocusedTasksBeforeBoundary(state.tasks, guards.focusBoundary) !== guards.focusCount
                    || normalizeFocusTaskLimit(state.settings.gtd?.focusTaskLimit) !== guards.focusLimit) return state;
            }
            const { tasks, projects, sections } = applyPreparedAffectedRows(state, input);
            if (input.projects.some((row) => !row.before && findSelectableProjectByTitleAndArea(
                state._allProjects, row.after.title, row.after.areaId,
            ))) return state;
            for (const row of input.tasks) {
                if (row.after.deletedAt || row.after.purgedAt) continue;
                const container = resolveTaskContainerAssignment({ projectId: row.after.projectId,
                    sectionId: row.after.sectionId, areaId: row.after.areaId,
                    allProjects: projects, allSections: sections, allAreas: state._allAreas });
                if (!container.ok || container.projectId !== row.after.projectId
                    || container.sectionId !== row.after.sectionId || container.areaId !== row.after.areaId) return state;
            }
            const settings = retainTaxonomyEffects(input.deviceIdToInitialize
                ? { ...state.settings, deviceId: input.deviceIdToInitialize } : state.settings, input.tasks, input.projects);
            persist(set, debouncedSave, state, { tasks, projects, sections,
                ...(settings !== state.settings ? { settings } : {}) });
            result = { success: true, id: input.sourceBefore.id, outcome: 'applied' };
            return { _allTasks: tasks, _allProjects: projects, _allSections: sections, settings,
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt) };
        });
        if (result.success && result.outcome === 'applied') {
            logStartOnlyRecurringCompletions(input.tasks, input.tasks.filter((row) => !row.before).map((row) => row.after));
        }
        return result;
    },

    commitPreparedChecklistEffect: async (input: PreparedChecklistEffect, options?: PreparedChecklistWriteOptions) => {
        let result: PreparedTaskEditResult = { success: false, reason: 'conflict', error: 'Prepared checklist change conflicts with current data' };
        set((memory) => {
            const raw = options && 'authority' in options ? options : null;
            let durable: AppData | null = null;
            let state: Pick<TaskStore, '_allTasks' | '_allProjects' | '_allSections' | '_allAreas' | '_tasksById'
                | '_projectsById' | '_sectionsById' | '_areasById' | 'tasks' | 'settings'> = memory;
            if (raw) {
                if (raw.requireBefore !== true) return memory;
                const before = raw.authority.state;
                if (memory._allTasks !== before._allTasks || memory._allProjects !== before._allProjects
                    || memory._allAreas !== before._allAreas || memory._allSections !== before._allSections
                    || memory._allPeople !== before._allPeople || memory.settings !== before.settings
                    || memory.lastDataChangeAt !== before.lastDataChangeAt) return memory;
                durable = raw.authority.snapshot;
                const binds = <T extends { id: string }>(rows: T[], effects: Array<{ before: T | null; after: T }>,
                    bound: Array<{ id: string; before: T | null }>): boolean => bound.length === effects.length
                    && new Set(bound.map((row) => row.id)).size === bound.length
                    && effects.every((effect) => {
                        const captured = bound.find((row) => row.id === effect.after.id);
                        const current = rows.filter((row) => row.id === effect.after.id);
                        return captured !== undefined && (effect.before === null
                            ? captured.before === null && current.length === 0
                            : captured.before !== null && current.length === 1
                                && sameSectionDeleteJson(current[0], captured.before));
                    });
                const boundTasks = durable.tasks.map(rawReadTaskSnapshot);
                if (boundTasks.some((row) => row === null) || !binds(boundTasks.filter((row): row is Task => row !== null), input.tasks, raw.rawBefore.tasks)
                    || !binds(durable.projects, input.projects, raw.rawBefore.projects)
                    || !binds(durable.sections ?? [], input.sections, raw.rawBefore.sections)) return memory;
                const at = input.tasks.find((row) => row.after.id === input.sourceBefore.id)?.after.updatedAt;
                if (!at) return memory;
                const tasks = durable.tasks.map((task) => {
                    const values = taskToSqliteRow(task);
                    return normalizeTaskForLoad(mapSqliteTaskRow(Object.fromEntries(
                        TASK_SQLITE_COLUMNS.map((column, index) => [column, values[index]]))), at, raw.frozenTemporal);
                });
                const projects = durable.projects.map(normalizeProjectLifecycleFields);
                const sections = durable.sections ?? []; const areas = durable.areas ?? [];
                state = { _allTasks: tasks, _allProjects: projects, _allSections: sections, _allAreas: areas,
                    _tasksById: new Map(tasks.map((row) => [row.id, row])),
                    _projectsById: new Map(projects.map((row) => [row.id, row])),
                    _sectionsById: new Map(sections.map((row) => [row.id, row])),
                    _areasById: new Map(areas.map((row) => [row.id, row])), tasks,
                    settings: durable.settings };
            }

            const receipt = inspectPreparedAffectedRows(state, input);
            if (receipt === 'after') {

                if (options?.requireBefore) return memory;
                result = { success: true, id: input.sourceBefore.id, outcome: 'replayed' };
                return memory;
            }
            if (receipt !== 'before') return memory;
            const source = state._tasksById.get(input.sourceBefore.id);
            if (!source || !samePreparedTask(source, input.sourceBefore)
                || (state.settings.deviceId ?? null) !== input.deviceIdBefore
                || (input.deviceIdBefore === null ? !input.deviceIdToInitialize : input.deviceIdToInitialize !== null)) return memory;
            const { guards } = input;
            if (guards.selectedProject && !input.projects.some((row) => row.after.id === guards.selectedProject!.id)) {
                const selected = state._projectsById.get(guards.selectedProject.id);
                if (!selected || !samePreparedProject(selected, guards.selectedProject)
                    || !isSelectableProjectForTaskAssignment(selected)) return memory;
            }
            if (guards.selectedArea) {
                const selected = state._areasById.get(guards.selectedArea.id);
                if (!selected || selected.deletedAt || selected.name !== guards.selectedArea.name
                    || selected.deletedAt !== guards.selectedArea.deletedAt) return memory;
            }
            for (const guard of guards.taskOrders) {
                const max = (getNextProjectOrder(guard.projectId, state._allTasks) ?? 0) - 1;
                if (max !== guard.max) return memory;
            }
            if (guards.reactivation) {
                const ids = state._allTasks.filter((task) => task.projectId === guards.reactivation!.projectId).map((task) => task.id).sort();
                const sections = state._allSections.filter((section) => section.projectId === guards.reactivation!.projectId)
                    .map((section) => section.id).sort();
                if (JSON.stringify(ids) !== JSON.stringify(guards.reactivation.taskIds)
                    || JSON.stringify(sections) !== JSON.stringify(guards.reactivation.sectionIds)) return memory;
            }
            if (guards.recurringCandidate) {
                const duplicate = findExistingRecurringFollowUp(state._allTasks, guards.recurringCandidate, input.sourceBefore.id);
                if (guards.recurringDuplicate
                    ? !duplicate || !samePreparedTask(duplicate, guards.recurringDuplicate)
                    : Boolean(duplicate)) return memory;
            }
            if (guards.focusCount !== null) {
                if (!guards.focusBoundary || guards.focusLimit === null
                    || countFocusedTasksBeforeBoundary(state.tasks, guards.focusBoundary, raw?.frozenTemporal?.dates) !== guards.focusCount
                    || normalizeFocusTaskLimit(state.settings.gtd?.focusTaskLimit) !== guards.focusLimit) return memory;
            }
            if (guards.autoArchiveDays !== null && (state.settings.gtd?.autoArchiveDays ?? null) !== guards.autoArchiveDays) return memory;
            const { tasks, projects, sections } = applyPreparedAffectedRows(state, input);
            for (const row of input.tasks) {
                if (row.after.deletedAt || row.after.purgedAt) continue;
                const container = resolveTaskContainerAssignment({ projectId: row.after.projectId,
                    sectionId: row.after.sectionId, areaId: row.after.areaId,
                    allProjects: projects, allSections: sections, allAreas: state._allAreas });
                if (!container.ok || container.projectId !== row.after.projectId
                    || container.sectionId !== row.after.sectionId || container.areaId !== row.after.areaId) return memory;
            }
            const settings = retainTaxonomyEffects(input.deviceIdToInitialize
                ? { ...state.settings, deviceId: input.deviceIdToInitialize } : state.settings, input.tasks, input.projects);
            if (raw && durable) {

                const overlay = <T extends { id: string }>(rows: T[], effects: Array<{ before: T | null; after: T }>) =>
                    [...replaceEntitiesInArray(rows, effects.filter((row) => row.before).map((row) => row.after)),
                        ...effects.filter((row) => !row.before).map((row) => row.after)];
                const savedTasks = overlay(durable.tasks, input.tasks);
                const savedProjects = overlay(durable.projects, input.projects);
                const savedSections = overlay(durable.sections ?? [], input.sections);
                const changedIds = new Set(input.tasks.map(row => row.after.id));
                const at = input.tasks.find(row => row.after.id === input.sourceBefore.id)!.after.updatedAt;
                const freshTasks = savedTasks.map(row => {
                    if (!raw.frozenTemporal || !changedIds.has(row.id)) return normalizeTaskForLoad(row);
                    const values = taskToSqliteRow(row);
                    return normalizeTaskForLoad(mapSqliteTaskRow(Object.fromEntries(
                        TASK_SQLITE_COLUMNS.map((column, index) => [column, values[index]]))), at, raw.frozenTemporal);
                });
                const freshProjects = savedProjects.map(normalizeProjectLifecycleFields);
                clearDerivedCache();
                persist(set, debouncedSave, { ...memory, _allTasks: durable.tasks, _allProjects: durable.projects,
                    _allSections: durable.sections ?? [], _allAreas: durable.areas ?? [], _allPeople: durable.people ?? [],
                    settings: durable.settings }, { ...durable, tasks: savedTasks, projects: savedProjects,
                    sections: savedSections, settings });
                const lastDataChangeAt = getNextDataChangeAt(memory.lastDataChangeAt);
                raw.authority.saveBoundary = { taskReference: freshTasks, lastDataChangeAt,
                    generation: getSaveGeneration(), failure: memory.persistenceFailure };
                result = { success: true, id: input.sourceBefore.id, outcome: 'applied' };
                return { _allTasks: freshTasks, _allProjects: freshProjects, _allSections: savedSections,
                    _allAreas: durable.areas ?? [], _allPeople: durable.people ?? [], settings, lastDataChangeAt };
            }
            persist(set, debouncedSave, memory, { tasks, projects, sections,
                ...(settings !== memory.settings ? { settings } : {}) });
            result = { success: true, id: input.sourceBefore.id, outcome: 'applied' };
            return { _allTasks: tasks, _allProjects: projects, _allSections: sections, settings,
                lastDataChangeAt: getNextDataChangeAt(memory.lastDataChangeAt) };
        });
        if (result.success && result.outcome === 'applied') {
            logStartOnlyRecurringCompletions(input.tasks, input.tasks.filter((row) => !row.before).map((row) => row.after));
        }
        return result;
    },

    commitPreparedBoardOrder: async (input, authority, admit): Promise<PreparedTaskEditResult> => {
        let result: PreparedTaskEditResult = { success: false, reason: 'conflict', error: 'Board order conflicts with saved data' };
        set((memory) => {
            const before = authority.state;
            if (memory._allTasks !== before._allTasks || memory._allProjects !== before._allProjects
                || memory._allAreas !== before._allAreas || memory._allSections !== before._allSections
                || memory._allPeople !== before._allPeople || memory.settings !== before.settings
                || memory.lastDataChangeAt !== before.lastDataChangeAt || !admit()) return memory;
            const durable = authority.snapshot;
            if (durable.settings.deviceId !== input.deviceIdBefore || !input.effect.tasks.length) return memory;
            const replacements = new Map<string, Task>();
            for (const pair of input.effect.tasks) {
                const rows = durable.tasks.filter(row => row.id === pair.before.id);
                if (rows.length !== 1 || replacements.has(pair.before.id) || pair.after.id !== pair.before.id
                    || !samePreparedBoardOrderBefore(rows[0], pair.before)) return memory;
                replacements.set(pair.before.id, pair.after);
            }

            const tasks = durable.tasks.map(row => replacements.get(row.id) ?? row);
            const freshTasks = tasks.map(row => normalizeTaskForLoad(row));
            const freshProjects = durable.projects.map(normalizeProjectLifecycleFields);
            clearDerivedCache();
            persist(set, debouncedSave, { ...memory, _allTasks: durable.tasks, _allProjects: durable.projects,
                _allSections: durable.sections ?? [], _allAreas: durable.areas ?? [], _allPeople: durable.people ?? [], settings: durable.settings },
            { ...durable, tasks });
            const lastDataChangeAt = getNextDataChangeAt(memory.lastDataChangeAt);
            authority.saveBoundary = { taskReference: freshTasks, lastDataChangeAt, generation: getSaveGeneration(), failure: memory.persistenceFailure };
            result = { success: true, ids: [...replacements.keys()], outcome: 'applied' };
            return { _allTasks: freshTasks, _allProjects: freshProjects, _allSections: durable.sections ?? [],
                _allAreas: durable.areas ?? [], _allPeople: durable.people ?? [], settings: durable.settings, lastDataChangeAt };
        });
        return result;
    },

    commitPreparedTaskDraftV2: async (input, authority: PreparedAreaAuthority): Promise<PreparedTaskEditResult> => {
        let result: PreparedTaskEditResult = { success: false, reason: 'conflict', error: 'Prepared Task edit conflicts with saved data' };
        set((memory) => {
            const before = authority.state;
            if (memory._allTasks !== before._allTasks || memory._allProjects !== before._allProjects
                || memory._allAreas !== before._allAreas || memory._allSections !== before._allSections
                || memory._allPeople !== before._allPeople || memory.settings !== before.settings
                || memory.lastDataChangeAt !== before.lastDataChangeAt) return memory;
            const durable = authority.snapshot;
            const matches = durable.tasks.filter((row) => row.id === input.request.id);
            const current = matches.length === 1 ? matches[0] : null;
            if (!current) {
                result = { success: false, reason: 'missing', error: 'Task not found or duplicated' };
                return memory;
            }
            const sameRaw = (left: Task, right: Task) => sameTaskSqliteRow(left, right)
                && sameSectionDeleteJson(left, right);

            if (sameRaw(current, input.effect.task.after)
                && (input.deviceIdToInitialize === null
                    || (durable.settings.deviceId ?? null) === input.deviceIdToInitialize)) {
                result = { success: true, id: current.id, outcome: 'replayed' };
                return memory;
            }
            if (!sameRaw(current, input.effect.task.before)
                || (durable.settings.deviceId ?? null) !== input.deviceIdBefore) return memory;
            const tasks = durable.tasks.map((row) => row.id === current.id ? input.effect.task.after : row);
            const settings = retainTaxonomyEffects(input.deviceIdToInitialize
                ? { ...durable.settings, deviceId: input.deviceIdToInitialize } : durable.settings, [input.effect.task], []);
            const freshTasks = tasks.map((row) => normalizeTaskForLoad(row));
            const freshProjects = durable.projects.map(normalizeProjectLifecycleFields);
            clearDerivedCache();
            persist(set, debouncedSave, { ...memory, _allTasks: durable.tasks,
                _allProjects: durable.projects, _allSections: durable.sections ?? [],
                _allAreas: durable.areas ?? [], _allPeople: durable.people ?? [], settings: durable.settings },
            { ...durable, tasks, settings });
            const lastDataChangeAt = getNextDataChangeAt(memory.lastDataChangeAt);
            authority.saveBoundary = { taskReference: freshTasks, lastDataChangeAt,
                generation: getSaveGeneration(), failure: memory.persistenceFailure };
            result = { success: true, id: current.id, outcome: 'applied' };
            return { _allTasks: freshTasks, _allProjects: freshProjects,
                _allSections: durable.sections ?? [], _allAreas: durable.areas ?? [],
                _allPeople: durable.people ?? [], settings, lastDataChangeAt };
        });
        return result;
    },

    updateTask: async (id: string, updates: Partial<Task>) => {
        const updateStartedAt = Date.now();
        const changeAt = Date.now();
        const now = new Date().toISOString();
        const currentState = get();
        const existingTask = currentState._tasksById.get(id);
        if (!existingTask) {
            const message = 'Task not found';
            logWarn('updateTask skipped: task not found', {
                scope: 'store',
                category: 'validation',
                context: { id },
            });
            set({ error: message });
            return actionFail(message);
        }
        const optimisticRetryProjectIds = collectOptimisticReactivationRetryProjectIds(
            [{ task: existingTask, updates }],
            currentState,
        );
        if (optimisticRetryProjectIds.length > 0) {
            try {
                await get().persistSnapshot();
                await flushPendingSave();
            } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                const message = `Failed to save task and project reactivation: ${detail}`;
                set({ error: message });
                return actionFail(message);
            }
            return actionOk();
        }
        const focusNow = new Date();
        const prepareMs = Date.now() - updateStartedAt;
        let failureError: string | null = null;
        let updateFieldCount = 0;
        let snapshot: AppData | null = null;
        let completedRecurrenceRows: Array<{ before: Task; after: Task }> = [];
        let createdRecurringTasks: Task[] = [];
        const incrementalPersistence: {
            task?: Task;
            focusOutcome: 'unchanged' | 'focused' | 'queued';
            hasRecurringFollowUp: boolean;
            settingsChanged: boolean;
            reactivatedProjectIds: string[];
        } = {
            focusOutcome: 'unchanged',
            hasRecurringFollowUp: false,
            settingsChanged: false,
            reactivatedProjectIds: [],
        };
        let setProducerMs = 0;
        let notifyProfile: NotifyProfile | null = null;
        const notifyProfilingEnabled = currentState.settings.diagnostics?.loggingEnabled === true;
        const setStateStartedAt = Date.now();
        if (notifyProfilingEnabled) beginNotifyProfile();
        try {
            set((state) => {
                const producerStartedAt = Date.now();
                const oldTask = state._tasksById.get(id);
                if (!oldTask) {
                    setProducerMs = Date.now() - producerStartedAt;
                    return state;
                }
                const deviceState = ensureDeviceId(state.settings);
                const planned = planAppDataTaskUpdate({
                    data: {
                        tasks: state._allTasks,
                        projects: state._allProjects,
                        sections: state._allSections,
                        areas: state._allAreas,
                        settings: deviceState.settings,
                    },
                    taskId: id,
                    updates,
                    nowIso: now,
                    deviceId: deviceState.deviceId,
                    completionSource: 'currentDraft',
                    now: focusNow,
                    includeDeleted: true,
                });
                if (!planned.ok) {
                    failureError = planned.error;
                    setProducerMs = Date.now() - producerStartedAt;
                    return { error: planned.error };
                }
                const { updatedTask, recurringFollowUpTask } = planned;
                updateFieldCount = Object.keys(planned.preparedUpdates).length;
                incrementalPersistence.focusOutcome = planned.focusOutcome;
                if (recurringFollowUpTask) {
                    completedRecurrenceRows = [{ before: oldTask, after: updatedTask }];
                    createdRecurringTasks = [recurringFollowUpTask];
                }
                incrementalPersistence.task = updatedTask;
                incrementalPersistence.hasRecurringFollowUp = recurringFollowUpTask !== null;
                incrementalPersistence.settingsChanged = planned.data.settings !== state.settings;
                incrementalPersistence.reactivatedProjectIds = planned.reactivatedProjectIds;
                snapshot = buildSaveSnapshot(state, {
                    tasks: planned.data.tasks,
                    projects: planned.data.projects,
                    sections: planned.data.sections,
                    settings: planned.data.settings,
                });
                setProducerMs = Date.now() - producerStartedAt;
                return {
                    _allTasks: planned.data.tasks,
                    _allProjects: planned.data.projects,
                    _allSections: planned.data.sections,
                    lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt, changeAt),
                    settings: planned.data.settings,
                };
            });
        } finally {
            if (notifyProfilingEnabled) notifyProfile = endNotifyProfile();
        }
        if (failureError !== null) {
            return actionFail(failureError);
        }
        const setStateMs = Date.now() - setStateStartedAt;
        logStartOnlyRecurringCompletions(completedRecurrenceRows, createdRecurringTasks);
        const persistenceStartedAt = Date.now();
        const storage = getStorage();

        if (
            incrementalPersistence.task
            && !incrementalPersistence.hasRecurringFollowUp
            && !incrementalPersistence.settingsChanged
            && incrementalPersistence.reactivatedProjectIds.length === 0
            && storage.saveTask
            && !hasQueuedSnapshotSave()
        ) {
            const taskToPersist = incrementalPersistence.task;
            void trackImmediateSave(
                storage.saveTask(taskToPersist, snapshot ?? undefined),
                snapshot ?? undefined,
            ).catch((error) => {
                const message = error instanceof Error ? error.message : String(error);
                logWarn('Incremental task save failed', {
                    scope: 'store',
                    category: 'storage',
                    context: { taskId: taskToPersist.id },
                    error,
                });
                set({ error: `Failed to save task: ${message}` });
            });
        } else if (snapshot) {
            debouncedSave(snapshot, (msg) => set({ error: msg }));
        }
        const persistenceDispatchMs = Date.now() - persistenceStartedAt;
        const totalMs = Date.now() - updateStartedAt;
        if (notifyProfilingEnabled && totalMs >= SLOW_TASK_UPDATE_LOG_THRESHOLD_MS) {
            logInfo('Slow task update pipeline', {
                scope: 'store',
                category: 'storage',
                context: {
                    totalMs,
                    prepareMs,
                    setStateMs,
                    setProducerMs,
                    setNotifyMs: Math.max(0, setStateMs - setProducerMs),
                    persistenceDispatchMs,
                    taskCount: currentState._allTasks.length,
                    updateFieldCount,
                    recurringFollowUp: incrementalPersistence.hasRecurringFollowUp,
                    ...(notifyProfile ? {
                        notifyListenerCount: String(notifyProfile.listenerCount),
                        notifyTimedCalls: String(notifyProfile.timedCalls),
                        notifyTimedMs: String(Math.round(notifyProfile.timedTotalMs)),
                        notifyMaxMs: String(Math.round(notifyProfile.maxMs)),
                        notifyTop5Ms: notifyProfile.top5Ms.map(Math.round).join(','),
                        notifyTop5Names: notifyProfile.top5Names.join(','),
                        notifyDerivedRebuilds: String(notifyProfile.derivedRebuildCount),
                        notifyDerivedRebuildMs: String(Math.round(notifyProfile.derivedRebuildMs)),
                    } : {}),
                },
            });
        }
        if (incrementalPersistence.reactivatedProjectIds.length > 0) {
            try {
                await flushPendingSave();
            } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                const message = `Failed to save task and project reactivation: ${detail}`;
                set({ error: message });
                return actionFail(message);
            }
            logTaskProjectReactivationSaved(incrementalPersistence.reactivatedProjectIds.length);
        }
        if (incrementalPersistence.focusOutcome === 'queued' && incrementalPersistence.task?.isFocusedToday
            && isTaskFutureFocusCandidate(incrementalPersistence.task)) {
            logInfo('Scheduled Focus queued', {
                scope: 'store',
                category: 'storage',
                context: { releaseCheck: 'v1.3.3/scheduled-focus-queue', operation: 'update' },
            });
        }
        if (incrementalPersistence.focusOutcome === 'focused' && isTaskFutureFocusCandidate(existingTask, focusNow)) {
            logInfo('Queued Focus activated', {
                scope: 'store', category: 'storage',
                context: { releaseCheck: 'v1.3.3/editor-focus-star' },
            });
        }
        return actionOk();
    },

    skipRecurringTaskOccurrence: async (id: string) => {
        const task = get()._tasksById.get(id);
        if (!task || !canSkipRecurringTaskOccurrence(task)) {
            const message = 'Only an active fixed-schedule recurring task can be skipped';
            set({ error: message });
            return actionFail(message);
        }
        const now = new Date().toISOString();
        const changeAt = Date.now();
        set((state) => {
            const currentTask = state._tasksById.get(id)!;
            const deviceState = ensureDeviceId(state.settings);
            const tasks = planSkippedRecurringOccurrence({ task: currentTask, allTasks: state._allTasks,
                now, deviceId: deviceState.deviceId,
                createId: uuidv4 }).tasks;

            const settings = retainTaxonomyEffects(deviceState.settings, tasks.flatMap((after) => {
                const before = state._tasksById.get(after.id);
                return before === after ? [] : [{ before, after }];
            }));
            const settingsChanged = settings !== state.settings;
            persist(set, debouncedSave, state, {
                tasks,
                ...(settingsChanged ? { settings } : {}),
            });
            return {
                _allTasks: tasks,
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt, changeAt),
                ...(settingsChanged ? { settings } : {}),
            };
        });
        try {
            await flushPendingSave();
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            const message = `Failed to save skipped occurrence: ${detail}`;
            set({ error: message });
            return actionFail(message);
        }
        logInfo('Recurring occurrence skipped', {
            scope: 'store',
            category: 'storage',
            context: { releaseCheck: 'v1.3.3/skip-recurring-occurrence' },
        });
        return actionOk();
    },

    cancelTask: async (id: string) => {
        const task = get()._tasksById.get(id);
        if (!task || task.deletedAt || task.purgedAt) {
            const message = 'Task not found';
            set({ error: message });
            return actionFail(message);
        }
        const alreadyCancelled = isTaskCancelled(task);
        const retryingFailedCancellation = alreadyCancelled && Boolean(get().persistenceFailure);
        if (!alreadyCancelled) {
            const result = await get().updateTask(id, {
                status: 'archived',
                cancelledAt: new Date().toISOString(),
            });
            if (!result.success) return result;
        } else if (retryingFailedCancellation) {

            await get().persistSnapshot();
        }
        try {
            await flushPendingSave();
        } catch (error) {
            const detail = error instanceof Error ? error.message : String(error);
            const message = `Failed to save task cancellation: ${detail}`;
            set({ error: message });
            return actionFail(message);
        }
        if (!alreadyCancelled || retryingFailedCancellation) {
            logInfo('Commitment cancellation saved', {
                scope: 'store',
                category: 'storage',
                context: {
                    releaseCheck: 'v1.3.0/commitment-cancelled',
                    kind: 'task',
                    outcome: 'cancelled',
                    count: 1,
                },
            });
        }
        return actionOk({ id });
    },

    deleteTask: async (id: string) => {
        return mutateTasks({ set, debouncedSave }, {
            selectTasks: (state) => {
                const task = state._tasksById.get(id);
                return task ? [task] : [];
            },
            buildUpdates: (_task, { now }) => ({ deletedAt: now }),
            missingMessage: 'Task not found',
        });
    },

    restoreTask: async (id: string) => {
        return mutateTasks({ set, debouncedSave }, {
            selectTasks: (state) => {
                const task = state._tasksById.get(id);
                return task && !task.purgedAt ? [task] : [];
            },
            buildUpdates: (task, { state }) => ({
                deletedAt: undefined,
                ...sanitizeRestoredTaskContainerReferences(task, state),
            }),
            missingMessage: 'Task not found',
        });
    },

    purgeTask: async (id: string) => {

        const current = get()._tasksById.get(id);
        if (current && (!current.deletedAt || current.purgedAt)) {
            logWarn('Purge refused for a task not in Trash', {
                scope: 'store',
                category: 'storage',
                context: { releaseCheck: 'v1.3.3/purge-refused-outside-trash', purged: Boolean(current.purgedAt) },
            });
            return actionFail('Task is not in Trash');
        }

        const refusal = { purged: null as boolean | null };
        const result = await mutateTasks({ set, debouncedSave }, {
            selectTasks: (state) => {
                const task = state._tasksById.get(id);
                if (task && (!task.deletedAt || task.purgedAt)) {
                    refusal.purged = Boolean(task.purgedAt);
                    return [];
                }
                return task ? [task] : [];
            },
            buildUpdates: (task, { now }) => ({
                deletedAt: task.deletedAt ?? now,
                purgedAt: now,
            }),
            buildSettings: (state, selectedTasks, { settings }) => {
                const selectedIds = new Set(selectedTasks.map((task) => task.id));
                const next = settingsWithPurgedParentAttachmentDeletes(settings,
                    state._allTasks, state._allProjects, selectedIds, new Set());
                return next === settings ? undefined : next;
            },
            missingMessage: 'Task not found',
        });
        if (refusal.purged === null) return result;
        logWarn('Purge refused for a task not in Trash', {
            scope: 'store',
            category: 'storage',
            context: { releaseCheck: 'v1.3.3/purge-refused-outside-trash', purged: refusal.purged },
        });
        return actionFail('Task is not in Trash');
    },

    restoreTasks: async (ids: string[]) => {
        const idSet = new Set(ids);
        return mutateTasks({ set, debouncedSave }, {
            selectTasks: (state) => state._allTasks.filter((task) => idSet.has(task.id) && task.deletedAt && !task.purgedAt),
            buildUpdates: (task, { state }) => ({
                deletedAt: undefined,
                ...sanitizeRestoredTaskContainerReferences(task, state),
            }),
            missingMessage: 'Tasks not found',
        });
    },

    purgeTasks: async (ids: string[]) => {
        const idSet = new Set(ids);
        return mutateTasks({ set, debouncedSave }, {
            selectTasks: (state) => state._allTasks.filter((task) => idSet.has(task.id) && task.deletedAt && !task.purgedAt),
            buildUpdates: (_task, { now }) => ({
                purgedAt: now,
            }),
            buildSettings: (state, selectedTasks, { settings }) => {
                const selectedIds = new Set(selectedTasks.map((task) => task.id));
                const next = settingsWithPurgedParentAttachmentDeletes(settings,
                    state._allTasks, state._allProjects, selectedIds, new Set());
                return next === settings ? undefined : next;
            },
            missingMessage: 'Tasks not found',
        });
    },


    duplicateTask: async (id: string, asNextAction?: boolean, copyId?: string) => {
        const changeAt = Date.now();
        const now = new Date().toISOString();
        let missingTask = false;
        let refusedCopyId = false;
        let duplicatedTaskId: string | undefined;
        set((state) => {
            const sourceTask = state._tasksById.get(id);
            if (!sourceTask || sourceTask.deletedAt) {
                missingTask = true;
                return state;
            }
            const existing = copyId ? state._tasksById.get(copyId) : undefined;
            if (existing) {
                if (!matchesDuplicateSource(sourceTask, existing, asNextAction)) {
                    refusedCopyId = true;
                } else {
                    duplicatedTaskId = copyId;
                }
                return state;
            }
            const deviceState = ensureDeviceId(state.settings);

            const newTask = buildDuplicateTask({
                sourceTask, asNextAction, copyId, now, deviceId: deviceState.deviceId,
                projectOrder: sourceTask.projectId ? createProjectOrderReserver(state._allTasks)(sourceTask.projectId) : undefined,
                boardOrder: boardOrderForDuplicate(sourceTask.boardOrder,
                    state._allTasks.filter((task) => task.status === sourceTask.status && !task.deletedAt)),
            });
            duplicatedTaskId = newTask.id;
            const newAllTasks = [...state._allTasks, newTask];
            const settings = retainTaskTaxonomy(deviceState.settings, undefined, newTask);
            persist(set, debouncedSave, state, {
                tasks: newAllTasks,
                settings,
            });
            return {
                _allTasks: newAllTasks,
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt, changeAt),
                settings,
            };
        });
        return missingTask ? actionFail('Task not found') : refusedCopyId ? actionFail('Duplicate id does not match source') : actionOk({ id: duplicatedTaskId });
    },

    convertTaskToSection: async (id: string) => {
        const changeAt = Date.now();
        const now = new Date().toISOString();
        let errorMessage: string | undefined;
        let convertedSectionId: string | undefined;
        set((state) => {
            const sourceTask = state._tasksById.get(id);
            if (!sourceTask || sourceTask.deletedAt) {
                errorMessage = 'Task not found';
                return state;
            }
            const deviceState = ensureDeviceId(state.settings);
            const plan = planTaskToSection({ sourceTask, allTasks: state._allTasks, allProjects: state._allProjects,
                allSections: state._allSections, allAreas: state._allAreas, settings: state.settings,
                deviceId: deviceState.deviceId, now });
            if (!plan.ok) {
                errorMessage = plan.error;
                return state;
            }
            const nextAllSections = [...state._allSections, plan.section];
            const nextAllTasks = [
                ...replaceEntityInArray(state._allTasks, plan.deletedSource.id, plan.deletedSource),
                ...plan.tasks,
            ];
            convertedSectionId = plan.section.id;
            const settings = retainTaskTaxonomy(deviceState.settings, sourceTask, plan.deletedSource);
            persist(set, debouncedSave, state, {
                tasks: nextAllTasks,
                sections: nextAllSections,
                settings,
            });
            return {
                _allTasks: nextAllTasks,
                _allSections: nextAllSections,
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt, changeAt),
                settings,
            };
        });

        if (errorMessage) return actionFail(errorMessage);
        if (!convertedSectionId) return actionFail('Task not found');
        return actionOk({ id: convertedSectionId });
    },

    commitPreparedTaskToSection: async (input: PreparedTaskToSection) => {
        let result: PreparedTaskEditResult = { success: false, reason: 'conflict',
            error: 'Prepared Convert to section conflicts with current data' };
        set((state) => {
            const receipt = inspectPreparedAffectedRows(state, input);
            if (receipt === 'after') {
                result = { success: true, id: input.result.sectionId, outcome: 'replayed' };
                return state;
            }
            if (receipt !== 'before') return state;
            const source = state._tasksById.get(input.sourceBefore.id);
            const project = state._projectsById.get(input.project.id);
            if (!source || !samePreparedTask(source, input.sourceBefore) || source.deletedAt || source.purgedAt
                || isStatusListTaskReadOnly(source, state._allProjects)
                || !project || !samePreparedProject(project, input.project) || project.deletedAt
                || (state.settings.deviceId ?? null) !== input.deviceIdBefore
                || (input.deviceIdBefore === null ? !input.deviceIdToInitialize : input.deviceIdToInitialize !== null)
                || (state.settings.taskReminderDefault ?? null) !== input.taskReminderDefault
                || taskToSectionOrderMax(state._allSections, project.id) !== input.sectionOrderMax
                || (getNextProjectOrder(project.id, state._allTasks) ?? 0) - 1 !== input.taskOrderMax) return state;
            const { tasks, sections } = applyPreparedAffectedRows(state, input);
            const settings = retainTaskTaxonomy(input.deviceIdToInitialize
                ? { ...state.settings, deviceId: input.deviceIdToInitialize } : state.settings,
            input.sourceBefore, input.tasks[0].after);
            persist(set, debouncedSave, state, { tasks, sections,
                ...(settings !== state.settings ? { settings } : {}) });
            result = { success: true, id: input.result.sectionId, outcome: 'applied' };
            return { _allTasks: tasks, _allSections: sections, settings,
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt) };
        });
        return result;
    },

    promoteTaskToProject: async (id: string, options?: { title?: string; color?: string; areaId?: string }) => {
        const changeAt = Date.now();
        const now = new Date().toISOString();
        let missingTask = false;
        let errorMessage: string | undefined;
        let promotedProjectId: string | undefined;
        let reusedExistingProject = false;
        set((state) => {
            const sourceTask = state._tasksById.get(id);
            if (!sourceTask || sourceTask.deletedAt) {
                missingTask = true;
                return state;
            }

            const deviceState = ensureDeviceId(state.settings);
            const plan = planTaskPromotion({ sourceTask, title: options?.title, color: options?.color,
                areaId: options?.areaId, allTasks: state._allTasks, allProjects: state._allProjects,
                allSections: state._allSections, allAreas: state._allAreas,
                settings: state.settings, deviceId: deviceState.deviceId, now });
            if (!plan.ok) {
                errorMessage = plan.error;
                return { error: errorMessage };
            }
            promotedProjectId = plan.targetProject.id;
            reusedExistingProject = !plan.createdProject;
            const nextAllProjects = plan.createdProject ? [...state._allProjects, plan.createdProject] : state._allProjects;
            const nextAllTasks = replaceEntityInArray(state._allTasks, id, plan.taskAfter);
            const settings = retainTaxonomyEffects(deviceState.settings, [{ before: sourceTask, after: plan.taskAfter }], plan.createdProject ? [{ after: plan.createdProject }] : []);
            persist(set, debouncedSave, state, {
                tasks: nextAllTasks,
                projects: nextAllProjects,
                settings,
            });
            return {
                _allTasks: nextAllTasks,
                _allProjects: nextAllProjects,
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt, changeAt),
                settings,
            };
        });
        if (missingTask) return actionFail('Task not found');
        if (errorMessage) return actionFail(errorMessage);
        return actionOk({ id: promotedProjectId, reused: reusedExistingProject });
    },

    commitPreparedTaskPromotion: async (input: PreparedTaskPromotion & { request: { requestId: string;
        taskId: string; taskRevision: string; title: string }; result: { id: string; reused: boolean } }) => {
        let result: PreparedTaskEditResult = { success: false, reason: 'conflict',
            error: 'Prepared task promotion conflicts with current data' };
        set((state) => {
            const receipt = inspectPreparedAffectedRows(state, input);
            if (receipt === 'after') {
                result = { success: true, id: input.result.id, reused: input.result.reused, outcome: 'replayed' };
                return state;
            }
            if (receipt !== 'before') return state;
            const source = state._tasksById.get(input.sourceBefore.id);
            if (!source || !samePreparedTask(source, input.sourceBefore)
                || source.deletedAt || source.purgedAt
                || isStatusListTaskReadOnly(source, state._allProjects)
                || (state.settings.deviceId ?? null) !== input.deviceIdBefore
                || (input.deviceIdBefore === null ? !input.deviceIdToInitialize : input.deviceIdToInitialize !== null)) return state;
            const sourceProject = source.projectId ? state._projectsById.get(source.projectId) : undefined;
            if (input.sourceProject
                ? !sourceProject || sourceProject.areaId !== input.sourceProject.areaId
                : Boolean(sourceProject)) return state;
            if (input.selectedArea) {
                const current = state._areasById.get(input.selectedArea.id);
                if (!current || !taskEditValuesEqual(current, input.selectedArea) || current.deletedAt) return state;
            } else {

                const inheritedAreaId = input.sourceBefore.areaId ?? input.sourceProject?.areaId;
                const current = inheritedAreaId ? state._areasById.get(inheritedAreaId) : undefined;
                if (current && !current.deletedAt) return state;
            }
            const destination = input.selectedProject;
            const expectedMatch = findSelectableProjectByTitleAndArea(state._allProjects,
                input.request.title, input.selectedArea?.id);
            if (destination) {
                const current = state._projectsById.get(destination.id);
                if (!current || !samePreparedProject(current, destination)
                    || !isSelectableProjectForTaskAssignment(current) || expectedMatch?.id !== destination.id) return state;
            } else if (expectedMatch) return state;
            if (input.projectOrderMax !== null
                && projectAreaOrderMax(state._allProjects, input.selectedArea?.id ?? null) !== input.projectOrderMax) return state;
            if (input.taskOrderMax !== null
                && ((getNextProjectOrder(input.result.id, state._allTasks) ?? 0) - 1) !== input.taskOrderMax) return state;
            if (input.projects.length && (state.settings.gtd?.defaultProjectFlowMode ?? null) !== input.defaultProjectFlowMode) return state;
            const { tasks, projects } = applyPreparedAffectedRows(state, input);
            const settings = retainTaxonomyEffects(input.deviceIdToInitialize
                ? { ...state.settings, deviceId: input.deviceIdToInitialize } : state.settings, input.tasks, input.projects);
            persist(set, debouncedSave, state, { tasks, projects,
                ...(settings !== state.settings ? { settings } : {}) });
            result = { success: true, id: input.result.id, reused: input.result.reused, outcome: 'applied' };
            return { _allTasks: tasks, _allProjects: projects, settings,
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt) };
        });
        return result;
    },

    resetTaskChecklist: async (id: string) => {
        return mutateTasks({ set, debouncedSave }, {
            selectTasks: (state) => {
                const task = state._tasksById.get(id);
                return task && !task.deletedAt && task.checklist && task.checklist.length > 0 ? [task] : [];
            },
            buildUpdates: buildResetTaskChecklistUpdates,
            missingMessage: 'Task not found',
        });
    },

    moveTaskToChecklist: async (sourceId: string, targetId: string) => {
        const itemId = checklistItemIdForMovedTask(sourceId);
        let alreadyMoved = false;

        const result = await mutateTasks({ set, debouncedSave }, {
            selectTasks: (state) => {
                const source = state._tasksById.get(sourceId);
                const target = state._tasksById.get(targetId);
                if (!source || !target || !isChecklistMoveTarget(target, sourceId)) return [];
                const hasItem = Boolean(target.checklist?.some((item) => item.id === itemId));
                if (hasItem && source.deletedAt) {
                    alreadyMoved = true;
                    return [];
                }
                if (!canMoveTaskToChecklist(source, resolveQuickCaptureDefaultAreaId(state.settings, state.areas))) return [];
                return hasItem ? [source] : [target, source];
            },
            buildUpdates: (task, { now, state }) => task.id === sourceId
                ? { deletedAt: now }
                : { checklist: [...(task.checklist ?? []),
                    { id: itemId, title: state._tasksById.get(sourceId)!.title.trim(), isCompleted: false }] },
            missingMessage: 'Task not found',
        });
        return alreadyMoved || result.success ? actionOk({ id: targetId }) : result;
    },

    undoMoveTaskToChecklist: async (sourceId: string, targetId: string) => {
        const itemId = checklistItemIdForMovedTask(sourceId);
        return mutateTasks({ set, debouncedSave }, {
            selectTasks: (state) => {
                const source = state._tasksById.get(sourceId);
                const target = state._tasksById.get(targetId);
                return [
                    ...(target && target.id !== sourceId && target.checklist?.some((item) => item.id === itemId) ? [target] : []),
                    ...(source?.deletedAt && !source.purgedAt ? [source] : []),
                ];
            },
            buildUpdates: (task, { state }) => {
                if (task.id === sourceId) return { deletedAt: undefined, ...sanitizeRestoredTaskContainerReferences(task, state) };
                const checklist = (task.checklist ?? []).filter((item) => item.id !== itemId);
                return { checklist: checklist.length > 0 ? checklist : undefined };
            },
            missingMessage: 'Task not found',
        });
    },

    moveTask: async (id: string, newStatus: TaskStatus) => {

        return get().updateTask(id, { status: newStatus });
    },

    batchUpdateTasks: async (updatesList: Array<{ id: string; updates: Partial<Task> }>) => {
        if (updatesList.length === 0) return actionOk();
        const prepared = prepareTaskBatchUpdatesForStore({ updatesList, state: get() });
        if (!prepared.ok) {
            set({ error: prepared.error });
            return actionFail(prepared.error);
        }
        if (prepared.optimisticRetryProjectIds.length > 0) {
            try {
                await get().persistSnapshot();
                await flushPendingSave();
            } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                const message = `Failed to save tasks and project reactivation: ${detail}`;
                set({ error: message });
                return actionFail(message);
            }
            return actionOk();
        }
        const changeAt = Date.now();
        const now = new Date().toISOString();
        let reactivatedProjectCount = 0;
        let completedRecurrenceRows: Array<{ before: Task; after: Task }> = [];
        let createdRecurringTasks: Task[] = [];

        set((state) => {
            const deviceState = ensureDeviceId(state.settings);
            const taxonomyPairs: Array<{ before: Task; after: Task }> = [];
            const projectReactivation = planTaskBatchUpdateEffects({
                preparedUpdatesById: prepared.preparedUpdatesById,
                allTasks: state._allTasks,
                allProjects: state._allProjects,
                allSections: state._allSections,
                now,
                deviceId: deviceState.deviceId,
                onTaskUpdated: (before, after) => { taxonomyPairs.push({ before, after }); },
            });
            const settings = retainTaxonomyEffects(deviceState.settings, taxonomyPairs);
            reactivatedProjectCount = projectReactivation.reactivatedProjectIds.length;
            if (projectReactivation.createdTasks.length > 0) {
                createdRecurringTasks = projectReactivation.createdTasks;
                completedRecurrenceRows = state._allTasks.flatMap((task, index) =>
                    prepared.preparedUpdatesById.has(task.id)
                        ? [{ before: task, after: projectReactivation.tasks[index] }] : []);
            }

            persist(set, debouncedSave, state, {
                tasks: projectReactivation.tasks,
                projects: projectReactivation.projects,
                sections: projectReactivation.sections,
                settings,
            });

            return {
                _allTasks: projectReactivation.tasks,
                _allProjects: projectReactivation.projects,
                _allSections: projectReactivation.sections,
                lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt, changeAt),
                settings,
            };
        });

        logStartOnlyRecurringCompletions(completedRecurrenceRows, createdRecurringTasks);
        if (reactivatedProjectCount > 0) {
            try {
                await flushPendingSave();
            } catch (error) {
                const detail = error instanceof Error ? error.message : String(error);
                const message = `Failed to save tasks and project reactivation: ${detail}`;
                set({ error: message });
                return actionFail(message);
            }
            logTaskProjectReactivationSaved(reactivatedProjectCount);
        }
        return actionOk();
    },

    batchMoveTasks: async (ids: string[], newStatus: TaskStatus) => {
        return get().batchUpdateTasks(ids.map((id) => ({ id, updates: { status: newStatus } })));
    },

    batchDeleteTasks: async (ids: string[]) => {
        if (ids.length === 0) return actionOk();
        const state = get();
        const existingTaskIds = new Set(
            state._allTasks
                .filter((task) => !task.deletedAt)
                .map((task) => task.id)
        );
        const missingIds = Array.from(new Set(ids.filter((id) => !existingTaskIds.has(id))));
        if (missingIds.length > 0) {
            const message = `Tasks not found: ${missingIds.join(', ')}`;
            set({ error: message });
            return actionFail(message);
        }
        const idSet = new Set(ids);
        return mutateTasks({ set, debouncedSave }, {
            selectTasks: (state) => state._allTasks.filter((task) => idSet.has(task.id)),
            buildUpdates: (_task, { now }) => ({ deletedAt: now }),
        });
    },

    reorderFocusedTasks: async (orderedIds: string[]) => {
        if (orderedIds.length === 0) return actionOk();
        const now = new Date();
        const current = sortTasksByFocusOrder(get().tasks.filter((task) => isTaskCountedAsFocused(task, now)));
        return saveFocusOrder({ set, debouncedSave }, current.map((task) => task.id), orderedIds);
    },

    reorderThingsToday: async (orderedIds: string[]) => {
        if (orderedIds.length === 0) return actionOk();
        const { _allTasks: tasks, _allProjects: projects } = get();
        const current = buildThingsListContent({ list: 'today', now: new Date(), tasks, projects }).groups
            .flatMap((group) => group.tasks.filter(task => !isProjectedRecurringTask(task)).map(task => task.id));
        return saveFocusOrder({ set, debouncedSave }, current, orderedIds);
    },

    getFocusStarAction: (task: Task, options?: { allowUnclarified?: boolean; promoteInbox?: boolean }): FocusStarAction => {
        const state = get();
        const derived = state.getDerivedState();
        const resolve = options?.promoteInbox ? resolveRowFocusStarAction : resolveFocusStarAction;
        return resolve(task, {
            tasks: collectFocusEligibilityTasks(derived.activeTasksByStatus),
            projects: derived.projectMap,
            sections: state.sections,
            focusedCount: derived.focusedCount,
            focusTaskLimit: normalizeFocusTaskLimit(state.settings.gtd?.focusTaskLimit),
            sequentialProjectIds: derived.sequentialProjectIds,
            sectionScopedProjectIds: derived.sequentialWithinSectionProjectIds,
            sequentialSectionKeys: derived.sequentialSectionKeys,
            allowUnclarified: options?.allowUnclarified,
        });
    },

    queryTasks: async (options: TaskQueryOptions) => {
        const storage = getStorage();
        if (storage.queryTasks) {
            return storage.queryTasks(options);
        }
        const includeArchived = options.includeArchived === true;
        const includeDeleted = options.includeDeleted === true;
        if (!includeArchived && !includeDeleted) {
            const statusFilter = options.status;
            const state = get();
            const derived = state.getDerivedState();
            const indexedTasks = options.projectId
                ? derived.tasksByProjectId.get(options.projectId) ?? []
                : statusFilter && statusFilter !== 'all'
                    ? derived.activeTasksByStatus.get(statusFilter) ?? []
                    : state.tasks;

            return indexedTasks.filter((task) => taskMatchesQuery(task, options));
        }
        return get()._allTasks.filter((task) => taskMatchesQuery(task, options));
    },
});
}
