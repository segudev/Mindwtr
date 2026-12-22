import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Ban, CalendarDays, Check, Copy, Flag, FolderInput, Link, Pencil, Plus, Repeat, Tag, Trash2 } from 'lucide-react';
import {
    buildEntityOpenUrl, collectProjectTaskLinks, DEFAULT_PROJECT_COLOR, finishThingsProject, isTaskActionable, mergeTagRules,
    normalizeProjectRepeatAfterUnit, PROJECT_REPEAT_MAX_COUNT, PROJECT_REPEAT_UNITS, setTagRule,
    undoProjectDelete, updateSettingsFromLatest, useTaskStore, type Area, type Project, type StoreActionResult,
} from '@mindwtr/core';
import { useLanguage } from '../../contexts/language-context';
import { registerUndoableAction, showUndoToast } from '../../lib/undo-registry';
import { useUiStore } from '../../store/ui-store';
import { ThingsDatePopover } from '../Task/ThingsDatePopover';
import { parseTagInput } from '../views/projects/projects-utils';
import { thingsLabel as label } from './ThingsGlyph';
import { saveListChange } from './things-lists';

type Props = {
    target: Project | Area;
    onClose: () => void;
    onCreated: (id: string) => void;
    onDeleted?: () => void;
    onRename?: () => void;
    children?: ReactNode;
};
type Mode = 'actions' | 'rename' | 'create' | 'move' | 'complete' | 'cancel' | 'delete' | 'when' | 'deadline' | 'tags' | 'repeat';

export function ThingsListActions({ target, onClose, onCreated, onDeleted, onRename, children }: Props) {
    const { t } = useLanguage();
    const areas = useTaskStore(s => s.areas);
    const project = 'title' in target ? target : null;
    const id = target.id;
    const rules = useTaskStore(s => s.settings.tagRules);
    const tags = project?.tagIds ?? mergeTagRules(rules).find(rule => rule.kind === 'area' && rule.key === id)?.tags ?? [];
    const [mode, setMode] = useState<Mode>('actions');
    const [busy, setBusy] = useState(false);
    const panel = useRef<HTMLDivElement>(null);
    const failure = t('common.error');
    const openCount = useTaskStore(s => project && (mode === 'cancel' || mode === 'complete')
        ? s._allTasks.filter(task => task.projectId === id && !task.deletedAt && !task.purgedAt && isTaskActionable(task)).length : 0);
    useLayoutEffect(() => {
        const input = panel.current?.querySelector('input');
        if (input) input.select();
        else panel.current?.querySelector('button')?.focus({ preventScroll: true });
    }, [mode]);

    const save = async (write: () => Promise<StoreActionResult | void>, undo?: () => Promise<StoreActionResult | void>) => {
        if (busy) return false;
        setBusy(true);
        const saved = await saveListChange(write, failure);
        if (saved) {
            if (undo) registerUndoableAction(() => void saveListChange(undo, failure));
            onClose();
        }
        setBusy(false);
        return saved;
    };
    const store = useTaskStore.getState();
    const edit = (patch: Partial<Project>) => {
        if (!project) return;
        const before = Object.fromEntries((Object.keys(patch) as (keyof Project)[]).map(key => [key, project[key]]));
        if ('areaId' in patch) before.order = project.order;
        void save(async () => {
            const result = await store.updateProject(id, patch);
            return !result.success && result.error === 'PROJECT_REPEAT_TASK_RECURRENCE'
                ? { success: false, error: t('projects.repeatTaskConflict') } : result;
        }, () => store.updateProject(id, before));
    };
    const finish = (cancel: boolean) => {
        if (!project) return;
        void save(async () => {
            const result = await finishThingsProject(project, cancel);
            const undo = result.undo;
            if (undo) registerUndoableAction(() => void saveListChange(undo, failure));
            return result;
        });
    };
    const remove = async () => {
        const detachedProjects = project ? [] : store._allProjects.filter(p => p.areaId === id && !p.deletedAt).map(p => p.id);
        const detachedTasks = project ? [] : store._allTasks.filter(task => task.areaId === id && !task.deletedAt).map(task => task.id);
        const undoAreaDelete = async () => {
            const restored = await store.restoreArea(id);
            if (!restored.success) return restored;
            for (const projectId of detachedProjects) {
                const current = useTaskStore.getState()._projectsById.get(projectId);
                if (!current || current.deletedAt || current.areaId) continue;
                const result = await store.updateProject(projectId, { areaId: id });
                if (!result.success) return result;
            }
            const tasks = useTaskStore.getState()._tasksById;
            const changes = detachedTasks.filter(taskId => {
                const task = tasks.get(taskId);
                return task && !task.deletedAt && !task.areaId && !task.projectId;
            }).map(taskId => ({ id: taskId, updates: { areaId: id } }));
            if (changes.length) return store.batchUpdateTasks(changes);
        };
        const links = project ? collectProjectTaskLinks(id) : [];
        if (!await save(() => project ? store.deleteProject(id) : store.deleteArea(id))) return;
        onDeleted?.();
        showUndoToast(project ? t('projects.deleted') : label('deletedArea'), () => {
            void saveListChange(() => project ? undoProjectDelete(id, links) : undoAreaDelete(), failure);
        }, t);
    };
    const create = (name?: string) => void save(async () => {
        const created = name ? await store.addProject(name, DEFAULT_PROJECT_COLOR, { areaId: id }) : await store.duplicateProject(id);
        if (!created) return { success: false, error: useTaskStore.getState().error || failure };
        onCreated(created.id);
    });
    const copyLink = async () => {
        try {
            await navigator.clipboard.writeText(buildEntityOpenUrl(project ? 'project' : 'area', id));
            onClose();
            useUiStore.getState().showToast(label('linkCopied'), 'success');
        } catch {
            useUiStore.getState().showToast(failure, 'error');
        }
    };
    const setAreaTags = async (values: string[]) => {
        await updateSettingsFromLatest(current => setTagRule(current, 'area', id, values));
    };
    const deleting = mode === 'delete';
    const cancel = mode === 'cancel';
    return (
        <div ref={panel} className="things-list-actions">
            {mode === 'actions' && <>
                <button onClick={onRename ?? (() => setMode('rename'))}><Pencil />{label('rename')}</button>
                {children}
                {project ? <>
                    <button onClick={() => setMode('complete')}><Check />{label('completeProject')}</button>
                    <button onClick={() => setMode('cancel')}><Ban />{label('cancelProject')}</button>
                    <button onClick={() => setMode('when')}><CalendarDays />{label('when')}…</button>
                    <button onClick={() => setMode('deadline')}><Flag />{label('deadline')}…</button>
                    <button onClick={() => setMode('move')} disabled={!project.areaId && !areas.some(a => !a.deletedAt)}>
                        <FolderInput />{label('moveArea')}
                    </button>
                    <button onClick={() => setMode('repeat')}><Repeat />{t('taskEdit.repeat')}…</button>
                    <button disabled={busy} onClick={() => create()}><Copy />{t('projects.duplicate')}</button>
                </> : <button onClick={() => setMode('create')}><Plus />{label('newProject')}</button>}
                <button onClick={() => setMode('tags')}><Tag />{t('taskEdit.tagsLabel')}…</button>
                <button onClick={() => void copyLink()}><Link />{t('markdown.copyLink')}</button>
                <button className="things-menu-delete" onClick={() => setMode('delete')}>
                    <Trash2 />{label(project ? 'deleteProject' : 'deleteArea')}
                </button>
            </>}
            {mode === 'move' && project && <>
                {project.areaId && <button disabled={busy} onClick={() => edit({ areaId: undefined })}>{t('projects.noArea')}</button>}
                {areas.filter(a => !a.deletedAt && a.id !== project.areaId).sort((a,b) => a.order - b.order).map(a =>
                    <button key={a.id} disabled={busy} onClick={() => edit({ areaId: a.id })}>{a.name}</button>)}
            </>}
            {(deleting || mode === 'complete' || cancel) && <>
                <p>{deleting ? t(project ? 'projects.deleteConfirm' : 'areas.deleteConfirm')
                    : openCount ? label(cancel ? 'cancelOpen' : 'finishOpen').replace('{{count}}', String(openCount))
                    : t(cancel ? 'projects.cancelConfirmTitle' : 'projects.completeConfirm')}</p>
                <button disabled={busy} onClick={onClose}>{deleting ? t('common.cancel') : label('keepOpen')}</button>
                <button disabled={busy} onClick={() => deleting ? void remove() : finish(cancel)}>
                    {deleting ? t('common.delete') : label(cancel ? 'cancelProject' : 'completeProject')}
                </button>
            </>}
            {(mode === 'when' || mode === 'deadline') && project && (
                <ThingsDatePopover mode={mode} project t={t} anchorRef={panel} onClose={onClose}
                    value={(mode === 'when' ? project.startDate : project.dueDate) ?? ''}
                    onWhen={value => edit({
                        startDate: value.kind === 'day' ? value.day : undefined,
                        status: value.kind === 'someday' ? 'someday' : project.status === 'waiting' ? 'waiting' : 'active',
                    })}
                    onSelectDate={dueDate => edit({ dueDate })} onClear={() => edit({ dueDate: undefined })} />
            )}
            {mode === 'repeat' && project && (
                <form onSubmit={event => {
                    event.preventDefault();
                    const data = new FormData(event.currentTarget);
                    const count = Number(data.get('count'));
                    edit({ repeatAfterCount: count, repeatAfterUnit: normalizeProjectRepeatAfterUnit(data.get('unit')) });
                }}>
                    <p>{t('recurrence.afterCompletion')}</p>
                    <input type="number" required name="count" min={1} max={PROJECT_REPEAT_MAX_COUNT}
                        defaultValue={project.repeatAfterCount ?? 1} aria-label={label('repeatCount')} />
                    <select name="unit" defaultValue={project.repeatAfterUnit ?? 'month'} aria-label={label('repeatUnit')}>
                        {PROJECT_REPEAT_UNITS.map(unit => <option key={unit} value={unit}>{label(unit)}</option>)}
                    </select>
                    <button disabled={busy} type="submit">{t('common.save')}</button>
                    {project.repeatAfterCount && <button type="button" disabled={busy}
                        onClick={() => edit({ repeatAfterCount: undefined, repeatAfterUnit: undefined })}>{label('clear')}</button>}
                </form>
            )}
            {(mode === 'rename' || mode === 'create' || mode === 'tags') && (
                <form onSubmit={event => {
                    event.preventDefault();
                    const value = new FormData(event.currentTarget).get('name')?.toString().trim() ?? '';
                    if (mode === 'tags') {
                        const next = parseTagInput(value);
                        if (project) edit({ tagIds: next });
                        else void save(() => setAreaTags(next), () => setAreaTags(tags));
                    } else if (value && mode === 'create') create(value);
                    else if (value && 'title' in target) edit({ title: value });
                    else if (value && 'name' in target) void save(() => store.updateArea(id, { name: value }),
                        () => store.updateArea(id, { name: target.name }));
                }}>
                    <input name="name" className="things-inline-edit" required={mode !== 'tags'} disabled={busy}
                        aria-label={mode === 'tags' ? t('taskEdit.tagsLabel') : label(mode === 'create' ? 'newProject' : 'title')}
                        defaultValue={mode === 'tags' ? tags.join(', ') : mode === 'create' ? '' : 'title' in target ? target.title : target.name} />
                    <button disabled={busy} type="submit">{t('common.save')}</button>
                </form>
            )}
        </div>
    );
}
