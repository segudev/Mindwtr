import type { NativeProjectTasksRemoveTagRequest } from './native-host-contract-project-bulk-remove-tag';
import type { NativeInboxTasksRemoveTagRequest } from './native-host-contract-inbox-bulk-remove-tag';
import type { AppData, Project, Section, Task } from './types';
import { exact, iso, record } from './native-host-contract-project-shared';
import { validSection } from './native-host-contract-project-section-rename';
import { validFrozenFocusDate } from './native-host-contract-task-focus';
import { historyRowLoadProjection } from './native-host-contract-task-checklist';
import { NativeReceiptSqliteAdapter } from './native-request-receipts';
import { taskEditValuesEqual } from './json-value-equality';
import { buildEntityMap } from './store-helpers';
import { referenceTasksTagEffect } from './native-host-contract-reference-bulk-tag';
import { type FocusDateProjection } from './task-utils';
import { buildBulkTaskTokenUpdates } from './bulk-task-tokens';
import { referenceBatchModules } from './store-reference-batch-modules';
import {
    detachReferenceBatchJson,
    readStatusBatchSelectionRequest,
    rawReferenceBatchScope,
    requiredReferenceBatchDates,
    statusBatchSourcesMatch,
    validReferenceBatchTask,
    validReferenceBatchProject,
    validReferenceBatchArea,
    statusBatchSettings,
    referenceTasksMoveScope,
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

type TagSource = 'reference' | 'inbox' | 'project';
type TagRequest = NativeReferenceTasksRemoveTagRequest | NativeInboxTasksRemoveTagRequest | NativeProjectTasksRemoveTagRequest;
type TagPrepared = Omit<NativeReferenceTasksRemoveTagPrepared, 'request'> & { request: TagRequest };
type TagEnvelope = { request: TagRequest; prepared: TagPrepared };
const same = taskEditValuesEqual;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const text = (value: unknown, limit: number): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= limit;
const unique = (rows: { id: string }[]) => new Set(rows.map((row) => row.id)).size === rows.length;
const selectionRequest = (request: TagRequest) => ({
    requestId: request.requestId, taskIds: request.taskIds, taskRevisions: request.taskRevisions, params: request.params, status: 'next' as const, ...('source' in request ? { source: request.source } : {}) });
const readRequest = (input: unknown, source: TagSource): TagRequest | null => {
    const request = detachReferenceBatchJson<TagRequest>(input);
    return request && exact(request, ['requestId', 'taskIds', 'taskRevisions', 'tags', 'params', ...(source !== 'reference' ? ['source'] : [])])
        && (source === 'reference' || ('source' in request && request.source === source))
        && Array.isArray(request.tags) && request.tags.length > 0 && request.tags.length <= 10_000
        && request.tags.every((tag) => text(tag, 2_000_000)) && new Set(request.tags).size === request.tags.length
        && readStatusBatchSelectionRequest(selectionRequest(request), source) ? request : null;
};
export const referenceTasksRemoveTagScope = (request: TagRequest,
    data: Pick<AppData, 'tasks' | 'projects' | 'sections' | 'areas' | 'settings'>): NativeReferenceTasksMoveScope =>
    referenceTasksMoveScope(selectionRequest(request), data);
const tagUpdates = (request: TagRequest, scope: NativeReferenceTasksMoveScope, at: string) =>
    buildBulkTaskTokenUpdates(request.taskIds, buildEntityMap(scope.tasks.map((row) => historyRowLoadProjection(row, at))), 'tags', request.tags, 'remove');

export const referenceTasksRemoveTagEffect = (prepared: Pick<TagPrepared,
    'request' | 'scope' | 'deviceIdBefore' | 'deviceIdToInitialize' | 'updateAt' | 'futureBoundary' | 'dates'>): NativeReferenceTasksRemoveTagPrepared['effect'] | null =>
    referenceTasksTagEffect(prepared, tagUpdates(prepared.request, prepared.scope, prepared.updateAt),
        'source' in prepared.request ? { futureBoundary: prepared.futureBoundary, dates: new Map(prepared.dates.map(row => [row.value, row])) } : undefined);
export const readTasksRemoveTagEnvelope = (input: unknown, source: TagSource): TagEnvelope | null => {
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
        || !record(raw.scope.settings) || !same(statusBatchSettings(raw.scope.settings, source), raw.scope.settings)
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
        const expected = referenceTasksRemoveTagEffect(prepared);
        return statusBatchSourcesMatch(selectionRequest(request), prepared.scope, prepared.updateAt)
            && (prepared.scope.settings.deviceId ?? null) === prepared.deviceIdBefore
            && same(referenceTasksRemoveTagScope(request, prepared.scope), prepared.scope)
            && new Date(Date.parse(prepared.updateAt) - prepared.preparedOffsetMinutes * 60_000).toISOString().slice(0, 10) === prepared.preparedLocalDay
            && new Date(Date.parse(`${prepared.preparedLocalDay}T23:59:59.999Z`) + prepared.boundaryOffsetMinutes * 60_000).toISOString() === prepared.futureBoundary
            && same(requiredReferenceBatchDates(prepared.scope), prepared.dates.map((row) => row.value))
            && expected && same(expected, prepared.effect) && prepared.result.count === tagUpdates(request, prepared.scope, prepared.updateAt).length
            && [...prepared.effect.tasks, ...prepared.effect.projects, ...prepared.effect.sections].every((pair) => record(pair) && exact(pair, ['before', 'after']))
            ? envelope as TagEnvelope : null;
    } catch { return null; }
};
export const referenceTasksRemoveTagAuthorityMatches = (prepared: TagPrepared, data: AppData): boolean => {
    const current = rawReferenceBatchScope(referenceTasksRemoveTagScope(prepared.request, data));
    return Boolean(current && same(current, prepared.scope) && statusBatchSourcesMatch(selectionRequest(prepared.request), current, prepared.updateAt)
        && same(referenceTasksRemoveTagEffect({ ...prepared, scope: current }), prepared.effect));
};

export const readReferenceTasksRemoveTagEnvelope = (input: unknown): NativeReferenceTasksRemoveTagEnvelope | null =>
    readTasksRemoveTagEnvelope(input, 'reference') as NativeReferenceTasksRemoveTagEnvelope | null;

referenceBatchModules.shared = { get historyRowLoadProjection() { return historyRowLoadProjection; },
    get NativeReceiptSqliteAdapter() { return NativeReceiptSqliteAdapter; } };
referenceBatchModules.removeTag = (input) => {
    const prepared = input as NativeReferenceTasksRemoveTagPrepared;
    return {
        validateEnvelope: () => Boolean(readReferenceTasksRemoveTagEnvelope({ request: prepared.request, prepared })),
        authorityMatches: (data) => referenceTasksRemoveTagAuthorityMatches(prepared, data),
    };
};
