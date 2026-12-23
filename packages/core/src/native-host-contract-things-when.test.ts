import { beforeEach, expect, it } from 'vitest';
import { createNativeHostContract, type NativeHostResult } from './native-host-contract';
import { taskRevisionOf } from './native-request-receipts';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { getTaskReminderPolicy } from './task-reminder-policy';
import { isThingsEveningPlaceholder, THINGS_EVENING_HOUR } from './things-evening';
import { getThingsDay, getThingsUpcomingDays } from './things-lists';
import type { AppData, Task } from './types';
import { generateUUID } from './uuid';

let contract: ReturnType<typeof createNativeHostContract>;
const unwrap = <T>(result: NativeHostResult<T>) => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
};
const task = (id = 'a') => useTaskStore.getState()._tasksById.get(id)!;
const revisions = () => ({ a: taskRevisionOf(task()), b: taskRevisionOf(task('b')) });
const today = () => getThingsDay(new Date());

beforeEach(async () => {
    await flushPendingSave();
    resetForTests();
    useTaskStore.setState({ tasks: [], _allTasks: [], projects: [], _allProjects: [], sections: [], _allSections: [], error: null, persistenceFailure: null });
    const at = new Date().toISOString();
    const seed = { title: 'Call', createdAt: at, updatedAt: at, tags: [], contexts: [], dueDate: '2035-09-10' };
    const tasks: Task[] = [
        { ...seed, id: 'a', status: 'inbox', reminderPolicy: 'skip' },
        { ...seed, id: 'b', status: 'waiting', suppressMindwtrReminders: true },
        { ...seed, id: 'c', status: 'next', projectId: 'p', sectionId: 's' },
    ];
    const data = { tasks, projects: [{ ...seed, id: 'p', status: 'active' }], sections: [{ title: 'Plans', createdAt: at, updatedAt: at, id: 's', projectId: 'p', order: 0 }],
        areas: [], people: [], settings: { deviceId: 'test', dateFormat: 'dmy' } } as AppData;
    setStorageAdapter({ getData: async () => data, saveData: async () => undefined });
    contract = createNativeHostContract();
    unwrap(await contract.activate({ writeSafetyReady: true }));
});

it('returns the saved revision even when the draft receipt is replayed after a later edit', async () => {
    const input = { id: 'a', requestId: generateUUID(), base: { title: 'Call' }, patch: { title: 'Write' } };
    const saved = unwrap(await contract.saveTaskDraft(input));
    expect(saved.taskRevision).toBe(revisions().a);
    await useTaskStore.getState().updateTask('a', { title: 'Later' });
    expect(revisions().a).not.toBe(saved.taskRevision);
    expect(unwrap(await contract.saveTaskDraft(input)).taskRevision).toBe(saved.taskRevision);
});

it('applies one start edit per selected task and undoes the entire change', async () => {
    const before = revisions();
    const requestId = generateUUID();
    const schedule = { field: 'startTime', value: { kind: 'evening' } } as const;
    const request = { requestId, schedule, revisions: before };
    unwrap(await contract.saveTaskDates(request));
    expect(isThingsEveningPlaceholder(task())).toBe(true);
    expect(isThingsEveningPlaceholder(task('b'))).toBe(true);
    expect(task().status).toBe('next');
    expect(task('b').status).toBe('waiting');
    expect(task().isFocusedToday).toBeFalsy();
    expect(task().dueDate).toBe('2035-09-10');
    unwrap(await contract.saveTaskDates(request));
    unwrap(await contract.saveTaskDates({ requestId: generateUUID(), undo: requestId }));
    expect(task().status).toBe('inbox');
    expect(task().startTime).toBeUndefined();
    expect(task('b').startTime).toBeUndefined();
    expect(task().reminderPolicy).toBe('skip');
});

it('keeps an evening silent in the editor when a legacy task had no policy', async () => {
    const schedule = { field: 'startTime', value: { kind: 'evening' } } as const;
    unwrap(await contract.saveTaskDates({ requestId: generateUUID(), schedule, revisions: { c: taskRevisionOf(task('c')) } }));
    const { draft } = unwrap(contract.getTaskEditorModel({ id: 'c' }));
    expect(isThingsEveningPlaceholder(draft)).toBe(true);
});

it('restores legacy reminder suppression on Undo and protects later edits', async () => {
    const schedule = { field: 'startTime', value: { kind: 'clock', day: '2031-02-25', time: '20:00' } } as const;
    const save = async () => unwrap(await contract.saveTaskDates({ requestId: generateUUID(), schedule, revisions: revisions() }));
    const first = await save();
    expect(task('b').reminderPolicy).toBe('start');
    unwrap(await contract.saveTaskDates({ requestId: generateUUID(), undo: first.undo! }));
    expect(getTaskReminderPolicy(task('b'))).toBe('skip');
    const second = await save();
    await useTaskStore.getState().updateTask('b', { title: 'Revised' });
    expect(await contract.saveTaskDates({ requestId: generateUUID(), undo: second.undo! }))
        .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(task('b').title).toBe('Revised');
    expect(task().reminderPolicy).toBe('start');
});

it('refuses stale batches and stale undo without overwriting later changes', async () => {
    const before = revisions();
    const requestId = generateUUID();
    const schedule = { field: 'startTime', value: { kind: 'someday' } } as const;
    unwrap(await contract.saveTaskDates({ requestId, schedule, revisions: { a: before.a } }));
    expect(task().status).toBe('someday');
    expect(await contract.saveTaskDates({ requestId: generateUUID(), schedule, revisions: before }))
        .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(task('b').status).toBe('waiting');
    unwrap(await contract.saveTaskDates({ requestId: generateUUID(), schedule: { field: 'dueDate', value: { kind: 'anytime' } }, revisions: revisions() }));
    expect(await contract.saveTaskDates({ requestId: generateUUID(), undo: requestId })).toMatchObject({ ok: false });
    expect(task().dueDate).toBeUndefined();
    expect(task().status).toBe('someday');
});

it('parses day-first input without writing and saves an explicit alert through the editor', async () => {
    const before = revisions();
    const value = unwrap(contract.getThingsWhen({ field: 'startTime', query: '04/05/2031 8pm' })).suggestions[0].value;
    expect(value).toMatchObject({ day: '2031-05-04', kind: 'reminder' });
    const base = unwrap(contract.getTaskEditorModel({ id: 'a' })).draft;
    const { draft } = unwrap(contract.editTaskDraft({ id: 'a', draft: base, edit: { type: 'thingsWhen', schedule: { field: 'startTime', value } } }));
    expect(revisions()).toEqual(before);
    expect(draft.startTime).toBe('2031-05-04T20:00');
    expect(draft.reminderPolicy).toBe('start');
    expect(draft.dueDate).toBe(base.dueDate);
    const fields = ({ status, startTime, reminderPolicy }: typeof base) => ({ status, startTime, reminderPolicy });
    unwrap(await contract.saveTaskDraft({ id: 'a', requestId: generateUUID(), base: fields(base), patch: fields(draft) }));
    expect(task().reminderPolicy).toBe('start');
    expect(getThingsDay(task().startTime)).toBe('2031-05-04');
    expect(task().dueDate).toBe(base.dueDate);
});

it('never promotes Today to focus and rejects impossible deadlines', async () => {
    unwrap(await contract.saveTaskDates({ requestId: generateUUID(), schedule: { field: 'startTime', value: { kind: 'day', day: today() } }, revisions: revisions() }));
    expect(task().isFocusedToday).toBeFalsy();
    expect(task().startTime).toBe(today());
    const before = revisions();
    for (const value of [{ kind: 'evening' }, { kind: 'day', day: '2030-02-31' }] as const) {
        expect(await contract.saveTaskDates({ requestId: generateUUID(), schedule: { field: 'dueDate', value }, revisions: before }))
            .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    }
    expect(revisions()).toEqual(before);
});

it('saves pasted checklist lines together and rejects oversized and stale pastes', async () => {
    const { draft } = unwrap(contract.getTaskEditorModel({ id: 'a' }));
    const edit = { kind: 'paste', index: null, title: 'AB', start: 1, end: 1, text: '- eggs\n[x] Tea' } as const;
    const input = { id: 'a', draft, checklist: [], edit };
    const { checklist } = unwrap(contract.editTaskChecklist(input));
    expect(contract.editTaskChecklist({ ...input, checklist, edit: { ...edit, index: 0 } }))
        .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(contract.editTaskChecklist({ ...input, edit: { ...edit, text: 'a\n'.repeat(1001) } }))
        .toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(task().checklist).toBeUndefined();
    unwrap(await contract.saveTaskDraft({ id: 'a', requestId: generateUUID(), base: {}, patch: {}, checklist: { base: [], value: checklist } }));
    expect(task().checklist).toMatchObject([{ title: 'AeggsB', isCompleted: false }, { title: 'Tea', isCompleted: true }]);
});

it('archives only the confirmed heading at the revision shown', async () => {
    const revision = unwrap(contract.getProjectSectionOrderOptions({ projectId: 'p' })).revision;
    const input = { kind: 'sectionArchive', requestId: generateUUID(), projectId: 'p', sectionId: 's', revision } as const;
    expect(await contract.archiveThingsHeading({ ...input, requestId: generateUUID(), revision: 'stale' })).toMatchObject({ ok: false });
    expect(task('c').status).toBe('next');
    unwrap(await contract.archiveThingsHeading(input));
    expect(task('c').status).toBe('archived');
    expect(task('c').sectionId).toBeUndefined();
    expect(task().status).toBe('inbox');
});

it('keeps the existing start when replacing a linked deadline through the draft', async () => {
    await useTaskStore.getState().updateTask('b', { relativeStartOffset: { unit: 'day', amount: -1 } });
    const base = unwrap(contract.getTaskEditorModel({ id: 'b' })).draft;
    expect(base.startTime).toBe('2035-09-09');
    const { draft } = unwrap(contract.editTaskDraft({ id: 'b', draft: base, edit: { type: 'thingsWhen',
        schedule: { field: 'dueDate', value: { kind: 'day', day: '2035-10-10' } } } }));
    expect(draft.startTime).toBe(base.startTime);
    expect(draft.relativeStartOffset).toBeUndefined();
    unwrap(await contract.saveTaskDraft({ id: 'b', requestId: generateUUID(),
        base: { dueDate: base.dueDate, relativeStartOffset: base.relativeStartOffset },
        patch: { dueDate: draft.dueDate, relativeStartOffset: undefined } }));
    expect(task('b').startTime).toBe(base.startTime);
    expect(task('b').dueDate).toBe(draft.dueDate);
});

it('preserves the clock and alert policy in capture, including at the evening boundary', async () => {
    const { options } = unwrap(contract.openQuickCapture());
    const text = 'Read';
    const evening = unwrap(contract.editQuickCapture({ text, options, edit: { type: 'thingsWhen',
        schedule: { field: 'startTime', value: { kind: 'evening' } } } })).view.options;
    expect(isThingsEveningPlaceholder({ startTime: evening.startTime!, reminderPolicy: evening.canvas?.reminderPolicy })).toBe(true);
    expect(evening.focus).toBe(false);
    const timed = unwrap(contract.editQuickCapture({ text, options: evening, edit: { type: 'thingsWhen',
        schedule: { field: 'startTime', value: { kind: 'clock', day: '2031-02-25', time: `${THINGS_EVENING_HOUR}:00` } } } })).view.options;
    const captureId = generateUUID();
    unwrap(await contract.submitQuickCapture({ text, options: timed, captureId }));
    const saved = task(captureId);
    expect(getThingsDay(saved.startTime)).toBe('2031-02-25');
    expect(new Date(saved.startTime!).getHours()).toBe(THINGS_EVENING_HOUR);
    expect(isThingsEveningPlaceholder(saved)).toBe(false);
    expect(saved.reminderPolicy).toBe('send');
    expect(saved.dueDate).toBeUndefined();
});

it('schedules the visible Upcoming selection and undoes both starts without touching a folded day', async () => {
    const [first, second] = getThingsUpcomingDays(new Date());
    const list = 'upcoming';
    const { options } = unwrap(contract.openThingsCapture({ list }));
    const ids = [generateUUID(), generateUUID(), generateUUID()];
    for (const captureId of ids) {
        unwrap(await contract.submitQuickCapture({ captureId, text: 'Write notes', options }));
    }
    await useTaskStore.getState().updateTask(ids[2], { startTime: second });
    const params = { collapsedGroupIds: [`day:${second}`] };
    const { selectAll } = unwrap(contract.getBulkActions({ list, params, selectAll: {} }));
    const schedule = { field: 'startTime', value: { kind: 'day', day: today() } } as const;
    const { undo } = unwrap(await contract.saveTaskDates({ list, selectAll, schedule, requestId: generateUUID() }));
    expect(ids.map(id => task(id).startTime)).toEqual([today(), today(), second]);
    unwrap(await contract.saveTaskDates({ requestId: generateUUID(), undo: undo! }));
    expect(ids.map(id => task(id).startTime)).toEqual([first, first, second]);
});

it('resolves Select all again at save time and rejects a changed membership', async () => {
    const { selectAll } = unwrap(contract.getBulkActions({ list: 'inbox', selectAll: {} }));
    const schedule = { field: 'startTime', value: { kind: 'someday' } } as const;
    await useTaskStore.getState().updateTask('b', { status: 'inbox' });
    expect(await contract.saveTaskDates({ list: 'inbox', selectAll, schedule, requestId: generateUUID() }))
        .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(task().status).toBe('inbox');
    const fresh = unwrap(contract.getBulkActions({ list: 'inbox', selectAll: { except: ['b'] } }));
    unwrap(await contract.saveTaskDates({ list: 'inbox', selectAll: fresh.selectAll, schedule, requestId: generateUUID() }));
    expect(task().status).toBe('someday');
    expect(task('b').status).toBe('inbox');
});
