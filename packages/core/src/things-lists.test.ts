import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDateFormatter } from './date';
import type { ExternalCalendarEvent } from './ics';
import {
    createThingsListContext,
    getThingsCounts,
    getThingsCreateDefaults,
    getThingsListsValidUntil,
    getThingsMovePatch,
    getThingsUpcomingDays,
    isTaskInThingsList,
    type ThingsDestination,
    type ThingsList,
} from './things-lists';
import { buildThingsListContent, buildThingsListViewModel, type ThingsListInput } from './things-lists-model';
import type { Area, Project, Section, Task } from './types';

const now = new Date(2026, 9, 21, 10, 0);
const stamp = '2026-10-01T08:00:00.000Z';

const task = (id: string, fields: Partial<Task> = {}): Task => ({
    id, title: id, status: 'next', tags: [], contexts: [], createdAt: stamp, updatedAt: stamp, ...fields,
});
const project = (id: string, fields: Partial<Project> = {}): Project => ({
    id, title: id, status: 'active', color: '#000000', order: 0, tagIds: [], createdAt: stamp, updatedAt: stamp, ...fields,
});
const area = (id: string, order: number): Area => ({
    id, name: id, color: '#000000', order, createdAt: stamp, updatedAt: stamp,
});
const section = (id: string, projectId: string, order: number): Section => ({
    id, projectId, title: id, order, createdAt: stamp, updatedAt: stamp,
});
const event = (id: string, start: string, end: string): ExternalCalendarEvent => ({
    id, sourceId: 'calendar', title: id, start, end, allDay: false,
});

const SCHEDULE_LISTS: ThingsList[] = ['inbox', 'today', 'upcoming', 'anytime', 'someday', 'logbook', 'waiting', 'reference'];
const listsOf = (item: Task, projects: Project[] = [], at = now): ThingsList[] => {
    const context = createThingsListContext(projects, at);
    return SCHEDULE_LISTS.filter((list) => isTaskInThingsList(item, list, context));
};
const layout = (input: Partial<ThingsListInput> & Pick<ThingsListInput, 'list' | 'tasks'>): Record<string, string[]> => (
    Object.fromEntries(buildThingsListContent({ now, projects: [], ...input }).groups
        .map((group) => [group.id, group.tasks.map((item) => item.id)]))
);

beforeEach(() => {
    vi.stubEnv('TZ', 'Europe/Paris');
});
afterEach(() => {
    vi.unstubAllEnvs();
});

describe('membership', () => {
    it.each<[string, Partial<Task>, ThingsList[]]>([
        ['undated', {}, ['anytime']],
        ['starts today', { startTime: '2026-10-21' }, ['today', 'anytime']],
        ['starts late tonight', { startTime: '2026-10-21T23:59' }, ['today', 'anytime']],
        ['starts at next midnight', { startTime: '2026-10-22T00:00' }, ['upcoming']],
        ['UTC instant that is tomorrow locally', { startTime: '2026-10-21T22:30:00.000Z' }, ['upcoming']],
        ['due today', { dueDate: '2026-10-21' }, ['today', 'anytime']],
        ['overdue but deferred', { startTime: '2026-10-25', dueDate: '2026-10-20' }, ['today']],
        ['due later', { dueDate: '2026-10-25' }, ['upcoming', 'anytime']],
        ['starred and deferred', { startTime: '2026-10-25', isFocusedToday: true }, ['today']],
        ['inbox', { status: 'inbox' }, ['inbox']],
        ['inbox due today', { status: 'inbox', dueDate: '2026-10-21' }, ['inbox', 'today']],
        ['someday with a past start', { status: 'someday', startTime: '2026-10-20' }, ['someday']],
        ['someday due today', { status: 'someday', dueDate: '2026-10-21' }, ['today', 'someday']],
        ['started, due later', { startTime: '2026-10-20', dueDate: '2026-10-25' }, ['today', 'anytime']],
        ['waiting', { status: 'waiting' }, ['waiting']],
        ['waiting, due today', { status: 'waiting', dueDate: '2026-10-21' }, ['today', 'waiting']],
        ['waiting, starts later', { status: 'waiting', startTime: '2026-10-25' }, ['upcoming', 'waiting']],
        ['someday, starts later', { status: 'someday', startTime: '2026-10-25' }, ['upcoming', 'someday']],
        ['reference', { status: 'reference', dueDate: '2026-10-21' }, ['reference']],
        ['done', { status: 'done', dueDate: '2026-10-21', isFocusedToday: true }, ['logbook']],
        ['deleted', { deletedAt: stamp, dueDate: '2026-10-21' }, []],
        ['purged', { status: 'done', purgedAt: stamp }, []],
    ])('%s', (_name, fields, expected) => {
        expect(listsOf(task('a', fields))).toEqual(expected);
    });

    it('follows the state of the project', () => {
        const due = { projectId: 'p', dueDate: '2026-10-21' };
        expect(listsOf(task('a', due), [project('p', { status: 'someday' })])).toEqual(['today']);
        expect(listsOf(task('a', { projectId: 'p', dueDate: '2026-10-25' }), [project('p', { status: 'someday' })])).toEqual(['upcoming']);
        expect(listsOf(task('a', { projectId: 'p' }), [project('p', { status: 'someday' })])).toEqual([]);
        expect(listsOf(task('a', due), [project('p', { status: 'archived' })])).toEqual([]);
        expect(listsOf(task('a', due), [project('p', { deletedAt: stamp })])).toEqual([]);
        expect(listsOf(task('a', { status: 'inbox', projectId: 'p' }), [project('p', { status: 'someday' })])).toEqual([]);
        expect(listsOf(task('a', { status: 'done', projectId: 'p' }), [project('p', { status: 'archived' })])).toEqual(['logbook']);
    });

    it('separates open work from the history of an archived project', () => {
        const items = [task('open', { projectId: 'p' }), task('done', { projectId: 'p', status: 'done' }), task('loose', { areaId: 'a' })];
        const members = (list: ThingsList, status: Project['status']) => {
            const context = createThingsListContext([project('p', { status })], now);
            return items.filter((item) => isTaskInThingsList(item, list, context)).map((item) => item.id);
        };
        expect(members('project:p', 'active')).toEqual(['open']);
        expect(members('project:p', 'archived')).toEqual(['done']);
        expect(members('area:a', 'active')).toEqual(['loose']);
    });
});

describe('day boundaries', () => {
    it('moves a task from Upcoming to Today at local midnight', () => {
        const item = task('a', { startTime: '2026-10-22' });
        expect(listsOf(item, [], new Date(2026, 9, 21, 23, 59, 59))).toEqual(['upcoming']);
        expect(listsOf(item, [], new Date(2026, 9, 22, 0, 0))).toEqual(['today', 'anytime']);
    });

    it('puts starts from 18:00 today in the evening and returns them to Today the next day', () => {
        const tasks = [
            task('before', { startTime: '2026-10-21T17:59' }),
            task('evening', { startTime: '2026-10-21T18:00' }),
            task('instant', { startTime: '2026-10-21T17:00:00.000Z' }),
            task('date-only', { startTime: '2026-10-21' }),
        ];
        expect(layout({ list: 'today', tasks })).toEqual({ main: ['before', 'date-only'], evening: ['evening', 'instant'] });
        expect(layout({ list: 'today', tasks, now: new Date(2026, 9, 22, 19) }).evening).toBeUndefined();
    });

    it('refreshes at local evening and midnight across both clock changes', () => {
        const autumn = new Date(2026, 9, 25, 0, 30);
        const spring = new Date(2026, 2, 29, 0, 30);
        expect(new Date(2026, 9, 26).getTime() - new Date(2026, 9, 25).getTime()).toBe(25 * 3_600_000);
        expect(getThingsListsValidUntil(autumn)).toBe(new Date(2026, 9, 25, 18).getTime());
        expect(getThingsListsValidUntil(new Date(2026, 9, 25, 18))).toBe(new Date(2026, 9, 26).getTime());
        expect(getThingsListsValidUntil(spring)).toBe(new Date(2026, 2, 29, 18).getTime());
        expect(getThingsListsValidUntil(new Date(2026, 2, 29, 23))).toBe(new Date(2026, 2, 30).getTime());
        expect(getThingsUpcomingDays(new Date(2026, 9, 23, 23, 30)).slice(0, 4))
            .toEqual(['2026-10-24', '2026-10-25', '2026-10-26', '2026-10-27']);
        expect(new Set(getThingsUpcomingDays(new Date(2026, 2, 27, 23, 30))).size).toBe(7);
    });
});

describe('patches', () => {
    const destinations: ThingsDestination[] = [
        'inbox', 'today', 'evening', 'upcoming', 'anytime', 'someday', 'logbook', 'waiting', 'reference',
        'day:2026-10-21', 'day:2026-10-25', 'project:p', 'area:a',
    ];

    it('never writes a deadline or sets a star', () => {
        for (const destination of destinations) {
            for (const patch of [getThingsMovePatch(destination, task('a'), now), getThingsCreateDefaults(destination, now)]) {
                expect(patch ?? {}).not.toHaveProperty('dueDate');
                expect(patch?.isFocusedToday).not.toBe(true);
            }
        }
    });

    it('lands the task in the list it was moved to', () => {
        const dated = task('a', { status: 'waiting', startTime: '2026-10-25T09:00', dueDate: '2026-11-02', projectId: 'q', sectionId: 's' });
        const projects = [project('p'), project('q')];
        const moved = (destination: ThingsDestination) => ({ ...dated, ...getThingsMovePatch(destination, dated, now) });
        const context = createThingsListContext(projects, now);
        for (const list of ['inbox', 'today', 'anytime', 'someday', 'project:p', 'area:a'] as const) {
            expect(isTaskInThingsList(moved(list), list, context)).toBe(true);
        }
        expect(layout({ list: 'today', projects, tasks: [moved('evening')] })).toEqual({ evening: ['a'] });
        expect(layout({ list: 'upcoming', projects, tasks: [moved('day:2026-10-26')] })['day:2026-10-26']).toEqual(['a']);
        expect(moved('project:p')).toMatchObject({ projectId: 'p', sectionId: undefined, startTime: '2026-10-25T09:00' });
        for (const destination of ['upcoming', 'logbook', 'waiting', 'reference', 'day:2026-02-30', 'project:', 'area:'] as const) {
            expect(getThingsMovePatch(destination, dated, now)).toBeUndefined();
        }
    });

    it('keeps a star in Today, clears it elsewhere and drops one that only waits for its date', () => {
        const starred = task('a', { isFocusedToday: true, startTime: '2026-10-21' });
        for (const destination of ['today', 'evening', 'day:2026-10-21'] as const) {
            expect(getThingsMovePatch(destination, starred, now)).not.toHaveProperty('isFocusedToday');
            expect(getThingsMovePatch(destination, { ...starred, startTime: '2026-10-25' }, now)).toHaveProperty('isFocusedToday', false);
        }
        for (const destination of ['inbox', 'anytime', 'someday', 'day:2026-10-25'] as const) {
            expect(getThingsMovePatch(destination, starred, now)).toHaveProperty('isFocusedToday', false);
        }
    });

    it('keeps a task waiting when only its date changes', () => {
        for (const destination of ['today', 'evening', 'day:2026-10-25'] as const) {
            expect(getThingsMovePatch(destination, task('a', { status: 'waiting' }), now)).toHaveProperty('status', 'waiting');
            expect(getThingsMovePatch(destination, task('a', { status: 'someday' }), now)).toHaveProperty('status', 'next');
        }
    });

    it('promotes only inbox tasks when filing them', () => {
        for (const destination of ['project:p', 'area:a'] as const) {
            expect(getThingsMovePatch(destination, task('a', { status: 'inbox' }), now)).toHaveProperty('status', 'next');
            for (const status of ['waiting', 'someday', 'reference'] as const) {
                expect(getThingsMovePatch(destination, task('a', { status }), now)).not.toHaveProperty('status');
            }
        }
    });

    it.each<[string, Partial<Task>, ThingsDestination, string]>([
        ['date only', { startTime: '2026-10-20' }, 'day:2026-10-25', '2026-10-25'],
        ['local time', { startTime: '2026-10-20T09:30' }, 'day:2026-10-26', '2026-10-26T09:30'],
        ['instant across the clock change', { startTime: '2026-10-20T07:30:00.000Z' }, 'day:2026-10-26', '2026-10-26T08:30:00.000Z'],
        ['this evening', { startTime: '2026-10-21T18:00', reminderPolicy: 'inherit' }, 'day:2026-10-25', '2026-10-25'],
        ['this evening back to today', { startTime: '2026-10-21T18:00' }, 'today', '2026-10-21'],
        ['reminder at 18:00', { startTime: '2026-10-21T18:00', reminderPolicy: 'send' }, 'day:2026-10-25', '2026-10-25T18:00'],
        ['advance reminder at 18:00', { startTime: '2026-10-21T18:00', startReminderLeadMinutes: 15 }, 'day:2026-10-25', '2026-10-25T18:00'],
        ['later evening time', { startTime: '2026-10-25T20:00' }, 'evening', '2026-10-21T20:00'],
        ['morning time to the evening', { startTime: '2026-10-25T09:00' }, 'evening', '2026-10-21T18:00'],
    ])('moves the start: %s', (_name, fields, destination, expected) => {
        expect(getThingsMovePatch(destination, task('a', fields), now)?.startTime).toBe(expected);
    });

    it('creates a task inside the open list', () => {
        const context = createThingsListContext([project('p')], now);
        for (const list of ['inbox', 'today', 'upcoming', 'anytime', 'someday', 'waiting', 'reference', 'project:p', 'area:a'] as const) {
            expect(isTaskInThingsList(task('a', getThingsCreateDefaults(list, now)), list, context)).toBe(true);
        }
        expect(getThingsCreateDefaults('logbook', now)).toBeUndefined();
        expect(getThingsCreateDefaults('project:p', now, { sectionId: 's', tag: 't' })).toMatchObject({ sectionId: 's', tags: ['t'] });
    });
});

describe('groups', () => {
    it('lists seven days, then months, with events on their days', () => {
        const input = {
            list: 'upcoming' as const,
            tasks: [
                task('january', { startTime: '2027-01-04' }),
                task('month-end', { startTime: '2026-10-30' }),
                task('month-start', { dueDate: '2026-10-29' }),
                task('soon', { startTime: '2026-10-28', dueDate: '2026-12-01' }),
            ],
            events: [event('overnight', '2026-10-22T23:00', '2026-10-23T01:00'), event('today', '2026-10-21T09:00', '2026-10-21T10:00')],
        };
        const result = layout(input);
        expect(Object.keys(result)).toEqual([
            'day:2026-10-22', 'day:2026-10-23', 'day:2026-10-24', 'day:2026-10-25', 'day:2026-10-26', 'day:2026-10-27',
            'day:2026-10-28', 'month:2026-10', 'month:2027-01',
        ]);
        expect(result['day:2026-10-28']).toEqual(['soon']);
        expect(result['month:2026-10']).toEqual(['month-start', 'month-end']);
        const content = (list: ThingsList) => buildThingsListContent({ ...input, list, now, projects: [] }).groups
            .flatMap((group) => group.events.map((item) => [group.id, item.id]));
        expect(content('upcoming')).toEqual([['day:2026-10-22', 'overnight'], ['day:2026-10-23', 'overnight']]);
        expect(content('today')).toEqual([['main', 'today']]);
    });

    it('orders areas and projects and keeps manual order inside them', () => {
        const tasks = [
            task('second', { projectId: 'home-project', boardOrder: 2 }),
            task('first', { projectId: 'home-project', boardOrder: 1 }),
            task('work-loose', { areaId: 'work' }),
            task('loose'),
            task('solo', { projectId: 'no-area' }),
        ];
        expect(layout({
            list: 'anytime',
            tasks,
            projects: [project('home-project', { areaId: 'home' }), project('no-area'), project('empty', { areaId: 'work' })],
            areas: [area('home', 1), area('work', 0)],
        })).toEqual({
            main: ['loose'],
            'project:no-area': ['solo'],
            'area:work': ['work-loose'],
            'area:home': [],
            'project:home-project': ['first', 'second'],
        });
    });

    it('hides later and completed project tasks until asked', () => {
        const tasks = [
            task('later', { projectId: 'p', startTime: '2026-11-01' }),
            task('b', { projectId: 'p', sectionId: 's', order: 1 }),
            task('a', { projectId: 'p', sectionId: 's', order: 0 }),
            task('unknown-section', { projectId: 'p', sectionId: 'gone' }),
            task('done', { projectId: 'p', status: 'done', completedAt: stamp }),
        ];
        const input = { list: 'project:p' as const, tasks, projects: [project('p')], sections: [section('empty', 'p', 1), section('s', 'p', 0)] };
        expect(layout(input)).toEqual({ main: ['unknown-section'], 'section:s': ['a', 'b'], 'section:empty': [] });
        expect(buildThingsListContent({ ...input, now })).toMatchObject({ laterCount: 1, completedCount: 1 });
        expect(layout({ ...input, includeLater: true, includeCompleted: true }))
            .toMatchObject({ main: ['later', 'unknown-section'], completed: ['done'] });
    });

    it('groups the logbook by local completion day, newest first', () => {
        const done = (id: string, completedAt: string) => task(id, { status: 'done', completedAt });
        expect(layout({
            list: 'logbook',
            tasks: [done('old', '2026-10-19T10:00:00.000Z'), done('early', '2026-10-19T22:30:00.000Z'), done('late', '2026-10-20T15:00:00.000Z')],
        })).toEqual({ 'completed:2026-10-20': ['late', 'early'], 'completed:2026-10-19': ['old'] });
    });
});

describe('repeat projections', () => {
    it('shows each series once per scheduled day, preferring saved occurrences', () => {
        const daily = (id: string, startTime: string, seriesId = id) => task(id, {
            startTime, recurrence: { rule: 'daily', strategy: 'strict', seriesId }, tags: ['#work'],
        });
        const tasks = [
            daily('source', '2026-10-20'), daily('saved', '2026-10-22', 'source'),
            task('deadline', { dueDate: '2026-10-20', recurrence: 'daily', tags: ['#work'] }),
            task('fluid', { startTime: '2026-10-20', recurrence: { rule: 'daily', strategy: 'fluid' }, tags: ['#work'] }),
            task('other', { startTime: '2026-10-20', recurrence: 'daily' }),
        ];
        const rows = (list: ThingsList) => buildThingsListViewModel({
            list, now, tasks, projects: [], tag: '#work', t: key => key, formatDate: createDateFormatter({}),
        }).groups.flatMap(group => group.items);
        expect.soft(rows('today').filter(item => item.isProjection).map(item => item.sourceTaskId).sort()).toEqual(['deadline', 'source']);
        const upcoming = rows('upcoming').filter(item => item.startDay);
        expect(upcoming.map(item => item.startDay)).toEqual(getThingsUpcomingDays(now));
        expect(upcoming[0]).toMatchObject({ id: 'saved', isProjection: false });
    });

    it('shows bounded read-only copies for fixed schedules only', () => {
        const repeating = (id: string, fields: Partial<Task>) => task(id, { startTime: '2026-10-21', ...fields });
        const tasks = [
            repeating('daily', { recurrence: { rule: 'daily', strategy: 'strict' } }),
            repeating('monthly', { recurrence: { rule: 'monthly', strategy: 'strict' } }),
            repeating('after-completion', { recurrence: { rule: 'daily', strategy: 'fluid' } }),
            repeating('started-early', { recurrence: { rule: 'monthly', strategy: 'strict' }, showFutureRecurrence: false, startTime: '2026-09-10', dueDate: '2026-10-24' }),
            repeating('paused', { recurrence: { rule: 'daily', strategy: 'strict' }, projectId: 'archived' }),
        ];
        const model = buildThingsListViewModel({
            list: 'upcoming', now, tasks, projects: [project('archived', { status: 'archived' })], t: (key) => key, formatDate: createDateFormatter({}),
        });
        const rows = model.groups.flatMap((group) => group.items.map((item) => [group.id, item.sourceTaskId, item.isProjection]));
        expect(rows).toEqual([
            ...getThingsUpcomingDays(now).map((day) => [`day:${day}`, 'daily', true]),
            ['month:2026-11', 'monthly', true],
            ['month:2026-11', 'started-early', true],
        ]);
        expect(new Set(model.groups.flatMap((group) => group.items.map((item) => item.id))).size).toBe(rows.length);
    });
});

describe('counts and view model', () => {
    it('separates overdue deadlines from the rest of Today', () => {
        const tasks = [
            task('inbox', { status: 'inbox' }),
            task('overdue', { dueDate: '2026-10-20T23:59' }),
            task('due', { dueDate: '2026-10-21T08:00' }),
            task('started', { startTime: '2026-10-20' }),
        ];
        expect(getThingsCounts(tasks, createThingsListContext([], now))).toEqual({ inbox: 1, today: 3, dueToday: 1, overdue: 1 });
    });

    it('pages every group and row exactly once and survives JSON', () => {
        const tasks = [0, 1, 2, 3, 4].map((index) => task(`t${index}`, { projectId: 'p', sectionId: index < 3 ? 's' : undefined, order: index }));
        const page = (offset: number) => buildThingsListViewModel({
            list: 'project:p', now, tasks, projects: [project('p')], sections: [section('s', 'p', 0), section('empty', 'p', 1)],
            t: (key) => key, formatDate: createDateFormatter({}), offset, limit: 2,
        });
        const pages = [0, 2, 4].map(page);
        expect(pages.flatMap((model) => model.groups.flatMap((group) => group.items.map((item) => item.id))))
            .toEqual(['t3', 't4', 't0', 't1', 't2']);
        expect(pages.map((model) => model.groups.map((group) => group.id))).toEqual([['main'], ['section:s'], ['section:s', 'section:empty']]);
        expect(JSON.parse(JSON.stringify(pages[0]))).toEqual(pages[0]);
    });
});
