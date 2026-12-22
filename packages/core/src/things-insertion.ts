import { isProjectedRecurringTask } from './recurrence';
import { getThingsCreateDefaults, getThingsDay, getThingsUpcomingDay, type ThingsList } from './things-lists';
import { buildThingsListContent, type ThingsGroup, type ThingsListInput } from './things-lists-model';
import { planThingsReorder } from './things-reorder';
import { ORDER_STEP, sparseOrderForMove } from './sparse-order';
import { compareSomedayTasks, sortTasks, sortTasksByBoardOrder } from './task-utils';
import type { Task } from './types';

export type ThingsInsertionEdge = { id: string; edge: 'before' | 'after' };
export type ThingsInsertion = ThingsInsertionEdge & {
    list: ThingsList;
    fallback?: ThingsInsertionEdge;
    flat?: boolean;
};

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

export function thingsInsertionUpdates(input: ThingsListInput, created: Task, position: ThingsInsertion) {
    const updates = new Map<string, Partial<Task>>();
    const { groups } = buildThingsListContent(input);
    const tasks = position.flat
        ? flatOrder(input.list, groups.flatMap(group => group.tasks))
        : groups.find(group => group.tasks.some(task => task.id === created.id))?.tasks ?? [];
    const peers = tasks.filter(task => !isProjectedRecurringTask(task));
    const anchor = [position, position.fallback].find(edge => edge && peers.some(task => task.id === edge.id));
    if (!anchor) return updates;
    const plan = planThingsReorder(peers.map(task => task.id), [created.id], anchor);
    if (!plan) return updates;
    const project = input.list.startsWith('project:');
    const orderOf = (task: Task) => project ? task.order ?? task.orderNum :
        input.list === 'today' ? task.focusOrder : task.boardOrder;
    const orders = new Map(peers.map(task => [task.id, orderOf(task)]));
    const sparse = sparseOrderForMove(plan.orderedIds, created.id, orders);
    plan.orderedIds.forEach((id, index) => {
        if (sparse !== null && id !== created.id) return;
        const order = sparse ?? index * ORDER_STEP;
        if (orders.get(id) === order) return;
        updates.set(id, project ? { order, orderNum: order } :
            input.list === 'today' ? { focusOrder: order } : { boardOrder: order });
    });
    return updates;
}
