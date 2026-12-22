import { traceSection } from './perf-trace';
import { logInfo, logWarn } from './logger';
import { baseTextCollator, summarizeTaskLifecycleCounts } from './task-utils';
import { markCoreStartupPhase, measureCoreStartupPhase } from './startup-profiler';
import { normalizeTaskForLoad } from './task-status';
import { normalizeProjectLifecycleFields } from './project-status';
import type { StorageAdapter } from './storage';
import type { AppData, SavedFilter, Task, TaskEditorFieldId, TaskEditorSectionId } from './types';
import type { DerivedCache, DerivedState, TaskStore } from './store-types';

import {
    computeProjectDerivedState,
    computeTaskDerivedState,
    ensureDeviceId,
    getNextDataChangeAt,
    hasSameEntityIdentity,
    persist,
    reconcileEntityCollection,
    reuseArrayIfShallowEqual,
    reuseSettingsIfEquivalent,
    selectFocusedCount,
    selectVisibleAreas,
    selectVisiblePeople,
    selectVisibleProjects,
    selectVisibleSections,
    selectVisibleTasks,
    stripSensitiveSettings,
    withTimeout,
} from './store-helpers';
import { advanceLatestSyncTimestamp, SYNC_STATUS_BOOKKEEPING_SETTINGS_KEYS } from './sync-helpers';
import { getGtdSyncSnapshot } from './settings-options';
import { DEFAULT_TOMBSTONE_RETENTION_DAYS, purgeExpiredTombstones } from './sync-tombstones';
import { buildLoadContext, runAutoArchive, runLoadMigrations } from './store-load-migrations';
import { beginNotifyProfile, endNotifyProfile, profilerNow, recordDerivedStateRebuild, type NotifyProfile } from './store-notify-profiler';

import type { PomodoroDurations } from './pomodoro';

import { backfillArchiveClocks, getArchiveRetentionPreview, isArchiveRetentionDays } from './archive-retention';
import { getSavedTaxonomyTokens, normalizeTaxonomyToken } from './taxonomy-catalog';

const STORAGE_TIMEOUT_MS = 15_000;
let storageTimeoutMs = STORAGE_TIMEOUT_MS;

export const setStorageTimeoutMs = (ms?: number): void => {
    storageTimeoutMs = typeof ms === 'number' && Number.isFinite(ms) && ms > 0 ? ms : STORAGE_TIMEOUT_MS;
};

const SLOW_FETCH_LOG_THRESHOLD_MS = 1_000;
const getFetchDataErrorMessage = (error: unknown): string => {
    const detail = error instanceof Error ? error.message : String(error ?? '');
    const trimmed = detail.trim();
    if (!trimmed) return 'Failed to fetch data';
    if (/timed out/i.test(trimmed)) return 'Storage request timed out. Try again.';
    return `Failed to fetch data: ${trimmed}`;
};
const NON_MUTATING_SETTINGS_KEYS = new Set<keyof AppData['settings']>(SYNC_STATUS_BOOKKEEPING_SETTINGS_KEYS);

let derivedCache: DerivedCache | null = null;

const sameStringSet = (left: ReadonlySet<string>, right: ReadonlySet<string>): boolean => (
    left.size === right.size && [...left].every((value) => right.has(value))
);

const reuseEqualSequencingSets = <T extends Pick<DerivedState,
    'sequentialProjectIds' | 'sequentialWithinSectionProjectIds' | 'sequentialSectionKeys'>>(
    previous: DerivedState | undefined,
    next: T,
): T => {
    if (!previous) return next;
    const keep = <K extends keyof Pick<DerivedState, 'sequentialProjectIds' | 'sequentialWithinSectionProjectIds' | 'sequentialSectionKeys'>>(key: K) => (
        previous[key] && sameStringSet(previous[key], next[key]) ? previous[key] : next[key]
    );
    return {
        ...next,
        sequentialProjectIds: keep('sequentialProjectIds'),
        sequentialWithinSectionProjectIds: keep('sequentialWithinSectionProjectIds'),
        sequentialSectionKeys: keep('sequentialSectionKeys'),
    };
};

export const clearDerivedCache = () => {
    derivedCache = null;
};

let documentReplacementPending = false;

export const markNextLoadAsDocumentReplacement = (): void => {
    documentReplacementPending = true;
};

const consumeDocumentReplacementMark = (): boolean => {
    const pending = documentReplacementPending;
    documentReplacementPending = false;
    return pending;
};

const settingsValueChanged = (left: unknown, right: unknown): boolean => JSON.stringify(left ?? null) !== JSON.stringify(right ?? null);

export const timestampAtLeastAfter = (floor: string, ...knownValues: Array<string | undefined>): string => {
    const floorMs = Date.parse(floor);
    const beforeFloor = Number.isFinite(floorMs) ? new Date(floorMs - 1).toISOString() : undefined;
    return advanceLatestSyncTimestamp(beforeFloor, ...knownValues) ?? floor;
};

const owns = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);

export type GtdWorkflowDirectType = 'defaultScheduleTime' | 'focusTaskLimit' | 'focusIncludeStartDates'
    | 'defaultProjectFlowMode' | 'autoArchiveDays';
export type GtdWorkflowReviewType = 'dailyReviewFocusStep' | 'weeklyReviewContextStep';
export type GtdWorkflowInboxType = 'inboxTwoMinute' | 'inboxProjectFirst' | 'inboxContextStep' | 'inboxSchedule';
export type GtdWorkflowCaptureParseType = 'quickAddAutoClean' | 'naturalLanguageDates';
export type GtdWorkflowPomodoroBooleanType = 'pomodoro' | 'pomodoroLinkTask' | 'pomodoroAutoStartBreaks'
    | 'pomodoroAutoStartFocus' | 'pomodoroCompletionAlert';
export type GtdWorkflowPomodoroType = GtdWorkflowPomodoroBooleanType | 'pomodoroDurations';
export type GtdWorkflowPomodoroGate = { featuresPresent: boolean; enabled: { present: boolean; value: boolean | null } };
export type GtdWorkflowPomodoroWitness = GtdWorkflowReviewWitness & { gate: GtdWorkflowPomodoroGate };
export type GtdWorkflowPomodoroDurationsWitness = { parentPresent: boolean; present: boolean;
    value: Partial<PomodoroDurations> | null; gate: GtdWorkflowPomodoroGate; stampPresent: boolean; stamp: string | null };

export type GtdWorkflowTaskEditorSection = 'scheduling' | 'organization' | 'details';
export type GtdWorkflowType = GtdWorkflowDirectType | GtdWorkflowReviewType | GtdWorkflowInboxType
    | GtdWorkflowCaptureParseType | 'saveAudioAttachments' | GtdWorkflowPomodoroType | 'defaultArea' | 'taskEditorSectionOpen' | 'taskEditorPreset'
    | 'taskEditorFieldVisible' | 'taskEditorFieldSection' | 'taskEditorOrder' | 'taskEditorReset';
export type GtdWorkflowDirectWitness = { present: boolean; value: string | number | boolean | null;
    stampPresent: boolean; stamp: string | null };
export type GtdWorkflowCaptureParseWitness = { present: boolean; value: boolean | null;
    stampPresent: boolean; stamp: string | null };
export type GtdWorkflowReviewWitness = { parentPresent: boolean; present: boolean; value: boolean | null;
    stampPresent: boolean; stamp: string | null };
export type GtdWorkflowInboxWitness = GtdWorkflowReviewWitness;
export type GtdWorkflowAreaWitness = { modePresent: boolean; mode: string | null;
    idPresent: boolean; id: string | null; stampPresent: boolean; stamp: string | null };
export type GtdWorkflowTaskEditorSelected = { taskEditorPresent: boolean; sectionOpenPresent: boolean;
    present: boolean; value: boolean | null };
export type GtdWorkflowTaskEditorWitness = GtdWorkflowTaskEditorSelected & { stampPresent: boolean; stamp: string | null };
export type GtdWorkflowPresetRaw<T> = { present: boolean; value: T | null };
export type GtdWorkflowPresetSelected = {
    taskEditorPresent: boolean;
    order: GtdWorkflowPresetRaw<TaskEditorFieldId[]>;
    hidden: GtdWorkflowPresetRaw<TaskEditorFieldId[]>;
    sections: GtdWorkflowPresetRaw<Partial<Record<TaskEditorFieldId, TaskEditorSectionId>>>;
    sectionOpen: GtdWorkflowPresetRaw<Partial<Record<TaskEditorSectionId, boolean>>>;
    featuresPresent: boolean;
    priorities: GtdWorkflowPresetRaw<boolean>;
    timeEstimates: GtdWorkflowPresetRaw<boolean>;
};
export type GtdWorkflowPresetWitness = GtdWorkflowPresetSelected & { stampPresent: boolean; stamp: string | null };
export type GtdWorkflowTargetArea = { id: string; createdAt: string; updatedAt: string;
    revPresent: boolean; rev: number | null; revByPresent: boolean; revBy: string | null };
export type GtdWorkflowWitness = GtdWorkflowDirectWitness | GtdWorkflowCaptureParseWitness
    | GtdWorkflowReviewWitness | GtdWorkflowInboxWitness | GtdWorkflowAreaWitness
    | GtdWorkflowTaskEditorWitness | GtdWorkflowPresetWitness
    | GtdWorkflowPomodoroWitness | GtdWorkflowPomodoroDurationsWitness;

export type GtdArchiveEffect = { before: Task; after: Task };

export const prepareLocalSavedFilterUpdates = (
    previous: readonly SavedFilter[] | undefined,
    next: SavedFilter[],
    nowIso: string,
): SavedFilter[] => {
    const previousById = new Map((previous ?? []).map((filter) => [filter.id, filter]));
    return next.map((filter) => {
        const before = previousById.get(filter.id);
        if (!before || !settingsValueChanged(before, filter)) return filter;
        const requestedMs = Math.max(
            ...[nowIso, filter.updatedAt, filter.deletedAt]
                .map((value) => Date.parse(value ?? ''))
                .filter(Number.isFinite),
        );
        const requestedAt = Number.isFinite(requestedMs) ? new Date(requestedMs).toISOString() : nowIso;
        const operationAt = timestampAtLeastAfter(requestedAt, before.updatedAt, before.deletedAt);
        return {
            ...filter,
            updatedAt: operationAt,
            ...(filter.deletedAt ? { deletedAt: operationAt } : {}),
        };
    });
};

const mergeSettingsUpdates = (
    settings: AppData['settings'],
    updates: Partial<AppData['settings']>
): AppData['settings'] => {
    const nextSettings = { ...settings, ...updates };
    if (Object.prototype.hasOwnProperty.call(updates, 'appearance')) {
        const appearanceUpdate = updates.appearance;
        nextSettings.appearance = appearanceUpdate && typeof appearanceUpdate === 'object'
            ? { ...(settings.appearance ?? {}), ...appearanceUpdate }
            : appearanceUpdate;
    }
    if (Object.prototype.hasOwnProperty.call(updates, 'network')) {
        const networkUpdate = updates.network;
        nextSettings.network = networkUpdate && typeof networkUpdate === 'object'
            ? { ...(settings.network ?? {}), ...networkUpdate }
            : networkUpdate;
    }
    return nextSettings;
};

const shouldTrackSettingsChange = (
    previous: AppData['settings'],
    next: AppData['settings'],
    updates: Partial<AppData['settings']>
): boolean => {
    const trackedKeys = Object.keys(updates)
        .filter((key) => !NON_MUTATING_SETTINGS_KEYS.has(key as keyof AppData['settings'])) as Array<keyof AppData['settings']>;
    if (trackedKeys.length === 0) return false;
    return trackedKeys.some((key) => settingsValueChanged(previous[key], next[key]));
};

type SettingsActionContext = {
    set: (partial: Partial<TaskStore> | ((state: TaskStore) => Partial<TaskStore> | TaskStore)) => void;
    get: () => TaskStore;
    debouncedSave: (data: AppData, onError?: (msg: string) => void) => void;
    flushPendingSave: () => Promise<void>;
    hasPendingSaveWork: () => boolean;
    getSaveGeneration: () => number;
    getStorage: () => StorageAdapter;
};

type SettingsActions = Pick<TaskStore, 'fetchData' | 'updateSettings' | 'persistSnapshot' | 'getDerivedState' | 'getFocusedCount' | 'setHighlightTask'>;

let lastLoadWasRecovery = false;
export const lastStoreLoadWasRecovery = (): boolean => lastLoadWasRecovery;

export const createSettingsActions = ({
    set,
    get,
    debouncedSave,
    flushPendingSave,
    hasPendingSaveWork,
    getSaveGeneration,
    getStorage,
}: SettingsActionContext): SettingsActions => {
    lastLoadWasRecovery = false;
    return {

    fetchData: async (options) => {
        markCoreStartupPhase('core.fetch_data.start');

        const isDocumentReplacement = consumeDocumentReplacementMark();
        const fetchInvokedAt = Date.now();
        const isResultStillRelevant = options?.isResultStillRelevant ?? (() => true);
        const finishIrrelevantFetch = () => {
            markCoreStartupPhase('core.fetch_data.skipped_irrelevant');
            if (!options?.silent) {
                set((state) => state.isLoading ? { isLoading: false } : state);
            }
        };
        let flushMs = 0;
        let storageReadMs = 0;
        let setStateMs = 0;
        if (hasPendingSaveWork()) {
            const flushStartedAt = Date.now();
            await measureCoreStartupPhase('core.fetch_data.flush_pending_save', async () => {
                await flushPendingSave();
            });
            flushMs = Date.now() - flushStartedAt;
        } else {
            markCoreStartupPhase('core.fetch_data.flush_pending_save.skipped', { reason: 'no_pending_work' });
        }
        const saveGenerationAtFetchStart = getSaveGeneration();
        if (!isResultStillRelevant()) {
            finishIrrelevantFetch();
            return;
        }
        if (options?.silent) {
            set((state) => state.error === null ? state : { error: null });
        } else {
            set((state) => state.isLoading && state.error === null
                ? state
                : { isLoading: true, error: null });
        }
        if (get().editLockCount > 0) {
            if (!options?.silent) {
                set({ isLoading: false });
            }
            logWarn('Skipped fetch while edits are in progress', {
                scope: 'store',
                category: 'storage',
                context: { editLockCount: get().editLockCount },
            });
            return;
        }
        const fetchStartedAt = get().lastDataChangeAt;
        try {

            const storageReadStartedAt = Date.now();
            const sourceStorage = options?.preloadedData ? undefined : getStorage();
            const data = options?.preloadedData
                ?? await measureCoreStartupPhase('core.fetch_data.storage_get_data', async () =>
                    withTimeout(sourceStorage!.getData(), storageTimeoutMs, 'Storage request timed out')
                );
            if (!isResultStillRelevant()) {
                finishIrrelevantFetch();
                return;
            }
            storageReadMs = options?.preloadedData ? 0 : Date.now() - storageReadStartedAt;
            const postProcessStartedAt = Date.now();
            markCoreStartupPhase('core.fetch_data.post_process:start');
            const nowIso = new Date().toISOString();
            const nowMs = Date.now();
            const rawTasks = Array.isArray(data.tasks) ? data.tasks : [];
            const rawProjects = Array.isArray(data.projects) ? data.projects : [];
            const rawSettings = data.settings && typeof data.settings === 'object' ? data.settings : {};
            const rawSections = Array.isArray((data as AppData).sections) ? (data as AppData).sections : [];
            const rawAreas = Array.isArray((data as AppData).areas) ? (data as AppData).areas : [];
            const rawPeople = Array.isArray((data as AppData).people) ? (data as AppData).people ?? [] : [];
            const settings = stripSensitiveSettings(rawSettings as AppData['settings']);
            const isFreshInstall =
                rawTasks.length === 0 &&
                rawProjects.length === 0 &&
                rawSections.length === 0 &&
                rawAreas.length === 0 &&
                rawPeople.length === 0 &&
                Object.keys(settings).length === 0;

            const recoveryLoad = options?.recoveryLoad === true;
            const normalizedTasks = recoveryLoad ? rawTasks : traceSection('store:normalize', () => rawTasks.map((task) => normalizeTaskForLoad(task, nowIso)));
            const normalizedProjects = recoveryLoad ? rawProjects : rawProjects.map(normalizeProjectLifecycleFields);

            const loadContext = buildLoadContext(settings, isFreshInstall, nowIso, nowMs);
            const initialData: AppData = {
                tasks: normalizedTasks,
                projects: normalizedProjects,
                sections: rawSections,
                areas: rawAreas,
                people: rawPeople,
                settings,
            };
            const { data: migratedData, applied } = recoveryLoad
                ? { data: initialData, applied: [] }
                : runLoadMigrations(initialData, loadContext);
            const allTasks = migratedData.tasks;
            const allProjects = migratedData.projects;
            const allSections = migratedData.sections;
            const allAreas = migratedData.areas;
            const allPeople = migratedData.people ?? [];
            const nextSettings = migratedData.settings;

            const postProcessMs = Date.now() - postProcessStartedAt;
            markCoreStartupPhase('core.fetch_data.post_process:end', { durationMs: postProcessMs });
            let skippedDueToConcurrentLocalChange = false;
            let setProducerMs = 0;
            let tasksReplaced = 0;
            let projectsReplaced = 0;
            let attachmentOnlyTasksReplaced = 0;
            let normalizedFocusTasksReplaced = 0;
            let migrationsPersisted = false;
            let settingsReused = false;
            let visibleTasksReused = false;
            let stateUpdateSkipped = false;
            let resultAccepted = false;
            let dataChangeAdvance: { previousChangeAt: number; nextChangeAt: number } | null = null;
            const setStateStartedAt = Date.now();
            const notifyProfilingEnabled = nextSettings?.diagnostics?.loggingEnabled === true;
            let notifyProfile: NotifyProfile | null = null;
            if (notifyProfilingEnabled) beginNotifyProfile();
            try {
                await measureCoreStartupPhase('core.fetch_data.zustand_set_state', async () => {
                    set((state) => {
                        const producerStartedAt = Date.now();
                        if (!isResultStillRelevant()) {
                            stateUpdateSkipped = true;
                            setProducerMs = Date.now() - producerStartedAt;
                            return state;
                        }
                        resultAccepted = true;
                        if (state.lastDataChangeAt > fetchStartedAt) {
                            skippedDueToConcurrentLocalChange = true;
                            setProducerMs = Date.now() - producerStartedAt;
                            return options?.silent || !state.isLoading ? state : { isLoading: false };
                        }

                        const canReuseTaskAndProjectRows = !recoveryLoad && recoveryLoad === lastLoadWasRecovery;
                        let previousTasksById: TaskStore['_tasksById'] = canReuseTaskAndProjectRows ? state._tasksById : new Map();
                        if (canReuseTaskAndProjectRows && !recoveryLoad) {
                            for (const task of allTasks) {
                                const existing = previousTasksById.get(task.id);
                                if (existing
                                    && (existing.isFocusedToday !== task.isFocusedToday || existing.focusOrder !== task.focusOrder)
                                    && hasSameEntityIdentity(existing, task)) {

                                    if (previousTasksById === state._tasksById) previousTasksById = new Map(previousTasksById);
                                    previousTasksById.delete(task.id);
                                    normalizedFocusTasksReplaced += 1;
                                }
                            }
                        }
                        const nextTasks = reconcileEntityCollection(state._allTasks, previousTasksById, allTasks);
                        const nextProjects = reconcileEntityCollection(state._allProjects, canReuseTaskAndProjectRows ? state._projectsById : new Map(), allProjects);
                        const nextSections = reconcileEntityCollection(state._allSections, state._sectionsById, allSections);
                        const nextAreas = reconcileEntityCollection(state._allAreas, state._areasById, allAreas);
                        const nextPeople = reconcileEntityCollection(state._allPeople, state._peopleById, allPeople);
                        const visibleTasks = reuseArrayIfShallowEqual(state.tasks, selectVisibleTasks(nextTasks.items));
                        const visibleProjects = reuseArrayIfShallowEqual(state.projects, selectVisibleProjects(nextProjects.items));
                        const visibleSections = reuseArrayIfShallowEqual(state.sections, selectVisibleSections(nextSections.items));
                        const visibleAreas = reuseArrayIfShallowEqual(state.areas, selectVisibleAreas(nextAreas.items));
                        const visiblePeople = reuseArrayIfShallowEqual(state.people, selectVisiblePeople(nextPeople.items));
                        const settingsForState = reuseSettingsIfEquivalent(state.settings, nextSettings);
                        tasksReplaced = nextTasks.replacedCount;
                        projectsReplaced = nextProjects.replacedCount;
                        attachmentOnlyTasksReplaced = nextTasks.attachmentOnlyReplacedCount;
                        settingsReused = settingsForState === state.settings;
                        visibleTasksReused = visibleTasks === state.tasks;
                        const nextLastDataChangeAt = applied.length > 0
                            ? getNextDataChangeAt(state.lastDataChangeAt)
                            : state.lastDataChangeAt;
                        dataChangeAdvance = nextLastDataChangeAt === state.lastDataChangeAt
                            ? null
                            : { previousChangeAt: state.lastDataChangeAt, nextChangeAt: nextLastDataChangeAt };
                        if (
                            visibleTasks === state.tasks
                            && visibleProjects === state.projects
                            && visibleSections === state.sections
                            && visibleAreas === state.areas
                            && visiblePeople === state.people
                            && settingsForState === state.settings
                            && nextTasks.items === state._allTasks
                            && nextProjects.items === state._allProjects
                            && nextSections.items === state._allSections
                            && nextAreas.items === state._allAreas
                            && nextPeople.items === state._allPeople
                            && nextTasks.byId === state._tasksById
                            && nextProjects.byId === state._projectsById
                            && nextSections.byId === state._sectionsById
                            && nextAreas.byId === state._areasById
                            && nextPeople.byId === state._peopleById
                            && state.isLoading === false
                            && nextLastDataChangeAt === state.lastDataChangeAt
                        ) {
                            stateUpdateSkipped = true;
                            setProducerMs = Date.now() - producerStartedAt;
                            return state;
                        }
                        if (applied.length > 0) {
                            migrationsPersisted = true;

                            const migrationGuardBaseline = isDocumentReplacement
                                ? initialData
                                : {
                                    tasks: state._allTasks,
                                    projects: state._allProjects,
                                    sections: state._allSections,
                                    areas: state._allAreas,
                                    people: state._allPeople,
                                };
                            const retainedGuardBaseline = purgeExpiredTombstones(
                                {
                                    tasks: migrationGuardBaseline.tasks,
                                    projects: migrationGuardBaseline.projects,
                                    sections: migrationGuardBaseline.sections,
                                    areas: migrationGuardBaseline.areas,
                                    people: migrationGuardBaseline.people ?? [],
                                    settings: {},
                                },
                                nowIso,
                                DEFAULT_TOMBSTONE_RETENTION_DAYS
                            ).data;
                            persist(set, debouncedSave, {
                                _allTasks: retainedGuardBaseline.tasks,
                                _allProjects: retainedGuardBaseline.projects,
                                _allSections: retainedGuardBaseline.sections,
                                _allAreas: retainedGuardBaseline.areas,
                                _allPeople: retainedGuardBaseline.people ?? [],
                                settings: state.settings,
                            }, {
                                tasks: nextTasks.items,
                                projects: nextProjects.items,
                                sections: nextSections.items,
                                areas: nextAreas.items,
                                people: nextPeople.items,
                                settings: nextSettings,
                            });
                            markCoreStartupPhase('core.fetch_data.debounced_save_enqueued');
                        }
                        setProducerMs = Date.now() - producerStartedAt;
                        return {
                            settings: settingsForState,
                            _allTasks: nextTasks.items,
                            _allProjects: nextProjects.items,
                            _allSections: nextSections.items,
                            _allAreas: nextAreas.items,
                            _allPeople: nextPeople.items,
                            isLoading: false,
                            lastDataChangeAt: nextLastDataChangeAt,
                        };
                    });
                    if (dataChangeAdvance) {
                        options?.onDataChangeAdvanced?.(dataChangeAdvance.previousChangeAt, dataChangeAdvance.nextChangeAt);
                    }
                });
            } finally {
                if (notifyProfilingEnabled) notifyProfile = endNotifyProfile();
            }
            setStateMs = Date.now() - setStateStartedAt;
            if (!resultAccepted) {
                finishIrrelevantFetch();
                return;
            }
            const totalFetchMs = Date.now() - fetchInvokedAt;

            if (options?.silent && migrationsPersisted) {
                logInfo('Sync refresh applied load migrations', {
                    scope: 'store',
                    category: 'storage',
                    context: {
                        releaseCheck: 'v1.3.9/sync-refresh-migrations',
                        migrations: applied.join(','),
                        count: applied.length,
                    },
                });
            }

            if (attachmentOnlyTasksReplaced > 0) {
                logInfo('Sync store reconcile replaced tasks for an attachment-only change', {
                    scope: 'store',
                    category: 'storage',
                    context: {
                        entity: 'task',
                        count: attachmentOnlyTasksReplaced,
                    },
                });
            }

            if (totalFetchMs >= SLOW_FETCH_LOG_THRESHOLD_MS) {

                const lifecycle = summarizeTaskLifecycleCounts(allTasks);
                logInfo('Slow data load pipeline', {
                    scope: 'store',
                    category: 'storage',
                    context: {
                        totalMs: totalFetchMs,
                        flushMs,
                        storageReadMs,
                        postProcessMs,
                        setStateMs,

                        setProducerMs,
                        setNotifyMs: Math.max(0, setStateMs - setProducerMs),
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
                        tasksReplaced,
                        projectsReplaced,
                        settingsReused,
                        visibleTasksReused,
                        stateUpdateSkipped,
                        preloaded: Boolean(options?.preloadedData),
                        taskCount: allTasks.length,
                        liveTasks: lifecycle.live,
                        trashedTasks: lifecycle.trashed,
                        tombstoneTasks: lifecycle.tombstones,
                        tasksCreatedLast7d: lifecycle.createdLast7d,
                        skippedByLocalChange: skippedDueToConcurrentLocalChange,
                    },
                });
            }
            if (skippedDueToConcurrentLocalChange) {
                markCoreStartupPhase('core.fetch_data.skipped_local_change');
                logWarn('Skipped fetch result because local data changed during fetch', {
                    scope: 'store',
                    category: 'storage',
                    context: {
                        fetchStartedAt,
                        currentChangeAt: get().lastDataChangeAt,
                    },
                });
                return;
            }

            if (getSaveGeneration() === saveGenerationAtFetchStart) {
                sourceStorage?.acknowledgeDataLoad?.(data);
            }

            markCoreStartupPhase('core.fetch_data.end');
            lastLoadWasRecovery = recoveryLoad;
            if (normalizedFocusTasksReplaced > 0) {
                try {
                    logInfo('Reload refreshed normalized task focus', {
                        scope: 'store',
                        category: 'storage',
                        context: {
                            releaseCheck: 'v1.3.3/reload-focus-normalization',
                            count: normalizedFocusTasksReplaced,
                        },
                    });
                } catch {
                }
            }
        } catch (err) {
            if (!isResultStillRelevant()) {
                finishIrrelevantFetch();
                return;
            }
            markCoreStartupPhase('core.fetch_data.error');
            set({ error: getFetchDataErrorMessage(err), isLoading: false });
            if (options?.throwOnError) throw err;
        }
    },

    updateSettings: async (updates: Partial<AppData['settings']>) => {
        for (const field of ['dateOnlyStartReminderTime', 'dateOnlyDueReminderTime'] as const) {
            const value = updates[field];
            if (value !== undefined && (typeof value !== 'string' || value !== '' && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value))) {
                set({ error: 'Date-only reminder time must be empty or HH:mm' });
                return;
            }
        }
        if (updates.taskReminderDefault !== undefined && updates.taskReminderDefault !== 'send' && updates.taskReminderDefault !== 'skip') {
            set({ error: 'Task reminder default must be send or skip' });
            return;
        }
        const focusStartDates = updates.gtd?.focusIncludeStartDates;
        if (focusStartDates !== undefined && typeof focusStartDates !== 'boolean') {
            set({ error: 'Focus start-date inclusion must be a boolean' });
            return;
        }
        const retentionUpdate = Object.prototype.hasOwnProperty.call(updates.gtd ?? {}, 'archiveRetentionDays');
        if (retentionUpdate && updates.gtd?.archiveRetentionDays !== undefined
            && !isArchiveRetentionDays(updates.gtd.archiveRetentionDays)) {
            set({ error: 'Archive retention must be an integer from 0 to 36500 days' });
            return;
        }
        if (retentionUpdate && (get().isLoading || get().editLockCount > 0 || get().persistenceFailure)) {
            set({ error: 'Archive retention is unavailable while data is loading, editing, or unsaved' });
            return;
        }

        if (!get().settings.deviceId) {
            set((state) => ({ settings: mergeSettingsUpdates(state.settings, updates) }));
            logWarn('Skipped settings persistence before initial data load', {
                scope: 'store',
                category: 'storage',
                context: { keys: Object.keys(updates).join(',') },
            });
            return;
        }
        const archiveDaysUpdate = updates.gtd?.autoArchiveDays !== undefined;
        set((state) => {
            const deviceState = ensureDeviceId(state.settings);
            const nowIso = new Date().toISOString();
            const preparedUpdates = updates.savedFilters
                ? {
                    ...updates,
                    savedFilters: prepareLocalSavedFilterUpdates(
                        deviceState.settings.savedFilters,
                        updates.savedFilters,
                        nowIso,
                    ),
                }
                : updates;
            const nextSettings = mergeSettingsUpdates(deviceState.settings, preparedUpdates);
            if (owns(updates, 'savedSearches')) {
                nextSettings.savedSearchesUpdatedAt = timestampAtLeastAfter(
                    nowIso, deviceState.settings.savedSearchesUpdatedAt,
                );
            }
            const nextSyncUpdatedAt = { ...(deviceState.settings.syncPreferencesUpdatedAt ?? {}) };
            let syncUpdated = false;

            const markSyncUpdated = (key: keyof NonNullable<AppData['settings']['syncPreferencesUpdatedAt']>) => {
                nextSyncUpdatedAt[key] = timestampAtLeastAfter(nowIso, nextSyncUpdatedAt[key]);
                syncUpdated = true;
            };

            if ('syncPreferences' in updates) {
                markSyncUpdated('preferences');
            }

            if ('theme' in updates || 'appearance' in updates || 'keybindingStyle' in updates) {
                markSyncUpdated('appearance');
            }

            if ('language' in updates || 'weekStart' in updates || 'dateFormat' in updates || 'timeFormat' in updates) {
                markSyncUpdated('language');
            }

            if (settingsValueChanged(
                getGtdSyncSnapshot(deviceState.settings),
                getGtdSyncSnapshot(nextSettings),
            )) {
                markSyncUpdated('gtd');
            }

            if ('externalCalendars' in updates) {
                markSyncUpdated('externalCalendars');
            }

            if ('savedFilters' in updates) {
                markSyncUpdated('savedFilters');
            }

            const newSettings = syncUpdated ? { ...nextSettings, syncPreferencesUpdatedAt: nextSyncUpdatedAt } : nextSettings;
            const shouldTrackChange = owns(updates, 'savedSearches')
                || shouldTrackSettingsChange(state.settings, newSettings, updates);
            if (retentionUpdate && newSettings.gtd?.archiveRetentionDays) {
                const preview = getArchiveRetentionPreview({
                    tasks: state._allTasks, projects: state._allProjects, sections: state._allSections,
                }, newSettings.gtd.archiveRetentionDays);
                const backfill = backfillArchiveClocks({ tasks: state._allTasks, projects: state._allProjects },
                    preview, nowIso, deviceState.deviceId);
                if (backfill.tasks !== state._allTasks || backfill.projects !== state._allProjects) {
                    clearDerivedCache();
                    persist(set, debouncedSave, state, { tasks: backfill.tasks, projects: backfill.projects, settings: newSettings });
                    return { _allTasks: backfill.tasks, _allProjects: backfill.projects, settings: newSettings,
                        lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt) };
                }
            }
            if (archiveDaysUpdate) {
                const autoArchiveResult = runAutoArchive(state._allTasks, newSettings, {
                    nowIso,
                    nowMs: Date.now(),
                    deviceId: deviceState.deviceId,
                });

                if (autoArchiveResult.didAutoArchive) {
                    persist(set, debouncedSave, state, { tasks: autoArchiveResult.allTasks, settings: autoArchiveResult.settings });
                    return {
                        _allTasks: autoArchiveResult.allTasks,
                        settings: autoArchiveResult.settings,
                        lastDataChangeAt: getNextDataChangeAt(state.lastDataChangeAt),
                    };
                }
            }

            persist(set, debouncedSave, state, { settings: newSettings });
            return {
                settings: newSettings,
                lastDataChangeAt: shouldTrackChange ? getNextDataChangeAt(state.lastDataChangeAt) : state.lastDataChangeAt,
            };
        });
    },

    persistSnapshot: async () => {
        set((state) => {
            persist(set, debouncedSave, state);
            return {};
        });
    },

    getDerivedState: () => {
        const state = get();
        const now = new Date();
        const day = now.toDateString();
        if (
            derivedCache
            && derivedCache.visibleTasksRef === state.tasks
            && derivedCache.taskLookupRef === state._tasksById
            && derivedCache.projectLookupRef === state._projectsById
            && derivedCache.sectionsRef === state._allSections
            && derivedCache.taxonomyRef === state.settings.taxonomy
            && derivedCache.day === day
        ) {
            return derivedCache.value;
        }
        const rebuildStartedAt = profilerNow();
        const previous = derivedCache?.value;
        const taskDerived =
            derivedCache
                && derivedCache.visibleTasksRef === state.tasks
                && derivedCache.taskLookupRef === state._tasksById
                && derivedCache.taxonomyRef === state.settings.taxonomy
                && derivedCache.day === day
                && previous
                ? {
                    tasksById: previous.tasksById,
                    activeTasksByStatus: previous.activeTasksByStatus,
                    tasksByProjectId: previous.tasksByProjectId,
                    tasksByContext: previous.tasksByContext,
                    tasksByTag: previous.tasksByTag,
                    focusedTasks: previous.focusedTasks,
                    projectTaskSummaryById: previous.projectTaskSummaryById,
                    allContexts: previous.allContexts,
                    allTags: previous.allTags,
                    contextTokenUsage: previous.contextTokenUsage,
                    tagTokenUsage: previous.tagTokenUsage,
                    dateCoherenceIssuesByTaskId: previous.dateCoherenceIssuesByTaskId,
                    focusedCount: previous.focusedCount,
                }
                : computeTaskDerivedState(state.tasks, state._tasksById, now);
        const projectDerived =
            derivedCache && derivedCache.projectLookupRef === state._projectsById
                && derivedCache.sectionsRef === state._allSections && previous
                ? {
                    projectMap: previous.projectMap,
                    sequentialProjectIds: previous.sequentialProjectIds,
                    sequentialWithinSectionProjectIds: previous.sequentialWithinSectionProjectIds,
                    sequentialSectionKeys: previous.sequentialSectionKeys,
                    focusedProjectCount: previous.focusedProjectCount,
                }
                : reuseEqualSequencingSets(previous,
                    computeProjectDerivedState(state._allProjects, state._projectsById, state._allSections));
        const derived = {
            ...projectDerived,
            ...taskDerived,
            allContexts: Array.from(new Map([...taskDerived.allContexts, ...getSavedTaxonomyTokens(state.settings, 'context')]
                .map((token) => [normalizeTaxonomyToken('context', token).toLowerCase(), token])).values()).sort(baseTextCollator.compare),
            allTags: Array.from(new Map([...taskDerived.allTags, ...getSavedTaxonomyTokens(state.settings, 'tag')]
                .map((token) => [normalizeTaxonomyToken('tag', token).toLowerCase(), token])).values()).sort(baseTextCollator.compare),
        };
        derivedCache = {
            taxonomyRef: state.settings.taxonomy,
            visibleTasksRef: state.tasks,
            taskLookupRef: state._tasksById,
            projectLookupRef: state._projectsById,
            sectionsRef: state._allSections,
            day,
            value: derived,
        };
        recordDerivedStateRebuild(profilerNow() - rebuildStartedAt);
        return derived;
    },

    setHighlightTask: (id: string | null) => {
        set({ highlightTaskId: id, highlightTaskAt: id ? Date.now() : null });
    },

    getFocusedCount: () => selectFocusedCount(get().tasks),
    };
};
