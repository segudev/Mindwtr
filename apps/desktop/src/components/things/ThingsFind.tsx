import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Square } from 'lucide-react';
import { createThingsListContext, isTaskFinished, isTaskInThingsList, thingsProjectProgress, thingsQuickFind, useTaskStore, type ThingsFindEntry } from '@mindwtr/core';
import { GlobalSearch } from '../GlobalSearch';
import { useUiStore } from '../../store/ui-store';
import { isImeComposing } from '../../lib/ime';
import { runAfterTaskEditExit } from '../Task/task-edit-session';
import { ProjectPie, ThingsGlyph, thingsLabel } from './ThingsGlyph';
import { desktopView } from './things-lists';

type Props = { onNavigate: (view: string, id?: string, options?: { highlightTaskId?: string }) => void };
export function ThingsFind({ onNavigate }: Props) {
    const [query, setQuery] = useState<string | null>(null);
    const [index, setIndex] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    const tasks = useTaskStore((s) => s._allTasks);
    const projects = useTaskStore((s) => s._allProjects);
    const areas = useTaskStore((s) => s.areas);
    const settings = useTaskStore(s => s.settings);
    const searching = Boolean(query);
    const progress = useMemo(() => searching ? thingsProjectProgress(tasks) : {}, [searching, tasks]);
    const results = useMemo(() => query === null ? [] : thingsQuickFind({
        query, tasks, areas, projects, settings,
    }, new Date()), [query, tasks, projects, areas, settings]);
    const open = (value: string) => {
        setIndex(0);
        setQuery(value);
    };
    useEffect(() => {
        const invoke = (e: Event) => open((e as CustomEvent<{ query?: string }>).detail?.query ?? '');
        const key = (e: KeyboardEvent) => {
            if (
                query !== null ||
                e.defaultPrevented ||
                isImeComposing(e) ||
                document.querySelector('[aria-modal="true"],[role="menu"],[data-things-date-popover]')
            )
                return;
            const typing =
                e.target instanceof Element &&
                e.target.closest('input,textarea,select,[contenteditable="true"],[data-task-things-card]');
            const shortcut = e.metaKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f';
            const typeTravel =
                !typing && !e.metaKey && !e.ctrlKey && !e.altKey && e.key.length === 1 && e.key.trim() !== '';
            if (!shortcut && !typeTravel) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            runAfterTaskEditExit(() => open(shortcut ? '' : e.key));
        };
        window.addEventListener('mindwtr:open-search', invoke);
        window.addEventListener('keydown', key, true);
        return () => {
            window.removeEventListener('mindwtr:open-search', invoke);
            window.removeEventListener('keydown', key, true);
        };
    }, [query]);
    const select = (r?: ThingsFindEntry) => {
        if (!r) return;
        setQuery(null);
        runAfterTaskEditExit(() => {
            if (r.kind === 'search' || r.kind === 'tag') {
                window.dispatchEvent(new CustomEvent('mindwtr:full-search', { detail: { query: r.id } }));
                return;
            }
            if (r.kind === 'area') return onNavigate('area:' + r.id);
            if (r.kind === 'task') {
                const task = tasks.find(item => item.id === r.id);
                if (!task) return;
                const context = createThingsListContext(projects, new Date());
                const project = task.projectId && context.projectById.get(task.projectId);
                if (project && !isTaskFinished(task)) {
                    useUiStore.getState().setProjectView({ selectedProjectId: project.id });
                    return onNavigate('projects', task.id, { highlightTaskId: task.id });
                }
                const destination = (['logbook', 'inbox', 'waiting', 'reference', 'someday', 'today', 'upcoming', 'anytime'] as const)
                    .find(list => isTaskInThingsList(task, list, context));
                if (destination) onNavigate(desktopView(destination), task.id, { highlightTaskId: task.id });
                return;
            }
            if (r.kind === 'project' || r.id === 'projects') {
                useUiStore.getState().setProjectView({ selectedProjectId: r.kind === 'project' ? r.id : null });
                return onNavigate('projects', r.id);
            }
            onNavigate(desktopView(r.id));
        });
    };
    useEffect(() => {
        document.getElementById('things-find-' + index)?.scrollIntoView?.({ block: 'nearest' });
    }, [index]);
    useEffect(() => {
        if (query === null) return;
        const outside = (event: PointerEvent) => {
            if (event.target instanceof Element && !event.target.closest('.things-find')) setQuery(null);
        };
        document.addEventListener('pointerdown', outside);
        return () => document.removeEventListener('pointerdown', outside);
    }, [query]);
    return <>
        <GlobalSearch fromQuickFind onNavigate={onNavigate} />
        {query !== null && <section
            role="search"
            aria-label={thingsLabel('search')}
            className="things-find things-find-inline"
            onKeyDown={(e) => {
                if (isImeComposing(e)) return;
                if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setQuery(null);
                }
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                    e.preventDefault();
                    setIndex((i) =>
                        Math.max(0, Math.min(results.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))),
                    );
                }
                if (e.key === 'Enter' && e.target === input.current) {
                    e.preventDefault();
                    select(results[index]);
                }
            }}
        >
            <label>
                <Search size={18} />
                <input
                    autoFocus
                    ref={input}
                    placeholder={thingsLabel('search')}
                    aria-label={thingsLabel('search')}
                    value={query}
                    onChange={(e) => open(e.target.value)}
                />
            </label>
            <div className="things-find-results">
                {results.map((r, i) => (
                    <button
                        key={r.kind + ':' + r.id}
                        id={'things-find-' + i}
                        data-selected={i === index}
                        onMouseMove={() => setIndex(i)}
                        onClick={() => select(r)}
                    >
                        {r.kind === 'task' ? <Square size={13} /> : r.kind === 'search' ? <Search size={14} /> :
                            r.kind === 'project' ? <ProjectPie progress={progress[r.id]} /> :
                            <ThingsGlyph view={r.kind === 'list' ? desktopView(r.id) : r.kind} />}
                        <span>{r.title}</span>
                        <small>{r.subtitle}</small>
                    </button>
                ))}
                {!results.length && <p>{thingsLabel('noResults')}</p>}
            </div>
        </section>}
    </>;
}
