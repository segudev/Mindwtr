import { describe, expect, it } from 'vitest';
import { createNativeHostContract, type NativeHostResult } from './native-host-contract';
import { taskRevisionOf } from './native-request-receipts';
import { flushPendingSave, resetForTests, setStorageAdapter, useTaskStore } from './store';
import type { AppData, Task } from './types';
import { generateUUID } from './uuid';

const value = <T,>(result: NativeHostResult<T>): T => {
    if (!result.ok) throw new Error(`${result.error.code}: ${result.error.message}`);
    return result.value;
};
const NOW = new Date().toISOString();
const task = (id: string, status: Task['status'], fields: Partial<Task> = {}): Task => ({
    id, title: `Title ${id}`, status, tags: [], contexts: [], createdAt: NOW, updatedAt: NOW, rev: 1, revBy: 'device-a', ...fields,
} as Task);
const pad = (n: number) => String(n).padStart(2, '0');
const dayOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

async function openHost(data: Partial<AppData>) {
    await flushPendingSave();
    resetForTests();
    let saved = { tasks: [], projects: [], sections: [], areas: [], people: [], settings: { deviceId: 'device-a' }, ...data };
    setStorageAdapter({
        getData: async () => JSON.parse(JSON.stringify(saved)),
        saveData: async (next) => { saved = JSON.parse(JSON.stringify(next)); },
    });
    useTaskStore.setState({ error: null, persistenceFailure: null, isLoading: false, editLockCount: 0,
        tasks: [], _allTasks: [], projects: [], _allProjects: [] } as never);
    await useTaskStore.getState().fetchData({ throwOnError: true });
    await flushPendingSave();
    const host = createNativeHostContract();
    value(await host.setLanguage({ storedLanguage: 'en', systemLocale: 'en-US' }));
    value(await host.activate({ writeSafetyReady: true }));
    return host;
}
const stored = (id: string) => useTaskStore.getState()._tasksById.get(id)!;

describe('native host contract: swipe tray', () => {
    it('Focus on an Inbox task stars it and makes it Next in one write; a second Focus unstars (RN toggleFocus(true))', async () => {
        const host = await openHost({ tasks: [task('a', 'inbox')] });
        expect(value(await host.setTaskSwipeFocus({ requestId: generateUUID(), taskId: 'a', taskRevision: taskRevisionOf(stored('a')) })))
            .toEqual({ id: 'a', focused: true });
        expect(stored('a')).toMatchObject({ status: 'next', isFocusedToday: true });
        expect(value(await host.setTaskSwipeFocus({ requestId: generateUUID(), taskId: 'a', taskRevision: taskRevisionOf(stored('a')) })))
            .toEqual({ id: 'a', focused: false });
        expect(stored('a').isFocusedToday).toBeFalsy();
        expect(stored('a').status).toBe('next');
    });

    it('a refused Focus writes nothing and answers RN\'s warning words; a stale row is refused', async () => {
        const host = await openHost({ tasks: [task('a', 'inbox'), task('b', 'next', { isFocusedToday: true })],
            settings: { deviceId: 'device-a', gtd: { focusTaskLimit: 1 } } as AppData['settings'] });
        const before = taskRevisionOf(stored('a'));
        const reply = value(await host.setTaskSwipeFocus({ requestId: generateUUID(), taskId: 'a', taskRevision: before }));
        expect(reply).toMatchObject({ blockedTitle: 'Focus' });
        expect((reply as { blocked: string }).blocked).not.toBe('');
        expect(stored('a')).toMatchObject({ status: 'inbox' });
        expect(taskRevisionOf(stored('a'))).toBe(before);
        const stale = await host.setTaskSwipeFocus({ requestId: generateUUID(), taskId: 'b', taskRevision: 'old' });
        expect(stale.ok ? '' : stale.error.code).toBe('STALE_REVISION');
    });

    it('Save sends the editor\'s patch: a start date on an Inbox task makes it Next, and a sync rename is kept', async () => {
        const host = await openHost({ tasks: [task('a', 'inbox')] });
        const { sheet } = value(host.getTaskDatesSheet({ taskId: 'a' }));
        const tomorrow = sheet.fields[0].quickDates.find((q) => q.label === 'Tomorrow')!.value;
        await useTaskStore.getState().updateTask('a', { title: 'Renamed elsewhere' });
        expect(value(await host.saveTaskDates({ requestId: generateUUID(), taskId: 'a', base: sheet.base, draft: { startTime: tomorrow, dueDate: '' } })))
            .toEqual({ id: 'a', changed: true });
        expect(stored('a')).toMatchObject({ title: 'Renamed elsewhere', startTime: tomorrow, status: 'next' });
    });

    it('Save with no change writes nothing; dates changed since the sheet opened are refused', async () => {
        const host = await openHost({ tasks: [task('a', 'next', { dueDate: '2030-05-10' })] });
        const { sheet } = value(host.getTaskDatesSheet({ taskId: 'a' }));
        const before = taskRevisionOf(stored('a'));
        expect(value(await host.saveTaskDates({ requestId: generateUUID(), taskId: 'a', base: sheet.base, draft: sheet.base })))
            .toEqual({ id: 'a', changed: false });
        expect(taskRevisionOf(stored('a'))).toBe(before);
        await useTaskStore.getState().updateTask('a', { dueDate: '2030-07-01' });
        const stale = await host.saveTaskDates({ requestId: generateUUID(), taskId: 'a', base: sheet.base, draft: { startTime: '', dueDate: '' } });
        expect(stale.ok ? '' : stale.error.code).toBe('STALE_REVISION');
        expect(stored('a').dueDate).toBe('2030-07-01');
    });

    it('No date clears a due date', async () => {
        const host = await openHost({ tasks: [task('a', 'next', { dueDate: '2030-05-10' })] });
        const { sheet } = value(host.getTaskDatesSheet({ taskId: 'a' }));
        const noDate = sheet.fields[1].quickDates.at(-1)!;
        expect(noDate).toMatchObject({ label: 'No date', value: '' });
        value(await host.saveTaskDates({ requestId: generateUUID(), taskId: 'a', base: sheet.base, draft: { startTime: '', dueDate: noDate.value } }));
        expect(stored('a').dueDate).toBeUndefined();
    });

    it('a draft date that is neither empty nor a date is refused, and nothing is written', async () => {
        const host = await openHost({ tasks: [task('a', 'next', { dueDate: '2030-05-10' })] });
        const { sheet } = value(host.getTaskDatesSheet({ taskId: 'a' }));
        const before = taskRevisionOf(stored('a'));
        for (const dueDate of ['tomorrow', '2030-13-40', 'x'.repeat(20)]) {
            const read = host.getTaskDatesSheet({ taskId: 'a', base: sheet.base, draft: { startTime: '', dueDate } });
            expect(read.ok ? '' : read.error.code).toBe('INVALID_INPUT');
            const saved = await host.saveTaskDates({ requestId: generateUUID(), taskId: 'a', base: sheet.base, draft: { startTime: '', dueDate } });
            expect(saved.ok ? '' : saved.error.code).toBe('INVALID_INPUT');
        }
        expect(taskRevisionOf(stored('a'))).toBe(before);
        expect(value(host.getTaskDatesSheet({ taskId: 'a', base: sheet.base, draft: { startTime: '2030-05-01T09:30', dueDate: '' } })).sheet.draft)
            .toEqual({ startTime: '2030-05-01T09:30', dueDate: '' });
    });
});

describe('native host contract: Focus row Start Date menu (RN focus.tsx openDeferMenu)', () => {
    const offset = (days: number) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + days); };

    it('Custom checks one picked day: a past day moves to tomorrow, a day after the due date is refused with RN\'s words', async () => {
        const host = await openHost({ tasks: [task('soon', 'next', { dueDate: dayOf(offset(3)) })] });
        expect(value(host.getFocusRowMenus({ deferIds: ['soon'], reviewIds: [], day: dayOf(offset(-2)) })).pick)
            .toMatchObject({ option: { id: 'custom', draft: { startTime: dayOf(offset(1)), dueDate: dayOf(offset(3)) } }, issue: '' });
        expect(value(host.getFocusRowMenus({ deferIds: ['soon'], reviewIds: [], day: dayOf(offset(5)) })).pick)
            .toEqual({ option: null, issue: 'Starts after due date' });
        const bad = host.getFocusRowMenus({ deferIds: ['soon', 'x'], reviewIds: [], day: dayOf(offset(1)) });
        expect(bad.ok ? '' : bad.error.code).toBe('INVALID_INPUT');
    });

    it('a defer writes only the start date and unstars as RN (the store drops a relative start, as for RN); Undo with refocus stars it again', async () => {
        const host = await openHost({ tasks: [task('w', 'waiting', { isFocusedToday: true, startTime: dayOf(offset(0)),
            dueDate: dayOf(offset(20)), relativeStartOffset: { amount: -3, unit: 'day' } })] });
        const menu = value(host.getFocusRowMenus({ deferIds: ['w'], reviewIds: [] })).defer.w;
        const tomorrow = menu.options.find((o) => o.id === 'tomorrow')!;
        const draft = tomorrow.draft;
        expect(value(await host.saveTaskDates({ requestId: generateUUID(), taskId: 'w', base: menu.base, draft, defer: { refocus: false } })))
            .toEqual({ id: 'w', changed: true });
        expect(stored('w')).toMatchObject({ startTime: dayOf(offset(1)), isFocusedToday: false });
        expect(stored('w').relativeStartOffset).toBeUndefined();
        expect(value(await host.saveTaskDates({ requestId: generateUUID(), taskId: 'w', base: draft, draft: menu.base, defer: { refocus: tomorrow.refocus } })))
            .toEqual({ id: 'w', changed: true });
        expect(stored('w')).toMatchObject({ startTime: dayOf(offset(0)), isFocusedToday: true });
        for (const defer of [{ refocus: 'yes' }, { refocus: true, extra: 1 }, null]) {
            const refused = await host.saveTaskDates({ requestId: generateUUID(), taskId: 'w', base: menu.base, draft, defer } as never);
            expect(refused.ok ? '' : refused.error.code).toBe('INVALID_INPUT');
        }
    });
});

