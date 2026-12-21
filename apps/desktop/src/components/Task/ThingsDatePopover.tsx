import { thingsDesktop } from '../../lib/things-desktop';
import { thingsLabel } from '../things/ThingsGlyph';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ChevronLeft, ChevronRight, Moon, Star, X } from 'lucide-react';
import { isImeComposing } from '../../lib/ime';
import { getLocaleTagForLanguage, parseCalendarDay, tFallback } from '@mindwtr/core';
import { cn } from '../../lib/utils';

export type ThingsDatePopoverMode = 'when' | 'deadline';

type ThingsDatePopoverProps = {
    mode: ThingsDatePopoverMode;
    anchorRef: RefObject<HTMLElement | null>;
    value: string;
    language: string;
    t: (key: string) => string;
    onSelectDate: (dateKey: string) => void;
    onEvening?: () => void;
    onSomeday?: () => void;
    onAnytime?: () => void;
    onClear: () => void;
    onClose: () => void;
};

const WEEKS_PER_PAGE = 4;
const POPOVER_WIDTH = 264;

export function toDateKey(date: Date): string {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

function startOfDay(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

function addDays(date: Date, days: number): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function mondayOf(date: Date): Date {
    const weekday = (date.getDay() + 6) % 7;
    return addDays(startOfDay(date), -weekday);
}

export function ThingsDatePopover({
    mode,
    anchorRef,
    value,
    language,
    t,
    onSelectDate,
    onAnytime,
    onSomeday,
    onEvening,
    onClear,
    onClose,
}: ThingsDatePopoverProps) {
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const [page, setPage] = useState(0);
    const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
    const locale = getLocaleTagForLanguage(language as Parameters<typeof getLocaleTagForLanguage>[0]);
    const today = startOfDay(new Date());
    const todayKey = toDateKey(today);
    const [typed, setTyped] = useState('');
    const parsed = useMemo(() => parseCalendarDay(typed), [typed]);
    const hasInput = Boolean(typed.trim());
    const selectedKey = value ? value.slice(0, 10) : '';

    const weekdayLabels = useMemo(() => {
        const formatter = new Intl.DateTimeFormat(locale, { weekday: 'short' });
        const monday = mondayOf(new Date(2024, 0, 3));
        return Array.from({ length: 7 }, (_, index) => formatter.format(addDays(monday, index)));
    }, [locale]);

    const firstDay = addDays(mondayOf(today), page * WEEKS_PER_PAGE * 7);
    const days = Array.from({ length: WEEKS_PER_PAGE * 7 }, (_, index) => addDays(firstDay, index));
    const headerDate = addDays(firstDay, 7);
    const monthFormatter = new Intl.DateTimeFormat(locale, { month: 'short' });
    const rangeLabel = new Intl.DateTimeFormat(locale, { month: 'long', year: 'numeric' }).format(headerDate);

    useLayoutEffect(() => {
        const anchor = anchorRef.current;
        if (!anchor) return;
        const rect = anchor.getBoundingClientRect();
        const height = popoverRef.current?.offsetHeight ?? 320;
        const left = Math.max(8, Math.min(rect.right - POPOVER_WIDTH, window.innerWidth - POPOVER_WIDTH - 8));
        const below = rect.bottom + 6;
        const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 6) : below;
        setPosition({ top, left });
    }, [anchorRef, page, hasInput, parsed]);

    useEffect(() => {
        popoverRef.current?.querySelector<HTMLElement>('[data-things-date-autofocus]')?.focus();
    }, []);

    useEffect(() => {
        const handlePointerDown = (event: PointerEvent) => {
            const target = event.target;
            if (!(target instanceof Node)) return;
            if (popoverRef.current?.contains(target) || anchorRef.current?.contains(target)) return;
            onClose();
        };
        document.addEventListener('pointerdown', handlePointerDown, true);
        return () => document.removeEventListener('pointerdown', handlePointerDown, true);
    }, [anchorRef, onClose]);

    const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
        anchorRef.current?.focus();
    };

    const dateLabel = (date: Date) => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(date);
    const rowClass = 'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[14px] font-medium text-white/95 hover:bg-white/10 focus:outline-none focus-visible:bg-white/15';
    const title = thingsDesktop ? thingsLabel(mode, language) : mode === 'when'
        ? tFallback(t, 'taskEdit.startDateLabel', 'When')
        : tFallback(t, 'taskEdit.dueDateLabel', 'Deadline');

    return createPortal(
        <div
            ref={popoverRef}
            role="dialog"
            aria-label={title}
            data-things-date-popover={mode}
            onKeyDown={handleKeyDown}
            style={{ top: position?.top ?? -9999, left: position?.left ?? -9999, width: POPOVER_WIDTH }}
            className="things-date-popover fixed z-[80] rounded-xl border border-white/10 bg-[#2b2e35]/95 p-1.5 text-white shadow-[0_12px_40px_-8px_rgb(0_0_0/0.55)] backdrop-blur-md"
        >
            {thingsDesktop && (
                <div className="things-typed-date">
                    <input data-things-date-autofocus aria-label={thingsLabel('typeDate', language)}
                        placeholder={thingsLabel('tomorrow', language) + ' · YYYY-MM-DD'}
                        value={typed} onChange={event => setTyped(event.target.value)}
                        aria-invalid={hasInput && !parsed}
                        onKeyDown={event => {
                            if (isImeComposing(event)) { event.stopPropagation(); return; }
                            if (event.key !== 'Enter') return;
                            event.preventDefault();
                            event.stopPropagation();
                            if (parsed) onSelectDate(parsed);
                        }} />
                    {hasInput && (parsed
                        ? <button type="button" className={rowClass} onClick={() => onSelectDate(parsed)}>
                            {dateLabel(new Date(parsed + 'T12:00:00'))}
                        </button>
                        : <span role="status">{t('quickAdd.invalidDateCommand')}</span>)}
                </div>
            )}
            {mode === 'when' && (
                <button
                    type="button"
                    data-things-date-autofocus
                    data-things-date-today
                    className={rowClass}
                    onClick={() => onSelectDate(todayKey)}
                >
                    <Star className="h-4 w-4 fill-[#f5c518] text-[#f5c518]" />
                    {tFallback(t, 'quickDate.today', 'Today')}
                </button>
            )}
            {mode === 'when' && onEvening && (
                <button type="button" className={rowClass} onClick={onEvening}>
                    <Moon className="h-4 w-4 fill-[#8a8ecc] text-[#8a8ecc]"/>{thingsLabel('evening', language)}
                </button>
            )}
            <div className="px-1 pb-1 pt-1.5">
                <div className="mb-1 flex h-5 items-center justify-between gap-2 px-0.5 text-[11px] font-semibold text-white/70">
                    <span className="capitalize">{rangeLabel}</span>
                    <div className="flex gap-1">
                        <button
                            type="button"
                            aria-label={tFallback(t, 'calendar.prevMonth', 'Previous')}
                            onClick={() => setPage((current) => current - 1)}
                            disabled={page === 0}
                            className="rounded p-0.5 hover:bg-white/10 hover:text-white disabled:opacity-30 disabled:hover:bg-transparent"
                        >
                            <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                            type="button"
                            aria-label={tFallback(t, 'calendar.nextMonth', 'Next')}
                            onClick={() => setPage((current) => current + 1)}
                            className="rounded p-0.5 hover:bg-white/10 hover:text-white"
                        >
                            <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                    </div>
                </div>
                <div className="grid grid-cols-7 gap-y-0.5 text-center">
                    {weekdayLabels.map((label) => (
                        <span key={label} className="pb-1 text-[11px] font-semibold text-white/55">{label}</span>
                    ))}
                    {days.map((date) => {
                        const key = toDateKey(date);
                        const isPast = date < today;
                        const isToday = key === todayKey;
                        const isSelected = key === selectedKey;
                        if (isPast) return <span key={key} aria-hidden="true" className="h-8" />;
                        const showMonth = date.getDate() === 1 && date.getMonth() !== headerDate.getMonth();
                        return (
                            <button
                                key={key}
                                type="button"
                                data-things-date={key}
                                data-things-date-autofocus={mode === 'deadline' && isToday ? true : undefined}
                                aria-label={dateLabel(date)}
                                aria-pressed={isSelected}
                                onClick={() => onSelectDate(key)}
                                className={cn(
                                    'relative mx-auto flex h-8 w-8 flex-col items-center justify-center rounded-md text-[14px] font-semibold tabular-nums text-white/95 hover:bg-white/10 focus:outline-none focus-visible:bg-white/15',
                                    isSelected && 'bg-[#1b6df5] text-white hover:bg-[#1b6df5]',
                                )}
                            >
                                {showMonth && (
                                    <span className="absolute -top-0.5 text-[8px] font-semibold uppercase leading-none text-white/60">
                                        {monthFormatter.format(date)}
                                    </span>
                                )}
                                {isToday && mode === 'when'
                                    ? <Star className={cn('h-3.5 w-3.5', isSelected ? 'fill-white text-white' : 'fill-white/55 text-white/55')} />
                                    : date.getDate()}
                            </button>
                        );
                    })}
                </div>
            </div>
            {mode === 'when' && onAnytime && (
                <button type="button" className={rowClass} onClick={onAnytime}>
                    {tFallback(t, 'filters.anyTime', 'Anytime')}
                </button>
            )}
            {mode === 'when' && onSomeday && (
                <button type="button" data-things-date-someday className={rowClass} onClick={onSomeday}>
                    <Archive className="h-4 w-4 text-[#d9c08a]" />
                    {tFallback(t, 'status.someday', 'Someday')}
                </button>
            )}
            {value && !onAnytime && (
                <button
                    type="button"
                    data-things-date-clear
                    className={cn(rowClass, 'font-normal text-white/60')}
                    onClick={onClear}
                >
                    <X className="h-4 w-4" />
                    {tFallback(t, 'quickDate.noDate', 'No date')}
                </button>
            )}
        </div>,
        document.body,
    );
}
