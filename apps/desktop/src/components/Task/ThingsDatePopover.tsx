import { thingsLabel } from '../things/ThingsGlyph';
import { fadeOnRemove } from '../things/things-motion';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { Archive, ChevronLeft, ChevronRight, Bell, Moon, Sun, X } from 'lucide-react';
import { isImeComposing } from '../../lib/ime';
import { getThingsDay, parseCalendarDay, parseThingsWhen, safeParseDate, suggestThingsWhen, tFallback, type ThingsWhen } from '@mindwtr/core';
import { cn } from '../../lib/utils';

export type ThingsDatePopoverMode = 'when' | 'deadline';

type ThingsDatePopoverProps = {
    mode: ThingsDatePopoverMode;
    anchorRef: RefObject<HTMLElement | null>;
    value: string;
    t: (key: string) => string;
    onSelectDate?: (dateKey: string) => void;
    onWhen?: (value: ThingsWhen) => void;
    project?: boolean;
    onClear?: () => void;
    onClose: () => void;
};

const WEEKS_PER_PAGE = 4;
const POPOVER_WIDTH = 264;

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
    t,
    onSelectDate,
    onWhen,
    project,
    onClear,
    onClose,
}: ThingsDatePopoverProps) {
    const popoverRef = useRef<HTMLDivElement | null>(null);
    const [page, setPage] = useState(0);
    const [position, setPosition] = useState<{ top: number; left: number } | null>(null);
    const locale = 'en-US';
    const today = startOfDay(new Date());
    const todayKey = getThingsDay(today);
    const [typed, setTyped] = useState('');
    const [active, setActive] = useState(0);
    const [reminder, setReminder] = useState<string>();
    const hasInput = Boolean(typed.trim());
    const selectedKey = getThingsDay(value);
    const choices = useMemo(() => {
        if (!typed.trim()) return [];
        const now = new Date();
        if (mode === 'deadline') {
            const day = parseCalendarDay(typed, now);
            return day ? [{ title: '', value: { kind: 'day' as const, day } }] : [];
        }
        const parsed = parseThingsWhen(typed, now);
        const suggestions = parsed ? [{ title: '', value: parsed }] : suggestThingsWhen(typed, now);
        return suggestions.filter(({ value }) => !project || (value.kind !== 'reminder' && value.kind !== 'evening'));
    }, [mode, typed, project]);
    const choose = (choice: ThingsWhen) => {
        if (mode === 'deadline') {
            if (choice.kind === 'day') onSelectDate?.(choice.day);
        } else if (choice.kind === 'day' && reminder) {
            const parsed = parseThingsWhen(choice.day + ' ' + reminder, new Date());
            if (parsed?.kind === 'reminder') onWhen?.(parsed);
        } else onWhen?.(choice);
    };
    const chooseDay = (day: string) => choose({ kind: 'day', day });
    const suggestion = choices[active]?.value;
    const reminderDay = suggestion && 'day' in suggestion ? suggestion.day : selectedKey || todayKey;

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
        const left = Math.max(8, Math.min(rect.left, window.innerWidth - POPOVER_WIDTH - 8));
        const below = rect.bottom + 6;
        const top = below + height > window.innerHeight - 8 ? Math.max(8, rect.top - height - 6) : below;
        setPosition({ top, left });
    }, [anchorRef, page, choices, reminder]);

    useLayoutEffect(() => fadeOnRemove(popoverRef.current), []);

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
        if (event.key === 'Tab') {
            const controls = event.currentTarget.querySelectorAll<HTMLElement>('input,button:not(:disabled)');
            const first = controls[0];
            const last = controls[controls.length - 1];
            if (event.target === (event.shiftKey ? first : last)) {
                event.preventDefault();
                (event.shiftKey ? last : first).focus();
            }
        }
        if (event.target instanceof HTMLButtonElement && event.target.dataset.thingsDate) {
            const delta: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
            if (delta[event.key]) {
                event.preventDefault();
                const current = safeParseDate(event.target.dataset.thingsDate)!;
                const day = getThingsDay(addDays(current, delta[event.key]));
                popoverRef.current?.querySelector<HTMLButtonElement>('[data-things-date="' + day + '"]')?.focus();
            }
        }
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onClose();
        anchorRef.current?.focus();
    };

    const dateLabel = (date: Date) => new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long' }).format(date);
    const rowClass = 'flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left text-[14px] font-medium hover:bg-foreground/5 focus:outline-none focus-visible:bg-foreground/10';
    const title = thingsLabel(mode);
    const describe = (choice: ThingsWhen) => {
        if (!('day' in choice)) return thingsLabel(choice.kind);
        const date = dateLabel(safeParseDate(choice.day)!);
        return choice.kind === 'reminder' ? date + ' · ' + safeParseDate(choice.reminderAt)?.toLocaleTimeString(locale,
            { hour: 'numeric', minute: '2-digit' }) : date;
    };

    return createPortal(
        <div
            ref={popoverRef}
            role="dialog"
            aria-label={title}
            data-things-date-popover={mode}
            onKeyDown={handleKeyDown}
            style={{ top: position?.top ?? -9999, left: position?.left ?? -9999, width: POPOVER_WIDTH }}
            className="things-date-popover fixed z-[80] rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
        >
            <div className="things-typed-date">
                <input data-things-date-autofocus aria-label={thingsLabel('typeDate')}
                    placeholder={thingsLabel('dateExample')}
                    value={typed} onChange={event => { setTyped(event.target.value); setActive(0); }}
                    aria-invalid={hasInput && !choices.length}
                    onKeyDown={event => {
                        if (isImeComposing(event)) { event.stopPropagation(); return; }
                        if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
                        event.preventDefault();
                        event.stopPropagation();
                        if (!choices.length) {
                            if (!hasInput && event.key === 'ArrowDown')
                                popoverRef.current?.querySelector<HTMLButtonElement>('[data-things-date-today],[data-things-date]')?.focus();
                            return;
                        }
                        if (event.key === 'Enter') choose(choices[active].value);
                        else setActive((active + (event.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length);
                    }} />
                {choices.map(({ title, value }, i) => (
                    <button key={i} type="button" className={rowClass} data-current={active === i || undefined}
                        onClick={() => choose(value)}>
                        {title && 'day' in value ? title + ' · ' : ''}{describe(value)}
                    </button>
                ))}
                {hasInput && !choices.length && <span role="status">{t('quickAdd.invalidDateCommand')}</span>}
            </div>
            {!hasInput && <>
            {mode === 'when' && (
                <button
                    type="button"
                    data-things-date-autofocus
                    data-things-date-today
                    className={rowClass}
                    onClick={() => chooseDay(todayKey)}
                >
                    <Sun className="h-4 w-4" />
                    {tFallback(t, 'quickDate.today', 'Today')}
                </button>
            )}
            {mode === 'when' && !project && (
                <button type="button" className={rowClass} onClick={() => choose({ kind: 'evening' })}>
                    <Moon className="h-4 w-4"/>{thingsLabel('evening')}
                </button>
            )}
            <div className="px-1 pb-1 pt-1.5">
                <div className="mb-1 flex h-5 items-center justify-between gap-2 px-0.5 text-[11px] font-semibold text-muted-foreground">
                    <span className="capitalize">{rangeLabel}</span>
                    <div className="flex gap-1">
                        <button
                            type="button"
                            aria-label={tFallback(t, 'calendar.prevMonth', 'Previous')}
                            onClick={() => setPage((current) => current - 1)}
                            disabled={page === 0}
                            className="rounded p-0.5 hover:bg-foreground/5 hover:text-foreground disabled:opacity-30 disabled:hover:bg-transparent"
                        >
                            <ChevronLeft className="h-3.5 w-3.5" />
                        </button>
                        <button
                            type="button"
                            aria-label={tFallback(t, 'calendar.nextMonth', 'Next')}
                            onClick={() => setPage((current) => current + 1)}
                            className="rounded p-0.5 hover:bg-foreground/5 hover:text-foreground"
                        >
                            <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                    </div>
                </div>
                <div className="grid grid-cols-7 gap-y-0.5 text-center">
                    {weekdayLabels.map((label) => (
                        <span key={label} className="pb-1 text-[11px] font-semibold text-muted-foreground">{label}</span>
                    ))}
                    {days.map((date) => {
                        const key = getThingsDay(date);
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
                                onClick={() => chooseDay(key)}
                                className={cn(
                                    'relative mx-auto flex h-8 w-8 flex-col items-center justify-center rounded-md text-[14px] font-medium tabular-nums focus:outline-none',
                                    isSelected ? 'bg-primary text-primary-foreground' : 'hover:bg-foreground/5 focus-visible:bg-foreground/10',
                                )}
                            >
                                {showMonth && (
                                    <span className="absolute -top-0.5 text-[8px] font-semibold uppercase leading-none opacity-75">
                                        {monthFormatter.format(date)}
                                    </span>
                                )}
                                {isToday && mode === 'when'
                                    ? <Sun className="h-3.5 w-3.5" />
                                    : date.getDate()}
                            </button>
                        );
                    })}
                </div>
            </div>
            {mode === 'when' && (
                <button type="button" data-things-date-someday className={rowClass} onClick={() => choose({ kind: 'someday' })}>
                    <Archive className="h-4 w-4" />{t('status.someday')}
                </button>
            )}
            </>}
            {mode === 'when' && !project && (!hasInput || suggestion?.kind === 'day') && (
                reminder === undefined ? (
                    <button type="button" className={rowClass} onClick={() => setReminder('')}>
                        <Bell size={16} />{thingsLabel('reminder')}
                    </button>
                ) : (
                    <form className="things-reminder" onSubmit={event => {
                        event.preventDefault();
                        event.stopPropagation();
                        if (reminder) chooseDay(reminderDay);
                    }}>
                        <input type="time" required autoFocus aria-label={thingsLabel('reminder')}
                            value={reminder} onChange={event => setReminder(event.target.value)} />
                        <button type="submit">{t('common.save')}</button>
                        <small>{dateLabel(safeParseDate(reminderDay)!)}</small>
                    </form>
                )
            )}
            {(value || mode === 'when') && (
                <button type="button" data-things-date-clear className={rowClass}
                    onClick={() => mode === 'when' ? choose({ kind: 'anytime' }) : onClear?.()}>
                    <X className="h-4 w-4" />{thingsLabel('clear')}
                </button>
            )}
        </div>,
        document.body,
    );
}
