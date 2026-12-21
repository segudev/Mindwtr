import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createDateFormatter, safeParseDate } from './date';
import { normalizeRecurrenceForLoad } from './recurrence';
import { WEEKDAY_ORDER } from './recurrence-constants';
import { applyTaskUpdates } from './store-helpers';
import { createTaskDraft, setTaskDraftField, taskDraftToChangedUpdatePatch, type TaskDraft, type TaskDraftField } from './task-draft';
import { buildTaskEditUpdatePatch, getTaskEditorMonthlyPattern } from './task-editor-model';
import {
    buildTaskEditorMonthlyCustomRRule,
    editTaskDraftRecurrence,
    getTaskDraftDateEdit,
    getTaskDraftDateOnly,
    getTaskDraftRecurrenceWeekdays,
    getTaskDraftRelativeStartEdit,
    getTaskEditorMonthlyCustom,
    getTaskEditorRecurrenceCalendarPreviewHint,
    getTaskEditorReminders,
    parseRecurrenceIntervalInput,
    setTaskDraftDate,
    setTaskDraftReviewTime,
    setTaskDraftTime,
    type TaskDraftRecurrenceEdit,
} from './task-editor-schedule';
import type { RecurrenceRule, RecurrenceWeekday, Task } from './types';

const applyFields = (draft: TaskDraft, fields: Partial<TaskDraft>) => {
    let next = draft;
    for (const [field, value] of Object.entries(fields)) {
        next = setTaskDraftField(next, field as TaskDraftField, value as never);
    }
    return next;
};

describe('task editor schedule rules', () => {
    const originalTz = process.env.TZ;
    beforeAll(() => {
        process.env.TZ = 'America/New_York';
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date('2026-09-23T10:00:00'));
    });
    afterAll(() => {
        vi.useRealTimers();
        if (originalTz === undefined) delete process.env.TZ;
        else process.env.TZ = originalTz;
    });
    const formatDate = createDateFormatter({ language: 'en' });
    const base: Task = { id: 't', title: 'T', status: 'next', tags: [], contexts: [], createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' };

    it('sets a time on the day itself across DST changes and late in the evening', () => {
        // The clock is on the spring-forward day; only a time on that day skips the lost hour.
        vi.setSystemTime(new Date('2027-03-14T10:00:00'));
        try {
            const at = (day: string, hours: number, minutes: number) => safeParseDate(setTaskDraftTime(day, { hours, minutes }, null));
            expect(at('2027-03-14', 2, 30)?.getHours()).toBe(3);
            expect(at('2027-03-20', 2, 30)?.getHours()).toBe(2);
            const late = at('2027-03-20', 23, 30);
            expect([late?.getDate(), late?.getHours(), late?.getMinutes()]).toEqual([20, 23, 30]);
        } finally {
            vi.setSystemTime(new Date('2026-09-23T10:00:00'));
        }
    });

    it('round-trips the last weekday through the shared custom monthly editor', () => {
        const rrule = 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1';
        const anchor = new Date(2026, 0, 30);
        expect(getTaskEditorMonthlyPattern('monthly', rrule, anchor)).toBe('custom');
        const state = getTaskEditorMonthlyCustom(rrule, anchor);
        expect(state).toMatchObject({ mode: 'nth', ordinal: '-1', weekday: 'WEEKDAY' });
        expect(buildTaskEditorMonthlyCustomRRule(rrule, state))
            .toBe('FREQ=MONTHLY;BYDAY=FR,MO,TH,TU,WE;BYSETPOS=-1');
    });

    it.each([
        ['strict', 'BYDAY=2TU'],
        ['fluid', 'BYDAY=2TU'],
        ['strict', 'BYDAY=FR,MO,TH,TU,WE;BYSETPOS=-1'],
        ['fluid', 'BYDAY=FR,MO,TH,TU,WE;BYSETPOS=-1'],
    ] as const)('keeps the monthly weekday pattern when toggling %s strategy (%s)', (strategy, pattern) => {
        const current = {
            recurrence: 'monthly' as const,
            recurrenceStrategy: strategy,
            recurrenceRRule: `FREQ=MONTHLY;INTERVAL=2;${pattern};COUNT=5;X-FOO=bar`,
        };
        const context = { weekdays: [], defaultUntil: '2026-09-30' };
        const next = editTaskDraftRecurrence(current, { kind: 'strategy' }, context);
        expect(next).toEqual({ ...current, recurrenceStrategy: strategy === 'strict' ? 'fluid' : 'strict' });
        expect(editTaskDraftRecurrence(next, { kind: 'strategy' }, context)).toEqual(current);
    });

    it('keeps the active weekly rule and its selected days on repeated taps', () => {
        const current = {
            recurrence: 'weekly' as const,
            recurrenceStrategy: 'fluid' as const,
            recurrenceRRule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=5;WKST=SU;X-FOO=bar',
        };
        const context = { weekdays: ['MO', 'TH'] as RecurrenceWeekday[], defaultUntil: '2026-09-30' };
        const next = editTaskDraftRecurrence(current, { kind: 'rule', rule: 'weekly' }, context);
        expect(next).toEqual(current);
        expect(editTaskDraftRecurrence(next, { kind: 'rule', rule: 'weekly' }, context)).toEqual(current);
    });

    it('keeps week start and opaque tokens when picking an end date, replacing count', () => {
        const current = {
            recurrence: 'weekly' as const,
            recurrenceStrategy: 'fluid' as const,
            recurrenceRRule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;COUNT=5;WKST=SU;X-FOO=bar',
        };
        const context = { weekdays: [], defaultUntil: '2026-09-30' };
        const next = editTaskDraftRecurrence(current, { kind: 'until', date: '2026-12-31' }, context);
        expect(next).toEqual({
            ...current,
            recurrenceRRule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH;WKST=SU;UNTIL=20261231;X-FOO=bar',
        });
        expect(editTaskDraftRecurrence(next, { kind: 'until', date: '2026-12-31' }, context)).toEqual(next);
    });

    it('preserves recurrence patterns and date precision through load, edit, save and re-edit across the schedule matrix', () => {
        const patterns: Array<[RecurrenceRule, string, string]> = [
            ['daily', 'FREQ=DAILY;INTERVAL=2', 'INTERVAL=2'],
            ['weekly', 'FREQ=WEEKLY;BYDAY=MO,TH;WKST=SU', 'BYDAY=MO,TH;WKST=SU'],
            ['monthly', 'FREQ=MONTHLY;BYMONTHDAY=15', 'BYMONTHDAY=15'],
            ['monthly', 'FREQ=MONTHLY;BYDAY=2TU', 'BYDAY=2TU'],
            ['monthly', 'FREQ=MONTHLY;BYDAY=FR,MO,TH,TU,WE;BYSETPOS=-1', 'BYDAY=FR,MO,TH,TU,WE;BYSETPOS=-1'],
            ['yearly', 'FREQ=YEARLY;INTERVAL=2', 'INTERVAL=2'],
            ['daily', 'FREQ=DAILY;COUNT=5', 'FREQ=DAILY'],
        ];
        for (const strategy of ['strict', 'fluid'] as const) {
            for (const timed of [false, true]) {
                for (const schedule of ['start', 'due', 'both', 'neither']) {
                    for (const [rule, rrule, pattern] of patterns) {
                        const date = timed ? '2026-09-25T14:30' : '2026-09-25';
                        let stored: Task = {
                            ...base,
                            startTime: schedule === 'start' || schedule === 'both' ? date : undefined,
                            dueDate: schedule === 'due' || schedule === 'both' ? date : undefined,
                            recurrence: normalizeRecurrenceForLoad({ rule, strategy, rrule: `${rrule};X-FOO=bar` }),
                        };
                        const initial = createTaskDraft(stored);
                        for (const edit of [
                            { kind: 'strategy' }, { kind: 'rule', rule }, { kind: 'until', date: '2026-12-31' },
                        ] satisfies TaskDraftRecurrenceEdit[]) {
                            const draft = createTaskDraft(stored);
                            const context = {
                                weekdays: getTaskDraftRecurrenceWeekdays(rule, draft.recurrenceRRule),
                                defaultUntil: '2026-09-30',
                            };
                            const edited = applyFields(draft, editTaskDraftRecurrence(draft, edit, context));
                            expect(edited.recurrenceRRule).toContain(pattern);
                            expect(edited.recurrenceRRule).toContain('X-FOO=bar');
                            expect([edited.startTime, edited.dueDate]).toEqual([initial.startTime, initial.dueDate]);
                            const patch = buildTaskEditUpdatePatch({ draft: edited, checklist: stored.checklist, attachments: stored.attachments }, stored);
                            if (patch) stored = applyTaskUpdates(stored, patch, '2026-09-23T14:00:00.000Z').updatedTask;
                            const reloaded = createTaskDraft(stored);
                            expect(reloaded.recurrenceRRule).toContain(pattern);
                            expect(reloaded.recurrenceRRule).toContain('X-FOO=bar');
                            expect(reloaded.recurrenceStrategy).toBe(strategy === 'strict' ? 'fluid' : 'strict');
                            expect([reloaded.startTime, reloaded.dueDate]).toEqual([initial.startTime, initial.dueDate]);
                            expect(normalizeRecurrenceForLoad(stored.recurrence)).toEqual(stored.recurrence);
                            if (edit.kind === 'until') {
                                expect(reloaded.recurrenceRRule).toContain('UNTIL=20261231');
                                expect(reloaded.recurrenceRRule).not.toContain('COUNT=');
                                expect(editTaskDraftRecurrence(reloaded, edit, context)).toMatchObject({ recurrenceRRule: reloaded.recurrenceRRule });
                            }
                        }
                    }
                }
            }
        }
    });

    it('keeps date-only values date-only and keeps an existing time on a new day', () => {
        const day = new Date(2026, 9, 3, 7, 45);
        expect(setTaskDraftDate('dueDate', '2026-09-25', day, { formatDate })).toBe('2026-10-03');
        expect(setTaskDraftDate('dueDate', '', day, { formatDate })).toBe('2026-10-03');
        expect(safeParseDate(setTaskDraftDate('dueDate', '2026-09-25T14:30', day, { formatDate }))?.getHours()).toBe(14);
        expect(setTaskDraftDate('reviewAt', '2026-09-25T14:30', day, { formatDate })).toBe('2026-10-03T14:30');
        expect(setTaskDraftDate('startTime', '2026-09-25', day, { formatDate, defaultScheduleTime: '09:05' })).toBe('2026-10-03T09:05');
        expect(safeParseDate(setTaskDraftTime('2026-09-25', { hours: 16, minutes: 20 }))?.toString())
            .toBe(new Date(2026, 8, 25, 16, 20).toString());
    });

    it.each([
        ['2027-03-20', 14, 30, '2027-03-20T14:30'],
        ['2027-03-14', 2, 30, '2027-03-14T03:30'],
        ['2027-11-07', 1, 30, '2027-11-07T01:30'],
        [undefined, 14, 30, '2027-03-14T14:30'],
    ] as const)('keeps review clock edits as local wall time for %s', (value, hours, minutes, expected) => {
        const picked = setTaskDraftReviewTime(value, { hours, minutes }, formatDate, new Date(2027, 2, 14, 10));
        expect(picked).toBe(expected);
        expect(getTaskDraftDateOnly(picked, formatDate)).toBe(expected.slice(0, 10));
    });

    it('moves a relative start with its due date and ends the link on a hand-set start', () => {
        const draft = createTaskDraft({ ...base, dueDate: '2026-09-28', startTime: '2026-09-26', relativeStartOffset: { amount: -2, unit: 'day' } });
        const moved = setTaskDraftField(draft, 'dueDate', '2026-10-05');
        expect(moved).toMatchObject({ startTime: '2026-10-03', relativeStartOffset: { amount: -2, unit: 'day' } });
        expect(setTaskDraftField(draft, 'dueDate', '').relativeStartOffset).toBeUndefined();

        const hours = createTaskDraft({ ...base, dueDate: '2026-09-28T18:00', startTime: '2026-09-28T15:00', relativeStartOffset: { amount: -3, unit: 'hour' } });
        expect(setTaskDraftField(hours, 'dueDate', '2026-09-28')).toMatchObject({ startTime: '2026-09-28T15:00', relativeStartOffset: undefined });
        expect(setTaskDraftField(draft, 'startTime', '2026-09-25').relativeStartOffset).toBeUndefined();

        const relative = applyFields(createTaskDraft({ ...base, dueDate: '2026-09-28' }), getTaskDraftRelativeStartEdit('2026-09-28', 1, 'week')!);
        expect(relative).toMatchObject({ startTime: '2026-09-21', relativeStartOffset: { amount: -1, unit: 'week' } });

        expect(applyFields(draft, getTaskDraftDateEdit('startTime', '2026-09-26')).relativeStartOffset).toBeUndefined();
    });

    it('saves a moved relative start with its link, so the store keeps it', () => {
        const stored: Task = { ...base, dueDate: '2026-09-28', startTime: '2026-09-26', relativeStartOffset: { amount: -2, unit: 'day' } };
        const draft = setTaskDraftField(createTaskDraft(stored), 'dueDate', '2026-10-05');
        const patch = buildTaskEditUpdatePatch({ draft, checklist: undefined, attachments: undefined }, stored)!;
        expect(patch).toEqual({ dueDate: '2026-10-05', startTime: '2026-10-03', relativeStartOffset: { amount: -2, unit: 'day' } });
        expect(applyTaskUpdates(stored, patch, '2026-09-23T14:00:00.000Z').updatedTask).toMatchObject({
            dueDate: '2026-10-05', startTime: '2026-10-03', relativeStartOffset: { amount: -2, unit: 'day' },
        });

        const titled = setTaskDraftField(createTaskDraft(stored), 'title', 'Renamed');
        expect(buildTaskEditUpdatePatch({ draft: titled, checklist: undefined, attachments: undefined }, stored)).toEqual({ title: 'Renamed' });
    });

    it('keeps count and end date across rule changes, and the tokens it does not own', () => {
        const context = { weekdays: [] as RecurrenceWeekday[], defaultUntil: '2026-09-30' };
        const weekly = { recurrence: 'weekly' as const, recurrenceStrategy: 'strict' as const, recurrenceRRule: 'FREQ=WEEKLY;BYDAY=MO;COUNT=5;X-A=1' };
        expect(editTaskDraftRecurrence(weekly, { kind: 'rule', rule: 'daily' }, context).recurrenceRRule).toBe('FREQ=DAILY;COUNT=5;X-A=1');
        expect(editTaskDraftRecurrence(weekly, { kind: 'rule', rule: 'monthly' }, context).recurrenceRRule).toBe('FREQ=MONTHLY;COUNT=5;X-A=1');
        const until = { ...weekly, recurrenceRRule: 'FREQ=WEEKLY;UNTIL=20261231' };
        expect(editTaskDraftRecurrence(until, { kind: 'rule', rule: 'yearly' }, context).recurrenceRRule).toContain('UNTIL=');
        expect(editTaskDraftRecurrence(weekly, { kind: 'rule', rule: '' }, context))
            .toEqual({ recurrence: '', recurrenceStrategy: 'strict', recurrenceRRule: '' });
        expect(editTaskDraftRecurrence(weekly, { kind: 'count', text: '1500' }, context).recurrenceRRule).toContain('COUNT=999');
        expect(parseRecurrenceIntervalInput('4')).toBe(4);
        expect(parseRecurrenceIntervalInput('x')).toBeNull();
        expect(WEEKDAY_ORDER).toHaveLength(7);
    });
});


describe('task editor recurrence calendar preview parity', () => {
    const originalTZ = process.env.TZ;
    beforeAll(() => { process.env.TZ = 'America/New_York'; });
    afterAll(() => { if (originalTZ === undefined) delete process.env.TZ; else process.env.TZ = originalTZ; });
    const now = new Date('2026-09-27T12:00:00.000Z');
    const formatDate = createDateFormatter({ language: 'en', dateFormat: 'system', timeFormat: 'system', systemLocale: 'en-US' });
    const t = (key: string) => key;
    const base: Task = { id: 'preview', title: 'Preview', status: 'next', tags: ['#stored'], contexts: ['@stored'],
        dueDate: '2026-10-01', createdAt: '2026-09-01T00:00:00.000Z', updatedAt: '2026-09-01T00:00:00.000Z' };
    const cases: Array<{ name: string; stored: Partial<Task>; edited?: Partial<TaskDraft>; hint: string }> = [
    { name: 'scheduled daily', stored: { recurrence: { rule: 'daily', strategy: 'strict' } }, hint: 'Next calendar preview: Oct 2, 2026.' },
    { name: 'custom monthly', stored: { dueDate: '2026-10-13', recurrence: { rule: 'monthly', strategy: 'strict', rrule: 'FREQ=MONTHLY;BYDAY=2TU' } }, hint: 'Next calendar preview: Nov 10, 2026.' },
    { name: 'last Sunday of the month', stored: { dueDate: '2026-10-25', recurrence: {
        rule: 'monthly', strategy: 'strict', rrule: 'FREQ=MONTHLY;BYDAY=-1SU',
    } }, hint: 'Next calendar preview: Nov 29, 2026.' },
    { name: 'no recurrence', stored: {}, hint: '' },
    { name: 'exhausted count', stored: { recurrence: { rule: 'daily', strategy: 'strict', count: 3, completedOccurrences: 2 } }, hint: '' },
    { name: 'exhausted until', stored: { recurrence: { rule: 'daily', strategy: 'strict', until: '2026-10-01' } }, hint: '' },
    { name: 'preview toggle off', stored: { recurrence: { rule: 'daily', strategy: 'strict' }, showFutureRecurrence: false }, hint: 'Next calendar preview: Oct 2, 2026.' },
    { name: 'cleared draft date', stored: { recurrence: { rule: 'daily', strategy: 'strict' } }, edited: { dueDate: '' }, hint: 'Next calendar preview: Sep 28, 2026.' },
    { name: 'stored completion progress', stored: { recurrence: { rule: 'daily', strategy: 'strict', count: 3, completedOccurrences: 1 } }, hint: 'Next calendar preview: Oct 2, 2026.' },
    { name: 'after completion', stored: { dueDate: '2026-09-25', recurrence: { rule: 'daily', strategy: 'fluid' } }, hint: 'Next calendar preview: Sep 28, 2026.' },
    { name: 'draft status done', stored: { recurrence: { rule: 'daily', strategy: 'strict' } }, edited: { status: 'done' }, hint: '' },
];
    it.each(cases)('matches calendar preview output for $name without changing task or draft', ({ stored, edited, hint }) => {
        const task = { ...base, ...stored };
        const draft = { ...createTaskDraft(task), ...edited };
        const before = JSON.stringify({ task, draft });
        expect(getTaskEditorRecurrenceCalendarPreviewHint({ task, draft, t, formatDate, now })).toBe(hint);
        expect(JSON.stringify({ task, draft })).toBe(before);
    });
    it('uses the supplied translation and PP formatter, including a new unsaved task', () => {
        const format = vi.fn(() => 'localized date');
        const draft = createTaskDraft({ ...base, recurrence: { rule: 'daily', strategy: 'strict' } });
        expect(getTaskEditorRecurrenceCalendarPreviewHint({ task: null, draft, t: () => 'Localized preview', formatDate: format, now }))
            .toBe('Localized preview: localized date.');
        expect(format).toHaveBeenCalledWith('2026-10-02', 'PP');
    });
});


describe('task reminder policy controls', () => {
    const task: Task = { id: 'policy', title: 'Task', status: 'next', tags: [], contexts: [],
        createdAt: '2026-10-14', updatedAt: '2026-10-14', dueDate: '2026-10-15T10:00', repeatReminderMinutes: 15 };
    it.each([
        ['inherit', 'send', true], ['inherit', 'skip', false],
        ['send', 'skip', true], ['skip', 'send', false],
    ] as const)('resolves %s against %s without changing the saved repeat', (reminderPolicy, taskReminderDefault, showRepeat) => {
        const draft = createTaskDraft({ ...task, reminderPolicy });
        const before = structuredClone(draft);
        const model = getTaskEditorReminders(draft, (key) => key, { taskReminderDefault, notificationsEnabled: false });
        expect(model.policyOptions.map((option) => option.value)).toEqual(['inherit', 'send', 'skip', 'start', 'due']);
        expect(model.policyOptions.filter((option) => option.selected).map((option) => option.value)).toEqual([reminderPolicy]);
        expect(model.policyOptions[0].label).toBe(`Use default (${taskReminderDefault === 'skip' ? 'Skip' : 'Send'})`);
        expect(model.policyEnabled).toBe(showRepeat);
        expect(model.showRepeat).toBe(showRepeat);
        expect(model.hint).toContain('explicit time');
        expect(model.disabledHint).toContain('turned off');
        expect(draft).toEqual(before);
    });
    it.each(['start', 'due'] as const)('shows only the %s advance and preserves hidden settings', (reminderPolicy) => {
        const draft = createTaskDraft({ ...task, startTime: '2026-10-15T09:00', reminderPolicy,
            suppressMindwtrReminders: true, startReminderLeadMinutes: 15, dueReminderLeadMinutes: 30 });
        const before = structuredClone(draft);
        const model = getTaskEditorReminders(draft, (key) => key, { taskReminderDefault: 'skip' });
        expect(model.policyValueLabel).toBe(reminderPolicy === 'start' ? 'Start only' : 'Due only');
        expect(model.policyOptions.filter((option) => option.selected).map((option) => option.value)).toEqual([reminderPolicy]);
        expect(model.startAdvance?.enabled ?? false).toBe(reminderPolicy === 'start');
        expect(model.showDueAdvance).toBe(reminderPolicy === 'due');
        expect(model.showAdvance).toBe(reminderPolicy === 'due');
        expect(model.showRepeat).toBe(false);
        expect(model.hint).toContain('or its advance time instead');
        expect(model.hint).toContain('Repeat reminders are ignored');
        expect(draft).toEqual(before);
        const restored = getTaskEditorReminders(setTaskDraftField(draft, 'reminderPolicy', 'send'), (key) => key);
        expect(restored.startAdvance?.valueLabel).toBe('15 min before');
        expect(restored.advanceValueLabel).toBe('30 min before');
        expect(restored.repeatValueLabel).toBe('Every 15 min');
        expect(restored.showRepeat).toBe(true);
    });

    it.each(['start', 'due'] as const)('keeps %s-only inactive without a matching explicit time', (reminderPolicy) => {
        const draft = createTaskDraft({ ...task, startTime: '2026-10-15', dueDate: '2026-10-15', reminderPolicy });
        const model = getTaskEditorReminders(draft, (key) => key);
        expect(model.startAdvance).toBeNull();
        expect(model.showAdvance).toBe(false);
        expect(model.showRepeat).toBe(false);
        expect(draft.startTime).toBe('2026-10-15');
        expect(draft.dueDate).toBe('2026-10-15');
    });

    it('exposes date-only defaults and Skip without changing the draft', () => {
        const draft = createTaskDraft({ ...task, startTime: '2026-10-15', dueDate: '2026-10-16', reminderPolicy: 'send' });
        const before = structuredClone(draft);
        const model = getTaskEditorReminders(draft, (key) => key, {
            dateOnlyStartReminderTime: '08:00', dateOnlyDueReminderTime: '09:00',
        });
        expect(model.showSkip).toBe(true);
        expect(model.startAdvance?.enabled).toBe(true);
        expect(model.showAdvance).toBe(true);
        expect(model.showRepeat).toBe(true);
        expect(model.hint).toContain('Start reminder: 08:00');
        expect(model.hint).toContain('Due reminder: 09:00');
        expect(model.policyOptions.some((option) => option.value === 'skip')).toBe(true);
        const skipped = getTaskEditorReminders({ ...draft, reminderPolicy: 'skip' }, (key) => key, {
            dateOnlyStartReminderTime: '08:00', dateOnlyDueReminderTime: '09:00',
        });
        expect(skipped.showSkip).toBe(true);
        expect(skipped.showAdvance).toBe(false);
        expect(skipped.showRepeat).toBe(false);
        expect(draft).toEqual(before);
    });

    it('ignores date-only defaults for explicit times and invalid preferences', () => {
        const timed = getTaskEditorReminders(createTaskDraft(task), (key) => key, { dateOnlyDueReminderTime: '09:00' });
        expect(timed.hint).not.toContain('date-only default');
        const dateOnly = getTaskEditorReminders(createTaskDraft({ ...task, dueDate: '2026-10-15' }), (key) => key, {
            dateOnlyDueReminderTime: '25:00',
        });
        expect(dateOnly.showSkip).toBe(false);
        expect(dateOnly.showAdvance).toBe(false);
        expect(dateOnly.showRepeat).toBe(false);
    });

    it('keeps date-only reminders out of the controls and never invents a time', () => {
        const draft = createTaskDraft({ ...task, dueDate: '2026-10-15', reminderPolicy: 'send' });
        const model = getTaskEditorReminders(draft, (key) => key);
        expect(model.showSkip).toBe(false);
        expect(model.showRepeat).toBe(false);
        expect(draft.dueDate).toBe('2026-10-15');
    });
});


describe('advance reminder editor', () => {
    const task: Task = { id: 'advance', title: 'advance', status: 'next', tags: [], contexts: [],
        createdAt: '2026-10-14', updatedAt: '2026-10-14', dueDate: '2026-10-15T10:00' };
    const t = (key: string) => key;
    it('defaults Off and offers the bounded presets with human labels', () => {
        const model = getTaskEditorReminders(createTaskDraft(task), t);
        expect(model.showAdvance).toBe(true);
        expect(model.advanceValueLabel).toBe('Off');
        expect(model.advanceOptions.map(({ value }) => value)).toEqual([0, 5, 15, 30, 60, 120, 1440, 2880, 10080]);
        expect(model.advanceOptions.map(({ label }) => label)).toEqual(['Off', '5 min before', '15 min before', '30 min before', '1 hour before', '120 min before', '1 day before', '2 days before', '1 week before']);
    });
    it('shows a valid stored nonpreset without offering custom input', () => {
        const model = getTaskEditorReminders(createTaskDraft({ ...task, dueReminderLeadMinutes: 90 }), t);
        expect(model.advanceValueLabel).toBe('90 min before');
        expect(model.advanceOptions.filter(({ selected }) => selected)).toEqual([{ value: 90, label: '90 min before', selected: true }]);
    });
    it('keeps the option through date-only or skipped reminders, with an explanation', () => {
        const draft = createTaskDraft({ ...task, dueReminderLeadMinutes: 1440 });
        for (const inactive of [setTaskDraftField(draft, 'dueDate', '2026-10-15'), setTaskDraftField(draft, 'dueDate', ''), setTaskDraftField(draft, 'reminderPolicy', 'skip')]) {
            const model = getTaskEditorReminders(inactive, t);
            expect(model.showAdvance).toBe(false);
            expect(model.advanceHint).toBeTruthy();
            expect(inactive.dueReminderLeadMinutes).toBe(1440);
            expect(model.advanceOptions.find(({ selected }) => selected)?.value).toBe(1440);
        }
    });
    it('saves, reloads and explicitly clears without changing the deadline or repeat', () => {
        const saved = { ...task, repeatReminderMinutes: 15 };
        const chosen = setTaskDraftField(createTaskDraft(saved), 'dueReminderLeadMinutes', 30);
        const updates = taskDraftToChangedUpdatePatch(chosen, saved);
        expect(updates).toMatchObject({ dueReminderLeadMinutes: 30 });
        const reloaded = createTaskDraft({ ...saved, ...updates });
        expect(getTaskEditorReminders(reloaded, t).advanceValueLabel).toBe('30 min before');
        const off = setTaskDraftField(reloaded, 'dueReminderLeadMinutes', 0);
        const cleared = { ...saved, ...updates, ...taskDraftToChangedUpdatePatch(off, { ...saved, ...updates }) };
        expect(createTaskDraft(cleared).dueReminderLeadMinutes).toBe(0);
        expect(cleared.dueDate).toBe(saved.dueDate);
        expect(cleared.repeatReminderMinutes).toBe(15);
    });
});
