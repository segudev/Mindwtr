import type { Area } from '@mindwtr/core';
import { cn } from '../../../lib/utils';

export const AREA_PILL_ALL = '';

type AreaFilterPillsProps = {
    areas: Area[];
    value: string;
    onChange: (areaId: string) => void;
    allLabel: string;
    ariaLabel: string;
};

export function AreaFilterPills({ areas, value, onChange, allLabel, ariaLabel }: AreaFilterPillsProps) {
    if (areas.length === 0) return null;
    const pills = [{ id: AREA_PILL_ALL, name: allLabel }, ...areas.map((area) => ({ id: area.id, name: area.name }))];
    return (
        <div role="radiogroup" aria-label={ariaLabel} data-area-filter-pills className="flex flex-wrap items-center gap-1 pt-2">
            {pills.map((pill) => {
                const selected = pill.id === value;
                return (
                    <button
                        key={pill.id || '__all'}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => onChange(pill.id)}
                        className={cn(
                            'h-7 rounded-full px-3 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40',
                            selected
                                ? 'bg-muted text-foreground dark:bg-white/10'
                                : 'text-muted-foreground hover:text-foreground',
                        )}
                    >
                        {pill.name}
                    </button>
                );
            })}
        </div>
    );
}
