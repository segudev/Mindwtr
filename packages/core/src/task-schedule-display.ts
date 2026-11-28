import { differenceInCalendarDays } from 'date-fns';
import { createDateFormatter, getLocaleTagForLanguage, hasTimeComponent, safeParseDate, safeParseDueDate, type DateFormattingConfig } from './date';
import { tFallback, type TranslateFn } from './i18n';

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
    if (!input.relative || !Number.isFinite(days) || days < 0 || days >= 7) return { label: exactLabel, exactLabel };
    const day = days === 0
        ? tFallback(input.t, 'quickDate.today', 'Today')
        : days === 1 ? tFallback(input.t, 'quickDate.tomorrow', 'Tomorrow') : formatDate(date, 'EEEE');
    return { label: timed ? `${day} · ${formatDate(date, 'p')}` : day, exactLabel };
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

/**
 * Calendar-day distance as calm, rounded words: "today", "tomorrow", "in 3 days",
 * "2 weeks ago", "in 3 months", "1 year ago". Days are exact up to a week, then the
 * distance is rounded to weeks, months and years. Returns null when the runtime has
 * no Intl.RelativeTimeFormat so callers can fall back to the exact date.
 */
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

/**
 * Relative label for a task date on the desktop task row, with the exact date kept for
 * hover and assistive tech. A clock time is only kept when it is still meaningful (within
 * a day either side), so "tomorrow · 14:30" but "in 3 weeks".
 */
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
    // Standalone start/due chips read as a sentence start ("Tomorrow"); a timestamp follows a
    // prefix ("Completed: yesterday") so it stays lowercase.
    const word = input.kind === 'timestamp' ? relative : relative.charAt(0).toLocaleUpperCase(locale) + relative.slice(1);
    const label = timed && input.kind !== 'timestamp' && days <= 1 ? `${word} · ${formatDate(date, 'p')}` : word;
    return { label, exactLabel };
}
