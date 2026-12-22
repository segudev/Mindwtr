import { flushSync } from 'react-dom';
import { plusDragType } from './magic-plus';
import { dispatchThingsCommand, listenThingsCommands } from '../../lib/things-desktop';
import { moveSidebarItem, type SidebarEdge } from './things-sidebar-order';
import { ThingsSidebarFrame } from './ThingsSidebarFrame';
import { ThingsListActions } from './ThingsListActions';
import { ThingsActionMenu, type MenuAnchor } from './ThingsActionMenu';
import type { Area } from '@mindwtr/core';
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { createThingsListContext, DEFAULT_PROJECT_COLOR, getThingsCounts, getThingsDay, safeParseDate, thingsProjectProgress, useTaskStore } from '@mindwtr/core';
import { ArrowDown, ArrowUp, ChevronRight, Plus, SlidersHorizontal, RefreshCw, Settings } from 'lucide-react';
import { useLanguage } from '../../contexts/language-context';
import { useUiStore } from '../../store/ui-store';
import { getDraggedTaskIds, hasCalendarTaskDragData } from '../../lib/calendar-task-drag';
import { useLocalDayKey } from '../../hooks/useLocalDayKey';
import { runAfterTaskEditExit } from '../Task/task-edit-session';
import { InlineEdit } from './InlineEdit';
import { ProjectPie, ThingsGlyph, mainLists, thingsLabel } from './ThingsGlyph';
import { canMoveTo, desktopList, headingDragType, moveListTasks, saveListChange, scheduleListTasks } from './things-lists';
import { fadeOnRemove } from './things-motion';
import { ThingsDatePopover } from '../Task/ThingsDatePopover';

type Props = { children?: ReactNode; view: string; onNavigate: (view: string) => void; onOpenSync: () => void };
export function ThingsSidebar({ children, view, onNavigate, onOpenSync }: Props) {
    const { t } = useLanguage();
    const label = (id: string) => thingsLabel(id);
    const projects = useTaskStore((s) => s._allProjects);
    const areas = useTaskStore((s) => s.areas);
    const tasks = useTaskStore((s) => s._allTasks);
    const hidden = useUiStore(s => s.hiddenSidebarViews);
    const selectedProject = useUiStore((s) => s.projectView.selectedProjectId);
    const [context, setContext] = useState<{ id: string; anchor: MenuAnchor } | null>(null);
    const [closed, setClosed] = useState<Set<string>>(new Set());
    const [menu, setMenu] = useState<'new' | 'settings' | null>(null);
    const [prompt, setPrompt] = useState<'newProject' | 'newArea' | null>(null);
    const [busy, setBusy] = useState(false);
    const pending = useRef(false);
    const footer = useRef<HTMLElement>(null);
    const upcoming = useRef<HTMLButtonElement>(null);
    const [scheduleIds, setScheduleIds] = useState<string[]>([]);
    const [drop, setDrop] = useState<string | null>(null);
    const [drag, setDrag] = useState<string>();
    const [edge, setEdge] = useState<SidebarEdge>('inside');
    const endDrag = () => {
        setDrop(null);
        setDrag(undefined);
    };
    useEffect(() => {
        const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') endDrag(); };
        window.addEventListener('keydown', escape);
        window.addEventListener('dragend', endDrag);
        return () => {
            window.removeEventListener('keydown', escape);
            window.removeEventListener('dragend', endDrag);
        };
    }, []);
    useLocalDayKey();
    const today = getThingsDay(new Date());
    const activeProjects = useMemo(
        () =>
            projects.filter((p) => !p.deletedAt && p.status !== 'archived').sort((a, b) => a.order - b.order),
        [projects],
    );
    const target = context?.id.startsWith('project:')
        ? activeProjects.find(p => p.id === context.id.slice(8))
        : areas.find(a => !a.deletedAt && context?.id === 'area:' + a.id);
    const counts = useMemo(() => getThingsCounts(tasks, createThingsListContext(projects, safeParseDate(today)!)),
        [projects, tasks, today]);
    const deadlines = counts.overdue + counts.dueToday;
    const progress = useMemo(() => thingsProjectProgress(tasks), [tasks]);
    useEffect(() => {
        if (!menu) return;
        const outside = (e: PointerEvent) => {
            if (!footer.current?.contains(e.target as Node)) setMenu(null);
        };
        const escape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setMenu(null);
        };
        document.addEventListener('pointerdown', outside);
        window.addEventListener('keydown', escape);
        return () => {
            document.removeEventListener('pointerdown', outside);
            window.removeEventListener('keydown', escape);
        };
    }, [menu]);
    useEffect(() => listenThingsCommands(command => {
        if ((command === 'newProject' || command === 'newArea') && !document.querySelector('[aria-modal="true"]'))
            runAfterTaskEditExit(() => setPrompt(command));
    }), []);
    const open = (id: string) =>
        runAfterTaskEditExit(() => {
            if (id.startsWith('project:')) {
                useUiStore.getState().setProjectView({ selectedProjectId: id.slice(8) });
                onNavigate('projects');
            } else onNavigate(id);
        });
    const create = async (value: string) => {
        const name = value.trim();
        if (!name || pending.current || !prompt) return;
        pending.current = true;
        setBusy(true);
        try {
            const store = useTaskStore.getState();
            const parentArea = view.startsWith('area:')
                ? view.slice(5)
                : view === 'projects'
                  ? projects.find((p) => p.id === selectedProject)?.areaId
                  : undefined;
            const item =
                prompt === 'newArea'
                    ? await store.addArea(name)
                    : await store.addProject(name, DEFAULT_PROJECT_COLOR, { areaId: parentArea });
            if (item) {
                open((prompt === 'newArea' ? 'area:' : 'project:') + item.id);
                setPrompt(null);
            }
        } finally {
            pending.current = false;
            setBusy(false);
        }
    };
    const onDrop = (e: DragEvent, id: string) => {
        if (e.dataTransfer.types.includes(plusDragType)) {
            const list = desktopList(id);
            if (!list || list === 'logbook') return;
            e.preventDefault();
            endDrag();
            flushSync(() => open(id));
            dispatchThingsCommand('newTask');
            return;
        }
        if (drag) {
            e.preventDefault();
            endDrag();
            if (drop === id) void moveSidebarItem(drag, id, edge, t('bulk.moveFailed'));
            return;
        }
        const heading = e.dataTransfer.getData(headingDragType);
        if (heading && selectedProject && id.startsWith('project:')) {
            e.preventDefault();
            endDrag();
            void saveListChange(() => useTaskStore.getState().transferSection(selectedProject, heading,
                { kind: 'move', destination: id.slice(8) }), label('headingFailed'));
            return;
        }
        const ids = getDraggedTaskIds(e.dataTransfer);
        setDrop(null);
        if (id === 'calendar' && ids.length) {
            e.preventDefault();
            runAfterTaskEditExit(() => setScheduleIds(ids));
            return;
        }
        if (!ids.length || !canMoveTo(id)) return;
        e.preventDefault();
        void moveListTasks(ids, desktopList(id), t('bulk.moveFailed'));
    };
    const item = (id: string, name: string, glyph: string, nested = false, area?: Area) => {
        const movable = Boolean(area) || id.startsWith('project:');
        const count = id === 'agenda' ? counts.today - deadlines : id === 'inbox' ? counts.inbox : 0;
        const active =
            view === id ||
            (view === 'projects' && id === 'project:' + selectedProject);
        return (
            <button
                key={id}
                ref={id === 'calendar' ? upcoming : undefined}
                type="button"
                className={'things-nav-row' + (nested ? ' nested' : '')}
                data-sidebar-item
                data-view={id}
                aria-current={active ? 'page' : undefined}
                data-drop={drop === id && edge === 'inside' || undefined}
                data-insert={drop === id && !area ? edge : undefined}
                draggable={movable}
                onDragStart={e => {
                    e.dataTransfer.effectAllowed = 'move';
                    e.dataTransfer.setData('application/x-mindwtr-sidebar', id);
                    setDrag(id);
                }}
                title={name}
                onClick={() => open(id)}
                onContextMenu={area || id.startsWith('project:') ? event => {
                    event.preventDefault();
                    const trigger = event.currentTarget;
                    const rect = trigger.getBoundingClientRect();
                    const anchor = { trigger, x: event.clientX || rect.left, y: event.clientY || rect.bottom };
                    runAfterTaskEditExit(() => setContext({ id, anchor }));
                } : undefined}
                onDragOver={(e) => {
                    if (drag) {
                        if (drag === id || (!movable && id !== 'area:') || (drag.startsWith('area:') && !area)) return;
                        e.preventDefault();
                        const rect = e.currentTarget.getBoundingClientRect();
                        setEdge(drag.startsWith('project:') && id.startsWith('area:') ? 'inside' :
                            e.clientY < rect.top + rect.height / 2 ? 'before' : 'after');
                        setDrop(id);
                        return;
                    }
                    if (e.dataTransfer.types.includes(plusDragType)) {
                        const list = desktopList(id);
                        if (!list || list === 'logbook') return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'copy';
                        setEdge('inside');
                        setDrop(id);
                        return;
                    }
                    const heading = e.dataTransfer.types.includes(headingDragType);
                    if (heading ? id.startsWith('project:') && id !== 'project:' + selectedProject
                        : hasCalendarTaskDragData(e.dataTransfer) && (id === 'calendar' || canMoveTo(id))) {
                        e.preventDefault();
                        setEdge('inside');
                        setDrop(id);
                    }
                }}
                onDragLeave={() => setDrop(null)}
                onDrop={(e) => onDrop(e, id)}
            >
                {id.startsWith('project:') ? <ProjectPie progress={progress[id.slice(8)]} /> : area?.icon ? (
                    <span className="things-area-icon" aria-hidden="true">
                        {area.icon}
                    </span>
                ) : (
                    <ThingsGlyph view={glyph} color={area?.color} />
                )}
                <span>{name}</span>
                {count > 0 && <small>{count}</small>}
                {id === 'agenda' && deadlines > 0 && <small className="things-due-count" title={label('dueCount')}
                    aria-label={label('dueCount') + ' ' + deadlines}>{deadlines}</small>}
            </button>
        );
    };
    const orderedAreas = [...areas].filter((a) => !a.deletedAt).sort((a, b) => a.order - b.order);
    const peers = target && 'title' in target
        ? activeProjects.filter(p => (p.areaId ?? undefined) === (target.areaId ?? undefined)) : orderedAreas;
    const position = peers.findIndex(row => row.id === target?.id);
    return (
        <ThingsSidebarFrame>
            <nav data-sidebar-nav onDragOver={event => {
                const nav = event.currentTarget;
                const rect = nav.getBoundingClientRect();
                if (event.clientY < rect.top + 64) nav.scrollTop -= 18;
                else if (event.clientY > rect.bottom - 32) nav.scrollTop += 18;
            }}>
                {[[mainLists[0]], mainLists.slice(1, 5), mainLists.slice(5)].map((group) => (
                    <div className="things-nav-group" key={group[0]}>
                        {group.map(id => (id === 'someday' || id === 'trash') && hidden.includes(id) ? null : item(id, label(id), id))}
                    </div>
                ))}
                <div className="things-nav-group">
                    {prompt && (
                        <InlineEdit
                            label={label(prompt)}
                            busy={busy}
                            onSave={(value) => void create(value)}
                            onCancel={() => setPrompt(null)}
                        />
                    )}
                    {drag?.startsWith('project:') && item('area:', t('projects.noArea'), 'area')}
                    {activeProjects
                        .filter((p) => !orderedAreas.some((a) => a.id === p.areaId))
                        .map((p) => item('project:' + p.id, p.title, 'projects'))}
                    {orderedAreas.map((area) => (
                        <div key={area.id} className="things-area"
                            data-insert={drop === 'area:' + area.id ? edge : undefined}>
                            <div className="things-area-row">
                                {item('area:' + area.id, area.name, 'area', false, area)}
                                {activeProjects.some((p) => p.areaId === area.id) && (
                                    <button
                                        className="things-disclosure"
                                        aria-label={area.name}
                                        aria-expanded={!closed.has(area.id)}
                                        onClick={() =>
                                            setClosed((prev) => {
                                                const next = new Set(prev);
                                                if (next.has(area.id)) next.delete(area.id);
                                                else next.add(area.id);
                                                return next;
                                            })
                                        }
                                    >
                                        <ChevronRight size={12} />
                                    </button>
                                )}
                            </div>
                            {!closed.has(area.id) &&
                                activeProjects
                                    .filter((p) => p.areaId === area.id)
                                    .map((p) => item('project:' + p.id, p.title, 'projects', true))}
                        </div>
                    ))}
                </div>
                {children}
            </nav>
            <footer ref={footer} className="things-side-footer">
                <button aria-expanded={menu === 'new'} onClick={() => setMenu(menu === 'new' ? null : 'new')}>
                    <Plus size={14} />
                    {label('newList')}
                </button>
                <button
                    aria-label={label('settings')}
                    title={label('settings')}
                    aria-expanded={menu === 'settings'}
                    onClick={() => setMenu(menu === 'settings' ? null : 'settings')}
                >
                    <SlidersHorizontal size={16} />
                </button>
                {menu && (
                    <div ref={fadeOnRemove} className="things-menu" role="menu">
                        {menu === 'new' ? (
                            (['newProject', 'newArea'] as const).map((id) => (
                                <button
                                    key={id}
                                    onClick={() => {
                                        setMenu(null);
                                        setPrompt(id);
                                    }}
                                >
                                    <ThingsGlyph view={id === 'newArea' ? 'area' : 'projects'} />
                                    {label(id)}
                                </button>
                            ))
                        ) : (
                            <>
                                <button
                                    onClick={() => {
                                        setMenu(null);
                                        onNavigate('settings');
                                    }}
                                >
                                    <Settings size={15} />
                                    {label('settings')}…
                                </button>
                                <button
                                    onClick={() => {
                                        setMenu(null);
                                        onOpenSync();
                                    }}
                                >
                                    <RefreshCw size={15} />
                                    {label('sync')}…
                                </button>
                            </>
                        )}
                    </div>
                )}
            </footer>
            {context && target && (
                <ThingsActionMenu anchor={context.anchor} label={'title' in target ? target.title : target.name}
                    onClose={() => setContext(null)}>
                    <ThingsListActions key={context.id} target={target} onClose={() => setContext(null)}
                        onDeleted={() => {
                            if (view === context.id || (view === 'projects' && context.id === 'project:' + selectedProject)) open('inbox');
                        }}
                        onCreated={id => {
                            setClosed(prev => { const next = new Set(prev); next.delete(target.id); return next; });
                            open('project:' + id);
                        }}>
                        {(['before', 'after'] as const).map(direction => {
                            const up = direction === 'before';
                            const peer = peers[position + (up ? -1 : 1)];
                            return <button key={direction} disabled={!peer} onClick={() => {
                                setContext(null);
                                context.anchor.trigger.focus();
                                void moveSidebarItem(context.id, ('title' in target ? 'project:' : 'area:') + peer.id,
                                    direction, t('bulk.moveFailed'));
                            }}>
                                {up ? <ArrowUp /> : <ArrowDown />}{label(up ? 'moveUp' : 'moveDown')}
                            </button>;
                        })}
                    </ThingsListActions>
                </ThingsActionMenu>
            )}
            {scheduleIds.length > 0 && (
                <ThingsDatePopover mode="when" anchorRef={upcoming} value="" t={t}
                    onClose={() => setScheduleIds([])}
                    onWhen={value => {
                        setScheduleIds([]);
                        void scheduleListTasks(scheduleIds, value, t('calendar.saveFailed'));
                    }} />
            )}
        </ThingsSidebarFrame>
    );
}
