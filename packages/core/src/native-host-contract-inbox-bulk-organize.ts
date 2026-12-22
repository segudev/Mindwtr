import type { AppData, Project, Section, Task } from './types';
import type { NativeProjectTasksOrganizeRequest } from './native-host-contract-project-bulk-organize';
import type { NativeInboxTasksMoveParams, NativeReviewTasksParams, NativeContextsSelectionParams } from './native-host-contract-inbox-bulk-status';
import type { RecurrenceProjection } from './recurrence';
import { exact, iso, record } from './native-host-contract-project-shared';
import { validSection } from './native-host-contract-project-section-rename';
import { validFrozenFocusDate } from './native-host-contract-task-focus';
import { historyRowLoadProjection } from './native-host-contract-task-checklist';
import { hasValidBulkOrganizeDates, readBulkOrganizeDraftShape } from './native-host-contract-bulk-actions';
import { BULK_ORGANIZE_KEEP, BULK_ORGANIZE_NONE, buildBulkOrganizeInput,
    getBulkOrganizeAreaOptions, getBulkOrganizeProjectOptions, isBulkOrganizeEstimateValid, isBulkOrganizePersonValid, planBulkOrganize, type BulkOrganizeDraft } from './task-list-bulk-actions';
import { resolveFeatureFlags } from './resolve-feature-flags';
import { taskEditValuesEqual as same } from './json-value-equality';
import { buildEntityMap } from './store-helpers';
import { planTaskBatchUpdateEffects, prepareTaskBatchUpdatesForStore } from './store-tasks';
import { type FocusDateProjection } from './task-utils';
import { generateUUID } from './uuid';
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
    validReferenceBatchRecurrenceProjection,
    referenceTasksMoveScope,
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
type OrganizeSource = 'inbox' | 'project';
type OrganizeRequest = NativeInboxTasksOrganizeRequest | NativeProjectTasksOrganizeRequest;
type OrganizePrepared = Omit<NativeInboxTasksOrganizePrepared, 'request'> & { request: OrganizeRequest };
type OrganizeEnvelope = { request: OrganizeRequest; prepared: OrganizePrepared };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const text = (value: unknown, limit: number): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= limit;
const unique = (rows: { id: string }[]) => new Set(rows.map((row) => row.id)).size === rows.length;
const selectionRequest = (request: OrganizeRequest) => {
    const base = { requestId: request.requestId, taskIds: request.taskIds, taskRevisions: request.taskRevisions,
        status: request.draft.status === 'done' ? 'done' as const : 'next' as const };
    if (request.source === 'project') return { ...base, source: request.source, params: request.params };
    if (request.source === 'contexts') return { ...base, source: request.source, params: request.params };
    if (request.source === 'review') return { ...base, source: request.source, params: request.params };
    return { ...base, source: request.source, params: request.params };
};
export const organizeListSource = (request: { source?: unknown }, family: OrganizeSource): 'inbox' | 'project' | 'review' | 'contexts' =>
    family === 'inbox' && (request.source === 'review' || request.source === 'contexts') ? request.source : family;
const readRequest = (input: unknown, source: OrganizeSource): OrganizeRequest | null => {
    const request = detachReferenceBatchJson<OrganizeRequest>(input);
    return request && exact(request, ['requestId', 'source', 'taskIds', 'taskRevisions', 'draft', 'params'])
        && readBulkOrganizeDraftShape(request.draft, true) && hasValidBulkOrganizeDates(request.draft)
        && isBulkOrganizePersonValid(request.draft)
        && readStatusBatchSelectionRequest(selectionRequest(request), organizeListSource(request, source)) ? request : null;
};
const offersChoices = (request: OrganizeRequest, scope: NativeReferenceTasksMoveScope): boolean => {
    const choice = (value: string, ids: string[]) => value === BULK_ORGANIZE_KEEP || value === BULK_ORGANIZE_NONE || ids.includes(value);
    return choice(request.draft.projectChoice, getBulkOrganizeProjectOptions(scope.projects.map(loadedReferenceBatchProject)).map(row => row.id))
        && choice(request.draft.areaChoice, getBulkOrganizeAreaOptions(scope.areas).map(row => row.id))
        && (!resolveFeatureFlags(scope.settings).timeEstimates || isBulkOrganizeEstimateValid(request.draft));
};

export const tasksOrganizeScope = (request: OrganizeRequest,
    data: Pick<AppData, 'tasks' | 'projects' | 'sections' | 'areas' | 'settings'>): NativeReferenceTasksMoveScope => {
    const base = referenceTasksMoveScope(selectionRequest(request), data);
    const ids = new Set(base.tasks.map(row => row.id)); const sectionIds = new Set(base.sections.map(row => row.id));
    const sectionById = buildEntityMap(data.sections);
    const destination = request.draft.projectChoice;
    return { tasks: data.tasks.filter(row => ids.has(row.id) || row.projectId === destination
        || Boolean(row.sectionId && sectionById.get(row.sectionId)?.projectId === destination)),
    projects: data.projects, areas: data.areas,
    sections: data.sections.filter(row => sectionIds.has(row.id) || row.projectId === destination),
    settings: statusBatchSettings(data.settings, request.source) };
};
const updates = (request: OrganizeRequest, tasks: Task[], settings: AppData['settings']) => {
    const { timeEstimates, priorities } = resolveFeatureFlags(settings);
    const write = planBulkOrganize(request.taskIds, buildEntityMap(tasks), buildBulkOrganizeInput(request.draft, timeEstimates, priorities));
    return write?.kind === 'update' ? write.updates : [];
};
const requiredDates = (request: OrganizeRequest, scope: NativeReferenceTasksMoveScope) =>
    [...new Set([...requiredReferenceBatchDates(scope), ...[request.draft.startDate, request.draft.dueDate, request.draft.reviewDate].filter(Boolean)])].sort();
const temporalContext = (prepared: Pick<OrganizePrepared, 'futureBoundary' | 'dates'>) =>
    ({ futureBoundary: prepared.futureBoundary, dates: new Map(prepared.dates.map(row => [row.value, row])) });

const tasksOrganizeEffect = (prepared: Pick<OrganizePrepared,
    'request' | 'scope' | 'deviceIdBefore' | 'deviceIdToInitialize' | 'updateAt' | 'futureBoundary' | 'dates' | 'recurrenceProjections' | 'allocatedIds'>,
    allocate = false): OrganizePrepared['effect'] | null => {
    const { request, scope } = prepared;
    const temporal = temporalContext(prepared);
    const tasks = scope.tasks.map(row => historyRowLoadProjection(row, prepared.updateAt, temporal));
    const projects = scope.projects.map(loadedReferenceBatchProject);
    const preflight = prepareTaskBatchUpdatesForStore({ updatesList: updates(request, tasks, scope.settings),
        state: { _tasksById: buildEntityMap(tasks), _projectsById: buildEntityMap(projects), _allProjects: projects,
            _allSections: scope.sections, _allAreas: scope.areas, settings: scope.settings, persistenceFailure: null },
        futureBoundary: prepared.futureBoundary, futureDates: temporal.dates, nowMs: Date.parse(prepared.updateAt) });
    if (!preflight.ok || preflight.optimisticRetryProjectIds.length) return null;
    let cursor = 0;
    const createId = () => {
        if (allocate) prepared.allocatedIds.push(generateUUID());
        const id = prepared.allocatedIds[cursor++];
        if (!id || !UUID.test(id)) throw new Error('Missing frozen identity');
        return id;
    };
    const planned = planTaskBatchUpdateEffects({ preparedUpdatesById: preflight.preparedUpdatesById,
        allTasks: tasks, allProjects: projects, allSections: scope.sections, now: prepared.updateAt,
        deviceId: prepared.deviceIdBefore ?? prepared.deviceIdToInitialize!, createId,
        recurrenceProjections: new Map(prepared.recurrenceProjections.map(row => [row.id, row.projection])) });
    if (cursor !== prepared.allocatedIds.length || new Set(prepared.allocatedIds).size !== prepared.allocatedIds.length
        || planned.tasks.length !== tasks.length + planned.createdTasks.length) return null;
    const pairs = <T extends { id: string }>(raw: T[], loaded: T[], after: T[]): { before: T; after: T }[] => {
        const loadedById = buildEntityMap(loaded); const afterById = buildEntityMap(after);
        return raw.flatMap(before => { const result = afterById.get(before.id);
            return !result || same(loadedById.get(before.id), result) ? [] : [{ before, after: result }]; });
    };
    return { tasks: pairs(scope.tasks, tasks, planned.tasks), createdTasks: planned.createdTasks,
        projects: pairs(scope.projects, projects, planned.projects), sections: pairs(scope.sections, scope.sections, planned.sections) };
};
export const readTasksOrganizeEnvelope = (input: unknown, source: OrganizeSource): OrganizeEnvelope | null => {
    const envelope = detachReferenceBatchJson<Record<string, unknown>>(input);
    if (!envelope || !exact(envelope, ['request', 'prepared']) || !record(envelope.prepared)) return null;
    const request = readRequest(envelope.request, source); const raw = envelope.prepared;
    if (!request || !exact(raw, ['version', 'request', 'scope', 'effect', 'deviceIdBefore', 'deviceIdToInitialize', 'updateAt',
        'preparedLocalDay', 'preparedOffsetMinutes', 'boundaryOffsetMinutes', 'futureBoundary', 'dates', 'recurrenceProjections', 'allocatedIds', 'result'])
        || raw.version !== 1 || !same(raw.request, request) || !record(raw.scope)
        || !exact(raw.scope, ['tasks', 'projects', 'sections', 'areas', 'settings'])
        || !Array.isArray(raw.scope.tasks) || !raw.scope.tasks.every(validReferenceBatchTask) || !unique(raw.scope.tasks)
        || !Array.isArray(raw.scope.projects) || !raw.scope.projects.every(validReferenceBatchProject) || !unique(raw.scope.projects)
        || !Array.isArray(raw.scope.sections) || !raw.scope.sections.every(row => record(row) && text(row.id, 500)
            && text(row.projectId, 500) && validSection(row, row.id, row.projectId)) || !unique(raw.scope.sections)
        || !Array.isArray(raw.scope.areas) || !raw.scope.areas.every(validReferenceBatchArea) || !unique(raw.scope.areas)
        || !record(raw.scope.settings) || !same(statusBatchSettings(raw.scope.settings, request.source), raw.scope.settings)
        || !record(raw.effect) || !exact(raw.effect, ['tasks', 'createdTasks', 'projects', 'sections'])
        || !Array.isArray(raw.effect.tasks) || !Array.isArray(raw.effect.createdTasks)
        || !Array.isArray(raw.effect.projects) || !Array.isArray(raw.effect.sections)
        || (raw.deviceIdBefore !== null && !text(raw.deviceIdBefore, 500))
        || (raw.deviceIdBefore === null ? typeof raw.deviceIdToInitialize !== 'string' || !UUID.test(raw.deviceIdToInitialize) : raw.deviceIdToInitialize !== null)
        || !iso(raw.updateAt) || !iso(raw.futureBoundary) || typeof raw.preparedLocalDay !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.preparedLocalDay)
        || !Number.isInteger(raw.preparedOffsetMinutes) || Math.abs(raw.preparedOffsetMinutes as number) > 840
        || !Number.isInteger(raw.boundaryOffsetMinutes) || Math.abs(raw.boundaryOffsetMinutes as number) > 840
        || !Array.isArray(raw.dates) || !raw.dates.every(validFrozenFocusDate)
        || !Array.isArray(raw.recurrenceProjections) || raw.recurrenceProjections.length !== request.taskIds.length
        || !raw.recurrenceProjections.every((row, index) => record(row) && exact(row, ['id', 'projection']) && row.id === request.taskIds[index]
            && validReferenceBatchRecurrenceProjection(row.projection) && (request.draft.status === 'done' || row.projection === null))
        || !Array.isArray(raw.allocatedIds) || !raw.allocatedIds.every(id => typeof id === 'string' && UUID.test(id))
        || new Set(raw.allocatedIds).size !== raw.allocatedIds.length
        || !record(raw.result) || !exact(raw.result, ['count', 'changed']) || raw.result.changed !== true
        || !Number.isInteger(raw.result.count) || (raw.result.count as number) < 1 || (raw.result.count as number) > request.taskIds.length) return null;
    try {
        const prepared = raw as unknown as OrganizePrepared;
        const expected = tasksOrganizeEffect(prepared);
        return offersChoices(request, prepared.scope) && statusBatchSourcesMatch(selectionRequest(request), prepared.scope, prepared.updateAt, temporalContext(prepared))
            && (prepared.scope.settings.deviceId ?? null) === prepared.deviceIdBefore
            && same(tasksOrganizeScope(request, prepared.scope), prepared.scope)
            && new Date(Date.parse(prepared.updateAt) - prepared.preparedOffsetMinutes * 60_000).toISOString().slice(0, 10) === prepared.preparedLocalDay
            && new Date(Date.parse(`${prepared.preparedLocalDay}T23:59:59.999Z`) + prepared.boundaryOffsetMinutes * 60_000).toISOString() === prepared.futureBoundary
            && same(requiredDates(request, prepared.scope), prepared.dates.map(row => row.value))
            && expected && same(expected, prepared.effect)
            && prepared.result.count === updates(request, prepared.scope.tasks.map(row => historyRowLoadProjection(row, prepared.updateAt, temporalContext(prepared))), prepared.scope.settings).length
            && [...prepared.effect.tasks, ...prepared.effect.projects, ...prepared.effect.sections].every(pair => record(pair) && exact(pair, ['before', 'after']))
            ? envelope as OrganizeEnvelope : null;
    } catch { return null; }
};
export const tasksOrganizeAuthorityMatches = (prepared: OrganizePrepared, data: AppData): boolean => {
    const current = rawReferenceBatchScope(tasksOrganizeScope(prepared.request, data));
    return Boolean(current && same(current, prepared.scope) && offersChoices(prepared.request, current)
        && statusBatchSourcesMatch(selectionRequest(prepared.request), current, prepared.updateAt, temporalContext(prepared))
        && !data.tasks.some(row => prepared.allocatedIds.includes(row.id))
        && same(tasksOrganizeEffect({ ...prepared, scope: current }), prepared.effect));
};

export const readInboxTasksOrganizeEnvelope = (input: unknown): NativeInboxTasksOrganizeEnvelope | null =>
    readTasksOrganizeEnvelope(input, 'inbox') as NativeInboxTasksOrganizeEnvelope | null;
export const inboxTasksOrganizeAuthorityMatches = (prepared: NativeInboxTasksOrganizePrepared, data: AppData): boolean =>
    tasksOrganizeAuthorityMatches(prepared, data);
referenceBatchModules.inboxOrganize = input => {
    const prepared = input as NativeInboxTasksOrganizePrepared;
    return { validateEnvelope: () => Boolean(readInboxTasksOrganizeEnvelope({ request: prepared.request, prepared })),
        authorityMatches: data => inboxTasksOrganizeAuthorityMatches(prepared, data) };
};
