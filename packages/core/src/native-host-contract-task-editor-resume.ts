import type { NativeHostResult } from './native-host-contract';
import { taskEditValuesEqual } from './json-value-equality';
import { createTaskDraft, type TaskDraft, type TaskDraftField } from './task-draft';
import { normalizeRecurrenceForLoad } from './recurrence';
import { normalizeTimeSpentMinutes } from './time-spent';
import { ASSOCIATIONS, LIFECYCLE, NATIVE_NULLABLE_DRAFT_FIELDS, RECURRENCE, SCHEDULE, getNativeTaskRecurrenceBase,
    getNativeTaskScheduleBase, readNativeTaskDraftSaveRequest,
    type NativeTaskRecurrenceBase, type NativeTaskScheduleBase } from './native-host-contract-task-save';
import { readChecklist, sameChecklist, toChecklist } from './native-host-contract-task-view';
import type { ChecklistItem, Task } from './types';
import type { Attachment } from './types';

const OWNED_GROUPS = [SCHEDULE, RECURRENCE, ASSOCIATIONS, LIFECYCLE] as const;
const own = (value: object, field: string) => Object.prototype.hasOwnProperty.call(value, field);
const fail = (code: 'INVALID_INPUT' | 'STALE_REVISION' | 'TASK_NOT_FOUND' | 'SAVE_FAILED', message: string): NativeHostResult<never> =>
    ({ ok: false, error: { code, message } });

export type NativeTaskEditorResumeCheck = {
    id: string;

    touchedBase: Record<string, unknown>;

    scheduleBase?: NativeTaskScheduleBase;
    recurrenceBase?: NativeTaskRecurrenceBase;
    checklistBase?: ChecklistItem[];
    attachmentsBase?: Attachment[];
    attachments?: Attachment[];
};

export type NativeTaskEditorResumeReady = {
    kind: 'ready';
    freshDraft: TaskDraft;
    freshScheduleBase: NativeTaskScheduleBase;
    freshRecurrenceBase: NativeTaskRecurrenceBase;
    freshChecklistBase: ChecklistItem[];
    freshAttachmentsBase: Attachment[];
};

export function validateNativeTaskEditorOpeningFields(
    input: Pick<NativeTaskEditorResumeCheck, 'id' | 'touchedBase' | 'scheduleBase' | 'recurrenceBase' | 'checklistBase'>,
    task: Task, validateField: (field: TaskDraftField, value: unknown) => boolean,
): NativeHostResult<Omit<NativeTaskEditorResumeReady, 'kind' | 'freshAttachmentsBase'>> {
    const touched = Object.keys(input.touchedBase);
    if (task.id !== input.id || OWNED_GROUPS.some((group) => group.some((field) => touched.includes(field))
            && !group.every((field) => field === 'preserveChecklistOnRepeat' || touched.includes(field)))
        || own(input, 'scheduleBase') !== SCHEDULE.some((field) => touched.includes(field))
        || own(input, 'recurrenceBase') !== RECURRENCE.some((field) => touched.includes(field)))
        return fail('INVALID_INPUT', 'Incomplete editor recovery group');
    const checklist = own(input, 'checklistBase') ? readChecklist(input.checklistBase, true) : undefined;
    if (checklist === null) return fail('INVALID_INPUT', 'Invalid editor recovery checklist');
    const freshScheduleBase = getNativeTaskScheduleBase(task);
    const freshRecurrenceBase = getNativeTaskRecurrenceBase({ ...task, recurrence: normalizeRecurrenceForLoad(task.recurrence) });

    const candidate = readNativeTaskDraftSaveRequest({
        id: input.id, base: input.touchedBase, patch: input.touchedBase,
        scheduleBase: input.scheduleBase ?? freshScheduleBase,
        ...(own(input, 'recurrenceBase') ? { recurrenceBase: input.recurrenceBase } : {}),
    }, validateField, true, true);
    if (!candidate) return fail('INVALID_INPUT', 'Invalid editor recovery field base');

    const freshChecklistBase = toChecklist(task.checklist);
    const projected = { ...task, timeSpentMinutes: normalizeTimeSpentMinutes(task.timeSpentMinutes),
        recurrence: normalizeRecurrenceForLoad(task.recurrence) };
    const freshDraft = createTaskDraft(projected);
    if ((own(input, 'scheduleBase') && !taskEditValuesEqual(input.scheduleBase, freshScheduleBase))
        || (own(input, 'recurrenceBase') && !taskEditValuesEqual(input.recurrenceBase, freshRecurrenceBase)))
        return fail('STALE_REVISION', 'Task changed while editor draft was open');
    const matchesOpening = (field: string) => taskEditValuesEqual(freshDraft[field as keyof TaskDraft],
        input.touchedBase[field] === null && NATIVE_NULLABLE_DRAFT_FIELDS.includes(field)
            ? undefined : input.touchedBase[field]);

    if (touched.some((field) => (SCHEDULE.includes(field as typeof SCHEDULE[number])
        || RECURRENCE.includes(field as typeof RECURRENCE[number])) && !matchesOpening(field)))
        return fail('INVALID_INPUT', 'Editor recovery draft disagrees with its opening witness');
    if ((checklist && !sameChecklist(checklist, freshChecklistBase))
        || touched.some((field) => !SCHEDULE.includes(field as typeof SCHEDULE[number])
            && !RECURRENCE.includes(field as typeof RECURRENCE[number]) && !matchesOpening(field)))
        return fail('STALE_REVISION', 'Task changed while editor draft was open');
    return { ok: true, value: { freshDraft, freshScheduleBase, freshRecurrenceBase, freshChecklistBase } };
}

