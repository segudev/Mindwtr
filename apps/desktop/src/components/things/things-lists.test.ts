import { moveSidebarItem } from './things-sidebar-order';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
    flushPendingSave, getThingsDay, getThingsWhenPatch, resetForTests, setStorageAdapter, useTaskStore,
} from '@mindwtr/core';
import { takeUndoableAction } from '../../lib/undo-registry';
import { createProjectAndMove, moveListTasks, saveTaskOrder, updateListTasks } from './things-lists';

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
    for (const id of ids) expect(task(id)).toMatchObject({ projectId: project, sectionId: section });
});
