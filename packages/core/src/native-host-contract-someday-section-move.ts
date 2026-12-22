import type { NativeHostResult } from './native-host-contract';
import { detach, exact, iso, record } from './native-host-contract-project-shared';
import { isNativeJsonWithinBytes, readChecklist } from './native-host-contract-task-view';
import { revisionOf,  } from './native-request-receipts';
import { planSomedaySectionMove } from './someday-sections-model';
import { sameSectionDeleteJson } from './store-projects/section-actions';
import { nextRevision } from './sync-revision';
import { TASK_SYNC_FIELD_SCHEMA, taskToSqliteRow } from './task-sync-schema';
import type { Task, ViewSectionDefinition } from './types';
import { buildTaskViewSectionUndoUpdates, setTaskViewSectionId, sortViewSectionDefinitions } from './view-sections';

export type NativeSomedaySectionMoveRequest = {
    requestId: string; taskId: string; taskRevision: string; sectionId: string | null;
};
export type NativeSomedaySectionMoveUndoRequest = { requestId: string; moveRequestId: string };
export type NativeSomedaySectionMoveResult = { id: string; changed: boolean; sectionId: string | null };
type MapChange = { viewSectionIds: NonNullable<Task['viewSectionIds']> };
export type NativePreparedSomedaySectionMove = {
    version: 1; kind: 'move'; request: NativeSomedaySectionMoveRequest;
    before: Task; changes: MapChange;
    deviceId: string; sectionWitness: ViewSectionDefinition | null;
    result: NativeSomedaySectionMoveResult;
};
export type NativeSomedaySectionMoveEnvelope = { request: NativeSomedaySectionMoveRequest; prepared: NativePreparedSomedaySectionMove };
export type NativePreparedSomedaySectionMoveUndo = {
    version: 1; kind: 'undo'; request: NativeSomedaySectionMoveUndoRequest;
    move: NativeSomedaySectionMoveEnvelope;
    before: Task; changes: MapChange;
    deviceId: string; result: NativeSomedaySectionMoveResult;
};
export type NativeSomedaySectionMoveUndoEnvelope = {
    request: NativeSomedaySectionMoveUndoRequest; prepared: NativePreparedSomedaySectionMoveUndo;
};

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const LIMIT = 1_000_000;
const TASK_KEYS = new Set(TASK_SYNC_FIELD_SCHEMA.map((field) => field.name));
const fail = (code: 'INVALID_INPUT' | 'STALE_REVISION' | 'SAVE_FAILED', message: string): NativeHostResult<never> =>
    ({ ok: false, error: { code, message } });
const safeString = (value: unknown, max: number): value is string => {
    if (typeof value !== 'string' || value.length > max || value.includes('\0')) return false;
    for (let index = 0; index < value.length; index++) {
        const unit = value.charCodeAt(index);
        if (unit >= 0xd800 && unit <= 0xdbff) {
            if (index + 1 >= value.length || value.charCodeAt(++index) < 0xdc00 || value.charCodeAt(index) > 0xdfff) return false;
        } else if (unit >= 0xdc00 && unit <= 0xdfff) return false;
    }
    return true;
};
const nonempty = (value: unknown, max: number): value is string => safeString(value, max) && value.length > 0;
const safeJsonStrings = (value: unknown): boolean => {
    if (typeof value === 'string') return safeString(value, LIMIT);
    if (Array.isArray(value)) return value.every(safeJsonStrings);
    return !record(value) || Object.entries(value).every(([key, part]) => safeString(key, LIMIT) && safeJsonStrings(part));
};
const detached = <T>(value: unknown): T | null => {
    if (!isNativeJsonWithinBytes(value, LIMIT)) return null;
    const copy = detach<T>(value);
    return copy && safeJsonStrings(copy) ? copy : null;
};
const readMoveRequest = (value: unknown): NativeSomedaySectionMoveRequest | null => {
    const input = detached<Record<string, unknown>>(value);
    return input && exact(input, ['requestId', 'taskId', 'taskRevision', 'sectionId'])
        && typeof input.requestId === 'string' && UUID.test(input.requestId)
        && nonempty(input.taskId, 500) && nonempty(input.taskRevision, 200)
        && (input.sectionId === null || nonempty(input.sectionId, 500))
        ? input as NativeSomedaySectionMoveRequest : null;
};
const readUndoRequest = (value: unknown): NativeSomedaySectionMoveUndoRequest | null => {
    const input = detached<Record<string, unknown>>(value);
    return input && exact(input, ['requestId', 'moveRequestId'])
        && typeof input.requestId === 'string' && UUID.test(input.requestId)
        && typeof input.moveRequestId === 'string' && UUID.test(input.moveRequestId)
        && input.requestId !== input.moveRequestId
        ? input as NativeSomedaySectionMoveUndoRequest : null;
};
const selectedSection = (raw: readonly ViewSectionDefinition[], id: string): ViewSectionDefinition | null => {
    const matching = raw.filter((row) => record(row) && row.id === id);
    return matching.length === 1 && sortViewSectionDefinitions(raw).includes(matching[0]) ? matching[0] : null;
};
const validTaskField = (name: keyof Task, value: unknown): boolean => {
    if (value === undefined || value === null) return true;
    if (name === 'viewSectionIds') return validMap(value);
    if (name === 'checklist') return readChecklist(value, true) !== null;
    if (name === 'attachments') return Array.isArray(value) && value.every((item) => record(item)
        && nonempty(item.id, 500) && (item.kind === 'file' || item.kind === 'link')
        && safeString(item.title, LIMIT) && safeString(item.uri, LIMIT)
        && (item.createdAt === undefined || safeString(item.createdAt, LIMIT))
        && (item.updatedAt === undefined || safeString(item.updatedAt, LIMIT)));
    if (name === 'relativeStartOffset') return record(value);
    if (name === 'recurrence') return typeof value === 'string' || record(value);
    if (name === 'boardOrder') return typeof value === 'number' && Number.isFinite(value);
    const kind = TASK_SYNC_FIELD_SCHEMA.find((field) => field.name === name)?.cloudKit?.kind;
    switch (kind) {
        case 'boolean': return typeof value === 'boolean';
        case 'integer': return typeof value === 'number' && Number.isFinite(value);
        case 'string-array': return Array.isArray(value) && value.every((item) => safeString(item, LIMIT));
        case 'string':
        case 'date': return safeString(value, LIMIT);
        default: return true;
    }
};
const validTask = (value: unknown, id: string): value is Task => {
    if (!record(value) || Object.keys(value).some((key) => !TASK_KEYS.has(key as keyof Task))
        || value.id !== id || !nonempty(value.title, LIMIT) || value.status !== 'someday'
        || !iso(value.createdAt) || !iso(value.updatedAt)
        || (value.rev !== undefined && (!Number.isSafeInteger(value.rev) || (value.rev as number) < 0))
        || (value.revBy !== undefined && !safeString(value.revBy, 500))
        || value.deletedAt !== undefined || value.purgedAt !== undefined
        || Object.entries(value).some(([key, part]) => !validTaskField(key as keyof Task, part))
        || !Array.isArray(value.tags) || !Array.isArray(value.contexts)
        || (value.viewSectionIds !== undefined && !validMap(value.viewSectionIds))) return false;
    try { taskToSqliteRow(value as unknown as Task); return true; } catch { return false; }
};
const validMap = (value: unknown): value is NonNullable<Task['viewSectionIds']> => record(value)
    && Object.entries(value).every(([key, part]) => nonempty(key, 500) && nonempty(part, 500));
const moveChanges = (before: Task, sectionId: string | null): MapChange | null => {
    const planned = planSomedaySectionMove({ ids: [before.id], tasks: [before], destination: sectionId ?? undefined });
    return planned.updates.length === 1 && planned.updates[0].updates.viewSectionIds
        ? { viewSectionIds: planned.updates[0].updates.viewSectionIds } : null;
};
const undoChanges = (before: Task, move: NativeSomedaySectionMoveEnvelope): MapChange | null => {
    const previous = [{ id: before.id, sectionId: move.prepared.before.viewSectionIds?.someday }];
    const planned = buildTaskViewSectionUndoUpdates([before], 'someday', previous, move.request.sectionId ?? undefined);
    return planned.length === 1 && planned[0].updates.viewSectionIds
        ? { viewSectionIds: planned[0].updates.viewSectionIds } : null;
};
const readMoveEnvelope = (value: unknown): NativeSomedaySectionMoveEnvelope | null => {
    const envelope = detached<Record<string, unknown>>(value);
    if (!envelope || !exact(envelope, ['request', 'prepared']) || !record(envelope.prepared)) return null;
    const request = readMoveRequest(envelope.request);
    const raw = envelope.prepared;
    if (!request || !exact(raw, ['version', 'kind', 'request', 'before', 'changes', 'deviceId', 'sectionWitness', 'result'])
        || raw.version !== 1 || raw.kind !== 'move' || !sameSectionDeleteJson(raw.request, request)
        || !validTask(raw.before, request.taskId) || revisionOf(raw.before) !== request.taskRevision
        || !nonempty(raw.deviceId, 500) || !record(raw.changes)
        || !exact(raw.changes, ['viewSectionIds']) || !validMap(raw.changes.viewSectionIds)
        || !record(raw.result) || !exact(raw.result, ['id', 'changed', 'sectionId'])
        || raw.result.id !== request.taskId || raw.result.changed !== true
        || raw.result.sectionId !== request.sectionId) return null;
    if (request.sectionId === null ? raw.sectionWitness !== null
        : !record(raw.sectionWitness) || raw.sectionWitness.id !== request.sectionId
            || !selectedSection([raw.sectionWitness as unknown as ViewSectionDefinition], request.sectionId)) return null;
    const expected = moveChanges(raw.before, request.sectionId);
    return expected && sameSectionDeleteJson(raw.changes, expected)
        ? envelope as unknown as NativeSomedaySectionMoveEnvelope : null;
};
const readUndoEnvelope = (value: unknown): NativeSomedaySectionMoveUndoEnvelope | null => {
    const envelope = detached<Record<string, unknown>>(value);
    if (!envelope || !exact(envelope, ['request', 'prepared']) || !record(envelope.prepared)) return null;
    const request = readUndoRequest(envelope.request);
    const raw = envelope.prepared;
    const move = readMoveEnvelope(raw.move);
    if (!request || !exact(raw, ['version', 'kind', 'request', 'move', 'before', 'changes', 'deviceId', 'result'])
        || raw.version !== 1 || raw.kind !== 'undo' || !sameSectionDeleteJson(raw.request, request)
        || !move || !sameSectionDeleteJson(raw.move, move)
        || request.moveRequestId !== move.request.requestId
        || !validTask(raw.before, move.request.taskId) || (raw.before.rev ?? 0) < nextRevision(move.prepared.before.rev)
        || !nonempty(raw.deviceId, 500)
        || !record(raw.changes) || !exact(raw.changes, ['viewSectionIds']) || !validMap(raw.changes.viewSectionIds)
        || !record(raw.result) || !exact(raw.result, ['id', 'changed', 'sectionId'])
        || raw.result.id !== move.request.taskId || raw.result.changed !== true
        || raw.result.sectionId !== (move.prepared.before.viewSectionIds?.someday ?? null)) return null;
    const expected = undoChanges(raw.before, move);
    return expected && sameSectionDeleteJson(raw.changes, expected)
        ? envelope as unknown as NativeSomedaySectionMoveUndoEnvelope : null;
};

export const validatePreparedSomedaySectionMove = (value: unknown): NativeHostResult<NativeSomedaySectionMoveResult> => {
    const envelope = readMoveEnvelope(value);
    return envelope ? { ok: true, value: envelope.prepared.result }
        : fail('INVALID_INPUT', 'Prepared Someday section move is malformed');
};

export const validatePreparedSomedaySectionMoveUndo = (value: unknown): NativeHostResult<NativeSomedaySectionMoveResult> => {
    const envelope = readUndoEnvelope(value);
    return envelope ? { ok: true, value: envelope.prepared.result }
        : fail('INVALID_INPUT', 'Prepared Someday section Undo is malformed');
};

export function createSomedaySectionMoveMethods() {
    return {

    };
}

export type NativeSomedaySectionBulkMoveRequest = {
    requestId: string; taskIds: string[]; taskRevisions: Record<string, string>; sectionId: string | null;
};
export type NativeSomedaySectionBulkMoveResult = { taskIds: string[]; changed: boolean; sectionId: string | null };
export type NativeSomedaySectionBulkMoveUndoResult = { taskIds: string[]; changed: boolean };
type SectionMap = NonNullable<Task['viewSectionIds']>;
type BulkRow = { id: string; revision: string; before: SectionMap | null; after: SectionMap };
export type NativePreparedSomedaySectionBulkMove = {
    version: 1; kind: 'move'; request: NativeSomedaySectionBulkMoveRequest; rows: BulkRow[];
    deviceId: string; sectionWitness: ViewSectionDefinition | null; result: NativeSomedaySectionBulkMoveResult;
};
export type NativeSomedaySectionBulkMoveEnvelope = {
    request: NativeSomedaySectionBulkMoveRequest; prepared: NativePreparedSomedaySectionBulkMove;
};
export type NativePreparedSomedaySectionBulkMoveUndo = {
    version: 1; kind: 'undo'; request: NativeSomedaySectionMoveUndoRequest; move: NativeSomedaySectionBulkMoveEnvelope;
    rows: BulkRow[]; deviceId: string; result: NativeSomedaySectionBulkMoveUndoResult;
};
export type NativeSomedaySectionBulkMoveUndoEnvelope = {
    request: NativeSomedaySectionMoveUndoRequest; prepared: NativePreparedSomedaySectionBulkMoveUndo;
};

const BULK_TASKS = 10_000;
const BULK_MOVE_BYTES = 4_000_000;
const BULK_UNDO_BYTES = 8_100_000;
const bulkDetached = <T>(value: unknown, limit: number): T | null => {
    const valid = (item: unknown, depth: number): boolean => depth <= 24 && (item === null
        || typeof item === 'string' || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item))
        || (Array.isArray(item) && item.length <= 100_000 && item.every((part) => valid(part, depth + 1)))
        || (record(item) && [Object.prototype, null].includes(Object.getPrototypeOf(item))
            && Object.entries(item).every(([key, part]) => !['__proto__', 'constructor', 'prototype'].includes(key)
                && valid(part, depth + 1))));
    if (!isNativeJsonWithinBytes(value, limit) || !valid(value, 0)) return null;
    const copy = JSON.parse(JSON.stringify(value)) as T;
    return safeJsonStrings(copy) ? copy : null;
};
const somedayOf = (map: SectionMap | null | undefined): string | undefined => map?.someday || undefined;
const revOf = (revision: string): number | null => {
    const match = /^(\d{1,15}):/.exec(revision);
    return match ? Number(match[1]) : null;
};
const readBulkMoveRequest = (value: unknown): NativeSomedaySectionBulkMoveRequest | null => {
    const input = bulkDetached<Record<string, unknown>>(value, BULK_MOVE_BYTES);
    if (!input || !exact(input, ['requestId', 'taskIds', 'taskRevisions', 'sectionId'])
        || typeof input.requestId !== 'string' || !UUID.test(input.requestId)
        || !Array.isArray(input.taskIds) || !input.taskIds.length || input.taskIds.length > BULK_TASKS
        || !input.taskIds.every((id) => nonempty(id, 500)) || new Set(input.taskIds).size !== input.taskIds.length
        || !record(input.taskRevisions) || !exact(input.taskRevisions, input.taskIds as string[])
        || !Object.values(input.taskRevisions).every((revision) => nonempty(revision, 200))
        || !(input.sectionId === null || nonempty(input.sectionId, 500))) return null;
    return input as NativeSomedaySectionBulkMoveRequest;
};
const readBulkRows = (value: unknown, ids: readonly string[], moved: (row: BulkRow) => boolean,
    destination: (id: string) => string | undefined): BulkRow[] | null => {
    if (!Array.isArray(value) || !value.length || value.length > ids.length) return null;
    const order = new Map(ids.map((id, index) => [id, index]));
    let last = -1;
    for (const row of value) {
        if (!record(row) || !exact(row, ['id', 'revision', 'before', 'after']) || typeof row.id !== 'string'
            || (order.get(row.id) ?? -1) <= last || !nonempty(row.revision, 200) || revOf(row.revision) === null
            || !(row.before === null || validMap(row.before)) || !validMap(row.after)) return null;
        last = order.get(row.id)!;
        const typed = row as BulkRow;
        const target = destination(typed.id);
        if (!moved(typed) || somedayOf(typed.before) === target
            || !sameSectionDeleteJson(typed.after, setTaskViewSectionId(typed.before ?? undefined, 'someday', target))) return null;
    }
    return value as BulkRow[];
};
const readBulkMoveEnvelope = (value: unknown): NativeSomedaySectionBulkMoveEnvelope | null => {
    const envelope = bulkDetached<Record<string, unknown>>(value, BULK_MOVE_BYTES);
    if (!envelope || !exact(envelope, ['request', 'prepared']) || !record(envelope.prepared)) return null;
    const request = readBulkMoveRequest(envelope.request);
    const raw = envelope.prepared;
    if (!request || !exact(raw, ['version', 'kind', 'request', 'rows', 'deviceId', 'sectionWitness', 'result'])
        || raw.version !== 1 || raw.kind !== 'move' || !sameSectionDeleteJson(raw.request, request)
        || !nonempty(raw.deviceId, 500)) return null;
    const rows = readBulkRows(raw.rows, request.taskIds,
        (row) => request.taskRevisions[row.id] === row.revision, () => request.sectionId ?? undefined);
    if (!rows || !sameSectionDeleteJson(raw.result, { taskIds: rows.map((row) => row.id), changed: true, sectionId: request.sectionId }))
        return null;
    if (request.sectionId === null ? raw.sectionWitness !== null
        : !record(raw.sectionWitness) || raw.sectionWitness.id !== request.sectionId
            || !selectedSection([raw.sectionWitness as unknown as ViewSectionDefinition], request.sectionId)) return null;
    return envelope as unknown as NativeSomedaySectionBulkMoveEnvelope;
};
const readBulkUndoEnvelope = (value: unknown): NativeSomedaySectionBulkMoveUndoEnvelope | null => {
    const envelope = bulkDetached<Record<string, unknown>>(value, BULK_UNDO_BYTES);
    if (!envelope || !exact(envelope, ['request', 'prepared']) || !record(envelope.prepared)) return null;
    const request = readUndoRequest(envelope.request);
    const raw = envelope.prepared;
    const move = readBulkMoveEnvelope(raw.move);
    if (!request || !move || !exact(raw, ['version', 'kind', 'request', 'move', 'rows', 'deviceId', 'result'])
        || raw.version !== 1 || raw.kind !== 'undo' || !sameSectionDeleteJson(raw.request, request)
        || request.moveRequestId !== move.request.requestId || !nonempty(raw.deviceId, 500)) return null;
    const moved = new Map(move.prepared.rows.map((row) => [row.id, row]));
    const rows = readBulkRows(raw.rows, move.prepared.rows.map((row) => row.id),
        (row) => somedayOf(row.before) === (move.request.sectionId ?? undefined)
            && (revOf(row.revision) ?? 0) >= nextRevision(revOf(moved.get(row.id)!.revision)),
        (id) => somedayOf(moved.get(id)!.before));
    return rows && sameSectionDeleteJson(raw.result, { taskIds: rows.map((row) => row.id), changed: true })
        ? envelope as unknown as NativeSomedaySectionBulkMoveUndoEnvelope : null;
};

export const validatePreparedSomedaySectionBulkMove = (value: unknown): NativeHostResult<NativeSomedaySectionBulkMoveResult> => {
    const envelope = readBulkMoveEnvelope(value);
    return envelope ? { ok: true, value: envelope.prepared.result }
        : fail('INVALID_INPUT', 'Prepared Someday bulk section move is malformed');
};
export const validatePreparedSomedaySectionBulkMoveUndo = (value: unknown): NativeHostResult<NativeSomedaySectionBulkMoveUndoResult> => {
    const envelope = readBulkUndoEnvelope(value);
    return envelope ? { ok: true, value: envelope.prepared.result }
        : fail('INVALID_INPUT', 'Prepared Someday bulk section Undo is malformed');
};

export function createSomedaySectionBulkMoveMethods() {
    return {

    };
}
