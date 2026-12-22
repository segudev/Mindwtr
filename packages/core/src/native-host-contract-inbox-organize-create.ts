import type { AppData, Area, Project, Section, Task } from './types';
import type { PreparedAreaCreate } from './store-types';
import type { NativeInboxTasksMoveParams, NativeReviewTasksParams, NativeContextsSelectionParams } from './native-host-contract-inbox-bulk-status';
import type { NativeProjectOrganizeDestinationCreateRequest } from './native-host-contract-project-organize-create';
import { organizeListSource, tasksOrganizeScope } from './native-host-contract-inbox-bulk-organize';
import { exact, iso, record } from './native-host-contract-project-shared';
import { readBulkOrganizeDraftShape } from './native-host-contract-bulk-actions';
import { BULK_ORGANIZE_KEEP, BULK_ORGANIZE_NONE,
    buildBulkOrganizeDialogModel, getBulkOrganizeAreaOptions, getBulkOrganizeProjectOptions, type BulkOrganizeDraft } from './task-list-bulk-actions';
import { DEFAULT_AREA_COLOR, DEFAULT_PROJECT_COLOR } from './color-constants';
import { buildNewProject } from './store-projects/project-actions';
import { planAreaAddition, selectAreaAdditionScope, areaAdditionEffect } from './store-projects/area-actions';
import { getProjectChoiceState, sortProjectsForPicker } from './project-utils';
import { validSection } from './native-host-contract-project-section-rename';
import { validFrozenFocusDate } from './native-host-contract-task-focus';
import { taskEditValuesEqual as same } from './json-value-equality';
import { type FocusDateProjection } from './task-utils';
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
type Source = 'inbox' | 'project';
type Request = NativeInboxOrganizeDestinationCreateRequest | NativeProjectOrganizeDestinationCreateRequest;
type Prepared = Omit<NativeInboxOrganizeDestinationCreatePrepared, 'request'> & { request: Request };
type Envelope = { request: Request; prepared: Prepared };
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && Boolean(v.trim()) && v.length <= max;
const unique = (rows: { id: string }[]) => new Set(rows.map(row => row.id)).size === rows.length;
const selectionRequest = (r: Request) => {
    const base = { requestId: r.requestId, taskIds: r.taskIds, taskRevisions: r.taskRevisions, status: 'next' as const };
    if (r.source === 'project') return { ...base, source: r.source, params: r.params };
    if (r.source === 'contexts') return { ...base, source: r.source, params: r.params };
    if (r.source === 'review') return { ...base, source: r.source, params: r.params };
    return { ...base, source: r.source, params: r.params };
};
const scopeRequest = (r: Request) => {
    const draft: BulkOrganizeDraft = { ...r.draft, status: BULK_ORGANIZE_KEEP };
    const base = { requestId: r.requestId, taskIds: r.taskIds, taskRevisions: r.taskRevisions, draft };
    if (r.source === 'project') return { ...base, source: r.source, params: r.params };
    if (r.source === 'contexts') return { ...base, source: r.source, params: r.params };
    if (r.source === 'review') return { ...base, source: r.source, params: r.params };
    return { ...base, source: r.source, params: r.params };
};
const readRequest = (value: unknown, source: Source): Request | null => {
    const r = detachReferenceBatchJson<Request>(value);
    return r && exact(r, ['requestId', 'source', 'kind', 'name', 'draft', 'offerRevision', 'taskIds', 'taskRevisions', 'params'])
        && (r.kind === 'project' || r.kind === 'area') && text(r.name, 100_000) && r.name === r.name.trim()
        && text(r.offerRevision, 100_000) && readBulkOrganizeDraftShape(r.draft, true)
        && readStatusBatchSelectionRequest(selectionRequest(r), organizeListSource(r, source)) ? r : null;
};
const normalized = (name: string) => name.trim().toLowerCase();
const restoreTarget = (r: Request, areas: Area[]) => r.kind === 'area'
    ? areas.find(area => area.deletedAt && normalized(area.name) === normalized(r.name)) ?? null : null;
const rowUnion = <T extends { id: string }>(first: T[], second: T[]): T[] | null => {
    const byId = new Map(first.map(row => [row.id, row]));
    for (const row of second) { const prior = byId.get(row.id); if (prior && !same(prior, row)) return null; byId.set(row.id, row); }
    return [...byId.values()];
};
const scopeData = (s: Prepared['scope']): Pick<AppData, 'tasks' | 'projects' | 'sections' | 'areas' | 'settings'> | null => {
    const tasks = rowUnion(s.inbox.tasks, s.restoration?.tasks ?? []);
    const sections = rowUnion(s.inbox.sections, s.restoration?.sections ?? []);
    return tasks && sections ? { tasks, sections, projects: s.allProjects, areas: s.allAreas,
        settings: { ...s.inbox.settings, gtd: { ...s.inbox.settings.gtd,
            ...(s.defaultProjectFlowMode === null ? {} : { defaultProjectFlowMode: s.defaultProjectFlowMode as 'sequential' | 'parallel' }) } } } : null;
};
const rawScope = (r: Request, data: Pick<AppData, 'tasks' | 'projects' | 'sections' | 'areas' | 'settings'>): Prepared['scope'] | null => {
    const all = rawReferenceBatchScope({ tasks: data.tasks, projects: data.projects, sections: data.sections,
        areas: data.areas, settings: statusBatchSettings(data.settings, r.source) });
    const inbox = rawReferenceBatchScope(tasksOrganizeScope(scopeRequest(r), data));
    if (!all || !inbox) return null;
    const target = restoreTarget(r, all.areas);
    return { inbox, allProjects: all.projects, allAreas: all.areas,
        restoration: target ? selectAreaAdditionScope(all, target) : null,
        defaultProjectFlowMode: data.settings.gtd?.defaultProjectFlowMode ?? null };
};
const offersCreate = (r: Request, scope: Prepared['scope']): boolean => {
    const projects = getBulkOrganizeProjectOptions(scope.allProjects.map(loadedReferenceBatchProject));
    const areas = getBulkOrganizeAreaOptions(scope.allAreas);
    const offered = (id: string, rows: { id: string }[]) => id === BULK_ORGANIZE_KEEP || id === BULK_ORGANIZE_NONE || rows.some(row => row.id === id);
    if (!offered(r.draft.projectChoice, projects) || !offered(r.draft.areaChoice, areas)) return false;
    if (r.kind === 'area' && buildBulkOrganizeDialogModel({ draft: r.draft, projects, areas,
        selectedCount: r.taskIds.length, t: value => value }).area.disabled) return false;
    return r.kind === 'project'
        ? !getProjectChoiceState(sortProjectsForPicker(projects, scope.allAreas), r.name,
            sortProjectsForPicker(scope.allProjects.map(loadedReferenceBatchProject), scope.allAreas)).exactMatch
        : !areas.some(area => area.name.toLowerCase() === normalized(r.name));
};
export const organizeDestinationCreateEffect = (p: Omit<Prepared, 'effect' | 'result' | 'resolution'>):
    Pick<Prepared, 'effect' | 'result' | 'resolution'> | null => {
    const { request: r, scope } = p; const data = scopeData(scope);
    if (!data || !offersCreate(r, scope)) return null;
    const device = p.deviceIdBefore ?? p.deviceIdToInitialize!;
    if (r.kind === 'project') {
        if (scope.allProjects.some(row => row.id === r.requestId)) return null;
        const areaId = [BULK_ORGANIZE_KEEP, BULK_ORGANIZE_NONE].includes(r.draft.areaChoice) ? undefined : r.draft.areaChoice;
        const project = buildNewProject({ title: r.name, color: DEFAULT_PROJECT_COLOR,
            initialProps: { id: r.requestId, ...(areaId ? { areaId } : {}) }, existingProjects: scope.allProjects,
            existingAreas: scope.allAreas, settings: data.settings, deviceId: device, now: p.preparedAt, id: r.requestId });
        return { resolution: { kind: 'freshProject', id: project.id }, result: { id: project.id, changed: true },
            effect: { tasks: [], sections: [], areas: [], projects: [{ before: null, after: project }] } };
    }
    if (scope.allAreas.some(row => row.id === r.requestId)) return null;
    const planned = planAreaAddition(data, r.name, { color: DEFAULT_AREA_COLOR }, r.requestId, device, p.preparedAt, p.updateAt);
    if (!planned || planned.kind === 'live') return null;
    const before = scope.restoration ?? { area: null, projects: [], sections: [], tasks: [] };
    const changes = areaAdditionEffect(before, planned.rows, planned.area.id);
    return { resolution: { kind: planned.kind === 'fresh' ? 'freshArea' : 'restoreArea', id: planned.area.id },
        result: { id: planned.area.id, changed: true }, effect: { tasks: changes.tasks, projects: changes.projects,
            sections: changes.sections, areas: [changes.area] } };
};
const requiredDates = (scope: Prepared['scope'], source: Source) => requiredReferenceBatchDates({ ...scope.inbox,
    tasks: source === 'project' ? [...scope.inbox.tasks, ...(scope.restoration?.tasks ?? [])] : scope.inbox.tasks });
const selectedMatch = (p: Pick<Prepared, 'request' | 'scope' | 'preparedAt' | 'futureBoundary' | 'dates'>) =>
    statusBatchSourcesMatch(selectionRequest(p.request), p.scope.inbox, p.preparedAt,
        { futureBoundary: p.futureBoundary, dates: new Map(p.dates.map(row => [row.value, row])) });
const validScope = (s: unknown, source: Request['source']): s is Prepared['scope'] => {
    if (!record(s) || !exact(s, ['inbox', 'allProjects', 'allAreas', 'restoration', 'defaultProjectFlowMode'])
        || !record(s.inbox) || !exact(s.inbox, ['tasks', 'projects', 'sections', 'areas', 'settings'])
        || !record(s.inbox.settings) || !same(statusBatchSettings(s.inbox.settings, source), s.inbox.settings)
        || !(s.defaultProjectFlowMode === null || typeof s.defaultProjectFlowMode === 'string')) return false;
    const rows = (value: unknown, valid: (row: unknown) => boolean): boolean => Array.isArray(value) && value.every(valid) && unique(value);
    const section = (row: unknown) => record(row) && text(row.id, 500) && text(row.projectId, 500) && validSection(row, row.id, row.projectId);
    if (!rows(s.inbox.tasks, validReferenceBatchTask) || !rows(s.inbox.projects, validReferenceBatchProject)
        || !rows(s.inbox.sections, section) || !rows(s.inbox.areas, validReferenceBatchArea)
        || !rows(s.allProjects, validReferenceBatchProject) || !rows(s.allAreas, validReferenceBatchArea)
        || !same(s.inbox.projects, s.allProjects) || !same(s.inbox.areas, s.allAreas)) return false;
    const restore = s.restoration;
    return restore === null || record(restore) && exact(restore, ['area', 'projects', 'sections', 'tasks'])
        && validReferenceBatchArea(restore.area) && Boolean(restore.area.deletedAt)
        && rows(restore.projects, validReferenceBatchProject) && rows(restore.sections, section) && rows(restore.tasks, validReferenceBatchTask);
};

const scopeConsistent = (r: Request, scope: Prepared['scope'], data: NonNullable<ReturnType<typeof scopeData>>): boolean => {
    const inbox = rawReferenceBatchScope(tasksOrganizeScope(scopeRequest(r), data));
    if (!same(inbox, scope.inbox)) return false;
    const target = restoreTarget(r, scope.allAreas);
    if (!target) return scope.restoration === null;
    if (!scope.restoration) return false;
    const tasks = rowUnion(scope.restoration.tasks, scope.inbox.tasks);
    const sections = rowUnion(scope.restoration.sections, scope.inbox.sections);
    return Boolean(tasks && sections && same(selectAreaAdditionScope({ areas: scope.allAreas,
        projects: scope.allProjects, tasks, sections }, target), scope.restoration));
};
export const readOrganizeDestinationCreateEnvelope = (input: unknown, source: Source): Envelope | null => {
    const e = detachReferenceBatchJson<Envelope>(input); if (!e || !exact(e, ['request', 'prepared']) || !record(e.prepared)) return null;
    const r = readRequest(e.request, source); const p = e.prepared;
    if (!r || !exact(p, ['version', 'request', 'scope', 'resolution', 'effect', 'deviceIdBefore', 'deviceIdToInitialize',
        'preparedAt', 'updateAt', 'preparedLocalDay', 'preparedOffsetMinutes', 'boundaryOffsetMinutes', 'futureBoundary', 'dates', 'result'])
        || p.version !== 1 || !same(p.request, r) || !validScope(p.scope, r.source)
        || (p.deviceIdBefore !== null && !text(p.deviceIdBefore, 500))
        || (p.deviceIdBefore === null ? typeof p.deviceIdToInitialize !== 'string' || !UUID.test(p.deviceIdToInitialize) : p.deviceIdToInitialize !== null)
        || !iso(p.preparedAt) || !iso(p.updateAt) || !iso(p.futureBoundary) || Date.parse(p.updateAt) < Date.parse(p.preparedAt)
        || !/^\d{4}-\d{2}-\d{2}$/.test(p.preparedLocalDay) || !Number.isInteger(p.preparedOffsetMinutes) || Math.abs(p.preparedOffsetMinutes) > 840
        || !Number.isInteger(p.boundaryOffsetMinutes) || Math.abs(p.boundaryOffsetMinutes) > 840
        || !Array.isArray(p.dates) || !p.dates.every(validFrozenFocusDate)) return null;
    try {
        const data = scopeData(p.scope); const expected = organizeDestinationCreateEffect(p);
        return data && scopeConsistent(r, p.scope, data) && selectedMatch(p)
            && (p.scope.inbox.settings.deviceId ?? null) === p.deviceIdBefore
            && same(requiredDates(p.scope, source), p.dates.map(row => row.value))
            && new Date(Date.parse(p.preparedAt) - p.preparedOffsetMinutes * 60_000).toISOString().slice(0, 10) === p.preparedLocalDay
            && new Date(Date.parse(p.preparedLocalDay + 'T23:59:59.999Z') + p.boundaryOffsetMinutes * 60_000).toISOString() === p.futureBoundary
            && expected && same(p.resolution, expected.resolution) && same(p.effect, expected.effect) && same(p.result, expected.result)
            ? e : null;
    } catch { return null; }
};
export const organizeDestinationCreateAuthorityMatches = (p: Prepared, data: AppData): boolean => {
    const current = rawScope(p.request, data);
    return Boolean(current && same(current, p.scope) && selectedMatch({ ...p, scope: current })
        && same(organizeDestinationCreateEffect({ ...p, scope: current }), { resolution: p.resolution, effect: p.effect, result: p.result }));
};

export const readInboxOrganizeDestinationCreateEnvelope = (input: unknown): NativeInboxOrganizeDestinationCreateEnvelope | null =>
    readOrganizeDestinationCreateEnvelope(input, 'inbox') as NativeInboxOrganizeDestinationCreateEnvelope | null;
export const inboxOrganizeDestinationCreateAuthorityMatches = (p: NativeInboxOrganizeDestinationCreatePrepared, data: AppData): boolean =>
    organizeDestinationCreateAuthorityMatches(p, data);
referenceBatchModules.inboxOrganizeCreate = input => {
    const prepared = input as NativeInboxOrganizeDestinationCreatePrepared;
    return { validateEnvelope: () => Boolean(readInboxOrganizeDestinationCreateEnvelope({ request: prepared.request, prepared })),
        authorityMatches: data => inboxOrganizeDestinationCreateAuthorityMatches(prepared, data) };
};
