import { Menu, MenuItem, Submenu } from '@tauri-apps/api/menu';
import { desktopDestinations, desktopShortcuts, dispatchThingsCommand, menuLabel } from './things-desktop';
import { isEditableManualSyncShortcutTarget } from './manual-sync-shortcut';
import { reportError } from './report-error';

const itemCommands = ['when', 'today', 'evening', 'somedayTask', 'clear', 'move', 'tags', 'deadline', 'complete', 'cancel', 'repeat', 'convert', 'copyLink', 'restore', 'checklist', 'advanced'];
const listCommands = ['listActions', 'headingActions', 'reactivate', 'toggleLater', 'toggleCompleted'];

async function buildMenu(t: (key: string) => string) {
    const menu = await Menu.default();
    const [app, file, edit, view, windows, help] = await menu.items() as Submenu[];
    const commands = new Map<string, MenuItem>();
    const make = async (id: string) => {
        const item = await MenuItem.new({
            text: t(menuLabel(id)),
            accelerator: desktopShortcuts[id],
            action: () => dispatchThingsCommand(id),
        });
        commands.set(id, item);
        return item;
    };
    const items = (ids: string[]) => Promise.all(ids.map(make));
    const separator = { item: 'Separator' } as const;
    await app.insert([
        { id: 'app_settings', text: t('desktop.settings'), accelerator: 'Cmd+,' },
        await make('emptyTrash'), separator,
    ], 2);
    await file.insert([...await items(['newTask', 'newRepeating', 'newHeading', 'headingSelection', 'newProject', 'newArea']), separator], 0);
    await edit.append([separator, ...await items(['delete', 'duplicate', 'find', 'fullSearch'])]);
    const destinations = await items(Object.keys(desktopDestinations));
    const goTo = await Submenu.new({ text: t('desktop.goTo'), items: destinations });
    await view.insert([...await items(['sidebar', 'toolbar']), separator, goTo, separator], 0);
    const actions = await items(itemCommands);
    const tasks = await Submenu.new({ text: t('desktop.items'), items: [
        ...actions.slice(0, 5), separator, ...actions.slice(5, 8), separator, ...actions.slice(8), separator, ...await items(listCommands),
    ] });
    await menu.insert(tasks, 4);
    await help.append([
        await make('shortcuts'),
        { id: 'help_docs', text: t('desktop.help') },
        { id: 'help_report_issue', text: t('desktop.issues') },
    ]);
    const [nativeUndo, , , , , , nativeSelectAll] = await edit.items();
    const taskUndo = await MenuItem.new({ text: t('desktop.undo'), accelerator: 'Cmd+Z', action: () => dispatchThingsCommand('undo') });
    const selectAll = await MenuItem.new({ text: t('desktop.selectAll'), accelerator: 'Cmd+A', action: () => dispatchThingsCommand('selectAll') });
    await menu.setAsAppMenu();
    await windows.setAsWindowsMenuForNSApp();
    await help.setAsHelpMenuForNSApp();

    let listEditing = false;
    const enabled = new Map<string, boolean>();
    const show = (name: string, value: boolean) => {
        if (enabled.get(name) === value) return;
        enabled.set(name, value);
        return commands.get(name)?.setEnabled(value);
    };
    const refresh = async (timeline: boolean) => {
        const list = document.querySelector<HTMLElement>('[data-things-list]');
        const logged = list?.dataset.thingsList === 'history';
        const selected = list?.querySelectorAll('[data-things-selected="true"]').length ?? 0;
        const typing = isEditableManualSyncShortcutTarget(document.activeElement);
        const card = list?.querySelector('[data-task-things-card]');
        const active = document.hasFocus() && !document.querySelector('[role="dialog"],.things-find,[role="menu"]');
        const inList = active && !!list && !typing && !card && !list.hasAttribute('data-readonly');
        const editingTasks = active && !!list && !typing && !card && !window.getSelection()?.toString();
        if (editingTasks !== listEditing) {
            await edit.remove(listEditing ? taskUndo : nativeUndo);
            await edit.insert(editingTasks ? taskUndo : nativeUndo, 0);
            await edit.remove(listEditing ? selectAll : nativeSelectAll);
            await edit.insert(editingTasks ? selectAll : nativeSelectAll, 6);
            listEditing = editingTasks;
        }
        await Promise.all([
            show('timeline', timeline),
            show('newTask', active && !card?.hasAttribute('data-creating')),
            show('newRepeating', inList && !logged && !list.hasAttribute('data-no-repeat')),
            show('headingSelection', inList && list.hasAttribute('data-heading-selection')),
            ...listCommands.map(id => show(id, editingTasks && !!list.querySelector('[data-list-command="' + id + '"]:not(:disabled)'))),
            show('newHeading', inList && list.hasAttribute('data-project')),
            show('delete', inList && selected > 0),
            show('duplicate', inList && selected === 1),
            ...itemCommands.map(command => {
                if (command === 'restore') return show(command, inList && logged && selected > 0);
                if (command === 'copyLink') return show(command, selected === 1 && (inList || (active && !!card && !card.hasAttribute('data-creating'))));
                if (command === 'repeat' && list?.hasAttribute('data-no-repeat')) return show(command, false);
                if (active && card && ['when', 'deadline', 'tags', 'checklist', 'repeat'].includes(command)) return show(command, true);
                const single = ['cancel', 'tags', 'repeat', 'convert', 'checklist', 'advanced'].includes(command);
                return show(command, inList && !logged && (single ? selected === 1 : selected > 0));
            }),
        ]);
    };
    let queue = Promise.resolve();
    return {
        update(sidebarHidden: boolean, toolbarHidden: boolean, timeline: boolean) {
            let scheduled = false;
            const schedule = () => {
                if (scheduled) return;
                scheduled = true;
                queue = queue.then(() => {
                    scheduled = false;
                    return refresh(timeline);
                }).catch(error => reportError('Updating Mac menu', error));
            };
            void Promise.all([
                commands.get('sidebar')?.setText(t(sidebarHidden ? 'desktop.showSidebar' : 'desktop.hideSidebar')),
                commands.get('toolbar')?.setText(t(toolbarHidden ? 'desktop.showToolbar' : 'desktop.hideToolbar')),
            ]).catch(error => reportError('Updating View menu', error));
            const observer = new MutationObserver(schedule);
            observer.observe(document.body, {
                childList: true, subtree: true, attributes: true,
                attributeFilter: ['data-things-selected', 'data-project', 'data-readonly', 'data-heading-selection', 'data-no-repeat', 'data-list-command', 'disabled'],
            });
            const events = ['focusin', 'focusout', 'selectionchange'];
            window.addEventListener('focus', schedule);
            window.addEventListener('blur', schedule);
            for (const event of events) document.addEventListener(event, schedule, true);
            schedule();
            return () => {
                observer.disconnect();
                window.removeEventListener('focus', schedule);
                window.removeEventListener('blur', schedule);
                for (const event of events) document.removeEventListener(event, schedule, true);
            };
        },
    };
}

let nativeMenu: ReturnType<typeof buildMenu> | undefined;
export function getDesktopMenu(t: (key: string) => string) {
    return nativeMenu ??= buildMenu(t);
}
