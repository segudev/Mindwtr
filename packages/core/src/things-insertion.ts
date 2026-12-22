import { isProjectedRecurringTask } from './recurrence';
import { getSomedayGroupSectionId } from './menu-views-model';
import { createThingsListContext, getThingsCreateDefaults, getThingsDay, getThingsUpcomingDay, isTaskCurrent, type ThingsList } from './things-lists';
import { buildThingsListContent, type ThingsGroup, type ThingsListInput } from './things-lists-model';
import type { ThingsDropPosition } from './things-reorder';
import { ordersForMove } from './sparse-order';
import { buildTaskGroupSections } from './task-group-sections';
import { compareSomedayTasks, sortTasks, sortTasksByBoardOrder } from './task-utils';
import type { Task, ViewSectionDefinition } from './types';
import { groupTasksByViewSection } from './view-sections';

export type ThingsGroupInsertion = { list: ThingsList; group: string; anchors: ThingsDropPosition[] };
export type ThingsInsertion = { list: ThingsList; id: string; edge: 'before' | 'after' } | ThingsGroupInsertion;

export function getThingsGroupDefaults(list: ThingsList, group: ThingsGroup, anchor: Task | undefined, now: Date, tag: string) {
    const day = group.kind === 'day' ? group.key :
        group.kind === 'month' && anchor ? getThingsUpcomingDay(anchor, getThingsDay(now)) : undefined;
    const destination = day ? `day:${day}` as const : group.kind === 'evening' ? 'evening' : list;
    const sectionId = group.kind === 'section' ? group.key : undefined;
    const defaults = getThingsCreateDefaults(destination, now, { sectionId, tag });
    if (!defaults) return;
    if (group.kind === 'project') defaults.projectId = group.key;
    if (group.kind === 'area') defaults.areaId = group.key;
    return defaults;
}

const flatOrder = (list: ThingsList, tasks: Task[]) => (
    sortTasksByBoardOrder(list === 'someday' ? tasks.sort(compareSomedayTasks) : sortTasks(tasks))
);

type InsertionInput = ThingsListInput & { viewSections?: readonly ViewSectionDefinition[] };

function flatGroup(input: InsertionInput, group: string, tasks: Task[]): Task[] {
    if (group === 'main') return tasks;
    if (getSomedayGroupSectionId(group) !== null) {
        return groupTasksByViewSection(tasks, 'someday', input.viewSections, '').find(entry => entry.id === group)?.tasks ?? [];
    }
    const id = group.replace('attribute-group:', '');
    return buildTaskGroupSections({
        groupBy: id.startsWith('project:') ? 'project' : 'area', tasks, areas: [...input.areas ?? []],
        projectById: new Map(input.projects.map(project => [project.id, project])), t: key => key,
    }).flatMap(item => item.type === 'task' && item.groupId === id ? [item.task] : []);
}

function insertionScope(input: InsertionInput, created: Task[], position: ThingsInsertion): { tasks: Task[]; members: Task[] } {
    const { groups } = buildThingsListContent(input);
    if (!('group' in position)) {
        const tasks = groups.find(group => group.tasks.some(task => task.id === created[0].id))?.tasks ?? [];
        return { tasks, members: tasks };
    }
    if (input.list === 'inbox' || input.list === 'someday') {
        const tasks = flatOrder(input.list, groups.flatMap(group => group.tasks));
        return { tasks, members: flatGroup(input, position.group, tasks) };
    }
    const context = createThingsListContext(input.projects, input.now);
    const tasks = groups.find(group => group.id === position.group)?.tasks ?? [];
    return { tasks, members: tasks.filter(task => !created.includes(task) || isTaskCurrent(task, context)) };
}

export function thingsInsertionUpdates(input: InsertionInput, created: Task[], position: ThingsInsertion) {
    const updates = new Map<string, Partial<Task>>();
    const { tasks, members } = insertionScope(input, created, position);
    const inGroup = new Set(members.map(task => task.id));
    const movedIds = created.map(task => task.id).filter(id => inGroup.has(id));
    const moved = new Set(movedIds);
    const peers = tasks.filter(task => !isProjectedRecurringTask(task));
    const rest = peers.map(task => task.id).filter(id => !moved.has(id));
    const targets = rest.filter(id => inGroup.has(id));
    const at = ('group' in position ? position.anchors : [position]).flatMap(anchor => {
        const edge = anchor === 'start' ? { id: targets[0], edge: 'before' }
            : anchor === 'end' ? { id: targets[targets.length - 1], edge: 'after' } : anchor;
        return targets.includes(edge.id) ? [rest.indexOf(edge.id) + (edge.edge === 'after' ? 1 : 0)] : [];
    })[0];
    if (at === undefined || !movedIds.length) return updates;
    const orderedIds = [...rest.slice(0, at), ...movedIds, ...rest.slice(at)];
    if (orderedIds.every((id, index) => id === peers[index].id)) return updates;
    const project = input.list.startsWith('project:');
    const orders = new Map(peers.map(task => [task.id, project ? task.order ?? task.orderNum :
        input.list === 'today' ? task.focusOrder : task.boardOrder]));
    for (const [id, order] of ordersForMove({ orderedIds, movedIds }, id => orders.get(id))) {
        updates.set(id, project ? { order, orderNum: order } :
            input.list === 'today' ? { focusOrder: order } : { boardOrder: order });
    }
    return updates;
}
