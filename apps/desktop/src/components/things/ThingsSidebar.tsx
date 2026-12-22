import { ThingsSidebarFrame } from './ThingsSidebarFrame';
import { ThingsListActions } from './ThingsListActions';
import { ThingsActionMenu, type MenuAnchor } from './ThingsActionMenu';
import type { Area } from '@mindwtr/core';
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { createThingsListContext, DEFAULT_PROJECT_COLOR, getThingsCounts, getThingsDay, safeParseDate, thingsProjectProgress, useTaskStore } from '@mindwtr/core';
import { ChevronRight, Plus, SlidersHorizontal, RefreshCw, Settings } from 'lucide-react';
import { useLanguage } from '../../contexts/language-context';
import { useUiStore } from '../../store/ui-store';
import { getDraggedTaskIds, hasCalendarTaskDragData } from '../../lib/calendar-task-drag';
import { useLocalDayKey } from '../../hooks/useLocalDayKey';
import { runAfterTaskEditExit } from '../Task/task-edit-session';
import { InlineEdit } from './InlineEdit';
import { ProjectPie, ThingsGlyph, mainLists, thingsLabel } from './ThingsGlyph';
import { canMoveTo, desktopList, moveListTasks, scheduleListTasks } from './things-lists';
import { ThingsDatePopover } from '../Task/ThingsDatePopover';

type Props = { view: string; onNavigate: (view: string) => void; onOpenSync: () => void };
export function ThingsSidebar({ view, onNavigate, onOpenSync }: Props) {
    const { t } = useLanguage();
    const label = (id: string) => thingsLabel(id);
    const projects = useTaskStore((s) => s._allProjects);
    const areas = useTaskStore((s) => s.areas);
    const tasks = useTaskStore((s) => s._allTasks);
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
    useEffect(() => {
        const newProject = (event: KeyboardEvent) => {
            if (
                event.metaKey &&
                event.altKey &&
                !event.ctrlKey &&
                !event.shiftKey &&
                event.code === 'KeyN' &&
                !document.querySelector('[aria-modal="true"]')
            ) {
                event.preventDefault();
                event.stopImmediatePropagation();
                runAfterTaskEditExit(() => setPrompt('newProject'));
            }
        };
        window.addEventListener('keydown', newProject, true);
        return () => window.removeEventListener('keydown', newProject, true);
    }, []);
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
        const count = id === 'agenda' ? counts.today - deadlines : id === 'inbox' ? counts.inbox : 0;
        const active =
            view === id ||
            (view === 'projects' && id === 'project:' + selectedProject) ||
            (id === 'history' && ['archived', 'done'].includes(view));
        return (
            <button
                key={id}
                ref={id === 'calendar' ? upcoming : undefined}
                type="button"
                className={'things-nav-row' + (nested ? ' nested' : '')}
                data-sidebar-item
                data-view={id}
                aria-current={active ? 'page' : undefined}
                data-drop={drop === id || undefined}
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
                    if (hasCalendarTaskDragData(e.dataTransfer) && (id === 'calendar' || canMoveTo(id))) {
                        e.preventDefault();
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
    return (
        <ThingsSidebarFrame>
            <nav data-sidebar-nav>
                {[[mainLists[0]], mainLists.slice(1, 5), mainLists.slice(5)].map((group) => (
                    <div className="things-nav-group" key={group[0]}>
                        {group.map((id) => item(id, label(id), id))}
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
                    {activeProjects
                        .filter((p) => !orderedAreas.some((a) => a.id === p.areaId))
                        .map((p) => item('project:' + p.id, p.title, 'projects'))}
                    {orderedAreas.map((area) => (
                        <div key={area.id} className="things-area">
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
                    <div className="things-menu" role="menu">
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
                        }} />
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
