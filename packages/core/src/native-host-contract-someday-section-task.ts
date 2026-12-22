import type { NativeHostResult } from './native-host-contract';
import { detach, exact, iso, record } from './native-host-contract-project-shared';
import { isNativeJsonWithinBytes } from './native-host-contract-task-view';
import { planSomedaySectionTaskAdd } from './someday-sections-model';
import { sameSectionDeleteJson, sameTaskSqliteRow } from './store-projects/section-actions';
import { buildNewTask } from './task-creation';
import type { Area, Task, ViewSectionDefinition } from './types';
import { sortViewSectionDefinitions } from './view-sections';

export type NativeSomedaySectionTaskRequest = { requestId: string; title: string; sectionId: string | null };
export type NativeSomedaySectionTaskResult = { id: string };
export type NativePreparedSomedaySectionTask = {
    version: 1;
    request: NativeSomedaySectionTaskRequest;
    task: Task;
    preparedAt: string;
    deviceId: string;
    selectedArea: { id: string } | null;
    sectionWitness: ViewSectionDefinition | null;
    result: NativeSomedaySectionTaskResult;
};
export type NativeSomedaySectionTaskEnvelope = {
    request: NativeSomedaySectionTaskRequest;
    prepared: NativePreparedSomedaySectionTask;
};

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const LIMIT = 1_000_000;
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
const safeText = (value: unknown, max: number): value is string => safeString(value, max) && value.length > 0;
const safeJsonStrings = (value: unknown): boolean => {
    if (typeof value === 'string') return safeString(value, LIMIT);
    if (Array.isArray(value)) return value.every(safeJsonStrings);
    return !record(value) || Object.entries(value).every(([key, part]) => safeString(key, LIMIT) && safeJsonStrings(part));
};
const readRequest = (input: unknown): NativeSomedaySectionTaskRequest | null => {
    if (!record(input) || !exact(input, ['requestId', 'title', 'sectionId'])
        || !isNativeJsonWithinBytes(input, LIMIT)) return null;
    const request = detach<NativeSomedaySectionTaskRequest>(input);
    return request && UUID.test(request.requestId) && safeText(request.title, 10_000)
        && Boolean(request.title.trim()) && (request.sectionId === null || safeText(request.sectionId, 500))
        ? request : null;
};
const selectedSection = (raw: readonly ViewSectionDefinition[], id: string): ViewSectionDefinition | null => {
    const matches = raw.filter((row) => record(row) && row.id === id);
    if (matches.length !== 1) return null;
    return sortViewSectionDefinitions(raw).includes(matches[0]) ? matches[0] : null;
};

const expectedTask = (prepared: NativePreparedSomedaySectionTask,
    taskReminderDefault: 'send' | 'skip' = prepared.task.suppressMindwtrReminders === true ? 'skip' : 'send'): Task | null => {
    const section = prepared.request.sectionId === null ? undefined : prepared.sectionWitness;
    const plan = planSomedaySectionTaskAdd({ title: prepared.request.title,
        sectionId: prepared.request.sectionId ?? undefined, stored: section ? [section] : [] });
    if (plan.kind !== 'add') return null;
    const built = buildNewTask({
        title: plan.title, initialTaskProps: { ...plan.props, areaId: prepared.selectedArea?.id },
        id: prepared.request.requestId, now: prepared.preparedAt, deviceId: prepared.deviceId,
        state: { settings: { taskReminderDefault }, _allProjects: [], _allSections: [],
            _allAreas: prepared.selectedArea ? [prepared.selectedArea as Area] : [] },
        tasks: [], focusedCount: 0, focusTaskLimit: 0, projectOrderReserver: () => undefined,
    });
    return built.ok ? built.task : null;
};

export function validatePreparedSomedaySectionTask(input: unknown): NativeHostResult<NativeSomedaySectionTaskResult> {
    const envelope = detach<NativeSomedaySectionTaskEnvelope>(input);
    if (!envelope || !isNativeJsonWithinBytes(envelope, LIMIT) || !safeJsonStrings(envelope)
        || !exact(envelope, ['request', 'prepared']) || !record(envelope.prepared))
        return fail('INVALID_INPUT', 'Prepared Someday task journal is malformed');
    const request = readRequest(envelope.request);
    const prepared = envelope.prepared;
    if (!request || !exact(prepared, ['version', 'request', 'task', 'preparedAt', 'deviceId',
        'selectedArea', 'sectionWitness', 'result']) || prepared.version !== 1
        || !sameSectionDeleteJson(prepared.request, request) || !iso(prepared.preparedAt)
        || !safeText(prepared.deviceId, 500) || !record(prepared.result)
        || !exact(prepared.result, ['id']) || prepared.result.id !== request.requestId
        || !record(prepared.task)) return fail('INVALID_INPUT', 'Prepared Someday task journal is malformed');
    if (prepared.selectedArea !== null && (!record(prepared.selectedArea)
        || !exact(prepared.selectedArea, ['id']) || !safeText(prepared.selectedArea.id, 500)))
        return fail('INVALID_INPUT', 'Prepared Someday task Area is malformed');
    if (request.sectionId === null ? prepared.sectionWitness !== null
        : !record(prepared.sectionWitness) || prepared.sectionWitness.id !== request.sectionId
            || !selectedSection([prepared.sectionWitness as ViewSectionDefinition], request.sectionId))
        return fail('INVALID_INPUT', 'Prepared Someday task section is malformed');
    try {
        const expected = expectedTask(prepared);
        return expected && sameSectionDeleteJson(prepared.task, expected)
            && sameTaskSqliteRow(prepared.task, expected)
            ? { ok: true, value: prepared.result }
            : fail('INVALID_INPUT', 'Prepared Someday task does not match its creation context');
    } catch {
        return fail('INVALID_INPUT', 'Prepared Someday task is malformed');
    }
}

export function createSomedaySectionTaskMethods() {
    return {

    };
}
