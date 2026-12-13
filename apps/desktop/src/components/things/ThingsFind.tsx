import { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Square } from 'lucide-react';
import { useTaskStore } from '@mindwtr/core';
import { useLanguage } from '../../contexts/language-context';
import { useUiStore } from '../../store/ui-store';
import { isImeComposing } from '../../lib/ime';
import { runAfterTaskEditExit } from '../Task/task-edit-session';
import { mainLists, ThingsGlyph, thingsLabel } from './ThingsGlyph';
import { toDateKey } from '../Task/ThingsDatePopover';
import { scheduleDay } from './things-lists';

type Destination = {
    name: string;
    view: string;
    glyph: string;
    project?: string;
    task?: string;
    detail?: string;
};
type Props = { onNavigate: (view: string, id?: string, options?: { highlightTaskId?: string }) => void };
export function ThingsFind({ onNavigate }: Props) {
    const { language } = useLanguage();
    const [query, setQuery] = useState<string | null>(null);
    const [index, setIndex] = useState(0);
    const input = useRef<HTMLInputElement>(null);
    const tasks = useTaskStore((s) => s.tasks);
    const projects = useTaskStore((s) => s.projects);
    const areas = useTaskStore((s) => s.areas);
    const normalized = (query ?? '').trim().toLocaleLowerCase();
    const results = useMemo((): Destination[] => {
        if (query === null) return [];
        const list: Destination[] = [...mainLists, 'projects', 'waiting', 'reference', 'settings'].map(
            (view) => ({ view, name: thingsLabel(view, language), glyph: view }),
        );
        const projectMap = new Map(projects.map((p) => [p.id, p]));
        list.push(
            ...areas
                .filter((a) => !a.deletedAt)
                .map((a) => ({ view: 'area:' + a.id, glyph: 'area', name: a.name })),
            ...projects
                .filter((p) => !p.deletedAt)
                .map((p) => ({ view: 'projects', glyph: 'projects', name: p.title, project: p.id })),
        );
        if (normalized) {
            const today = toDateKey(new Date());
            for (const task of tasks) {
                if (task.deletedAt || task.purgedAt) continue;
                const text = [task.title, task.description, ...task.tags, ...task.contexts]
                    .join(' ')
                    .toLocaleLowerCase();
                if (!text.includes(normalized)) continue;
                const project = task.projectId && projectMap.get(task.projectId);
                let view: string = task.status;
                if (['done', 'archived'].includes(task.status)) view = 'history';
                else if (project) view = 'projects';
                else if (task.status === 'next' && scheduleDay(task.startTime) > today) view = 'calendar';
                list.push({
                    name: task.title,
                    view,
                    glyph: 'task',
                    task: task.id,
                    project: view === 'projects' ? task.projectId : undefined,
                    detail: project ? project.title : thingsLabel(view, language),
                });
            }
        }
        return list.filter((r) => r.task || r.name.toLocaleLowerCase().includes(normalized)).slice(0, 100);
    }, [query, normalized, language, projects, areas, tasks]);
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
    const select = (r?: Destination) => {
        if (!r) return;
        setQuery(null);
        runAfterTaskEditExit(() => {
            if (r.view === 'projects')
                useUiStore.getState().setProjectView({ selectedProjectId: r.project ?? null });
            onNavigate(r.view, r.task ?? r.project, r.task ? { highlightTaskId: r.task } : undefined);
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
    if (query === null) return null;
    return (
        <section
            role="search"
            aria-label={thingsLabel('search', language)}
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
                    placeholder={thingsLabel('search', language)}
                    aria-label={thingsLabel('search', language)}
                    value={query}
                    onChange={(e) => open(e.target.value)}
                />
            </label>
            <div className="things-find-results">
                {results.map((r, i) => (
                    <button
                        key={r.task ?? r.project ?? r.view}
                        id={'things-find-' + i}
                        data-selected={i === index}
                        onMouseMove={() => setIndex(i)}
                        onClick={() => select(r)}
                    >
                        {r.task ? <Square size={13} /> : <ThingsGlyph view={r.glyph} />}
                        <span>{r.name}</span>
                        <small>{r.detail}</small>
                    </button>
                ))}
                {!results.length && <p>{thingsLabel('noResults', language)}</p>}
            </div>
        </section>
    );
}
