import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { formatTaskTokenInput, universalTagChoices, tagResolver, useTaskStore } from '@mindwtr/core';
import { serializeTaskDraftTokens } from '@mindwtr/core/task-draft';
import { isImeComposing } from '../../lib/ime';
import { fadeOnRemove } from './things-motion';

export function ThingsTags({
    value, contexts, projectId, areaId, onContexts,
    onChange,
    label,
    removeLabel,
    autoFocus,
    newTagLabel,
}: {
    value: string; contexts: string; projectId: string; areaId: string; onContexts: (value: string) => void;
    onChange: (value: string) => void;
    label: string;
    removeLabel: string;
    autoFocus: boolean;
    newTagLabel: string;
}) {
    const id = useId();
    const input = useRef<HTMLInputElement>(null);
    useEffect(() => {
        if (autoFocus) input.current?.focus({ preventScroll: true });
    }, [autoFocus]);
    const [query, setQuery] = useState('');
    const [focused, setFocused] = useState(false);
    const [active, setActive] = useState(0);
    const tasks = useTaskStore((state) => state.tasks);
    const settings = useTaskStore((state) => state.settings);
    const projects = useTaskStore(state => state.projects);
    const areas = useTaskStore(state => state.areas);
    const known = useMemo(() => universalTagChoices(tasks, projects, settings), [tasks, projects, settings]);
    const resolve = useMemo(() => tagResolver(projects, areas, settings), [projects, areas, settings]);
    const inherited = resolve({ projectId, areaId, tags: [] });
    const tags = [...serializeTaskDraftTokens(contexts, 'contexts'), ...serializeTaskDraftTokens(value, 'tags')];
    const display = (token: string) => token.replace(/^#/, '');
    const change = (token: string, remove = false) => {
        const context = token.startsWith('@');
        const current = tags.filter(t => t.startsWith('@') === context);
        (context ? onContexts : onChange)(formatTaskTokenInput(remove ? current.filter(t => t !== token) : [...new Set([...current, token])]));
    };
    const candidates = known
        .filter(
            (token) =>
                !tags.some(selected => selected.toLowerCase() === token.toLowerCase()) &&
                token.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
        )
        .slice(0, 7);
    const fresh = serializeTaskDraftTokens(query, query.trim().startsWith('@') ? 'contexts' : 'tags')[0];
    const options =
        fresh &&
        !tags.some((tag) => tag.toLowerCase() === fresh.toLowerCase()) &&
        !known.some((tag) => tag.toLowerCase() === fresh.toLowerCase())
            ? [...candidates, fresh]
            : candidates;
    const select = (token?: string) => {
        if (token) change(token);
        input.current?.focus({ preventScroll: true });
        setQuery('');
        setActive(0);
    };
    return (
        <div className="things-tags">
            {inherited.areaTags.map(tag => <small key={'area'+tag}>{areas.find(a => a.id === (projects.find(p => p.id === projectId)?.areaId || areaId))?.name} › {tag}</small>)}
            {inherited.projectTags.map(tag => <small key={'project'+tag}>{projects.find(p => p.id === projectId)?.title} › {tag}</small>)}
            {tags.map((token) => (
                <span className="things-tag-chip" key={token}>
                    {display(token)}
                    <button
                        type="button"
                        aria-label={removeLabel + ' ' + display(token)}
                        onClick={() => change(token, true)}
                    >
                        <X size={12} />
                    </button>
                </span>
            ))}
            <label className="things-tag-input">
                <input
                    aria-label={label}
                    role="combobox"
                    aria-autocomplete="list"
                    aria-expanded={focused && options.length > 0}
                    aria-controls={focused && options.length ? id : undefined}
                    aria-activedescendant={focused && options[active] ? id + '-' + active : undefined}
                    ref={input}
                    value={query}
                    onFocus={() => setFocused(true)}
                    onBlur={() => {
                        setFocused(false);
                        setQuery('');
                    }}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setFocused(true);
                        setActive(0);
                    }}
                    onKeyDown={(event) => {
                        if (isImeComposing(event)) return;
                        if (event.key === 'Escape' && focused && options.length) {
                            event.preventDefault();
                            event.stopPropagation();
                            setFocused(false);
                        } else if (['ArrowDown', 'ArrowUp'].includes(event.key) && options.length) {
                            event.preventDefault();
                            setFocused(true);
                            setActive(
                                (index) =>
                                    (index + (event.key === 'ArrowDown' ? 1 : options.length - 1)) %
                                    options.length,
                            );
                        } else if (
                            !event.metaKey &&
                            !event.ctrlKey &&
                            (event.key === 'Enter' || event.key === ',')
                        ) {
                            event.preventDefault();
                            event.stopPropagation();
                            if (query.trim() || active > 0) select(options[active]);
                        } else if (event.key === 'Backspace' && !query && tags.length)
                            change(tags[tags.length - 1], true);
                    }}
                />
            </label>
            {focused && options.length > 0 && (
                <div ref={fadeOnRemove} className="things-tag-options" id={id} role="listbox" aria-label={label}>
                    {options.map((token, index) => (
                        <button
                            key={token}
                            type="button"
                            role="option"
                            aria-selected={index === active}
                            id={id + '-' + index}
                            tabIndex={-1}
                            onPointerDown={(event) => event.preventDefault()}
                            onClick={() => select(token)}
                        >
                            {index >= candidates.length
                                ? newTagLabel + ' “' + display(token) + '”'
                                : display(token)}
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}
