import type { NativeProjectTasksAddTagRequest } from './native-host-contract-project-bulk-tag';
import type { NativeInboxTasksAddTagRequest } from './native-host-contract-inbox-bulk-tag';
import type { NativeStatusListTasksMoveRequest } from './native-host-contract-inbox-bulk-status';
import type { TaskLoadTemporalContext } from './task-status';
import type { AppData, Project, Section, Task } from './types';
import { exact, iso, record } from './native-host-contract-project-shared';
import { validSection } from './native-host-contract-project-section-rename';
import { validFrozenFocusDate } from './native-host-contract-task-focus';
import { historyRowLoadProjection } from './native-host-contract-task-checklist';
import { NativeReceiptSqliteAdapter } from './native-request-receipts';
import { taskEditValuesEqual } from './json-value-equality';
import { buildEntityMap } from './store-helpers';
import { planTaskBatchUpdateEffects, prepareTaskBatchUpdatesForStore } from './store-tasks';
import { type FocusDateProjection } from './task-utils';
import { buildBulkTaskTokenUpdates } from './bulk-task-tokens';
import { referenceBatchModules } from './store-reference-batch-modules';
import {
    detachReferenceBatchJson,
    readStatusBatchSelectionRequest,
    statusBatchSourcesMatch,
    statusBatchSettings,
    rawReferenceBatchScope,
    loadedReferenceBatchProject,
    requiredReferenceBatchDates,
    validReferenceBatchTask,
    validReferenceBatchProject,
    validReferenceBatchArea,
    referenceTasksMoveScope,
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

type TagSource = 'reference' | 'inbox' | 'project';
type StatusListTagRequest = Omit<NativeInboxTasksAddTagRequest, 'source' | 'params'>
    & ({ source: NativeStatusListTasksMoveRequest['source']; params: NativeStatusListTasksMoveRequest['params'] }
        | { source: 'review' | 'contexts'; params: Record<string, unknown> });
type TagRequest = NativeReferenceTasksAddTagRequest | NativeInboxTasksAddTagRequest | NativeProjectTasksAddTagRequest | StatusListTagRequest;
const tagSourceOf = (request: TagRequest) => 'source' in request ? request.source : 'reference' as const;
const SHOWN_SOURCES: readonly unknown[] = ['review', 'contexts'];
const SELECTION_SOURCES: readonly unknown[] = ['waiting', 'someday', ...SHOWN_SOURCES];
type TagPrepared = Omit<NativeReferenceTasksAddTagPrepared, 'request'> & { request: TagRequest };
type TagEnvelope = { request: TagRequest; prepared: TagPrepared };
const same = taskEditValuesEqual;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const text = (value: unknown, limit: number): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= limit;
const unique = (rows: { id: string }[]) => new Set(rows.map((row) => row.id)).size === rows.length;
const selectionRequest = (request: TagRequest) => ({
    requestId: request.requestId, taskIds: request.taskIds, taskRevisions: request.taskRevisions, params: request.params, status: 'next' as const, ...('source' in request ? { source: request.source } : {}) }) as Parameters<typeof referenceTasksMoveScope>[0];
const readRequest = (input: unknown, source: TagSource): TagRequest | null => {
    const request = detachReferenceBatchJson<TagRequest>(input);
    const requested = record(input) ? input.source : undefined;
    const selectionSource = source === 'inbox' && SELECTION_SOURCES.includes(requested) ? requested as 'waiting' : source;
    return request && exact(request, ['requestId', 'taskIds', 'taskRevisions', 'tag', 'params', ...(source !== 'reference' ? ['source'] : [])])
        && (source === 'reference' || ('source' in request && request.source === selectionSource))
        && typeof request.tag === 'string' && request.tag.length <= 2000
        && readStatusBatchSelectionRequest(selectionRequest(request), selectionSource) ? request : null;
};
export const referenceTasksAddTagScope = (request: TagRequest,
    data: Pick<AppData, 'tasks' | 'projects' | 'sections' | 'areas' | 'settings'>): NativeReferenceTasksMoveScope =>
    referenceTasksMoveScope(selectionRequest(request), data);
const tagUpdates = (request: TagRequest, scope: NativeReferenceTasksMoveScope, at: string) =>
    buildBulkTaskTokenUpdates(request.taskIds, buildEntityMap(scope.tasks.map((row) => historyRowLoadProjection(row, at))), 'tags', request.tag.trim(), 'add');

export const referenceTasksTagEffect = (prepared: Pick<NativeReferenceTasksAddTagPrepared,
    'scope' | 'deviceIdBefore' | 'deviceIdToInitialize' | 'updateAt' | 'futureBoundary' | 'dates'>, updatesList: ReturnType<typeof buildBulkTaskTokenUpdates>, temporal?: TaskLoadTemporalContext): NativeReferenceTasksAddTagPrepared['effect'] | null => {
    const { scope } = prepared;
    const tasks = scope.tasks.map((row) => historyRowLoadProjection(row, prepared.updateAt, temporal));
    const projects = scope.projects.map(loadedReferenceBatchProject);
    if (!updatesList.length) return null;
    const preflight = prepareTaskBatchUpdatesForStore({ updatesList,
        state: { _tasksById: buildEntityMap(tasks), _projectsById: buildEntityMap(projects), _allProjects: projects,
            _allSections: scope.sections, _allAreas: scope.areas, settings: scope.settings, persistenceFailure: null },
        futureBoundary: prepared.futureBoundary, futureDates: new Map(prepared.dates.map((row) => [row.value, row])), nowMs: Date.parse(prepared.updateAt) });
    if (!preflight.ok || preflight.optimisticRetryProjectIds.length) return null;
    const planned = planTaskBatchUpdateEffects({ preparedUpdatesById: preflight.preparedUpdatesById,
        allTasks: tasks, allProjects: projects, allSections: scope.sections, now: prepared.updateAt,
        deviceId: prepared.deviceIdBefore ?? prepared.deviceIdToInitialize!, createId: () => { throw new Error('Reference tag update allocated'); } });
    if (planned.createdTasks.length || planned.tasks.length !== tasks.length) return null;
    const pairs = <T extends { id: string }>(raw: T[], loaded: T[], after: T[]): { before: T; after: T }[] => {
        const loadedById = buildEntityMap(loaded); const afterById = buildEntityMap(after);
        return raw.flatMap((before) => { const result = afterById.get(before.id);
            return !result ? [] : same(loadedById.get(before.id), result) ? [] : [{ before, after: result }]; });
    };
    return { tasks: pairs(scope.tasks, tasks, planned.tasks), projects: pairs(scope.projects, projects, planned.projects),
        sections: pairs(scope.sections, scope.sections, planned.sections) };
};
export const referenceTasksAddTagEffect = (prepared: Pick<NativeReferenceTasksAddTagPrepared,
    'scope' | 'deviceIdBefore' | 'deviceIdToInitialize' | 'updateAt' | 'futureBoundary' | 'dates'> & { request: TagRequest }): NativeReferenceTasksAddTagPrepared['effect'] | null =>
    referenceTasksTagEffect(prepared, tagUpdates(prepared.request, prepared.scope, prepared.updateAt),
        'source' in prepared.request ? { futureBoundary: prepared.futureBoundary, dates: new Map(prepared.dates.map(row => [row.value, row])) } : undefined);
export const readTasksAddTagEnvelope = (input: unknown, source: TagSource): TagEnvelope | null => {
    const envelope = detachReferenceBatchJson<Record<string, unknown>>(input);
    if (!envelope || !exact(envelope, ['request', 'prepared']) || !record(envelope.prepared)) return null;
    const request = readRequest(envelope.request, source); const raw = envelope.prepared;
    if (!request || !exact(raw, ['version', 'request', 'scope', 'effect', 'deviceIdBefore', 'deviceIdToInitialize', 'updateAt',
        'preparedLocalDay', 'preparedOffsetMinutes', 'boundaryOffsetMinutes', 'futureBoundary', 'dates', 'result'])
        || raw.version !== 1 || !same(raw.request, request) || !record(raw.scope)
        || !exact(raw.scope, ['tasks', 'projects', 'sections', 'areas', 'settings'])
        || !Array.isArray(raw.scope.tasks) || !raw.scope.tasks.every(validReferenceBatchTask) || !unique(raw.scope.tasks)
        || !Array.isArray(raw.scope.projects) || !raw.scope.projects.every(validReferenceBatchProject) || !unique(raw.scope.projects)
        || !Array.isArray(raw.scope.sections) || !raw.scope.sections.every((row) => record(row) && text(row.id, 500)
            && text(row.projectId, 500) && validSection(row, row.id, row.projectId)) || !unique(raw.scope.sections)
        || !Array.isArray(raw.scope.areas) || !raw.scope.areas.every(validReferenceBatchArea) || !unique(raw.scope.areas)
        || !record(raw.scope.settings) || !same(statusBatchSettings(raw.scope.settings, tagSourceOf(request)), raw.scope.settings)
        || !record(raw.effect) || !exact(raw.effect, ['tasks', 'projects', 'sections'])
        || !Array.isArray(raw.effect.tasks) || !Array.isArray(raw.effect.projects) || !Array.isArray(raw.effect.sections)
        || (raw.deviceIdBefore !== null && !text(raw.deviceIdBefore, 500))
        || (raw.deviceIdBefore === null ? typeof raw.deviceIdToInitialize !== 'string' || !UUID.test(raw.deviceIdToInitialize) : raw.deviceIdToInitialize !== null)
        || !iso(raw.updateAt) || !iso(raw.futureBoundary) || typeof raw.preparedLocalDay !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.preparedLocalDay)
        || !Number.isInteger(raw.preparedOffsetMinutes) || Math.abs(raw.preparedOffsetMinutes as number) > 840
        || !Number.isInteger(raw.boundaryOffsetMinutes) || Math.abs(raw.boundaryOffsetMinutes as number) > 840
        || !Array.isArray(raw.dates) || !raw.dates.every(validFrozenFocusDate)
        || !record(raw.result) || !exact(raw.result, ['count', 'changed']) || raw.result.changed !== true
        || !Number.isInteger(raw.result.count) || (raw.result.count as number) < 1 || (raw.result.count as number) > request.taskIds.length) return null;
    try {
        const prepared = raw as unknown as TagPrepared;
        const expected = referenceTasksAddTagEffect(prepared);
        return statusBatchSourcesMatch(selectionRequest(request), prepared.scope, prepared.updateAt)
            && (prepared.scope.settings.deviceId ?? null) === prepared.deviceIdBefore
            && same(referenceTasksAddTagScope(request, prepared.scope), prepared.scope)
            && new Date(Date.parse(prepared.updateAt) - prepared.preparedOffsetMinutes * 60_000).toISOString().slice(0, 10) === prepared.preparedLocalDay
            && new Date(Date.parse(`${prepared.preparedLocalDay}T23:59:59.999Z`) + prepared.boundaryOffsetMinutes * 60_000).toISOString() === prepared.futureBoundary
            && same(requiredReferenceBatchDates(prepared.scope), prepared.dates.map((row) => row.value))
            && expected && same(expected, prepared.effect) && prepared.result.count === tagUpdates(request, prepared.scope, prepared.updateAt).length
            && [...prepared.effect.tasks, ...prepared.effect.projects, ...prepared.effect.sections].every((pair) => record(pair) && exact(pair, ['before', 'after']))
            ? envelope as TagEnvelope : null;
    } catch { return null; }
};
export const referenceTasksAddTagAuthorityMatches = (prepared: TagPrepared, data: AppData): boolean => {
    const current = rawReferenceBatchScope(referenceTasksAddTagScope(prepared.request, data));
    return Boolean(current && same(current, prepared.scope) && statusBatchSourcesMatch(selectionRequest(prepared.request), current, prepared.updateAt)
        && same(referenceTasksAddTagEffect({ ...prepared, scope: current }), prepared.effect));
};

export const readReferenceTasksAddTagEnvelope = (input: unknown): NativeReferenceTasksAddTagEnvelope | null =>
    readTasksAddTagEnvelope(input, 'reference') as NativeReferenceTasksAddTagEnvelope | null;

referenceBatchModules.shared = { get historyRowLoadProjection() { return historyRowLoadProjection; },
    get NativeReceiptSqliteAdapter() { return NativeReceiptSqliteAdapter; } };
referenceBatchModules.addTag = (input) => {
    const prepared = input as NativeReferenceTasksAddTagPrepared;
    return {
        validateEnvelope: () => Boolean(readReferenceTasksAddTagEnvelope({ request: prepared.request, prepared })),
        authorityMatches: (data) => referenceTasksAddTagAuthorityMatches(prepared, data),
    };
};
