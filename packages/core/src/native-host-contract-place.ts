import { fail, isObjectRecord } from './native-host-contract-menu-views';
import type { NativeHostResult } from './native-host-contract';
import { isPosition, somedayPatches, type ListDrops, type ListPlace } from './native-host-contract-drop';
import type { NativeQuickCaptureView } from './native-host-contract-quick-capture';
import { createNativeRequestReceipts, runStoreWrite, settleWrite } from './native-request-receipts';
import { getProjectSectionsForView } from './project-utils';
import { createPlacedCaptureOptions, resolveQuickCaptureDefaultAreaId, type QuickCaptureOptions } from './quick-capture-model';
import { useTaskStore } from './store';
import { createThingsListContext, getThingsCreateDefaults, getThingsProjectId, isTaskCurrent, THINGS_NEW_TASK, type ThingsDestination, type ThingsList } from './things-lists';
import { buildThingsListContent } from './things-lists-model';
import type { ThingsDropPosition } from './things-reorder';
import type { Task } from './types';

export type HeadingPlace = { projectId: string; group: string; anchors: ThingsDropPosition[] };

const LISTS: readonly string[] = ['inbox', 'today', 'upcoming', 'anytime', 'someday'];
const isList = (list: unknown): list is ThingsList => typeof list === 'string'
    && (LISTS.includes(list) || /^(project|area):./.test(list));
const isPlace = (input: unknown): input is ListPlace & { list: ThingsList } => isObjectRecord(input) && isList(input.list)
    && typeof input.revision === 'string' && typeof input.group === 'string'
    && (input.id === null || typeof input.id === 'string') && typeof input.after === 'boolean';
const isHeadingPlace = (input: unknown): input is HeadingPlace => isObjectRecord(input)
    && typeof input.projectId === 'string' && typeof input.group === 'string'
    && Array.isArray(input.anchors) && input.anchors.every(isPosition);

const sectionOf = (group: string) => group.startsWith('section:') ? group.slice('section:'.length) : undefined;

function somedayDefaults(group: string, now: Date): Partial<Task> {
    const axis = group.startsWith('view-section:') ? 'viewSection'
        : group.startsWith('attribute-group:project:') ? 'project' : 'area';
    const defaults = getThingsCreateDefaults('someday', now)!;
    const patch = group === 'main' ? undefined : somedayPatches[axis](group, { ...THINGS_NEW_TASK, ...defaults } as Task, now);
    return { ...defaults, ...patch };
}

function inboxDefaults(group: string): Partial<Task> | undefined {
    if (group === 'main' || group === 'general' || group === 'project:none') return { status: 'inbox' };
    if (group.startsWith('project:')) return { status: 'inbox', projectId: group.slice('project:'.length) };
    return useTaskStore.getState().areas.some(area => area.id === group) ? { status: 'inbox', areaId: group } : undefined;
}

function placeDefaults(list: ThingsList, group: string, now: Date): Partial<Task> | undefined {
    if (list === 'inbox') return inboxDefaults(group);
    if (list === 'someday') return somedayDefaults(group, now);
    const sectionId = sectionOf(group);
    if (!/^(main|evening|(section|day|project|area):.+)$/.test(group)) return;
    return getThingsCreateDefaults(group === 'main' || sectionId ? list : group as ThingsDestination, now, { sectionId });
}

function headingSplit({ projectId, group, anchors }: HeadingPlace) {
    const state = useTaskStore.getState();
    const sectionId = sectionOf(group);
    const project = state._projectsById.get(projectId);
    if (!project || project.deletedAt || project.status === 'archived' || (group !== 'main' && !sectionId)) return;
    if (sectionId && !getProjectSectionsForView(project, state._allSections).some(section => section.id === sectionId)) return;
    const now = new Date();
    const context = createThingsListContext(state._allProjects, now);
    const { groups } = buildThingsListContent({
        list: `project:${projectId}`, now, tasks: state._allTasks, projects: state._allProjects,
        areas: state._allAreas, sections: state._allSections,
    });
    const ids = groups.find(entry => entry.id === group)?.tasks.filter(task => isTaskCurrent(task, context)).map(task => task.id) ?? [];
    const at = anchors.flatMap(anchor => {
        if (typeof anchor === 'string') return [anchor === 'start' ? 0 : ids.length];
        return ids.includes(anchor.id) ? [ids.indexOf(anchor.id) + (anchor.edge === 'after' ? 1 : 0)] : [];
    })[0] ?? ids.length;
    return { sectionId, taskIds: ids.slice(at) };
}

export function createPlaceMethods(deps: {
    drops: ListDrops;
    readiness: () => NativeHostResult<null>;
    save: () => Promise<NativeHostResult<null>>;
    getQuickCaptureView: (input: { text: string; options: QuickCaptureOptions }) => NativeHostResult<NativeQuickCaptureView>;
}) {
    const receipts = createNativeRequestReceipts({ save: deps.save });
    return {
        openPlacedCapture(input: ListPlace): NativeHostResult<NativeQuickCaptureView> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            const defaults = isPlace(input) ? placeDefaults(input.list, input.group, new Date()) : undefined;
            if (!defaults || !isPlace(input)) return fail('INVALID_INPUT', 'A place in a list is required');
            const { list, group } = input;
            const { settings, areas, projects } = useTaskStore.getState();
            const ownsArea = list === 'anytime' || group === 'general' || group.startsWith('attribute-group:');
            const { anchors, areaId } = deps.drops.target(input);
            return deps.getQuickCaptureView({ text: '', options: createPlacedCaptureOptions({
                props: { ...defaults, areaId: defaults.areaId ?? areaId }, projects,
                defaultAreaId: ownsArea ? null : resolveQuickCaptureDefaultAreaId(settings, areas),
                insertion: anchors.length ? { list, group, anchors } : undefined,
            }) });
        },
        getHeadingPlace(input: ListPlace): NativeHostResult<HeadingPlace> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            const projectId = isPlace(input) ? getThingsProjectId(input.list) : undefined;
            if (!projectId) return fail('INVALID_INPUT', 'A place in a project is required');
            const { anchors, folded } = deps.drops.target(input);
            return { ok: true, value: { projectId, group: input.group, anchors: folded ? [] : anchors } };
        },
        async createPlacedHeading(input: { requestId: string; title: string; place: HeadingPlace }): Promise<NativeHostResult<{ sectionId: string }>> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || typeof input.title !== 'string' || !input.title.trim() || !isHeadingPlace(input.place)) {
                return fail('INVALID_INPUT', 'A heading title and place are required');
            }
            return receipts.run<{ sectionId: string }>(input.requestId, JSON.stringify(['headingCreate', input]), async () => {
                const split = headingSplit(input.place);
                if (!split) return fail('ACTION_FAILED', 'The project cannot take a heading');
                let sectionId = '';
                const written = await runStoreWrite(async () => {
                    const section = await useTaskStore.getState().addSection(input.place.projectId, input.title, undefined, split);
                    sectionId = section?.id ?? '';
                    return { success: Boolean(section), error: 'The project cannot take a heading' };
                });
                return settleWrite(written, { sectionId });
            });
        },
    };
}
