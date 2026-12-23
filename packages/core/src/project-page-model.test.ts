import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { en } from './i18n/locales/en';
import { generateUUID } from './uuid';
import { EMPTY_LIST_FILTER_STATE } from './list-filter-state';
import { createNativeHostContract, type NativeHostResult, type NativeProjectDetailItem } from './native-host-contract';
import { getStorageAdapter, resetForTests, setStorageAdapter, useTaskStore } from './store';
import { getThingsDay, getThingsUpcomingDays } from './things-lists';
import type { AppData, Project, Section, Task } from './types';

const adapter = getStorageAdapter();
const stamp = new Date().toISOString();
const [tomorrow] = getThingsUpcomingDays(new Date());
const base = { createdAt: stamp, updatedAt: stamp };
const unwrap = <T>(result: NativeHostResult<T>): T => {
    if (!result.ok) throw new Error(result.error.message);
    return result.value;
};
const task = (id: string, order: number, fields: Partial<Task> = {}): Task => ({
    ...base, id, title: id, status: 'next', tags: [], contexts: [], projectId: 'p', order, ...fields,
});
const section = (id: string, order: number): Section => ({ ...base, id, projectId: 'p', title: id, order, isCollapsed: false });
const project: Project = { ...base, id: 'p', title: 'p', status: 'active', color: '#000000', order: 0, tagIds: [] };

const tasks = [
    task('b-active', 0, { sectionId: 'b' }),
    task('a-someday', 1, { sectionId: 'a', status: 'someday' }),
    task('a-active', 2, { sectionId: 'a' }),
    task('future', 3, { startTime: tomorrow }),
    task('active', 4),
    task('b-future', 5, { sectionId: 'b', startTime: tomorrow }),
    task('starred', 6, { startTime: tomorrow, isFocusedToday: true }),
    task('due-someday', 7, { status: 'someday', dueDate: getThingsDay(stamp) }),
    task('done', 8, { sectionId: 'a', status: 'done', completedAt: '2026-01-01T10:00:00.000Z' }),
    task('newly-done', 9, { status: 'done', completedAt: '2026-01-02T10:00:00.000Z' }),
];

const open = async (fields: Partial<Project> = {}, rows = tasks, extra: Partial<AppData> = {}) => {
    const data: AppData = { tasks: rows, projects: [{ ...project, ...fields }], sections: [section('b', 1), section('a', 0)], areas: [], settings: {}, ...extra };
    setStorageAdapter({ getData: async () => structuredClone(data), saveData: async () => undefined });
    const host = createNativeHostContract();
    unwrap(await host.activate({ writeSafetyReady: true }));
    return host;
};
const page = { projectId: 'p', showCompleted: false, showLater: false, collapsedSectionIds: [] as string[], filters: EMPTY_LIST_FILTER_STATE };
const ids = (items: NativeProjectDetailItem[]) => items.map((item) => (item.type === 'task' ? item.row.id : `${item.kind}:${item.id}`));

beforeEach(() => {
    resetForTests();
    useTaskStore.setState(useTaskStore.getInitialState());
});
afterEach(() => setStorageAdapter(adapter));

it('uses plain sentences for the English completion help and Inbox hint', () => {
    for (const key of ['projects.archiveHelp', 'inbox.emptyAddHint']) {
        expect(en[key]).toBeTruthy();
        expect(en[key]).not.toContain('—');
    }
});

describe('project text edits', () => {
    it.each(['title', 'notes'] as const)('protects the original %s while allowing a queued reversal and replay', async kind => {
        const host = await open({ title: 'A', supportNotes: 'A' });
        const write = (base: string, value: string) => host.runProjectEdit({
            projectId: 'p', requestId: generateUUID(), base, ...(kind === 'title' ? { kind, title: value } : { kind, text: value }),
        });
        expect(unwrap(await write('A', 'B')).outcome).toBe('saved');
        expect(unwrap(await write('A', 'B')).outcome).toBe('unchanged');
        expect(await write('A', 'C')).toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        expect(unwrap(await write('B', 'A')).outcome).toBe('saved');
        expect(useTaskStore.getState()._projectsById.get('p')).toMatchObject({ title: 'A', supportNotes: 'A' });
    });
});

describe('project page order', () => {
    const active = ['active', 'starred', 'due-someday', 'section:a', 'a-active', 'section:b', 'b-active'];
    const later = ['later:later', 'future', 'later-section:a', 'a-someday', 'later-section:b', 'b-future'];

    it('lists loose tasks, headings, later tasks, then finished tasks', async () => {
        const host = await open();
        const read = (view: Partial<typeof page>) => ids(unwrap(host.getProjectDetailFilterView({ ...page, ...view, offset: 0, limit: 50 })).items);
        expect(read({})).toEqual([...active, 'later:later', 'logged:logged']);
        expect(read({ showLater: true, showCompleted: true })).toEqual([...active, ...later, 'logged:logged', 'newly-done', 'done']);
        expect(read({ collapsedSectionIds: ['a'], showLater: true }))
            .toEqual([...active.filter((id) => id !== 'a-active'), ...later, 'logged:logged']);
    });

    it('keeps the same order across windows and selects only what is shown', async () => {
        const host = await open();
        const read = (offset: number, revision?: string) => unwrap(host.getProjectDetailFilterView({ ...page, showLater: true, offset, limit: 4, revision }));
        const first = read(0);
        const items = [...first.items];
        while (items.length < first.total) items.push(...read(items.length, first.revision).items);
        expect(ids(items)).toEqual([...active, ...later, 'logged:logged']);
        expect(host.getProjectDetailFilterView({ ...page, offset: 4, limit: 4, revision: first.revision }))
            .toMatchObject({ ok: false, error: { code: 'STALE_REVISION' } });
        const selected = unwrap(host.getBulkActions({ list: 'project', params: { ...page, filterSheetOpen: false }, taskIds: tasks.map(({ id }) => id) })).selectedIds;
        expect([...selected].sort()).toEqual(active.filter((id) => !id.includes(':')).sort());
    });

    it('returns title and progress independent of project list filters', async () => {
        const host = await open({ title: 'Plans' });
        const detail = unwrap(host.getProjectDetailFilterView({ ...page, offset: 0, limit: 1 }));
        expect(detail.project).toMatchObject({ title: 'Plans', progress: { completed: 2, total: 10 } });
    });

    it('shows owned and tagged references and their tokens, but only selects owned rows', async () => {
        const rows = [
            task('owned', 1, { status: 'reference', tags: ['#owned'] }),
            task('linked', 2, { status: 'reference', projectId: undefined, tags: ['#Work', '#linked'] }),
            task('unrelated', 3, { status: 'reference', projectId: undefined, tags: ['#other'] }),
        ];
        const host = await open({ tagIds: ['#work'] }, rows);
        const detail = unwrap(host.getProjectDetailFilterView({ ...page, offset: 0, limit: 50 }));
        expect(ids(detail.items)).toContain('owned');
        expect(detail.items).toContainEqual(expect.objectContaining({ externalReference: true, row: expect.objectContaining({ id: 'linked' }) }));
        expect(ids(detail.items)).not.toContain('unrelated');
        const tokens = unwrap(host.getProjectDetailFilterOptions({ ...page, picker: 'tokens', query: '', offset: 0, limit: 50 }));
        expect(tokens.items.map(item => item.value)).toEqual(expect.arrayContaining(['#owned', '#linked']));
        const bulk = unwrap(host.getBulkActions({ list: 'project', params: { ...page, filterSheetOpen: false }, taskIds: ['owned', 'linked'] }));
        expect(bulk.selectedIds).toEqual(['owned']);
        expect(bulk.selectableCount).toBe(1);
    });

    it('marks a reference owned by another project as external even on a read-only page', async () => {
        const host = await open({}, [task('linked', 1, { status: 'reference', projectId: 'q', tags: ['#work'] })], {
            projects: [{ ...project, status: 'archived', tagIds: ['#work'] }, { ...project, id: 'q' }],
        });
        const detail = unwrap(host.getProjectDetailFilterView({ ...page, offset: 0, limit: 50 }));
        expect(detail.readOnly).toBe(true);
        expect(detail.items).toContainEqual(expect.objectContaining({ externalReference: true, row: expect.objectContaining({ id: 'linked' }) }));
        expect(host.getBulkActions({ list: 'project', params: { ...page, filterSheetOpen: false }, taskIds: ['linked'] }).ok).toBe(false);
    });

    it('excludes references and tokens outside the selected area', async () => {
        const host = await open({ tagIds: ['#work'] }, [task('other', 1, { status: 'reference', projectId: 'q', tags: ['#work'] })], {
            projects: [{ ...project, tagIds: ['#work'] }, { ...project, id: 'q', areaId: 'other' }],
            areas: [{ ...base, id: 'other', name: 'Other', order: 0, color: '#000000' }],
            settings: { filters: { excludedAreaIds: ['other'] } },
        });
        expect(ids(unwrap(host.getProjectDetailFilterView({ ...page, offset: 0, limit: 50 })).items)).not.toContain('other');
        expect(unwrap(host.getProjectDetailFilterOptions({ ...page, picker: 'tokens', query: '', offset: 0, limit: 50 })).total).toBe(0);
    });

    it('applies a chosen sort inside each group', async () => {
        const host = await open({ taskSortBy: 'title' });
        const { items } = unwrap(host.getProjectDetailFilterView({ ...page, showLater: true, offset: 0, limit: 50 }));
        expect(ids(items)).toEqual(['active', 'due-someday', 'starred', ...active.slice(3), ...later, 'logged:logged']);
    });

    it('leaves the tasks of an archived project in place', async () => {
        const host = await open({ status: 'archived' });
        const { items, readOnly } = unwrap(host.getProjectDetailFilterView({ ...page, offset: 0, limit: 50 }));
        expect(readOnly).toBe(true);
        expect(ids(items)).toEqual(['due-someday', 'future', 'active', 'starred', 'newly-done', 'section:a', 'a-someday', 'a-active', 'done', 'section:b', 'b-active', 'b-future']);
    });
});
