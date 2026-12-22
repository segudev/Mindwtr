import { getEnglishI18nValue, type ThingsProgress } from '@mindwtr/core';
import {
    Archive,
    CalendarDays,
    CheckCircle2,
    Circle,
    Flag,
    Folder,
    Inbox,
    Layers,
    List,
    Moon,
    Tags,
    Trash2,
} from 'lucide-react';

export const mainLists = ['inbox', 'agenda', 'calendar', 'next', 'someday', 'history', 'trash'] as const;
export const thingsLabel = (view: string): string => getEnglishI18nValue('things.' + view) ?? view;

export function ProjectPie({ progress, size = 16 }: { progress?: ThingsProgress; size?: number }) {
    const { completed = 0, total = 0, fraction = 0 } = progress ?? {};
    const label = thingsLabel('progress').replace('{{done}}', String(completed)).replace('{{total}}', String(total));
    return (
        <svg width={size} height={size} viewBox="0 0 16 16" role="img" aria-label={label} className="things-progress">
            <circle cx="8" cy="8" r="6.8" fill="none" stroke="currentColor" strokeWidth="1.4" />
            <circle cx="8" cy="8" r="2.55" fill="none" stroke="currentColor" strokeWidth="5.1"
                pathLength="1" strokeDasharray={fraction + ' 1'} transform="rotate(-90 8 8)" />
        </svg>
    );
}

const glyphs = {
    inbox: Inbox,
    agenda: Flag,
    calendar: CalendarDays,
    next: Layers,
    someday: Archive,
    history: CheckCircle2,
    done: CheckCircle2,
    archived: CheckCircle2,
    trash: Trash2,
    area: Folder,
    projects: Circle,
    evening: Moon,
    heading: List,
    tag: Tags,
} as const;

export function ThingsGlyph({
    view,
    size = 16,
    className,
    color,
}: {
    view: string;
    size?: number;
    className?: string;
    color?: string;
}) {
    const Icon = glyphs[view as keyof typeof glyphs] ?? Circle;
    return (
        <Icon
            size={size}
            strokeWidth={1.75}
            className={className}
            style={color ? { color } : undefined}
            data-list-glyph={view}
            aria-hidden="true"
        />
    );
}
