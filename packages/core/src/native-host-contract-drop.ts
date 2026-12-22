import { getSomedayGroupSectionId } from './menu-views-model';
import { sortAreasForDisplay, type NativeHostResult } from './native-host-contract';
import { fail, isObjectRecord } from './native-host-contract-menu-views';
import type { NativeThingsHome } from './native-host-contract-things-home';
import { createNativeRequestReceipts, runStoreWrite, settleWrite } from './native-request-receipts';
import type { ProjectPageItem } from './project-page-model';
import { groupProjectTasksBySection, sortProjectTasksByOrder } from './project-task-list-model';
import { getProjectSectionsForView } from './project-utils';
import { isProjectedRecurringTask } from './recurrence';
import { ORDER_STEP, finiteOrder } from './sparse-order';
import { useTaskStore } from './store';
import { sameRevision } from './store-helpers';
import { projectAreaSelection } from './store-projects/project-actions';
import { getTaskReminderPolicy } from './task-reminder-policy';
import { isTaskFinished } from './task-status';
import { compareProjectsByOrder } from './task-utils';
import { getThingsAreaId, getThingsDay, getThingsMovePatch, getThingsUpcomingDay, type ThingsList } from './things-lists';
import type { ThingsInsertionEdge } from './things-insertion';
import type { ThingsGroup } from './things-lists-model';
import { planThingsReorder, type ThingsDropPosition, type ThingsReorderPlan } from './things-reorder';
import { getThingsWhenPatch } from './things-when';
import type { Area, Project, Section, Task } from './types';
import { buildTaskViewSectionUpdates } from './view-sections';

export type DragOptions = { manual: boolean; cross: boolean; create: string[] };
export type ListPlace = { list: string; revision: string; group: string; id: string | null; after: boolean };
type Group = { shown: string[]; all: string[] };
type TaskOrder = 'focusOrder' | 'boardOrder' | 'order';
type Patch = (group: string, task: Task, now: Date) => Partial<Task> | undefined;
type Scope = Pick<DragOptions, 'manual' | 'cross'> & { groups: Map<string, Group> } & (
    | { kind: 'task'; order: TaskOrder; patch?: Patch }
    | { kind: 'project' }
    | { kind: 'area' }
    | { kind: 'heading'; projectId: string }
);
type Drop = {
    requestId: string; list: string; revision: string; group: string;
    ids: string[]; except?: string[]; position: ThingsDropPosition;
};
type Write = Parameters<typeof runStoreWrite>[0];
type Row = Task | Project | Section | Area;
type Change = { ids: Iterable<string>; apply: Write; restore: Write };
type StatusItem = { type: 'task'; task: Task; groupId: string | null } | { type: 'heading' | 'section' | 'project'; id: string };
type Position = Pick<Project, 'areaId' | 'order' | 'areaTitle' | 'color'>;
type Reply = { undo?: string };

function blockOrders(plan: ThingsReorderPlan, read: (id: string) => number | undefined): number[] | null {
    const { orderedIds, movedIds } = plan;
    const at = orderedIds.indexOf(movedIds[0]);
    const previousId = orderedIds[at - 1];
    const nextId = orderedIds[at + movedIds.length];
    const previous = previousId ? finiteOrder(read(previousId)) : undefined;
    const next = nextId ? finiteOrder(read(nextId)) : undefined;
    if (!previousId) return movedIds.map((_, i) => next === undefined ? i * ORDER_STEP : Math.floor(next) - (movedIds.length - i) * ORDER_STEP);
    if (previous === undefined) return null;
    const step = next === undefined ? ORDER_STEP : Math.floor((next - previous) / (movedIds.length + 1));
    return step < 1 ? null : movedIds.map((_, i) => Math.floor(previous) + (i + 1) * step);
}

function orders(plan: ThingsReorderPlan, read: (id: string) => number | undefined): Map<string, number> {
    const block = blockOrders(plan, read);
    const placed = block
        ? plan.movedIds.map((id, i) => [id, block[i]] as const)
        : plan.orderedIds.map((id, i) => [id, i * ORDER_STEP] as const);
    return new Map(placed.filter(([id, order]) => read(id) !== order));
}

function projectChange(plan: ThingsReorderPlan, group: string): Change {
    const state = useTaskStore.getState();
    const before = new Map<string, Position>();
    const after = new Map<string, Position>();
    const areaId = group === 'main' ? undefined : group.slice('area:'.length);
    const order = orders(plan, id => state._projectsById.get(id)?.order);
    for (const id of new Set([...order.keys(), ...plan.movedIds])) {
        const project = state._projectsById.get(id)!;
        const old = { order: project.order, areaId: project.areaId, areaTitle: project.areaTitle, color: project.color };
        before.set(id, old);
        const area = !plan.movedIds.includes(id) || project.areaId === areaId ? {}
            : projectAreaSelection(project, { areaId }, state.projects, state.areas).fields;
        after.set(id, { ...old, ...area, order: order.get(id) ?? old.order });
    }
    return { ids: after.keys(), apply: () => state.placeProjects(after), restore: () => state.placeProjects(before) };
}

const thingsPatch = (list: ThingsList): Patch | undefined => {
    if (list === 'today') return (group, task, now) => {
        const { settings } = useTaskStore.getState();
        return group === 'evening'
            ? getThingsWhenPatch({ kind: 'evening' }, task, now, settings)
            : getThingsWhenPatch({ kind: 'day', day: getThingsDay(now) }, { ...task, startTime: undefined }, now, settings);
    };
    if (list === 'upcoming') return (group, task, now) => {
        const day = group.slice('day:'.length);
        const patch = getThingsWhenPatch({ kind: 'day', day }, task, now, useTaskStore.getState().settings);
        return patch && getThingsUpcomingDay({ ...task, ...patch }, getThingsDay(now)) === day ? patch : undefined;
    };
    return getThingsAreaId(list) === undefined ? movePatch : undefined;
};

const movePatch: Patch = (group, task, now) => group === 'main'
    ? { areaId: undefined, projectId: undefined, sectionId: undefined }
    : getThingsMovePatch(group as ThingsList, task, now);

const somedayAttribute = (group: string) => group.slice('attribute-group:'.length);

export const somedayPatches: Record<'viewSection' | 'project' | 'area', Patch> = {
    viewSection: (group, task) => {
        const section = getSomedayGroupSectionId(group);
        return section === null ? undefined : buildTaskViewSectionUpdates([task], 'someday', section)[0]?.updates;
    },
    project: (group, task, now) => {
        const id = somedayAttribute(group);
        return movePatch(id === 'project:none' ? 'main' : id, task, now);
    },
    area: (group, task, now) => {
        const id = somedayAttribute(group);
        return movePatch(id === 'general' ? 'main' : `area:${id}`, task, now);
    },
};

const headingPatch: Patch = group => ({ sectionId: group === 'main' ? undefined : group.slice('section:'.length) });

function taskChange(plan: ThingsReorderPlan, scope: Extract<Scope, { kind: 'task' }>, group: string, peers: Set<string>): Change | undefined {
    const state = useTaskStore.getState();
    const changes = new Map<string, Partial<Task>>();
    const now = new Date();
    for (const id of plan.movedIds) {
        if (peers.has(id)) continue;
        const patch = scope.patch?.(group, state._tasksById.get(id)!, now);
        if (!patch) return;
        changes.set(id, patch);
    }
    if (scope.manual) {
        const { order: field } = scope;
        const placed = orders(plan, id => {
            const task = state._tasksById.get(id)!;
            return task[field] ?? (field === 'order' ? task.orderNum : undefined);
        });
        for (const [id, value] of placed) {
            changes.set(id, { ...changes.get(id), [field]: value, ...(field === 'order' ? { orderNum: value } : {}) });
        }
    }
    if (!changes.size) return;
    const updates = Array.from(changes, ([id, updates]) => ({ id, updates }));
    const restore = updates.map(({ id, updates }) => {
        const task = state._tasksById.get(id)!;
        const fields = new Set([...Object.keys(updates), 'focusOrder', 'boardOrder', 'isFocusedToday', 'relativeStartOffset', 'order', 'orderNum', 'pushCount']);
        return { id, updates: Object.fromEntries([...fields].map(key => [key, key === 'reminderPolicy' ? getTaskReminderPolicy(task) : task[key as keyof Task]])) };
    });
    return { ids: changes.keys(), apply: () => state.batchUpdateTasks(updates), restore: () => state.batchUpdateTasks(restore) };
}

function changeFor(scope: Scope, drop: Drop): Change | undefined {
    const target = scope.groups.get(drop.group);
    if (!target) return;
    const groups = [...scope.groups.values()];
    const except = new Set(drop.except);
    const shown = groups.flatMap(group => group.shown);
    const moving = new Set(drop.except ? shown.filter(id => !except.has(id)) : drop.ids);
    const movable = new Set(shown);
    if ([...moving].some(id => !movable.has(id))) return;
    if (typeof drop.position === 'object' && !target.shown.includes(drop.position.id)) return;
    const peers = target.shown.filter(id => !moving.has(id));
    const edge = drop.position === 'start' ? peers[0] : drop.position === 'end' ? peers[peers.length - 1] : undefined;
    const position = edge ? { id: edge, edge: drop.position === 'start' ? 'before' as const : 'after' as const } : drop.position;
    const plan = planThingsReorder(groups.flatMap(group => group.all), [...moving], position,
        { projectId: '', sectionId: null, orderedIds: target.all });
    if (!plan || (!scope.cross && plan.movedIds.some(id => !target.all.includes(id)))) return;
    const state = useTaskStore.getState();
    const { orderedIds } = plan;
    if (scope.kind === 'task') return taskChange(plan, scope, drop.group, new Set(target.all));
    if (scope.kind === 'project') return projectChange(plan, drop.group);
    return scope.kind === 'area'
        ? { ids: orderedIds, apply: () => state.reorderAreas(orderedIds), restore: () => state.reorderAreas(target.all) }
        : { ids: orderedIds, apply: () => state.reorderSections(scope.projectId, orderedIds),
            restore: () => state.reorderSections(scope.projectId, target.all) };
}

function readRows(kind: Scope['kind'], ids: Iterable<string>): Row[] {
    const state = useTaskStore.getState();
    const rows: Record<Scope['kind'], readonly Row[]> = {
        task: state._allTasks, project: state._allProjects, heading: state._allSections, area: state._allAreas,
    };
    const wanted = new Set(ids);
    return rows[kind].filter(row => wanted.has(row.id));
}

function liveParents(rows: Row[]): Set<string> {
    const state = useTaskStore.getState();
    const ids = new Set(rows.flatMap(row => [
        'projectId' in row ? row.projectId : undefined, 'sectionId' in row ? row.sectionId : undefined, 'areaId' in row ? row.areaId : undefined,
    ]));
    return new Set([...state._allProjects.filter(project => project.status !== 'archived'), ...state._allSections, ...state._allAreas]
        .filter(row => ids.has(row.id) && !row.deletedAt).map(row => row.id));
}

const strings = (input: unknown): input is string[] => Array.isArray(input) && input.every(id => typeof id === 'string');
const isPosition = (input: unknown): input is ThingsDropPosition => input === 'start' || input === 'end'
    || (isObjectRecord(input) && typeof input.id === 'string' && (input.edge === 'before' || input.edge === 'after'));

function collect(entries: readonly (readonly [group: string, id?: string])[]): Map<string, string[]> {
    const groups = new Map<string, string[]>();
    for (const [group, id] of entries) {
        const ids = groups.get(group) ?? [];
        groups.set(group, ids);
        if (id !== undefined) ids.push(id);
    }
    return groups;
}

const pair = (shown: Map<string, string[]>, all = shown): Map<string, Group> => (
    new Map([...shown].map(([group, ids]) => [group, { shown: ids, all: all.get(group) ?? ids }]))
);

export type ListDrops = ReturnType<typeof createListDrops>;

export function createListDrops(deps: {
    readiness: () => NativeHostResult<null>;
    save: () => Promise<NativeHostResult<null>>;
    revision: () => string;
}) {
    const receipts = createNativeRequestReceipts({ save: deps.save });
    const scopes = new Map<string, { data: string; scope: Scope }>();
    let undo: { id: string; kind: Scope['kind']; rows: Row[]; parents: Set<string>; before: Row[]; restore: Write } | undefined;
    const scopeKey = (list: string, revision: string) => `${list}\n${revision}`;

    function remember(list: string, revision: string, scope: Scope, creates = false): DragOptions {
        const data = deps.revision();
        for (const [key, entry] of scopes) if (entry.data !== data) scopes.delete(key);
        scopes.set(scopeKey(list, revision), { data, scope });
        return { manual: scope.manual, cross: scope.cross, 
            create: creates ? [...new Set(['main', ...scope.groups.keys()])].filter(group => group !== 'later') : [] };
    }

    const orderedProjectIds = () => {
        const { projects, areas } = useTaskStore.getState();
        const live = new Set(areas.map(area => area.id));
        return collect([...projects].sort(compareProjectsByOrder).map(({ id, areaId }) => (
            [areaId && live.has(areaId) ? `area:${areaId}` : 'main', id]
        )));
    };

    return {
        status(list: 'inbox' | 'someday', revision: string, axis: string, sort: string, items: StatusItem[], readOnly?: (task: Task) => boolean) {
            const groups = pair(collect(items.flatMap((item): [string, string?][] => {
                if (item.type === 'project') return [];
                if (item.type !== 'task') return [[item.id]];
                return readOnly?.(item.task) ? [] : [[item.groupId ?? 'main', item.task.id]];
            })));
            const patch = list === 'someday' ? somedayPatches[axis as keyof typeof somedayPatches] : undefined;
            const manual = sort === 'default' && axis !== 'tag' && axis !== 'context';
            const cross = patch !== undefined && groups.size > 1;
            return remember(list, revision, { kind: 'task', order: 'boardOrder', groups, patch, manual, cross },
                (manual && axis === 'none') || (patch !== undefined && (manual || cross)));
        },
        things(list: ThingsList, revision: string, visible: ThingsGroup[], full: ThingsGroup[], today: string) {
            const ids = (groups: ThingsGroup[]) => collect([
                ...(list === 'today' ? [['main'], ['evening']] as const : []),
                ...groups.flatMap((group): [string, string?][] => [
                    ...(group.kind === 'month' ? [] : [[group.id]] as [string][]),
                    ...group.tasks.filter(task => !isProjectedRecurringTask(task)).map((task): [string, string] => (
                        [group.kind === 'month' ? `day:${getThingsUpcomingDay(task, today)}` : group.id, task.id]
                    )),
                ]),
            ]);
            const patch = thingsPatch(list);
            return remember(list, revision, { kind: 'task', order: list === 'today' ? 'focusOrder' : 'boardOrder', patch,
                groups: pair(ids(visible), ids(full)), manual: list !== 'upcoming', cross: patch !== undefined }, true);
        },
        home(revision: string, home: NativeThingsHome) {
            const unpinned = (projects: NativeThingsHome['projects']) => projects.filter(project => !project.pinned).map(project => project.id);
            const projects = new Map([['main', unpinned(home.projects)], ...home.areas.map((area): [string, string[]] => [`area:${area.id}`, unpinned(area.projects)])]);
            const areas = sortAreasForDisplay(useTaskStore.getState().areas).map(area => area.id);
            remember('projects', revision, { kind: 'project', groups: pair(projects, orderedProjectIds()), manual: true, cross: true });
            remember('areas', revision, { kind: 'area', groups: new Map([['main', { shown: home.areas.map(area => area.id), all: areas }]]), manual: true, cross: false });
        },
        area(areaId: string, revision: string, projects: Project[], laterProjects: Project[]) {
            const group = `area:${areaId}`;
            const all = orderedProjectIds();
            for (const [list, rows] of [['projects', projects], ['laterProjects', laterProjects]] as const) {
                remember(`${list}:${areaId}`, revision, { kind: 'project', manual: true, cross: false,
                    groups: pair(new Map([[group, rows.map(project => project.id)]]), all) });
            }
        },
        project(projectId: string, revision: string, items: ProjectPageItem[], manual: boolean) {
            const state = useTaskStore.getState();
            const sections = getProjectSectionsForView(state._projectsById.get(projectId), state.sections);
            const unfinished = state._allTasks.filter(task => task.projectId === projectId && !task.deletedAt && !isTaskFinished(task));
            const all = new Map([...groupProjectTasksBySection(sortProjectTasksByOrder(unfinished), sections)]
                .map(([id, tasks]) => [id === null ? 'main' : `section:${id}`, tasks.map(task => task.id)]));
            const current: [string, string?][] = [['main']];
            const later: [string, string?][] = [];
            const headings: string[] = [];
            let into: [string, string?][] | null = current;
            for (const item of items) {
                if (item.type === 'task') into?.push([item.sectionId === null ? 'main' : `section:${item.sectionId}`, item.task.id]);
                else if (item.kind === 'section') {
                    headings.push(item.id);
                    current.push([`section:${item.id}`]);
                } else if (item.kind === 'later') into = later;
                else if (item.kind === 'later-section') later.push([`section:${item.id}`]);
                else into = null;
            }
            const tasks = { kind: 'task', order: 'order', patch: headingPatch, manual, cross: sections.length > 0 } as const;
            remember(`later:${projectId}`, revision, { ...tasks, groups: pair(collect(later), all) });
            remember(`headings:${projectId}`, revision, { kind: 'heading', projectId, manual: true, cross: false,
                groups: new Map([['main', { shown: headings, all: sections.map(section => section.id) }]]) });
            return remember(`project:${projectId}`, revision, { ...tasks, groups: pair(collect(current), all) }, manual || tasks.cross);
        },
        neighbors({ list, revision, group, id, after }: ListPlace): ThingsInsertionEdge[] {
            const given: ThingsInsertionEdge[] = id === null ? [] : [{ id, edge: after ? 'after' : 'before' }];
            const scope = scopes.get(scopeKey(list, revision))?.scope;
            if (!scope) return given;
            if (!scope.manual) return [];
            const shown = scope.groups.get(group)?.shown ?? [];
            const at = id === null ? 0 : shown.indexOf(id);
            if (at < 0) return given;
            const other: ThingsInsertionEdge = after ? { id: shown[at + 1], edge: 'before' } : { id: shown[at - 1], edge: 'after' };
            return [...(id === null ? [{ id: shown[0], edge: 'before' } as const] : given), other].filter(edge => edge.id !== undefined);
        },
        created(id: string): string {
            undo = { id, kind: 'task', rows: readRows('task', [id]), before: [], parents: new Set(),
                restore: () => useTaskStore.getState().deleteTask(id) };
            return id;
        },
        async dropListRows(input: Drop | { requestId: string; undo: string }): Promise<NativeHostResult<Reply>> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input)) return fail('INVALID_INPUT', 'A drop is required');
            const stale = () => fail('STALE_REVISION', 'List changed');
            return receipts.run<Reply>(input.requestId, JSON.stringify(['listDrop', input]), async () => {
                if ('undo' in input) {
                    if (!undo || undo.id !== input.undo) return stale();
                    const { kind, rows, before, parents } = undo;
                    const current = new Map(readRows(kind, rows.map(row => row.id)).map(row => [row.id, row]));
                    const live = liveParents(before);
                    if (rows.some(row => !sameRevision(current.get(row.id), row)) || [...parents].some(id => !live.has(id))) return stale();
                    const written = await runStoreWrite(undo.restore);
                    if (written.ok) undo = undefined;
                    return settleWrite(written, {});
                }
                const source = scopes.get(scopeKey(input.list, input.revision));
                if (!source || source.data !== deps.revision()
                    || !strings(input.ids) || (input.except !== undefined && !strings(input.except)) || !isPosition(input.position)) return stale();
                const { kind } = source.scope;
                const change = changeFor(source.scope, input);
                if (!change) return { ok: true, value: {} };
                const ids = [...change.ids];
                const before = readRows(kind, ids);
                const parents = liveParents(before);
                const written = await runStoreWrite(change.apply);
                if (written.ok || written.error.code === 'SAVE_FAILED') {
                    undo = { id: input.requestId, kind, rows: readRows(kind, ids), before, parents, restore: change.restore };
                }
                return settleWrite(written, { undo: input.requestId });
            });
        },
    };
}
