import { getSomedayGroupSectionId } from './menu-views-model';
import type { NativeHostResult } from './native-host-contract';
import { fail, isObjectRecord } from './native-host-contract-menu-views';
import type { NativeThingsHome } from './native-host-contract-things-home';
import { createNativeRequestReceipts, runStoreWrite, settleWrite } from './native-request-receipts';
import { isProjectedRecurringTask } from './recurrence';
import { ORDER_STEP, sparseOrderForMove } from './sparse-order';
import { useTaskStore } from './store';
import { projectAreaSelection } from './store-projects/project-actions';
import { getTaskReminderPolicy } from './task-reminder-policy';
import { getThingsDay, getThingsMovePatch, getThingsUpcomingDay, type ThingsList } from './things-lists';
import { buildThingsListContent, type ThingsGroup } from './things-lists-model';
import { planThingsReorder, type ThingsDropPosition, type ThingsReorderPlan } from './things-reorder';
import { getThingsWhenPatch } from './things-when';
import type { Project, Task } from './types';
import { buildTaskViewSectionUpdates } from './view-sections';

export type DragOptions = { manual: boolean; cross: boolean };
type Scope = DragOptions & { groups: Map<string, string[]>; axis: string };
type Drop = {
    requestId: string; list: string; revision: string; group: string;
    ids: string[]; except?: string[]; position: ThingsDropPosition;
};
type Write = Parameters<typeof runStoreWrite>[0];
type Change = { apply: Write; restore: Write };
type StatusItem = { type: 'task'; task: Task; groupId: string | null } | { type: 'heading' | 'section' | 'project'; id: string };
type Position = Pick<Project, 'areaId' | 'order' | 'areaTitle' | 'color'>;
type Reply = { undo?: string };

function orders(plan: ThingsReorderPlan, read: (id: string) => number | undefined) {
    const { orderedIds, movedIds } = plan;
    const before = new Map(orderedIds.map(id => [id, read(id)]));
    const single = movedIds.length === 1 ? sparseOrderForMove(orderedIds, movedIds[0], before) : null;
    const result = new Map<string, number>();
    orderedIds.forEach((id, index) => {
        if (single !== null && id !== movedIds[0]) return;
        const order = single ?? index * ORDER_STEP;
        if (before.get(id) !== order) result.set(id, order);
    });
    return result;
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
        const area = project.areaId === areaId ? {} : projectAreaSelection(project, { areaId }, state.projects, state.areas).fields;
        after.set(id, { ...old, ...area, order: order.get(id) ?? old.order });
    }
    return { apply: () => state.placeProjects(after), restore: () => state.placeProjects(before) };
}

function movePatch(list: string, axis: string, group: string, task: Task, now: Date): Partial<Task> | undefined {
    const { settings } = useTaskStore.getState();
    if (list === 'today') return group === 'evening'
        ? getThingsWhenPatch({ kind: 'evening' }, task, now, settings)
        : getThingsWhenPatch({ kind: 'day', day: getThingsDay(now) }, { ...task, startTime: undefined }, now, settings);
    if (list === 'upcoming') {
        const day = group.slice(4);
        const patch = getThingsWhenPatch({ kind: 'day', day }, task, now, settings);
        return patch && getThingsUpcomingDay({ ...task, ...patch }, getThingsDay(now)) === day ? patch : undefined;
    }
    if (list.startsWith('project:')) return { sectionId: group === 'main' ? undefined : group.slice(8) };
    if (axis === 'viewSection') {
        const section = getSomedayGroupSectionId(group);
        return section === null ? undefined : buildTaskViewSectionUpdates([task], 'someday', section)[0]?.updates;
    }
    if (group === 'main' || (axis === 'project' && group === 'project:none') || (axis === 'area' && group === 'general')) {
        return { areaId: undefined, projectId: undefined, sectionId: undefined };
    }
    const destination = axis === 'area' ? `area:${group}` : group;
    if (!destination.startsWith('project:') && !destination.startsWith('area:')) return;
    return getThingsMovePatch(destination as ThingsList, task, now);
}

function taskChange(plan: ThingsReorderPlan, scope: Scope, drop: Drop, peers: Set<string>): Change | undefined {
    const state = useTaskStore.getState();
    const { list, group } = drop;
    const project = list.startsWith('project:');
    const changes = new Map<string, Partial<Task>>();
    const now = new Date();
    for (const id of plan.movedIds) {
        if (peers.has(id)) continue;
        if (!scope.cross) return;
        const patch = movePatch(list, scope.axis, group, state._tasksById.get(id)!, now);
        if (!patch) return;
        changes.set(id, patch);
    }
    if (scope.manual) {
        const order = orders(plan, id => {
            const task = state._tasksById.get(id)!;
            return project ? task.order ?? task.orderNum : list === 'today' ? task.focusOrder : task.boardOrder;
        });
        for (const [id, value] of order) {
            const fields = project ? { order: value, orderNum: value } : list === 'today' ? { focusOrder: value } : { boardOrder: value };
            changes.set(id, { ...changes.get(id), ...fields });
        }
    }
    if (!changes.size) return;
    const updates = Array.from(changes, ([id, updates]) => ({ id, updates }));
    const restore = updates.map(({ id, updates }) => {
        const task = state._tasksById.get(id)!;
        const fields = new Set([...Object.keys(updates), 'focusOrder', 'boardOrder', 'isFocusedToday', 'relativeStartOffset', 'order', 'orderNum', 'pushCount']);
        return { id, updates: Object.fromEntries([...fields].map(key => [key, key === 'reminderPolicy' ? getTaskReminderPolicy(task) : task[key as keyof Task]])) };
    });
    return { apply: () => state.batchUpdateTasks(updates), restore: () => state.batchUpdateTasks(restore) };
}

function changeFor(scope: Scope, drop: Drop): Change | undefined {
    const target = scope.groups.get(drop.group);
    if (!target) return;
    const ids = [...scope.groups.values()].flat();
    const except = new Set(drop.except);
    const moving = drop.except ? ids.filter(id => !except.has(id)) : drop.ids;
    const plan = planThingsReorder(ids, moving, drop.position, { projectId: '', sectionId: null, orderedIds: target });
    if (!plan) return;
    const state = useTaskStore.getState();
    if (drop.list === 'areas') {
        const before = state.areas.slice().sort((a, b) => a.order - b.order || a.name.localeCompare(b.name)).map(area => area.id);
        const shown = new Set(target);
        let index = 0;
        const after = before.map(id => shown.has(id) ? plan.orderedIds[index++] : id);
        return { apply: () => state.reorderAreas(after), restore: () => state.reorderAreas(before) };
    }
    if (drop.list === 'projects') return projectChange(plan, drop.group);
    if (drop.list.startsWith('headings:')) {
        const project = drop.list.slice(9);
        return { apply: () => state.reorderSections(project, plan.orderedIds), restore: () => state.reorderSections(project, target) };
    }
    return taskChange(plan, scope, drop, new Set(target));
}

const strings = (input: unknown): input is string[] => Array.isArray(input) && input.every(id => typeof id === 'string');
const position = (input: unknown): input is ThingsDropPosition => input === 'start' || input === 'end'
    || (isObjectRecord(input) && typeof input.id === 'string' && (input.edge === 'before' || input.edge === 'after'));

export type ListDrops = ReturnType<typeof createListDrops>;

export function createListDrops(deps: {
    readiness: () => NativeHostResult<null>;
    save: () => Promise<NativeHostResult<null>>;
    revision: () => string;
}) {
    const receipts = createNativeRequestReceipts({ save: deps.save });
    const scopes = new Map<string, { revision: string; data: string; scope: Scope }>();
    let undo: { id: string; data: string; restore: Write } | undefined;
    function remember(list: string, revision: string, scope: Scope): DragOptions {
        if (list.startsWith('project:') || list.startsWith('headings:')) {
            for (const key of scopes.keys()) if (key.startsWith(list.split(':')[0] + ':')) scopes.delete(key);
        }
        scopes.set(list, { revision, data: deps.revision(), scope });
        return { manual: scope.manual, cross: scope.cross };
    }

    return {
        status(list: 'inbox' | 'someday', revision: string, axis: string, sort: string, items: StatusItem[], readOnly?: (task: Task) => boolean) {
            const groups = new Map<string, string[]>();
            for (const item of items) {
                if (item.type === 'project') continue;
                if (item.type !== 'task') groups.set(item.id, []);
                else if (!readOnly?.(item.task)) {
                    const key = item.groupId ?? 'main';
                    if (!groups.has(key)) groups.set(key, []);
                    groups.get(key)!.push(item.task.id);
                }
            }
            const manual = sort === 'default' && axis !== 'tag' && axis !== 'context';
            const cross = list === 'someday' && groups.size > 1;
            return remember(list, revision, { groups, manual, cross, axis });
        },
        things(list: ThingsList, revision: string, content: ThingsGroup[], today: string) {
            const groups = new Map<string, string[]>();
            if (list === 'today') groups.set('main', []);
            for (const group of content) {
                if (group.kind !== 'month') groups.set(group.id, []);
                for (const task of group.tasks) {
                    if (isProjectedRecurringTask(task)) continue;
                    const key = group.kind === 'month' ? `day:${getThingsUpcomingDay(task, today)}` : group.id;
                    if (!groups.has(key)) groups.set(key, []);
                    groups.get(key)!.push(task.id);
                }
            }
            if (list === 'today' && !groups.has('evening')) groups.set('evening', []);
            return remember(list, revision, { groups, manual: list !== 'upcoming', cross: true, axis: list });
        },
        home(revision: string, home: NativeThingsHome) {
            const unpinned = (projects: NativeThingsHome['projects']) => projects.filter(p => !p.pinned).map(p => p.id);
            const groups = new Map([['main', unpinned(home.projects)]]);
            for (const area of home.areas) groups.set('area:' + area.id, unpinned(area.projects));
            remember('projects', revision, { groups, manual: true, cross: true, axis: 'area' });
            remember('areas', revision, { groups: new Map([['main', home.areas.map(area => area.id)]]), manual: true, cross: false, axis: 'none' });
        },
        project(projectId: string, revision: string) {
            const state = useTaskStore.getState();
            const parent = state._projectsById.get(projectId);
            if (!parent || parent.deletedAt || parent.status === 'archived') return;
            const list = `project:${projectId}` as const;
            const { groups } = buildThingsListContent({ list, now: new Date(), tasks: state.tasks, projects: state.projects,
                sections: state.sections, allSections: state._allSections });
            const tasks = new Map(groups.map(group => [group.id, group.tasks.map(task => task.id)]));
            const headings = groups.filter(group => group.kind === 'section').map(group => group.key);
            remember(list, revision, { groups: tasks, manual: true, cross: true, axis: 'section' });
            remember('headings:' + projectId, revision, { groups: new Map([['main', headings]]), manual: true, cross: false, axis: 'none' });
        },
        async dropListRows(input: Drop | { requestId: string; undo: string }): Promise<NativeHostResult<Reply>> {
            const ready = deps.readiness();
            if (!ready.ok) return ready;
            if (!isObjectRecord(input)) return fail('INVALID_INPUT', 'A drop is required');
            const stale = () => fail('STALE_REVISION', 'List changed');
            return receipts.run<Reply>(input.requestId, JSON.stringify(['listDrop', input]), async () => {
                if ('undo' in input) {
                    if (!undo || undo.id !== input.undo || undo.data !== deps.revision()) return stale();
                    const written = await runStoreWrite(undo.restore);
                    if (written.ok) undo = undefined;
                    return settleWrite(written, {});
                }
                const source = scopes.get(input.list);
                if (!source || input.revision !== source.revision || source.data !== deps.revision()
                    || !strings(input.ids) || (input.except !== undefined && !strings(input.except)) || !position(input.position)) return stale();
                const change = changeFor(source.scope, input);
                if (!change) return { ok: true, value: {} };
                const written = await runStoreWrite(change.apply);
                if (written.ok || written.error.code === 'SAVE_FAILED') undo = { id: input.requestId, data: deps.revision(), restore: change.restore };
                return settleWrite(written, { undo: input.requestId });
            });
        },
    };
}
