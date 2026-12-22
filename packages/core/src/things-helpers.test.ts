import { expect, it } from 'vitest';
import { parseCalendarDay } from './quick-add';
import { thingsQuickFind } from './things-find';
import { thingsProjectProgress } from './things-progress';
import { planThingsReorder } from './things-reorder';
import { parsePastedChecklistItems } from './markdown';
import { getTaskReminderPlan } from './schedule-utils';
import { getThingsMovePatch, THINGS_NEW_TASK } from './things-lists';
import { getThingsWhenPatch, parseThingsWhen, suggestThingsWhen } from './things-when';
import type { NotificationSettings, Task } from './types';

const now = new Date(2026, 11, 22, 23, 59);
const at = now.toISOString();
const task = (id: string, title: string, extra?: Partial<Task>): Task =>
    ({ id, title, createdAt: at, updatedAt: at, status: 'next', contexts: [], tags: [], ...extra });
const alerts = (item: Task, settings: NotificationSettings = {}) => {
    const plan = getTaskReminderPlan(item, now, settings);
    const { next: _next, ...rest } = getTaskReminderPlan({ ...item, startTime: undefined }, now, settings);
    return { next: plan.next?.scheduledAt, start: plan.next?.kind === 'start', deadline: { next: _next?.scheduledAt, ...rest } };
};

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
    const tasks = [
        task('0', 'Cafe closed', { status: 'done' }), task('1', 'Cafe opening'), task('2', 'Café', { tags: ['#work'], dueDate: '2026-12-23' }),
        task('3', 'Cafe', { purgedAt: at }), task('4', 'Cafe', { deletedAt: at }),
        task('5', 'Other', { tags: ['#work'], status: 'done' }),
    ];
    const find = (query: string, limit = 10) => thingsQuickFind({ tasks, projects: [], areas: [], query, limit }, now);
    expect(find('cafe', 3).map(row => row.id)).toEqual(['2', '1', 'cafe']);
    expect(find('#work -status:done due:tomorrow').filter(row => row.kind === 'task').map(row => row.id)).toEqual(['2']);
    expect(find('#work').some(row => row.kind === 'tag')).toBe(true);
    expect(find('cafe').map(row => [row.id, row.subtitle])).toEqual([['2', 'Upcoming'], ['1', 'Anytime'], ['0', 'Logbook'], ['cafe', 'cafe']]);
    expect(find('missing').map(row => row.kind)).toEqual(['search']);
});

it('plans no start alert for This Evening unless a reminder is explicit', () => {
    const evening = task('a', 'A', getThingsMovePatch('evening', THINGS_NEW_TASK, new Date(2026, 11, 23, 9)));
    const deadline = { dueDate: '2026-12-23T20:00' };
    expect(alerts(evening).next).toBeUndefined();
    expect(alerts({ ...evening, reminderPolicy: 'inherit', startReminderLeadMinutes: 0 }).next).toBeUndefined();
    expect(alerts({ ...evening, ...deadline }).next).toEqual(new Date(2026, 11, 23, 20));
    for (const explicit of [{ reminderPolicy: 'send' }, { reminderPolicy: 'start' }, { startReminderLeadMinutes: 15 }, { startTime: '2026-12-23T18:01' }] as const) {
        expect(alerts({ ...evening, ...explicit }).start).toBe(true);
    }
    expect(alerts({ ...evening, startTime: '2026-12-23' }, { dateOnlyStartReminderTime: '18:00' } as NotificationSettings).start).toBe(true);
});

it('replaces a prior start alert with a quiet evening and preserves the deadline', () => {
    const morning = new Date(2026, 11, 23, 8);
    for (const reminderPolicy of ['send', 'start', 'inherit', 'skip'] as const) {
        const before = task('a', 'A', {
            status: 'waiting', startTime: '2026-12-23T09:00', startReminderLeadMinutes: 15,
            reminderPolicy, dueDate: '2026-12-23T21:00', repeatReminderMinutes: 15,
        });
        const after = { ...before, ...getThingsWhenPatch({ kind: 'evening' }, before, morning) };
        expect(after).toMatchObject({ status: 'waiting', startTime: '2026-12-23T18:00', dueDate: before.dueDate });
        expect(getTaskReminderPlan(after, morning)).toEqual(getTaskReminderPlan({ ...before, startTime: undefined }, morning));
    }
});

it('alerts at a typed time without changing the deadline reminders', () => {
    const typed = parseThingsWhen('wed 18:00', now)!;
    const due = { dueDate: '2026-12-26T12:00', dueReminderLeadMinutes: 60, repeatReminderMinutes: 15 };
    for (const taskReminderDefault of ['send', 'skip'] as const) {
        for (const reminderPolicy of [undefined, 'inherit', 'send', 'skip', 'start'] as const) {
            const before = task('a', 'A', { ...due, reminderPolicy, startReminderLeadMinutes: 30 });
            const after = { ...before, ...getThingsWhenPatch(typed, before, now, { taskReminderDefault }) };
            const result = alerts(after, { taskReminderDefault });
            expect(getTaskReminderPlan({ ...after, startReminderLeadMinutes: 0 }, now, { taskReminderDefault }).next)
                .toMatchObject({ kind: 'start', scheduledAt: new Date(2026, 11, 23, 18) });
            expect(result.start).toBe(true);
            expect(result.deadline).toEqual(alerts(before, { taskReminderDefault }).deadline);
        }
    }
    expect(getThingsWhenPatch(parseThingsWhen('today', now)!, THINGS_NEW_TASK, now)).toEqual({ status: 'next', startTime: '2026-12-22' });
});

it('strips pasted bullets and reads ballot boxes', () => {
    const lines = ['\u2022 One', '\u25b8Two', '\u2013 Three', '\u2610 Four', '\u2611 Five', '\u2022 \u2612 Six', '[x] Seven', '-5 degrees', '\u2014quoted'];
    expect(parsePastedChecklistItems(lines.join('\n')).map(item => [item.title, item.isCompleted])).toEqual([
        ['One', false], ['Two', false], ['Three', false], ['Four', false], ['Five', true], ['Six', true], ['Seven', true],
        ['-5 degrees', false], ['\u2014quoted', false],
    ]);
});
