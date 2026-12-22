import { nativeWidgetSourceTaskID,
    
    type NativeWidgetCompletionSource,  } from './native-widget-completion';
import { buildWidgetCompletionToken } from './widget-completion-token';
import type { NativeHostResult } from './native-host-contract';
import { useTaskStore } from './store';
import type { PreparedChecklistEffect, PreparedChecklistRawBefore, TaskStore } from './store-types';
import type { AppData, Area, ChecklistItem, Project, Section, Task } from './types';
import type { TaskDraft, TaskDraftField } from './task-draft';
import { createTaskDraft } from './task-draft';
import { applyTaskDraftPatch, buildTaskEditUpdatePatch, resolveTaskEditorBackdatedCompletion } from './task-editor-model';
import {
    nativeTaskDraftPatchValues, readNativeTaskDraftSaveRequest,
    getNativeTaskScheduleBase, validNativeTaskDraftBases, validNativeTaskDraftScheduleEffect, validRawTask, type NativeTaskDraftSaveRequest, type NativeTaskScheduleBase,
} from './native-host-contract-task-save';
import { isNativeJsonWithinBytes, readChecklist, toChecklist } from './native-host-contract-task-view';
import { buildResetTaskChecklistUpdates, planTaskUpdateEffects, prepareTaskUpdatesForStore, planSkippedRecurringOccurrence } from './store-tasks';
import { taskEditValuesEqual } from './json-value-equality';
import { createProjectOrderReserver, ensureDeviceId, getNextProjectOrder, getTaskOrder, nextRevision, buildTaskCompletionSource } from './store-helpers';
import { type NativeRequestReceipts } from './native-request-receipts';
import { countFocusedTasksBeforeBoundary, projectFocusDateValues, type FocusDateProjection } from './task-utils';
import { validFrozenFocusDate } from './native-host-contract-task-focus';
import { resolveRowFocusStarAction } from './focus-star';
import { normalizeFocusTaskLimit } from './focus-utils';
import { isSelectableProjectForTaskAssignment } from './project-utils';
import { type TaskMoveDestination } from './task-container-rules';
import { isStatusListTaskReadOnly } from './menu-views-model';
import { mergeNativeTaskLinkHalf, readNativeAttachments, type NativeTaskLinkHalf } from './native-host-contract-attachments';
import { mergeTaskDraftAttachments } from './attachment-editor-model';
import { canSkipRecurringTaskOccurrence, matchesAdvanceOneCalendarProjection,
    projectNextRecurringTask, type RecurrenceProjection } from './recurrence';
import { generateUUID } from './uuid';
import { translate, resolveI18nText } from './i18n';
import { isTaskActionable, isTaskCancelled, normalizeTaskForLoad, type TaskLoadTemporalContext } from './task-status';
import { normalizeProjectLifecycleFields } from './project-status';
import { mapSqliteTaskRow, rawReadTaskSnapshot, TASK_SQLITE_COLUMNS, taskToSqliteRow } from './sqlite-adapter';
import { isProjectedRecurringTaskId } from './recurrence';
import { taskCancellationRestoreFields } from './undo-task-cancellation';
import { isTaskEditorTimeSpentEnabled } from './task-editor-schedule';
import { hasTimeComponent } from './date';
import { normalizeRelativeStartOffset } from './task-relative-start';

export type NativeChecklistSaveRequest = NativeTaskDraftSaveRequest & {
    requestId: string;
    checklist: { base: ChecklistItem[]; value: ChecklistItem[] };
    intent?: 'cancel' | 'skip' | 'doneStatus' | 'referenceNext' | 'referenceStatus' | 'referenceComplete' | 'referenceBackdate' | 'referenceDestination' | 'doneCompletedAt' | 'archiveCompletedAt';
};
export type NativeChecklistResetRequest = { id: string; requestId: string; checklistBase: ChecklistItem[] };
export type NativeChecklistWriteRequest = NativeChecklistSaveRequest | NativeChecklistResetRequest;
export type NativeChecklistResult = { id: string } | {
    id: string; cancellation: { cancelledAt: string; undoEnabled: boolean; message: string; undoLabel: string };
} | {
    id: string; checklistBase: ChecklistItem[]; status: Task['status']; completedAt: string | null; isFocusedToday: boolean;
};
type Lists = { tasks: Task[]; projects: Project[]; sections: Section[]; areas: Area[] };
type Witness = {
    source: Task;
    lists: Lists;
    settings: AppData['settings'];
    preparedAt: string;
    preparedLocalDay: string;
    preparedOffsetMinutes: number;
    boundaryOffsetMinutes: number;
    futureBoundary: string;
    deviceIdBefore: string | null;
    deviceIdToInitialize: string | null;
    recurrenceProjection: RecurrenceProjection | null;
    completionSource?: 'currentDraft';
    calendarTimeZone?: string;
    ids: string[];

    directClears: string[];
    direct: Partial<Task>;
    focusCount: number;
    focusLimit: number;
    focusDates?: FocusDateProjection[];
    cancelMessage?: string;
    cancelUndoLabel?: string;
};
export type NativePreparedChecklistWrite = {
    version: 1;
    kind: 'save' | 'reset';
    request: NativeChecklistWriteRequest;
    witness: Witness;
    effect: PreparedChecklistEffect;
    result: NativeChecklistResult;
};
export type NativeChecklistPreparation = { kind: 'prepared'; prepared: NativePreparedChecklistWrite }
    | { kind: 'unchanged'; result: NativeChecklistResult };
export type NativeOwnedCompleteChecklistSaveRequest = Omit<NativeChecklistSaveRequest, 'intent' | 'attachments'> & {
    attachments: NativeTaskLinkHalf; intent?: 'cancel' | 'skip';
};
export type NativePreparedOwnedCompleteChecklistSave = Omit<NativePreparedChecklistWrite, 'version' | 'kind' | 'request'> & {
    version: 2; kind: 'save'; request: NativeOwnedCompleteChecklistSaveRequest; rawBefore: PreparedChecklistRawBefore;
};
export type NativeOwnedCompleteChecklistNoop = {
    version: 2; kind: 'noop'; request: NativeOwnedCompleteChecklistSaveRequest;
    witness: Witness; rawBefore: Task; result: { id: string };
};

type NativePreparedSelectedChecklistSave = Omit<NativePreparedOwnedCompleteChecklistSave, 'request'> & { request: NativeChecklistSaveRequest };
type SelectedChecklistProof = NativePreparedSelectedChecklistSave | NativeOwnedCompleteChecklistNoop;
export type NativeChecklistCancellationEnvelope = {
    request: NativeChecklistSaveRequest & { intent: 'cancel' };
    prepared: NativePreparedChecklistWrite;
};
export type NativeTaskCancellationUndoRequest = { requestId: string; cancelRequestId: string };
export type NativePreparedTaskCancellationUndo = {
    version: 1; kind: 'undo'; request: NativeTaskCancellationUndoRequest;
    cancel: NativeChecklistCancellationEnvelope;
    witness: Witness; effect: PreparedChecklistEffect; result: { id: string };
};
export type NativeTaskCancellationUndoEnvelope = {
    request: NativeTaskCancellationUndoRequest; prepared: NativePreparedTaskCancellationUndo;
};
export type NativeOwnedCompleteChecklistCancellation = {
    request: NativeOwnedCompleteChecklistSaveRequest & { intent: 'cancel' };
    prepared: NativePreparedOwnedCompleteChecklistSave;
};
export type NativePreparedOwnedCompleteCancellationUndo = Omit<NativePreparedTaskCancellationUndo, 'version' | 'cancel'> & {
    version: 2; cancel: unknown; rawBefore: PreparedChecklistRawBefore;
};
export type NativeOwnedCompleteCancellationUndoEnvelope = {
    request: NativeTaskCancellationUndoRequest; prepared: NativePreparedOwnedCompleteCancellationUndo;
};
export type NativeTaskCompletionRequest = { id: string; requestId: string; taskRevision: string; source?: 'reference' | 'board' | 'row' };

type NativeRowTaskCompletionRequest = NativeTaskCompletionRequest & { source: 'row' };

export type NativeRowTaskBackdateRequest = NativeRowTaskCompletionRequest & { completedAt: string; timeSpentText: string | null };
export type NativePreparedRowTaskBackdate = { version: 2; kind: 'rowBackdate'; request: NativeRowTaskBackdateRequest;
    rawBefore: PreparedChecklistRawBefore; checklist: NativePreparedSelectedChecklistSave; result: { id: string } };
export type NativeRowTaskBackdateEnvelope = { request: NativeRowTaskBackdateRequest; prepared: NativePreparedRowTaskBackdate };
export type NativeRowTaskFocusRequest = NativeRowTaskCompletionRequest & { focused: boolean };
export type NativeRowTaskFocusResult = { id: string; focused: boolean };
export type NativePreparedRowTaskFocus = { version: 2; kind: 'rowFocus'; request: NativeRowTaskFocusRequest;
    rawBefore: PreparedChecklistRawBefore; checklist: NativePreparedSelectedChecklistSave; result: NativeRowTaskFocusResult };
export type NativeRowTaskFocusEnvelope = { request: NativeRowTaskFocusRequest; prepared: NativePreparedRowTaskFocus };
export type NativeRowTaskFocusPreparation = { kind: 'noop'; result: NativeRowTaskFocusResult }
    | { kind: 'blocked'; result: { blocked: string; blockedTitle: string } }
    | { kind: 'prepared'; prepared: NativePreparedRowTaskFocus };
export type NativeRowTaskDatesRequest = NativeRowTaskCompletionRequest & { draft: TaskDraft; scheduleBase: NativeTaskScheduleBase };
export type NativePreparedRowTaskDates = { version: 2; kind: 'rowDates'; request: NativeRowTaskDatesRequest;
    rawBefore: PreparedChecklistRawBefore; checklist: NativePreparedSelectedChecklistSave; result: { id: string } };
export type NativeRowTaskDatesEnvelope = { request: NativeRowTaskDatesRequest; prepared: NativePreparedRowTaskDates };
export type NativeRowTaskDestinationRequest = NativeRowTaskCompletionRequest & { destination: TaskMoveDestination };
export type NativePreparedRowTaskDestination = { version: 2; kind: 'rowDestination'; request: NativeRowTaskDestinationRequest;
    rawBefore: PreparedChecklistRawBefore; checklist: NativePreparedSelectedChecklistSave; result: { id: string } };
export type NativeRowTaskDestinationEnvelope = { request: NativeRowTaskDestinationRequest; prepared: NativePreparedRowTaskDestination };
export type NativeRowTaskDestinationOptionsInput = NativeReferenceTaskDestinationOptionsInput;
export type NativeRowTaskDestinationOptions = NativeReferenceTaskDestinationOptions;

export type NativeReferenceTaskDestinationOptionsInput = {
    id: string; taskRevision: string; query: string; offset: number; limit: number;
};
export type NativeReferenceTaskDestinationOptions = NativeReferenceTaskDestinationOptionsInput & {
    version: 1; total: number; hasMore: boolean; nextOffset: number | null;
    choices: Array<{ kind: TaskMoveDestination['kind']; id: string; label: string; selected: boolean }>;
    labels: { title: string; search: string; projects: string; areas: string; cancel: string; more: string; retry: string; noMatches: string };
};
export type NativeDoneTaskStatus = 'inbox' | 'next' | 'waiting' | 'someday' | 'done' | 'reference';

const LIMIT_BYTES = 2_000_000;
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const DONE_STATUS_OPTIONS: readonly NativeDoneTaskStatus[] = ['inbox', 'next', 'waiting', 'someday', 'done', 'reference'];
const validCancelText = (value: unknown, maxLength: number): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= maxLength
    && value.trim() === value && Array.from(value).every((char) => {
        const code = char.charCodeAt(0);
        return code >= 32 && code !== 127;
    });
const isRecord = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const own = (value: object, key: string) => Object.prototype.hasOwnProperty.call(value, key);
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).length === keys.length && keys.every((key) => own(value, key));
const same = taskEditValuesEqual;
const fail = (code: 'INVALID_INPUT' | 'STALE_REVISION' | 'TASK_NOT_FOUND' | 'SAVE_FAILED', message: string): NativeHostResult<never> =>
    ({ ok: false, error: { code, message } });

const detach = <T>(value: T, limit = LIMIT_BYTES): T | null => {
    const safe = (item: unknown, depth: number): boolean => {
        if (depth > 30) return false;
        if (item === null || typeof item === 'string' || typeof item === 'boolean') return true;
        if (typeof item === 'number') return Number.isFinite(item);
        if (Array.isArray(item)) return item.length <= limit && item.every((entry) => safe(entry, depth + 1));
        return isRecord(item) && (Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null)
            && Object.keys(item).length <= 256 && Object.entries(item).every(([key, entry]) =>
                !['__proto__', 'prototype', 'constructor'].includes(key) && safe(entry, depth + 1));
    };
    if (!safe(value, 0)) return null;
    const encoded = JSON.stringify(value);
    return isNativeJsonWithinBytes(value, limit) ? JSON.parse(encoded) as T : null;
};
const isSave = (value: NativeChecklistWriteRequest): value is NativeChecklistSaveRequest => 'checklist' in value;
const readUndoRequest = (value: unknown): NativeTaskCancellationUndoRequest | null => {
    const input = detach(value);
    return isRecord(input) && exact(input, ['requestId', 'cancelRequestId'])
        && typeof input.requestId === 'string' && UUID.test(input.requestId)
        && typeof input.cancelRequestId === 'string' && UUID.test(input.cancelRequestId)
        && input.requestId !== input.cancelRequestId ? input as NativeTaskCancellationUndoRequest : null;
};
const compactRowFocusPeer = (row: Task): Task => ({
    id: row.id, title: '', status: row.status, createdAt: row.createdAt, updatedAt: row.createdAt, tags: [], contexts: [],
    ...Object.fromEntries(['projectId', 'sectionId', 'startTime', 'dueDate', 'reviewAt', 'order', 'orderNum', 'isFocusedToday', 'recurrence']
        .filter(field => row[field as keyof Task] !== undefined).map(field => [field, row[field as keyof Task]])),
});
const rowFocusAction = (witness: Witness) => resolveRowFocusStarAction(witness.source, {
    tasks: witness.lists.tasks, projects: witness.lists.projects, sections: witness.lists.sections,
    focusedCount: witness.focusCount, focusTaskLimit: witness.focusLimit, now: new Date(witness.preparedAt),
    endOfTodayIso: witness.futureBoundary, frozenDates: witnessDates(witness),
});
const rowDatesSource = (source: Task): boolean => ['inbox', 'next', 'waiting', 'someday'].includes(source.status);
const completionSaveRequest = (source: Task, requestId: string): NativeChecklistSaveRequest => ({
    id: source.id, requestId, base: { status: source.status }, patch: { status: 'done' },
    scheduleBase: getNativeTaskScheduleBase(source),
    checklist: { base: toChecklist(source.checklist), value: toChecklist(source.checklist) },
});
const rowDatesRelativeNominal = (source: Task, request: NativeChecklistSaveRequest, dates: ReadonlyMap<string, FocusDateProjection>) => {
    if (!own(request.patch, 'relativeStartOffset') || request.patch.relativeStartOffset == null) return null;
    const offset = normalizeRelativeStartOffset(request.patch.relativeStartOffset);
    if (!offset || !same(offset, normalizeRelativeStartOffset(source.relativeStartOffset))) throw new Error('Dates cannot change the relative link');
    const due = own(request.patch, 'dueDate') ? request.patch.dueDate || undefined : source.dueDate;
    const parsed = due && dates.get(due);
    if (!due || !parsed || parsed.parsedAt === null || parsed.parsedOffsetMinutes === null
        || !hasTimeComponent(due) && ['minute', 'hour'].includes(offset.unit)) throw new Error('Dates relative Due is invalid');
    const wall = new Date(parsed.parsedAt - parsed.parsedOffsetMinutes * 60_000);
    if (offset.unit === 'minute') wall.setUTCMinutes(wall.getUTCMinutes() + offset.amount);
    else if (offset.unit === 'hour') wall.setUTCHours(wall.getUTCHours() + offset.amount);
    else wall.setUTCDate(wall.getUTCDate() + offset.amount * (offset.unit === 'week' ? 7 : 1));
    const iso = wall.toISOString(), nominal = hasTimeComponent(due) ? iso.slice(0, -1) : iso.slice(0, 10);
    return { due, offset, nominal };
};
const rowDatesFrozenRelative = (source: Task, request: NativeChecklistSaveRequest, dates: ReadonlyMap<string, FocusDateProjection>) => {
    const link = rowDatesRelativeNominal(source, request, dates); if (!link) return null;
    const parsed = dates.get(link.nominal);
    if (!parsed || !validFrozenFocusDate(parsed) || parsed.parsedAt === null || parsed.parsedOffsetMinutes === null)
        throw new Error('Dates relative calendar projection is missing');
    const wall = new Date(parsed.parsedAt - parsed.parsedOffsetMinutes * 60_000).toISOString();
    const startTime = /(?:Z|[+-]\d{2}:?\d{2})$/.test(link.due) ? new Date(parsed.parsedAt).toISOString()
        : hasTimeComponent(link.due) ? wall.slice(0, 16) : wall.slice(0, 10);
    const requested = own(request.patch, 'startTime') ? request.patch.startTime || undefined : source.startTime;
    if (startTime !== requested) throw new Error('Dates linked Start is not bound to requested calendar result');
    return { startTime, relativeStartOffset: link.offset };
};
const rowDatesRescheduleParse = (value: string | undefined): { instant: number | null } | { nominal: string } => {
    if (!value) return { instant: null };
    if (/^[+-]?\d{4,6}(?:-\d{2}(?:-\d{2})?)?$/.test(value)
        || /(?:Z|[+-]\d{2}:?\d{2}|\b(?:GMT|UTC|EST|EDT|CST|CDT|MST|MDT|PST|PDT))$/i.test(value)) {
        const instant = Date.parse(value); return { instant: Number.isFinite(instant) ? instant : null };
    }
    const floating = /^\d{4}-\d{2}-\d{2}[T ]/.test(value);
    const wall = Date.parse(value + (floating ? 'Z' : ' GMT'));
    if (Number.isFinite(wall)) return { nominal: new Date(wall).toISOString().slice(0, -1) };
    if (!Number.isFinite(Date.parse(value))) return { instant: null };
    throw new Error('Dates reschedule parse cannot produce a bounded calendar proof');
};
const rowDatesFrozenDateParse = (value: string | undefined, dates: ReadonlyMap<string, FocusDateProjection>): number | null => {
    const parsed = rowDatesRescheduleParse(value); if ('instant' in parsed) return parsed.instant;
    const frozen = dates.get(parsed.nominal), raw = value && dates.get(value);
    if (!frozen || !validFrozenFocusDate(frozen) || frozen.parsedAt === null
        || raw && raw.parsedAt !== null && raw.parsedAt !== frozen.parsedAt)
        throw new Error('Dates reschedule parse is not bound to the raw Due');
    return frozen.parsedAt;
};
const rowDatesFrozenPushCount = (source: Task, request: NativeChecklistSaveRequest, dates: ReadonlyMap<string, FocusDateProjection>) => {
    const oldAt = rowDatesFrozenDateParse(source.dueDate, dates), nextAt = rowDatesFrozenDateParse(request.patch.dueDate || undefined, dates);
    return oldAt !== null && nextAt !== null && nextAt > oldAt ? (source.pushCount ?? 0) + 1 : source.pushCount;
};
const rowDatesFocusDates = (source: Task, request: NativeChecklistSaveRequest, values: string[]): FocusDateProjection[] => {
    const parseValues = own(request.patch, 'dueDate') ? [source.dueDate, request.patch.dueDate || undefined].flatMap(value => {
        const parsed = rowDatesRescheduleParse(value); return 'nominal' in parsed ? [parsed.nominal] : [];
    }) : [];
    const all = [...values, ...parseValues], initial = projectFocusDateValues(all);
    const link = rowDatesRelativeNominal(source, request, new Map(initial.map(row => [row.value, row])));
    if (!link) return initial;
    const records = projectFocusDateValues([...all, link.nominal]);
    const relative = rowDatesFrozenRelative(source, request, new Map(records.map(row => [row.value, row])));
    return relative ? projectFocusDateValues([...all, link.nominal, relative.startTime]) : records;
};
const isReferenceMenuRequest = (request: NativeChecklistWriteRequest): boolean =>
    isSave(request) && (request.intent === 'referenceStatus' || request.intent === 'referenceComplete' || request.intent === 'referenceBackdate' || request.intent === 'referenceDestination');
const isReferenceOperation = (request: NativeChecklistWriteRequest): boolean => isReferenceNextRequest(request) || isReferenceMenuRequest(request);
const referenceContainerReadOnly = (task: Task, lists: Pick<Lists, 'projects' | 'sections'>): boolean => {
    const section = task.sectionId ? lists.sections.find((row) => row.id === task.sectionId) : null;
    if (section?.deletedAt) return true;
    const ids = [task.projectId, section?.projectId].filter(Boolean);
    return lists.projects.some((row) => ids.includes(row.id) && (row.status === 'archived' || row.deletedAt || row.purgedAt));
};
const isHistoryRowRequest = (request: NativeChecklistWriteRequest | null | undefined): boolean =>
    request != null && isSave(request) && (request.intent === 'doneStatus' || request.intent === 'referenceNext' || request.intent === 'referenceStatus' || request.intent === 'referenceComplete' || request.intent === 'referenceBackdate' || request.intent === 'referenceDestination' || request.intent === 'doneCompletedAt' || request.intent === 'archiveCompletedAt');
const isReferenceNextRequest = (request: NativeChecklistWriteRequest): boolean =>
    isSave(request) && request.intent === 'referenceNext';
const hasPurgedReferenceParent = (task: Task, projects: readonly Project[]): boolean =>
    Boolean(task.projectId && projects.find((project) => project.id === task.projectId)?.purgedAt);
const isArchiveCompletedAtRequest = (request: NativeChecklistWriteRequest): boolean =>
    isSave(request) && request.intent === 'archiveCompletedAt';
const isArchiveCompletedAtSource = (task: Task): boolean => task.status === 'archived'
    && !task.deletedAt && !task.purgedAt && !isTaskCancelled(task) && !isProjectedRecurringTaskId(task.id);
const validHistoryRowSource = (task: Task, request: NativeChecklistWriteRequest): boolean =>
    isArchiveCompletedAtRequest(request) ? isArchiveCompletedAtSource(task)
        : task.status === (isReferenceOperation(request) ? 'reference' : 'done') && !isProjectedRecurringTaskId(task.id);
export const canCompleteNativeTask = (task: Task, projects: readonly Project[], readOnly = false): boolean =>
    !readOnly && !task.deletedAt && !task.purgedAt && isTaskActionable(task)
    && !isProjectedRecurringTaskId(task.id) && !isStatusListTaskReadOnly(task, projects);

const boardCompletionContainer = (task: Task, lists: { projects: readonly Project[]; sections: readonly Section[] }) => {
    const id = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 500;
    if (task.projectId != null && !id(task.projectId) || task.sectionId != null && !id(task.sectionId)) return null;
    const sections = task.sectionId ? lists.sections.filter(row => row.id === task.sectionId) : [];
    if (task.sectionId && (sections.length !== 1 || !id(sections[0].projectId)
        || sections[0].deletedAt != null && typeof sections[0].deletedAt !== 'string' || sections[0].deletedAt)) return null;
    const section = sections[0];
    if (task.projectId && section && task.projectId !== section.projectId) return null;
    const parentId = task.projectId ?? section?.projectId;
    const parents = parentId ? lists.projects.filter(row => row.id === parentId) : [];
    if (parentId && (parents.length !== 1 || !['active', 'waiting', 'someday'].includes(parents[0].status)
        || parents[0].deletedAt != null && typeof parents[0].deletedAt !== 'string'
        || parents[0].purgedAt != null && typeof parents[0].purgedAt !== 'string' || parents[0].deletedAt || parents[0].purgedAt)) return null;
    const parent = parents[0];
    return { section: section ? { id: section.id, projectId: section.projectId, deletedAt: section.deletedAt ?? null } : null,
        parent: parent ? { id: parent.id, status: parent.status, deletedAt: parent.deletedAt ?? null, purgedAt: parent.purgedAt ?? null } : null };
};
export const canCompleteNativeBoardTask = (task: Task, projects: readonly Project[], sections: readonly Section[], readOnly = false): boolean =>
    canCompleteNativeTask(task, projects, readOnly) && ['inbox', 'next', 'waiting', 'someday'].includes(task.status)
    && boardCompletionContainer(task, { projects, sections }) !== null;
export const canCancelNativeTask = (task: Task, projects: readonly Project[], readOnly = false): boolean =>
    !readOnly && !task.deletedAt && !task.purgedAt && isTaskActionable(task)
    && !isProjectedRecurringTaskId(task.id) && !isStatusListTaskReadOnly(task, projects);
export const canSkipNativeTaskOccurrence = (task: Task, projects: readonly Project[], readOnly = false): boolean =>
    !readOnly && !isProjectedRecurringTaskId(task.id) && !isStatusListTaskReadOnly(task, projects)
    && canSkipRecurringTaskOccurrence(task);
const draftRequest = (request: NativeChecklistSaveRequest): NativeTaskDraftSaveRequest => ({
    id: request.id, base: request.base, patch: request.patch, scheduleBase: request.scheduleBase,
    ...(request.recurrenceBase ? { recurrenceBase: request.recurrenceBase } : {}),
    ...(request.attachments ? { attachments: request.attachments } : {}),
});
const readRequest = (value: unknown, validateField: (field: TaskDraftField, value: unknown) => boolean): NativeChecklistWriteRequest | null => {
    const input = detach(value);
    if (!isRecord(input) || typeof input.id !== 'string' || !input.id.trim() || input.id.length > 500
        || typeof input.requestId !== 'string' || !UUID.test(input.requestId)) return null;
    if (!own(input, 'checklist')) {
        const checklistBase = readChecklist(input.checklistBase, true);
        return exact(input, ['id', 'requestId', 'checklistBase']) && checklistBase
            ? { id: input.id, requestId: input.requestId, checklistBase } : null;
    }
    if (!isRecord(input.checklist) || !exact(input.checklist, ['base', 'value'])) return null;
    const base = readChecklist(input.checklist.base, true);
    const selected = readChecklist(input.checklist.value, true);
    const bare = { id: input.id, base: input.base, patch: input.patch, scheduleBase: input.scheduleBase,
        ...(own(input, 'recurrenceBase') ? { recurrenceBase: input.recurrenceBase } : {}),
        ...(own(input, 'attachments') ? { attachments: input.attachments } : {}) };

    const fields = (input.intent === 'doneCompletedAt' || input.intent === 'archiveCompletedAt' || input.intent === 'referenceBackdate')
        ? (field: TaskDraftField, value: unknown) => field === 'completedAt'
            ? typeof value === 'string' && value.length <= 200
                && ((isRecord(input.base) && value === input.base.completedAt)
                    || resolveTaskEditorBackdatedCompletion({ completedAt: value }) !== null)
            : validateField(field, value)
        : validateField;
    const parsed = readNativeTaskDraftSaveRequest(bare, fields, true, false, true);
    if (!base || !selected || !parsed || (own(input, 'intent') && input.intent !== 'cancel' && input.intent !== 'skip' && input.intent !== 'doneStatus' && input.intent !== 'referenceNext' && input.intent !== 'referenceStatus' && input.intent !== 'referenceComplete' && input.intent !== 'referenceBackdate' && input.intent !== 'referenceDestination' && input.intent !== 'doneCompletedAt' && input.intent !== 'archiveCompletedAt')
        || !exact(input, ['id', 'requestId', 'base', 'patch', 'scheduleBase', 'checklist',
            ...(parsed.recurrenceBase ? ['recurrenceBase'] : []), ...(parsed.attachments ? ['attachments'] : []),
            ...(input.intent === 'cancel' || input.intent === 'skip' || input.intent === 'doneStatus' || input.intent === 'referenceNext' || input.intent === 'referenceStatus' || input.intent === 'referenceComplete' || input.intent === 'referenceBackdate' || input.intent === 'referenceDestination' || input.intent === 'doneCompletedAt' || input.intent === 'archiveCompletedAt' ? ['intent'] : [])])) return null;
    if (input.intent === 'doneStatus' && (!exact(parsed.base, ['status']) || parsed.base.status !== 'done'
        || !exact(parsed.patch, ['status']) || parsed.patch.status === 'done'
        || !DONE_STATUS_OPTIONS.includes(parsed.patch.status as NativeDoneTaskStatus)
        || parsed.recurrenceBase || parsed.attachments || !same(base, selected))) return null;
    if (input.intent === 'referenceNext' && (!exact(parsed.base, ['status']) || parsed.base.status !== 'reference'
        || !exact(parsed.patch, ['status']) || parsed.patch.status !== 'next'
        || parsed.recurrenceBase || parsed.attachments || !same(base, selected))) return null;
    if ((input.intent === 'referenceStatus' || input.intent === 'referenceComplete') && (!exact(parsed.base, ['status'])
        || parsed.base.status !== 'reference' || !exact(parsed.patch, ['status'])
        || !(input.intent === 'referenceComplete' ? parsed.patch.status === 'done' : ['inbox', 'waiting', 'someday'].includes(parsed.patch.status as string))
        || parsed.recurrenceBase || parsed.attachments || !same(base, selected))) return null;
    if ((input.intent === 'doneCompletedAt' || input.intent === 'archiveCompletedAt') && (!exact(parsed.base, ['completedAt'])
        || !exact(parsed.patch, ['completedAt']) || typeof parsed.patch.completedAt !== 'string'
        || !resolveTaskEditorBackdatedCompletion({ completedAt: parsed.patch.completedAt })
        || parsed.recurrenceBase || parsed.attachments || !same(base, selected))) return null;
    if (input.intent === 'referenceBackdate' && (!exact(parsed.base, ['status', 'completedAt', ...(own(parsed.patch, 'timeSpentMinutes') ? ['timeSpentMinutes'] : [])])
        || !exact(parsed.patch, ['status', 'completedAt', ...(own(parsed.patch, 'timeSpentMinutes') ? ['timeSpentMinutes'] : [])])
        || parsed.base.status !== 'reference' || parsed.patch.status !== 'done' || typeof parsed.patch.completedAt !== 'string'
        || !resolveTaskEditorBackdatedCompletion({ completedAt: parsed.patch.completedAt })
        || parsed.recurrenceBase || parsed.attachments || !same(base, selected))) return null;
    if (input.intent === 'referenceDestination' && (!exact(parsed.base, ['projectId', 'sectionId', 'areaId'])
        || !exact(parsed.patch, ['projectId', 'sectionId', 'areaId']) || parsed.recurrenceBase || parsed.attachments || !same(base, selected))) return null;
    return { ...parsed, requestId: input.requestId, checklist: { base, value: selected },
        ...(input.intent === 'cancel' || input.intent === 'skip' || input.intent === 'doneStatus' || input.intent === 'referenceNext' || input.intent === 'referenceStatus' || input.intent === 'referenceComplete' || input.intent === 'referenceBackdate' || input.intent === 'referenceDestination' || input.intent === 'doneCompletedAt' || input.intent === 'archiveCompletedAt' ? { intent: input.intent } : {}) };
};

type ChecklistSelection = {
    kind: 'ownedComplete' | 'rowQuickStatus' | 'rowBackdate' | 'rowDestination' | 'rowDates' | 'rowFocus';
    readRequest: typeof readRequest; mergeAttachments?: typeof mergeNativeTaskLinkHalf;
};
const ownedChecklistSelection: ChecklistSelection = {
    kind: 'ownedComplete',
    readRequest: (value, validateField) => {
        const input = detach(value, 8 * 1024 * 1024);
        if (!isRecord(input) || !exact(input, ['id', 'requestId', 'base', 'patch', 'scheduleBase', 'checklist', 'attachments',
            ...(own(input, 'recurrenceBase') ? ['recurrenceBase'] : []), ...(own(input, 'intent') ? ['intent'] : [])])
            || typeof input.requestId !== 'string' || input.requestId.length !== 36 || !UUID.test(input.requestId)
            || own(input, 'intent') && input.intent !== 'cancel' && input.intent !== 'skip'
            || !isRecord(input.checklist) || !exact(input.checklist, ['base', 'value'])
            || !isRecord(input.attachments) || !exact(input.attachments, ['base', 'value'])) return null;
        const base = readChecklist(input.checklist.base, true), selected = readChecklist(input.checklist.value, true);
        const attachmentBase = readNativeAttachments(input.attachments.base), attachments = readNativeAttachments(input.attachments.value);
        const bare = { id: input.id, base: input.base, patch: input.patch, scheduleBase: input.scheduleBase,
            ...(own(input, 'recurrenceBase') ? { recurrenceBase: input.recurrenceBase } : {}) };
        const parsed = readNativeTaskDraftSaveRequest(bare, validateField, true, true);
        return parsed && base && selected && attachmentBase && attachments ? { ...parsed, requestId: input.requestId,
            checklist: { base, value: selected }, attachments: { base: attachmentBase, value: attachments },
            ...(own(input, 'intent') ? { intent: input.intent as 'cancel' | 'skip' } : {}) } : null;
    },
    mergeAttachments: (stored, half) => readNativeAttachments(mergeTaskDraftAttachments(stored, half.base, half.value)),
};

const frozenRowSelection = (selection?: ChecklistSelection) => selection?.kind === 'rowQuickStatus' || selection?.kind === 'rowBackdate' || selection?.kind === 'rowDestination' || selection?.kind === 'rowDates' || selection?.kind === 'rowFocus';

const futureBoundary = (preparedAt: string) => {
    const end = new Date(preparedAt);
    end.setHours(23, 59, 59, 999);
    return end.toISOString();
};
const changedRows = <T extends { id: string }>(before: T[], after: T[]): Array<{ before: T | null; after: T }> => {
    const old = new Map(before.map((row) => [row.id, row]));
    return after.filter((row) => !same(old.get(row.id), row)).map((row) => ({ before: old.get(row.id) ?? null, after: row }));
};
const resetResult = (task: Task): NativeChecklistResult => ({ id: task.id,
    checklistBase: toChecklist(task.checklist), status: task.status,
    completedAt: task.completedAt ?? null, isFocusedToday: task.isFocusedToday === true });

const cleared = (value: Partial<Task>) => Object.keys(value).filter((key) => value[key as keyof Task] === undefined).sort();
const restoreClears = (value: Partial<Task>, fields: string[]): Partial<Task> => ({ ...value,
    ...Object.fromEntries(fields.map((field) => [field, undefined])) });
const validClears = (value: Partial<Task>, fields: string[]) => fields.every((field) =>
    typeof field === 'string' && field.length <= 100 && !own(value, field))
    && new Set(fields).size === fields.length;
const widgetCompletionInstant = (source: NativeWidgetCompletionSource, preparedAt: string): string | undefined =>
    source.createdAt > 0 && source.createdAt <= Date.parse(preparedAt) ? new Date(source.createdAt).toISOString() : undefined;
const directSaveUpdates = (source: Task, request: NativeChecklistSaveRequest, preparedAt?: string,
    selection?: ChecklistSelection, directCompletion = false, widgetSource?: NativeWidgetCompletionSource): Partial<Task> | null => {
    if (selection?.kind === 'rowFocus') return { isFocusedToday: request.patch.focusedToday, ...(own(request.patch, 'status') ? { status: request.patch.status } : {}) };
    if (selection?.kind === 'rowQuickStatus') return { status: request.patch.status };
    if (selection?.kind === 'rowDates') return Object.fromEntries(Object.entries(request.patch).map(([field, value]) => [field,
        field === 'relativeStartOffset' ? value ?? undefined : value || undefined]));
    if (selection?.kind === 'rowDestination') return {
        projectId: request.patch.projectId || undefined, sectionId: request.patch.sectionId || undefined, areaId: request.patch.areaId || undefined,
    };
    if (selection?.kind === 'rowBackdate') return { status: 'done', completedAt: request.patch.completedAt,
        ...(own(request.patch, 'timeSpentMinutes') ? { timeSpentMinutes: request.patch.timeSpentMinutes ?? undefined } : {}) };
    if (widgetSource) {
        if (nativeWidgetSourceTaskID(widgetSource) !== source.id || buildWidgetCompletionToken(source) !== widgetSource.token
            || !same(request, completionSaveRequest(source, widgetSource.actionId)) || !preparedAt) return null;
        const completedAt = widgetCompletionInstant(widgetSource, preparedAt);
        return { status: 'done', ...(completedAt ? { completedAt } : {}) };
    }
    if (directCompletion) return same(request, completionSaveRequest(source, request.requestId)) ? { status: 'done' } : null;
    if (request.intent === 'referenceDestination') return {
        projectId: request.patch.projectId || undefined, sectionId: request.patch.sectionId || undefined, areaId: request.patch.areaId || undefined,
    };
    if (request.intent === 'referenceBackdate') return { status: 'done', completedAt: request.patch.completedAt,
        ...(own(request.patch, 'timeSpentMinutes') ? { timeSpentMinutes: request.patch.timeSpentMinutes ?? undefined } : {}) };

    if (request.intent === 'doneStatus' || request.intent === 'referenceNext' || isReferenceMenuRequest(request)) return { status: request.patch.status };
    if (request.intent === 'doneCompletedAt' || request.intent === 'archiveCompletedAt') return { completedAt: request.patch.completedAt };
    const attachments = request.attachments
        ? (selection?.mergeAttachments ?? mergeNativeTaskLinkHalf)(source.attachments ?? [], request.attachments) : source.attachments;
    if (attachments === null) return null;
    const draft = applyTaskDraftPatch(createTaskDraft(source), nativeTaskDraftPatchValues(draftRequest(request)));

    const editSource = { ...source, checklist: toChecklist(source.checklist) };
    const updates = buildTaskEditUpdatePatch({ draft, checklist: toChecklist(request.checklist.value),
        attachments }, editSource);
    if (!updates) return null;
    if (request.attachments && !same(source.attachments ?? [], attachments)) updates.attachments = attachments;
    for (const field of ['startTime', 'dueDate', 'relativeStartOffset', 'reviewAt'] as const) {
        if (own(request.patch, field)) Object.assign(updates, { [field]: draft[field] || undefined });
    }
    if (request.intent === 'cancel') {
        if (!preparedAt) return null;
        Object.assign(updates, { status: 'archived', cancelledAt: preparedAt, completedAt: undefined });
    }
    return updates;
};
const temporal = new Set(['startTime', 'dueDate', 'relativeStartOffset', 'reviewAt']);
const directIsBound = (source: Task, request: NativeChecklistSaveRequest, witness: Witness, selection?: ChecklistSelection, directCompletion = false, widgetSource?: NativeWidgetCompletionSource): boolean => {
    const expected = directSaveUpdates(source, request, witness.preparedAt, selection, directCompletion, widgetSource);
    if (!expected || !validClears(witness.direct, witness.directClears)) return false;
    const frozen = restoreClears(witness.direct, witness.directClears);
    const names = new Set([...Object.keys(expected), ...Object.keys(frozen)]);
    for (const name of names) {
        if (selection?.kind === 'rowDates') {
            if (!same(expected[name as keyof Task], frozen[name as keyof Task]) || own(expected, name) !== own(frozen, name)) return false;
        } else if (temporal.has(name)) {
            if (!own(request.patch, name)
                && !(name === 'startTime' && (own(request.patch, 'dueDate') || own(request.patch, 'relativeStartOffset')))
                && !same(expected[name as keyof Task], frozen[name as keyof Task])) return false;
        } else if (!same(expected[name as keyof Task], frozen[name as keyof Task])
            || own(expected, name) !== own(frozen, name)) return false;
    }
    return true;
};
const deviceId = (witness: Witness) => witness.deviceIdBefore ?? witness.deviceIdToInitialize ?? 'native-noop-calculation';
const witnessDates = (witness: Witness) => witness.focusDates && new Map(witness.focusDates.map(row => [row.value, row]));
const witnessTemporal = (witness: Witness): TaskLoadTemporalContext | undefined => {
    const dates = witnessDates(witness);
    return dates && { futureBoundary: witness.futureBoundary, dates };
};
const effectResult = (kind: 'save' | 'reset', effect: PreparedChecklistEffect,
    request: NativeChecklistWriteRequest, witness: Witness): NativeChecklistResult => {
    const updated = effect.tasks.find((row) => row.after.id === effect.sourceBefore.id)?.after;
    if (!updated) throw new Error('Missing checklist source effect');
    if (kind === 'reset') return resetResult(updated);
    if (isSave(request) && request.intent === 'cancel') {
        if (updated.status !== 'archived' || updated.cancelledAt !== witness.preparedAt
            || !validCancelText(witness.cancelMessage, 512) || !validCancelText(witness.cancelUndoLabel, 80))
            throw new Error('Invalid cancellation effect');
        return { id: updated.id, cancellation: {
            cancelledAt: updated.cancelledAt,
            undoEnabled: witness.settings.undoNotificationsEnabled !== false,
            message: witness.cancelMessage,
            undoLabel: witness.cancelUndoLabel,
        } };
    }
    return { id: updated.id };
};

const plan = (kind: 'save' | 'reset', request: NativeChecklistWriteRequest, witness: Witness,
    allowIds = false, undo = false, selection?: ChecklistSelection, directCompletion = false, widgetSource?: NativeWidgetCompletionSource): {
    effect: PreparedChecklistEffect; result: NativeChecklistResult;
} => {
    const source = witness.source;
    const lists = witness.lists;
    const dates = frozenRowSelection(selection) ? witnessDates(witness) : undefined;
    let tasks: Task[];
    let projects: Project[];
    let sections: Section[];
    let recurringCandidate: Task | null = null;
    let recurringDuplicate: Task | null = null;
    let generated = 0;
    let direct: Partial<Task> = {};
    let referenceFillsFocusSlot = false;
    if (kind === 'save' && isSave(request)) {
        if ((selection || widgetSource) && !undo && !directIsBound(source, request, witness, selection, directCompletion, widgetSource)) throw new Error('Owned direct update is not bound');
        if ((request.intent === 'referenceBackdate' || selection?.kind === 'rowBackdate')
            && isTaskEditorTimeSpentEnabled(witness.settings) !== own(request.patch, 'timeSpentMinutes'))
            throw new Error('Reference completion minutes feature changed');
        direct = restoreClears(witness.direct, witness.directClears);
        if (selection?.kind === 'rowFocus') {
            const action = rowFocusAction(witness);
            if (!rowDatesSource(source) || source.isFocusedToday === direct.isFocusedToday || !action.canToggle
                || !same(action.patch, direct) || witness.focusLimit !== normalizeFocusTaskLimit(witness.settings.gtd?.focusTaskLimit)
                || witness.focusCount !== countFocusedTasksBeforeBoundary(lists.tasks, witness.futureBoundary, dates))
                throw new Error('Row Focus is not bound to current eligibility');
        }
        const prepared = prepareTaskUpdatesForStore({ task: source, updates: direct,
            allProjects: lists.projects, allSections: lists.sections, allAreas: lists.areas,
            settings: witness.settings, futureBoundary: witness.futureBoundary,
            futureDates: dates,
            nowMs: Date.parse(witness.preparedAt), reserveProjectOrder: !directCompletion,
            projectOrderReserver: directCompletion || request.intent === 'referenceDestination' || selection?.kind === 'rowDestination' ? undefined : createProjectOrderReserver(lists.tasks) });
        if (!prepared.ok) throw new Error(prepared.error);
        if (selection?.kind === 'rowQuickStatus') {
            if (witness.focusLimit !== normalizeFocusTaskLimit(witness.settings.gtd?.focusTaskLimit))
                throw new Error('Row Focus limit is not bound to settings');
            referenceFillsFocusSlot = countFocusedTasksBeforeBoundary([source], witness.futureBoundary, dates) === 0
                && countFocusedTasksBeforeBoundary([{ ...source, ...prepared.updates }], witness.futureBoundary, dates) === 1;
            if (referenceFillsFocusSlot && witness.focusCount >= witness.focusLimit)
                throw new Error(`Focus limit of ${witness.focusLimit} reached`);
        }
        if (isReferenceOperation(request)) {
            if (witness.focusLimit !== normalizeFocusTaskLimit(witness.settings.gtd?.focusTaskLimit))
                throw new Error('Reference Focus limit is not bound to settings');
            referenceFillsFocusSlot = countFocusedTasksBeforeBoundary([source], witness.futureBoundary) === 0
                && countFocusedTasksBeforeBoundary([{ ...source, ...prepared.updates }], witness.futureBoundary) === 1;
            if (referenceFillsFocusSlot && witness.focusCount >= witness.focusLimit)
                throw new Error(`Focus limit of ${witness.focusLimit} reached`);
        }
        const skip = request.intent === 'skip';
        if (skip && (!canSkipNativeTaskOccurrence(source, lists.projects)
            || !canSkipRecurringTaskOccurrence({ ...source, ...prepared.updates }))) {
            throw new Error('Task draft cannot skip an occurrence');
        }
        const createId = () => {
            let id = witness.ids[generated++];
            if (!id && allowIds && witness.ids.length < Math.floor(LIMIT_BYTES / 38)) {
                id = generateUUID();
                witness.ids.push(id);
            }
            if (!id) throw new Error('Missing frozen checklist child ID');
            return id;
        };
        const hasDraftUpdate = selection?.kind === 'rowDestination' ? true : selection && !skip ? Object.keys(direct).some((field) => !same(source[field as keyof Task], direct[field as keyof Task]))
            : !skip || Object.keys(direct).length > 0;
        if (allowIds && witness.completionSource === 'currentDraft') {
            witness.recurrenceProjection = projectNextRecurringTask(
                buildTaskCompletionSource(source, prepared.updates, 'currentDraft'),
                prepared.updates.completedAt ?? witness.preparedAt);
        }
        const effects = hasDraftUpdate ? planTaskUpdateEffects({ task: source, preparedUpdates: prepared.updates,
            allTasks: lists.tasks, allProjects: lists.projects, allSections: lists.sections,
            now: witness.preparedAt, deviceId: deviceId(witness), createId,
            completionSource: witness.completionSource ?? 'saved',
            recurrenceProjection: !skip && prepared.updates.status === 'done' && source.status !== 'done'
                && source.status !== 'archived' ? witness.recurrenceProjection : undefined }) : null;
        if (effects && selection?.kind === 'rowDates') {
            const relative = rowDatesFrozenRelative(source, request, dates!);
            effects.updatedTask = { ...effects.updatedTask, ...(relative ?? {}),
                ...(own(request.patch, 'dueDate') ? { pushCount: rowDatesFrozenPushCount(source, request, dates!) } : {}) };
            effects.tasks = effects.tasks.map(row => row.id === source.id ? effects.updatedTask : row);
        }
        tasks = effects?.tasks ?? lists.tasks;
        projects = effects?.projects ?? lists.projects;
        sections = effects?.sections ?? lists.sections;
        recurringCandidate = effects?.recurringCandidateTask ?? null;
        recurringDuplicate = effects?.recurringDuplicateTask ?? null;
        if (skip) {
            const draftResolved = effects?.updatedTask ?? source;
            if (!canSkipRecurringTaskOccurrence(draftResolved)) throw new Error('Task draft cannot skip an occurrence');
            if (allowIds) witness.recurrenceProjection = projectNextRecurringTask(draftResolved, witness.preparedAt, true);
            if (!matchesAdvanceOneCalendarProjection(draftResolved, witness.preparedAt,
                witness.recurrenceProjection, witness.calendarTimeZone ?? '')) {
                throw new Error('Invalid frozen recurrence calendar step');
            }
            const skipped = planSkippedRecurringOccurrence({ task: draftResolved, allTasks: tasks,
                now: witness.preparedAt, deviceId: deviceId(witness),
                projection: witness.recurrenceProjection, createId });
            tasks = skipped.tasks;
            recurringCandidate = skipped.recurringCandidateTask;
            recurringDuplicate = skipped.recurringDuplicateTask;
        }
    } else if (kind === 'reset' && !isSave(request)) {
        const after: Task = { ...source, ...buildResetTaskChecklistUpdates(source),
            updatedAt: witness.preparedAt, rev: nextRevision(source.rev), revBy: deviceId(witness) };
        tasks = lists.tasks.map((task) => task.id === source.id ? after : task);
        projects = lists.projects;
        sections = lists.sections;
    } else throw new Error('Checklist request kind does not match');
    if (generated !== witness.ids.length) throw new Error('Unused checklist child IDs');
    const taskRows = changedRows(lists.tasks, tasks);
    const projectRows = changedRows(lists.projects, projects);
    const sectionRows = changedRows(lists.sections, sections);
    const reopened = projectRows.find((row) => row.before?.status === 'archived' && row.after.status === 'active');
    const sourceEffect = taskRows.find((row) => row.after.id === source.id)?.after;
    const unchanged = selection && !sourceEffect && !taskRows.length && !projectRows.length && !sectionRows.length
        && isSave(request) && !request.intent && witness.ids.length === 0;
    const afterSource = sourceEffect ?? (unchanged ? source : null);
    if (!afterSource) throw new Error('Checklist write has no task effect');
    const targetProject = afterSource.projectId ? lists.projects.find((project) => project.id === afterSource.projectId) ?? null : null;
    const selectedArea = afterSource.areaId ? lists.areas.find((area) => area.id === afterSource.areaId) ?? null : null;
    const orderProjectIds = Array.from(new Set(taskRows.filter((row) => row.after.projectId
        && (!row.before || row.after.order !== row.before.order || row.after.orderNum !== row.before.orderNum))
        .map((row) => row.after.projectId!)));
    const guards: PreparedChecklistEffect['guards'] = {
        selectedProject: targetProject && !projectRows.some((row) => row.after.id === targetProject.id) ? targetProject : null,
        selectedArea,
        taskOrders: orderProjectIds.map((projectId) => ({ projectId,
            max: (getNextProjectOrder(projectId, lists.tasks) ?? 0) - 1 })),
        reactivation: reopened ? { projectId: reopened.after.id,
            taskIds: lists.tasks.filter((task) => task.projectId === reopened.after.id).map((task) => task.id).sort(),
            sectionIds: lists.sections.filter((section) => section.projectId === reopened.after.id).map((section) => section.id).sort() } : null,
        recurringCandidate,
        recurringDuplicate,
        focusCount: referenceFillsFocusSlot || direct.isFocusedToday === true && source.isFocusedToday !== true ? witness.focusCount : null,
        focusLimit: referenceFillsFocusSlot || direct.isFocusedToday === true && source.isFocusedToday !== true ? witness.focusLimit : null,
        focusBoundary: referenceFillsFocusSlot || direct.isFocusedToday === true && source.isFocusedToday !== true ? witness.futureBoundary : null,
        autoArchiveDays: kind === 'save' && !isReferenceOperation(request) ? witness.settings.gtd?.autoArchiveDays ?? null : null,
    };
    const effect: PreparedChecklistEffect = { sourceBefore: source, tasks: taskRows,
        projects: projectRows, sections: sectionRows, deviceIdBefore: witness.deviceIdBefore,
        deviceIdToInitialize: witness.deviceIdToInitialize, guards };
    return { effect, result: undo || unchanged ? { id: source.id } : effectResult(kind, effect, request, witness) };
};

const reduceWitness = (witness: Witness, effect: PreparedChecklistEffect, state: Pick<TaskStore, '_allTasks' | '_allProjects' | '_allSections' | '_allAreas'>, reference = false, retainedContext?: Task, rowFocus = false): void => {
    const tasks = new Set<string>([
        witness.source.id,
        ...effect.tasks.flatMap((row) => [row.before?.id, row.after.id].filter((id): id is string => Boolean(id))),
        ...(effect.guards.reactivation?.taskIds ?? []),
        ...(effect.guards.recurringDuplicate ? [effect.guards.recurringDuplicate.id] : []),
    ]);
    for (const { projectId } of effect.guards.taskOrders) {
        const ranked = state._allTasks.filter((task) => task.projectId === projectId && !task.deletedAt)
            .sort((left, right) => (getTaskOrder(right) ?? -1) - (getTaskOrder(left) ?? -1));
        if (ranked[0]) tasks.add(ranked[0].id);
    }
    const exactTasks = new Set(tasks);
    if (rowFocus) for (const row of state._allTasks) if (!row.deletedAt && (row.isFocusedToday === true
        || witness.source.projectId && row.projectId === witness.source.projectId && rowDatesSource(row))) tasks.add(row.id);
    const projects = new Set<string>([
        ...effect.projects.flatMap((row) => [row.before?.id, row.after.id].filter((id): id is string => Boolean(id))),
        ...[witness.source.projectId, retainedContext?.projectId, effect.guards.selectedProject?.id, effect.guards.reactivation?.projectId,
            effect.tasks.find((row) => row.after.id === witness.source.id)?.after.projectId].filter((id): id is string => Boolean(id)),
    ]);
    const sections = new Set<string>([
        ...effect.sections.flatMap((row) => [row.before?.id, row.after.id].filter((id): id is string => Boolean(id))),
        ...effect.guards.reactivation?.sectionIds ?? [],
        ...[witness.source.sectionId, retainedContext?.sectionId, effect.tasks.find((row) => row.after.id === witness.source.id)?.after.sectionId]
            .filter((id): id is string => Boolean(id)),
    ]);
    if (rowFocus) for (const section of state._allSections) if (!section.deletedAt && section.projectId === witness.source.projectId) sections.add(section.id);
    if (reference) for (const section of state._allSections) if (sections.has(section.id)) projects.add(section.projectId);
    const areas = new Set<string>([witness.source.areaId, effect.guards.selectedArea?.id,
        effect.tasks.find((row) => row.after.id === witness.source.id)?.after.areaId]
        .filter((id): id is string => Boolean(id)));
    witness.lists = {
        tasks: state._allTasks.filter((row) => tasks.has(row.id)).map(row => rowFocus && !exactTasks.has(row.id) ? compactRowFocusPeer(row) : row),
        projects: state._allProjects.filter((row) => projects.has(row.id)),
        sections: state._allSections.filter((row) => sections.has(row.id)),
        areas: state._allAreas.filter((row) => areas.has(row.id)),
    };
};

const readChecklistPrepared = (
    input: unknown,
    validateField: (field: TaskDraftField, value: unknown) => boolean,
    selection?: ChecklistSelection,
    directCompletion = false,
    widgetSource?: NativeWidgetCompletionSource,
): NativePreparedChecklistWrite | SelectedChecklistProof | null => {
    const envelope = detach(input, selection ? 16 * 1024 * 1024 : LIMIT_BYTES);
    if (!isRecord(envelope) || !exact(envelope, ['request', 'prepared']) || !isRecord(envelope.prepared)) return null;
    const request = (selection?.readRequest ?? readRequest)(envelope.request, validateField);
    const raw = envelope.prepared;
    const noop = Boolean(selection && raw.kind === 'noop');
    if (!request || !exact(raw, ['version', 'kind', 'request', 'witness', 'result',
        ...(!noop ? ['effect'] : []), ...(selection ? ['rawBefore'] : [])])
        || raw.version !== (selection ? 2 : 1) || !(selection ? ['save', 'noop'] : ['save', 'reset']).includes(raw.kind as string)
        || !same(request, raw.request) || !isRecord(raw.witness) || !noop && !isRecord(raw.effect)
        || !isRecord(raw.result)) return null;
    const prepared = raw as unknown as NativePreparedChecklistWrite;
    const witness = prepared.witness, kind = noop ? 'save' : prepared.kind;
    if (kind !== (isSave(request) ? 'save' : 'reset')
        || !exact(witness as unknown as Record<string, unknown>, [
            'source', 'lists', 'settings', 'preparedAt', 'preparedLocalDay', 'preparedOffsetMinutes',
            'boundaryOffsetMinutes', 'futureBoundary', 'deviceIdBefore', 'deviceIdToInitialize',
            'recurrenceProjection', 'ids', 'directClears', 'direct', 'focusCount', 'focusLimit',
            ...(own(witness, 'completionSource') ? ['completionSource'] : []),
            ...(frozenRowSelection(selection) ? ['focusDates'] : []),
            ...(isSave(request) && request.intent === 'skip' ? ['calendarTimeZone'] : []),
            ...(isSave(request) && request.intent === 'cancel' ? ['cancelMessage', 'cancelUndoLabel'] : []),
        ]) || !isRecord(witness.source) || !isRecord(witness.lists) || !isRecord(witness.settings)
        || !exact(witness.lists, ['tasks', 'projects', 'sections', 'areas'])
        || !Array.isArray(witness.lists.tasks) || !Array.isArray(witness.lists.projects)
        || !Array.isArray(witness.lists.sections) || !Array.isArray(witness.lists.areas)
        || !witness.lists.tasks.every(isRecord) || !witness.lists.projects.every(isRecord)
        || !witness.lists.sections.every(isRecord) || !witness.lists.areas.every(isRecord)
        || !isRecord(witness.direct) || !Array.isArray(witness.directClears)
        || (own(witness, 'completionSource') && (witness.completionSource !== 'currentDraft'
            || !isSave(request) || request.patch.status !== 'done'
            || witness.source.status === 'done' || witness.source.status === 'archived'
            || request.intent && request.intent !== 'referenceComplete' && request.intent !== 'referenceBackdate'))
        || !validClears(witness.direct, witness.directClears)
        || !Array.isArray(witness.ids) || witness.ids.some((id) => typeof id !== 'string' || !UUID.test(id))
        || new Set(witness.ids).size !== witness.ids.length
        || witness.ids.some((id) => witness.lists.tasks.some((task) => task.id === id))
        || witness.source.id !== request.id || typeof witness.source.title !== 'string'
        || typeof witness.source.status !== 'string' || typeof witness.source.createdAt !== 'string'
        || typeof witness.source.updatedAt !== 'string' || witness.source.deletedAt || witness.source.purgedAt
        || !same(witness.lists.tasks.find((task) => task.id === request.id), witness.source)
        || (!isArchiveCompletedAtRequest(request) && isStatusListTaskReadOnly(witness.source, witness.lists.projects as Project[]))
        || (isReferenceOperation(request) && hasPurgedReferenceParent(witness.source, witness.lists.projects as Project[]))
        || (isReferenceMenuRequest(request) && referenceContainerReadOnly(witness.source, witness.lists))
        || typeof witness.preparedAt !== 'string' || !Number.isFinite(Date.parse(witness.preparedAt))
        || new Date(witness.preparedAt).toISOString() !== witness.preparedAt
        || typeof witness.preparedLocalDay !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(witness.preparedLocalDay)
        || !Number.isInteger(witness.preparedOffsetMinutes) || Math.abs(witness.preparedOffsetMinutes) > 840
        || !Number.isInteger(witness.boundaryOffsetMinutes) || Math.abs(witness.boundaryOffsetMinutes) > 840
        || new Date(Date.parse(witness.preparedAt) - witness.preparedOffsetMinutes * 60_000).toISOString().slice(0, 10)
            !== witness.preparedLocalDay
        || new Date(Date.parse(`${witness.preparedLocalDay}T23:59:59.999Z`)
            + witness.boundaryOffsetMinutes * 60_000).toISOString() !== witness.futureBoundary
        || witness.deviceIdBefore !== (witness.settings.deviceId ?? null)
        || (noop ? witness.deviceIdToInitialize !== null : witness.deviceIdBefore === null
            ? typeof witness.deviceIdToInitialize !== 'string' || !UUID.test(witness.deviceIdToInitialize)
            : witness.deviceIdToInitialize !== null)
        || !Number.isSafeInteger(witness.focusCount) || witness.focusCount < 0
        || !Number.isSafeInteger(witness.focusLimit) || witness.focusLimit < 1
        || (frozenRowSelection(selection) && (!Array.isArray(witness.focusDates)
            || witness.focusDates.length > 10_000 || !witness.focusDates.every(validFrozenFocusDate)
            || !same(witness.focusDates.map(row => row.value), [...new Set(witness.focusDates.map(row => row.value))].sort())
            || !witness.lists.tasks.every(row => [row.startTime, row.dueDate, row.reviewAt].every(value => !value
                || witness.focusDates?.some(date => date.value === value)))))
        || (isSave(request) && request.intent === 'cancel' && (!validCancelText(witness.cancelMessage, 512)
            || !validCancelText(witness.cancelUndoLabel, 80) || !canCancelNativeTask(witness.source,
                witness.lists.projects as Project[])
            || witness.recurrenceProjection !== null
            || (witness.settings.undoNotificationsEnabled !== undefined
                && typeof witness.settings.undoNotificationsEnabled !== 'boolean')))
        || (isSave(request) && request.intent === 'skip'
            && !canSkipNativeTaskOccurrence(witness.source, witness.lists.projects as Project[]))) return null;
    if (isSave(request)) {
        if (!validNativeTaskDraftBases(witness.source, draftRequest(request))
            || !same(toChecklist(witness.source.checklist), request.checklist.base)
            || !directIsBound(witness.source, request, witness, selection, directCompletion, widgetSource)
            || (isHistoryRowRequest(request) && !validHistoryRowSource(witness.source, request))
            || ((witness.source.status === 'reference' || request.patch.status === 'reference')
                && (request.patch.priority || request.patch.timeEstimate))) return null;
    } else if (!same(toChecklist(witness.source.checklist), request.checklistBase)
        || request.checklistBase.length === 0 || Object.keys(witness.direct).length > 0
        || witness.directClears.length > 0 || witness.ids.length > 0
        || witness.recurrenceProjection !== null) return null;
    try {
        const planned = plan(kind, request, witness, false, false, selection, directCompletion, widgetSource);
        if (noop) {
            if (!isSave(request) || request.intent || planned.effect.tasks.length || planned.effect.projects.length
                || planned.effect.sections.length || !validRawTask(raw.rawBefore, request.id)
                || !same(historyRowLoadProjection(raw.rawBefore, witness.preparedAt, frozenRowSelection(selection) ? witnessTemporal(witness) : undefined), witness.source)
                || !same(planned.result, prepared.result)) return null;
            return raw as unknown as NativeOwnedCompleteChecklistNoop;
        }
        if (isSave(request)) {
            const after = planned.effect.tasks.find((row) => row.after.id === request.id)?.after;
            if (!after || !isHistoryRowRequest(request) && !frozenRowSelection(selection)
                && !validNativeTaskDraftScheduleEffect(witness.source, draftRequest(request), after, validateField, 'store')) return null;
        }
        return same(planned.effect, prepared.effect) && same(planned.result, prepared.result)
            && (!selection || validOwnedChecklistRawBefore(raw.rawBefore, planned.effect, witness.preparedAt,
                frozenRowSelection(selection) ? witnessTemporal(witness) : undefined))
            ? raw as unknown as NativePreparedChecklistWrite | NativePreparedSelectedChecklistSave : null;
    } catch {
        return null;
    }
};
const readPrepared = (input: unknown, validateField: (field: TaskDraftField, value: unknown) => boolean, directCompletion = false): NativePreparedChecklistWrite | null =>
    readChecklistPrepared(input, validateField, undefined, directCompletion) as NativePreparedChecklistWrite | null;

export const historyRowLoadProjection = (task: Task, preparedAt: string, temporal?: TaskLoadTemporalContext): Task => {
    const values = taskToSqliteRow(task);
    const row = Object.fromEntries(TASK_SQLITE_COLUMNS.map((column, index) => [column, values[index]]));
    return normalizeTaskForLoad(mapSqliteTaskRow(row), preparedAt, temporal);
};

const readCancellation = (value: unknown,
    validateField: (field: TaskDraftField, value: unknown) => boolean): NativeChecklistCancellationEnvelope | null => {
    const envelope = detach(value);
    if (!isRecord(envelope) || !exact(envelope, ['request', 'prepared'])) return null;
    const prepared = readPrepared(envelope, validateField);
    return prepared && prepared.kind === 'save' && isSave(prepared.request)
        && prepared.request.intent === 'cancel' && isRecord(prepared.result)
        && 'cancellation' in prepared.result && isRecord(prepared.result.cancellation)
        ? envelope as NativeChecklistCancellationEnvelope : null;
};

const bindRawChecklistRows = (effect: PreparedChecklistEffect, data: AppData): PreparedChecklistRawBefore => ({
    tasks: effect.tasks.map((row) => ({ id: row.after.id, before: row.before === null ? null : (() => { const task = data.tasks.find((task) => task.id === row.after.id); return task ? rawReadTaskSnapshot(task) : null; })() })),
    projects: effect.projects.map((row) => ({ id: row.after.id, before: row.before === null ? null : data.projects.find((project) => project.id === row.after.id) ?? null })),
    sections: effect.sections.map((row) => ({ id: row.after.id, before: row.before === null ? null : data.sections?.find((section) => section.id === row.after.id) ?? null })),
});
const validOwnedChecklistRawBefore = (value: unknown, effect: PreparedChecklistEffect, at: string, temporal?: TaskLoadTemporalContext): value is PreparedChecklistRawBefore => {
    if (!isRecord(value) || !exact(value, ['tasks', 'projects', 'sections'])) return false;
    const binds = <T extends { id: string }>(raw: unknown, effects: Array<{ before: T | null; after: T }>,
        project: (value: unknown, id: string) => T | null): boolean => Array.isArray(raw) && raw.length === effects.length
        && new Set(raw.map((row) => isRecord(row) ? row.id : null)).size === raw.length
        && raw.every((row: unknown) => {
            if (!isRecord(row) || !exact(row, ['id', 'before']) || typeof row.id !== 'string') return false;
            const affected = effects.find((item) => item.after.id === row.id);
            if (!affected) return false;
            if (affected.before === null) return row.before === null;
            const before = project(row.before, row.id);
            return before !== null && same(before, affected.before);
        });
    return binds(value.tasks, effect.tasks, (row, id) => {
        if (!validRawTask(row, id)) return null;
        try { return historyRowLoadProjection(row, at, temporal); } catch { return null; }
    }) && binds(value.projects, effect.projects, (row, id) => isRecord(row) && row.id === id
        ? normalizeProjectLifecycleFields(row as unknown as Project) : null)
        && binds(value.sections, effect.sections, (row, id) => isRecord(row) && row.id === id ? row as unknown as Section : null);
};
const ownedChecklistState = (data: AppData, at: string): TaskStore => {
    const tasks = data.tasks.map((row) => historyRowLoadProjection(row, at));
    const projects = data.projects.map(normalizeProjectLifecycleFields), sections = data.sections ?? [], areas = data.areas ?? [];
    return { ...useTaskStore.getState(), _allTasks: tasks, tasks, _allProjects: projects, _allSections: sections, _allAreas: areas,
        _tasksById: new Map(tasks.map((row) => [row.id, row])), _projectsById: new Map(projects.map((row) => [row.id, row])),
        _sectionsById: new Map(sections.map((row) => [row.id, row])), _areasById: new Map(areas.map((row) => [row.id, row])), settings: data.settings };
};

const readCancellationUndoProof = (value: unknown,
    validateField: (field: TaskDraftField, value: unknown) => boolean,
    owned?: { cancel: NativeOwnedCompleteChecklistCancellation; identity: unknown }): NativeTaskCancellationUndoEnvelope | NativeOwnedCompleteCancellationUndoEnvelope | null => {
    const envelope = detach(value, owned ? 24 * 1024 * 1024 : LIMIT_BYTES);
    if (!isRecord(envelope) || !exact(envelope, ['request', 'prepared']) || !isRecord(envelope.prepared)) return null;
    const request = readUndoRequest(envelope.request);
    const raw = envelope.prepared;
    const cancel = owned?.cancel ?? readCancellation(raw.cancel, validateField);
    if (!request || !exact(raw, ['version', 'kind', 'request', 'cancel', 'witness', 'effect', 'result', ...(owned ? ['rawBefore'] : [])])
        || raw.version !== (owned ? 2 : 1) || raw.kind !== 'undo' || !same(raw.request, request)
        || !cancel || request.cancelRequestId !== cancel.request.requestId
        || !same(raw.cancel, owned ? owned.identity : cancel) || !isRecord(raw.witness) || !isRecord(raw.effect)
        || !isRecord(raw.result) || !exact(raw.result, ['id'])) return null;
    if (owned && (request.requestId.length !== 36 || request.cancelRequestId.length !== 36)) return null;
    const prepared = raw as unknown as NativePreparedTaskCancellationUndo;
    const witness = prepared.witness;
    const cancelled = cancel.prepared.effect.tasks.find((row) => row.after.id === cancel.request.id)?.after;
    if (!cancelled || !isRecord(witness.source) || !isRecord(witness.lists)
        || !exact(witness as unknown as Record<string, unknown>, [
            'source', 'lists', 'settings', 'preparedAt', 'preparedLocalDay', 'preparedOffsetMinutes',
            'boundaryOffsetMinutes', 'futureBoundary', 'deviceIdBefore', 'deviceIdToInitialize',
            'recurrenceProjection', 'ids', 'directClears', 'direct', 'focusCount', 'focusLimit',
        ]) || !exact(witness.lists, ['tasks', 'projects', 'sections', 'areas'])
        || !Array.isArray(witness.lists.tasks) || !Array.isArray(witness.lists.projects)
        || !Array.isArray(witness.lists.sections) || !Array.isArray(witness.lists.areas)
        || !isRecord(witness.settings) || !isRecord(witness.direct)
        || !Array.isArray(witness.directClears) || !validClears(witness.direct, witness.directClears)
        || !Array.isArray(witness.ids) || witness.ids.length !== 0 || witness.recurrenceProjection !== null
        || witness.source.id !== cancel.request.id || witness.source.deletedAt || witness.source.purgedAt
        || witness.source.status !== 'archived' || witness.source.cancelledAt !== cancelled.cancelledAt
        || (witness.source.rev ?? 0) < (cancelled.rev ?? 0)
        || isStatusListTaskReadOnly(witness.source, witness.lists.projects)
        || witness.lists.tasks.filter((row) => row.id === witness.source.id).length !== 1
        || !same(witness.lists.tasks.find((row) => row.id === witness.source.id), witness.source)
        || typeof witness.preparedAt !== 'string' || !Number.isFinite(Date.parse(witness.preparedAt))
        || new Date(witness.preparedAt).toISOString() !== witness.preparedAt
        || typeof witness.preparedLocalDay !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(witness.preparedLocalDay)
        || !Number.isInteger(witness.preparedOffsetMinutes) || Math.abs(witness.preparedOffsetMinutes) > 840
        || !Number.isInteger(witness.boundaryOffsetMinutes) || Math.abs(witness.boundaryOffsetMinutes) > 840
        || new Date(Date.parse(witness.preparedAt) - witness.preparedOffsetMinutes * 60_000).toISOString().slice(0, 10)
            !== witness.preparedLocalDay
        || new Date(Date.parse(`${witness.preparedLocalDay}T23:59:59.999Z`)
            + witness.boundaryOffsetMinutes * 60_000).toISOString() !== witness.futureBoundary
        || witness.deviceIdBefore !== (witness.settings.deviceId ?? null)
        || (witness.deviceIdBefore === null
            ? typeof witness.deviceIdToInitialize !== 'string' || !UUID.test(witness.deviceIdToInitialize)
            : witness.deviceIdToInitialize !== null)
        || !Number.isSafeInteger(witness.focusCount) || witness.focusCount < 0
        || !Number.isSafeInteger(witness.focusLimit) || witness.focusLimit < 1
        || !same(restoreClears(witness.direct, witness.directClears),
            taskCancellationRestoreFields(cancel.prepared.witness.source))
        || prepared.result.id !== witness.source.id) return null;
    try {
        const planned = plan('save', cancel.request, witness, false, true, owned ? ownedChecklistSelection : undefined);
        return same(planned.effect, prepared.effect) && same(planned.result, prepared.result)
            && (!owned || validOwnedChecklistRawBefore(raw.rawBefore, planned.effect, witness.preparedAt))
            ? envelope as NativeTaskCancellationUndoEnvelope | NativeOwnedCompleteCancellationUndoEnvelope : null;
    } catch { return null; }
};
const readPreparedUndo = (value: unknown, validateField: (field: TaskDraftField, value: unknown) => boolean): NativeTaskCancellationUndoEnvelope | null =>
    readCancellationUndoProof(value, validateField) as NativeTaskCancellationUndoEnvelope | null;

export type NativeTaskChecklistSaveDependencies = {
    readiness: () => NativeHostResult<null>;
    save: () => Promise<NativeHostResult<null>>;
    validateField: (field: TaskDraftField, value: unknown) => boolean;
    isReadOnly: (task: Task) => boolean;
    language: () => string;
    receipts: NativeRequestReceipts;
};
function createTaskChecklistSaveFactory(deps: NativeTaskChecklistSaveDependencies) {

    const prepareChecklist = (kind: 'save' | 'reset', input: unknown, selection?: ChecklistSelection,
        durable?: { data: AppData; at: string }, directCompletion = false, widgetSource?: NativeWidgetCompletionSource): NativeHostResult<NativeChecklistPreparation | { kind: 'prepared'; prepared: NativePreparedSelectedChecklistSave }
            | { kind: 'noop'; prepared: NativeOwnedCompleteChecklistNoop }> => {
        const ready = deps.readiness();
        if (!ready.ok) return ready;
        const request = (selection?.readRequest ?? readRequest)(input, deps.validateField);
        if (!request || kind !== (isSave(request) ? 'save' : 'reset')) {
            return fail('INVALID_INPUT', 'A bounded checklist request and lowercase UUID are required');
        }
        const state = durable ? ownedChecklistState(durable.data, durable.at) : useTaskStore.getState();
        const task = state._tasksById.get(request.id);
        if (!task || task.deletedAt || task.purgedAt) return fail('TASK_NOT_FOUND', 'Task not found');
        if (!isArchiveCompletedAtRequest(request) && (deps.isReadOnly(task) || isStatusListTaskReadOnly(task, state._allProjects))) {
            return fail('INVALID_INPUT', 'Task is read-only while its project is archived or deleted');
        }
        if (isReferenceOperation(request) && (hasPurgedReferenceParent(task, state._allProjects)
            || isReferenceMenuRequest(request) && referenceContainerReadOnly(task, { projects: state._allProjects, sections: state._allSections })))
            return fail('INVALID_INPUT', 'Reference task is read-only');
        if (isSave(request)) {
            if (isHistoryRowRequest(request) && !validHistoryRowSource(task, request))
                return fail('INVALID_INPUT', 'Only a saved Done row can change status');
            if (request.intent === 'cancel' && !canCancelNativeTask(task, state._allProjects, deps.isReadOnly(task)))
                return fail('INVALID_INPUT', 'Task cannot be cancelled');
            if (request.intent === 'skip' && !canSkipNativeTaskOccurrence(task, state._allProjects, deps.isReadOnly(task)))
                return fail('INVALID_INPUT', 'Task cannot skip an occurrence');
            if (!validNativeTaskDraftBases(task, draftRequest(request))
                || !same(toChecklist(task.checklist), request.checklist.base)) {
                return fail('STALE_REVISION', 'Task changed while editing');
            }
            if ((request.patch.status === 'reference' || task.status === 'reference')
                && (request.patch.priority || request.patch.timeEstimate)) {
                return fail('INVALID_INPUT', 'Reference task cannot set priority or time estimate');
            }
            if (request.patch.projectId && !state._allProjects.some((project) =>
                project.id === request.patch.projectId && isSelectableProjectForTaskAssignment(project))) {
                return fail('INVALID_INPUT', 'Project is not available');
            }
        } else {
            if (!same(toChecklist(task.checklist), request.checklistBase)) {
                return fail('STALE_REVISION', 'Checklist changed while editing');
            }
            if (request.checklistBase.length === 0) return { ok: true, value: { kind: 'unchanged', result: resetResult(task) } };
        }
        try {
            const preparedAt = durable?.at ?? new Date().toISOString();
            const boundary = futureBoundary(preparedAt);
            const focusTasks = selection?.kind === 'rowFocus' ? state._allTasks.filter(row => !row.deletedAt && (row.id === task.id || row.isFocusedToday === true || task.projectId && row.projectId === task.projectId && rowDatesSource(row))) : state._allTasks;
            const focusValues = frozenRowSelection(selection) ? focusTasks.flatMap(row => [row.startTime, row.dueDate, row.reviewAt].filter((value): value is string => Boolean(value))) : [];
            const focusDates = frozenRowSelection(selection)
                ? selection?.kind === 'rowDates' && isSave(request) ? rowDatesFocusDates(task, request, [...focusValues,
                    ...['startTime', 'dueDate'].flatMap(field => typeof request.patch[field as 'startTime' | 'dueDate'] === 'string' && request.patch[field as 'startTime' | 'dueDate'] ? [request.patch[field as 'startTime' | 'dueDate']!] : [])])
                    : projectFocusDateValues(focusValues)
                : undefined;
            const dates = focusDates && new Map(focusDates.map(row => [row.value, row]));
            const device = ensureDeviceId(state.settings);
            const direct = isSave(request) ? directSaveUpdates(task, request, preparedAt, selection, directCompletion, widgetSource) : {};
            if (!direct) return fail('INVALID_INPUT', 'Checklist edit cannot produce a task update');
            if (isSave(request) && request.intent === 'skip'
                && !canSkipRecurringTaskOccurrence({ ...task, ...direct })) {
                return fail('INVALID_INPUT', resolveI18nText(translate, 'task.skipOccurrenceSaveFirst'));
            }
            const source = JSON.parse(JSON.stringify(task)) as Task;
            const settings = JSON.parse(JSON.stringify({ deviceId: state.settings.deviceId,
                gtd: { autoArchiveDays: state.settings.gtd?.autoArchiveDays,
                    focusTaskLimit: state.settings.gtd?.focusTaskLimit,
                    ...(isSave(request) && (request.intent === 'referenceBackdate' || selection?.kind === 'rowBackdate')
                        ? { pomodoro: { linkTask: state.settings.gtd?.pomodoro?.linkTask } } : {}) },
                ...(isSave(request) && (request.intent === 'referenceBackdate' || selection?.kind === 'rowBackdate')
                    ? { features: { pomodoro: state.settings.features?.pomodoro } } : {}),
                ...(isSave(request) && request.intent === 'cancel'
                    ? { undoNotificationsEnabled: state.settings.undoNotificationsEnabled } : {}) })) as AppData['settings'];
            const cancelTranslator = isSave(request) && request.intent === 'cancel' ? translate : null;
            const witness: Witness = {
                source, lists: { tasks: state._allTasks, projects: state._allProjects,
                    sections: state._allSections, areas: state._allAreas },
                settings, preparedAt, futureBoundary: boundary,
                preparedOffsetMinutes: new Date(preparedAt).getTimezoneOffset(),
                boundaryOffsetMinutes: new Date(boundary).getTimezoneOffset(),
                preparedLocalDay: new Date(Date.parse(preparedAt) - new Date(preparedAt).getTimezoneOffset() * 60_000)
                    .toISOString().slice(0, 10),
                deviceIdBefore: state.settings.deviceId ?? null,
                deviceIdToInitialize: device.updated ? device.deviceId : null,
                recurrenceProjection: isSave(request) && (!request.intent || request.intent === 'referenceComplete' || request.intent === 'referenceBackdate') && request.patch.status === 'done' && task.status !== 'done'
                    && task.status !== 'archived' ? projectNextRecurringTask(task,
                        request.intent === 'referenceBackdate' || selection?.kind === 'rowBackdate' ? request.patch.completedAt!
                            : widgetSource ? widgetCompletionInstant(widgetSource, preparedAt) ?? preparedAt : preparedAt) : null,
                ...(isSave(request) && (!request.intent || request.intent === 'referenceComplete' || request.intent === 'referenceBackdate')
                    && request.patch.status === 'done' && task.status !== 'done' && task.status !== 'archived'
                    ? { completionSource: 'currentDraft' as const } : {}),
                ...(isSave(request) && request.intent === 'skip'
                    ? { calendarTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } : {}),
                ids: [], directClears: cleared(direct), direct: JSON.parse(JSON.stringify(direct)),
                focusCount: countFocusedTasksBeforeBoundary(state.tasks, boundary, dates),
                focusLimit: normalizeFocusTaskLimit(state.settings.gtd?.focusTaskLimit),
                ...(focusDates ? { focusDates } : {}),
                ...(cancelTranslator ? { cancelMessage: resolveI18nText(cancelTranslator, 'task.cancelledWithRestore'),
                    cancelUndoLabel: resolveI18nText(cancelTranslator, 'common.undo') } : {}),
            };
            let first = plan(kind, request, witness, true, false, selection, directCompletion, widgetSource);
            const noop = Boolean(selection && !first.effect.tasks.length && !first.effect.projects.length && !first.effect.sections.length);
            if (noop) {
                witness.deviceIdToInitialize = null;
                first = plan(kind, request, witness, false, false, selection, directCompletion, widgetSource);
            }
            reduceWitness(witness, first.effect, state, isReferenceMenuRequest(request) || directCompletion || selection?.kind === 'rowBackdate' || selection?.kind === 'rowDestination' || selection?.kind === 'rowDates' || selection?.kind === 'rowFocus', undefined, selection?.kind === 'rowFocus');
            const bounded = plan(kind, request, witness, false, false, selection, directCompletion, widgetSource);
            if (!same(first, bounded)) return fail('INVALID_INPUT', 'Checklist effect exceeds the bounded witness');
            const frozen = detach(JSON.parse(JSON.stringify({ version: selection ? 2 : 1, kind: noop ? 'noop' : kind, request, witness,
                ...(!noop ? { effect: bounded.effect } : {}), result: bounded.result,
                ...(selection && durable ? { rawBefore: noop
                    ? rawReadTaskSnapshot(durable.data.tasks.find((row) => row.id === request.id)!)
                    : bindRawChecklistRows(bounded.effect, durable.data) } : {}) })), selection ? 16 * 1024 * 1024 : LIMIT_BYTES);
            const checked = frozen && readChecklistPrepared({ request, prepared: frozen }, deps.validateField, selection, directCompletion, widgetSource);
            if (!checked) {
                return fail('INVALID_INPUT', 'Checklist effect cannot produce a valid prepared journal');
            }
            return { ok: true, value: noop ? { kind: 'noop', prepared: checked as NativeOwnedCompleteChecklistNoop }
                : { kind: 'prepared', prepared: checked as NativePreparedChecklistWrite } };
        } catch (error) {
            if ((isReferenceOperation(request) || selection?.kind === 'rowQuickStatus') && error instanceof Error && /^Focus limit of \d+ reached$/.test(error.message))
                return fail('INVALID_INPUT', error.message);
            return fail('INVALID_INPUT', 'Checklist could not be prepared');
        }
    };
    const prepare = (kind: 'save' | 'reset', input: unknown, retainInferredParent = false): NativeHostResult<NativeChecklistPreparation> =>
        prepareChecklist(kind, input, undefined, undefined, retainInferredParent) as NativeHostResult<NativeChecklistPreparation>;
    const commitEffect = async <T>(effect: PreparedChecklistEffect, result: T): Promise<NativeHostResult<T>> => {
        const applied = await useTaskStore.getState().commitPreparedChecklistEffect(effect);
        if (!applied.success) return fail('STALE_REVISION', applied.error ?? 'Prepared task change conflicts with current data');
        try {
            if (useTaskStore.getState().persistenceFailure) await useTaskStore.getState().retryPersistence();
        } catch (error) {
            return fail('SAVE_FAILED', error instanceof Error ? error.message : String(error));
        }
        const saved = await deps.save();
        return saved.ok ? { ok: true, value: result } : saved;
    };
    const widgetAuthority = {
    };
    const prepareCancellationUndo = (input: { request: NativeTaskCancellationUndoRequest; cancel: NativeChecklistCancellationEnvelope | NativeOwnedCompleteChecklistCancellation },
        owned?: { cancel: NativeOwnedCompleteChecklistCancellation; identity: unknown; data: AppData; at: string }): NativeHostResult<
            { kind: 'prepared'; prepared: NativePreparedTaskCancellationUndo | NativePreparedOwnedCompleteCancellationUndo }> => {
        const ready = deps.readiness();
        if (!ready.ok) return ready;
        const request = readUndoRequest(input?.request);
        const cancel = owned?.cancel ?? readCancellation(input?.cancel, deps.validateField);
        if (!request || !cancel || request.cancelRequestId !== cancel.request.requestId)
            return fail('INVALID_INPUT', 'A confirmed cancellation and new Undo UUID are required');
        const state = owned ? ownedChecklistState(owned.data, owned.at) : useTaskStore.getState();
        const matches = state._allTasks.filter((row) => row.id === cancel.request.id);
        const task = matches.length === 1 ? matches[0] : null;
        const cancelled = cancel.prepared.effect.tasks.find((row) => row.after.id === cancel.request.id)?.after;
        if (!task || !cancelled || task.deletedAt || task.purgedAt || task.status !== 'archived'
            || task.cancelledAt !== cancelled.cancelledAt
            || isStatusListTaskReadOnly(task, state._allProjects) || deps.isReadOnly(task))
            return fail('STALE_REVISION', 'Cancellation was superseded');
        try {
            const preparedAt = owned?.at ?? new Date().toISOString();
            const boundary = futureBoundary(preparedAt);
            const device = ensureDeviceId(state.settings);
            const direct = taskCancellationRestoreFields(cancel.prepared.witness.source);
            const witness: Witness = {
                source: JSON.parse(JSON.stringify(task)) as Task,
                lists: { tasks: state._allTasks, projects: state._allProjects,
                    sections: state._allSections, areas: state._allAreas },
                settings: JSON.parse(JSON.stringify({ deviceId: state.settings.deviceId,
                    gtd: { autoArchiveDays: state.settings.gtd?.autoArchiveDays,
                        focusTaskLimit: state.settings.gtd?.focusTaskLimit } })) as AppData['settings'],
                preparedAt, futureBoundary: boundary,
                preparedOffsetMinutes: new Date(preparedAt).getTimezoneOffset(),
                boundaryOffsetMinutes: new Date(boundary).getTimezoneOffset(),
                preparedLocalDay: new Date(Date.parse(preparedAt) - new Date(preparedAt).getTimezoneOffset() * 60_000)
                    .toISOString().slice(0, 10),
                deviceIdBefore: state.settings.deviceId ?? null,
                deviceIdToInitialize: device.updated ? device.deviceId : null,
                recurrenceProjection: null, ids: [], directClears: cleared(direct),
                direct: JSON.parse(JSON.stringify(direct)),
                focusCount: countFocusedTasksBeforeBoundary(state.tasks, boundary),
                focusLimit: normalizeFocusTaskLimit(state.settings.gtd?.focusTaskLimit),
            };
            const first = plan('save', cancel.request, witness, true, true, owned ? ownedChecklistSelection : undefined);
            if (witness.ids.length !== 0) return fail('INVALID_INPUT', 'Undo cannot create recurring tasks');
            reduceWitness(witness, first.effect, state);
            const bounded = plan('save', cancel.request, witness, false, true, owned ? ownedChecklistSelection : undefined);
            if (!same(first, bounded)) return fail('INVALID_INPUT', 'Undo effect exceeds the bounded witness');
            const prepared = detach(JSON.parse(JSON.stringify({ version: owned ? 2 : 1, kind: 'undo' as const, request, cancel: owned ? owned.identity : cancel, witness,
                effect: bounded.effect, result: bounded.result, ...(owned ? { rawBefore: bindRawChecklistRows(bounded.effect, owned.data) } : {}) })), owned ? 24 * 1024 * 1024 : LIMIT_BYTES);
            if (!prepared) return fail('INVALID_INPUT', 'Undo cannot produce a valid bounded journal');
            const checked = readCancellationUndoProof({ request, prepared }, deps.validateField, owned);
            return checked
                ? { ok: true, value: { kind: 'prepared', prepared: checked.prepared } }
                : fail('INVALID_INPUT', 'Undo cannot produce a valid bounded journal');
        } catch { return fail('INVALID_INPUT', 'Undo could not be prepared'); }
    };
    const ownedAuthority = {
        readRequest(input: unknown): NativeOwnedCompleteChecklistSaveRequest | null {
            const request = ownedChecklistSelection.readRequest(input, deps.validateField);
            return request && isSave(request) ? request as NativeOwnedCompleteChecklistSaveRequest : null;
        },

    };
    const publicMethods = {

        prepareTaskChecklistSave: (request: NativeChecklistSaveRequest): NativeHostResult<NativeChecklistPreparation> =>
            isHistoryRowRequest(request) ? fail('INVALID_INPUT', 'Done status requires its row request') : prepare('save', request),

        async commitPreparedTaskChecklistWrite(input: { request: NativeChecklistWriteRequest; prepared: NativePreparedChecklistWrite }): Promise<NativeHostResult<NativeChecklistResult>> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            const prepared = readPrepared(input, deps.validateField);
            if (!prepared || isHistoryRowRequest(prepared.request))
                return fail('INVALID_INPUT', 'Prepared checklist request or journal does not match');
            return commitEffect(prepared.effect, prepared.result);
        },
        prepareTaskCancellationUndo(input: { request: NativeTaskCancellationUndoRequest; cancel: NativeChecklistCancellationEnvelope }): NativeHostResult<
            { kind: 'prepared'; prepared: NativePreparedTaskCancellationUndo }> {
            return prepareCancellationUndo(input) as NativeHostResult<{ kind: 'prepared'; prepared: NativePreparedTaskCancellationUndo }>;
        },
        async commitPreparedTaskCancellationUndo(input: NativeTaskCancellationUndoEnvelope): Promise<NativeHostResult<{ id: string }>> {
            const envelope = readPreparedUndo(input, deps.validateField);
            if (!envelope) return fail('INVALID_INPUT', 'Prepared cancellation Undo is malformed');
            const ready = deps.readiness();
            return ready.ok ? commitEffect(envelope.prepared.effect, envelope.prepared.result) : ready;
        },
    };
    return { publicMethods, ownedAuthority, widgetAuthority };
}

export function createTaskChecklistSaveMethods(deps: NativeTaskChecklistSaveDependencies) {
    return createTaskChecklistSaveFactory(deps).publicMethods;
}

export function createNativeWidgetCompletionMethods(deps: NativeTaskChecklistSaveDependencies) {
    return createTaskChecklistSaveFactory(deps).widgetAuthority;
}
