import { useTaskStore } from '@mindwtr/core';
import { registerUndoableAction } from '../../lib/undo-registry';
import { saveListChange } from './things-lists';

export type SidebarEdge = 'before' | 'after' | 'inside';

function siblings(area: boolean, areaId?: string) {
    const store = useTaskStore.getState();
    const rows = area ? store.areas : store._allProjects.filter(p => (p.areaId ?? undefined) === areaId);
    return rows.filter(row => !row.deletedAt).sort((a, b) => a.order - b.order).map(row => row.id);
}

export async function moveSidebarItem(source: string, target: string, edge: SidebarEdge, failure: string) {
    if (source === target) return;
    const store = useTaskStore.getState();
    const area = source.startsWith('area:');
    const id = source.slice(area ? 5 : 8);
    const project = area ? undefined : store._projectsById.get(id);
    if (!area && (!project || project.deletedAt || project.status === 'archived')) return;
    const into = target.startsWith('area:');
    const anchor = target.slice(into ? 5 : 8);
    const areaId = into ? anchor || undefined : store._projectsById.get(anchor)?.areaId ?? undefined;
    if (area && !into || into && anchor && !store.areas.some(a => a.id === anchor && !a.deletedAt)) return;
    const before = siblings(area, areaId);
    const next = before.filter(key => key !== id);
    const index = edge === 'inside' ? next.length : next.indexOf(anchor);
    if (index < 0 || (area && !before.includes(id))) return;
    next.splice(index + Number(edge === 'after'), 0, id);
    if (next.length === before.length && next.every((key, i) => key === before[i])) return;
    const reorder = (ids: string[]) => area ? store.reorderAreas(ids) : store.reorderProjects(ids, areaId);
    const changingArea = project && areaId !== (project.areaId ?? undefined);
    const saved = await saveListChange(async () => {
        if (changingArea) {
            const result = await store.updateProject(id, { areaId });
            if (!result.success) return result;
        }
        await reorder(next);
    }, failure);
    if (!saved) return;
    registerUndoableAction(() => void saveListChange(async () => {
        const current = siblings(area, areaId);
        if (current.length !== next.length || current.some((key, i) => key !== next[i]))
            return { success: false, error: failure };
        if (changingArea) {
            if (project.areaId && !useTaskStore.getState().areas.some(a => a.id === project.areaId && !a.deletedAt))
                return { success: false, error: failure };
            return store.updateProject(id, { areaId: project.areaId, order: project.order });
        }
        await reorder(before);
    }, failure));
}
