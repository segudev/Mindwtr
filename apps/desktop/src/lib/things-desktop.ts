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

const listShortcuts: Record<string, string> = {
    newTask: 'Cmd+N',
    newHeading: 'Cmd+Shift+N',
    headingSelection: 'Cmd+Alt+Shift+N',
    toggleLater: 'Cmd+Shift+E',
    selectAll: 'Cmd+A',
    duplicate: 'Cmd+D',
    when: 'Cmd+S',
    today: 'Cmd+T',
    evening: 'Cmd+E',
    somedayTask: 'Cmd+O',
    clear: 'Cmd+R',
    move: 'Cmd+Shift+M',
    deadline: 'Cmd+Shift+D',
    complete: 'Cmd+K',
    cancel: 'Cmd+Alt+K',
};

export const desktopShortcuts: Record<string, string> = {
    inbox: 'Cmd+1',
    agenda: 'Cmd+2',
    calendar: 'Cmd+3',
    next: 'Cmd+4',
    someday: 'Cmd+5',
    history: 'Cmd+6',
    trash: 'Cmd+7',
    sidebar: 'Cmd+/',
    toolbar: 'Cmd+Alt+T',
    newProject: 'Cmd+Alt+N',
    find: 'Cmd+F',
    fullSearch: 'Cmd+Shift+F',
    tags: 'Cmd+Shift+T',
    repeat: 'Cmd+Shift+R',
    checklist: 'Cmd+Shift+C',
    ...listShortcuts,
};

const menuLabels: Record<string, string> = {
    ...desktopDestinations,
    today: 'desktop.today',
    evening: 'things.evening',
    somedayTask: 'desktop.someday',
    tags: 'nav.contexts',
    delete: 'common.delete',
    restore: 'trash.restore',
    reactivate: 'projects.reactivate',
    shortcuts: 'keybindings.helpTitle',
    sidebar: 'keybindings.toggleSidebar',
};

export const menuLabel = (command: string) => menuLabels[command] ?? 'desktop.' + command;
const thingsCommandEvent = 'mindwtr:things-command';

export function dispatchThingsCommand(command: string) {
    window.dispatchEvent(new CustomEvent(thingsCommandEvent, { detail: { command } }));
}

export function listenThingsCommands(handler: (command: string) => void) {
    const receive = (event: Event) => handler((event as CustomEvent<{ command: string }>).detail.command);
    window.addEventListener(thingsCommandEvent, receive);
    return () => window.removeEventListener(thingsCommandEvent, receive);
}

export function listShortcut(command: string) {
    const shortcut = listShortcuts[command];
    if (typeof shortcut !== 'string') return;
    const letter = shortcut.slice(-1);
    return new KeyboardEvent('keydown', {
        key: letter.toLowerCase(), code: 'Key' + letter, metaKey: true,
        shiftKey: shortcut.includes('Shift+'), altKey: shortcut.includes('Alt+'),
    });
}

export function watchSidebarSwipe(setHidden: (hidden: boolean) => void) {
    let last = -Infinity;
    let distance = 0;
    let blocked = false;
    const onWheel = (event: WheelEvent) => {
        if (event.timeStamp - last > 220) {
            blocked = event.composedPath().some(node => {
                if (!(node instanceof HTMLElement)) return false;
                if (node.matches('input,textarea,select,[contenteditable],[role="textbox"],[role="menu"],[role="dialog"]')) return true;
                return node.scrollWidth > node.clientWidth + 1 && /^(auto|scroll|overlay)$/.test(getComputedStyle(node).overflowX);
            });
            distance = 0;
        }
        last = event.timeStamp;
        if (blocked) return;
        if (event.defaultPrevented || event.deltaMode !== 0 || event.buttons || event.shiftKey || event.ctrlKey ||
            event.metaKey || event.altKey || Math.abs(event.deltaX) < 2 * Math.abs(event.deltaY)
            || window.getSelection()?.toString() || document.querySelector('[aria-modal="true"],.things-find')) {
            blocked = true;
            return;
        }
        distance += event.deltaX;
        if (Math.abs(distance) >= 90) {
            blocked = true;
            setHidden(distance > 0);
        }
    };
    window.addEventListener('wheel', onWheel, { passive: true });
    return () => window.removeEventListener('wheel', onWheel);
}
