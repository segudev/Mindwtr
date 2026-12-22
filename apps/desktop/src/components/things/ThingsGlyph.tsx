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
const names: Record<string, string> = {
    inbox: 'Inbox',
    agenda: 'Today',
    calendar: 'Upcoming',
    next: 'Anytime',
    someday: 'Someday',
    history: 'Logbook',
    trash: 'Trash',
    projects: 'Projects',
    area: 'Area',
    evening: 'This Evening',
    newList: 'New List',
    newTask: 'New To-Do',
    newProject: 'New Project',
    moreNotes: 'Show full notes',
    lessNotes: 'Collapse notes',
    moreTags: 'Show all tags',
    lessTags: 'Show fewer tags',
    sidebar: 'Sidebar width',
    rename: 'Rename',
    moveArea: 'Move to Area…',
    archiveProject: 'Archive Project',
    archiveWarning: 'Archive this project and its tasks? You can reactivate it from Logbook.',
    newArea: 'New Area',
    newHeading: 'New Heading',
    duplicateProject: 'A project with this name already exists in this area. Rename the heading first.',
    headingFailed: 'Could not update this heading. Check the project and try again.',
    search: 'Quick Find',
    notes: 'Notes',
    move: 'Move',
    typeDate: 'Type a date',
    future: 'Future tasks',
    completed: 'Completed tasks',
    when: 'When',
    deadline: 'Deadline',
    settings: 'Settings',
    closeWindow: 'When closing the window',
    ask: 'Ask every time',
    hide: 'Hide window',
    quit: 'Quit',
    closeTitle: 'Close Mindwtr QA?',
    closeDetail: 'Hide the window to keep Mindwtr QA running in the menu bar.',
    sync: 'Sync',
    title: 'Title',
    empty: 'No to-dos',
    noResults: 'No results',
    tomorrow: 'Tomorrow',
    waiting: 'Waiting',
    reference: 'Reference',
};
export const thingsLabel = (view: string): string => names[view] ?? view;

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
