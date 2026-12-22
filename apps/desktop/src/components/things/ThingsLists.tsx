import { plusDragType, plusTarget } from './magic-plus';
import { flushSync } from 'react-dom';
import { Ban, Check, FolderPlus, Tag } from 'lucide-react';
import { dispatchThingsCommand, listenThingsCommands, listShortcut } from '../../lib/things-desktop';
import { isEditableManualSyncShortcutTarget } from '../../lib/manual-sync-shortcut';
import { ThingsProjectNotes } from './ThingsProjectNotes';
import { ThingsListActions } from './ThingsListActions';
import { deleteTaskWithUndo, duplicateTaskAndReveal } from '../Task/useTaskQuickActionMenuProps';
import { Archive, Copy, Flag, FolderInput, Link, ListPlus, Pencil, SlidersHorizontal, Undo2 } from 'lucide-react';
import { ThingsCheckbox } from '../Task/ThingsCheckbox';
import { copyTaskReference } from '../../lib/task-clipboard';
import { registerUndoableAction, showUndoToast } from '../../lib/undo-registry';
import { ThingsActionMenu, type MenuAnchor } from './ThingsActionMenu';
import { getDraggedTaskIds, hasCalendarTaskDragData } from '../../lib/calendar-task-drag';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { Repeat, ArrowRight, CalendarDays, ChevronDown, Plus, Search, Trash2, MoreHorizontal } from 'lucide-react';
import {
    buildThingsListContent, createThingsHeading, createDateFormatter, createThingsListContext, getDateFormattingConfig,
    getThingsCreateDefaults, getThingsGroupDefaults, getThingsDay, getThingsWhenPatch, getThingsGroupTitle, getThingsListTitle, getThingsUpcomingDay,
    isProjectedRecurringTask, isTaskCancelled, isTaskInThingsList, isTaskLaterInProject, planThingsReorder,
    safeParseDate, thingsProjectProgress, useTaskStore, type ThingsGroup, type ThingsInsertion, type ThingsWhen,
    type Task,
} from '@mindwtr/core';
import { useLanguage } from '../../contexts/language-context';
import { useUiStore } from '../../store/ui-store';
import { isImeComposing } from '../../lib/ime';
import { useLocalDayKey } from '../../hooks/useLocalDayKey';
import { TaskItem } from '../TaskItem';
import { InlineEdit } from './InlineEdit';
import { runAfterTaskEditExit } from '../Task/task-edit-session';
import { ThingsDatePopover } from '../Task/ThingsDatePopover';
import { ThingsComposer } from './ThingsComposer';
import { ThingsMove } from './ThingsMove';
import { ProjectPie, ThingsGlyph, thingsLabel } from './ThingsGlyph';
import { cancelListTask, completeListSelection, moveHeading, createProjectAndMove, desktopList, headingDragType, moveListTasks, saveListChange, saveTaskOrder, scheduleListTasks, updateListTasks } from './things-lists';
import { fadeOnRemove, useLingeringTasks, useListMotion } from './things-motion';
import { useThingsEvents } from './useThingsEvents';
import { useTaskListScope } from '../views/list/task-list-scope';

type DropPosition = { id: string; edge: 'before' | 'after' };
function dropPosition(event: DragEvent, groupId: string): DropPosition {
    const row = (event.target as Element).closest<HTMLElement>('[data-task-id]');
    if (!row) return { id: groupId, edge: 'before' };
    const bounds = row.getBoundingClientRect();
    return { id: row.dataset.taskId!, edge: event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after' };
}

const ANYTIME_LIMIT = 10;

export function ThingsLists({ view, onNavigate }: { view: string; onNavigate: (view: string) => void }) {
    const { language, t } = useLanguage();
    const label = (id: string) => thingsLabel(id);
    const projects = useTaskStore((s) => s._allProjects);
    const areas = useTaskStore((s) => s.areas);
    const selectedProjectId = useUiStore((s) => s.projectView.selectedProjectId);
    const scrollToHeading = useUiStore(s => s.projectView.scrollToHeading);
    const highlight = useTaskStore((s) => s.highlightTaskId);
    const project =
        view === 'projects' ? projects.find((p) => p.id === selectedProjectId && !p.deletedAt) : undefined;
    const archivedProject = project?.status === 'archived';
    const tasks = useTaskStore((s) => s._allTasks);
    const sections = useTaskStore((s) => s.sections);
    const allSections = useTaskStore(s => s._allSections);
    const area = areas.find((a) => view === 'area:' + a.id && !a.deletedAt);
    const progress = useMemo(() => thingsProjectProgress(tasks), [tasks]);
    const [selectedId, setSelected] = useState<string>();
    const [extraIds, setExtraIds] = useState<Set<string>>(new Set());
    const rangeAnchor = useRef<string | undefined>(undefined);
    const [dropTarget, setDropTarget] = useState<DropPosition>();
    const headingDrag = (id: string) => ({
        draggable: true,
        onDragStart: (event: DragEvent) => {
            event.dataTransfer.effectAllowed = 'move';
            event.dataTransfer.setData(headingDragType, id);
        },
        onDragEnd: () => setHeadingDrop(undefined),
    });
    const [headingDrop, setHeadingDrop] = useState<string>();
    const [plusLine, setPlusLine] = useState<{ heading: boolean; top: number }>();
    const [composerPosition, setComposerPosition] = useState<{
        group: string; after?: string; insertion?: ThingsInsertion;
    }>();
    const [headingSelection, setHeadingSelection] = useState<Task[]>();
    const [split, setSplit] = useState<{ sectionId?: string; taskIds: string[] }>();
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
    useLayoutEffect(() => {
        if (!project || !scrollToHeading) return;
        const heading = root.current?.querySelector<HTMLElement>('[data-heading-id="' + CSS.escape(scrollToHeading) + '"]');
        if (heading) {
            setTag('');
            heading.scrollIntoView({ block: 'start' });
        }
        useUiStore.getState().setProjectView({ scrollToHeading: undefined });
    }, [project, scrollToHeading]);
    useLayoutEffect(() => fadeOnRemove(menu.current), [popover]);
    const [expanded, setExpanded] = useState<Set<string>>(new Set());
    useLocalDayKey();
    const today = getThingsDay(new Date());
    const now = useMemo(() => safeParseDate(today)!, [today]);
    const list = desktopList(view, project?.id);
    const events = useThingsEvents(list, now);
    const context = useMemo(() => createThingsListContext(projects, now), [projects, now]);
    const projectMap = context.projectById;
    const listKey = [view, project?.id, tag].join();
    const lingering = useLingeringTasks(tasks, listKey);
    const shown = list === 'logbook' ? tasks : lingering.shown;
    useListMotion(root, listKey);
    const visible = useMemo(() => list ? shown.filter(task => isTaskInThingsList(task, list, context)) : [],
        [shown, list, context]);
    const future = useMemo(() => new Set(project && !archivedProject ? visible
        .filter(task => isTaskLaterInProject(task, context)).map(task => task.id) : []),
    [project, archivedProject, visible, context]);
    const quickTagFilters = ['inbox', 'agenda', 'calendar', 'next', 'someday'].includes(view);
    const tags = useMemo(() => [...new Set(visible.flatMap((task) => task.tags))], [visible]);
    const options = tag && !tags.includes(tag) ? [...tags, tag] : tags;
    const compactTags = options.slice(0, 3);
    if (tag && !compactTags.includes(tag)) compactTags.splice(2, 1, tag);
    const filterTags = showAllTags ? options : compactTags;
    const content = useMemo(() => list
        ? buildThingsListContent({ list, now, tasks: shown, projects, areas, sections, allSections, events,
            tag, includeLater: showFuture, includeCompleted: showCompleted })
        : { groups: [], laterCount: 0, completedCount: 0, projects: projects
            .filter(p => !p.deletedAt && p.status !== 'archived').sort((a, b) => a.order - b.order) },
    [list, now, shown, projects, areas, sections, allSections, events, tag, showFuture, showCompleted]);
    const { laterCount, completedCount, projects: childProjects } = content;
    const completed = content.groups.find(g => g.kind === 'completed')?.tasks ?? [];
    const groups = useMemo(() => {
        const formatDate = createDateFormatter({ ...getDateFormattingConfig(), language });
        return content.groups.filter(g => g.kind !== 'completed').map(g => {
            const rows = list === 'anytime' && !expanded.has(g.id) && !g.tasks.some(task => task.id === highlight)
                ? g.tasks.slice(0, ANYTIME_LIMIT) : g.tasks;
            return {
                ...g, tasks: rows, remaining: g.tasks.length - rows.length,
                id: g.kind === 'section' || (project && g.kind === 'main') ? g.key : g.id,
                name: getThingsGroupTitle(g, now, t, formatDate),
            };
        });
    }, [content, language, list, expanded, highlight, now, project, t]);
    const ordered = useMemo(() => groups.flatMap(g => g.tasks).filter(task => !isProjectedRecurringTask(task)), [groups]);
    const selected = ordered.find((task) => task.id === selectedId);
    const selection = ordered.filter((task) => task.id === selectedId || extraIds.has(task.id));
    const selectionProject = projectMap.get(selection[0]?.projectId ?? '');
    const canGroup = !!selectionProject && !selectionProject.deletedAt && selectionProject.status !== 'archived' &&
        selection.every(task => task.projectId === selectionProject.id && task.status !== 'done' &&
            task.status !== 'archived' && lingering.live(task) === task);
    const noRepeat = !!(project ?? selectionProject)?.repeatAfterCount;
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
    const logged = list === 'logbook';
    const title = list ? getThingsListTitle({ list, projects, areas }, t) : label('projects');
    const openProject = (id: string) =>
        runAfterTaskEditExit(() => {
            useUiStore.getState().setProjectView({ selectedProjectId: id });
            onNavigate('projects');
        });
    function beginHeadingSelection() {
        const first = selection[0];
        const group = groups.find(item => item.tasks.includes(first));
        if (!canGroup || !group) return;
        const previous = group.tasks[group.tasks.indexOf(first) - 1];
        setComposerPosition({ group: group.id, after: previous?.id });
        setHeadingSelection(selection);
        setPrompt('newHeading');
    }
    function beginNew(group?: ThingsGroup, at = 0, kind: 'heading' | 'repeat' | 'task' = 'task', before = false) {
        if (logged || archivedProject) return;
        const previous = group?.tasks[at - 1];
        const anchor = before || !previous ? group?.tasks[at] : previous;
        const insertion: ThingsInsertion | undefined = list && anchor && !isProjectedRecurringTask(anchor)
            ? { list, id: anchor.id, edge: anchor === previous ? 'after' : 'before' } : undefined;
        runAfterTaskEditExit(() => {
            setComposerPosition(group ? { group: group.id, after: previous?.id, insertion } : undefined);
            if (kind === 'heading') {
                setHeadingSelection(undefined);
                setSplit(group ? { sectionId: group.key || undefined, taskIds: group.tasks.slice(at).map(task => task.id) } : undefined);
                setPrompt('newHeading');
                return;
            }
            const now = new Date();
            const defaults = list && group ? getThingsGroupDefaults(list, group, anchor, now, tag)
                : getThingsCreateDefaults(list ?? 'anytime', now, { tag });
            setComposer(kind === 'repeat' ? { ...defaults, recurrence: 'daily' } : defaults ?? null);
        });
    }
    function beginBelowSelection(kind: 'heading' | 'repeat' | 'task' = 'task') {
        const group = selected && groups.find(item => item.tasks.includes(selected));
        beginNew(group, group && selected ? group.tasks.indexOf(selected) + 1 : 0, kind);
    }
    function handlePlus(event: DragEvent<HTMLElement>) {
        if (!event.dataTransfer.types.includes(plusDragType) || logged || archivedProject) return;
        const target = plusTarget(event, groups, Boolean(project));
        if (!target) {
            setPlusLine(undefined);
            return;
        }
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        if (event.type === 'drop') {
            setPlusLine(undefined);
            beginNew(target.group, target.at, target.heading ? 'heading' : 'task', target.before);
        } else {
            setPlusLine(line => line?.top === target.top && line.heading === target.heading ? line : target);
        }
    }
    async function reorderHeading(source: string, target: string) {
        if (!project || source === target) return;
        const ids = sections
            .filter((section) => !section.deletedAt && section.projectId === project.id)
            .sort((a, b) => a.order - b.order)
            .map((section) => section.id);
        const from = ids.indexOf(source);
        const to = ids.indexOf(target);
        if (from < 0 || to < 0) return;
        const before = ids.slice();
        ids.splice(from, 1);
        ids.splice(to, 0, source);
        const saveOrder = (order: string[]) => saveListChange(
            () => useTaskStore.getState().reorderSections(project.id, order), t('projects.sectionReorderFailed'));
        if (await saveOrder(ids)) registerUndoableAction(() => void saveOrder(before));
    }
    function editSelected() {
        if (selected) useUiStore.getState().setEditingTaskId(selected.id);
    }
    function reorder(group: ThingsGroup, moving: string[], position: DropPosition) {
        if (!moving.length || logged || archivedProject || list === 'upcoming') return;
        const ids = ordered.map(task => task.id);
        const target = group.tasks.map(task => task.id);
        const atStart = position.id === group.id;
        const store = useTaskStore.getState();
        if (list === 'today') {
            if (moving.some(id => !ids.includes(id))) return;
            const crossing = moving.filter(id => !target.includes(id));
            const positionInToday = !atStart ? position : group.kind === 'main' ? 'start' :
                target.length ? { id: target[0], edge: 'before' as const } : 'end';
            const plan = planThingsReorder(ids, moving, positionInToday);
            if (!plan && (!crossing.length || moving.includes(position.id))) return;
            const now = new Date();
            void updateListTasks(crossing, task => group.kind === 'evening'
                ? getThingsWhenPatch({ kind: 'evening' }, task, now, store.settings)
                : getThingsWhenPatch({ kind: 'day', day: today }, { ...task, startTime: undefined }, now, store.settings),
            t('bulk.moveFailed'), plan?.orderedIds ?? ids);
            return;
        }
        if (project) {
            const plan = planThingsReorder(ids, moving, atStart ? 'start' : position,
                { projectId: project.id, sectionId: group.key || null, orderedIds: target });
            if (plan) void saveTaskOrder('project', () => store.reorderProjectTasks(project.id, plan.orderedIds, plan.sectionId, {
                moveIntoSection: plan.movedIds,
            }), t('viewSections.moveFailed'));
            return;
        }
        const status = group.tasks.find(task => task.id === position.id)?.status;
        if (!status) return;
        const peers = group.tasks.filter(task => task.status === status).map(task => task.id);
        const plan = planThingsReorder(peers, moving, position);
        if (plan) void saveTaskOrder('board', () => store.reorderBoardTasks(status, plan.orderedIds,
            moving.length === 1 ? moving[0] : undefined), t('bulk.moveFailed'));
    }
    function changeWhen(value: ThingsWhen) {
        closeMenu();
        void scheduleListTasks(selectedIds, value, t('bulk.moveFailed'));
    }
    function changeDeadline(dueDate?: string) {
        closeMenu();
        void updateListTasks(selectedIds, () => ({ dueDate }), t('bulk.moveFailed'));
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
    function runTaskCommand(command: string) {
        flushSync(closeMenu);
        dispatchThingsCommand(command);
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
            const group = content.groups.find(g => g.tasks.some(task => task.id === highlight));
            if (list === 'anytime' && group && group.tasks.length > ANYTIME_LIMIT)
                setExpanded(prev => prev.has(group.id) ? prev : new Set(prev).add(group.id));
            selectOne(highlight);
            setTag('');
        }
    }, [highlight, visible, future, content, list]);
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
    function listAction(command: string) {
        const button = root.current?.querySelector<HTMLButtonElement>('[data-list-command="' + CSS.escape(command) + '"]');
        button?.click();
    }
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
                act = () => beginBelowSelection();
            else if (e.metaKey && !e.ctrlKey && e.altKey && e.shiftKey && key === 'n' && canGroup)
                act = beginHeadingSelection;
            else if (cmd && e.shiftKey && key === 'e' && laterCount) act = () => listAction('toggleLater');
            else if (cmd && e.shiftKey && key === 'r' && selection.length === 1 && !logged && !noRepeat)
                act = () => dispatchThingsCommand('repeat');
            else if (cmd && e.shiftKey && key === 'c' && selection.length === 1 && !logged)
                act = () => dispatchThingsCommand('checklist');
            else if (cmd && e.shiftKey && key === 'd' && selected && !logged)
                act = () => setPopover('deadline');
            else if (cmd && !e.shiftKey && key === 'd' && selected)
                act = () => void duplicateTaskAndReveal(selected, { t });
            else if (e.metaKey && e.altKey && !e.shiftKey && key === 'k' && selected && !logged)
                act = () => void cancelListTask(selected.id, t);
            else if (cmd && key === 'n' && !e.shiftKey && !logged) act = () => beginBelowSelection();
            else if (cmd && e.shiftKey && key === 'n' && project) act = () => beginBelowSelection('heading');
            else if (cmd && !e.shiftKey && key === 's' && selected && !logged) act = () => setPopover('when');
            else if (cmd && key === 'm' && e.shiftKey && selected && !logged) act = () => setPopover('move');
            else if (cmd && key === 'a' && ordered.length)
                act = () => {
                    setSelected(selectedId ?? ordered[0].id);
                    setExtraIds(new Set(ordered.map((task) => task.id)));
                };
            else if (cmd && key === 'k' && selection.length > 1 && !logged)
                act = () => void completeListSelection(selection, t('bulk.moveFailed'));
            else if (cmd && ['arrowup', 'arrowdown'].includes(key) && selected && !logged)
                act = () => {
                    const group = groups.find((g) => g.tasks.includes(selected));
                    const items = list === 'today' ? ordered : group?.tasks ?? [];
                    const target = items[items.indexOf(selected) + (key === 'arrowup' ? -1 : 1)];
                    const destination = target && groups.find(g => g.tasks.includes(target));
                    if (destination && target) reorder(destination, [selected.id], {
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
                    changeWhen(key === 'e' ? { kind: 'evening' } : key === 't' ? { kind: 'day', day: today }
                        : { kind: key === 'r' ? 'anytime' : 'someday' });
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
                return beginBelowSelection();
            if (command === 'copyLink' && selected && selection.length === 1 && !composer)
                return void copyTaskReference(selected.id, 'link', t);
            if (composer || editingId || isEditableManualSyncShortcutTarget(document.activeElement)
                || document.querySelector('[role="dialog"],[role="menu"],.things-find')) return;
            if (['reactivate', 'listActions', 'headingActions', 'toggleCompleted'].includes(command)) return listAction(command);
            if (archivedProject) return;
            if (command === 'newRepeating' && !logged && !noRepeat) return beginBelowSelection('repeat');
            if (command === 'restore' && logged && selection.length) return void useTaskStore.getState().batchMoveTasks(selectedIds, 'next');
            if (command === 'advanced' && selected && selection.length === 1 && !logged) {
                setAdvancedId(selected.id);
                return editSelected();
            }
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
            if (prompt === 'newHeading' && headingSelection) {
                const result = await createThingsHeading(headingSelection, value);
                if (!result.success || !result.undo) return useUiStore.getState().showToast(label('headingFailed'), 'error');
                const undo = result.undo;
                registerUndoableAction(() => void saveListChange(undo, label('headingFailed')));
                setPrompt(null);
                useUiStore.getState().setProjectView({ selectedProjectId: headingSelection[0].projectId!, scrollToHeading: result.id });
                onNavigate('projects');
                return;
            }
            const success =
                prompt === 'newHeading' && project
                    ? Boolean(await store.addSection(project.id, value, undefined, split))
                    : project
                      ? (
                            await store.updateProject(
                                project.id,
                                prompt === 'notes' ? { supportNotes: value } : { title: value },
                            )
                        ).success
                      : area && (await store.updateArea(area.id, { name: value })).success;
            if (success) setPrompt(null);
            else useUiStore.getState().showToast(t('common.error'), 'error');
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
            if (action === 'move') {
                if (await moveHeading(project.id, id, destination ?? '', label('headingFailed'))) setHeadingMenu(undefined);
                return;
            }
            const saved = await saveListChange(async () => {
                if (action === 'delete') return store.deleteSection(id);
                const result = await store.transferSection(project.id, id, { kind: action });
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
        <ThingsMove onCreate={name => {
            closeMenu();
            void createProjectAndMove(selectedIds, name, t('bulk.moveFailed'));
        }} onMove={(id, sectionId) => {
            closeMenu();
            void moveListTasks(selectedIds, desktopList(id), t('bulk.moveFailed'), sectionId);
        }} />
    );
    const positioned = composerPosition && groups.some(g => g.id === composerPosition.group &&
        (!composerPosition.after || g.tasks.some(task => task.id === composerPosition.after)));
    const renderHeading = () => prompt === 'newHeading' && (
        <div className="things-project-heading things-new-heading">
            <InlineEdit label={label('newHeading')} busy={busy} onSave={value => void onPrompt(value)}
                onCancel={() => setPrompt(null)} />
        </div>
    );
    const renderComposer = () =>
        composer && (
            <ThingsComposer
                initial={composer}
                insertion={composerPosition?.insertion}
                onClose={(id) => {
                    setComposer(null);
                    setComposerPosition(undefined);
                    if (id) {
                        selectOne(id);
                        if (list === 'anytime' && composerPosition)
                            setExpanded(prev => new Set(prev).add(composerPosition.group));
                    }
                }}
            />
        );
    return (
        <div ref={root} className="things-page" data-things-list={view} data-project={project?.id} data-readonly={archivedProject || undefined}
            data-no-repeat={noRepeat || undefined} data-heading-selection={canGroup || undefined} tabIndex={-1}>
            <div className="things-scroll">
                <div className="things-sheet" onDragOver={handlePlus} onDrop={handlePlus}
                    onDragLeave={event => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setPlusLine(undefined);
                    }}>
                    {plusLine && <div className="things-plus-line" style={{ top: plusLine.top }}
                        data-heading={plusLine.heading || undefined} />}
                    <header>
                        <div className="things-title-wrap">
                            <h1 className="things-title">
                                {project ? <ProjectPie size={24} progress={progress[project.id]} />
                                    : <ThingsGlyph size={24} view={area ? 'area' : view} />}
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
                                <button className="things-reactivate" data-list-command="reactivate" disabled={busy} onClick={async () => {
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
                                    className="things-header-menu" data-list-command="listActions"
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
                                    <MoreHorizontal size={16} />
                                </button>
                            )}
                        </div>
                        {popover === 'project' && anchor && (
                            <ThingsActionMenu anchor={anchor} label={title} onClose={closeMenu}>
                                {(project || area) && (
                                    <ThingsListActions target={(project || area)!} onCreated={openProject}
                                        onDeleted={() => onNavigate('inbox')}
                                        onClose={closeMenu}
                                        onRename={() => { closeMenu(); setPrompt('title'); }}>
                                        {project &&
                                            (['notes', 'newHeading'] as const).map((id) => (
                                                <button
                                                    key={id}
                                                    onClick={() => {
                                                        closeMenu();
                                                        if (id === 'newHeading') beginBelowSelection('heading');
                                                        else setPrompt(id);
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
                                    {label('all')}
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
                    {laterCount > 0 && (
                        <button className="things-project-disclosure" data-list-command="toggleLater" aria-expanded={showFuture}
                            onClick={() => runAfterTaskEditExit(() => {
                                if (showFuture) {
                                    if (selectedId && future.has(selectedId)) setSelected(undefined);
                                    setExtraIds(prev => new Set([...prev].filter(id => !future.has(id))));
                                }
                                setShowFuture(!showFuture);
                            })}>
                            <ChevronDown />{label('future')}<small>{laterCount}</small>
                        </button>
                    )}
                    {!positioned && renderComposer()}
                    {childProjects.map((p) => (
                        <button key={p.id} className="things-project-link" onClick={() => openProject(p.id)}>
                            <ProjectPie progress={progress[p.id]} />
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
                                    if (archivedProject || g.kind === 'month') return;
                                    if (project && g.id && e.dataTransfer.types.includes(headingDragType)) {
                                        e.preventDefault();
                                        e.dataTransfer.dropEffect = 'move';
                                        setHeadingDrop(g.id);
                                        return;
                                    }
                                    if (logged || !hasCalendarTaskDragData(e.dataTransfer)) return;
                                    const position = dropPosition(e, g.id);
                                    if (position.id === g.id && !project && view !== 'calendar' && view !== 'agenda') return;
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
                                    if (archivedProject || g.kind === 'month') return;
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
                                        void moveListTasks(moving, `day:${g.key}`, t('calendar.saveFailed'));
                                    } else {
                                        reorder(g, moving, dropPosition(e, g.id));
                                    }
                                }}
                                data-drop-group={dropTarget?.id === g.id || undefined}
                                data-calendar-day={g.kind === 'day' ? g.key : undefined}
                            >
                                {g.name && (
                                    <div className={project ? 'things-project-heading' : undefined}>
                                        <h2>
                                            {g.kind === 'project' && <ProjectPie progress={progress[g.key]} />}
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
                                                    {...headingDrag(g.id)}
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
                                                    data-list-command={selected?.sectionId === g.id ? 'headingActions' : undefined}
                                                    aria-expanded={headingMenu?.id === g.id}
                                                    title={t('taskEdit.moreOptions')}
                                                    onClick={() =>
                                                        setHeadingMenu(
                                                            headingMenu?.id === g.id
                                                                ? undefined
                                                                : { id: g.id, mode: 'actions' },
                                                        )
                                                    }
                                                    {...headingDrag(g.id)}
                                                    aria-label={
                                                        label('reorder') + ' ' +
                                                        g.name
                                                    }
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
                                                        ref={fadeOnRemove}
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
                                                                    {t('projects.archive')}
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
                                                                    {label('move')}…
                                                                </button>
                                                                <button
                                                                    disabled={busy}
                                                                    onClick={() =>
                                                                        void runHeadingAction(g.id, 'convert')
                                                                    }
                                                                >
                                                                    <FolderInput size={15} />
                                                                    {label('convert')}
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
                                                                <ThingsMove sourceProject={project.id} disabled={busy}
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
                                                                    {label('deleteHeading')}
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
                                {g.events.map(event => (
                                    <div key={event.sourceId + ':' + event.id + ':' + event.start} className="things-event">
                                        <time dateTime={event.start}>{event.allDay ? t('calendar.allDay') :
                                            safeParseDate(event.start)?.toLocaleTimeString(language, { hour: 'numeric', minute: '2-digit' })}</time>
                                        <span>{event.title}</span>
                                    </div>
                                ))}
                                {composerPosition?.group === g.id && !composerPosition.after && (renderHeading() || renderComposer())}
                                {g.tasks.map((task, index) => {
                                    const day = g.kind === 'month' && getThingsUpcomingDay(task, today);
                                    const showDay = day && (!index || getThingsUpcomingDay(g.tasks[index - 1], today) !== day);
                                    return <Fragment key={task.id}>
                                        {showDay && <time className="things-month-day" dateTime={day}>
                                            {safeParseDate(day)?.toLocaleDateString(language, { weekday: 'short', day: 'numeric', month: 'short' })}
                                        </time>}
                                        {isProjectedRecurringTask(task) ? (
                                            <div className="things-projection" title={label('projection')}>
                                                <Repeat size={13} aria-label={label('projection')} />
                                                {task.title}
                                            </div>
                                        ) : archivedProject ? (
                                            <div className="things-row" data-task-id={task.id} data-finished>
                                                <ThingsCheckbox checked cancelled={isTaskCancelled(task)} />
                                                <span className="things-row-text"><span>{task.title}</span></span>
                                            </div>
                                        ) : (
                                            <>
                                                <TaskItem
                                                    thingsRow
                                                    thingsToday={list !== 'today' && isTaskInThingsList(task, 'today', context)}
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
                                                    task={lingering.live(task)}
                                                    onThingsUncheck={lingering.undo(task.id)}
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
                                            </>
                                        )}
                                        {composerPosition?.group === g.id && composerPosition.after === task.id &&
                                            (renderHeading() || renderComposer())}
                                    </Fragment>;
                                })}
                                {g.remaining > 0 && (
                                    <button className="things-project-disclosure" onClick={() => setExpanded(prev => new Set(prev).add(g.id))}>
                                        {label('showMore').replace('{{count}}', String(g.remaining))}
                                    </button>
                                )}
                            </section>
                        ))}
                        {!positioned && renderHeading()}
                    </Fragment>
                    {completedCount > 0 && (
                        <section className="things-completed">
                            <button className="things-project-disclosure" data-list-command="toggleCompleted" aria-expanded={showCompleted}
                                onClick={() => setShowCompleted(!showCompleted)}>
                                <ChevronDown />{label('completed')}<small>{completedCount}</small>
                            </button>
                            {showCompleted && completed.map(task => (
                                <div key={task.id} className="things-row" data-finished data-task-id={task.id}>
                                    <ThingsCheckbox checked cancelled={isTaskCancelled(task)} />
                                    <span className="things-row-text"><span>{task.title}</span></span>
                                </div>
                            ))}
                        </section>
                    )}
                    {!laterCount && !completedCount && !groups.length && !childProjects.length && !composer && prompt !== 'newHeading' && (
                        <div className="things-empty" role="status">
                            <ThingsGlyph size={40} view={area ? 'area' : view} />
                            {label('empty')}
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
                            draggable={!logged}
                            onDragStart={event => {
                                event.dataTransfer.effectAllowed = 'copy';
                                event.dataTransfer.setData(plusDragType, 'new');
                            }}
                            onDragEnd={() => setPlusLine(undefined)}
                            onClick={() => beginNew()}
                        >
                            <Plus />
                        </button>
                        {project && (
                            <button
                                aria-label={label('newHeading')}
                                title={label('newHeading') + ' (⇧⌘N)'}
                                onClick={() => beginBelowSelection('heading')}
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
                                    {selection.length === 1 && <>
                                        <button role="menuitem" onClick={() => runTaskCommand('tags')}>
                                            <Tag />{t('taskEdit.tagsLabel')}…
                                        </button>
                                        <button role="menuitem" onClick={() => runTaskCommand('repeat')}>
                                            <Repeat />{t('desktop.repeat')}
                                        </button>
                                        <button role="menuitem" onClick={() => runTaskCommand('convert')}>
                                            <FolderPlus />{t('desktop.convert')}
                                        </button>
                                    </>}
                                    <hr />
                                    <button role="menuitem" onClick={() => runTaskCommand('complete')}>
                                        <Check />{t('desktop.complete')}
                                    </button>
                                    {selection.length === 1 && (
                                        <button role="menuitem" onClick={() => runTaskCommand('cancel')}>
                                            <Ban />{t('desktop.cancel')}
                                        </button>
                                    )}
                                </>
                            )}
                            <hr />
                            {selection.length === 1 && <>
                                <button role="menuitem" onClick={() => runTaskCommand('duplicate')}>
                                    <Copy />{t('taskEdit.duplicateTask')}
                                </button>
                                <button role="menuitem" onClick={() => {
                                    closeMenu();
                                    void copyTaskReference(selected.id, 'link', t);
                                }}>
                                    <Link />{t('markdown.copyLink')}
                                </button>
                            </>}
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
                    onWhen={changeWhen}
                    onSelectDate={changeDeadline}
                    onClear={() => changeDeadline()}
                    onClose={closeMenu}
                />
            )}
        </div>
    );
}
