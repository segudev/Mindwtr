import { ArrowDown01, ArrowDown10, Flag, type LucideIcon } from 'lucide-react';
import { resolveFeatureFlags, tFallback, useTaskStore, type TaskSortBy } from '@mindwtr/core';
import { cn } from '../../../lib/utils';

export type InboxSortValue = Extract<TaskSortBy, 'created-desc' | 'created' | 'priority'>;

const INBOX_SORT_OPTIONS: Array<{ value: InboxSortValue; icon: LucideIcon; labelKey: string; fallback: string }> = [
    { value: 'created-desc', icon: ArrowDown10, labelKey: 'sort.created-desc', fallback: 'Newest' },
    { value: 'created', icon: ArrowDown01, labelKey: 'sort.created', fallback: 'Oldest' },
    { value: 'priority', icon: Flag, labelKey: 'filters.priority', fallback: 'Priority' },
];

export function toInboxSortValue(sortBy: TaskSortBy, prioritiesEnabled: boolean): InboxSortValue {
    if (sortBy === 'created') return 'created';
    if (sortBy === 'priority' && prioritiesEnabled) return 'priority';
    return 'created-desc';
}

type InboxSortToggleProps = {
    value: TaskSortBy;
    onChange: (value: InboxSortValue) => void;
    t: (key: string) => string;
};

export function InboxSortToggle({ value, onChange, t }: InboxSortToggleProps) {
    const prioritiesEnabled = useTaskStore((state) => resolveFeatureFlags(state.settings).priorities);
    const active = toInboxSortValue(value, prioritiesEnabled);
    const options = INBOX_SORT_OPTIONS.filter((option) => option.value !== 'priority' || prioritiesEnabled);
    return (
        <div
            role="radiogroup"
            aria-label={tFallback(t, 'sort.label', 'Sort')}
            data-inbox-sort
            className="inline-flex h-8 items-center gap-0.5 rounded-full bg-muted/60 p-0.5"
        >
            {options.map(({ value: optionValue, icon: Icon, labelKey, fallback }) => {
                const selected = optionValue === active;
                const label = tFallback(t, labelKey, fallback);
                return (
                    <button
                        key={optionValue}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        aria-label={label}
                        title={label}
                        onClick={() => onChange(optionValue)}
                        className={cn(
                            'inline-flex h-7 items-center gap-1.5 rounded-full text-xs font-medium transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                            selected
                                ? 'bg-background px-2.5 text-foreground shadow-sm dark:bg-white/10'
                                : 'w-7 justify-center text-muted-foreground hover:text-foreground',
                        )}
                    >
                        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {selected && <span>{label}</span>}
                    </button>
                );
            })}
        </div>
    );
}
