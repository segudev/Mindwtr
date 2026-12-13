import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { getSavedTaxonomyTokens, useTaskStore } from '@mindwtr/core';
import { serializeTaskDraftTokens } from '@mindwtr/core/task-draft';
import { isImeComposing } from '../../lib/ime';

const suggestions = ['#Courses', '#Personnel', '#Bureau', '#Important', '#En cours'];

export function ThingsTags({
    value,
    onChange,
    label,
    removeLabel,
    autoFocus,
    newTagLabel,
}: {
    value: string;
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
    const known = useMemo(
        () => [
            ...new Set([
                ...suggestions,
                ...getSavedTaxonomyTokens(settings, 'tag'),
                ...tasks.flatMap((task) => task.tags),
            ]),
        ],
        [tasks, settings],
    );
    const tags = serializeTaskDraftTokens(value, 'tags');
    const display = (token: string) => token.replace(/^#/, '');
    const candidates = known
        .filter(
            (token) =>
                !tags.includes(token) &&
                display(token).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
        )
        .slice(0, 7);
    const fresh = serializeTaskDraftTokens(query, 'tags')[0];
    const options =
        fresh &&
        !tags.some((tag) => tag.toLowerCase() === fresh.toLowerCase()) &&
        !known.some((tag) => tag.toLowerCase() === fresh.toLowerCase())
            ? [...candidates, fresh]
            : candidates;
    const select = (token?: string) => {
        if (token) onChange([...new Set([...tags, token])].join(', '));
        input.current?.focus({ preventScroll: true });
        setQuery('');
        setActive(0);
    };
    return (
        <div className="things-tags">
            {tags.map((token) => (
                <span className="things-tag-chip" key={token}>
                    {display(token)}
                    <button
                        type="button"
                        aria-label={removeLabel + ' ' + display(token)}
                        onClick={() => onChange(tags.filter((tag) => tag !== token).join(', '))}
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
                            if (active < candidates.length) select(candidates[active]);
                        } else if (event.key === 'Backspace' && !query && tags.length)
                            onChange(tags.slice(0, -1).join(', '));
                    }}
                />
            </label>
            {focused && options.length > 0 && (
                <div className="things-tag-options" id={id} role="listbox" aria-label={label}>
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
