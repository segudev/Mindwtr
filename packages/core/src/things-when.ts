import { addDays, format } from 'date-fns';
import { en } from './i18n/locales/en';
import { parseEnglishCalendarValue } from './quick-add';

export type ThingsWhen =
    | { kind: 'day'; day: string }
    | { kind: 'reminder'; day: string; reminderAt: string }
    | { kind: 'evening' }
    | { kind: 'someday' }
    | { kind: 'anytime' };

export function parseThingsWhen(raw: string, now: Date, dayFirst = false): ThingsWhen | null {
    const text = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    switch (text) {
        case 'this evening':
        case 'tonight': return { kind: 'evening' };
        case 'someday': return { kind: 'someday' };
        case 'anytime': return { kind: 'anytime' };
    }
    const value = parseEnglishCalendarValue(text, now, dayFirst);
    if (!value) return null;
    return value.includes('T')
        ? { kind: 'reminder', day: format(new Date(value), 'yyyy-MM-dd'), reminderAt: value }
        : { kind: 'day', day: value };
}

export function suggestThingsWhen(raw: string, now: Date): { title: string; value: ThingsWhen }[] {
    const prefix = raw.trim().toLowerCase().replace(/\s+/g, ' ');
    const choices = [
        en['quickDate.today'], en['quickDate.tomorrow'], en['things.evening'], en['things.tonight'],
        en['status.someday'], en['things.anytime'], en['quickDate.nextWeek'], en['quickDate.nextMonth'],
        ...Array.from({ length: 7 }, (_, index) => format(addDays(now, index + 1), 'EEEE')),
    ];
    const suggestions: { title: string; value: ThingsWhen }[] = [];
    for (const title of choices) {
        if (!title.toLowerCase().startsWith(prefix)) continue;
        const value = parseThingsWhen(title, now);
        if (!value || (value.kind === 'evening' && suggestions.some(row => row.value.kind === 'evening'))) continue;
        suggestions.push({ title, value });
        if (suggestions.length === 5) break;
    }
    return suggestions;
}
