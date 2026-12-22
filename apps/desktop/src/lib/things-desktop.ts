export const qaDesktop = typeof window !== 'undefined' && Reflect.get(window, '__MINDWTR_QA_DESKTOP__') === true;
export const thingsDesktop = qaDesktop || (typeof window !== 'undefined' && Reflect.get(window, '__MINDWTR_THINGS_DESKTOP__') === true);

export const desktopDestinations: Record<string, string> = {
    inbox: 'nav.inbox',
    agenda: 'desktop.today',
    calendar: 'desktop.upcoming',
    next: 'things.anytime',
    someday: 'desktop.someday',
    history: 'things.logbook',
    trash: 'nav.trash',
    projects: 'desktop.allProjects',
    processInbox: 'desktop.processInbox',
    projectWorkspace: 'desktop.projectWorkspace',
    focus: 'nav.agenda',
    nextActions: 'nav.next',
    waiting: 'nav.waiting',
    reference: 'nav.reference',
    contexts: 'nav.contexts',
    review: 'nav.review',
    calendarGrid: 'nav.calendar',
    board: 'nav.board',
    timeline: 'nav.timeline',
    done: 'nav.done',
    archived: 'nav.archived',
};
