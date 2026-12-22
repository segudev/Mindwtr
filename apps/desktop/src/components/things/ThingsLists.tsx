import { dispatchThingsCommand, listenThingsCommands, listShortcut } from '../../lib/things-desktop';
import { isEditableManualSyncShortcutTarget } from '../../lib/manual-sync-shortcut';
import { ThingsProjectNotes } from './ThingsProjectNotes';
import { ThingsListActions } from './ThingsListActions';
import { deleteTaskWithUndo, duplicateTaskAndReveal } from '../Task/useTaskQuickActionMenuProps';
import { Archive, Copy, Flag, FolderInput, Link, ListPlus, Pencil, SlidersHorizontal, Undo2 } from 'lucide-react';
import { ThingsCheckbox } from '../Task/ThingsCheckbox';
import { copyTaskReference } from '../../lib/task-clipboard';
import { showUndoToast } from '../../lib/undo-registry';
import { ThingsActionMenu, type MenuAnchor } from './ThingsActionMenu';
import { getDraggedTaskIds, hasCalendarTaskDragData } from '../../lib/calendar-task-drag';
import { Fragment, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { ArrowRight, CalendarDays, ChevronDown, Plus, Search, Trash2, MoreHorizontal } from 'lucide-react';
import {
    safeParseDate,
    useTaskStore,
    compareTasksByProjectOrder,
    getProjectSectionsForView,
    sortTasksByBoardOrder,
    sortTasksByFocusOrder,
    type Task,
} from '@mindwtr/core';
import { useLanguage } from '../../contexts/language-context';
import { useUiStore } from '../../store/ui-store';
import { isImeComposing } from '../../lib/ime';
import { useLocalDayKey } from '../../hooks/useLocalDayKey';
import { TaskItem } from '../TaskItem';
import { InlineEdit } from './InlineEdit';
import { runAfterTaskEditExit } from '../Task/task-edit-session';
import { ThingsDatePopover, toDateKey } from '../Task/ThingsDatePopover';
import { ThingsComposer } from './ThingsComposer';
import { ThingsMove } from './ThingsMove';
import { ThingsGlyph, thingsLabel } from './ThingsGlyph';
import { matchesList, movePatch, saveListChange, scheduleDay, upcomingDay, updateListTasks } from './things-lists';
import { useTaskListScope } from '../views/list/task-list-scope';

type DropPosition = { id: string; edge: 'before' | 'after' };
function dropPosition(event: DragEvent, groupId: string): DropPosition {
    const row = (event.target as Element).closest<HTMLElement>('[data-task-id]');
    if (!row) return { id: groupId, edge: 'before' };
    const bounds = row.getBoundingClientRect();
    return { id: row.dataset.taskId!, edge: event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after' };
}

type Group = { id: string; name?: string; tasks: Task[] };
function nextWeek() {
    return Array.from({ length: 7 }, (_, i) => {
        const date = new Date();
        date.setDate(date.getDate() + i + 1);
        return toDateKey(date);
    });
}

export function ThingsLists({ view, onNavigate }: { view: string; onNavigate: (view: string) => void }) {
    const { language, t } = useLanguage();
    const label = (id: string) => thingsLabel(id);
    const projects = useTaskStore((s) => s.projects);
    const areas = useTaskStore((s) => s.areas);
    const selectedProjectId = useUiStore((s) => s.projectView.selectedProjectId);
    const highlight = useTaskStore((s) => s.highlightTaskId);
    const project =
        view === 'projects' ? projects.find((p) => p.id === selectedProjectId && !p.deletedAt) : undefined;
    const archivedProject = project?.status === 'archived';
    const tasks = useTaskStore((s) => archivedProject ? s._allTasks : s.tasks);
    const sections = useTaskStore((s) => archivedProject ? s._allSections : s.sections);
    const area = areas.find((a) => view === 'area:' + a.id && !a.deletedAt);
    const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
    const [selectedId, setSelected] = useState<string>();
    const [extraIds, setExtraIds] = useState<Set<string>>(new Set());
    const rangeAnchor = useRef<string | undefined>(undefined);
    const [dropTarget, setDropTarget] = useState<DropPosition>();
    const headingDragType = 'application/x-mindwtr-heading';
    const [headingDrop, setHeadingDrop] = useState<string>();
    const [composerPosition, setComposerPosition] = useState<{ group: string; after?: string }>();
    const [composer, setComposer] = useState<Partial<Task> | null>(null);
    const [popover, setPopover] = useState<'when' | 'deadline' | 'move' | 'project' | 'actions' | 'more' | null>(null);
    const [anchor, setAnchor] = useState<MenuAnchor>();
    const rowAnchor = useRef<HTMLElement>(null);
    const editingId = useUiStore((state) => state.editingTaskId);
    const [advancedId, setAdvancedId] = useState<string>();
    useEffect(() => {
        if (advancedId && editingId !== advancedId) setAdvancedId(undefined);
    }, [advancedId, editingId]);
    const [headingMenu, setHeadingMenu] = useState<{ id: string; mode: 'actions' | 'move' | 'delete' }>();
    useEffect(() => {
        if (!headingMenu) return;
        const outside = (event: PointerEvent) => {
            if (!(event.target instanceof Element) || !event.target.closest('[data-heading-options]'))
                setHeadingMenu(undefined);
        };
        const escape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setHeadingMenu(undefined);
        };
        document.addEventListener('pointerdown', outside);
        window.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', outside);
            window.removeEventListener('keydown', escape);
        };
    }, [headingMenu]);
    const [headingToRename, setHeadingToRename] = useState<string>();
    const [prompt, setPrompt] = useState<'newHeading' | 'title' | 'notes' | null>(null);
    const [showFuture, setShowFuture] = useState(false);
    const [showCompleted, setShowCompleted] = useState(false);
    const [showAllTags, setShowAllTags] = useState(false);
    const [tag, setTag] = useState('');
    const [busy, setBusy] = useState(false);
    const saving = useRef(false);
    const dateButton = useRef<HTMLButtonElement>(null);
    const root = useRef<HTMLDivElement>(null);
    const menu = useRef<HTMLDivElement>(null);
    useLocalDayKey();
    const today = toDateKey(new Date());
    const visible = useMemo(() => {
        const matching = tasks
            .filter((task) => matchesList(task, view, today, projectMap, selectedProjectId))
            .sort(compareTasksByProjectOrder);
        if (view === 'agenda') return sortTasksByFocusOrder(matching);
        return view === 'projects' ? matching : sortTasksByBoardOrder(matching);
    }, [tasks, view, today, projectMap, selectedProjectId]);
    const projectHistory = useTaskStore(s => project && !archivedProject ? s._allTasks : undefined);
    const completed = useMemo(() => (projectHistory ?? [])
        .filter(task => task.projectId === project?.id && !task.deletedAt && !task.purgedAt &&
            (task.status === 'done' || task.status === 'archived') && (!tag || task.tags.includes(tag)))
        .sort((a, b) => (b.completedAt || b.archivedAt || b.updatedAt).localeCompare(a.completedAt || a.archivedAt || a.updatedAt)),
    [projectHistory, project, tag]);
    const future = useMemo(() => new Set(project && !archivedProject ? visible
        .filter(task => (!tag || task.tags.includes(tag)) && scheduleDay(task.startTime) > today &&
            !matchesList(task, 'agenda', today, projectMap))
        .map(task => task.id) : []), [project, archivedProject, visible, tag, today, projectMap]);
    const quickTagFilters = ['inbox', 'agenda', 'calendar', 'next', 'someday'].includes(view);
    const tags = useMemo(() => [...new Set(visible.flatMap((task) => task.tags))], [visible]);
    // Keep an active filter removable even when its last matching task leaves the list.
    const options = tag && !tags.includes(tag) ? [...tags, tag] : tags;
    const compactTags = options.slice(0, 3);
    if (tag && !compactTags.includes(tag)) compactTags.splice(2, 1, tag);
    const filterTags = showAllTags ? options : compactTags;
    const groups = useMemo(() => {
        const rows = new Map<string, Group>();
        function group(id: string, name?: string) {
            let item = rows.get(id);
            if (!item) {
                item = { id, name, tasks: [] };
                rows.set(id, item);
            }
            return item;
        }
        group('');
        const locale = new Intl.DateTimeFormat(language, { weekday: 'long', month: 'long', day: 'numeric' });
        const week = nextWeek();
        const formattedDay = (key: string) => {
            if (view === 'calendar' && key === week[0]) return thingsLabel('tomorrow');
            const date = safeParseDate(key);
            return date ? locale.format(date) : key;
        };
        if (view === 'calendar') week.forEach((key) => group(key, formattedDay(key)));
        if (project)
            getProjectSectionsForView(project, sections)
                .forEach((s) => group(s.id, s.title));
        for (const task of visible) {
            if (tag && !task.tags.includes(tag)) continue;
            if (!showFuture && future.has(task.id)) continue;
            if (view === 'calendar') {
                const key = upcomingDay(task, today);
                if (key) group(key, formattedDay(key)).tasks.push(task);
            } else if (['history', 'done', 'archived'].includes(view)) {
                const key = scheduleDay(task.completedAt || task.archivedAt || task.updatedAt);
                group(key, formattedDay(key)).tasks.push(task);
            } else if (project && task.sectionId && rows.has(task.sectionId))
                group(task.sectionId).tasks.push(task);
            else if (
                view === 'agenda' &&
                scheduleDay(task.startTime) === today &&
                (safeParseDate(task.startTime)?.getHours() ?? 0) >= 18
            )
                group('evening', thingsLabel('evening')).tasks.push(task);
            else if (
                (view === 'next' || view === 'someday') &&
                task.projectId &&
                projectMap.has(task.projectId)
            )
                group(task.projectId, projectMap.get(task.projectId)?.title).tasks.push(task);
            else group('').tasks.push(task);
        }
        const all = [...rows.values()];
        if (view === 'calendar') all.sort((a, b) => a.id.localeCompare(b.id));
        if (['history', 'done', 'archived'].includes(view)) all.sort((a, b) => b.id.localeCompare(a.id));
        return all.filter((g) => g.name || g.tasks.length || (project && all.length > 1));
    }, [visible, language, tag, project, sections, view, today, projectMap, showFuture, future]);
    const ordered = useMemo(() => groups.flatMap((g) => g.tasks), [groups]);
    const selected = ordered.find((task) => task.id === selectedId);
    const selection = ordered.filter((task) => task.id === selectedId || extraIds.has(task.id));
    const selectedIds = selection.map(task => task.id);
    const selectOne = (id: string) => {
        setSelected(id);
        setExtraIds(new Set());
        rangeAnchor.current = id;
    };
    const extendSelection = (id: string, range = false) => {
        if (range && rangeAnchor.current) {
            const start = ordered.findIndex((task) => task.id === rangeAnchor.current);
            const end = ordered.findIndex((task) => task.id === id);
            if (start >= 0 && end >= 0) {
                setExtraIds(
                    new Set(
                        ordered.slice(Math.min(start, end), Math.max(start, end) + 1).map((task) => task.id),
                    ),
                );
                setSelected(id);
                return;
            }
        }
        const ids = new Set(selection.map((task) => task.id));
        if (ids.has(id)) ids.delete(id);
        else ids.add(id);
        const active = ids.has(id) ? id : [...ids][ids.size - 1];
        setExtraIds(ids);
        setSelected(active);
        rangeAnchor.current = active;
    };
    const logged = ['history', 'done', 'archived'].includes(view);
    const childProjects = useMemo(
        () =>
            projects
                .filter(
                    (p) =>
                        !p.deletedAt &&
                        (logged
                            ? p.status === 'archived'
                            : p.status !== 'archived' &&
                              (area
                                  ? p.areaId === area.id
                                  : view === 'projects'
                                    ? !project
                                    : view === 'someday' && p.status === 'someday')),
                )
                .sort((a, b) => a.order - b.order),
        [projects, area, project, view, logged],
    );
    const title = project?.title || area?.name || label(logged ? 'history' : view);
    const openProject = (id: string) =>
        runAfterTaskEditExit(() => {
            useUiStore.getState().setProjectView({ selectedProjectId: id });
            onNavigate('projects');
        });
    function beginNew(afterSelection = false) {
        if (logged || project?.status === 'archived') return;
        const anchor = afterSelection ? selected : undefined;
        const group = anchor ? groups.find((item) => item.tasks.includes(anchor))?.id : undefined;
        runAfterTaskEditExit(() => {
            setComposerPosition(group !== undefined ? { group, after: anchor?.id } : undefined);
            setComposer({
                status:
                    view === 'someday' || view === 'inbox' || view === 'waiting' || view === 'reference'
                        ? view
                        : 'next',
                ...(view === 'agenda'
                    ? { startTime: today, isFocusedToday: true }
                    : view === 'calendar'
                      ? { startTime: group || nextWeek()[0] }
                      : {}),
                ...(project ? { projectId: project.id, sectionId: anchor?.sectionId } : {}),
                ...(area ? { areaId: area.id } : {}),
                ...(tag ? { tags: [tag] } : {}),
            });
        });
    }
    function reorderHeading(source: string, target: string) {
        if (!project || source === target) return;
        const ids = sections
            .filter((section) => !section.deletedAt && section.projectId === project.id)
            .sort((a, b) => a.order - b.order)
            .map((section) => section.id);
        const from = ids.indexOf(source);
        const to = ids.indexOf(target);
        if (from < 0 || to < 0) return;
        ids.splice(from, 1);
        ids.splice(to, 0, source);
        void saveListChange(() => useTaskStore.getState().reorderSections(project.id, ids), t('projects.sectionReorderFailed'));
    }
    function editSelected() {
        if (selected) useUiStore.getState().setEditingTaskId(selected.id);
    }
    function reorder(group: Group, moving: string[], position: DropPosition) {
        if (!moving.length || logged || project?.status === 'archived' || view === 'calendar') return;
        const movingIds = new Set(moving);
        if (movingIds.has(position.id)) return;
        const peers = group.tasks.filter(task => !movingIds.has(task.id));
        const target = peers.findIndex(task => task.id === position.id);
        const insert = target < 0 ? 0 : target + (position.edge === 'after' ? 1 : 0);
        const peerIds = peers.map(task => task.id);
        const ids = peerIds.slice(0, insert).concat(moving, peerIds.slice(insert));
        const store = useTaskStore.getState();
        const single = moving.length === 1 ? moving[0] : undefined;
        if (project) {
            void saveListChange(() => store.reorderProjectTasks(project.id, ids, group.id || null, {
                moveIntoSection: moving,
            }), t('viewSections.moveFailed'));
            return;
        }
        if (target < 0 || peers.length + moving.length !== group.tasks.length) return;
        if (view === 'agenda') {
            void saveListChange(() => store.reorderFocusedTasks(ids), t('bulk.moveFailed'));
        } else {
            const status = peers[target].status;
            const sameStatus = new Set(group.tasks.filter(task => task.status === status).map(task => task.id));
            if (moving.every(id => sameStatus.has(id))) {
                void saveListChange(() => store.reorderBoardTasks(status, ids.filter(id => sameStatus.has(id)), single),
                    t('bulk.moveFailed'));
            }
        }
    }
    function changeTask(patch?: Partial<Task>) {
        closeMenu();
        if (!patch || !selection.length) return;
        void updateListTasks(selectedIds, patch, t('bulk.moveFailed'));
    }
    async function deleteSelection() {
        if (selectedIds.length === 1) return deleteTaskWithUndo(selectedIds[0], { t });
        const result = await useTaskStore.getState().batchDeleteTasks(selectedIds);
        if (!result.success) {
            useUiStore.getState().showToast(result.error || t('common.error'), 'error');
            return;
        }
        showUndoToast(t('list.tasksDeleted').replace('{{count}}', String(selectedIds.length)), () => {
            void useTaskStore.getState().restoreTasks(selectedIds);
        }, t);
    }
    function closeMenu() {
        setPopover(null);
        setAnchor(undefined);
    }
    function showSearch() {
        runAfterTaskEditExit(() => window.dispatchEvent(new CustomEvent('mindwtr:open-search')));
    }
    function selectIndex(index: number) {
        const task = ordered[index];
        if (!task) return;
        selectOne(task.id);
        const row = root.current?.querySelector<HTMLElement>('[data-task-id="' + CSS.escape(task.id) + '"]');
        row?.focus({ preventScroll: true });
        row?.scrollIntoView({ block: 'nearest' });
    }
    useTaskListScope({
        getTasks: () => ordered,
        getSelectedIds: () => new Set(selection.map((task) => task.id)),
        getSelectedIndex: () => ordered.findIndex((x) => x.id === selectedId),
        setSelectedIndex: selectIndex,
        t,
        enabled: !composer && !archivedProject,
    });
    useEffect(() => {
        if (highlight && visible.some((x) => x.id === highlight)) {
            if (future.has(highlight)) setShowFuture(true);
            selectOne(highlight);
            setTag('');
        }
    }, [highlight, visible, future]);
    useEffect(() => {
        if (popover !== 'move' || anchor) return;
        const outside = (e: PointerEvent) => {
            if (
                e.target instanceof Element &&
                !menu.current?.contains(e.target) &&
                !e.target.closest('[data-menu-trigger]')
            )
                setPopover(null);
        };
        const escape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setPopover(null);
        };
        document.addEventListener('pointerdown', outside);
        window.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', outside);
            window.removeEventListener('keydown', escape);
        };
    }, [popover, anchor]);
    useEffect(() => {
        const key = (e: KeyboardEvent) => {
            if (
                archivedProject ||
                e.defaultPrevented ||
                isImeComposing(e) ||
                document.querySelector('[role="dialog"],[role="menu"]') ||
                (e.target instanceof Element &&
                    e.target.closest(
                        'input,textarea,select,[contenteditable="true"],[data-task-things-card]',
                    ))
            )
                return;
            let act: (() => void) | undefined;
            const key = e.code.startsWith('Key') ? e.code.slice(3).toLowerCase() : e.key.toLowerCase();
            const cmd = e.metaKey && !e.ctrlKey && !e.altKey;
            if (
                e.key === ' ' &&
                selected &&
                !logged &&
                !e.metaKey &&
                !e.altKey &&
                !e.ctrlKey &&
                !e.shiftKey &&
                !(e.target instanceof Element && e.target.closest('button,a'))
            )
                act = () => beginNew(true);
            else if (cmd && e.shiftKey && key === 'd' && selected && !logged)
                act = () => setPopover('deadline');
            else if (cmd && !e.shiftKey && key === 'd' && selected)
                act = () => void duplicateTaskAndReveal(selected, { t });
            else if (e.metaKey && e.altKey && !e.shiftKey && key === 'k' && selected && !logged)
                act = () => void useTaskStore.getState().cancelTask(selected.id);
            else if (cmd && key === 'n' && !e.shiftKey && !logged) act = () => beginNew();
            else if (cmd && e.shiftKey && key === 'n' && project) act = () => setPrompt('newHeading');
            else if (cmd && !e.shiftKey && key === 's' && selected && !logged) act = () => setPopover('when');
            else if (cmd && key === 'm' && e.shiftKey && selected && !logged) act = () => setPopover('move');
            else if (cmd && key === 'a' && ordered.length)
                act = () => {
                    setSelected(selectedId ?? ordered[0].id);
                    setExtraIds(new Set(ordered.map((task) => task.id)));
                };
            else if (cmd && key === 'k' && selection.length > 1 && !logged)
                act = () => {
                    void useTaskStore.getState().batchMoveTasks(
                        selection.map((task) => task.id),
                        'done',
                    );
                };
            else if (cmd && ['arrowup', 'arrowdown'].includes(key) && selected && !logged)
                act = () => {
                    const group = groups.find((g) => g.tasks.includes(selected));
                    const target = group?.tasks[group.tasks.indexOf(selected) + (key === 'arrowup' ? -1 : 1)];
                    if (group && target) reorder(group, [selected.id], {
                        id: target.id, edge: key === 'arrowup' ? 'before' : 'after',
                    });
                };
            else if (e.shiftKey && !cmd && ['arrowup', 'arrowdown'].includes(key) && selected)
                act = () => {
                    const target = ordered[ordered.indexOf(selected) + (key === 'arrowup' ? -1 : 1)];
                    if (target) extendSelection(target.id, true);
                };
            else if (cmd && key === 'k' && selected)
                act = () =>
                    root.current
                        ?.querySelector<HTMLButtonElement>(
                            '[data-task-id="' + CSS.escape(selected.id) + '"] [data-task-complete]',
                        )
                        ?.click();
            else if (cmd && e.shiftKey && key === 't' && selected && !logged)
                act = () => dispatchThingsCommand('tags');
            else if (cmd && !e.shiftKey && ['t', 'r', 'o', 'e'].includes(key) && selected && !logged)
                act = () =>
                    changeTask(
                        key === 'e'
                            ? { status: 'next', startTime: today + 'T18:00', isFocusedToday: true }
                            : movePatch(key === 't' ? 'agenda' : key === 'r' ? 'next' : 'someday', today),
                    );
            else if (
                !cmd &&
                !e.altKey &&
                !e.ctrlKey &&
                !e.shiftKey &&
                (e.key === 'ArrowDown' || e.key === 'ArrowUp') &&
                ordered.length
            )
                act = () =>
                    selectIndex(
                        Math.max(
                            0,
                            Math.min(
                                ordered.length - 1,
                                ordered.findIndex((x) => x.id === selectedId) +
                                    (e.key === 'ArrowDown' ? 1 : -1),
                            ),
                        ),
                    );
            else if (
                key === 'enter' &&
                selected &&
                !logged &&
                (e.target === document.body ||
                    (e.target instanceof Element &&
                        (e.target.closest('[data-task-id]') || e.target === root.current)))
            )
                act = editSelected;
            if (act) {
                e.preventDefault();
                e.stopImmediatePropagation();
                act();
            }
        };
        const stop = listenThingsCommands(command => {
            if (command === 'newTask' && !archivedProject && !logged && !composer && !document.querySelector('[aria-modal="true"]'))
                return beginNew();
            if (archivedProject || composer || editingId || isEditableManualSyncShortcutTarget(document.activeElement)
                || document.querySelector('[role="dialog"],[role="menu"],.things-find')) return;
            if (command === 'delete' && selection.length) return void deleteSelection();
            if ((command === 'duplicate' || command === 'cancel') && selection.length !== 1) return;
            if (command === 'complete' && logged) return;
            const shortcut = listShortcut(command);
            if (shortcut) key(shortcut);
        });
        window.addEventListener('keydown', key, true);
        return () => {
            stop();
            window.removeEventListener('keydown', key, true);
        };
    });
    const onPrompt = async (value: string) => {
        if (saving.current || !prompt) return;
        saving.current = true;
        setBusy(true);
        const store = useTaskStore.getState();
        try {
            const success =
                prompt === 'newHeading' && project
                    ? Boolean(await store.addSection(project.id, value))
                    : project
                      ? (
                            await store.updateProject(
                                project.id,
                                prompt === 'notes' ? { supportNotes: value } : { title: value },
                            )
                        ).success
                      : area && (await store.updateArea(area.id, { name: value })).success;
            if (success) setPrompt(null);
        } finally {
            saving.current = false;
            setBusy(false);
        }
    };
    const runHeadingAction = async (
        id: string,
        action: 'archive' | 'move' | 'convert' | 'delete',
        destination?: string,
    ) => {
        if (!project || saving.current) return;
        const store = useTaskStore.getState();
        saving.current = true;
        setBusy(true);
        try {
            const saved = await saveListChange(async () => {
                if (action === 'delete') return store.deleteSection(id);
                const result = await store.transferSection(project.id, id, action === 'move'
                    ? { kind: 'move', destination: destination ?? '' }
                    : { kind: action });
                if (result.success) return result;
                if (result.reason === 'duplicate') return { success: false, error: label('duplicateProject') };
                if (result.reason === 'save-failed') return { success: false, error: t('persistence.failureMessage') };
                return result;
            }, label('headingFailed'));
            if (saved) setHeadingMenu(undefined);
        } finally {
            setBusy(false);
            saving.current = false;
        }
    };
    const destinations = popover === 'move' && (
        <ThingsMove today={today} onMove={id => changeTask(movePatch(id, today))} />
    );
    const renderComposer = () =>
        composer && (
            <ThingsComposer
                initial={composer}
                onClose={(id) => {
                    setComposer(null);
                    setComposerPosition(undefined);
                    if (id) selectOne(id);
                }}
            />
        );
    return (
        <div ref={root} className="things-page" data-things-list={view} data-project={project?.id} data-readonly={archivedProject || undefined} tabIndex={-1}>
            <div className="things-scroll">
                <div className="things-sheet">
                    <header>
                        <div className="things-title-wrap">
                            <h1 className="things-title">
                                <ThingsGlyph size={24} view={area ? 'area' : view} />
                                {prompt === 'title' ? (
                                    <InlineEdit
                                        label={label('title')}
                                        initial={title}
                                        busy={busy}
                                        onSave={(value) => void onPrompt(value)}
                                        onCancel={() => setPrompt(null)}
                                    />
                                ) : (
                                    title
                                )}
                            </h1>
                            {archivedProject ? (
                                <button className="things-reactivate" disabled={busy} onClick={async () => {
                                    setBusy(true);
                                    try {
                                        const result = await useTaskStore.getState().updateProject(project.id, { status: 'active' });
                                        if (!result.success) useUiStore.getState().showToast(result.error || t('common.error'), 'error');
                                    } finally {
                                        setBusy(false);
                                    }
                                }}>
                                    <Undo2 size={14} />{t('projects.reactivate')}
                                </button>
                            ) : (project || area || (!quickTagFilters && tags.length > 0)) && (
                                <button
                                    className="things-header-menu"
                                    data-menu-trigger
                                    aria-label={t('taskEdit.moreOptions')}
                                    aria-expanded={popover === 'project'}
                                    aria-haspopup="menu"
                                    onClick={event => {
                                        if (popover === 'project') return closeMenu();
                                        const trigger = event.currentTarget;
                                        const rect = trigger.getBoundingClientRect();
                                        setAnchor({ trigger, x: rect.left, y: rect.bottom + 4 });
                                        setPopover('project');
                                    }}
                                >
                                    <ChevronDown size={16} />
                                </button>
                            )}
                        </div>
                        {popover === 'project' && anchor && (
                            <ThingsActionMenu anchor={anchor} label={title} onClose={closeMenu}>
                                {(project || area) && (
                                    <ThingsListActions target={(project || area)!} onCreated={openProject}
                                        onClose={closeMenu}
                                        onRename={() => { closeMenu(); setPrompt('title'); }}>
                                        {project &&
                                            (['notes', 'newHeading'] as const).map((id) => (
                                                <button
                                                    key={id}
                                                    onClick={() => {
                                                        closeMenu();
                                                        setPrompt(id);
                                                    }}
                                                >
                                                    {label(id)}
                                                </button>
                                            ))}
                                    </ThingsListActions>
                                )}
                                {!quickTagFilters &&
                                    tags.map((name) => (
                                        <button
                                            key={name}
                                            onClick={() => {
                                                setTag(tag === name ? '' : name);
                                                closeMenu();
                                            }}
                                        >
                                            {tag === name ? '✓ ' : ''}
                                            {name}
                                        </button>
                                    ))}
                            </ThingsActionMenu>
                        )}
                        {quickTagFilters && options.length > 0 && (
                            <div
                                className="things-tag-filters"
                                aria-label={t('taskEdit.tagsLabel')}
                                role="group"
                            >
                                <button type="button" aria-pressed={!tag} onClick={() => setTag('')}>
                                    {'All'}
                                </button>
                                {filterTags.map((name) => (
                                    <button
                                        key={name}
                                        type="button"
                                        aria-pressed={tag === name}
                                        onClick={() => setTag(tag === name ? '' : name)}
                                    >
                                        {name.replace(/^#/, '')}
                                    </button>
                                ))}
                                {options.length > compactTags.length && (
                                    <button type="button" aria-expanded={showAllTags}
                                        aria-label={label(showAllTags ? 'lessTags' : 'moreTags')}
                                        onClick={() => setShowAllTags(!showAllTags)}>
                                        {showAllTags ? label('lessTags') : '+' + (options.length - compactTags.length)}
                                    </button>
                                )}
                            </div>
                        )}
                    </header>
                    {!quickTagFilters && tag && (
                        <button className="things-filter" onClick={() => setTag('')}>
                            {tag} ×
                        </button>
                    )}
                    {prompt === 'notes' ? (
                        <InlineEdit
                            label={label('notes')}
                            initial={project?.supportNotes}
                            multiline
                            busy={busy}
                            onSave={(value) => void onPrompt(value)}
                            onCancel={() => setPrompt(null)}
                        />
                    ) : (
                        project?.supportNotes && (
                            <ThingsProjectNotes notes={project.supportNotes}
                                onEdit={archivedProject ? undefined : () => setPrompt('notes')} />
                        )
                    )}
                    {future.size > 0 && (
                        <button className="things-project-disclosure" aria-expanded={showFuture}
                            onClick={() => runAfterTaskEditExit(() => {
                                if (showFuture) {
                                    if (selectedId && future.has(selectedId)) setSelected(undefined);
                                    setExtraIds(prev => new Set([...prev].filter(id => !future.has(id))));
                                }
                                setShowFuture(!showFuture);
                            })}>
                            <ChevronDown />{label('future')}<small>{future.size}</small>
                        </button>
                    )}
                    {(!composerPosition || !ordered.some((task) => task.id === composerPosition.after)) &&
                        renderComposer()}
                    {childProjects.map((p) => (
                        <button key={p.id} className="things-project-link" onClick={() => openProject(p.id)}>
                            <ThingsGlyph view="projects" />
                            {p.title}
                        </button>
                    ))}
                    <Fragment>
                        {groups.map((g) => (
                            <section
                                key={g.id}
                                className="things-group"
                                data-heading-id={project && g.id ? g.id : undefined}
                                data-things-unheaded={project && !g.id ? true : undefined}
                                data-heading-drop={headingDrop === g.id || undefined}
                                onDragOver={(e) => {
                                    if (archivedProject) return;
                                    if (project && g.id && e.dataTransfer.types.includes(headingDragType)) {
                                        e.preventDefault();
                                        e.dataTransfer.dropEffect = 'move';
                                        setHeadingDrop(g.id);
                                        return;
                                    }
                                    if (logged || !hasCalendarTaskDragData(e.dataTransfer)) return;
                                    const position = dropPosition(e, g.id);
                                    if (position.id === g.id && !project && view !== 'calendar') return;
                                    e.preventDefault();
                                    setDropTarget(position);
                                }}
                                onDragLeave={(e) => {
                                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                        setDropTarget(undefined);
                                        setHeadingDrop(undefined);
                                    }
                                }}
                                onDrop={(e) => {
                                    if (archivedProject) return;
                                    const heading = e.dataTransfer.getData(headingDragType);
                                    setHeadingDrop(undefined);
                                    if (heading) {
                                        e.preventDefault();
                                        reorderHeading(heading, g.id);
                                        return;
                                    }
                                    const moving = getDraggedTaskIds(e.dataTransfer);
                                    setDropTarget(undefined);
                                    if (!moving.length || logged) return;
                                    e.preventDefault();
                                    if (view === 'calendar') {
                                        const updates: Partial<Task> = { startTime: g.id, status: 'next', isFocusedToday: false };
                                        void updateListTasks(moving, updates, t('calendar.saveFailed'));
                                    } else {
                                        reorder(g, moving, dropPosition(e, g.id));
                                    }
                                }}
                                data-drop-group={dropTarget?.id === g.id || undefined}
                                data-calendar-day={view === 'calendar' ? g.id : undefined}
                            >
                                {g.name && (
                                    <div className={project ? 'things-project-heading' : undefined}>
                                        <h2>
                                            {g.id === 'evening' && <ThingsGlyph view="evening" />}
                                            {headingToRename === g.id && project ? (
                                                <InlineEdit
                                                    label={label('title')}
                                                    initial={g.name}
                                                    busy={busy}
                                                    onCancel={() => setHeadingToRename(undefined)}
                                                    onSave={async (value) => {
                                                        if (saving.current) return;
                                                        saving.current = true;
                                                        setBusy(true);
                                                        try {
                                                            const result = await useTaskStore
                                                                .getState()
                                                                .updateSection(g.id, { title: value });
                                                            if (result?.success)
                                                                setHeadingToRename(undefined);
                                                        } finally {
                                                            saving.current = false;
                                                            setBusy(false);
                                                        }
                                                    }}
                                                />
                                            ) : project && !archivedProject ? (
                                                <button
                                                    type="button"
                                                    className="things-heading-title"
                                                    onClick={() => setHeadingToRename(g.id)}
                                                >
                                                    {g.name}
                                                </button>
                                            ) : (
                                                g.name
                                            )}
                                        </h2>
                                        {project && !archivedProject && g.id && (
                                            <div className="things-heading-options" data-heading-options>
                                                <button
                                                    type="button"
                                                    className="things-heading-grip"
                                                    aria-expanded={headingMenu?.id === g.id}
                                                    title={t('taskEdit.moreOptions')}
                                                    onClick={() =>
                                                        setHeadingMenu(
                                                            headingMenu?.id === g.id
                                                                ? undefined
                                                                : { id: g.id, mode: 'actions' },
                                                        )
                                                    }
                                                    draggable
                                                    aria-label={
                                                        'Reorder ' +
                                                        g.name
                                                    }
                                                    onDragStart={(event) => {
                                                        event.dataTransfer.effectAllowed = 'move';
                                                        event.dataTransfer.setData(headingDragType, g.id);
                                                    }}
                                                    onDragEnd={() => setHeadingDrop(undefined)}
                                                    onKeyDown={(event) => {
                                                        if (
                                                            !event.altKey ||
                                                            !['ArrowUp', 'ArrowDown'].includes(event.key)
                                                        )
                                                            return;
                                                        event.preventDefault();
                                                        event.stopPropagation();
                                                        const target =
                                                            groups[
                                                                groups.indexOf(g) +
                                                                    (event.key === 'ArrowUp' ? -1 : 1)
                                                            ];
                                                        if (target?.id) reorderHeading(g.id, target.id);
                                                    }}
                                                >
                                                    <MoreHorizontal size={17} />
                                                </button>
                                                {headingMenu?.id === g.id && (
                                                    <div
                                                        className="things-menu things-heading-menu"
                                                        role="menu"
                                                    >
                                                        {headingMenu.mode === 'actions' && (
                                                            <>
                                                                <button
                                                                    disabled={busy}
                                                                    onClick={() =>
                                                                        void runHeadingAction(g.id, 'archive')
                                                                    }
                                                                >
                                                                    <Archive size={15} />
                                                                    Archive
                                                                </button>
                                                                <button
                                                                    disabled={busy}
                                                                    onClick={() =>
                                                                        setHeadingMenu({
                                                                            id: g.id,
                                                                            mode: 'move',
                                                                        })
                                                                    }
                                                                >
                                                                    <ArrowRight size={15} />
                                                                    Move…
                                                                </button>
                                                                <button
                                                                    disabled={busy}
                                                                    onClick={() =>
                                                                        void runHeadingAction(g.id, 'convert')
                                                                    }
                                                                >
                                                                    <FolderInput size={15} />
                                                                    Convert to Project
                                                                </button>
                                                                <button
                                                                    disabled={busy}
                                                                    onClick={() =>
                                                                        setHeadingMenu({
                                                                            id: g.id,
                                                                            mode: 'delete',
                                                                        })
                                                                    }
                                                                >
                                                                    <Trash2 size={15} />
                                                                    {t('common.delete')}
                                                                </button>
                                                            </>
                                                        )}
                                                        {headingMenu.mode === 'move' && (
                                                            <>
                                                                <ThingsMove today={today} sourceProject={project.id} disabled={busy}
                                                                    onMove={id => void runHeadingAction(g.id, 'move', id)} />
                                                                <button
                                                                    onClick={() =>
                                                                        setHeadingMenu({
                                                                            id: g.id,
                                                                            mode: 'actions',
                                                                        })
                                                                    }
                                                                >
                                                                    {t('common.cancel')}
                                                                </button>
                                                            </>
                                                        )}
                                                        {headingMenu.mode === 'delete' && (
                                                            <>
                                                                <button
                                                                    disabled={busy}
                                                                    onClick={() =>
                                                                        void runHeadingAction(g.id, 'delete')
                                                                    }
                                                                >
                                                                    <Trash2 size={15} />
                                                                    Delete heading
                                                                </button>
                                                                <button
                                                                    onClick={() =>
                                                                        setHeadingMenu({
                                                                            id: g.id,
                                                                            mode: 'actions',
                                                                        })
                                                                    }
                                                                >
                                                                    {t('common.cancel')}
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}
                                {g.tasks.map((task) => archivedProject ? (
                                    <div key={task.id} className="things-row" data-task-id={task.id} data-finished>
                                        <ThingsCheckbox checked />
                                        <span className="things-row-text"><span>{task.title}</span></span>
                                    </div>
                                ) : (
                                    <Fragment key={task.id}>
                                        <TaskItem
                                            thingsRow
                                            onThingsMenu={(event) => {
                                                const trigger = event.currentTarget;
                                                const rect = trigger.getBoundingClientRect();
                                                const pointer = event.clientX !== 0 || event.clientY !== 0;
                                                if (!selectedIds.includes(task.id)) selectOne(task.id);
                                                setAnchor({
                                                    trigger,
                                                    x: pointer ? event.clientX : rect.left,
                                                    y: pointer ? event.clientY : rect.bottom,
                                                });
                                                rowAnchor.current = trigger;
                                                setPopover('actions');
                                            }}
                                            thingsDropTarget={dropTarget?.id === task.id ? dropTarget.edge : undefined}
                                            dragSelectionIds={selectedIds}
                                            task={task}
                                            project={
                                                task.projectId ? projectMap.get(task.projectId) : undefined
                                            }
                                            editorPresentation={advancedId === task.id ? "inline" : "card"}
                                            isSelected={selected?.id === task.id || extraIds.has(task.id)}
                                            onSelect={() => selectOne(task.id)}
                                            onToggleSelect={({ range } = {}) =>
                                                extendSelection(task.id, range)
                                            }
                                            enableDoubleClickEdit
                                            showProjectBadgeInMetadata={
                                                !project && !['next', 'someday'].includes(view)
                                            }
                                            showProjectBadgeInActions={false}
                                            showStatusSelect={false}
                                        />
                                        {composerPosition?.group === g.id &&
                                            composerPosition.after === task.id &&
                                            renderComposer()}
                                    </Fragment>
                                ))}
                            </section>
                        ))}
                        {prompt === 'newHeading' && (
                            <div className="things-project-heading things-new-heading">
                                <InlineEdit
                                    label={label('newHeading')}
                                    busy={busy}
                                    onSave={(value) => void onPrompt(value)}
                                    onCancel={() => setPrompt(null)}
                                />
                            </div>
                        )}
                    </Fragment>
                    {completed.length > 0 && (
                        <section className="things-completed">
                            <button className="things-project-disclosure" aria-expanded={showCompleted}
                                onClick={() => setShowCompleted(!showCompleted)}>
                                <ChevronDown />{label('completed')}<small>{completed.length}</small>
                            </button>
                            {showCompleted && completed.map(task => (
                                <div key={task.id} className="things-row" data-finished data-task-id={task.id}>
                                    <ThingsCheckbox checked />
                                    <span className="things-row-text"><span>{task.title}</span></span>
                                </div>
                            ))}
                        </section>
                    )}
                    {!future.size && !completed.length && !groups.length && !childProjects.length && !composer && prompt !== 'newHeading' && (
                        <div className="things-empty" role="status" aria-label={label('empty')}>
                            <ThingsGlyph size={58} view={area ? 'area' : view} />
                        </div>
                    )}
                </div>
            </div>
            <div className="things-toolbar">
                {archivedProject ? (
                    <div>
                        <button aria-label={label('history')} title={label('history')} onClick={() => onNavigate('history')}>
                            <ThingsGlyph view="history" />
                        </button>
                        <button aria-label={label('search')} title={label('search')} onClick={showSearch}>
                            <Search />
                        </button>
                    </div>
                ) : editingId && selected?.id === editingId ? (
                    <div data-things-edit-toolbar>
                        <button
                            aria-label={label('move')}
                            title={label('move')}
                            onClick={() => runAfterTaskEditExit(() => setPopover('move'))}
                        >
                            <ArrowRight />
                        </button>
                        <button
                            aria-label={t('common.delete')}
                            title={t('common.delete')}
                            onClick={() => runAfterTaskEditExit(() => deleteTaskWithUndo(editingId, { t }))}
                        >
                            <Trash2 />
                        </button>
                        <button
                            aria-label={t('taskEdit.moreOptions')}
                            title={t('taskEdit.moreOptions')}
                            aria-haspopup="menu"
                            aria-expanded={popover === 'more'}
                            onClick={(event) => {
                                if (popover === 'more') return closeMenu();
                                const trigger = event.currentTarget;
                                const rect = trigger.getBoundingClientRect();
                                setAnchor({ trigger, x: rect.left, y: rect.top, above: true });
                                setPopover('more');
                            }}
                        >
                            <MoreHorizontal />
                        </button>
                    </div>
                ) : (
                    <div>
                        <button
                            disabled={logged}
                            aria-label={label('newTask')}
                            title={label('newTask') + ' (⌘N)'}
                            onClick={() => beginNew()}
                        >
                            <Plus />
                        </button>
                        {project && (
                            <button
                                aria-label={label('newHeading')}
                                title={label('newHeading') + ' (⇧⌘N)'}
                                onClick={() => setPrompt('newHeading')}
                            >
                                <ListPlus />
                            </button>
                        )}
                        <button
                            ref={dateButton}
                            disabled={!selected || logged}
                            aria-label={label('when')}
                            title={label('when') + ' (⌘S)'}
                            onClick={() => setPopover('when')}
                        >
                            <CalendarDays />
                        </button>
                        <button
                            data-menu-trigger
                            disabled={!selected || logged}
                            aria-label={label('move')}
                            title={label('move')}
                            onClick={() => setPopover(popover === 'move' ? null : 'move')}
                        >
                            <ArrowRight />
                        </button>
                        <button
                            aria-label={label('search')}
                            title={label('search') + ' (⌘F)'}
                            onClick={showSearch}
                        >
                            <Search />
                        </button>
                    </div>
                )}
                {popover === 'move' && selected && !anchor && (
                    <div ref={menu} role="menu" className="things-menu things-move visible">{destinations}</div>
                )}
            </div>
            {anchor && selected && (popover === 'actions' || popover === 'more' || popover === 'move') && (
                <ThingsActionMenu key={popover} anchor={anchor} onClose={closeMenu}
                    label={popover === 'move' ? label('move') : t('taskEdit.moreOptions')}>
                    {popover === 'move' ? destinations : popover === 'more' ? (
                        <>
                            <button role="menuitem" onClick={() => {
                                closeMenu();
                                runAfterTaskEditExit(() => void duplicateTaskAndReveal(selected, { t }));
                            }}>
                                <Copy />{t('taskEdit.duplicateTask')}
                            </button>
                            <button role="menuitem" onClick={() => {
                                closeMenu();
                                void copyTaskReference(selected.id, 'link', t);
                            }}>
                                <Link />{t('markdown.copyLink')}
                            </button>
                            <button role="menuitem" onClick={() => {
                                closeMenu();
                                setAdvancedId(advancedId === selected.id ? undefined : selected.id);
                            }}>
                                <SlidersHorizontal />{advancedId === selected.id ? t('list.compact') : t('settings.advanced') + '…'}
                            </button>
                        </>
                    ) : (
                        <>
                            {selection.length > 1 && <div className="things-menu-count">
                                {selection.length} {t('common.tasks')}
                            </div>}
                            {logged ? (
                                <button role="menuitem" onClick={() => {
                                    closeMenu();
                                    void useTaskStore.getState().batchMoveTasks(selectedIds, 'next');
                                }}>
                                    <Undo2 />{t('trash.restore')}
                                </button>
                            ) : (
                                <>
                                    {selection.length === 1 && (
                                        <button role="menuitem" onClick={() => { closeMenu(); editSelected(); }}>
                                            <Pencil />{t('common.edit')}
                                        </button>
                                    )}
                                    <button role="menuitem" onClick={() => setPopover('when')}>
                                        <CalendarDays />{label('when')}…
                                    </button>
                                    <button role="menuitem" onClick={() => setPopover('deadline')}>
                                        <Flag />{label('deadline')}…
                                    </button>
                                    <button role="menuitem" onClick={() => setPopover('move')}>
                                        <ArrowRight />{label('move')}…
                                    </button>
                                </>
                            )}
                            <hr />
                            {selection.length === 1 && (
                                <button role="menuitem" onClick={() => {
                                    closeMenu();
                                    void duplicateTaskAndReveal(selected, { t });
                                }}>
                                    <Copy />{t('taskEdit.duplicateTask')}
                                </button>
                            )}
                            <button role="menuitem" className="things-menu-delete" onClick={() => {
                                closeMenu();
                                void deleteSelection();
                            }}>
                                <Trash2 />{t('common.delete')}
                            </button>
                        </>
                    )}
                </ThingsActionMenu>
            )}
            {(popover === 'when' || popover === 'deadline') && selected && (
                <ThingsDatePopover
                    mode={popover}
                    anchorRef={anchor ? rowAnchor : dateButton}
                    value={(popover === 'deadline' ? selected.dueDate : selected.startTime) ?? ''}
                    t={t}
                    onSelectDate={(date) =>
                        changeTask(
                            popover === 'deadline'
                                ? { dueDate: date }
                                : { startTime: date, status: 'next', isFocusedToday: date === today },
                        )
                    }
                    onEvening={() =>
                        changeTask({ status: 'next', startTime: today + 'T18:00', isFocusedToday: true })
                    }
                    onSomeday={() => changeTask(movePatch('someday', today))}
                    onClear={() =>
                        changeTask(popover === 'deadline' ? { dueDate: undefined } : movePatch('next', today))
                    }
                    onClose={closeMenu}
                />
            )}
        </div>
    );
}
