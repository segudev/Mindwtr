import type { AppData, Area, Project, Section, Task, TaskStatus } from './types';
import { exact, iso, record, validProject } from './native-host-contract-project-shared';
import { validSection } from './native-host-contract-project-section-rename';
import { validRawTask } from './native-host-contract-task-save';
import { validFrozenFocusDate } from './native-host-contract-task-focus';
import { historyRowLoadProjection } from './native-host-contract-task-checklist';
import { isNativeJsonWithinBytes } from './native-host-contract-task-view';
import { NativeReceiptSqliteAdapter, taskRevisionOf } from './native-request-receipts';
import { taskEditValuesEqual } from './json-value-equality';
import { buildEntityMap } from './store-helpers';
import { planTaskBatchUpdateEffects, prepareTaskBatchUpdatesForStore } from './store-tasks';
import { normalizeProjectLifecycleFields } from './project-status';
import { isProjectedRecurringTaskId, type RecurrenceProjection } from './recurrence';
import { type FocusDateProjection } from './task-utils';
import { referenceBatchModules } from './store-reference-batch-modules';
import { getBulkMoveStatusOptions } from './task-list-bulk-actions';
import { isStatusListTaskReadOnly } from './menu-views-model';
import { generateUUID } from './uuid';
import { rawReadAreaSnapshot, rawReadProjectSnapshot, rawReadTaskSnapshot } from './sqlite-raw-snapshot';
import { isTaskVisibleInArea, resolveAreaFilterSelection } from './area-filter';
import { buildSomedayFilterOptions, buildSomedayViewModel, buildStatusListFilterOptions, buildStatusListModel, buildWaitingViewModel,
    REFERENCE_LIST_DEFAULT_GROUP_BY, selectSomedayTasks, selectStatusListTasks, SOMEDAY_GROUP_OPTIONS, TASK_LIST_GROUP_OPTIONS } from './menu-views-model';
import { TASK_LIST_SORT_OPTIONS } from './task-list-sort-options';
import { isFoldIdList, isText, readFilterState } from './native-host-contract-menu-views';
import { resolveListFilterState, type ListFilterState } from './list-filter-state';
import { projectFromSqliteRow, projectToSqliteRow, PROJECT_SQLITE_COLUMNS } from './project-sync-schema';
import { normalizeRelativeStartOffset } from './task-relative-start';
import type { NativeInboxTasksMoveRequest, NativeStatusListTasksMoveRequest, NativeReviewTasksMoveRequest, NativeContextsTasksMoveRequest } from './native-host-contract-inbox-bulk-status';
import type { TaskGroupBy } from './task-group-sections';
import type { TaskLoadTemporalContext } from './task-status';
import type { NativeProjectTasksMoveRequest } from './native-host-contract-project-bulk-status';
import { nativeProjectSelectableTasks, readProjectBulkParams } from './native-host-project-task-list';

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

type MoveSource = 'reference' | 'inbox' | 'project' | 'waiting' | 'someday' | 'review' | 'contexts';
type MoveFamily = 'reference' | 'inbox' | 'project';
type MoveRequest = NativeReferenceTasksMoveRequest | NativeInboxTasksMoveRequest | NativeProjectTasksMoveRequest | NativeStatusListTasksMoveRequest | NativeReviewTasksMoveRequest | NativeContextsTasksMoveRequest;
type MovePrepared = Omit<NativeReferenceTasksMovePrepared, 'request' | 'result'> & {
    request: MoveRequest; result: { count: number; status: MoveRequest['status'] };
};
type MoveEnvelope = { request: MoveRequest; prepared: MovePrepared };
const sourceOf = (request: MoveRequest): MoveSource => 'source' in request ? request.source : 'reference';
const STATUS_LIST_SOURCES: readonly MoveSource[] = ['inbox', 'waiting', 'someday', 'review', 'contexts'];
const SHOWN_SOURCES: readonly MoveSource[] = ['review', 'contexts'];
const REVIEW_PARAMS = ['scope', 'expandedAreaIds', 'expandedProjectIds', 'expandedLaterProjectIds'];
const CONTEXTS_PARAMS = ['tokens', 'matchMode', 'searchQuery', 'filters', 'savedFilterId', 'preservedCriteria', 'sortOverride'];
const isTextList = (value: unknown): boolean => Array.isArray(value) && value.length <= 10_000 && value.every((item) => isText(item, 500));
const shownParams = (source: MoveSource, params: Record<string, unknown>): boolean => source === 'review'
    ? Object.keys(params).every((name) => REVIEW_PARAMS.includes(name))
        && (params.scope === undefined || params.scope === 'due' || params.scope === 'all')
        && ['expandedAreaIds', 'expandedProjectIds', 'expandedLaterProjectIds'].every((name) => params[name] === undefined || isTextList(params[name]))
    : Object.keys(params).every((name) => CONTEXTS_PARAMS.includes(name))
        && (params.tokens === undefined || isTextList(params.tokens))
        && (params.matchMode === undefined || params.matchMode === 'all' || params.matchMode === 'any')
        && (params.searchQuery === undefined || (typeof params.searchQuery === 'string' && params.searchQuery.length <= 2000))
        && record(params.filters) && (params.savedFilterId === undefined || params.savedFilterId === null || isText(params.savedFilterId, 200))
        && (params.preservedCriteria === undefined || record(params.preservedCriteria))
        && (params.sortOverride === undefined || params.sortOverride === null || isText(params.sortOverride, 50));
const SOMEDAY_PARAMS = ['sortBy', 'groupBy', 'showDetails', 'projectsInSections', 'filters'];

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const same = taskEditValuesEqual;
const text = (value: unknown, limit: number): value is string =>
    typeof value === 'string' && Boolean(value.trim()) && value.length <= limit;
const unique = (rows: { id: string }[]) => new Set(rows.map((row) => row.id)).size === rows.length;

const detach = <T>(value: unknown): T | null => {
    const valid = (item: unknown, depth: number, path: string): boolean => {
        if (depth > 24) return false;
        if (item === null || typeof item === 'string' || typeof item === 'boolean') return true;
        if (typeof item === 'number') return Number.isFinite(item);
        if (Array.isArray(item)) return item.length <= 100_000 && item.every((part) => valid(part, depth + 1, `${path}[]`));
        const revisions = path === 'taskRevisions' || path === 'request.taskRevisions' || path === 'prepared.request.taskRevisions';
        return record(item) && (Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null)
            && Object.keys(item).length <= (revisions ? 10_000 : 128)
            && Object.entries(item).every(([name, part]) => (revisions || !['__proto__', 'constructor', 'prototype'].includes(name))
                && valid(part, depth + 1, path ? `${path}.${name}` : name));
    };
    if (!isNativeJsonWithinBytes(value) || !valid(value, 0, '')) return null;
    return JSON.parse(JSON.stringify(value)) as T;
};

const readMoveRequest = (input: unknown, source: MoveSource): MoveRequest | null => {
    const request = detach<Record<string, unknown>>(input);
    if (!request || !exact(request, ['requestId', 'taskIds', 'taskRevisions', 'status', 'params', ...(source !== 'reference' ? ['source'] : [])])
        || (source !== 'reference' && request.source !== source)
        || typeof request.requestId !== 'string' || !UUID.test(request.requestId)
        || !Array.isArray(request.taskIds) || !request.taskIds.length || request.taskIds.length > 10_000
        || !request.taskIds.every((id) => text(id, 500)) || new Set(request.taskIds).size !== request.taskIds.length
        || !record(request.taskRevisions) || !exact(request.taskRevisions, request.taskIds)
        || !Object.values(request.taskRevisions).every((revision) => text(revision, 200))
        || !getBulkMoveStatusOptions(source === 'project' || source === 'review' || source === 'contexts' ? 'all' : source).includes(request.status as TaskStatus)
        || !record(request.params)) return null;
    if (source === 'project') return readProjectBulkParams(request.params) ? request as MoveRequest : null;
    const params = request.params;
    if (SHOWN_SOURCES.includes(source)) return shownParams(source, params) ? request as MoveRequest : null;
    if (source === 'waiting') return Object.keys(params).every((name) => name === 'person')
        && (params.person === undefined || isText(params.person, 200)) ? request as MoveRequest : null;
    if (source === 'someday') return Object.keys(params).every((name) => SOMEDAY_PARAMS.includes(name))
        && (params.sortBy === undefined || (TASK_LIST_SORT_OPTIONS as readonly unknown[]).includes(params.sortBy))
        && (params.groupBy === undefined || (SOMEDAY_GROUP_OPTIONS as readonly unknown[]).includes(params.groupBy))
        && (params.showDetails === undefined || typeof params.showDetails === 'boolean')
        && (params.projectsInSections === undefined || typeof params.projectsInSections === 'boolean')
        && readFilterState(params.filters) ? request as MoveRequest : null;
    if (Object.keys(request.params).some((name) =>
            !(source === 'inbox' ? ['inboxAreaId', 'groupBy', 'collapsedGroupIds', 'filters'] : ['groupBy', 'includeArchivedProjects', 'collapsedGroupIds', 'filters']).includes(name))
        || (request.params.inboxAreaId !== undefined && !isText(request.params.inboxAreaId))
        || (request.params.groupBy !== undefined && !(TASK_LIST_GROUP_OPTIONS as readonly string[]).includes(request.params.groupBy as string))
        || (request.params.includeArchivedProjects !== undefined && typeof request.params.includeArchivedProjects !== 'boolean')
        || (request.params.collapsedGroupIds !== undefined && !isFoldIdList(request.params.collapsedGroupIds))
        || !readFilterState(request.params.filters)) return null;
    return request as MoveRequest;
};

const readFamilyMoveRequest = (input: unknown, family: MoveFamily): MoveRequest | null => {
    if (family !== 'inbox') return readMoveRequest(input, family);
    const source = record(input) ? input.source : undefined;
    return STATUS_LIST_SOURCES.includes(source as MoveSource) ? readMoveRequest(input, source as MoveSource) : null;
};
const validTask = (row: unknown): row is Task => record(row) && text(row.id, 500)
    && validRawTask({ ...row, tags: row.tags ?? [], contexts: row.contexts ?? [] }, row.id);
const validArea = (row: unknown): row is Area => record(row) && text(row.id, 500)
    && typeof row.name === 'string' && [row.createdAt, row.updatedAt].every((value) =>
        iso(value) || (typeof value === 'string' && !value.trim()))
    && (row.deletedAt === undefined || iso(row.deletedAt));

const validContextProject = (row: unknown): row is Project => record(row) && text(row.id, 500)
    && (row.deletedAt === undefined || iso(row.deletedAt)) && (row.purgedAt === undefined || iso(row.purgedAt))
    && validProject({ ...row, tagIds: row.tagIds ?? [], deletedAt: undefined, purgedAt: undefined,
        ...(Array.isArray(row.attachments) ? { attachments: row.attachments.map((attachment) => record(attachment)
            && (attachment.updatedAt === undefined || attachment.updatedAt === '')
            ? { ...attachment, updatedAt: attachment.createdAt } : attachment) } : {}) }, row.id);
const hasOnly = (row: Record<string, unknown>, required: string[], optional: string[] = []) =>
    required.every((name) => Object.prototype.hasOwnProperty.call(row, name)) && Object.keys(row).every((name) => required.includes(name) || optional.includes(name));
const finiteDate = (value: unknown) => typeof value === 'string' && value.length <= 100 && Number.isFinite(Date.parse(value));
const frozenInstant = (value: unknown): boolean => record(value) && exact(value, ['epochMs', 'offsetMinutes', 'local'])
    && typeof value.epochMs === 'number' && Number.isFinite(value.epochMs)
    && Number.isInteger(value.offsetMinutes) && Math.abs(value.offsetMinutes as number) <= 840
    && typeof value.local === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}$/.test(value.local)
    && Date.parse(`${value.local}Z`) + (value.offsetMinutes as number) * 60_000 === value.epochMs;

const validRecurrenceProjection = (value: unknown): boolean => {
    if (value === null) return true;
    if (!record(value) || !hasOnly(value, ['version', 'sourceAnchorDays', 'candidate', 'until'], ['rruleUntilSourceToken', 'rruleText'])
        || value.version !== 1 || !record(value.sourceAnchorDays)
        || !hasOnly(value.sourceAnchorDays, [], ['startTime', 'dueDate', 'reviewAt'])
        || !Object.values(value.sourceAnchorDays).every((day) => Number.isInteger(day) && (day as number) >= 1 && (day as number) <= 31)
        || !record(value.candidate) || !hasOnly(value.candidate, [], ['startTime', 'dueDate', 'reviewAt', 'relativeStartOffset'])
        || ['startTime', 'dueDate', 'reviewAt'].some((name) => Object.prototype.hasOwnProperty.call(value.candidate, name) && !finiteDate((value.candidate as Record<string, unknown>)[name]))
        || (value.candidate.relativeStartOffset !== undefined && (!record(value.candidate.relativeStartOffset)
            || !exact(value.candidate.relativeStartOffset, ['amount', 'unit'])
            || !same(normalizeRelativeStartOffset(value.candidate.relativeStartOffset), value.candidate.relativeStartOffset)))
        || (value.rruleUntilSourceToken !== undefined && !text(value.rruleUntilSourceToken, 100))
        || (value.rruleText !== undefined && !text(value.rruleText, 2000))) return false;
    if (value.until === null) return true;
    if (!record(value.until) || !hasOnly(value.until, ['normalized', 'comparison'], ['rruleUntilToken'])
        || !finiteDate(value.until.normalized) || (value.until.rruleUntilToken !== undefined && !text(value.until.rruleUntilToken, 100))) return false;
    const part = value.until.comparison;
    if (part === null) return true;
    if (!record(part) || !frozenInstant(part.candidate)) return false;
    return part.kind === 'local-day'
        ? exact(part, ['kind', 'candidate', 'candidateDay', 'untilDay'])
            && typeof part.candidateDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(part.candidateDay)
            && typeof part.untilDay === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(part.untilDay)
        : part.kind === 'epoch' && exact(part, ['kind', 'candidate', 'untilInstant', 'candidateMs', 'untilMs'])
            && frozenInstant(part.untilInstant) && typeof part.candidateMs === 'number' && Number.isFinite(part.candidateMs)
            && typeof part.untilMs === 'number' && Number.isFinite(part.untilMs);
};
const relevantSettings = (settings: AppData['settings']): AppData['settings'] => JSON.parse(JSON.stringify({
    deviceId: settings.deviceId, filters: settings.filters, taskSortBy: settings.taskSortBy,
    features: { timeEstimates: settings.features?.timeEstimates },
    gtd: { autoArchiveDays: settings.gtd?.autoArchiveDays },
})) as AppData['settings'];

const moveSettings = (settings: AppData['settings'], source: MoveSource): AppData['settings'] => {
    if (source === 'reference') return relevantSettings(settings);
    if (source === 'project' || source === 'waiting' || source === 'someday' || SHOWN_SOURCES.includes(source)) return JSON.parse(JSON.stringify({ ...relevantSettings(settings),
        features: { timeEstimates: settings.features?.timeEstimates, priorities: settings.features?.priorities } })) as AppData['settings'];
    const value = relevantSettings(settings); delete value.filters;
    return JSON.parse(JSON.stringify({ ...value, features: { ...value.features, priorities: settings.features?.priorities } })) as AppData['settings'];
};

export const referenceTasksMoveScope = (request: MoveRequest,
    data: Pick<AppData, 'tasks' | 'projects' | 'sections' | 'areas' | 'settings'>): NativeReferenceTasksMoveScope => {
    if ('source' in request && request.source === 'project') {
        const project = data.projects.find(row => row.id === request.params.projectId);
        const tags = new Set((project?.tagIds ?? []).map(tag => tag.toLowerCase()));
        const selected = new Set(request.taskIds), sections = buildEntityMap(data.sections);
        const shown = data.tasks.filter(row => selected.has(row.id) || row.projectId === request.params.projectId
            || row.status === 'reference' && (row.tags ?? []).some(tag => tags.has(tag.toLowerCase())));
        const shownIds = new Set(shown.map(row => row.id));
        const parents = new Set([request.params.projectId, ...shown.flatMap(row => [row.projectId,
            row.sectionId ? sections.get(row.sectionId)?.projectId : undefined].filter((id): id is string => Boolean(id)))]);
        const projectlessPeers = request.status === 'done' && shown.some(row => selected.has(row.id) && !row.projectId && row.recurrence);
        return { tasks: data.tasks.filter(row => selected.has(row.id) || shownIds.has(row.id) || Boolean(row.projectId && parents.has(row.projectId))
            || Boolean(!row.projectId && row.sectionId && parents.has(sections.get(row.sectionId)?.projectId ?? ''))
            || Boolean(projectlessPeers && !row.projectId)),
        projects: data.projects.filter(row => parents.has(row.id)), sections: data.sections.filter(row => parents.has(row.projectId)),
        areas: data.areas, settings: moveSettings(data.settings, 'project') };
    }
    const selected = new Set(request.taskIds);
    const bySection = buildEntityMap(data.sections);
    const normalizedProject = (row: Task) => typeof row.projectId === 'string' && row.projectId.trim() ? row.projectId : undefined;
    const kind = sourceOf(request);
    const peer = (row: Task) => STATUS_LIST_SOURCES.includes(kind) && row.status === kind;
    const sources = data.tasks.filter((row) => selected.has(row.id) || peer(row));
    const parentIds = new Set([...sources.flatMap((row) => {
        const parent = normalizedProject(row);
        const inferred = row.sectionId ? bySection.get(row.sectionId)?.projectId : undefined;
        return [...(parent ? [parent] : []), ...(inferred ? [inferred] : [])];
    }), ...(SHOWN_SOURCES.includes(kind) ? [] : readFilterState('filters' in request.params ? request.params.filters : undefined)?.projects ?? [])]);
    const selectedSections = new Set(sources.flatMap((row) => row.sectionId ? [row.sectionId] : []));
    const projectlessPeers = request.status === 'done' && sources.some((row) => !normalizedProject(row)
        && historyRowLoadProjection(row, row.updatedAt).recurrence);
    const tasks = data.tasks.filter((row) => selected.has(row.id) || peer(row) || (projectlessPeers && !normalizedProject(row))
        || Boolean(normalizedProject(row) && parentIds.has(normalizedProject(row)!))
        || Boolean(!normalizedProject(row) && row.sectionId && parentIds.has(bySection.get(row.sectionId)?.projectId ?? '')));
    const projects = data.projects.filter((row) => parentIds.has(row.id));
    const filters = kind === 'inbox' ? undefined : data.settings.filters as unknown;
    const filterIds = typeof filters === 'string' ? [filters] : record(filters)
        ? [filters.areaId, ...(['areaIds', 'excludedAreaIds', 'included', 'excluded'].flatMap((name) =>
            Array.isArray(filters[name]) ? filters[name] as unknown[] : []))].filter((id): id is string => typeof id === 'string') : [];
    const areaIds = new Set([...sources, ...projects].flatMap((row) => row.areaId ? [row.areaId] : []).concat(filterIds));
    return { tasks, projects, sections: data.sections.filter((row) => parentIds.has(row.projectId) || selectedSections.has(row.id)),
        areas: data.areas.filter((row) => areaIds.has(row.id)), settings: moveSettings(data.settings, sourceOf(request)) };
};
const rawScope = (scope: NativeReferenceTasksMoveScope): NativeReferenceTasksMoveScope | null => {
    const tasks = scope.tasks.map(rawReadTaskSnapshot); const projects = scope.projects.map(rawReadProjectSnapshot);
    return tasks.every((row) => row !== null) && projects.every((row) => row !== null)
        ? { ...scope, tasks: tasks as Task[], projects: projects as Project[], areas: scope.areas.map(rawReadAreaSnapshot) } : null;
};
const loadedProject = (project: Project): Project => {
    const values = projectToSqliteRow(project);
    return normalizeProjectLifecycleFields(projectFromSqliteRow(Object.fromEntries(
        PROJECT_SQLITE_COLUMNS.map((name, index) => [name, values[index]]))));
};

const requiredDates = (scope: NativeReferenceTasksMoveScope) => [...new Set(scope.tasks.flatMap((row) =>
    [row.startTime, row.dueDate, row.reviewAt].filter((value): value is string => typeof value === 'string')))].sort();
const statusListShownTasks = (request: NativeStatusListTasksMoveRequest, scope: NativeReferenceTasksMoveScope,
    tasks: Task[], allProjects: Project[], t: (name: string) => string): Task[] => {
    const projects = allProjects.filter((row) => !row.deletedAt);
    const areas = scope.areas.filter((row) => !row.deletedAt);
    const areaById = buildEntityMap(areas); const projectById = buildEntityMap(projects);
    const resolvedAreaFilter = resolveAreaFilterSelection(scope.settings.filters, areas);
    const visible = tasks.filter((row) => isTaskVisibleInArea(row, { areaById, projectById, resolvedAreaFilter }));
    if (request.source === 'waiting') {
        return buildWaitingViewModel({ tasks: visible, projects, resolvedAreaFilter, areaById, person: request.params.person ?? '', t }).tasks;
    }
    const someday = selectSomedayTasks(visible);
    const options = buildSomedayFilterOptions({ tasks: someday, projects, settings: scope.settings, t });
    const resolved = resolveListFilterState(readFilterState(request.params.filters)!, { visibility: options.visibility,
        retainTokens: options.retainTokens, retainProjects: options.retainProjects, getProjectLabel: options.getProjectLabel, t });
    return buildSomedayViewModel({ tasks: someday, projects, areaById, resolvedAreaFilter, settings: scope.settings,
        sortBy: request.params.sortBy ?? 'default', groupBy: request.params.groupBy ?? 'viewSection', showDetails: request.params.showDetails === true,
        criteria: resolved.criteria, searchQuery: resolved.searchQuery, filterChips: resolved.chips, t }).tasks;
};
const selectable = (request: MoveRequest, scope: NativeReferenceTasksMoveScope, at: string, temporal?: TaskLoadTemporalContext): Set<string> => {
    const kind = sourceOf(request);
    const t = (name: string) => name;
    const tasks = scope.tasks.map((row) => historyRowLoadProjection(row, at, temporal));
    const allProjects = scope.projects.map(loadedProject);
    if (kind === 'project') {
        const params = readProjectBulkParams(request.params);
        return new Set(params ? nativeProjectSelectableTasks({ ...scope, tasks, projects: allProjects }, params)
            .filter(row => !isStatusListTaskReadOnly(row, allProjects)).map(row => row.id) : []);
    }
    if (kind === 'review' || kind === 'contexts') return new Set(tasks.filter((row) => !isStatusListTaskReadOnly(row, allProjects)).map((row) => row.id));
    if (kind === 'waiting' || kind === 'someday') {
        const shown = statusListShownTasks(request as NativeStatusListTasksMoveRequest, scope, tasks, allProjects, t);
        return new Set(shown.filter((row) => !isStatusListTaskReadOnly(row, allProjects)).map((row) => row.id));
    }
    const projects = allProjects.filter((row) => !row.deletedAt && !row.purgedAt && row.status !== 'archived');
    const areas = scope.areas.filter((row) => !row.deletedAt);
    const selected = selectStatusListTasks({ kind, tasks, projects, allProjects,
        inboxAreaId: 'inboxAreaId' in request.params ? request.params.inboxAreaId : undefined,
        resolvedAreaFilter: resolveAreaFilterSelection(scope.settings.filters, areas),
        areaById: buildEntityMap(areas), includeArchivedProjects: 'includeArchivedProjects' in request.params ? request.params.includeArchivedProjects : undefined });
    const options = buildStatusListFilterOptions({ kind, tasks: selected, allProjects, settings: scope.settings, t });
    const resolved = resolveListFilterState(readFilterState('filters' in request.params ? request.params.filters : undefined)!, {
        visibility: options.visibility, ...(kind === 'reference' ? { retainProjects: options.retainProjects, getProjectLabel: options.getProjectLabel } : {}), t });
    const model = buildStatusListModel({ kind, tasks: selected, projects, areas, settings: scope.settings,
        groupBy: ('groupBy' in request.params ? request.params.groupBy as TaskGroupBy | undefined : undefined) ?? (kind === 'reference' ? REFERENCE_LIST_DEFAULT_GROUP_BY : 'none'), criteria: resolved.criteria,
        searchQuery: resolved.searchQuery, collapsedGroupIds: new Set('collapsedGroupIds' in request.params ? request.params.collapsedGroupIds ?? [] : []), t, now: new Date(at) });
    return new Set(model.items.flatMap((item) => item.type === 'task'
        && !isStatusListTaskReadOnly(item.task, allProjects) ? [item.task.id] : []));
};
const selectedSourcesMatch = (request: MoveRequest, scope: NativeReferenceTasksMoveScope, at: string, temporal?: TaskLoadTemporalContext): boolean => {
    const eligible = selectable(request, scope, at, temporal); const byId = buildEntityMap(scope.tasks);
    return request.taskIds.every((id) => { const row = byId.get(id); return row && (sourceOf(request) === 'project' || SHOWN_SOURCES.includes(sourceOf(request)) || row.status === sourceOf(request))
        && !row.deletedAt && !row.purgedAt && !isProjectedRecurringTaskId(id) && eligible.has(id)
        && taskRevisionOf(historyRowLoadProjection(row, at, temporal)) === request.taskRevisions[id]; });
};
const moveTemporal = (prepared: Pick<MovePrepared, 'request' | 'futureBoundary' | 'dates'>): TaskLoadTemporalContext | undefined =>
    sourceOf(prepared.request) === 'project'
        ? { futureBoundary: prepared.futureBoundary, dates: new Map(prepared.dates.map(row => [row.value, row])) } : undefined;

export const referenceTasksMoveEffect = (prepared: Pick<MovePrepared,
    'request' | 'scope' | 'deviceIdBefore' | 'deviceIdToInitialize' | 'updateAt' | 'futureBoundary' | 'dates' | 'recurrenceProjections' | 'allocatedIds'>,
    allocate = false): NativeReferenceTasksMovePrepared['effect'] | null => {
    const { request, scope } = prepared;
    const temporal = moveTemporal(prepared);
    const tasks = scope.tasks.map((row) => historyRowLoadProjection(row, prepared.updateAt, temporal));
    const projects = scope.projects.map(loadedProject);
    const preflight = prepareTaskBatchUpdatesForStore({ updatesList: request.taskIds.map((id) => ({ id, updates: { status: request.status } })),
        state: { _tasksById: buildEntityMap(tasks), _projectsById: buildEntityMap(projects), _allProjects: projects,
            _allSections: scope.sections, _allAreas: scope.areas, settings: scope.settings, persistenceFailure: null },
        futureBoundary: prepared.futureBoundary, futureDates: new Map(prepared.dates.map((row) => [row.value, row])), nowMs: Date.parse(prepared.updateAt) });
    if (!preflight.ok || preflight.optimisticRetryProjectIds.length) return null;
    let cursor = 0;
    const createId = () => {
        if (allocate) prepared.allocatedIds.push(generateUUID());
        const id = prepared.allocatedIds[cursor++];
        if (!id || !UUID.test(id)) throw new Error('Missing frozen identity');
        return id;
    };
    const planned = planTaskBatchUpdateEffects({ preparedUpdatesById: preflight.preparedUpdatesById, allTasks: tasks,
        allProjects: projects, allSections: scope.sections, now: prepared.updateAt,
        deviceId: prepared.deviceIdBefore ?? prepared.deviceIdToInitialize!, createId,
        recurrenceProjections: new Map(prepared.recurrenceProjections.map((row) => [row.id, row.projection])) });
    if (cursor !== prepared.allocatedIds.length || new Set(prepared.allocatedIds).size !== prepared.allocatedIds.length
        || planned.tasks.length !== tasks.length + planned.createdTasks.length) return null;
    const pairs = <T extends { id: string }>(raw: T[], loaded: T[], after: T[]): { before: T; after: T }[] => {
        const loadedById = buildEntityMap(loaded); const afterById = buildEntityMap(after);
        return raw.flatMap((before) => { const result = afterById.get(before.id);
            return !result ? [] : same(loadedById.get(before.id), result) ? [] : [{ before, after: result }]; });
    };
    return { tasks: pairs(scope.tasks, tasks, planned.tasks), createdTasks: planned.createdTasks,
        projects: pairs(scope.projects, projects, planned.projects), sections: pairs(scope.sections, scope.sections, planned.sections) };
};
export const readTasksMoveEnvelope = (input: unknown, family: MoveFamily): MoveEnvelope | null => {
    const envelope = detach<Record<string, unknown>>(input);
    if (!envelope || !exact(envelope, ['request', 'prepared']) || !record(envelope.prepared)) return null;
    const request = readFamilyMoveRequest(envelope.request, family); const raw = envelope.prepared;
    if (!request || !exact(raw, ['version', 'request', 'scope', 'effect', 'deviceIdBefore', 'deviceIdToInitialize', 'updateAt',
        'preparedLocalDay', 'preparedOffsetMinutes', 'boundaryOffsetMinutes', 'futureBoundary', 'dates', 'recurrenceProjections', 'allocatedIds', 'result'])
        || raw.version !== 1 || !same(raw.request, request) || !record(raw.scope)
        || !exact(raw.scope, ['tasks', 'projects', 'sections', 'areas', 'settings'])
        || !Array.isArray(raw.scope.tasks) || !raw.scope.tasks.every(validTask) || !unique(raw.scope.tasks)
        || !Array.isArray(raw.scope.projects) || !raw.scope.projects.every(validContextProject) || !unique(raw.scope.projects)
        || !Array.isArray(raw.scope.sections) || !raw.scope.sections.every((row) => record(row) && text(row.id, 500)
            && text(row.projectId, 500) && validSection(row, row.id, row.projectId)) || !unique(raw.scope.sections)
        || !Array.isArray(raw.scope.areas) || !raw.scope.areas.every(validArea) || !unique(raw.scope.areas)
        || !record(raw.scope.settings) || !same(moveSettings(raw.scope.settings, sourceOf(request)), raw.scope.settings)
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
            && validRecurrenceProjection(row.projection) && (request.status === 'done' || row.projection === null))
        || !Array.isArray(raw.allocatedIds) || !raw.allocatedIds.every((id) => typeof id === 'string' && UUID.test(id))
        || new Set(raw.allocatedIds).size !== raw.allocatedIds.length
        || !record(raw.result) || !exact(raw.result, ['count', 'status']) || raw.result.count !== request.taskIds.length || raw.result.status !== request.status) return null;
    try {
        const prepared = raw as unknown as MovePrepared;
        const expected = referenceTasksMoveEffect(prepared);
        return selectedSourcesMatch(request, prepared.scope, prepared.updateAt, moveTemporal(prepared))
            && (prepared.scope.settings.deviceId ?? null) === prepared.deviceIdBefore
            && same(referenceTasksMoveScope(request, prepared.scope), prepared.scope)
            && new Date(Date.parse(prepared.updateAt) - prepared.preparedOffsetMinutes * 60_000).toISOString().slice(0, 10) === prepared.preparedLocalDay
            && new Date(Date.parse(`${prepared.preparedLocalDay}T23:59:59.999Z`) + prepared.boundaryOffsetMinutes * 60_000).toISOString() === prepared.futureBoundary
            && same(requiredDates(prepared.scope), prepared.dates.map((row) => row.value))
            && expected && same(expected, prepared.effect)
            && request.taskIds.every((id) => expected.tasks.some((pair) => pair.before.id === id))
            && [...prepared.effect.tasks, ...prepared.effect.projects, ...prepared.effect.sections].every((pair) => record(pair) && exact(pair, ['before', 'after']))
            ? envelope as MoveEnvelope : null;
    } catch { return null; }
};

export const readReferenceTasksMoveEnvelope = (input: unknown): NativeReferenceTasksMoveEnvelope | null =>
    readTasksMoveEnvelope(input, 'reference') as NativeReferenceTasksMoveEnvelope | null;

export const referenceTasksMoveAuthorityMatches = (prepared: MovePrepared, data: AppData): boolean => {
    const current = rawScope(referenceTasksMoveScope(prepared.request, data));
    return Boolean(current && same(current, prepared.scope) && selectedSourcesMatch(prepared.request, current, prepared.updateAt, moveTemporal(prepared))
        && !data.tasks.some((row) => prepared.allocatedIds.includes(row.id))
        && same(referenceTasksMoveEffect({ ...prepared, scope: current }), prepared.effect));
};

export { detach as detachReferenceBatchJson,
    validRecurrenceProjection as validReferenceBatchRecurrenceProjection, readMoveRequest as readStatusBatchSelectionRequest,
    selectedSourcesMatch as statusBatchSourcesMatch, moveSettings as statusBatchSettings, rawScope as rawReferenceBatchScope,
    loadedProject as loadedReferenceBatchProject,
    requiredDates as requiredReferenceBatchDates,
    validTask as validReferenceBatchTask, validContextProject as validReferenceBatchProject,
    validArea as validReferenceBatchArea, relevantSettings as relevantReferenceBatchSettings };

referenceBatchModules.shared = { get historyRowLoadProjection() { return historyRowLoadProjection; },
    get NativeReceiptSqliteAdapter() { return NativeReceiptSqliteAdapter; } };
referenceBatchModules.move = (input) => {
    const prepared = input as NativeReferenceTasksMovePrepared;
    return {
        validateEnvelope: () => Boolean(readReferenceTasksMoveEnvelope({ request: prepared.request, prepared })),
        authorityMatches: (data) => referenceTasksMoveAuthorityMatches(prepared, data),
    };
};
