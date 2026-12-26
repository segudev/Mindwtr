import { afterEach, beforeEach, expect, it } from 'vitest';
import { createNativeHostContract, type NativeHostResult } from './native-host-contract';
import type { ListPlace } from './native-host-contract-drop';
import { flushPendingSave, getStorageAdapter, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { getThingsDay, getThingsUpcomingDays } from './things-lists';
import { THINGS_EVENING_HOUR } from './things-evening';
import type { AppData, Task } from './types';

const adapter = getStorageAdapter();
const unwrap = <T>(result: NativeHostResult<T>): T => {
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
};
const stamp = new Date(Date.now() - 60_000).toISOString();
const base = { createdAt: stamp, updatedAt: stamp };
const row = (id: string, fields: Partial<Task> = {}): Task => ({ ...base, id, title: id, status: 'next', tags: [], contexts: [], ...fields });

let saves: AppData[];

beforeEach(() => {
    resetForTests();
    useTaskStore.setState(useTaskStore.getInitialState());
    saves = [];
});
afterEach(async () => {
    await flushPendingSave();
    setStorageAdapter(adapter);
});

async function fixture(tasks: Task[] = [], settings: AppData['settings'] = {}) {
    setStorageAdapter({
        getData: async () => ({
            tasks, settings,
            projects: [{ ...base, id: 'p', title: 'p', status: 'active', areaId: 'work', color: '#000000', order: 0, tagIds: [] }],
            sections: ['a', 'b'].map((id, order) => ({ ...base, id, order, title: id, projectId: 'p' })),
            areas: [{ ...base, id: 'work', name: 'work', order: 0, color: '#000000' }],
        }),
        saveData: async data => { saves.push(structuredClone(data)); },
    });
    const host = createNativeHostContract();
    unwrap(await host.activate({ writeSafetyReady: true }));
    await flushPendingSave();
    saves = [];
    return host;
}

type Host = Awaited<ReturnType<typeof fixture>>;
const task = (id: string) => useTaskStore.getState()._tasksById.get(id)!;
const place = (list: string, group: string, id: string | null = null, after = false, revision = ''): ListPlace => ({ list, revision, group, id, after });

async function create(host: Host, at: ListPlace, captureId = crypto.randomUUID()) {
    const { options } = unwrap(host.openPlacedCapture(at));
    const reply = unwrap(await host.submitQuickCapture({ captureId, text: 'New', options }));
    return { captureId, options, undo: reply.kind === 'saved' ? reply.undo : undefined };
}

const readProject = (host: Host) => unwrap(host.getProjectDetailFilterView({
    projectId: 'p', offset: 0, limit: 20, filters: {}, showCompleted: false, showLater: false, collapsedSectionIds: [],
}));
const projectOrder = (host: Host) => readProject(host).items.flatMap(item => 'row' in item ? [item.row.title] : []);
const titles = (view: { items: readonly { type: string }[] }) => view.items.flatMap(item => 'row' in item ? [(item.row as { title: string }).title] : []);

it('gives a new to-do the values of the group it is dropped in', async () => {
    const host = await fixture([], { gtd: { viewSections: { someday: [{ id: 'trips', title: 'Trips', order: 0 }] } } });
    const today = getThingsDay(new Date());
    const day = getThingsUpcomingDays(new Date())[3];
    const expected: [ListPlace, Partial<Task>][] = [
        [place('inbox', 'main'), { status: 'inbox', startTime: undefined }],
        [place('today', 'main'), { status: 'next', startTime: today }],
        [place('today', 'evening'), { status: 'next', startTime: new Date(`${today}T${THINGS_EVENING_HOUR}:00`).toISOString() }],
        [place('upcoming', `day:${day}`), { status: 'next', startTime: day }],
        [place('anytime', 'main'), { status: 'next', projectId: undefined, areaId: undefined }],
        [place('anytime', 'project:p'), { status: 'next', projectId: 'p' }],
        [place('anytime', 'area:work'), { status: 'next', projectId: undefined, areaId: 'work' }],
        [place('area:work', 'main'), { status: 'next', areaId: 'work' }],
        [place('someday', 'view-section:someday:trips'), { status: 'someday', viewSectionIds: { someday: 'trips' } }],
        [place('someday', 'attribute-group:project:p'), { status: 'someday', projectId: 'p' }],
        [place('someday', 'attribute-group:work'), { status: 'someday', areaId: 'work' }],
        [place('project:p', 'main'), { status: 'next', projectId: 'p', sectionId: undefined }],
        [place('project:p', 'section:b'), { status: 'next', projectId: 'p', sectionId: 'b' }],
    ];
    for (const [at, values] of expected) {
        const { captureId } = await create(host, at);
        const { status, startTime, projectId, sectionId, areaId, viewSectionIds } = task(captureId);
        expect({ at, status, startTime, projectId, sectionId, areaId, viewSectionIds }).toMatchObject({ at, ...values });
    }
    expect(host.openPlacedCapture(place('area:work', 'later')).ok).toBe(false);
});

it('creates and places the to-do in one save, once, with one Undo', async () => {
    const host = await fixture(['one', 'two', 'three'].map((id, order) => row(id, { projectId: 'p', sectionId: 'a', order })));
    const at = place('project:p', 'section:a', 'two', false, readProject(host).revision);
    const { captureId, options, undo } = await create(host, at);
    await flushPendingSave();
    const written = saves.filter(data => data.tasks.some(({ id }) => id === captureId));
    expect(written[0].tasks.find(({ id }) => id === captureId)!.order).toBe(task(captureId).order);
    expect(projectOrder(host)).toEqual(['one', 'New', 'two', 'three']);

    unwrap(await host.submitQuickCapture({ captureId, text: 'New', options }));
    expect(useTaskStore.getState().tasks).toHaveLength(4);

    unwrap(await host.dropListRows({ requestId: crypto.randomUUID(), undo: undo! }));
    expect(projectOrder(host)).toEqual(['one', 'two', 'three']);
});

it('refuses the Undo of a new to-do that was edited since', async () => {
    const host = await fixture();
    const { captureId, undo } = await create(host, place('today', 'main'));
    await useTaskStore.getState().updateTask(captureId, { title: 'Edited' });
    expect((await host.dropListRows({ requestId: crypto.randomUUID(), undo: undo! })).ok).toBe(false);
    expect(task(captureId).deletedAt).toBeUndefined();
});

it('keeps the shown order of lists that were never arranged', async () => {
    const at = (minute: number) => new Date(Date.parse(stamp) + minute * 1000).toISOString();
    const host = await fixture([
        ...['i1', 'i2', 'i3'].map((id, i) => row(id, { status: 'inbox', createdAt: at(i) })),
        ...['s1', 's2', 's3'].map((id, i) => row(id, { status: 'someday', createdAt: at(3 - i), ...(i === 1 ? { projectId: 'p' } : {}) })),
    ]);
    const inbox = () => unwrap(host.getInboxView({ offset: 0, limit: 10 }));
    const someday = () => unwrap(host.getSomedayView({ offset: 0, limit: 10, groupBy: 'none' }));
    await create(host, place('inbox', 'main', 'i2', true, inbox().revision));
    expect(titles(inbox())).toEqual(['i1', 'i2', 'New', 'i3']);
    await create(host, place('someday', 'main', 's2', true, someday().revision));
    expect(titles(someday())).toEqual(['s1', 's2', 'New', 's3']);
});

it('uses the other neighbour when the list changed while the title was typed', async () => {
    const host = await fixture(['one', 'two', 'three'].map((id, order) => row(id, { projectId: 'p', sectionId: 'a', order })));
    const { options } = unwrap(host.openPlacedCapture(place('project:p', 'section:a', 'two', false, readProject(host).revision)));
    await useTaskStore.getState().deleteTask('two');
    unwrap(await host.submitQuickCapture({ captureId: crypto.randomUUID(), text: 'New', options }));
    expect(projectOrder(host)).toEqual(['one', 'New', 'three']);
});

it('still creates the to-do when its heading was deleted while the title was typed', async () => {
    const host = await fixture([row('one', { projectId: 'p', sectionId: 'a', order: 0 })]);
    const { options } = unwrap(host.openPlacedCapture(place('project:p', 'section:a', 'one', true, readProject(host).revision)));
    await useTaskStore.getState().deleteSection('a');
    const captureId = crypto.randomUUID();
    expect(unwrap(await host.submitQuickCapture({ captureId, text: 'New', options })).kind).toBe('saved');
    expect(task(captureId)).toMatchObject({ projectId: 'p', sectionId: undefined });
});

it('puts a new heading above the tasks below the drop, once', async () => {
    const tomorrow = getThingsUpcomingDays(new Date())[0];
    const host = await fixture([
        ...['one', 'two', 'three'].map((id, order) => row(id, { projectId: 'p', sectionId: 'a', order })),
        row('later', { projectId: 'p', sectionId: 'a', order: 4, startTime: tomorrow }),
    ]);
    const heading = unwrap(host.getHeadingPlace(place('project:p', 'section:a', 'two', false, readProject(host).revision)));
    await useTaskStore.getState().deleteTask('two');
    const request = { requestId: crypto.randomUUID(), title: 'Middle', place: heading };
    const { sectionId } = unwrap(await host.createPlacedHeading(request));
    expect(unwrap(await host.createPlacedHeading(request)).sectionId).toBe(sectionId);
    expect(['one', 'three', 'later'].map(id => task(id).sectionId)).toEqual(['a', sectionId, 'a']);
    const sections = [...useTaskStore.getState().sections].sort((a, b) => a.order - b.order);
    expect(sections.map(({ title }) => title)).toEqual(['a', 'Middle', 'b']);
    expect((await host.createPlacedHeading({ ...request, requestId: crypto.randomUUID(), title: ' ' })).ok).toBe(false);
});

const inA = (id: string, order: number, fields: Partial<Task> = {}) => row(id, { projectId: 'p', sectionId: 'a', order, ...fields });
const submit = async (host: Host, options: ReturnType<typeof optionsAt>, text = 'New') => {
    const reply = unwrap(await host.submitQuickCapture({ captureId: crypto.randomUUID(), text, options }));
    if (reply.kind !== 'saved') throw new Error(reply.kind);
    return reply;
};
const optionsAt = (host: Host, at: ListPlace) => unwrap(host.openPlacedCapture(at)).options;
const inboxView = (host: Host, params: object = {}) => unwrap(host.getInboxView({ offset: 0, limit: 20, ...params }));
const undoRequest = (undo: string) => ({ requestId: crypto.randomUUID(), undo });

it('leaves Someday, Reference and later tasks under their heading when a new one splits it', async () => {
    const host = await fixture([
        inA('one', 0), inA('idea', 1, { status: 'someday' }), inA('two', 2), inA('note', 3, { status: 'reference' }), inA('three', 4),
    ]);
    const heading = unwrap(host.getHeadingPlace(place('project:p', 'section:a', 'two', false, readProject(host).revision)));
    const { sectionId } = unwrap(await host.createPlacedHeading({ requestId: crypto.randomUUID(), title: 'Middle', place: heading }));
    expect(['one', 'idea', 'two', 'note', 'three'].map(id => task(id).sectionId)).toEqual(['a', 'a', sectionId, 'a', sectionId]);
});

it('refuses a new heading when its anchor heading is gone or the project was archived', async () => {
    const host = await fixture([inA('one', 0)]);
    const headingAt = (group: string) => unwrap(host.getHeadingPlace(place('project:p', group, null, false, readProject(host).revision)));
    const write = (at: ReturnType<typeof headingAt>) => host.createPlacedHeading({ requestId: crypto.randomUUID(), title: 'New', place: at });
    const inSection = headingAt('section:a');
    const inMain = headingAt('main');
    await useTaskStore.getState().deleteSection('a');
    expect((await write(inSection)).ok).toBe(false);
    await useTaskStore.getState().updateProject('p', { status: 'archived' });
    expect((await write(inSection)).ok).toBe(false);
    expect((await write(inMain)).ok).toBe(false);
    expect(useTaskStore.getState()._allSections.map(({ title }) => title)).toEqual(['a', 'b']);
});

it('keeps the tasks of a folded heading when a new heading is dropped on it', async () => {
    const host = await fixture([inA('one', 0), inA('two', 1)]);
    const folded = unwrap(host.getProjectDetailFilterView({
        projectId: 'p', offset: 0, limit: 20, filters: {}, showCompleted: false, showLater: false, collapsedSectionIds: ['a'],
    }));
    const heading = unwrap(host.getHeadingPlace(place('project:p', 'section:a', null, false, folded.revision)));
    unwrap(await host.createPlacedHeading({ requestId: crypto.randomUUID(), title: 'Next', place: heading }));
    expect(['one', 'two'].map(id => task(id).sectionId)).toEqual(['a', 'a']);

    const options = optionsAt(host, place('project:p', 'section:a', null, false, unwrap(host.getProjectDetailFilterView({
        projectId: 'p', offset: 0, limit: 20, filters: {}, showCompleted: false, showLater: false, collapsedSectionIds: ['a'],
    })).revision));
    await submit(host, options);
    expect(projectOrder(host)).toEqual(['New', 'one', 'two']);
});

it('puts every order back with the Undo of a new to-do', async () => {
    const host = await fixture(['one', 'two', 'waiting'].map((id, i) => row(id, {
        areaId: 'work', status: id === 'waiting' ? 'waiting' : 'next', createdAt: new Date(Date.parse(stamp) + i * 1000).toISOString(),
    })));
    const orders = () => ['one', 'two', 'waiting'].map(id => task(id).boardOrder);
    const before = orders();
    const anytime = unwrap(host.getThingsListView({ list: 'anytime', offset: 0, limit: 20 }));
    const { undo } = await create(host, place('anytime', 'area:work', 'one', true, anytime.revision));
    expect(orders()).not.toEqual(before);
    await flushPendingSave();
    saves = [];
    unwrap(await host.dropListRows(undoRequest(undo!)));
    await flushPendingSave();
    expect(orders()).toEqual(before);
    expect(saves).toHaveLength(1);
});

it('stays first or last when the first or last row disappears while the title is typed', async () => {
    const host = await fixture([inA('one', 0), inA('two', 1), inA('three', 2)]);
    const { revision } = readProject(host);
    const first = optionsAt(host, place('project:p', 'section:a', 'one', false, revision));
    const last = optionsAt(host, place('project:p', 'section:a', 'three', true, revision));
    await useTaskStore.getState().batchDeleteTasks(['one', 'three']);
    await submit(host, first, 'First');
    await submit(host, last, 'Last');
    expect(projectOrder(host)).toEqual(['First', 'two', 'Last']);
});

it('ignores a neighbour that moved to another group', async () => {
    const host = await fixture([inA('one', 0), inA('two', 1), inA('three', 2)]);
    const options = optionsAt(host, place('project:p', 'section:a', 'two', false, readProject(host).revision));
    await useTaskStore.getState().updateTask('two', { sectionId: 'b' });
    await submit(host, options);
    expect(projectOrder(host)).toEqual(['one', 'New', 'three', 'two']);
});

it('ignores a neighbour that moved to another group of the Inbox', async () => {
    const host = await fixture(['i1', 'i2', 'i3'].map((id, i) => row(id, { status: 'inbox', projectId: 'p', boardOrder: i * 10 })));
    const { revision } = inboxView(host, { groupBy: 'project' });
    const inGroup = optionsAt(host, place('inbox', 'project:p', 'i2', false, revision));
    await useTaskStore.getState().updateTask('i2', { projectId: undefined, boardOrder: 90 });
    await submit(host, inGroup);
    expect(titles(inboxView(host, { groupBy: 'project' }))).toEqual(['i1', 'New', 'i3', 'i2']);
});

it('drops the position when the destination or the date moves the to-do elsewhere', async () => {
    const host = await fixture([inA('one', 0), inA('two', 1), row('other', { projectId: 'p', sectionId: 'b', order: 0 })]);
    const options = optionsAt(host, place('project:p', 'section:a', 'one', false, readProject(host).revision));
    const orders = () => ['one', 'two', 'other'].map(id => task(id).order);
    const before = orders();
    const moved = await submit(host, { ...options, sectionId: 'b' });
    expect(task(moved.taskId)).toMatchObject({ sectionId: 'b' });
    expect(task(moved.taskId).order).toBeGreaterThan(0);
    const later = await submit(host, { ...options, startTime: getThingsUpcomingDays(new Date())[3] });
    expect(task(later.taskId).order).toBeGreaterThan(0);
    expect(orders()).toEqual(before);
});

it('opens the next capture from the saved to-do, right after it', async () => {
    const host = await fixture([inA('one', 0), inA('two', 1), row('other', { projectId: 'p', sectionId: 'b', order: 5 })]);
    const options = { ...optionsAt(host, place('project:p', 'section:a', 'two', false, readProject(host).revision)), addAnother: true };
    const same = await submit(host, options, 'First');
    await submit(host, same.reset!.options, 'Second');
    expect(projectOrder(host)).toEqual(['one', 'First', 'Second', 'two', 'other']);

    const elsewhere = await submit(host, { ...options, projectId: null, sectionId: undefined, areaId: 'work' }, 'Away');
    expect(elsewhere.reset!.options).toMatchObject({ projectId: null, areaId: 'work', status: 'next', addAnother: true });
    expect(elsewhere.reset!.options.sectionId).toBeUndefined();
});

it('creates in the Inbox with the area it is filtered on, and keeps the group of the drop', async () => {
    const host = await fixture([row('mine', { status: 'inbox', areaId: 'work' }), row('loose', { status: 'inbox' })]);
    unwrap(await host.setAreaFilter({ included: ['work'], excluded: [] }));
    const filtered = inboxView(host);
    await submit(host, optionsAt(host, place('inbox', 'main', 'mine', true, filtered.revision)));
    expect(titles(inboxView(host))).toEqual(['mine', 'New']);
    unwrap(await host.setAreaFilter({ included: [], excluded: [] }));

    for (const [groupBy, group] of [['project', 'project:p'], ['area', 'work'], ['area', 'general']] as const) {
        const view = inboxView(host, { groupBy });
        expect(view.drag.create).toContain('main');
        const { taskId } = await submit(host, optionsAt(host, place('inbox', group, null, false, view.revision)), group);
        const item = inboxView(host, { groupBy }).items.find(entry => 'row' in entry && entry.row.id === taskId);
        expect(item).toMatchObject({ groupId: group });
    }
});

it('hides the areas left out of the filter in the Inbox', async () => {
    const host = await fixture([row('mine', { status: 'inbox', areaId: 'work' }), row('loose', { status: 'inbox' })]);
    unwrap(await host.setAreaFilter({ included: [], excluded: ['work'] }));
    expect(titles(inboxView(host))).toEqual(['loose']);
    expect(inboxView(host).process?.count).toBe(2);
});

it('offers to lift the area filter when it is what empties the Inbox', async () => {
    const onlyWork = await fixture([row('loose', { status: 'inbox' })], { filters: { areaId: 'work', areaIds: ['work'], excludedAreaIds: [] } });
    expect(inboxView(onlyWork).empty).toMatchObject({ actionLabel: 'All areas', action: { areaFilter: { included: [], excluded: [] } } });
    unwrap(await onlyWork.setAreaFilter({ included: [], excluded: [] }));
    expect(titles(inboxView(onlyWork))).toEqual(['loose']);
});

it('invites a capture in an Inbox that is empty under every area', async () => {
    const bare = await fixture([], { filters: { areaId: 'work', areaIds: ['work'], excludedAreaIds: [] } });
    expect(inboxView(bare).empty.action).toHaveProperty('capture');
});

it('creates without an exact position in a list with its own sort', async () => {
    const host = await fixture(['a1', 'b1'].map(id => row(id, { status: 'inbox' })), { taskSortBy: 'title' });
    const view = inboxView(host);
    expect(view.drag).toMatchObject({ manual: false, create: ['main'] });
    const options = optionsAt(host, place('inbox', 'main', 'a1', false, view.revision));
    expect(options.place).toEqual({});
    await submit(host, options, 'c1');
    expect(titles(inboxView(host))).toEqual(['a1', 'b1', 'c1']);
    expect(task('a1').boardOrder).toBeUndefined();
});

it('leaves the creation intact if a renumbered neighbour was edited before Undo replay', async () => {
    const host = await fixture([inA('one', 0), inA('two', 1)]);
    const { captureId, undo } = await create(host, place('project:p', 'section:a', 'two', false, readProject(host).revision));
    expect(task('two').order).not.toBe(1);
    await useTaskStore.getState().updateTask('two', { title: 'Edited' });
    await flushPendingSave();
    const restarted = await fixture(saves[saves.length - 1].tasks);
    expect(await restarted.dropListRows(undoRequest(undo!))).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
    expect(task(captureId).deletedAt).toBeUndefined();
    expect(task('two').title).toBe('Edited');
});

it('places pasted lines in order, with one Undo for all', async () => {
    const host = await fixture([inA('one', 0), inA('two', 1)]);
    const options = optionsAt(host, place('project:p', 'section:a', 'two', false, readProject(host).revision));
    const captureIds = ['l1', 'l2', 'l3'].map(() => crypto.randomUUID());
    const snapshot = unwrap(await host.createQuickCaptureSnapshot())!;
    const reply = unwrap(await host.submitQuickCaptureLines({ text: 'l1\nl2\nl3', options, captureIds, snapshotFileName: snapshot.fileName }));
    expect(projectOrder(host)).toEqual(['one', 'l1', 'l2', 'l3', 'two']);
    const inverse = JSON.stringify(undoRequest(reply.kind === 'saved' ? reply.undo! : ''));
    await flushPendingSave();
    const restarted = await fixture(saves[saves.length - 1].tasks);
    unwrap(await restarted.dropListRows(JSON.parse(inverse)));
    unwrap(await restarted.dropListRows(JSON.parse(inverse)));
    expect(projectOrder(restarted)).toEqual(['one', 'two']);
    expect(['one', 'two'].map(id => task(id).order)).toEqual([0, 1]);
});
