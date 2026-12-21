import { resolveProjectReorderDropPlan, type ProjectReorderDropPlan, type ProjectReorderFlatItem } from './project-task-reorder';

export type ThingsDropPosition = { id: string; edge: 'before' | 'after' } | 'start' | 'end';
export type ThingsDropDestination =
    | { projectId: string; sectionId: string | null; orderedIds: readonly string[] }
    | { projectId: string; items: ProjectReorderFlatItem<{ id: string }>[] };
export type ThingsReorderPlan = ProjectReorderDropPlan & {
    projectId: string | null;
    movedIds: string[];
};

export function planThingsReorder(
    orderedIds: readonly string[],
    selectedIds: readonly string[],
    position: ThingsDropPosition,
    destination?: ThingsDropDestination,
): ThingsReorderPlan | null {
    const selected = new Set(selectedIds);
    if (!selected.size || new Set(orderedIds).size !== orderedIds.length) return null;
    const movedIds = orderedIds.filter(id => selected.has(id));
    if (movedIds.length !== selected.size) return null;
    const drop = destination && 'items' in destination
        ? typeof position === 'string' ? null : resolveProjectReorderDropPlan(destination.items, position.id)
        : destination;
    if (drop === null) return null;
    const target = drop?.orderedIds ?? orderedIds;
    if (destination && new Set(target).size !== target.length) return null;
    const peers = target.filter(id => !selected.has(id));
    let index = 0;
    if (position === 'end') index = peers.length;
    else if (position !== 'start') {
        index = peers.indexOf(position.id);
        if (index < 0) return null;
        if (position.edge === 'after') index++;
    }
    const next = peers.slice(0, index).concat(movedIds, peers.slice(index));
    if (next.length === target.length && next.every((id, i) => id === target[i])) return null;
    return {
        projectId: destination?.projectId ?? null,
        sectionId: drop?.sectionId ?? null,
        orderedIds: next,
        movedIds,
    };
}
