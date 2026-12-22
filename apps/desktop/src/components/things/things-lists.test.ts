import { moveSidebarItem } from './things-sidebar-order';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
    createThingsHeading, finishThingsProject, undoTaskCompletion, flushPendingSave, getThingsDay, getThingsWhenPatch, resetForTests, setStorageAdapter, useTaskStore,
} from '@mindwtr/core';
import { takeUndoableAction } from '../../lib/undo-registry';
import { cancelListTask, completeListSelection, moveHeading, createProjectAndMove, moveListTasks, saveTaskOrder, updateListTasks } from './things-lists';

const initialState = useTaskStore.getState();
const task = (id: string) => useTaskStore.getState()._tasksById.get(id)!;
const undo = async () => {
    const action = takeUndoableAction();
    expect(action).toBeTruthy();
    action?.();
    await flushPendingSave();
};

beforeEach(() => {
    setStorageAdapter({
        getData: vi.fn().mockResolvedValue({ tasks: [], projects: [], sections: [], areas: [], settings: {} }),
        saveData: vi.fn().mockResolvedValue(undefined),
    });
});

afterEach(async () => {
    await flushPendingSave();
    resetForTests();
    useTaskStore.setState(initialState);
    takeUndoableAction();
});

it('schedules a mixed selection without starring or losing waiting status, times or deadlines, then undoes the batch', async () => {
    const { addTask } = useTaskStore.getState();
    const day = getThingsDay(new Date());
    const waiting = (await addTask('Reply', { status: 'waiting', startTime: '2021-06-11T09:00', dueDate: '2031-07-12' })).id!;
    const inbox = (await addTask('Draft', { status: 'inbox' })).id!;
    await moveListTasks([waiting, inbox], 'today', 'move');
    expect(task(waiting)).toMatchObject({ status: 'waiting', startTime: day + 'T09:00', dueDate: '2031-07-12' });
    expect(task(inbox)).toMatchObject({ status: 'next', startTime: day });
    expect(task(inbox).isFocusedToday).not.toBe(true);
    await undo();
    expect(task(waiting)).toMatchObject({ status: 'waiting', startTime: '2021-06-11T09:00', dueDate: '2031-07-12' });
    expect(task(inbox).status).toBe('inbox');
    expect(task(inbox).startTime).toBeUndefined();
});

it('undoes an evening move and the resulting order together, including unstarred peers', async () => {
    const { addTask } = useTaskStore.getState();
    const now = new Date();
    const startTime = getThingsDay(now);
    const first = (await addTask('First', { status: 'next', startTime })).id!;
    const second = (await addTask('Second', { status: 'next', startTime })).id!;
    await updateListTasks([first], item => getThingsWhenPatch({ kind: 'evening' }, item, now), 'move', [second, first]);
    expect(task(first)).toMatchObject({ startTime: startTime + 'T18:00', focusOrder: 1 });
    expect(task(second).focusOrder).toBe(0);
    await undo();
    expect(task(first).startTime).toBe(startTime);
    expect(task(first).focusOrder).toBeUndefined();
    expect(task(second).focusOrder).toBeUndefined();
});

it('undoes a move into a heading without changing unrelated task edits', async () => {
    const { addProject, addSection, addTask, reorderProjectTasks, updateTask } = useTaskStore.getState();
    const projectId = (await addProject('Work', '#444444'))!.id;
    const section = (await addSection(projectId, 'Review'))!.id;
    const id = (await addTask('Draft', { projectId, status: 'next' })).id!;
    const before = task(id);
    await saveTaskOrder('project', () => reorderProjectTasks(projectId, [id], section, { moveIntoSection: [id] }), 'move');
    expect(task(id).sectionId).toBe(section);
    await updateTask(id, { title: 'Revised' });
    await undo();
    expect(task(id).title).toBe('Revised');
    expect(task(id).sectionId).toBeUndefined();
    expect(task(id).order).toBe(before.order);
    expect(task(id).orderNum).toBe(before.orderNum);
});

it('does not undo a batch over a newer schedule', async () => {
    const { addTask, updateTask } = useTaskStore.getState();
    const first = (await addTask('Draft', { status: 'next' })).id!;
    const second = (await addTask('Review', { status: 'next' })).id!;
    await moveListTasks([first, second], 'today', 'move');
    await updateTask(first, { startTime: '2031-07-12' });
    await undo();
    expect(task(first).startTime).toBe('2031-07-12');
    expect(task(second).startTime).toBe(getThingsDay(new Date()));
});

it('moves a project between siblings, across areas and out of an area with order-preserving undo', async () => {
    const { addProject, addArea } = useTaskStore.getState();
    const areaId = (await addArea('A'))!.id;
    const other = (await addArea('B'))!.id;
    const a = (await addProject('First', '#444444', { areaId }))!.id;
    const b = (await addProject('Second', '#444444', { areaId }))!.id;
    const c = (await addProject('Third', '#444444', { areaId: other }))!.id;
    const ids = (area?: string) => useTaskStore.getState()._allProjects.filter(p => p.areaId === area)
        .sort((x, y) => x.order - y.order).map(p => p.id);
    await moveSidebarItem('project:' + a, 'project:' + b, 'after', 'move');
    expect(ids(areaId)).toEqual([b, a]);
    await undo();
    expect(ids(areaId)).toEqual([a, b]);
    await moveSidebarItem('project:' + a, 'project:' + c, 'before', 'move');
    expect(ids(other)).toEqual([a, c]);
    await undo();
    expect(ids(areaId)).toEqual([a, b]);
    await moveSidebarItem('project:' + a, 'area:', 'inside', 'move');
    expect(ids()).toEqual([a]);
    await undo();
    expect(ids(areaId)).toEqual([a, b]);
    const areas = () => [...useTaskStore.getState().areas].sort((x, y) => x.order - y.order).map(x => x.id);
    await moveSidebarItem('area:' + areaId, 'area:' + other, 'after', 'move');
    expect(areas()).toEqual([other, areaId]);
    await undo();
    expect(areas()).toEqual([areaId, other]);
    expect(ids(areaId)).toEqual([a, b]);
});

it('moves the full selection into a heading or new project and undoes task placement', async () => {
    const { addProject, addSection, addTask } = useTaskStore.getState();
    const project = (await addProject('Work', '#444444'))!.id;
    const section = (await addSection(project, 'Review'))!.id;
    const ids = await Promise.all(['One', 'Two'].map(async name => (await addTask(name, { status: 'inbox' })).id!));
    await moveListTasks(ids, `project:${project}`, 'move', section);
    for (const id of ids) expect(task(id)).toMatchObject({ projectId: project, sectionId: section, status: 'next' });
    await createProjectAndMove(ids, 'Another', 'move');
    const created = useTaskStore.getState()._allProjects.find(row => row.title === 'Another')!;
    for (const id of ids) {
        expect(task(id).projectId).toBe(created.id);
        expect(task(id).sectionId).toBeUndefined();
    }
    await undo();
    expect(useTaskStore.getState()._projectsById.get(created.id)?.deletedAt).toBeTruthy();
    for (const id of ids) expect(task(id)).toMatchObject({ projectId: project, sectionId: section });
});

it.each(['renamed', 'occupied', 'existing'])('keeps a %s project when undoing a move', async kind => {
    const store = useTaskStore.getState();
    if (kind === 'existing') await store.addProject('Target', '#444444');
    const id = (await store.addTask('Draft', { status: 'inbox' })).id!;
    await createProjectAndMove([id], 'Target', 'move');
    const projectId = task(id).projectId!;
    if (kind === 'renamed') await store.updateProject(projectId, { title: 'Edited' });
    if (kind === 'occupied') await store.addTask('Extra', { projectId });
    await undo();
    expect(task(id).status).toBe('inbox');
    expect(useTaskStore.getState()._projectsById.get(projectId)?.deletedAt).toBeUndefined();
});

it('undoes a heading transfer with order intact and refuses a subsequent reassignment', async () => {
    const store = useTaskStore.getState();
    const source = (await store.addProject('Source', '#444444'))!.id;
    const target = (await store.addProject('Target', '#444444'))!.id;
    const section = (await store.addSection(source, 'Review'))!;
    const id = (await store.addTask('Draft', { projectId: source, sectionId: section.id, order: 13 })).id!;
    const before = task(id);
    await moveHeading(source, section.id, target, 'move');
    expect(task(id).projectId).toBe(target);
    await store.updateTask(id, { title: 'Revised' });
    await undo();
    expect(task(id)).toMatchObject({ title: 'Revised', projectId: source, sectionId: section.id, order: before.order });
    expect(useTaskStore.getState()._sectionsById.get(section.id)).toMatchObject({ projectId: source, order: section.order });
    await moveHeading(source, section.id, target, 'move');
    await store.updateTask(id, { sectionId: undefined });
    await undo();
    expect(task(id).sectionId).toBeUndefined();
    expect(useTaskStore.getState()._sectionsById.get(section.id)?.projectId).toBe(target);
});

it('undoes cancellation without overwriting a later status', async () => {
    const store = useTaskStore.getState();
    const id = (await store.addTask('Draft', { status: 'waiting' })).id!;
    await cancelListTask(id, key => key);
    await undo();
    expect(task(id).status).toBe('waiting');
    expect(task(id).cancelledAt).toBeUndefined();
    await cancelListTask(id, key => key);
    await store.moveTask(id, 'next');
    await undo();
    expect(task(id).status).toBe('next');
});

it.each([true, false])('only removes an untouched next project and its contents (edited %s)', async edited => {
    const store = useTaskStore.getState();
    const project = (await store.addProject('Run', '#444444', { repeatAfterCount: 1, repeatAfterUnit: 'week' }))!;
    const section = (await store.addSection(project.id, 'Review'))!;
    const id = (await store.addTask('Draft', { projectId: project.id, sectionId: section.id, status: 'next' })).id!;
    const result = await finishThingsProject(project, false);
    const next = useTaskStore.getState().projects.find(row => row.id !== project.id)!;
    const copy = useTaskStore.getState().tasks.find(row => row.projectId === next.id)!;
    if (edited) await store.updateTask(copy.id, { title: 'Edited' });
    expect((await result.undo!()).success).toBe(true);
    expect(task(id)).toMatchObject({ status: 'next', sectionId: section.id });
    expect(Boolean(task(copy.id).deletedAt)).toBe(!edited);
    expect(Boolean(useTaskStore.getState()._projectsById.get(next.id)?.deletedAt)).toBe(!edited);
    expect(Boolean(useTaskStore.getState()._sectionsById.get(copy.sectionId!)?.deletedAt)).toBe(!edited);
    await store.updateProject(project.id, { status: 'archived' }, 'complete');
    expect(useTaskStore.getState().projects.filter(row => row.status === 'active')).toHaveLength(1);
});

it('keeps a repeat edited within the same millisecond and refuses a stale completion', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
        const store = useTaskStore.getState();
        const id = (await store.addTask('Daily', { status: 'next', recurrence: 'daily' })).id!;
        await store.moveTask(id, 'done');
        const expected = task(id);
        const next = useTaskStore.getState().tasks.find(row => row.id !== id)!;
        await store.updateTask(next.id, { title: 'Revised' });
        await undoTaskCompletion(id, 'next', false, { expected });
        expect(task(next.id).deletedAt).toBeUndefined();
        await store.moveTask(id, 'waiting');
        await expect(undoTaskCompletion(id, 'next', false, { expected })).rejects.toThrow();
        expect(task(id).status).toBe('waiting');
    } finally {
        vi.useRealTimers();
    }
});

it('undoes a bulk completion including an untouched repeat', async () => {
    const store = useTaskStore.getState();
    const id = (await store.addTask('Daily', { status: 'next', recurrence: 'daily' })).id!;
    const other = (await store.addTask('Draft', { status: 'waiting' })).id!;
    await completeListSelection([task(id), task(other)], 'complete');
    expect(useTaskStore.getState().tasks).toHaveLength(3);
    await store.moveTask(other, 'next');
    await undo();
    expect(task(id).status).toBe('next');
    expect(task(other).status).toBe('next');
    expect(useTaskStore.getState().tasks).toHaveLength(2);
});

it('saves one heading across multiple groups in selection order and undoes the entire change', async () => {
    const store = useTaskStore.getState();
    const projectId = (await store.addProject('Source', '#444444'))!.id;
    const sectionId = (await store.addSection(projectId, 'Review'))!.id;
    const a = (await store.addTask('A', { projectId, status: 'next' })).id!;
    const b = (await store.addTask('B', { projectId, sectionId, status: 'next' })).id!;
    const untouched = (await store.addTask('C', { projectId, sectionId, status: 'next' })).id!;
    await flushPendingSave();
    const saveData = vi.fn().mockResolvedValue(undefined);
    setStorageAdapter({ getData: vi.fn(), saveData });
    const selection = [task(b), task(a)];
    const result = await createThingsHeading(selection, 'New');
    await flushPendingSave();
    expect(saveData).toHaveBeenCalledTimes(1);
    expect(task(b)).toMatchObject({ sectionId: result.id, order: 0 });
    expect(task(a)).toMatchObject({ sectionId: result.id, order: 1 });
    expect(task(untouched).sectionId).toBe(sectionId);
    useTaskStore.setState({ _allTasks: structuredClone(useTaskStore.getState()._allTasks) });
    expect((await result.undo!()).success).toBe(true);
    await flushPendingSave();
    expect(saveData).toHaveBeenCalledTimes(2);
    expect(task(b).sectionId).toBe(sectionId);
    expect(task(a).sectionId).toBeUndefined();
    expect(useTaskStore.getState()._sectionsById.get(result.id!)?.deletedAt).toBeTruthy();
    expect((await createThingsHeading(selection, 'Stale')).success).toBe(false);
    const retry = await createThingsHeading([task(a), task(b)], 'Retry');
    await store.updateTask(a, { title: 'Edited' });
    expect((await retry.undo!()).success).toBe(false);
    expect(task(a)).toMatchObject({ title: 'Edited', sectionId: retry.id });
});
