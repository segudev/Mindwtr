import { getTranslator } from '@mindwtr/core';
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
const names: Record<string, [string, string]> = {
    inbox: ['Inbox', 'À classer'],
    agenda: ['Today', 'Aujourd’hui'],
    calendar: ['Upcoming', 'À venir'],
    next: ['Anytime', 'À tout moment'],
    someday: ['Someday', 'Un jour'],
    history: ['Logbook', 'Archive'],
    trash: ['Trash', 'Corbeille'],
    projects: ['Projects', 'Projets'],
    area: ['Area', 'Domaine'],
    evening: ['This Evening', 'Ce soir'],
    newList: ['New List', 'Nouvelle liste'],
    newTask: ['New To-Do', 'Nouvelle tâche'],
    newProject: ['New Project', 'Nouveau projet'],
    moreNotes: ['Show full notes', 'Afficher toutes les notes'],
    lessNotes: ['Collapse notes', 'Réduire les notes'],
    moreTags: ['Show all tags', 'Afficher tous les tags'],
    lessTags: ['Show fewer tags', 'Afficher moins de tags'],
    sidebar: ['Sidebar width', 'Largeur de la barre latérale'],
    rename: ['Rename', 'Renommer'],
    moveArea: ['Move to Area…', 'Déplacer vers un domaine…'],
    archiveProject: ['Archive Project', 'Archiver le projet'],
    archiveWarning: ['Archive this project and its tasks? You can reactivate it from Logbook.', 'Archiver ce projet et ses tâches ? Vous pourrez le réactiver depuis les archives.'],
    newArea: ['New Area', 'Nouveau domaine'],
    newHeading: ['New Heading', 'Nouveau titre'],
    duplicateProject: ['A project with this name already exists in this area. Rename the heading first.', 'Un projet de ce nom existe déjà dans ce domaine. Renommez d’abord le titre.'],
    headingFailed: ['Could not update this heading. Check the project and try again.', 'Impossible de modifier ce titre. Vérifiez le projet et réessayez.'],
    search: ['Quick Find', 'Recherche rapide'],
    notes: ['Notes', 'Notes'],
    move: ['Move', 'Déplacer'],
    typeDate: ['Type a date', 'Saisir une date'],
    future: ['Future tasks', 'Tâches à venir'],
    completed: ['Completed tasks', 'Tâches terminées'],
    when: ['When', 'Quand'],
    deadline: ['Deadline', 'Échéance'],
    settings: ['Settings', 'Réglages'],
    closeWindow: ['When closing the window', 'À la fermeture de la fenêtre'],
    ask: ['Ask every time', 'Toujours demander'],
    hide: ['Hide window', 'Masquer la fenêtre'],
    quit: ['Quit', 'Quitter'],
    closeTitle: ['Close Mindwtr QA?', 'Fermer Mindwtr QA ?'],
    closeDetail: ['Hide the window to keep Mindwtr QA running in the menu bar.', 'Masquer la fenêtre permet de garder Mindwtr QA dans la barre des menus.'],
    sync: ['Sync', 'Synchronisation'],
    title: ['Title', 'Titre'],
    empty: ['No to-dos', 'Aucune tâche'],
    noResults: ['No results', 'Aucun résultat'],
    tomorrow: ['Tomorrow', 'Demain'],
    waiting: ['Waiting', 'En attente'],
    reference: ['Reference', 'Référence'],
};
const translationKeys: Record<string, string> = {
    inbox: 'nav.inbox',
    agenda: 'quickDate.today',
    calendar: 'agenda.upcoming',
    next: 'nav.next',
    someday: 'nav.someday',
    history: 'nav.history',
    trash: 'nav.trash',
    projects: 'nav.projects',
    area: 'taskEdit.areaLabel',
    newTask: 'list.addTask',
    newProject: 'projects.addProject',
    newHeading: 'projects.addSection',
    search: 'search.title',
    notes: 'taskEdit.descriptionLabel',
    move: 'bulk.moveTo',
    typeDate: 'taskEdit.startDateLabel',
    future: 'agenda.upcoming',
    completed: 'common.showCompleted',
    when: 'taskEdit.startDateLabel',
    deadline: 'taskEdit.dueDateLabel',
    settings: 'nav.settings',
    sync: 'settings.sync',
    title: 'taskEdit.titleLabel',
    noResults: 'common.noMatches',
    tomorrow: 'quickDate.tomorrow',
    waiting: 'nav.waiting',
    reference: 'nav.reference',
};
export function thingsLabel(view: string, language: string) {
    if (language === 'fr') return names[view]?.[1] ?? view;
    const key = translationKeys[view];
    if (language !== 'en' && key) {
        const translated = getTranslator(language)(key);
        if (translated !== key) return translated;
    }
    return names[view]?.[0] ?? view;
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
