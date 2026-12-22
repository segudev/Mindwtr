import { isProjectedRecurringTask } from './recurrence';
import { getThingsCreateDefaults, getThingsDay, getThingsUpcomingDay, type ThingsList } from './things-lists';
import { buildThingsListContent, type ThingsGroup, type ThingsListInput } from './things-lists-model';
import { planThingsReorder } from './things-reorder';
import { ORDER_STEP, sparseOrderForMove } from './sparse-order';
import type { Task } from './types';

export type ThingsInsertion = {
    list: ThingsList;
    id: string;
    edge: 'before' | 'after';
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

export function thingsInsertionUpdates(input: ThingsListInput, created: Task, position: ThingsInsertion) {
    const updates = new Map<string, Partial<Task>>();
    const group = buildThingsListContent(input).groups.find(g => g.tasks.some(task => task.id === created.id));
    if (!group) return updates;
    const peers = group.tasks.filter(task => !isProjectedRecurringTask(task));
    const plan = planThingsReorder(peers.map(task => task.id), [created.id], position);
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
