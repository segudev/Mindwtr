import { getSomedayGroupSectionId } from './menu-views-model';
import { sortAreasForDisplay, type NativeHostResult } from './native-host-contract';
import { fail, isObjectRecord } from './native-host-contract-menu-views';
import type { NativeThingsHome } from './native-host-contract-things-home';
import { createNativeRequestReceipts, revisionOf, runStoreWrite, settleWrite } from './native-request-receipts';
import type { ProjectPageItem } from './project-page-model';
import { groupProjectTasksBySection, sortProjectTasksByOrder } from './project-task-list-model';
import { getProjectSectionsForView } from './project-utils';
import { isProjectedRecurringTask } from './recurrence';
import { ordersForMove } from './sparse-order';
import { useTaskStore } from './store';
import { sameRevision } from './store-helpers';
import { projectAreaSelection } from './store-projects/project-actions';
import { getTaskReminderPolicy } from './task-reminder-policy';
import { isTaskFinished } from './task-status';
import { compareProjectsByOrder } from './task-utils';
import { getThingsAreaId, getThingsDay, getThingsMovePatch, getThingsUpcomingDay, type ThingsList } from './things-lists';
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
    | { kind: 'task'; order: TaskOrder; patch?: Patch; areaId?: string }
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
type Edits = Map<string, Partial<Task> | Position>;
/** A move that needs no list: each row it writes, the revision that row must still have, and its new values. */
export type ListDropPlan = {
    kind: Scope['kind']; projectId?: string; parents: string[];
    anchors: { id: string; revision: string }[];
    rows: { id: string; revision: string; set: Record<string, unknown>; clear: string[] }[];
};
type StatusItem = { type: 'task'; task: Task; groupId: string | null } | { type: 'heading' | 'section' | 'project'; id: string };
type Position = Pick<Project, 'areaId' | 'order' | 'areaTitle' | 'color'>;
type Reply = { undo?: string };

function projectEdits(plan: ThingsReorderPlan, group: string): Edits {
    const state = useTaskStore.getState();
    const edits: Edits = new Map();
    const areaId = group === 'main' ? undefined : group.slice('area:'.length);
    const order = ordersForMove(plan, id => state._projectsById.get(id)?.order);
    for (const id of new Set([...order.keys(), ...plan.movedIds])) {
        const project = state._projectsById.get(id)!;
        const area = !plan.movedIds.includes(id) || project.areaId === areaId ? {}
            : projectAreaSelection(project, { areaId }, state.projects, state.areas).fields;
        edits.set(id, { ...positionOf(project), ...area, order: order.get(id) ?? project.order });
    }
    return edits;
}

const positionOf = ({ order, areaId, areaTitle, color }: Project): Position => ({ order, areaId, areaTitle, color });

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

function taskEdits(plan: ThingsReorderPlan, scope: Extract<Scope, { kind: 'task' }>, group: string, peers: Set<string>): Edits | undefined {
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
        const placed = ordersForMove(plan, id => {
            const task = state._tasksById.get(id)!;
            return task[field] ?? (field === 'order' ? task.orderNum : undefined);
        });
        for (const [id, value] of placed) {
            changes.set(id, { ...changes.get(id), [field]: value, ...(field === 'order' ? { orderNum: value } : {}) });
        }
    }
    return changes;
}

function reorderFor(scope: Scope, drop: Drop): ThingsReorderPlan | undefined {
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
    return plan;
}

function editsFor(scope: Scope, group: string, plan: ThingsReorderPlan): Edits | undefined {
    if (scope.kind === 'task') return taskEdits(plan, scope, group, new Set(scope.groups.get(group)!.all));
    if (scope.kind === 'project') return projectEdits(plan, group);
    return new Map(plan.orderedIds.map(id => [id, {}]));
}

function placementRevision(row: Row): string {
    const { order, orderNum, boardOrder, focusOrder } = row as Task;
    return JSON.stringify([revisionOf(row), order, orderNum, boardOrder, focusOrder]);
}

function planFor(scope: Scope, drop: Drop): ListDropPlan {
    const plan = reorderFor(scope, drop);
    const edits: Edits = (plan && editsFor(scope, drop.group, plan)) ?? new Map();
    const neighbours: string[] = [];
    if (plan && edits.size && scope.manual) {
        const at = plan.orderedIds.indexOf(plan.movedIds[0]);
        for (const id of [plan.orderedIds[at - 1], plan.orderedIds[at + plan.movedIds.length]]) {
            if (id && !edits.has(id)) neighbours.push(id);
        }
    }
    const current = new Map(readRows(scope.kind, [...edits.keys(), ...neighbours]).map(row => [row.id, row]));
    const projectId = scope.kind === 'heading' ? scope.projectId : undefined;
    return {
        kind: scope.kind, ...(projectId ? { projectId } : {}),
        anchors: neighbours.map(id => ({ id, revision: placementRevision(current.get(id)!) })),
        parents: [...liveParents([...edits].map(([id, edit]) => ({ ...current.get(id)!, ...edit }) as Row))],
        rows: [...edits].map(([id, edit]) => {
            const fields = Object.entries(edit);
            return { id, revision: revisionOf(current.get(id)!), set: Object.fromEntries(fields.filter(([, value]) => value !== undefined)),
                clear: fields.filter(([, value]) => value === undefined).map(([key]) => key) };
        }),
    };
}

/** The writes for a plan, or undefined when a row or its destination is no longer what the plan was made for. */
function writesFor({ kind, projectId, rows, parents, anchors }: ListDropPlan): { apply: Write; restore: Write } | undefined {
    const state = useTaskStore.getState();
    const ids = rows.map(row => row.id);
    const current = new Map(readRows(kind, [...ids, ...anchors.map(row => row.id)]).map(row => [row.id, row]));
    if (anchors.some(({ id, revision }) => {
        const row = current.get(id);
        return !row || row.deletedAt || placementRevision(row) !== revision;
    })) return;
    const live = liveIds();
    if (parents.some(id => !live.has(id))) return;
    if (rows.some(({ id, revision }) => {
        const row = current.get(id);
        return !row || row.deletedAt || revisionOf(row) !== revision;
    })) return;
    const edits = rows.map(({ id, set, clear }) => ({ id, updates: { ...set, ...Object.fromEntries(clear.map(key => [key, undefined])) } }));
    if (kind === 'project') {
        const before = new Map(ids.map(id => [id, positionOf(current.get(id) as Project)]));
        const after = new Map(edits.map(({ id, updates }) => [id, { ...before.get(id)!, ...updates }]));
        return { apply: () => state.placeProjects(after), restore: () => state.placeProjects(before) };
    }
    if (kind === 'area') {
        const before = sortAreasForDisplay(state.areas).map(area => area.id);
        return { apply: () => state.reorderAreas(ids), restore: () => state.reorderAreas(before) };
    }
    if (kind === 'heading') {
        const before = getProjectSectionsForView(state._projectsById.get(projectId!), state.sections).map(section => section.id);
        return { apply: () => state.reorderSections(projectId!, ids), restore: () => state.reorderSections(projectId!, before) };
    }
    const restore = edits.map(({ id, updates }) => {
        const task = current.get(id) as Task;
        const fields = new Set([...Object.keys(updates), 'focusOrder', 'boardOrder', 'isFocusedToday', 'relativeStartOffset', 'order', 'orderNum', 'pushCount']);
        return { id, updates: Object.fromEntries([...fields].map(key => [key, key === 'reminderPolicy' ? getTaskReminderPolicy(task) : task[key as keyof Task]])) };
    });
    return { apply: () => state.batchUpdateTasks(edits), restore: () => state.batchUpdateTasks(restore) };
}

function readRows(kind: Scope['kind'], ids: Iterable<string>): Row[] {
    const state = useTaskStore.getState();
    const rows: Record<Scope['kind'], readonly Row[]> = {
        task: state._allTasks, project: state._allProjects, heading: state._allSections, area: state._allAreas,
    };
    const wanted = new Set(ids);
    return rows[kind].filter(row => wanted.has(row.id));
}

function liveIds(): Set<string> {
    const state = useTaskStore.getState();
    return new Set([...state._allProjects.filter(project => project.status !== 'archived'), ...state._allSections, ...state._allAreas]
        .filter(row => !row.deletedAt).map(row => row.id));
}

function liveParents(rows: Row[]): Set<string> {
    const live = liveIds();
    const ids = new Set(rows.flatMap(row => [
        'projectId' in row ? row.projectId : undefined, 'sectionId' in row ? row.sectionId : undefined, 'areaId' in row ? row.areaId : undefined,
    ]));
    return new Set([...ids].filter((id): id is string => id !== undefined && live.has(id)));
}

const strings = (input: unknown): input is string[] => Array.isArray(input) && input.every(id => typeof id === 'string');
export const isPosition = (input: unknown): input is ThingsDropPosition => input === 'start' || input === 'end'
    || (isObjectRecord(input) && typeof input.id === 'string' && (input.edge === 'before' || input.edge === 'after'));

const isPlan = (input: unknown): input is ListDropPlan => isObjectRecord(input)
    && ['task', 'project', 'heading', 'area'].includes(input.kind as string) && strings(input.parents)
    && (input.kind !== 'heading' || typeof input.projectId === 'string')
    && Array.isArray(input.anchors) && input.anchors.every(row => isObjectRecord(row)
        && typeof row.id === 'string' && typeof row.revision === 'string')
    && Array.isArray(input.rows) && input.rows.every(row => isObjectRecord(row)
        && typeof row.id === 'string' && typeof row.revision === 'string' && isObjectRecord(row.set) && strings(row.clear));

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

    const stale = () => fail('STALE_REVISION', 'List changed');

    function plan(input: Drop): NativeHostResult<ListDropPlan> {
        const source = scopes.get(scopeKey(input.list, input.revision));
        if (!source || source.data !== deps.revision()
            || !strings(input.ids) || (input.except !== undefined && !strings(input.except)) || !isPosition(input.position)) return stale();
        return { ok: true, value: planFor(source.scope, input) };
    }

    const orderedProjectIds = () => {
        const { projects, areas } = useTaskStore.getState();
        const live = new Set(areas.map(area => area.id));
        return collect(projects.filter(project => project.status !== 'archived').sort(compareProjectsByOrder).map(({ id, areaId }) => (
            [areaId && live.has(areaId) ? `area:${areaId}` : 'main', id]
        )));
    };

    return {
        status(list: 'inbox' | 'someday', revision: string, axis: string, sort: string, items: StatusItem[],
            options: { all?: StatusItem[]; readOnly?: (task: Task) => boolean; areaId?: string } = {}) {
            const grouped = (rows: StatusItem[]) => collect(rows.flatMap((item): [string, string?][] => {
                if (item.type === 'project') return [];
                if (item.type !== 'task') return [[item.id]];
                return options.readOnly?.(item.task) ? [] : [[item.groupId ?? 'main', item.task.id]];
            }));
            const groups = pair(grouped(items), options.all && grouped(options.all));
            const patch = list === 'someday' ? somedayPatches[axis as keyof typeof somedayPatches] : undefined;
            const creates = axis !== 'tag' && axis !== 'context';
            const manual = sort === 'default' && creates;
            const cross = patch !== undefined && groups.size > 1;
            return remember(list, revision, { kind: 'task', order: 'boardOrder', groups, patch, manual, cross, areaId: options.areaId }, creates);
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
            const project = state._projectsById.get(projectId);
            const sections = getProjectSectionsForView(project, state.sections);
            const unfinished = state._allTasks.filter(task => task.projectId === projectId && !task.deletedAt && !isTaskFinished(task));
            const all = new Map([...groupProjectTasksBySection(sortProjectTasksByOrder(unfinished), sections)]
                .map(([id, tasks]) => [id === null ? 'main' : `section:${id}`, tasks.map(task => task.id)]));
            const current: [string, string?][] = [['main']];
            const later: [string, string?][] = [['main'], ...sections.map((section): [string] => [`section:${section.id}`])];
            const headings: string[] = [];
            let into: [string, string?][] | null = current;
            for (const item of items) {
                if (item.type === 'task') into?.push([item.sectionId === null ? 'main' : `section:${item.sectionId}`, item.task.id]);
                else if (item.kind === 'section') {
                    headings.push(item.id);
                    current.push([`section:${item.id}`]);
                } else if (item.kind === 'later') into = later;
                else if (item.kind !== 'later-section') into = null;
            }
            const tasks = { kind: 'task', order: 'order', patch: headingPatch, manual, cross: sections.length > 0 } as const;
            remember(`later:${projectId}`, revision, { ...tasks, groups: pair(collect(later), all) });
            remember(`headings:${projectId}`, revision, { kind: 'heading', projectId, manual: true, cross: false,
                groups: new Map([['main', { shown: headings, all: sections.map(section => section.id) }]]) });
            return remember(`project:${projectId}`, revision, { ...tasks, groups: pair(collect(current), all) }, project?.status !== 'archived');
        },
        target({ list, revision, group, id, after }: ListPlace): { anchors: ThingsDropPosition[]; areaId?: string; folded?: boolean } {
            const given: ThingsDropPosition[] = id === null ? [] : [{ id, edge: after ? 'after' : 'before' }];
            const scope = scopes.get(scopeKey(list, revision))?.scope;
            if (!scope) return { anchors: given };
            const areaId = scope.kind === 'task' ? scope.areaId : undefined;
            if (!scope.manual) return { anchors: [], areaId };
            const { shown, all } = scope.groups.get(group) ?? { shown: [], all: [] };
            if (id === null) return { anchors: ['start'], areaId, folded: !shown.length && all.length > 0 };
            const at = shown.indexOf(id);
            if (at < 0) return { anchors: given, areaId };
            const next = shown[after ? at + 1 : at - 1];
            const other = next ? { id: next, edge: after ? 'before' as const : 'after' as const } : after ? 'end' : 'start';
            return { anchors: [...given, other], areaId };
        },
        created(ids: string[], before?: Task[]): string {
            const [id] = ids;
            if (!before && undo?.id === id) return id;
            const previous = new Map(before?.map(task => [task.id, task]));
            const moved = useTaskStore.getState()._allTasks.filter(task => previous.has(task.id) && !sameRevision(previous.get(task.id), task));
            const restore = () => useTaskStore.getState().batchUpdateTasks([
                ...ids.map(taskId => ({ id: taskId, updates: { deletedAt: new Date().toISOString() } })),
                ...moved.map(task => {
                    const { focusOrder, boardOrder, order, orderNum } = previous.get(task.id)!;
                    return { id: task.id, updates: { focusOrder, boardOrder, order, orderNum } };
                }),
            ]);
            undo = { id, kind: 'task', rows: [...readRows('task', ids), ...moved], before: [], parents: new Set(), restore };
            return id;
        },
        planListDrop(input: Drop): NativeHostResult<ListDropPlan> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            return isObjectRecord(input) ? plan(input) : fail('INVALID_INPUT', 'A drop is required');
        },
        async dropListRows(input: Drop | { requestId: string; plan: ListDropPlan } | { requestId: string; undo: string }): Promise<NativeHostResult<Reply>> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input) || ('plan' in input && !isPlan(input.plan))) return fail('INVALID_INPUT', 'A drop is required');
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
                const planned = 'plan' in input ? { ok: true as const, value: input.plan } : plan(input);
                if (!planned.ok) return planned;
                const { kind, rows } = planned.value;
                if (!rows.length) return { ok: true, value: {} };
                const writes = writesFor(planned.value);
                if (!writes) return stale();
                const ids = rows.map(row => row.id);
                const before = readRows(kind, ids);
                const parents = liveParents(before);
                const written = await runStoreWrite(writes.apply);
                if (written.ok || written.error.code === 'SAVE_FAILED') {
                    undo = { id: input.requestId, kind, rows: readRows(kind, ids), before, parents, restore: writes.restore };
                }
                return settleWrite(written, { undo: input.requestId });
            });
        },
    };
}
