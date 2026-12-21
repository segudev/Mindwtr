import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDateFormatter, safeParseDate, type DateFormattingConfig } from './date';
import { formatTaskRelativeDate, formatTaskScheduleDisplay } from './task-schedule-display';

const originalTimezone = process.env.TZ;
const dateFormatting: DateFormattingConfig = { language: 'en', dateFormat: 'ymd', timeFormat: '24h', calendarSystem: 'gregorian' };
const labels: Record<string, string> = { 'quickDate.today': 'Today', 'quickDate.tomorrow': 'Tomorrow' };
const t = (key: string) => labels[key] ?? key;
const display = (value: string | undefined, options: Partial<Parameters<typeof formatTaskScheduleDisplay>[0]> = {}) =>
    formatTaskScheduleDisplay({ value, kind: 'start', relative: true, now: new Date(2026, 10, 10, 12), dateFormatting, t, ...options });

beforeEach(() => { process.env.TZ = 'UTC'; });
afterEach(() => {
    if (originalTimezone === undefined) delete process.env.TZ;
    else process.env.TZ = originalTimezone;
});

describe('Focus schedule date presentation', () => {
    it.each([
        ['2026-11-10', 'Today'], ['2026-11-11', 'Tomorrow'], ['2026-11-12', 'Thursday'],
        ['2026-11-16', 'Monday'], ['2026-11-17', '2026-11-17'], ['2026-11-09', ['2026-11-09', 'Yesterday']],
        ['2026-11-01', ['2026-11-01', '9 days ago']],
    ])('formats %s without changing its exact date', (value, expected) => {
        // A past due date reads as distance; a past start date stays a date.
        const [startLabel, dueLabel] = Array.isArray(expected) ? expected : [expected, expected];
        for (const kind of ['start', 'due'] as const) {
            const label = kind === 'due' ? dueLabel : startLabel;
            expect(display(value, { kind })).toEqual({ label, exactLabel: value });
            expect(display(value, { kind, relative: false })).toEqual({ label: value, exactLabel: value });
        }
    });

    it('drops the year from a later date this year and keeps it otherwise', () => {
        const words = { language: 'en', timeFormat: '24h', calendarSystem: 'gregorian' } as const;
        expect(display('2026-12-25', { kind: 'due', dateFormatting: words }).label).toBe('Dec 25');
        expect(display('2026-12-25', { kind: 'due', dateFormatting: { ...words, language: 'fr' } }).label).toMatch(/^25 déc/);
        expect(display('2027-01-05', { kind: 'due', dateFormatting: words }).label).toContain('2027');
        expect(display('2026-12-25T09:30', { kind: 'start', dateFormatting: words }).label).toBe('Dec 25 · 09:30');
    });

    it('preserves explicit clock times and never adds one to a date-only value', () => {
        expect(display('2026-11-12T14:30:00')?.label).toBe('Thursday · 14:30');
        expect(display('2026-11-12T14:30:00', { kind: 'due' })?.exactLabel).toContain('14:30');
        expect(display('2026-11-12')?.label).toBe('Thursday');
        expect(display('2026-11-12', { kind: 'due' })?.label).not.toMatch(/·|00:00/);
        expect(display('2026-11-12T14:30:00', { relative: false })?.label).toBe(display('2026-11-12T14:30:00')?.exactLabel);
    });

    it.each([undefined, '', 'not a date'])('omits an unparseable value %s', (value) => {
        expect(display(value)).toBeNull();
        expect(display(value, { kind: 'due' })).toBeNull();
    });

    it('uses the nearest full weekday across week, month and year boundaries', () => {
        expect(display('2026-11-10', { now: new Date(2026, 10, 8, 12) })?.label).toBe('Tuesday');
        expect(display('2027-01-01', { now: new Date(2026, 11, 31, 12) })?.label).toBe('Tomorrow');
        expect(display('2027-01-02', { now: new Date(2026, 11, 31, 12) })?.label).toBe('Saturday');
    });

    it('uses existing weekday, calendar and time preferences', () => {
        expect(display('2026-11-12', { dateFormatting: { ...dateFormatting, language: 'ja' } })?.label).toBe('木曜日');
        expect(display('2026-11-12', { dateFormatting: { ...dateFormatting, language: 'ar' } })?.label).toBe('الخميس');
        const jalali = { ...dateFormatting, calendarSystem: 'jalali', systemLocale: 'fa-IR' };
        const value = '2026-11-17';
        const parsed = safeParseDate(value);
        if (!parsed) throw new Error('Fixture date must parse');
        expect(display(value, { dateFormatting: jalali })?.label).toBe(createDateFormatter(jalali)(parsed, 'P'));
        expect(display(value, { dateFormatting: jalali })?.label).not.toBe(value);
        expect(display('2026-11-12', { dateFormatting: jalali })?.label).toBe(createDateFormatter(jalali)(new Date(2026, 10, 12), 'EEEE'));
        expect(display('2026-11-12T14:30:00', { dateFormatting: { ...dateFormatting, timeFormat: '12h' } })?.label).toMatch(/Thursday · 02:30\s?PM/);
    });

    it.each(['America/Los_Angeles', 'Pacific/Kiritimati', 'Pacific/Honolulu'])('uses written local dates and instant-local dates in %s', (zone) => {
        process.env.TZ = zone;
        const now = new Date(2026, 10, 9, 12);
        expect(display('2026-11-10', { now })?.label).toBe('Tomorrow');
        expect(display('2026-11-10T09:15:00', { now })?.label).toBe('Tomorrow · 09:15');
        const expected = zone === 'Pacific/Kiritimati' ? 'Tomorrow' : 'Today';
        expect(display('2026-11-10T01:30:00Z', { now })?.label).toMatch(new RegExp(`^${expected} · `));
    });

    it.each([[2026, 2, 7], [2026, 9, 31]])('keeps calendar-day boundaries across DST (%s/%s/%s)', (year, month, day) => {
        process.env.TZ = 'America/New_York';
        const now = new Date(year, month, day, 12);
        const dateOnly = (offset: number) => {
            const date = new Date(year, month, day + offset);
            return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
        };
        expect(display(dateOnly(1), { now })?.label).toBe('Tomorrow');
        expect(display(dateOnly(6), { now })?.label).not.toBe(dateOnly(6));
        expect(display(dateOnly(7), { now })?.label).toBe(dateOnly(7));
    });
});

describe('relative task dates', () => {
    const now = new Date(2026, 10, 10, 12);
    const rel = (value: string, language = 'en', kind: 'start' | 'due' | 'timestamp' = 'due') =>
        formatTaskRelativeDate({ value, kind, now, dateFormatting: { ...dateFormatting, language } });

    it.each([
        ['2026-11-10', 'Today'], ['2026-11-11', 'Tomorrow'], ['2026-11-09', 'Yesterday'],
        ['2026-11-13', 'In 3 days'], ['2026-11-07', '3 days ago'],
        ['2026-11-17', 'In 1 week'], ['2026-11-20', 'In 1 week'], ['2026-11-21', 'In 2 weeks'],
        ['2026-10-20', '3 weeks ago'], ['2027-01-10', 'In 2 months'], ['2025-11-01', '1 year ago'],
    ])('rounds %s to "%s" and keeps the exact date', (value, label) => {
        expect(rel(value)).toEqual({ label, exactLabel: value });
    });

    it('speaks the app language', () => {
        expect(rel('2026-11-13', 'fr')?.label).toBe('Dans 3 jours');
        expect(rel('2026-10-20', 'fr')?.label).toBe('Il y a 3 semaines');
        expect(rel('2026-11-11', 'de')?.label).toBe('Morgen');
    });

    it('keeps the clock only when it still matters', () => {
        expect(rel('2026-11-11T14:30:00', 'en', 'start')?.label).toBe('Tomorrow · 14:30');
        expect(rel('2026-11-20T14:30:00', 'en', 'start')?.label).toBe('In 1 week');
        expect(rel('2026-11-09T08:00:00', 'en', 'timestamp')).toMatchObject({ label: 'yesterday' });
    });

    it('omits unparseable values', () => {
        expect(rel('nope')).toBeNull();
    });
});
