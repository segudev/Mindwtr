import { differenceInCalendarDays } from 'date-fns';
import { createDateFormatter, getLocaleTagForLanguage, hasTimeComponent, safeParseDate, safeParseDueDate, type DateFormattingConfig } from './date';
import { resolveI18nText, tFallback, type TranslateFn } from './i18n';

export type TaskScheduleDisplay = {
    label: string;
    exactLabel: string;
};

export function formatTaskScheduleDisplay(input: {
    value: string | undefined;
    kind: 'start' | 'due';
    relative: boolean;
    now: Date;
    dateFormatting: DateFormattingConfig;
    t: TranslateFn;
}): TaskScheduleDisplay | null {
    const date = input.kind === 'due' ? safeParseDueDate(input.value) : safeParseDate(input.value);
    if (!date) return null;
    const formatDate = createDateFormatter(input.dateFormatting);
    const timed = hasTimeComponent(input.value);
    const exactLabel = formatDate(date, timed ? 'Pp' : 'P');
    const days = differenceInCalendarDays(date, input.now);
    if (!input.relative || !Number.isFinite(days)) return { label: exactLabel, exactLabel };
    // Past due dates read as distance ("3 days ago"); the overdue tone and accessible label carry the rest.
    if (days < 0 && input.kind === 'due') {
        const label = days === -1
            ? resolveI18nText(input.t, 'task.dueYesterday')
            : resolveI18nText(input.t, 'task.dueDaysAgo', { values: { count: -days } });
        return { label, exactLabel };
    }
    if (days < 0 || days >= 7) return { label: formatShortDate(date, input.now, input.dateFormatting, timed), exactLabel };
    const day = days === 0
        ? tFallback(input.t, 'quickDate.today', 'Today')
        : days === 1 ? tFallback(input.t, 'quickDate.tomorrow', 'Tomorrow') : formatDate(date, 'EEEE');
    return { label: timed ? `${day} · ${formatDate(date, 'p')}` : day, exactLabel };
}

// A date outside this week, without the year when it is this year's ("12 Dec", "Dec 12").
function formatShortDate(date: Date, now: Date, dateFormatting: DateFormattingConfig, timed: boolean): string {
    const formatDate = createDateFormatter(dateFormatting);
    const numericOnly = dateFormatting.dateFormat === 'ymd' || dateFormatting.calendarSystem === 'jalali';
    if (numericOnly || date.getFullYear() !== now.getFullYear()) return formatDate(date, timed ? 'Pp' : 'P');
    const sample = formatDate(new Date(2001, 10, 22), 'P');
    const dayFirst = sample.indexOf('22') !== -1 && sample.indexOf('11') !== -1 && sample.indexOf('22') < sample.indexOf('11');
    const day = formatDate(date, dayFirst ? 'd MMM' : 'MMM d');
    return timed ? `${day} · ${formatDate(date, 'p')}` : day;
}

const relativeFormatters = new Map<string, Intl.RelativeTimeFormat | null>();

function getRelativeFormatter(locale: string, numeric: 'auto' | 'always'): Intl.RelativeTimeFormat | null {
    const key = `${locale}|${numeric}`;
    if (!relativeFormatters.has(key)) {
        let formatter: Intl.RelativeTimeFormat | null = null;
        try {
            formatter = typeof Intl !== 'undefined' && typeof Intl.RelativeTimeFormat === 'function'
                ? new Intl.RelativeTimeFormat(locale, { numeric, style: 'long' })
                : null;
        } catch {
            formatter = null;
        }
        relativeFormatters.set(key, formatter);
    }
    return relativeFormatters.get(key) ?? null;
}

export function formatRelativeDayDistance(date: Date, now: Date, language?: string | null): string | null {
    const days = differenceInCalendarDays(date, now);
    if (!Number.isFinite(days)) return null;
    const locale = getLocaleTagForLanguage(language);
    const abs = Math.abs(days);
    const sign = days < 0 ? -1 : 1;
    if (abs < 7) return getRelativeFormatter(locale, 'auto')?.format(days, 'day') ?? null;
    const exact = getRelativeFormatter(locale, 'always');
    if (!exact) return null;
    if (abs < 30) return exact.format(sign * Math.round(abs / 7), 'week');
    if (abs < 365) return exact.format(sign * Math.max(1, Math.round(abs / 30.44)), 'month');
    return exact.format(sign * Math.max(1, Math.round(abs / 365.25)), 'year');
}

export function formatTaskRelativeDate(input: {
    value: string | undefined;
    kind: 'start' | 'due' | 'timestamp';
    now: Date;
    dateFormatting: DateFormattingConfig;
}): TaskScheduleDisplay | null {
    const date = input.kind === 'due' ? safeParseDueDate(input.value) : safeParseDate(input.value);
    if (!date) return null;
    const formatDate = createDateFormatter(input.dateFormatting);
    const timed = input.kind === 'timestamp' || hasTimeComponent(input.value);
    const exactLabel = formatDate(date, timed ? 'Pp' : 'P');
    const locale = getLocaleTagForLanguage(input.dateFormatting.language);
    const relative = formatRelativeDayDistance(date, input.now, input.dateFormatting.language);
    if (!relative) return { label: exactLabel, exactLabel };
    const days = Math.abs(differenceInCalendarDays(date, input.now));
    const word = input.kind === 'timestamp' ? relative : relative.charAt(0).toLocaleUpperCase(locale) + relative.slice(1);
    const label = timed && input.kind !== 'timestamp' && days <= 1 ? `${word} · ${formatDate(date, 'p')}` : word;
    return { label, exactLabel };
}
