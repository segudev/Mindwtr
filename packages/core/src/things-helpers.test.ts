import { expect, it } from 'vitest';
import { parseCalendarDay } from './quick-add';
import { thingsQuickFind } from './things-find';
import { thingsProjectProgress } from './things-progress';
import { planThingsReorder } from './things-reorder';
import { parseThingsWhen, suggestThingsWhen } from './things-when';
import type { Task } from './types';

const now = new Date(2026, 11, 22, 23, 59);
const at = now.toISOString();

it('keeps local days separate from exact reminder instants across midnight and year boundaries', () => {
    expect(parseThingsWhen('today', now)).toEqual({ kind: 'day', day: '2026-12-22' });
    expect(parseThingsWhen('tomorrow', now)).toEqual({ kind: 'day', day: '2026-12-23' });
    expect(parseThingsWhen('in 3 days', new Date(2026, 11, 30))).toEqual({ kind: 'day', day: '2027-01-02' });
    for (const [text, day, date] of [
        ['wed 8pm', '2026-12-23', new Date(2026, 11, 23, 20)],
        ['tomorrow 00:00', '2026-12-23', new Date(2026, 11, 23)],
        ['aug 12 9:30', '2027-08-12', new Date(2027, 7, 12, 9, 30)],
    ] as const) {
        expect(parseThingsWhen(text, now)).toEqual({ kind: 'reminder', day, reminderAt: date.toISOString() });
        expect(parseCalendarDay(text, now)).toBeNull();
    }
});

it('only accepts complete single dates and keeps suggestions distinct from a selection', () => {
    for (const text of ['', 'tom', '2026-02-29', '2026-13-05', 'call tomorrow', 'tomorrow later xyz', 'wed-fri', 'wed 8pm to 10pm']) {
        expect(parseThingsWhen(text, now)).toBeNull();
    }
    expect(suggestThingsWhen('tom', now).map(row => row.value)).toContainEqual(parseThingsWhen('tomorrow', now));
    expect(parseThingsWhen(' This Evening ', now)).toEqual({ kind: 'evening' });
    expect(parseThingsWhen('tonight', now)).toEqual({ kind: 'evening' });
    expect(parseThingsWhen('anytime', now)).toEqual({ kind: 'anytime' });
    expect(parseThingsWhen('someday', now)).toEqual({ kind: 'someday' });
});

it('counts active and completed work once per project, excluding cancellations, reference and tombstones', () => {
    expect(thingsProjectProgress([
        { projectId: 'p', status: 'next' }, { projectId: 'p', status: 'done' },
        { projectId: 'p', status: 'archived' }, { projectId: 'p', status: 'archived', cancelledAt: at },
        { projectId: 'p', status: 'reference' }, { projectId: 'p', status: 'done', deletedAt: at },
        { projectId: 'p', status: 'next', purgedAt: at }, { status: 'done' },
        { projectId: 'q', status: 'someday' }, { projectId: 'q', status: 'waiting' },
    ], ['empty'])).toEqual({
        p: { completed: 2, total: 3, fraction: 2 / 3 }, q: { completed: 0, total: 2, fraction: 0 },
        empty: { completed: 0, total: 0, fraction: 0 },
    });
});

it('moves noncontiguous rows in display order and rejects stale or self drops', () => {
    const ids = ['a', 'b', 'c', 'd'];
    const before = { id: 'b', edge: 'before' } as const;
    expect(planThingsReorder(ids, ['d', 'a'], before)?.orderedIds).toEqual(['a', 'd', 'b', 'c']);
    expect(planThingsReorder(ids, ['a'], { id: 'c', edge: 'after' })?.orderedIds).toEqual(['b', 'c', 'a', 'd']);
    for (const selected of [['b'], ['d', 'missing'], ['a'], []]) expect(planThingsReorder(ids, selected, before)).toBeNull();
    expect(planThingsReorder(ids, ['d', 'b'], 'start', { projectId: 'p', sectionId: null, orderedIds: [] }))
        .toEqual({ projectId: 'p', sectionId: null, movedIds: ['b', 'd'], orderedIds: ['b', 'd'] });
    expect(planThingsReorder(ids, ['a', 'c'], { id: 'x', edge: 'after' }, { projectId: 'p', items: [
        { type: 'task', key: 'y', task: { id: 'y' } },
        { type: 'header', key: 's', group: { id: 's', sectionId: 's', tasks: [] } },
        { type: 'task', key: 'x', task: { id: 'x' } },
    ] })).toEqual({ projectId: 'p', sectionId: 's', movedIds: ['a', 'c'], orderedIds: ['x', 'a', 'c'] });
});

it('ranks late exact matches before prefixes and respects operators, tombstones and the total cap', () => {
    const task = (id: string, title: string, extra?: Partial<Task>): Task =>
        ({ id, title, createdAt: at, updatedAt: at, status: 'next', contexts: [], tags: [], ...extra });
    const tasks = [
        task('1', 'Cafe opening'), task('2', 'Café', { tags: ['#work'], dueDate: '2026-12-23' }),
        task('3', 'Cafe', { purgedAt: at }), task('4', 'Cafe', { deletedAt: at }),
        task('5', 'Other', { tags: ['#work'], status: 'done' }),
    ];
    const find = (query: string, limit = 10) => thingsQuickFind({ tasks, projects: [], areas: [], query, limit }, now);
    expect(find('cafe', 3).map(row => row.id)).toEqual(['2', '1', 'cafe']);
    expect(find('#work -status:done due:tomorrow').filter(row => row.kind === 'task').map(row => row.id)).toEqual(['2']);
    expect(find('#work').some(row => row.kind === 'tag')).toBe(true);
    expect(find('missing').map(row => row.kind)).toEqual(['search']);
});
