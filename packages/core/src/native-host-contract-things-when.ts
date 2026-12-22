import { hasTimeComponent, type DateFormattingConfig, getWeekStartsOnIndex, isLocaleDateDayFirst, safeParseDate } from './date';
import type { TranslateFn } from './i18n';
import { en } from './i18n/locales/en';
import type { NativeHostResult } from './native-host-contract';
import { fail, isObjectRecord } from './native-host-contract-menu-views';
import { isNativeJsonWithinBytes } from './native-json';
import { type NativeRequestReceipts, runStoreWrite, settleWrite, taskRevisionOf } from './native-request-receipts';
import { isProjectedRecurringTaskId } from './recurrence';
import { useTaskStore } from './store';
import { setTaskDraftField, type TaskDraft, toTaskDraftDateTimeLocalValue } from './task-draft';
import { formatTaskScheduleDisplay } from './task-schedule-display';
import { getTaskReminderPolicy } from './task-reminder-policy';
import { isThingsEveningPlaceholder, THINGS_EVENING_HOUR } from './things-evening';
import { getThingsDay, type ThingsMoveTask } from './things-lists';
import { getThingsWhenPatch, parseThingsWhen, suggestThingsWhen, type ThingsWhen } from './things-when';
import type { Task } from './types';

const id = (value: unknown): value is string => typeof value === 'string' && Boolean(value.trim()) && value.length <= 500;
const day = (value: unknown): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && getThingsDay(value) === value;

type Field = 'startTime' | 'dueDate';
export type NativeSchedule = { field: Field; value: ThingsWhen | { kind: 'clock'; day: string; time: string } | { kind: 'dateOnly'; day: string } };
export type NativeScheduleSave = { requestId: string } & (
    | { schedule: NativeSchedule; revisions: Record<string, string> }
    | { schedule: NativeSchedule; list: string; selectAll: unknown }
    | { undo: string }
);

type Choice = { field: Field; value: ThingsWhen | { kind: 'dateOnly'; day: string } };

export function readSchedule(raw: unknown): Choice | null {
    if (!isObjectRecord(raw) || Object.keys(raw).length !== 2 || !isObjectRecord(raw.value)) return null;
    const { field, value } = raw;
    if (field !== 'startTime' && field !== 'dueDate') return null;
    const size = Object.keys(value).length;
    if (size === 1 && value.kind === 'anytime') return { field, value: { kind: 'anytime' } };
    if (size === 2 && value.kind === 'day' && day(value.day)) return { field, value: { kind: 'day', day: value.day } };
    if (field === 'dueDate') return null;
    if (size === 2 && value.kind === 'dateOnly' && day(value.day)) return { field, value: { kind: 'dateOnly', day: value.day } };
    if (size === 1 && (value.kind === 'evening' || value.kind === 'someday')) return { field, value: { kind: value.kind } };
    if (value.kind === 'reminder' && size === 3 && day(value.day)) {
        const { reminderAt } = value;
        if (typeof reminderAt === 'string' && reminderAt.length <= 32 && safeParseDate(reminderAt)?.toISOString() === reminderAt
            && getThingsDay(reminderAt) === value.day) return { field, value: { kind: 'reminder', day: value.day, reminderAt } };
    }
    if (value.kind === 'clock' && size === 3 && day(value.day) && typeof value.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.time)) {
        const parsed = parseThingsWhen(value.day + ' ' + value.time, new Date());
        if (parsed?.kind === 'reminder' && parsed.day === value.day) return { field, value: parsed };
    }
    return null;
}

export function schedulePatch(task: ThingsMoveTask & Pick<Task, 'dueDate'>, schedule: Choice, now: Date): Partial<Task> | undefined {
    const { value } = schedule;
    if (schedule.field === 'dueDate') {
        const clock = hasTimeComponent(task.dueDate) ? toTaskDraftDateTimeLocalValue(task.dueDate).slice(10) : '';
        return { dueDate: value.kind === 'day' ? value.day + clock : undefined, relativeStartOffset: undefined };
    }
    const source = value.kind === 'evening' ? { ...task, reminderPolicy: getTaskReminderPolicy(task) } : task;
    const patch = value.kind === 'dateOnly'
        ? getThingsWhenPatch({ kind: 'day', day: value.day }, { ...task, startTime: undefined }, now)
        : getThingsWhenPatch(value, source, now, useTaskStore.getState().settings);
    if (!patch) return undefined;
    if (!['inbox', 'next', 'someday'].includes(task.status)) delete patch.status;
    return { ...patch, relativeStartOffset: undefined };
}

export function editThingsWhen(draft: TaskDraft, raw: unknown, now: Date): TaskDraft | null {
    const schedule = readSchedule(raw);
    if (!schedule) return null;
    const patch = schedulePatch({ ...draft, isFocusedToday: draft.focusedToday }, schedule, now);
    if (!patch) return null;
    let next = setTaskDraftField(draft, 'relativeStartOffset', undefined);
    next = setTaskDraftField(next, schedule.field, toTaskDraftDateTimeLocalValue(patch[schedule.field]));
    if (patch.status) next = setTaskDraftField(next, 'status', patch.status);
    if (patch.isFocusedToday === false) next = setTaskDraftField(next, 'focusedToday', false);
    if (patch.reminderPolicy) next = setTaskDraftField(next, 'reminderPolicy', patch.reminderPolicy);
    if (patch.startReminderLeadMinutes !== undefined) next = setTaskDraftField(next, 'startReminderLeadMinutes', patch.startReminderLeadMinutes);
    return next;
}

type Change = { id: string; updates: Partial<Task> };

export function createThingsWhenMethods(deps: {
    readiness: () => NativeHostResult<null>;
    receipts: NativeRequestReceipts;
    requestIdPattern: RegExp;
    revision: () => string;
    dateFormatting: () => DateFormattingConfig;
    t: () => TranslateFn;
    resolveScheduleSelection: (list: unknown, selectAll: unknown) => NativeHostResult<string[]>;
    isReadOnly: (task: Task) => boolean;
}) {
    let last: { requestId: string; revert: Change[]; revisions: string[] } | undefined;
    const editable = (key: string) => {
        const task = useTaskStore.getState()._tasksById.get(key);
        return task && !task.deletedAt && !task.purgedAt && !isProjectedRecurringTaskId(key) && !deps.isReadOnly(task) ? task : undefined;
    };
    return {
        getThingsDates(input: { taskId: string }) {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || !id(input.taskId) || Object.keys(input).length !== 1) return fail('INVALID_INPUT', 'A task is required');
            const task = editable(input.taskId);
            if (!task) return fail('TASK_NOT_FOUND', 'Task unavailable');
            return { ok: true as const, value: {
                revisions: { [task.id]: taskRevisionOf(task) }, status: task.status,
                startTime: toTaskDraftDateTimeLocalValue(task.startTime), dueDate: toTaskDraftDateTimeLocalValue(task.dueDate),
                evening: isThingsEveningPlaceholder(task),
            } };
        },

        getThingsWhen(input: { field: Field; query: string }) {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || Object.keys(input).length !== 2 || typeof input.query !== 'string' || input.query.length > 200
                || (input.field !== 'dueDate' && input.field !== 'startTime')) return fail('INVALID_INPUT', 'A date field and bounded query are required');
            const config = deps.dateFormatting();
            const dayFirst = config.dateFormat === 'dmy' || (config.dateFormat !== 'mdy' && config.dateFormat !== 'ymd' && isLocaleDateDayFirst(config.systemLocale));
            const now = new Date();
            const t = deps.t();
            const query = input.query.trim();
            const parsed = query && parseThingsWhen(query, now, dayFirst);
            const choices = !query ? [] : parsed ? [{ title: '', value: parsed }] : suggestThingsWhen(query, now);
            const suggestions = choices.filter(({ value }) => input.field === 'startTime' || value.kind === 'day').map(({ title, value }) => ({
                title: title || ('day' in value ? formatTaskScheduleDisplay({
                    value: value.kind === 'day' ? value.day : value.reminderAt, kind: 'start', relative: true, now, dateFormatting: config, t,
                })?.label ?? '' : en[value.kind === 'evening' ? 'things.evening' : value.kind === 'someday' ? 'things.someday' : 'things.anytime']),
                value,
            }));
            return { ok: true as const, value: { suggestions, today: getThingsDay(now), eveningFrom: `${THINGS_EVENING_HOUR}:00`, weekStart: getWeekStartsOnIndex(useTaskStore.getState().settings.weekStart) } };
        },

        async saveSchedule(input: NativeScheduleSave) {
            if (!id(input.requestId) || !deps.requestIdPattern.test(input.requestId) || !isNativeJsonWithinBytes(input)) {
                return fail('INVALID_INPUT', 'A request UUID and bounded selection are required');
            }
            const { requestId } = input;
            return deps.receipts.run<{ id: string; changed: boolean; undo?: string }>(requestId, JSON.stringify(['taskDatesSave', input]), async () => {
                const state = useTaskStore.getState();
                if ('undo' in input) {
                    if (Object.keys(input).length !== 2 || !id(input.undo) || !deps.requestIdPattern.test(input.undo)) return fail('INVALID_INPUT', 'A save UUID is required');
                    const saved = last;
                    if (!saved || saved.requestId !== input.undo || saved.revert.some(({ id }, index) => {
                        const task = editable(id);
                        return !task || taskRevisionOf(task) !== saved.revisions[index];
                    })) return fail('STALE_REVISION', 'The schedule changed since it was saved');
                    const written = await runStoreWrite(() => state.batchUpdateTasks(saved.revert));
                    return settleWrite(written, { id: saved.revert[0].id, changed: true });
                }
                const schedule = readSchedule(input.schedule);
                if (!schedule) return fail('INVALID_INPUT', 'A valid schedule choice is required');
                let ids: string[];
                if ('selectAll' in input && Object.keys(input).length === 4) {
                    const selection = deps.resolveScheduleSelection(input.list, input.selectAll);
                    if (!selection.ok) return selection;
                    ids = selection.value;
                } else if ('revisions' in input && isObjectRecord(input.revisions) && Object.keys(input).length === 3) {
                    ids = Object.keys(input.revisions);
                    if (!Object.values(input.revisions).every(id)) return fail('INVALID_INPUT', 'Every task needs a revision');
                } else return fail('INVALID_INPUT', 'A task selection is required');
                if (!ids.length || ids.length > 10000 || !ids.every(id)) return fail('INVALID_INPUT', 'A bounded task selection is required');
                const changes: Change[] = [];
                const revert: Change[] = [];
                const now = new Date();
                for (const key of ids) {
                    const task = editable(key);
                    if (!task || ('revisions' in input && input.revisions[key] !== taskRevisionOf(task))) return fail('STALE_REVISION', 'A selected task changed');
                    const updates = schedulePatch(task, schedule, now);
                    if (!updates) return fail('INVALID_INPUT', 'Invalid schedule');
                    const keys = Object.keys(updates) as (keyof Task)[];
                    if (keys.every(field => task[field] === updates[field])) continue;
                    changes.push({ id: key, updates });
                    const previous = Object.fromEntries(keys.map(field => [field, task[field]]));
                    if (updates.reminderPolicy) previous.reminderPolicy = getTaskReminderPolicy(task);
                    revert.push({ id: key, updates: previous });
                }
                if (!changes.length) return { ok: true, value: { id: ids[0], changed: false } };
                const written = await runStoreWrite(() => state.batchUpdateTasks(changes));
                if (written.ok || written.error.code === 'SAVE_FAILED') {
                    const tasks = useTaskStore.getState()._tasksById;
                    last = { requestId, revert, revisions: revert.map(row => taskRevisionOf(tasks.get(row.id)!)) };
                }
                return settleWrite(written, { id: ids[0], changed: true, undo: requestId });
            });
        },

        async archiveThingsHeading(input: {
            kind: 'sectionArchive'; requestId: string; projectId: string; sectionId: string; revision: string;
        }) {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || Object.keys(input).length !== 5 || input.kind !== 'sectionArchive'
                || !id(input.requestId) || !deps.requestIdPattern.test(input.requestId)
                || !id(input.projectId) || !id(input.sectionId) || !id(input.revision)) {
                return fail('INVALID_INPUT', 'A project, heading, revision and request UUID are required');
            }
            const { requestId, projectId, sectionId, revision } = input;
            return deps.receipts.run(requestId, JSON.stringify(['sectionArchive', projectId, sectionId, revision]), async () => {
                if (revision !== deps.revision()) return fail('STALE_REVISION', 'The project changed since the headings were shown');
                const result = await useTaskStore.getState().transferSection(projectId, sectionId, { kind: 'archive' });
                const value = { id: projectId, kind: input.kind, outcome: 'saved' };
                if (result.success) return { ok: true, value };
                if (result.reason === 'save-failed') return settleWrite(fail('SAVE_FAILED', 'Could not save the archived heading'), value);
                return fail('STALE_REVISION', 'The heading is no longer available for archiving');
            });
        },
    };
}
