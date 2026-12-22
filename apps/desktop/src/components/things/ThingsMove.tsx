import { useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Search } from 'lucide-react';
import { thingsProjectProgress, useTaskStore } from '@mindwtr/core';
import { useLanguage } from '../../contexts/language-context';
import { isImeComposing } from '../../lib/ime';
import { ProjectPie, ThingsGlyph, mainLists, thingsLabel } from './ThingsGlyph';
import { canMoveTo } from './things-lists';

type Props = {
    sourceProject?: string;
    disabled?: boolean;
    onMove: (destination: string) => void;
};

const normalize = (value: string) => value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export function ThingsMove({ sourceProject, disabled, onMove }: Props) {
    const { t } = useLanguage();
    const tasks = useTaskStore(s => s._allTasks);
    const progress = useMemo(() => thingsProjectProgress(tasks), [tasks]);
    const projects = useTaskStore(s => s.projects);
    const areas = useTaskStore(s => s.areas);
    const [query, setQuery] = useState('');
    const [index, setIndex] = useState(0);
    const list = useRef<HTMLDivElement>(null);
    const id = useId();
    const needle = normalize(query.trim());
    const options = [
        ...(sourceProject ? [] : mainLists.filter(canMoveTo))
            .map(key => ({ key, name: thingsLabel(key), glyph: key })),
        ...(sourceProject ? [] : areas.filter(area => !area.deletedAt))
            .map(area => ({ key: 'area:' + area.id, name: area.name, glyph: 'area' })),
        ...projects.filter(p => !p.deletedAt && p.status !== 'archived' && p.id !== sourceProject)
            .map(p => ({ key: sourceProject ? p.id : 'project:' + p.id, name: p.title, glyph: 'projects' })),
    ].filter(option => normalize(option.name).includes(needle));
    const active = Math.min(index, options.length - 1);
    useLayoutEffect(() => {
        list.current?.children[active]?.scrollIntoView({ block: 'nearest' });
    }, [active, query]);

    return (
        <div className="things-destinations">
            <label>
                <Search aria-hidden />
                <input autoFocus placeholder={t('common.search')} aria-label={thingsLabel('move')}
                    aria-controls={id} aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
                    value={query} onChange={event => { setQuery(event.target.value); setIndex(0); }}
                    onKeyDown={event => {
                        if (isImeComposing(event)) { event.stopPropagation(); return; }
                        if (event.key === 'Home' || event.key === 'End') event.stopPropagation();
                        if (!['Enter', 'ArrowDown', 'ArrowUp'].includes(event.key)) return;
                        event.preventDefault();
                        event.stopPropagation();
                        if (disabled || active < 0) return;
                        if (event.key === 'Enter') onMove(options[active].key);
                        else setIndex((active + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
                    }} />
            </label>
            <div id={id} ref={list} role="group" className="things-destination-list">
                {options.map(({ key, name, glyph }, i) => (
                    <button id={id + '-' + i} key={key} disabled={disabled} data-current={i === active || undefined}
                        onClick={() => onMove(key)}>
                        {glyph === 'projects' ? <ProjectPie progress={progress[sourceProject ? key : key.slice(8)]} /> :
                            <ThingsGlyph view={glyph} />}{name}
                    </button>
                ))}
                {!options.length && <p role="status">{thingsLabel('noResults')}</p>}
            </div>
        </div>
    );
}
