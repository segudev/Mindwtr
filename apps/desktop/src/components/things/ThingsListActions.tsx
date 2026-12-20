import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Archive, FolderInput, Pencil, Plus } from 'lucide-react';
import { DEFAULT_PROJECT_COLOR, useTaskStore, type Area, type Project } from '@mindwtr/core';
import { useLanguage } from '../../contexts/language-context';
import { useUiStore } from '../../store/ui-store';
import { thingsLabel } from './ThingsGlyph';

type Props = {
    target: Project | Area;
    onClose: () => void;
    onCreated: (id: string) => void;
    onRename?: () => void;
    children?: ReactNode;
};

export function ThingsListActions({ target, onClose, onCreated, onRename, children }: Props) {
    const { language, t } = useLanguage();
    const label = (id: string) => thingsLabel(id, language);
    const areas = useTaskStore(s => s.areas);
    const project = 'title' in target ? target : null;
    const [mode, setMode] = useState<'actions' | 'rename' | 'create' | 'move' | 'archive'>('actions');
    const [busy, setBusy] = useState(false);
    const panel = useRef<HTMLDivElement>(null);
    useLayoutEffect(() => {
        const input = panel.current?.querySelector('input');
        if (input) input.select();
        else panel.current?.querySelector('button')?.focus({ preventScroll: true });
    }, [mode]);

    const save = async (value?: string) => {
        if (busy) return;
        setBusy(true);
        const store = useTaskStore.getState();
        try {
            if (mode === 'create' && value) {
                const created = await store.addProject(value, DEFAULT_PROJECT_COLOR, { areaId: target.id });
                if (created) {
                    onClose();
                    onCreated(created.id);
                } else useUiStore.getState().showToast(store.error || t('common.error'), 'error');
                return;
            }
            const result = project
                ? await store.updateProject(project.id, mode === 'archive' ? { status: 'archived' }
                    : mode === 'move' ? { areaId: value } : { title: value })
                : await store.updateArea(target.id, { name: value });
            if (result.success) onClose();
            else useUiStore.getState().showToast(result.error || t('common.error'), 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div ref={panel} className="things-list-actions">
            {mode === 'actions' && <>
                <button onClick={onRename ?? (() => setMode('rename'))}><Pencil />{label('rename')}</button>
                {project ? <>
                    <button onClick={() => setMode('move')} disabled={!project.areaId && !areas.some(a => !a.deletedAt)}>
                        <FolderInput />{label('moveArea')}
                    </button>
                    <button onClick={() => setMode('archive')}><Archive />{label('archiveProject')}</button>
                </> : <button onClick={() => setMode('create')}><Plus />{label('newProject')}</button>}
                {children}
            </>}
            {mode === 'move' && project && <>
                {project.areaId && <button disabled={busy} onClick={() => void save()}>{t('projects.noArea')}</button>}
                {areas.filter(a => !a.deletedAt && a.id !== project.areaId).sort((a,b) => a.order - b.order).map(a =>
                    <button key={a.id} disabled={busy} onClick={() => void save(a.id)}>{a.name}</button>)}
            </>}
            {mode === 'archive' && project && <>
                <p>{label('archiveWarning')}</p>
                <button disabled={busy} onClick={onClose}>{t('common.cancel')}</button>
                <button disabled={busy} onClick={() => void save()}>{label('archiveProject')}</button>
            </>}
            {(mode === 'rename' || mode === 'create') && (
                <form onSubmit={event => {
                    event.preventDefault();
                    const value = new FormData(event.currentTarget).get('name')?.toString().trim();
                    if (value) void save(value);
                }}>
                    <input name="name" className="things-inline-edit" required disabled={busy}
                        aria-label={label(mode === 'create' ? 'newProject' : 'title')}
                        defaultValue={mode === 'create' ? '' : 'title' in target ? target.title : target.name} />
                    <button disabled={busy} type="submit">{t('common.save')}</button>
                </form>
            )}
        </div>
    );
}
