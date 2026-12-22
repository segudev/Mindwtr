import { beforeEach, expect, it } from 'vitest';
import { createNativeHostContract, type NativeHostResult } from './native-host-contract';
import { taskRevisionOf } from './native-request-receipts';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { isThingsEveningPlaceholder } from './things-evening';
import { getThingsDay } from './things-lists';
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
    const at = new Date().toISOString();
    const seed = { title: 'Call', createdAt: at, updatedAt: at, tags: [], contexts: [], dueDate: '2035-09-10' };
    const tasks: Task[] = [
        { ...seed, id: 'a', status: 'inbox', reminderPolicy: 'skip' },
        { ...seed, id: 'b', status: 'waiting' },
        { ...seed, id: 'c', status: 'next', projectId: 'p', sectionId: 's' },
    ];
    const data = { tasks, projects: [{ ...seed, id: 'p', status: 'active' }], sections: [{ title: 'Plans', createdAt: at, updatedAt: at, id: 's', projectId: 'p', order: 0 }],
        areas: [], people: [], settings: { deviceId: 'test', dateFormat: 'dmy' } } as AppData;
    setStorageAdapter({ getData: async () => data, saveData: async () => undefined });
    contract = createNativeHostContract();
    unwrap(await contract.activate({ writeSafetyReady: true }));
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
