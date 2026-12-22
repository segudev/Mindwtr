import { addDays, format } from 'date-fns';
import { normalizeStartReminderLeadMinutes } from './due-reminder-lead';
import { en } from './i18n/locales/en';
import { parseEnglishCalendarValue } from './quick-add';
import { shouldSendTaskReminderKind } from './task-reminder-policy';
import { isThingsEveningPlaceholder } from './things-evening';
import { getThingsDay, getThingsMovePatch, type ThingsMoveTask } from './things-lists';
import type { NotificationSettings, Task } from './types';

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
        ? { kind: 'reminder', day: getThingsDay(value), reminderAt: value }
        : { kind: 'day', day: value };
}

export function getThingsWhenPatch(
    value: ThingsWhen,
    task: ThingsMoveTask,
    now: Date,
    settings: Pick<NotificationSettings, 'taskReminderDefault'> = {},
): Partial<Task> | undefined {
    if (value.kind === 'evening') {
        const patch = getThingsMovePatch('evening', task, now);
        if (!patch || !isThingsEveningPlaceholder({ startTime: patch.startTime })
            || isThingsEveningPlaceholder({ ...task, ...patch })) return patch;
        const due = shouldSendTaskReminderKind(task, 'due', settings);
        const reminderPolicy = due ? settings.taskReminderDefault === 'skip' ? 'due' : 'inherit' : 'skip';
        return { ...patch, reminderPolicy, startReminderLeadMinutes: 0 };
    }
    if (value.kind !== 'day' && value.kind !== 'reminder') return getThingsMovePatch(value.kind, task, now);
    const patch = getThingsMovePatch(`day:${value.day}`, task, now);
    if (!patch || value.kind === 'day') return patch;
    const startTime = value.reminderAt;
    if (shouldSendTaskReminderKind(task, 'due', settings)) return { ...patch, startTime, reminderPolicy: 'send' };
    const dropsLead = normalizeStartReminderLeadMinutes(task.startReminderLeadMinutes) ? { startReminderLeadMinutes: 0 } : {};
    return { ...patch, startTime, reminderPolicy: 'start', ...dropsLead };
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
